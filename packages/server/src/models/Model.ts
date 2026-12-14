import * as objection from 'objection'
import {
  isString,
  isObject,
  isPlainObject,
  isArray,
  isFunction,
  isPromise,
  isEmpty,
  asArray,
  clone,
  equals,
  parseDataPath,
  normalizeDataPath,
  getEntriesAtDataPath,
  groupBy,
  assignDeeply,
  formatPlainDate,
  parsePlainDate,
  mapConcurrently
} from '@ditojs/utils'
import { QueryBuilder } from '../query/index.ts'
import { EventEmitter, KnexHelper } from '../lib/index.ts'
import {
  convertSchema,
  addRelationSchemas,
  convertRelations
} from '../schema/index.ts'
import { populateGraph, filterGraph, ensureModel } from '../graph/index.ts'
import { formatJson } from '../utils/json.ts'
import { formatDatabaseFile } from '../utils/asset.ts'
import {
  ResponseError,
  GraphError,
  ModelError,
  NotFoundError,
  RelationError
} from '../errors/index.ts'
import RelationAccessor from './RelationAccessor.ts'
import definitions from './definitions/index.ts'
import type { Knex } from 'knex'
import type { Application } from '../app/Application.ts'
import type { EventCallbacks } from '../lib/EventEmitter.ts'
import type { Storage } from '../storage/Storage.ts'
import type {
  PlainObject,
  SchemaObject,
  OrArrayOf,
  OrPromiseOf
} from '../types.ts'

export type ModelClass = typeof Model

type TransactionHandler<T> = (trx: objection.Transaction) => Promise<T>

type DefinitionName = keyof typeof definitions

// The arguments of dito's validator, see `Validator.beforeValidate()`:
type ValidatorArgs = {
  options: ModelOptions
  model: Model
  json: PlainObject
  ctx: PlainObject
}

type CacheEntry = { cache: CacheEntries; value: unknown }
type CacheEntries = Record<string, CacheEntry>

export type ModelDefinition = {
  [K in keyof typeof definitions]: ReturnType<(typeof definitions)[K]>
}

export type ModelOptions = objection.ModelOptions & {
  graph?: boolean
  async?: boolean
  trusted?: boolean
  mutable?: boolean
  skipParseRelations?: boolean
  coerceTypes?: boolean
}

export interface Relation
  extends Omit<
    objection.Relation,
    'ownerModelClass' | 'relatedModelClass' | 'joinModelClass'
  > {
  ownerModelClass: ModelClass
  relatedModelClass: ModelClass
  joinModelClass: ModelClass | null
  joinTableExtras: { aliasProp: string }[]
}

// The parts of objection's model that dito uses:
interface ModelBase {
  $id(): any
  $id(id: unknown): void
  $query(trx?: objection.TransactionOrKnex): QueryBuilder
  $relatedQuery(
    relationName: string,
    trx?: objection.TransactionOrKnex
  ): QueryBuilder
  $fetchGraph(expression: unknown, options?: PlainObject): QueryBuilder
  $set(json: PlainObject): this
  $setJson(json: PlainObject, options?: ModelOptions): this
  $toJson(options?: objection.ToJsonOptions): PlainObject
  $clone(options?: objection.CloneOptions): this
  $omitFromJson(...keys: (string | string[] | Record<string, boolean>)[]): this
  $formatDatabaseJson(json: PlainObject): PlainObject
  $parseDatabaseJson(json: PlainObject, options?: PlainObject): PlainObject
  $formatJson(json: PlainObject): PlainObject
  $parseJson(json: PlainObject, options?: ModelOptions): PlainObject
  $validate(json?: PlainObject | null, options?: ModelOptions): any
}

// The static side of objection's model that dito uses. Dito mixes the event
// emitter and the knex helpers into it:
interface ModelBaseClass extends EventEmitter, KnexHelper {
  new (): ModelBase
  uidProp: string
  uidRefProp: string
  tableName: string
  idColumn: string | string[]
  jsonSchema: SchemaObject
  relationMappings: PlainObject
  virtualAttributes: string[]
  jsonAttributes: string[]
  knex(knex?: Knex): Knex
  transaction(): Promise<objection.Transaction>
  query(trx?: objection.TransactionOrKnex | null): QueryBuilder
  relatedQuery(
    relationName: string,
    trx?: objection.TransactionOrKnex
  ): QueryBuilder
  fromJson(json: PlainObject, options?: ModelOptions): OrPromiseOf<Model>
  fromDatabaseJson(json: PlainObject): Model
  fetchGraph(
    modelOrObject: OrArrayOf<PlainObject>,
    expression: unknown,
    options?: PlainObject
  ): QueryBuilder
  dbRefProp: string
  graphUnrelateProp: string
  graphDeleteProp: string
  getRelations(): Record<string, Relation>
  getRelation(name: string): Relation
  getRelationNames(): string[]
  getRelationMappings(): PlainObject
  getJsonSchema(): SchemaObject
  getValidator(): {
    beforeValidate(args: ValidatorArgs): void
    validate(args: ValidatorArgs): OrPromiseOf<PlainObject>
    afterValidate(args: ValidatorArgs): void
  }
  getIdProperty(): OrArrayOf<string>
  getIdPropertyArray(): string[]
  getIdRelationProperty(): objection.RelationProperty
  getGraphSettings(
    relationPath: string | string[],
    options: PlainObject,
    operation: string
  ): PlainObject
  getConcurrency(knex?: Knex): number
  modifierNotFound(query: QueryBuilder, modifier: string): void
}

// NOTE: objection's types of its model can't be extended: its generic statics
// type queries with objection's own query builder, which dito replaces:
export class Model extends (objection.Model as unknown as ModelBaseClass) {
  static {
    EventEmitter.mixin(this)
    KnexHelper.mixin(this)
    // Expose a selection of QueryBuilder methods as static methods on model
    // classes
    QueryBuilder.mixin(this)
  }

  declare ['constructor']: ModelClass
  // The definitions that model classes declare, see `definition`:
  declare static properties?: SchemaObject
  // The query methods that `QueryBuilder.mixin()` adds, as far as dito uses
  // them:
  declare static truncate: QueryBuilder['truncate']
  declare static insertGraph: QueryBuilder['insertGraph'];
  // The relation accessors, see `_configureRelation()`, and the properties
  // that the model's definition describes:
  [key: string]: any

  static app: Application = null! // Set by `Application.addModel()`
  static isInitialized = false
  static referenceValidator: ReturnType<
    Application['compileDitoSchema']
  > | null = null

  // Define a default constructor to allow new Model(json) as a short-cut to
  // `Model.fromJson(json, { skipValidation: true })`
  constructor(json?: PlainObject) {
    super()
    if (json) {
      this.$setJson(json, { skipValidation: true })
    }
  }

  static configure(app: Application) {
    this.app = app
    this.knex(app.knex)
    const { hooks, assets } = this.definition
    this._configureEmitter(hooks)
    if (assets) {
      this._configureAssetsHooks(assets)
    }
    try {
      for (const relation of Object.values(this.getRelations())) {
        this._configureRelation(relation)
      }
    } catch (error) {
      throw error instanceof RelationError ? error : new RelationError(error)
    }
  }

  static _configureRelation(relation: Relation) {
    // Add this relation to the related model's relatedRelations, so it can
    // register all required foreign keys in its properties.
    relation.relatedModelClass.getRelatedRelations().push(relation)
    // TODO: Check `through` settings to make sure they're correct?

    // Expose RelationAccessor instances for each relation under short-cut $name
    // for access to relations and implicit calls to $relatedQuery(name).
    const accessor = `$${relation.name}`
    if (accessor in this.prototype) {
      throw new RelationError(
        `Model '${this.name}' already defines a property with name ` +
        `'${accessor}' that clashes with the relation accessor.`
      )
    }

    // Define an accessor on the class as well as on the prototype that when
    // first called creates a RelationAccessor instance and then overrides the
    // accessor with one that then just returns the same value afterwards.
    const defineAccessor = (target: object, isClass: boolean) => {
      Object.defineProperty(target, accessor, {
        get(this: ModelClass | Model) {
          // `isClass` tells what `this` is:
          const value = new RelationAccessor(
            relation,
            isClass ? (this as ModelClass) : null, // modelClass
            isClass ? null : (this as Model) // model
          )
          // Override accessor with value on first call for caching.
          Object.defineProperty(this, accessor, {
            value,
            configurable: true,
            enumerable: false
          })
          return value
        },
        configurable: true,
        enumerable: false
      })
    }

    defineAccessor(this, true)
    defineAccessor(this.prototype, false)
  }

  // Internal: overridden by dito's mixins (e.g. `UserMixin`), which call
  // `super.setup()`. Apps override `initialize()`, which needs no `super`.
  // It runs once all models are configured, so the definition is complete.
  // @overridable
  static setup() {
    const name = this.versionProperty
    if (name) {
      this._configureVersionHooks(name)
    }
  }

  // @overridable
  static initialize() {}

  // @overridable
  $initialize() {}

  get $app() {
    return this.constructor.app
  }

  $is(model: Model | null | undefined) {
    return (
      model?.constructor === this.constructor &&
      equals(model.$id(), this.$id())
    )
  }

  $has(...properties: string[]) {
    for (const property of properties) {
      if (!(property in this)) return false
    }
    return true
  }

  $update(properties: PlainObject, trx?: objection.TransactionOrKnex) {
    return this.$query(trx)
      .update(properties)
      .runAfter((result, query) =>
        // Only perform `$set()` and return `this` if the query wasn't modified
        // in a way that would remove the `update()` command, e.g. clear()
        query.has('update') ? this.$set(result) : result
      )
  }

  $patch(properties: PlainObject, trx?: objection.TransactionOrKnex) {
    return this.$query(trx)
      .patch(properties)
      .runAfter((result, query) =>
        // Only perform `$set()` and return `this` if the query wasn't modified
        // in a way that would remove the `patch()` command, e.g. clear()
        query.has('patch') ? this.$set(result) : result
      )
  }

  // @override
  $transaction(): Promise<objection.Transaction>
  $transaction<T>(handler: TransactionHandler<T>): Promise<T>
  $transaction<T>(
    trx: objection.Transaction | null | undefined,
    handler: TransactionHandler<T>
  ): Promise<T>

  // The overloads above type the polymorphic arguments:
  $transaction(trx?: any, handler?: any): any {
    return this.constructor.transaction(trx, handler)
  }

  // @override
  static transaction(): Promise<objection.Transaction>
  static transaction<T>(handler: TransactionHandler<T>): Promise<T>
  static transaction<T>(
    trx: objection.Transaction | null | undefined,
    handler: TransactionHandler<T>
  ): Promise<T>

  // The overloads above type the polymorphic arguments:
  static transaction(trx?: any, handler?: any): Promise<unknown> {
    // Support both `transaction(trx, handler)` & `transaction(handler)`
    if (!handler) {
      handler = trx
      trx = null
    }
    if (handler) {
      // Use existing transaction, or create new one, to execute handler with:
      return trx
        ? handler(trx)
        : this.knex().transaction(handler)
    } else {
      // No arguments, simply delegate to objection's transaction()
      return super.transaction()
    }
  }

  // @override
  static getConcurrency(knex?: Knex) {
    // A transaction holds a single connection, so concurrent queries just
    // queue up in pg's client, which is deprecated and removed in pg@9.
    return knex?.isTransaction ? 1 : super.getConcurrency(knex)
  }

  // @override
  $validate(json?: PlainObject | null, options: ModelOptions = {}): any {
    if (options.skipValidation) {
      return json
    }
    json ||= this
    const inputJson = json

    const shallow = !options.graph
    if (shallow) {
      json = clone(json, { shallow: true })
      // Strip away relations.
      for (const key of this.constructor.getRelationNames()) {
        delete json[key]
      }
      // We can mutate `json` now that we took a copy of it.
      options = {
        ...options,
        mutable: true
      }
    }

    const validator = this.constructor.getValidator()
    const args = {
      options,
      model: this,
      json,
      ctx: Object.create(null)
    }

    validator.beforeValidate(args)
    const result = validator.validate(args)
    const handleResult = (result: PlainObject) => {
      validator.afterValidate(args)
      // If `json` was shallow-cloned, copy over the possible default values.
      return shallow ? Object.assign(inputJson, result) : result
    }
    // Handle both async and sync validation here:
    return isPromise(result)
      ? result.then(handleResult)
      : handleResult(result)
  }

  async $validateGraph(options: ModelOptions = {}) {
    await this.$validate(null, {
      ...options,
      graph: true,
      // Always use `async: true` option here for simplicity:
      async: true
    })
    return this
  }

  // @override
  static fromJson<M extends Model>(
    this: new () => M,
    json: PlainObject,
    options: ModelOptions & { async: true }
  ): Promise<M>

  static fromJson<M extends Model>(
    this: new () => M,
    json: PlainObject,
    options?: ModelOptions & { async?: false }
  ): M

  static fromJson<M extends Model>(
    this: new () => M,
    json: PlainObject,
    options?: ModelOptions
  ): OrPromiseOf<M>

  static fromJson(
    json: PlainObject,
    options: ModelOptions = {}
  ): OrPromiseOf<Model> {
    if (options.async && !options.skipValidation) {
      // Handle async validation, as supported by Dito:
      const model = new this()
      return model.$validate(json, options).then((json: PlainObject) =>
        model.$setJson(json, {
          ...options,
          skipValidation: true
        })
      )
    }
    // Fall back to Objection's fromJson() if we don't need async handling:
    return super.fromJson(json, options)
  }

  // @override
  static query(trx?: objection.TransactionOrKnex | null): QueryBuilder {
    return super.query(trx).onError(err => {
      // TODO: Shouldn't this wrapping happen on the Controller level?
      return Promise.reject(
        err instanceof objection.DBError
          ? this.app.createDatabaseError(err)
          : err
      )
    })
  }

  static async count(...args: Parameters<QueryBuilder['count']>) {
    // The databases name the count column differently, e.g. `count` on
    // PostgreSQL and `count(*)` on SQLite, so read the row's only value:
    const row: PlainObject | undefined = await this.query()
      .count(...args)
      .first()
    return +Object.values(row ?? {})[0] || 0
  }

  // @overridable
  static async deleteExpiredRecords() {
    // To be overridden in sub-classes with records that expire.
  }

  // @override
  static get tableName() {
    // If the class name ends in 'Model', remove that from the table name.
    // The pattern matches any name:
    return this.name.match(/^(.*?)(?:Model|)$/)![1]
  }

  // @override
  static get idColumn() {
    // Try extracting the id column name from the raw properties definitions,
    // not the resolved `definition.properties` which aren't ready at this point
    // with fall-back onto default Objection.js behavior.
    const { properties } = this
    const ids: string[] = []
    for (const [name, property] of Object.entries(properties || {})) {
      if (property?.primary) {
        ids.push(name)
      }
    }
    const { length } = ids
    return length > 1 ? ids : length > 0 ? ids[0] : super.idColumn
  }

  static getReference(
    modelOrId: unknown,
    includeProperties?: string[]
  ): Model {
    // Creates a reference model that takes over the id / #ref properties from
    // the passed model or id value/array, omitting any other properties in it,
    // except for anything mentioned in the optional `includeProperties` arg.
    const ref = new this()
    const idProperties = this.getIdPropertyArray()
    if (isObject(modelOrId)) {
      const addProperty = (key: string) => {
        const value = modelOrId[key]
        if (value !== undefined) {
          ref[key] = value
        }
      }
      // Also support Objection's #ref type references next to id properties.
      addProperty(this.uidRefProp)
      idProperties.forEach(addProperty)
      includeProperties?.forEach(addProperty)
    } else {
      // An id value/array: Map it to the properties in `getIdPropertyArray()`:
      const ids = asArray(modelOrId)
      if (ids.length !== idProperties.length) {
        throw new ModelError(
          this,
          `Invalid amount of id values provided for reference: Unable to map ${
            formatJson(modelOrId, false)
          } to ${
            formatJson(idProperties, false)
          }.`
        )
      }
      idProperties.forEach((key, index) => {
        ref[key] = ids[index]
      })
    }
    return ref
  }

  static isReference(obj: unknown): boolean {
    let validator = this.referenceValidator
    if (!validator) {
      // For `data` to be considered a reference, it needs to hold only one
      // value that is either the target's id, or an Objection.js #ref value:
      validator = this.referenceValidator = this.app.compileDitoSchema(
        {
          oneOf: [
            {
              type: 'object',
              // Support composite keys and add a property for each key:
              properties: this.getIdPropertyArray().reduce(
                (idProperties: SchemaObject, idProperty) => {
                  idProperties[idProperty] = {
                    type: this.getProperty(idProperty)!.type
                  }
                  return idProperties
                },
                {}
              ),
              unevaluatedProperties: false
            },
            {
              type: 'object',
              properties: {
                [this.uidRefProp]: {
                  type: 'string'
                }
              },
              unevaluatedProperties: false
            }
          ]
        },
        // Receive `false` instead of thrown exceptions when validation fails:
        { throw: false }
      )
    }
    // The schema above compiles to a synchronous validator:
    return validator!(obj) as boolean
  }

  static getScope(name: string) {
    return this.definition.scopes[name]
  }

  static hasScope(name: string) {
    return !!this.getScope(name)
  }

  static getModifiers() {
    return this.definition.modifiers
  }

  static get relationMappings() {
    return this._getCached(
      'relationMappings',
      () => convertRelations(this, this.definition.relations, this.app.models),
      {}
    )
  }

  static get jsonSchema() {
    return this._getCached(
      'jsonSchema',
      () => {
        const schema = convertSchema({
          type: 'object',
          properties: this.definition.properties
        })
        addRelationSchemas(this, schema.properties)
        // Merge in root-level schema additions
        assignDeeply(schema, this.definition.schema)
        return {
          $id: this.name,
          ...schema
        }
      },
      {}
    )
  }

  static get virtualAttributes() {
    // Leverage Objection's own mechanism called `virtualAttributes` to handle
    // `computedAttributes` when setting JSON data.
    return this.computedAttributes
  }

  static get jsonAttributes() {
    return this._getCached(
      'jsonSchema:jsonAttributes',
      () =>
        this.getAttributes(
          ({ type, specificType, computed }) => (
            !computed &&
            !specificType &&
            (type === 'object' || type === 'array')
          )
        ),
      []
    )
  }

  static get booleanAttributes() {
    return this._getCached(
      'jsonSchema:booleanAttributes',
      () =>
        this.getAttributes(
          ({ type, computed }) => !computed && type === 'boolean'
        ),
      []
    )
  }

  static get dateAttributes() {
    return this._getCached(
      'jsonSchema:dateAttributes',
      () =>
        this.getAttributes(
          ({ type, computed }) => !computed && type === 'date'
        ),
      []
    )
  }

  static get datetimeAttributes() {
    return this._getCached(
      'jsonSchema:datetimeAttributes',
      () =>
        this.getAttributes(
          ({ type, computed }) => (
            !computed && ['datetime', 'timestamp'].includes(type)
          )
        ),
      []
    )
  }

  static get computedAttributes() {
    return this._getCached(
      'jsonSchema:computedAttributes',
      () => this.getAttributes(({ computed }) => computed),
      []
    )
  }

  static get hiddenAttributes() {
    return this._getCached(
      'jsonSchema:hiddenAttributes',
      () => this.getAttributes(({ hidden }) => hidden),
      []
    )
  }

  // The property marked with `version: true`, see `controllers/version.js`:
  static get versionProperty() {
    return this._getCached(
      'jsonSchema:versionProperty',
      () => {
        const names = this.getAttributes(({ version }) => version)
        if (names.length > 1) {
          throw new ModelError(
            this,
            `Invalid version properties: ${names.join(', ')}. Only one ` +
            'property can be the version.'
          )
        }
        const [name = null] = names
        const type = name && this.getProperty(name)!.type
        if (name && !['timestamp', 'integer'].includes(type)) {
          throw new ModelError(
            this,
            `Invalid version property '${name}' of type '${type}'. ` +
            `Versions are of type 'timestamp' or 'integer'.`
          )
        }
        return name
      },
      null
    )
  }

  // The version that follows `version`: the integer plus one, or the current
  // time:
  static getNextVersion(version: number | Date | null) {
    // Integer versions are numbers:
    return this.getProperty(this.versionProperty)!.type === 'integer'
      ? ((version as number | null) ?? 0) + 1
      : new Date()
  }

  static getProperty(name: string): SchemaObject | null {
    let property = this.definition.properties[name]
    // Expand $refs so we can even find properties that uses definitions:
    if (property?.$ref) {
      const { $ref, ...schema } = property
      const definition = this.jsonSchema.definitions?.[$ref]
      if (definition) {
        property = {
          ...schema,
          ...definition
        }
      }
    }
    // `discriminator`/`oneOf`/`anyOf`/`allOf` schemas don't always carry an
    // explicit top-level `type`, so callers checking `property.type` (e.g.
    // `loadDataPath()`, which gates traversal of nested data paths on the
    // root being object/array) reject them. Fill in the type when it can be
    // inferred unambiguously: a `discriminator` implies an object, and a
    // homogeneous `oneOf`/`anyOf`/`allOf` adopts its branches' shared type.
    if (property && !property.type) {
      if (property.discriminator) {
        property = { ...property, type: 'object' }
      } else {
        const branches = property.oneOf || property.anyOf || property.allOf
        const types = new Set(
          branches?.map((branch: SchemaObject) => branch?.type).filter(Boolean)
        )
        if (types.size === 1) {
          property = { ...property, type: [...types][0] }
        }
      }
    }
    return property ?? null
  }

  static getAttributes(filter: (property: SchemaObject) => boolean) {
    return Object.keys(this.definition.properties).filter(name =>
      filter(this.getProperty(name)!)
    )
  }

  // Cached values are of any type:
  static _getCached(
    identifier: string,
    calculate: () => any,
    empty: any = {}
  ): any {
    let cache: CacheEntries = getMeta(this, 'cache', {})
    // Use a simple dependency tracking mechanism with cache identifiers that
    // can be children of other cached values, e.g.:
    // 'jsonSchema:jsonAttributes' as a child of 'jsonSchema', so that whenever
    // 'jsonSchema' changes, all cached child values  are invalidated.
    // `split()` returns at least one part:
    let entry!: CacheEntry
    for (const part of identifier.split(':')) {
      entry = cache[part] = (
        cache[part] ||
        {
          cache: {},
          value: undefined
        }
      )
      cache = entry.cache
    }
    if (entry?.value === undefined) {
      // Temporarily set cache to an empty object to prevent endless
      // recursion with interdependent jsonSchema related calls...
      entry.value = empty
      entry.value = calculate()
      // Clear child dependencies once parent value has changed:
      entry.cache = {}
    }
    return entry?.value
  }

  static getRelatedRelations(): Relation[] {
    return getMeta(this, 'relatedRelations', [])
  }

  // Override propertyNameToColumnName() / columnNameToPropertyName() to not
  // rely on $formatDatabaseJson() /  $parseDatabaseJson() do detect naming
  // conventions but assume simply that they're always the same.
  // This is fine since we can now change naming at Knex level.
  // See knexSnakeCaseMappers()

  // @override
  static propertyNameToColumnName(propertyName: string) {
    return propertyName
  }

  // @override
  static columnNameToPropertyName(columnName: string) {
    return columnName
  }

  // @override
  $setJson(json: PlainObject, options?: ModelOptions) {
    options ||= {}
    const callInitialize = (
      // Only call initialize when:
      // 1. we're not partially patching:
      !options.patch &&
      // 2. $initialize() is actually doing something:
      this.$initialize !== Model.prototype.$initialize &&
      // 3. the data is not just a reference:
      !this.constructor.isReference(json)
    )
    if (!callInitialize || options.skipValidation) {
      super.$setJson(json, options)
      if (callInitialize) {
        this.$initialize()
      }
    } else {
      // If validation isn't skipped or the model provides its own $initialize()
      // method, call $setJson() with patch validation first to not complain
      // about missing fields, then perform a full validation after calling
      // $initialize(), to give the model a chance to configure itself.
      super.$setJson(json, {
        ...options,
        patch: true,
        skipParseRelations: true
      })
      // Parse the relations with the original options, so related models are
      // initialized and validated like this model, before $initialize() is
      // called on it:
      if (!options.skipParseRelations) {
        ensureModel(this.constructor, this, options)
      }
      this.$initialize()
      this.$validate(this, options)
    }
    return this
  }

  // @override
  $formatDatabaseJson(json: PlainObject) {
    const { constructor } = this
    for (const key of constructor.datetimeAttributes) {
      const date = json[key]
      if (date?.toISOString) {
        json[key] = date.toISOString()
      }
    }
    for (const key of constructor.dateAttributes) {
      const date = json[key]
      if (date?.toISOString) {
        // Store dates as their plain date, as the database ignores the
        // time zone when casting a timestamp to a date.
        json[key] = formatPlainDate(date)
      }
    }
    if (constructor.isSQLite()) {
      // SQLite does not support boolean natively and needs conversion...
      for (const key of constructor.booleanAttributes) {
        const bool = json[key]
        if (bool !== undefined) {
          json[key] = bool ? 1 : 0
        }
      }
    }
    // Remove the computed properties so they don't attempt to get set.
    for (const key of constructor.computedAttributes) {
      delete json[key]
    }
    // Store files without `url`, see `formatDatabaseFile()`:
    constructor._mapAssetFiles(json, formatDatabaseFile)
    // NOTE: No need to normalize the identifiers in the JSON in case of
    // normalizeDbNames, as this already happens through
    // knex.config.wrapIdentifier(), see Application.js
    return super.$formatDatabaseJson(json)
  }

  // @override
  $parseDatabaseJson(json: PlainObject, options?: PlainObject) {
    const { constructor } = this
    json = super.$parseDatabaseJson(json, options)
    if (constructor.isSQLite()) {
      // SQLite does not support boolean natively and needs conversion...
      for (const key of constructor.booleanAttributes) {
        const bool = json[key]
        if (bool !== undefined) {
          json[key] = !!bool
        }
      }
    }
    // Also run through normal $parseJson(), for handling of `Date` and
    // `AssetFile`.
    return this.$parseJson(json, { trusted: true })
  }

  // @override
  $parseJson(json: PlainObject, { trusted = false }: ModelOptions = {}) {
    const { constructor } = this
    for (const key of [
      ...constructor.dateAttributes,
      ...constructor.datetimeAttributes
    ]) {
      const date = json[key]
      if (date !== undefined) {
        // Parse plain dates like `2026-05-14` as local midnight, which is
        // also how Postgres reads them for timestamps.
        // `isString()` also admits `String` objects, which convert:
        json[key] = isString(date)
          ? parsePlainDate(date as string) ?? new Date(date as string)
          : date
      }
    }
    // Convert plain asset files objects to AssetFile instances with references
    // to the linked storage.
    this.constructor._forEachAssetFile(json, (file, storage) => {
      storage.convertAssetFile(file, { trusted })
    })
    return json
  }

  // @override
  $formatJson(json: PlainObject) {
    const { constructor } = this
    // Remove hidden attributes.
    for (const key of constructor.hiddenAttributes) {
      delete json[key]
    }
    // Return dates as their plain date, see `$formatDatabaseJson()`.
    for (const key of constructor.dateAttributes) {
      const date = json[key]
      if (date?.toISOString) {
        json[key] = formatPlainDate(date)
      }
    }
    // Sign asset files so clients can send them back with valid signatures.
    // Clone file objects to avoid mutating the model's internals.
    constructor._signAssetFiles(json)
    return json
  }

  // Graph handling

  $filterGraph(modelGraph: unknown, expr: string | PlainObject) {
    return filterGraph(this.constructor, modelGraph, expr)
  }

  async $populateGraph(
    modelGraph: unknown,
    expr: string | PlainObject,
    trx?: objection.TransactionOrKnex
  ) {
    return populateGraph(this.constructor, modelGraph, expr, trx)
  }

  static filterGraph(modelGraph: unknown, expr: string | PlainObject) {
    return filterGraph(this, modelGraph, expr)
  }

  static async populateGraph(
    modelGraph: unknown,
    expr: string | PlainObject,
    trx?: objection.TransactionOrKnex
  ) {
    return populateGraph(this, modelGraph, expr, trx)
  }

  static getPropertyOrRelationAtDataPath(dataPath: OrArrayOf<string>) {
    // Finds the property or relation at the given the dataPath of the model by
    // parsing the dataPath and matching it to its relations and properties.
    const parsedDataPath = parseDataPath(dataPath)
    let index = 0

    const getResult = ({
      property = null,
      relation = null,
      wildcard = null
    }: {
      property?: SchemaObject | null
      relation?: Relation | null
      wildcard?: string | null
    } = {}) => {
      const found = !!(property || relation || wildcard)
      const name = wildcard ? '*' : parsedDataPath[index]
      const next = index + 1
      const dataPath = found
        ? normalizeDataPath(parsedDataPath.slice(0, next))
        : null
      const nestedDataPath = found
        ? normalizeDataPath(parsedDataPath.slice(next))
        : null
      // Only a relation found at the end of the data-path includes its own
      // token. A property's token is excluded from the path to its relation,
      // and so are array wildcards, as objection reads them as all relations.
      const expression = found
        ? parsedDataPath
            .slice(0, relation && !property ? next : index)
            .filter(token => token !== '*')
            .join('.') +
          (property ? `(@${name})` : '')
        : null
      return {
        property,
        relation,
        wildcard,
        dataPath,
        nestedDataPath,
        name,
        expression
      }
    }

    const [firstToken, ...otherTokens] = parsedDataPath
    const property = this.getProperty(firstToken)
    if (property) {
      return getResult({ property })
    } else if (firstToken === '*' || firstToken === '**') {
      return getResult({ wildcard: firstToken })
    } else {
      let relation = this.getRelations()[firstToken]
      if (relation) {
        let { relatedModelClass } = relation
        for (const token of otherTokens) {
          index++
          const property = relatedModelClass.definition.properties[token]
          if (property) {
            return getResult({ property, relation })
          } else if (token === '*') {
            if (relation.isOneToOne()) {
              // Do not support wildcards on one-to-one relations:
              return getResult() // Not found.
            } else {
              continue
            }
          } else if (token === '**') {
            throw new ModelError(
              this,
              'Deep wildcards on relations are unsupported.'
            )
          } else {
            // Found a relation? Keep iterating.
            relation = relatedModelClass.getRelations()[token]
            if (relation) {
              relatedModelClass = relation.relatedModelClass
            } else {
              return getResult() // Not found.
            }
          }
        }
        // Still here? Found a relation at the end of the data-path.
        return getResult({ relation })
      }
    }
    return getResult()
  }

  // @override
  static relatedQuery(
    relationName: string,
    trx?: objection.TransactionOrKnex
  ) {
    // https://github.com/Vincit/objection.js/issues/1720
    return super.relatedQuery(relationName, trx).alias(relationName)
  }

  // @override
  static modifierNotFound(query: QueryBuilder, modifier: string) {
    if (isString(modifier)) {
      if (query.modelClass().hasScope(modifier)) {
        return query.applyScope(
          modifier,
          // Pass `false` for `checkAllowedScopes`, to always allow scopes
          // that are defined on relations to be applied.
          false
        )
      }
      // Now check possible scope prefixes and handle them:
      switch (modifier[0]) {
        case '^': // Eager-applied scope:
          // Always apply eager-scopes, even if the model itself doesn't know
          // it. The scope may still be known in eager-loaded relations.
          // Note: `applyScope()` will handle the '^' sign.
          return query.applyScope(
            modifier,
            // Pass `false` for `checkAllowedScopes`, to always allow scopes
            // that are defined on relations to be applied.
            false
          )
        case '!': // Ignore scope:
          return query.ignoreScope(modifier.slice(1))
        case '@': // Select column:
          return query.select(modifier.slice(1))
        case '~': // omit column:
          return query.omit(modifier.slice(1))
        case '*': // Select all columns:
          if (modifier === '*') {
            return query.select('*')
          }
          break
      }
    }
    super.modifierNotFound(query, modifier)
  }

  // @override
  static createNotFoundError(ctx: objection.QueryContext, error?: unknown) {
    // Objection.js passes `{}` as the default error data, which only replaces
    // the message reporting the id when it actually holds anything:
    const hasErrorData = isPlainObject(error) ? !isEmpty(error) : !!error
    return new NotFoundError(
      hasErrorData
        ? error
        : ctx.byId
          ? `'${this.name}' model with id ${ctx.byId} not found`
          : `'${this.name}' model not found`
    )
  }

  // @override
  static createValidator() {
    // Use a shared validator per app, so model schema can reference each other.
    // NOTE: The Dito.js Validator class creates and manages this shared
    // Objection Validator instance for us, we just need to return it here:
    return this.app.validator
  }

  // @override
  static createValidationError({
    type,
    message,
    errors,
    options,
    json
  }: {
    type: string
    message?: string
    errors: Parameters<Application['createValidationError']>[0]['errors']
    options?: ModelOptions & { dataPath?: string }
    json?: PlainObject
  }) {
    switch (type) {
      case 'ModelValidation':
        return this.app.createValidationError({
          type,
          message: (
            message ||
            `The provided data for the ${this.name} model is not valid`
          ),
          errors,
          options,
          json
        })
      case 'RelationExpression':
      case 'UnallowedRelation':
        return new RelationError({ type, message, errors })
      case 'InvalidGraph':
        return new GraphError({ type, message, errors })
      default:
        return new ResponseError({ type, message, errors })
    }
  }

  // @override
  static QueryBuilder = QueryBuilder

  // https://vincit.github.io/objection.js/api/model/static-properties.html#static-cloneobjectattributes
  static cloneObjectAttributes = false

  // Only pick properties for database JSON that is mentioned in the schema.
  static pickJsonSchemaProperties = true

  // See https://gitter.im/Vincit/objection.js?at=5a81f859ce68c3bc7479d65a
  static useLimitInFirst = true

  static get definition(): ModelDefinition {
    // Check if we already have a definition object for this class and return it
    return getMeta(this, 'definition', () => {
      const definition = {}

      const setDefinition = (
        name: DefinitionName,
        property: PropertyDescriptor
      ) => {
        Object.defineProperty(definition, name, {
          ...property,
          enumerable: true
        })
      }

      const getDefinition = (name: DefinitionName) => {
        let modelClass: object = this
        // Collect ancestor values for proper inheritance.
        // NOTE: values are collected in sequence of inheritance, from sub-class
        // to super-class. To go from super-class to sub-class when merging,
        // `mergeReversed()` is used to prevent wrong overrides.
        // `mergeAsReversedArrays()` can be used to keep arrays of inherited
        // values per key, see `definitions.hooks`.
        // The definitions that the model classes declare, of any shape:
        const values: any[] = []
        while (modelClass !== objection.Model) {
          // Only consider model classes that actually define `name` property.
          if (name in modelClass) {
            // Use reflection through getOwnPropertyDescriptor() to be able to
            // call the getter on `this` rather than on `modelClass`. This can
            // be used to provide abstract base-classes and have them create
            // their relations for `this` inside `get relations()` accessors.
            const desc = Object.getOwnPropertyDescriptor(modelClass, name)
            if (desc) {
              const value = desc.get?.call(this) || desc.value
              if (value) {
                values.push(value)
              }
            }
          }
          modelClass = Object.getPrototypeOf(modelClass)
        }
        // To prevent endless recursion with interdependent calls related to
        // properties, override definition before calling handler():
        setDefinition(name, {
          configurable: true,
          value: {}
        })
        try {
          const merged = definitions[name].call(this, values)
          // Once calculated, override getter with final merged value.
          setDefinition(name, {
            configurable: false,
            value: merged
          })
          return merged
        } catch (error) {
          // The definitions throw errors:
          throw new ModelError(this, (error as Error).message)
        }
      }

      // If no definition object was defined yet, create one with accessors for
      // each entry in `definitions`. Each of these getters when called merge
      // definitions up the inheritance chain and store the merged result in
      // `modelClass.definition[name]` for further caching.
      for (const name of Object.keys(definitions) as DefinitionName[]) {
        setDefinition(name, {
          configurable: true,
          get: () => getDefinition(name)
        })
      }
      return definition
    })
  }

  // Hooks

  $emit(event: string, ...args: unknown[]) {
    return this.constructor.emit(event, this, ...args)
  }

  static beforeFind(args: objection.StaticHookArguments<objection.Model>) {
    return this._emitStaticHook('before:find', args)
  }

  static afterFind(args: objection.StaticHookArguments<objection.Model>) {
    return this._emitStaticHook('after:find', args)
  }

  static beforeInsert(args: objection.StaticHookArguments<objection.Model>) {
    return this._emitStaticHook('before:insert', args)
  }

  static afterInsert(args: objection.StaticHookArguments<objection.Model>) {
    return this._emitStaticHook('after:insert', args)
  }

  static beforeUpdate(args: objection.StaticHookArguments<objection.Model>) {
    return this._emitStaticHook('before:update', args)
  }

  static afterUpdate(args: objection.StaticHookArguments<objection.Model>) {
    return this._emitStaticHook('after:update', args)
  }

  static beforeDelete(args: objection.StaticHookArguments<objection.Model>) {
    return this._emitStaticHook('before:delete', args)
  }

  static afterDelete(args: objection.StaticHookArguments<objection.Model>) {
    return this._emitStaticHook('after:delete', args)
  }

  static async _emitStaticHook(
    event: string,
    originalArgs: objection.StaticHookArguments<objection.Model>
  ) {
    const listeners = this.listeners(event)
    if (listeners.length > 0) {
      // Static hooks are emitted in sequence (but each event can be async), and
      // results are passed through and returned in the end.
      let { result } = originalArgs
      // The result of any event handler will override `args.result` in the call
      // of the next handler in sequence. As `StaticHookArguments` in Objection
      // is private, use a JS inheritance trick here to override `args.result`:
      const args = Object.create(originalArgs, {
        type: {
          value: event
        },
        result: {
          get() {
            return result
          }
        }
      })
      for (const listener of listeners) {
        const res = await listener.call(this, args)
        if (res !== undefined) {
          result = res
        }
      }
      return result
    }
  }

  // Assets handling

  static _getAssetFiles(
    json: PlainObject,
    dataPaths = Object.keys(this.definition.assets!)
  ) {
    const files: { file: PlainObject; path: string; dataPath: string }[] = []
    // Overlapping data paths can reach the same location: it belongs to the
    // first data path that reaches it.
    const filePaths = new Set()
    for (const dataPath of dataPaths) {
      // Wildcard data paths (e.g. `**.file`) expand to multiple concrete
      // paths, each with its own location. Ignore data paths that don't
      // resolve, e.g. missing parents.
      const entries = getEntriesAtDataPath(json, dataPath, noop)
      for (const [path, value] of Object.entries(entries)) {
        for (const [index, file] of asArray(value).entries()) {
          const filePath = isArray(value) ? `${path}/${index}` : path
          if (file && !filePaths.has(filePath)) {
            filePaths.add(filePath)
            files.push({ file, path: filePath, dataPath })
          }
        }
      }
    }
    return files
  }

  static _forEachAssetFile(
    json: PlainObject,
    callback: (file: PlainObject, storage: Storage) => void
  ) {
    const { assets } = this.definition
    if (assets) {
      for (const { file, dataPath } of this._getAssetFiles(json)) {
        callback(file, this.app.getStorage(assets[dataPath].storage))
      }
    }
  }

  static _mapAssetFiles(
    json: PlainObject,
    callback: (file: PlainObject, storage: Storage) => PlainObject
  ) {
    const { assets } = this.definition
    if (assets) {
      // Write each file back to its own location, into copies of the objects
      // along its path, as nested objects are shared with the model:
      const copies = new Set()
      for (const { file, path, dataPath } of this._getAssetFiles(json)) {
        const storage = this.app.getStorage(assets[dataPath].storage)
        const parts = parseDataPath(path)
        // Data paths have at least one part:
        const last = parts.pop()!
        let parent = json
        for (const part of parts) {
          let value = parent[part]
          if (!copies.has(value)) {
            value = parent[part] = isArray(value) ? [...value] : { ...value }
            copies.add(value)
          }
          parent = value
        }
        parent[last] = callback(file, storage)
      }
    }
  }

  static _signAssetFiles(json: PlainObject) {
    this._mapAssetFiles(json, (file, storage) => {
      const signed = { ...file }
      storage.signAssetFile(signed)
      return signed
    })
  }

  // Every update advances the version of the record, so that saves from
  // records loaded before fail. Integer versions count up in the database,
  // from 0 if they are null:
  static _configureVersionHooks(name: string) {
    const isInteger = this.getProperty(name)!.type === 'integer'
    this.on('before:update', ({ inputItems }) => {
      for (const item of inputItems) {
        item[name] = isInteger
          ? objection.raw('coalesce(??, 0) + 1', [name])
          : new Date()
      }
    })
  }

  static _configureAssetsHooks(assets: PlainObject) {
    const assetDataPaths = Object.keys(assets)
    this.on(
      [
        'before:insert',
        'before:update',
        'before:delete'
      ],
      async ({ type, transaction, inputItems, asFindQuery }) => {
        const isInsert = type === 'before:insert'
        const isDelete = type === 'before:delete'
        // Figure out which asset data paths where actually present in the
        // submitted data, and only compare these. But when deleting, use all.
        const dataPaths = isDelete
          ? assetDataPaths
          : assetDataPaths.filter(
              dataPath => (
                // Skip check for wildcard data-paths.
                /^\*\*?/.test(dataPath) ||
                // Only keep normal data paths that match present properties,
                // in any of the items that inserts may write at once.
                inputItems.some(
                  (item: PlainObject) => parseDataPath(dataPath)[0] in item
                )
              )
            )
        // `dataPaths` is empty in the case of an update/insert that does not
        // affect the assets.
        if (dataPaths.length === 0) return

        // Load the model's asset files in their current state before the query
        // is executed. For deletes, load the data for all asset data-paths.
        // Otherwise, only load the columns present in the input data.
        const beforeItems = isInsert
          ? []
          : isDelete
            ? // When deleting, it's ok to load all columns when data-paths
              // contain wildcards unfiltered, since `afterItems` will be empty
              // anyway.
              await loadAssetDataPaths(asFindQuery(), dataPaths)
            : await asFindQuery().select(
                // Select only the properties that are present in the data,
                // and which aren't the result of computed properties.
                Object.keys(inputItems[0]).filter(key => {
                  const property = this.getProperty(key)
                  return property && !property.computed
                })
              )
        // Updates apply their data to each of the records:
        const afterItems = isInsert
          ? inputItems
          : isDelete
            ? []
            : beforeItems.map(() => inputItems[0])

        const beforeFilesPerDataPath = getFilesPerAssetDataPath(
          this,
          beforeItems,
          dataPaths
        )
        const afterFilesPerDataPath = getFilesPerAssetDataPath(
          this,
          afterItems,
          dataPaths
        )

        const importedFiles: PlainObject[] = []
        const modifiedFiles: PlainObject[] = []
        // Remove imported files again if the transaction is rolled back, also
        // when a later data path fails. Knex only rejects `executionPromise`
        // for rollbacks with an error, so rollbacks without one keep them.
        transaction?.executionPromise
          ?.catch(async (error: Error) => {
            if (importedFiles.length > 0) {
              console.info(
                `Received '${error}', removing imported files again: ${
                  importedFiles.map(file => `'${file.name}'`)
                }`
              )
              await mapConcurrently(
                importedFiles,
                file => file.storage.removeFile(file)
              )
            }
            if (modifiedFiles.length > 0) {
              // TODO: `modifiedFiles` should be restored as well, but that's
              // far from trivial since no backup is kept in
              // `handleModifiedAssets()`
              console.warn(
                `Unable to restore these already modified files: ${
                  modifiedFiles.map(file => `'${file.name}'`)
                }`
              )
            }
          })
          // Nobody awaits the removal, so report its errors to the app:
          .catch((error: Error) => this.app.emit('error', error))

        for (const dataPath of dataPaths) {
          const storage = this.app.getStorage(assets[dataPath].storage)
          const beforeFiles = beforeFilesPerDataPath[dataPath]
          const afterFiles = afterFilesPerDataPath[dataPath]
          const beforeByKey = groupBy(beforeFiles, 'key')
          const afterByKey = groupBy(afterFiles, 'key')
          // Each occurrence of a file counts as one reference:
          const addedFiles = getExtraFiles(afterByKey, beforeByKey)
          const removedFiles = getExtraFiles(beforeByKey, afterByKey)
          const changedFiles = afterFiles.filter(file => {
            const beforeFile = beforeByKey[file.key]?.[0]
            return beforeFile && !equals(file, beforeFile)
          })
          // Also handle files where the data property is changed before
          // update / patch, meaning the file's content is replaced.
          // NOTE: This will change the content for all the references to it,
          // and so should only really be used when there's only one reference.
          const filesWithChangedData = afterFiles.filter(
            file => file.data && beforeByKey[file.key]
          )
          importedFiles.push(
            ...(await this.app.handleAddedAndRemovedAssets(
              storage,
              addedFiles,
              removedFiles,
              changedFiles,
              transaction,
              { maxSize: assets[dataPath].maxSize }
            ))
          )
          modifiedFiles.push(
            ...(await this.app.handleModifiedAssets(
              storage,
              filesWithChangedData,
              transaction
            ))
          )
        }
      }
    )
  }
}

const metaMap = new WeakMap()

// The meta data of model classes, of any type:
function getMeta(modelClass: ModelClass, key: string, value: unknown): any {
  let meta = metaMap.get(modelClass)
  if (!meta) {
    metaMap.set(modelClass, (meta = {}))
  }
  if (!(key in meta)) {
    meta[key] = isFunction(value) ? value() : value
  }
  return meta[key]
}

function loadAssetDataPaths(query: QueryBuilder, dataPaths: string[]) {
  return dataPaths.reduce(
    (query, dataPath) => query.loadDataPath(dataPath),
    query
  )
}

const noop = () => {}

function getFilesPerAssetDataPath(
  modelClass: ModelClass,
  items: OrArrayOf<PlainObject>,
  dataPaths: string[]
) {
  const filesPerDataPath: Record<string, PlainObject[]> = Object.fromEntries(
    dataPaths.map(dataPath => [dataPath, []])
  )
  for (const item of asArray(items)) {
    const files = modelClass._getAssetFiles(item, dataPaths)
    for (const { file, dataPath } of files) {
      filesPerDataPath[dataPath].push(file)
    }
  }
  return filesPerDataPath
}

// Collect the files that occur more often in `filesByKey` than in
// `otherFilesByKey`, one for each additional occurrence:
function getExtraFiles(
  filesByKey: Record<string, PlainObject[]>,
  otherFilesByKey: Record<string, PlainObject[]>
) {
  return Object.entries(filesByKey).flatMap(
    ([key, files]) => files.slice(otherFilesByKey[key]?.length ?? 0)
  )
}
