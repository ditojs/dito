import type * as objection from 'objection'
import type { ModelOptions as ObjectionModelOptions } from 'objection'
import type { Knex } from 'knex'
import type {
  Class,
  ConditionalKeys,
  Constructor,
  SetOptional,
  Simplify
} from 'type-fest'
import type { DateFormat, NumberFormat, TimeFormat } from '@ditojs/utils'
import type { Application } from '@ditojs/app'
import type { ObjectionAdapter } from '../ObjectionAdapter.ts'
import type { Validator } from '../schema/Validator.ts'
import type { NotFoundError, ResponseError } from '@ditojs/app'
import type { EventEmitter } from '@ditojs/app'
import type { KnexHelper } from '../lib/KnexHelper.ts'
import type { AssetFile, AssetFileObject } from '@ditojs/app'
import type {
  PartialDitoModelGraph,
  QueryBuilder,
  QueryFilterDefinition
} from '../query/QueryBuilder.types.ts'
import type { QueryFilterTypes } from '../query/QueryFilters.ts'
import type {
  Schema,
  UnionToIntersection
} from '../schema/Schema.types.ts'
import type {
  Id,
  ModelAsset,
  ModelAssets,
  ModelDefinition,
  Relation,
  RelationType
} from './Model.ts'
import type { Storage } from '@ditojs/app'
import type {
  LiteralUnion,
  OrArrayOf,
  OrPromiseOf,
  PlainObject,
  SchemaObject
} from '../types.ts'

type OrReadOnly<T> = Readonly<T> | T

type RelatedModel<T> = T extends (infer U)[]
  ? U extends Model
    ? U
    : never
  : T extends Model
    ? T
    : never

type ModelName<T extends Model, $Models, R = ResolveModels<$Models>> = {
  [K in keyof R]: R[K] extends Class<T> ? K : never
}[keyof R]

type ResolveModels<$Models> = $Models extends Promise<infer M> ? M : $Models

type OnlyModels<$Models, R = ResolveModels<$Models>> = {
  [K in keyof R as R[K] extends ModelClass ? K : never]: R[K]
}

type HasModels<$Models> = keyof OnlyModels<$Models> extends never ? false : true

type ModelRef<T extends Model, $Models> =
  HasModels<$Models> extends true
    ? `${ModelName<T, $Models> & string}.${keyof SerializedModel<T> & string}`
    : string

type AnyModelRef<$Models> =
  HasModels<$Models> extends true
    ? `${string}.${string}`
    : string

type RelationTypeForProperty<T> = T extends Model[]
  ? 'hasMany' | 'manyToMany'
  : T extends Model
    ? 'belongsTo' | 'hasOne' | 'hasOneThrough'
    : RelationType

/**
 * A model relation definition describing how two models are associated.
 *
 * When used with type arguments, provides type-safe `from`/`to` strings
 * and narrows `relation` based on the property type (array vs single
 * model).
 *
 * @example
 * ```ts
 * // Untyped — accepts any relation definition:
 * const rel: ModelRelation = {
 *   relation: 'hasMany',
 *   from: 'Tag.id',
 *   to: 'Task.tagId'
 * }
 * ```
 *
 * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/relations.md|Relations}
 */
export interface ModelRelation<
  $Owner extends Model = Model,
  $Related extends Model = Model,
  $Models = unknown,
  $PropertyType = unknown
> {
  /**
   * The type of relation
   *
   * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/relations.md#relation-types|Relation Types}
   */
  relation: unknown extends $PropertyType
    ? RelationType
    : RelationTypeForProperty<$PropertyType>
  /**
   * The model and property name from which the relation is to be built, as a
   * string with both identifiers separated by '.', e.g.:
   * 'FromModelClass.fromPropertyName'
   */
  from: ModelRef<$Owner, $Models>
  /**
   * The model and property name to which the relation is to be built, as a
   * string with both identifiers separated by '.', e.g.:
   * 'ToModelClass.toPropertyName'
   */
  to: ModelRef<$Related, $Models>
  /**
   * An existing join model class or join table for through relations. Without
   * it, the join model class and table are built automatically.
   *
   * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/relations.md#join-models-and-tables|Join Models and Tables}
   */
  through?: {
    /**
     * The model and property name or table and column name of an existing
     * join model class or join table from which the through relation is to
     * be built, as a string with both identifiers separated by '.', e.g.:
     * 'FromModelClass.fromPropertyName'
     */
    from: AnyModelRef<$Models>
    /**
     * The model and property name or table and column name of an existing
     * join model class or join table to which the through relation is to be
     * built, as a string with both identifiers separated by '.', e.g.:
     * 'toModelClass.toPropertyName'
     */
    to: AnyModelRef<$Models>
    /**
     * List additional columns to be added to the related model.
     *
     * When working with a join model class or table, extra columns from it
     * can be added to the related model, as if it was define on its own
     * table. They then appear as additional properties on the related
     * model.
     */
    extra?: string[]
  }
  /**
   * Controls whether the relation is the inverse of another relation.
   *
   * This information is only required when working with through relations.
   * Without it, Dito.js wouldn't be able to tell which side of the relation is
   * on the left-hand side, and which is on the right-hand side when
   * automatically creating the join model class and table.
   */
  inverse?: boolean
  /**
   * Optionally overrides the related model class derived from
   * the `to` property. Can be specified as the name the model
   * was registered with or the model class itself.
   */
  modelClass?: string | Class<$Related>
  /**
   * Optionally, one or more scopes can be defined to be applied when
   * loading the relation's models. The scopes need to be defined in the
   * related model class' scopes definitions.
   */
  scope?: OrArrayOf<string>
  /**
   * Optionally, a filter to apply when loading the relation's models.
   * Accepts a Dito.js filter name/object (resolved via the related model's
   * filters), or a callback/find-filter object as an alias for `modify`.
   */
  filter?:
    | string
    | { [name: string]: unknown[] }
    | ((query: QueryBuilder<Model>) => void)
    | Record<string, unknown>
  /**
   * Controls whether the auto-inserted foreign key property should be marked as
   * nullable. This only makes sense on a 'belongsTo' relation, where the model
   * class holds the foreign key, and only when the foreign key isn't already
   * explicitly defined in the Model Properties.
   */
  nullable?: boolean
  /**
   * Controls whether the relation owns the models that it holds, or whether it
   * is simply relating to them, and a relation elsewhere is considered to be
   * their owner.
   */
  owner?: boolean
  /**
   * An optional modify callback or find-filter object to scope the relation
   * query. This is the Objection.js-native way to modify relation queries.
   *
   * As a function: `modify: query => query.where('active', true)`
   * As an object: `modify: { active: true }` (converted to a find-filter)
   */
  modify?:
    | ((query: QueryBuilder<Model>) => void)
    | Record<string, unknown>
  /**
   * The settings of strict graphs for the models of this relation in the
   * graph methods, e.g. `{ removed: 'preserve' }`, which override
   * the ones that Dito.js generates.
   */
  graphOptions?: objection.GraphRelationSettings
}

export type ModelProperty<T = any> = Schema<T> & {
  /** Marks the column as the primary key in the database. */
  primary?: boolean
  /**
   * Defines if the property is a foreign key.
   *
   * Finds the information about the related model in the relations definition
   * and adds a reference to the related model table in migrations, by calling
   * the .references(columnName).inTable(tableName) method.
   */
  foreign?: boolean
  /**
   * Marks the property that holds the model's version, a `timestamp` or an
   * `integer`. Member actions send it in the `Dito-Record-Version` header, and
   * saves that send it back fail with status 412 if the record changed since.
   * Every update writes the next version.
   *
   * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/controllers.md#stale-saves Stale saves}
   */
  version?: boolean
  /**
   * Adds an index to the database column in the migrations, by calling the
   * .index() method.
   */
  index?: boolean
  /**
   * Marks the column as nullable in the migrations, by calling the .nullable()
   * method.
   */
  nullable?: boolean
  /**
   * Adds a unique constraint to the table for the given column in the
   * migrations, by calling the .unique() method. If a string is provided, all
   * columns with the same string value for unique are grouped together in one
   * unique constraint, by calling .unique([column1, column2, …]).
   */
  unique?: boolean | string
  /**
   * Marks the column for a property of type 'integer' to be
   * unsigned in the migrations, by calling the .unsigned()
   * method.
   */
  unsigned?: boolean
  /**
   * Marks the property as computed.
   *
   * Computed properties are not present as columns in the database itself. They
   * can be created either by an SQL statement (SELECT … AS), or by a getter
   * accessor defined on the model. Computed properties are set when converting
   * to JSON if not present already, and removed again before data is sent to
   * the database.
   */
  computed?: boolean
  /**
   * Marks the property as hidden, so that it does not show up in data
   * converted to JSON.
   *
   * This can be used for sensitive data.
   */
  hidden?: boolean
}

/**
 * A scope function that modifies a query builder in-place
 * to apply filtering or ordering logic. The return value
 * is ignored at runtime.
 *
 * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/queries.md#scopes|Scopes}
 */
// Scopes, filters and modifiers are declared through methods, to make their
// parameters bivariant, so that models can type them with their own query
// builders, e.g. `QueryBuilder<MyModel>` instead of `QueryBuilder<Model>`.
export type ModelScope<$Model extends Model = Model> = {
  bivarianceHack(
    query: QueryBuilder<$Model>,
    applyParentScope: (query: QueryBuilder<$Model>) => QueryBuilder<$Model>
  ): QueryBuilder<$Model, any> | void
}['bivarianceHack']

/**
 * Map of scope names to scope functions, or to find-filter objects that are
 * applied through `find()`. Scopes can be
 * applied via `withScope()` on queries or set as defaults
 * on controllers.
 *
 * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/queries.md#scopes|Scopes}
 */
export type ModelScopes<$Model extends Model = Model> = Record<
  string,
  ModelScope<$Model> | Record<string, unknown>
>

/**
 * A query modifier function that transforms a query builder.
 * Modifiers are reusable query fragments applied via
 * `.modify('name')` on queries.
 */
export type ModelModifier<$Model extends Model = Model> = {
  bivarianceHack(query: QueryBuilder<$Model>, ...args: any[]): void
}['bivarianceHack']

/**
 * Map of modifier names to modifier functions.
 */
export type ModelModifiers<$Model extends Model = Model> = Record<
  string,
  ModelModifier<$Model>
>

/**
 * A filter handler function that modifies a query builder
 * based on external parameters (e.g. from URL query strings).
 */
export type ModelFilterFunction<$Model extends Model = Model> = {
  bivarianceHack(queryBuilder: QueryBuilder<$Model>, ...args: any[]): void
}['bivarianceHack']

/**
 * A model filter definition. Can be one of:
 *
 * - A **built-in filter** reference (`{ filter: 'text' }` or
 *   `{ filter: 'date-range' }`) with optional `properties`.
 * - A **custom filter** with a `handler` function, optional
 *   `parameters` schema for validation, and optional
 *   `response` schema.
 * - A bare **handler function** as shorthand.
 *
 * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/queries.md#filters|Filters}
 */
export type ModelFilter<$Model extends Model = Model> =
  | {
      filter: keyof QueryFilterTypes
      properties?: string[]
    }
  | {
      handler: ModelFilterFunction<$Model>
      parameters?: { [key: string]: Schema }
      response?: Schema
      // TODO: validate type
      validate?: any
    }
  | ModelFilterFunction<$Model>

/**
 * Map of filter names to filter definitions.
 *
 * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/queries.md#filters|Filters}
 */
export type ModelFilters<$Model extends Model = Model> = Record<
  string,
  ModelFilter<$Model>
>

export interface ModelOptions extends ObjectionModelOptions {
  graph?: boolean
  async?: boolean
  mutable?: boolean
  /** @internal */
  trusted?: boolean
  /** @internal */
  skipParseRelations?: boolean
  /** @internal */
  coerceTypes?: boolean
}

type ModelHookFunction<$Model extends Model, $Result> = (
  args: objection.StaticHookArguments<$Model, $Result>
) => void

/**
 * Map of lifecycle hook names to handler functions. Hook
 * names follow the pattern `'before:operation'` or
 * `'after:operation'` where operation is `find`, `insert`,
 * `update`, or `delete`. Keys can list several hooks separated
 * by commas, and values can be arrays of handlers.
 *
 * @example
 * ```ts
 * static hooks: ModelHooks<MyModel> = {
 *   'before:insert': ({ items }) => {
 *     for (const item of items) {
 *       item.createdAt = new Date()
 *     }
 *   }
 * }
 * ```
 */
export type ModelHooks<$Model extends Model = Model> = {
  [K in ModelHookKey]?: OrArrayOf<
    ModelHookFunction<$Model, ModelHookResults<$Model>[K]>
  >
} & {
  // Several hooks, separated by commas:
  [key: `${ModelHookKey},${string}`]: OrArrayOf<
    ModelHookFunction<$Model, ModelHookResults<$Model>[ModelHookKey]>
  >
}

// The `result` of each hook, in the shape that the query returns:
type ModelHookResults<$Model extends Model = Model> = {
  'before:find': undefined
  'after:find': $Model | $Model[] | undefined
  'before:insert': undefined
  'after:insert': $Model | $Model[]
  'before:update': undefined
  'after:update': number | $Model | $Model[] | undefined
  'before:delete': undefined
  'after:delete': number | $Model | $Model[] | undefined
}

type ModelHookKey = keyof ModelHookResults

// objection's static side, minus the members that dito types with its own
// `Model` and `QueryBuilder`. objection's versions use its own types, which
// these can't be compatible with, e.g. modifiers receive objection's
// QueryBuilder, while they always receive dito's at runtime. Dito mixes the
// event emitter and the knex helpers into the static side of models.
interface ObjectionModelStatic
  extends Omit<
    typeof objection.Model,
    | 'QueryBuilder'
    | 'modifiers'
    | 'query'
    | 'fromJson'
    | 'createNotFoundError'
    | 'getRelations'
    | 'getRelation'
  >,
    EventEmitter,
    Omit<KnexHelper, 'knex'> {
  new (): objection.Model
}
declare const ObjectionModel: ObjectionModelStatic

export declare class Model extends ObjectionModel {
  static QueryBuilder: typeof QueryBuilder

  static query<M extends Model>(
    this: Constructor<M>,
    trxOrKnex?: objection.TransactionOrKnex | null
  ): QueryBuilder<M, M[]>

  constructor(json?: Record<string, any>)

  /** @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/models.md#properties|Properties} */
  static properties: ModelProperties

  /** @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/relations.md|Relations} */
  static relations: ModelRelations

  /** @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/queries.md#scopes|Scopes} */
  static scopes: ModelScopes<Model>

  /** @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/queries.md#filters|Filters} */
  static filters: ModelFilters<Model>

  /**
   * Reusable named query fragments applied via
   * `.modify('name')` on query builders. Commonly used
   * to define shared select sets or filter conditions.
   *
   * @example
   * ```ts
   * // Define modifiers on a model:
   * static modifiers = {
   *   sharedSelects: query =>
   *     query.select('id', 'name', 'status'),
   *   whereActive: query =>
   *     query.where('active', true)
   * }
   *
   * // Use them on queries via QueryBuilder.modify():
   * query.modify('sharedSelects').modify('whereActive')
   * ```
   */
  static modifiers: ModelModifiers<Model>

  /**
   * Additional JSON Schema properties that are deep-merged
   * into the model's compiled schema (built from
   * {@link Model.properties}). Used for example to add
   * a custom `validate` function for cross-field validation.
   *
   * @example
   * ```ts
   * static schema = {
   *   validate({ data, options }) {
   *     if (!data.name) {
   *       throw new Error('Name is required')
   *     }
   *     return true
   *   }
   * }
   * ```
   */
  static schema: Partial<Schema>

  static hooks: ModelHooks<Model>

  static assets: ModelAssets

  /**
   * Model options, merged from the class hierarchy into `definition.options`,
   * e.g. `usernameProperty` of {@link UserMixin}.
   */
  static options: Record<string, any>

  /** The merged definition object, assembled from the class hierarchy. */
  static get definition(): ModelDefinition

  /** Derived from class name (removes 'Model' suffix). */
  static get tableName(): string
  /** Returns the primary key column(s). */
  static get idColumn(): string | string[]
  /**
   * Returns the cached converted relation mappings for
   * the model.
   */
  static get relationMappings(): Record<
    string,
    objection.RelationMapping<Model>
  >

  /** Returns the cached converted JSON schema. */
  static get jsonSchema(): Record<string, any>
  /** Aliases `computedAttributes`. */
  static get virtualAttributes(): string[]

  static get jsonAttributes(): string[]
  static get booleanAttributes(): string[]
  /** The `date` attributes, stored and returned as plain dates. */
  static get dateAttributes(): string[]
  /** The `datetime` and `timestamp` attributes. */
  static get datetimeAttributes(): string[]
  static get computedAttributes(): string[]
  static get hiddenAttributes(): string[]
  /** The property marked with `version: true`, or `null`. */
  static get versionProperty(): string | null

  /** The application instance this model is registered with. */
  static app: Application
  static adapter: ObjectionAdapter
  /** Whether the model has been initialized by the application. */
  static isInitialized: boolean
  /** Whether to deep-clone object attributes on read. */
  static cloneObjectAttributes: boolean
  /**
   * Only pick properties defined in jsonSchema
   * for database JSON.
   */
  static pickJsonSchemaProperties: boolean
  /** Whether to use LIMIT 1 in first() queries. */
  static useLimitInFirst: boolean

  /** Called by the application during model registration. */
  static configure(adapter: ObjectionAdapter): void
  /**
   * Called by the application after all models are configured, before
   * `initialize()`. Overrides need to call `super.setup()`.
   * @overridable
   */
  static setup(): void
  /**
   * Async initialization hook. Override in subclasses for
   * setup that requires async operations.
   * @overridable
   */
  static initialize(): void | Promise<void>

  /**
   * Creates a model instance from JSON data. Dito's
   * override adds async validation support: returns a
   * Promise when `options.async` is true.
   * @override
   */
  static fromJson<M extends Model>(
    this: Constructor<M>,
    json: Record<string, any>,
    options: ModelOptions & { async: true }
  ): Promise<M>

  static fromJson<M extends Model>(
    this: Constructor<M>,
    json: Record<string, any>,
    options?: ModelOptions & { async?: false }
  ): M

  static fromJson<M extends Model>(
    this: Constructor<M>,
    json: Record<string, any>,
    options?: ModelOptions
  ): M | Promise<M>

  /** Returns the named scope function, if defined. */
  static getScope(name: string): ModelDefinition['scopes'][string] | undefined
  /** Returns whether the model has the named scope. */
  static hasScope(name: string): boolean
  /**
   * Creates a reference instance containing only the
   * identifier properties.
   */
  static getReference(
    modelOrId: Model | Id | Id[] | Record<string, any>,
    includeProperties?: string[]
  ): Model

  /** Returns whether the given value is a model reference. */
  static isReference(obj: unknown): boolean
  /** Returns the named property definition, if found. */
  static getProperty(name: string): ModelProperty | null
  /** Returns the model's query modifiers. */
  static getModifiers(): ModelModifiers

  /**
   * Returns property names matching the given filter
   * function.
   */
  static getAttributes(
    filter: (property: ModelProperty) => boolean | undefined
  ): string[]

  /** Returns relations where this model is the related side. */
  static getRelatedRelations(): Relation[]
  static getRelations(): Record<string, Relation>
  static getRelation(name: string): Relation

  /**
   * Maps property names to column names (identity
   * function — naming is handled at Knex level).
   * @override
   */
  static propertyNameToColumnName(
    propertyName: string
  ): string

  /**
   * Maps column names to property names (identity
   * function — naming is handled at Knex level).
   * @override
   */
  static columnNameToPropertyName(
    columnName: string
  ): string

  /**
   * Handles modifiers not found directly on the model by
   * checking scopes and special prefixes.
   * @override
   */
  static modifierNotFound(
    query: QueryBuilder<Model>,
    modifier: string | Function
  ): void

  /**
   * Creates a NotFoundError with model context.
   * @override
   */
  static createNotFoundError(
    ctx: Record<string, any>,
    error?: unknown
  ): NotFoundError

  /**
   * Returns the shared application validator.
   * @override
   */
  static createValidator(): Validator

  /**
   * Creates a typed validation or relation error from
   * raw error data.
   * @override
   */
  static createValidationError(error: {
    type: string
    message?: string
    errors: any[]
    options?: Record<string, any>
    json?: any
  }): ResponseError

  /** Starts a new transaction. */
  static transaction(): Promise<objection.Transaction>
  /**
   * Runs a handler within a new transaction, or within `trx` if given, and
   * resolves to its result.
   */
  static transaction<T>(
    handler: (trx: objection.Transaction) => Promise<T>
  ): Promise<T>

  static transaction<T>(
    trx: objection.Transaction | null | undefined,
    handler: (trx: objection.Transaction) => Promise<T>
  ): Promise<T>

  static getPropertyOrRelationAtDataPath(dataPath: OrArrayOf<string>): {
    property: ModelProperty | null
    relation: Relation | null
    wildcard: string | null
    dataPath: string | null
    nestedDataPath: string | null
    name: string
    expression: string | null
  }

  /**
   * Creates a query builder for a relation. Unlike
   * Objection.js, Dito automatically aliases the query
   * to the relation name.
   * @override
   */
  static relatedQuery<M extends Model, K extends keyof M>(
    this: Constructor<M>,
    relationName: K,
    trx?: objection.TransactionOrKnex
  ): QueryBuilder<RelatedModel<M[K]>>

  static relatedQuery<RM extends Model>(
    this: Constructor<Model>,
    relationName: string,
    trx?: objection.TransactionOrKnex
  ): QueryBuilder<RM>

  /**
   * Hook called before find queries.
   * @overridable
   */
  static beforeFind(
    args: objection.StaticHookArguments<Model>
  ): Promise<void>

  /**
   * Hook called after find queries.
   * @overridable
   */
  static afterFind(
    args: objection.StaticHookArguments<Model, ModelHookResults['after:find']>
  ): Promise<void>

  /**
   * Hook called before insert queries.
   * @overridable
   */
  static beforeInsert(
    args: objection.StaticHookArguments<Model>
  ): Promise<void>

  /**
   * Hook called after insert queries.
   * @overridable
   */
  static afterInsert(
    args: objection.StaticHookArguments<Model, ModelHookResults['after:insert']>
  ): Promise<void>

  /**
   * Hook called before update queries.
   * @overridable
   */
  static beforeUpdate(
    args: objection.StaticHookArguments<Model>
  ): Promise<void>

  /**
   * Hook called after update queries.
   * @overridable
   */
  static afterUpdate(
    args: objection.StaticHookArguments<Model, ModelHookResults['after:update']>
  ): Promise<void>

  /**
   * Hook called before delete queries.
   * @overridable
   */
  static beforeDelete(
    args: objection.StaticHookArguments<Model>
  ): Promise<void>

  /**
   * Hook called after delete queries.
   * @overridable
   */
  static afterDelete(
    args: objection.StaticHookArguments<Model, ModelHookResults['after:delete']>
  ): Promise<void>

  /**
   * Deletes the model's expired records, called by
   * `app.deleteExpiredRecords()`.
   * @overridable
   */
  static deleteExpiredRecords(): Promise<void>

  static count: {
    (column?: objection.ColumnRef, options?: { as: string }): Promise<number>
    (aliasToColumnDict: Record<string, string | string[]>): Promise<number>
    (...columns: objection.ColumnRef[]): Promise<number>
  }

  /**
   * Filters a model graph using a relation expression,
   * removing any data not matching the expression.
   */
  static filterGraph<M extends Model>(
    this: Constructor<M>,
    modelGraph: M | PartialDitoModelGraph<M>,
    expr: string | objection.RelationExpression<M>
  ): M

  static filterGraph<M extends Model>(
    this: Constructor<M>,
    modelGraph: (M | PartialDitoModelGraph<M>)[],
    expr: string | objection.RelationExpression<M>
  ): M[]

  /**
   * Populates a model graph by loading relations defined
   * in the given expression.
   */
  static populateGraph<M extends Model>(
    this: Constructor<M>,
    modelGraph: M | PartialDitoModelGraph<M>,
    expr: string | objection.RelationExpression<M>,
    trx?: objection.Transaction
  ): Promise<M>

  static populateGraph<M extends Model>(
    this: Constructor<M>,
    modelGraph: (M | PartialDitoModelGraph<M> | null)[],
    expr: string | objection.RelationExpression<M>,
    trx?: objection.Transaction
  ): Promise<(M | null)[]>

  static populateGraph<M extends Model>(
    this: Constructor<M>,
    modelGraph: null,
    expr: string | objection.RelationExpression<M>,
    trx?: objection.Transaction
  ): Promise<null>

  QueryBuilderType: QueryBuilder<this, this[]>

  get $app(): Application
  /**
   * Called after model construction. Override in subclasses
   * for custom instance initialization.
   * @overridable
   */
  $initialize(): void
  $is(model: Model | null | undefined): boolean
  /** Returns `true` if all named properties are defined. */
  $has(...properties: string[]): boolean
  // NOTE: It starts a transaction like the static `transaction()`, but has to
  // stay compatible with objection's types, which declare `Knex`:
  $transaction(): Knex
  /**
   * Runs a handler within a new transaction, or within `trx` if given, and
   * resolves to its result.
   */
  $transaction<T>(
    handler: (trx: objection.Transaction) => Promise<T>
  ): Promise<T>

  $transaction<T>(
    trx: objection.Transaction | null | undefined,
    handler: (trx: objection.Transaction) => Promise<T>
  ): Promise<T>

  /** Emits an event on this model instance. */
  $emit(event: string, ...args: any[]): Promise<any[]>
  /**
   * Filters a model graph using a relation expression,
   * removing data not matching the expression.
   */
  $filterGraph(
    modelGraph: Model | Model[],
    expr: string | objection.RelationExpression<Model>
  ): Model | Model[]

  /**
   * Populates a model graph by loading relations defined
   * in the given expression.
   */
  $populateGraph(
    modelGraph: Model | Model[],
    expr: string | objection.RelationExpression<Model>,
    trx?: objection.Transaction
  ): Promise<Model | Model[]>

  $update(
    attributes: Partial<ModelDataProperties<this>>,
    trx?: objection.Transaction
  ): objection.SingleQueryBuilder<objection.QueryBuilderType<this>>

  $patch(
    attributes: Partial<ModelDataProperties<this>>,
    trx?: objection.Transaction
  ): objection.SingleQueryBuilder<objection.QueryBuilderType<this>>

  $validate<$JSON extends null | {}>(
    json?: $JSON,
    options?: ModelOptions & Record<string, any>
  ): ($JSON | this) | Promise<$JSON | this>

  $validateGraph(
    options?: ModelOptions & Record<string, any>
  ): Promise<this>

  /**
   * Sets JSON data on the model instance. Triggers
   * `$initialize()` when appropriate.
   * @override
   */
  $setJson(
    json: Record<string, any>,
    options?: ModelOptions
  ): this

  /**
   * Formats data for database storage. Converts dates to
   * ISO strings, handles boolean conversion for SQLite,
   * and removes computed properties.
   * @override @overridable
   */
  $formatDatabaseJson(
    json: Record<string, any>
  ): Record<string, any>

  /**
   * Parses data from the database. Converts SQLite
   * booleans back and delegates to `$parseJson()` for
   * date and AssetFile handling.
   * @override @overridable
   */
  $parseDatabaseJson(
    json: Record<string, any>,
    options?: objection.DatabaseJsonOptions
  ): Record<string, any>

  /**
   * Parses general JSON data. Converts date strings to
   * Date objects and handles asset file conversion.
   * `trusted` asset files skip the verification of their signature.
   * @override @overridable
   */
  $parseJson(
    json: Record<string, any>,
    options?: ModelOptions & { trusted?: boolean }
  ): Record<string, any>

  /**
   * Formats data for API output. Removes hidden
   * attributes from the JSON representation.
   * @override @overridable
   */
  $formatJson(
    json: Record<string, any>
  ): Record<string, any>

  /* -------------------- Start QueryBuilder.mixin(Model) ------------------- */
  static first: StaticQueryBuilderMethod<'first'>
  static find: StaticQueryBuilderMethod<'find'>
  static findOne: StaticQueryBuilderMethod<'findOne'>
  static findById: StaticQueryBuilderMethod<'findById'>

  static withGraph: StaticQueryBuilderMethod<'withGraph'>
  static withGraphFetched: StaticQueryBuilderMethod<'withGraphFetched'>
  static withGraphJoined: StaticQueryBuilderMethod<'withGraphJoined'>
  static clearWithGraph: StaticQueryBuilderMethod<'clearWithGraph'>

  static withScope: StaticQueryBuilderMethod<'withScope'>
  static applyScope: StaticQueryBuilderMethod<'applyScope'>
  static clearWithScope: StaticQueryBuilderMethod<'clearWithScope'>

  static clear: StaticQueryBuilderMethod<'clear'>
  static select: StaticQueryBuilderMethod<'select'>

  static insert: StaticQueryBuilderMethod<'insert'>
  static upsert: StaticQueryBuilderMethod<'upsert'>
  static update: StaticQueryBuilderMethod<'update'>
  static patch: StaticQueryBuilderMethod<'patch'>
  static delete: StaticQueryBuilderMethod<'delete'>

  static updateById: StaticQueryBuilderMethod<'updateById'>
  static patchById: StaticQueryBuilderMethod<'patchById'>
  static deleteById: StaticQueryBuilderMethod<'deleteById'>

  static truncate: StaticQueryBuilderMethod<'truncate'>

  static insertAndFetch: StaticQueryBuilderMethod<'insertAndFetch'>
  static upsertAndFetch: StaticQueryBuilderMethod<'upsertAndFetch'>
  static updateAndFetch: StaticQueryBuilderMethod<'updateAndFetch'>
  static patchAndFetch: StaticQueryBuilderMethod<'patchAndFetch'>
  static patchAndFetchById: StaticQueryBuilderMethod<'patchAndFetchById'>
  static updateAndFetchById: StaticQueryBuilderMethod<'updateAndFetchById'>

  static insertGraph: StaticQueryBuilderMethod<'insertGraph'>
  static upsertGraph: StaticQueryBuilderMethod<'upsertGraph'>
  static updateGraph: StaticQueryBuilderMethod<'updateGraph'>
  static patchGraph: StaticQueryBuilderMethod<'patchGraph'>

  static insertGraphAndFetch: StaticQueryBuilderMethod<'insertGraphAndFetch'>
  static upsertGraphAndFetch: StaticQueryBuilderMethod<'upsertGraphAndFetch'>
  static updateGraphAndFetch: StaticQueryBuilderMethod<'updateGraphAndFetch'>
  static patchGraphAndFetch: StaticQueryBuilderMethod<'patchGraphAndFetch'>
  static upsertGraphAndFetchById: StaticQueryBuilderMethod<'upsertGraphAndFetchById'>
  static updateGraphAndFetchById: StaticQueryBuilderMethod<'updateGraphAndFetchById'>
  static patchGraphAndFetchById: StaticQueryBuilderMethod<'patchGraphAndFetchById'>

  static where: StaticQueryBuilderMethod<'where'>
  static whereNot: StaticQueryBuilderMethod<'whereNot'>
  static whereRaw: StaticQueryBuilderMethod<'whereRaw'>
  static whereWrapped: StaticQueryBuilderMethod<'whereWrapped'>
  static whereExists: StaticQueryBuilderMethod<'whereExists'>
  static whereNotExists: StaticQueryBuilderMethod<'whereNotExists'>
  static whereIn: StaticQueryBuilderMethod<'whereIn'>
  static whereNotIn: StaticQueryBuilderMethod<'whereNotIn'>
  static whereNull: StaticQueryBuilderMethod<'whereNull'>
  static whereNotNull: StaticQueryBuilderMethod<'whereNotNull'>
  static whereBetween: StaticQueryBuilderMethod<'whereBetween'>
  static whereNotBetween: StaticQueryBuilderMethod<'whereNotBetween'>
  static whereColumn: StaticQueryBuilderMethod<'whereColumn'>
  static whereNotColumn: StaticQueryBuilderMethod<'whereNotColumn'>
  static whereComposite: StaticQueryBuilderMethod<'whereComposite'>
  static whereInComposite: StaticQueryBuilderMethod<'whereInComposite'>
  static whereNotInComposite: StaticQueryBuilderMethod<'whereNotInComposite'>
  static whereJsonHasAny: StaticQueryBuilderMethod<'whereJsonHasAny'>
  static whereJsonHasAll: StaticQueryBuilderMethod<'whereJsonHasAll'>
  static whereJsonIsArray: StaticQueryBuilderMethod<'whereJsonIsArray'>
  static whereJsonNotArray: StaticQueryBuilderMethod<'whereJsonNotArray'>
  static whereJsonIsObject: StaticQueryBuilderMethod<'whereJsonIsObject'>
  static whereJsonNotObject: StaticQueryBuilderMethod<'whereJsonNotObject'>
  static whereJsonSubsetOf: StaticQueryBuilderMethod<'whereJsonSubsetOf'>
  static whereJsonNotSubsetOf: StaticQueryBuilderMethod<'whereJsonNotSubsetOf'>
  static whereJsonSupersetOf: StaticQueryBuilderMethod<'whereJsonSupersetOf'>
  static whereJsonNotSupersetOf: StaticQueryBuilderMethod<'whereJsonNotSupersetOf'>

  static having: StaticQueryBuilderMethod<'having'>
  static havingIn: StaticQueryBuilderMethod<'havingIn'>
  static havingNotIn: StaticQueryBuilderMethod<'havingNotIn'>
  static havingNull: StaticQueryBuilderMethod<'havingNull'>
  static havingNotNull: StaticQueryBuilderMethod<'havingNotNull'>
  static havingExists: StaticQueryBuilderMethod<'havingExists'>
  static havingNotExists: StaticQueryBuilderMethod<'havingNotExists'>
  static havingBetween: StaticQueryBuilderMethod<'havingBetween'>
  static havingNotBetween: StaticQueryBuilderMethod<'havingNotBetween'>
  static havingRaw: StaticQueryBuilderMethod<'havingRaw'>
  static havingWrapped: StaticQueryBuilderMethod<'havingWrapped'>;

  /* --------------------- End QueryBuilder.mixin(Model) -------------------- */

  // The parts that only dito itself uses, see `Model.ts`:

  // The relation accessors, see `_configureRelation()`, and the properties
  // that the model's definition describes:
  /** @internal */
  [key: string]: any
  /** @internal */
  ['constructor']: typeof Model
  /** @internal */
  $hasId(): boolean
  /** @internal */
  $omitFromJson(...keys: (string | string[] | Record<string, boolean>)[]): this
  /** @internal */
  static getRelationNames(): string[]
  /** @internal */
  static getRelationMappings(): PlainObject
  /** @internal */
  static getJsonSchema(): SchemaObject
  /** @internal */
  static getIdPropertyArray(): string[]
  /** @internal */
  static getConcurrency(knex?: Knex): number
  /** @internal */
  static getValidator(): Validator
  /** @internal */
  static _getAssetFiles(
    json: PlainObject,
    dataPaths?: string[]
  ): { file: AssetFile; path: string; dataPath: string }[]

  /** @internal */
  static _forEachAssetFile(
    json: PlainObject,
    callback: (file: AssetFile, storage: Storage) => void
  ): void

  /** @internal */
  static _mapAssetFiles(
    json: PlainObject,
    callback: (file: AssetFile, storage: Storage) => PlainObject
  ): void

  /** @internal */
  static _signAssetFiles(json: PlainObject): void
}

type StaticQueryBuilderMethod<
  K extends ConditionalKeys<QueryBuilder<Model>, (...a: any[]) => any>
> = <$Model extends Model>(
  this: Constructor<$Model>,
  ...args: Parameters<QueryBuilder<$Model>[K]>
) => ReturnType<QueryBuilder<$Model>[K]>

export type ModelClass = Class<Model>

type ModelRelationKey<T, K extends keyof T> = K extends
  | ModelTypeMember
  | `$${string}`
  ? never
  : T[K] extends (...args: any[]) => any
    ? never
    : T[K] extends Model | Model[] | undefined
      ? K
      : never

/**
 * A map of relation definitions for a model class.
 *
 * When used with a type argument, restricts keys to declared
 * `Model` or `Model[]` properties on the class.
 *
 * @example
 * ```ts
 * // Type-safe keys only:
 * class Tag extends Model {
 *   declare tasks: Task[]
 *
 *   static override relations: ModelRelations<Tag> = {
 *     tasks: {
 *       relation: 'manyToMany',
 *       from: 'Tag.id',
 *       to: 'Task.id'
 *     }
 *   }
 * }
 *
 * // With typed from/to via typeof import():
 * class Tag extends Model {
 *   declare tasks: Task[]
 *
 *   static override relations:
 *     ModelRelations<Tag, typeof import('./models')> = {
 *       tasks: {
 *         relation: 'manyToMany',
 *         from: 'Tag.id',    // validated against Tag props
 *         to: 'Task.id'      // validated against Task props
 *       }
 *     }
 * }
 * ```
 *
 * Objection.js-style relation mappings, with a relation class and `join`, are
 * passed on as they are.
 */
export type ModelRelations<$Model extends Model = Model, $Models = unknown> = [
  keyof SerializedModel<$Model>
] extends [never]
  ? Record<string, ModelRelation | objection.RelationMapping<Model>>
  : {
      [K in keyof $Model as ModelRelationKey<$Model, K>]?:
        | ModelRelation<$Model, RelatedModel<$Model[K]>, $Models, $Model[K]>
        | objection.RelationMapping<Model>
    }

export type ModelProperties<$Model extends Model = Model> = [
  keyof SerializedModel<$Model>
] extends [never]
  ? Record<string, ModelProperty>
  : {
      [K in keyof $Model as ModelDataKey<$Model, K>]?: ModelProperty<$Model[K]>
    }

/**
 * The instance type of a model, derived from its own `properties` and
 * `relations` declared `as const`. Inherited fields come from the base class.
 *
 * @example
 * ```ts
 * import type * as models from './index.js'
 *
 * export class Book extends Model {
 *   static override properties = {
 *     title: { type: 'string', required: true },
 *     authorId: { type: 'integer', foreign: true }
 *   } as const
 *
 *   static override relations = {
 *     author: { relation: 'belongsTo', from: 'Book.authorId', to: 'Author.id' }
 *   } as const
 * }
 *
 * export interface Book extends FromModel<typeof Book, typeof models> {}
 * ```
 *
 * Model names, in `type` and in relations, are looked up in `$Models`, the
 * exports of the models module. Without it, relations are left out.
 *
 * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/models.md#deriving-types|Deriving Types}
 */
export type FromModel<
  $ModelClass extends {
    properties: unknown
    relations: unknown
    idColumn: unknown
  },
  $Models = unknown
> = DerivedProperties<
  $ModelClass['properties'],
  $ModelClass['relations'],
  $ModelClass['idColumn'],
  $Models
> &
  DerivedRelations<$ModelClass['relations'], $Models>

// The general types inherited from `Model` have string keys and add nothing.
type DerivedProperties<$Properties, $Relations, $IdColumn, $Models> =
  string extends keyof $Properties
    ? {}
    : DerivedFields<
        PropertyFields<
          $Properties,
          $Models,
          PropertyDefinitions<$Properties>,
          true
        > &
          AddedProperties<$Properties, $Relations, $IdColumn>,
        KeysMatching<$Properties, { computed: true }>,
        KeysMatching<$Properties, { hidden: true }>
      >

// Dito.js adds the ids and the foreign keys of relations when they aren't
// defined, see `definitions/properties.js`:
type AddedProperties<
  $Properties,
  $Relations,
  $IdColumn,
  $Ids = [KeysMatching<$Properties, { primary: true }>] extends [never]
    ? string extends $IdColumn
      ? 'id'
      : $IdColumn extends readonly (infer K)[]
        ? K
        : $IdColumn
    : never
> = {
  -readonly [K in Exclude<$Ids | ForeignKeys<$Relations>, keyof $Properties> &
    string]?: K extends Exclude<
    ForeignKeys<$Relations, { nullable: true }>,
    $Ids
  >
    ? number | null
    : number
}

// The owner side of relations, the property in `from`, holds the keys.
type ForeignKeys<$Relations, $Match = unknown> = string extends keyof $Relations
  ? never
  : {
      [K in keyof $Relations]: $Relations[K] extends {
        from: `${string}.${infer P}`
      } & $Match
        ? P
        : never
    }[keyof $Relations]

type DerivedFields<$Fields, $Computed, $Hidden> = Simplify<
  Omit<$Fields, $Computed & keyof $Fields> &
    Readonly<Pick<$Fields, $Computed & keyof $Fields>> & {
      // Mark hidden properties for `SerializedModel`, with a key each, so that
      // subclasses add to them:
      readonly [K in $Hidden & string as `$hidden:${K}`]?: true
    }
>

type DerivedRelations<$Relations, $Models> = unknown extends $Models
  ? {}
  : string extends keyof $Relations
    ? {}
    : {
        -readonly [K in keyof $Relations as $Relations[K] extends {
          relation: RelationType
        }
          ? K
          : never]?: $Relations[K] extends {
          relation: 'hasMany' | 'manyToMany'
        }
          ? ModelTypeForRelation<$Relations[K], $Models>[]
          : ModelTypeForRelation<$Relations[K], $Models> | null
      }

type ModelTypeForRelation<$Relation, $Models> = $Relation extends {
  modelClass: infer C
}
  ? C extends string
    ? ModelTypeForName<C, $Models>
    : C extends abstract new (...args: any) => infer M
      ? M
      : unknown
  : $Relation extends { to: `${infer N}.${string}` }
    ? ModelTypeForName<N, $Models>
    : unknown

// The instance is inferred without checking it against `Model`, as that check
// would circle back through the types of models that refer to each other.
type ModelTypeForName<$Name, $Models> =
  ResolveModels<$Models> extends infer R
    ? $Name extends keyof R
      ? R[$Name] extends abstract new (...args: any) => infer M
        ? M
        : unknown
      : unknown
    : unknown

type KeysMatching<$Object, $Match> = {
  [K in keyof $Object]: $Object[K] extends $Match ? K : never
}[keyof $Object]

// Dito.js collects the `definitions` of all root properties for `$ref`.
type PropertyDefinitions<$Properties> = UnionToIntersection<
  $Properties[keyof $Properties] extends infer S
    ? S extends { definitions: infer D }
      ? D
      : never
    : never
>

type PropertyFields<
  $Properties,
  $Models,
  $Definitions,
  $IsRoot extends boolean,
  $Required extends keyof $Properties = KeysMatching<
    $Properties,
    { required: true }
  >
> = Simplify<
  {
    -readonly [K in $Required]: PropertyType<
      $Properties[K],
      $Models,
      $Definitions,
      $IsRoot
    >
  } & {
    -readonly [K in Exclude<keyof $Properties, $Required>]?: PropertyType<
      $Properties[K],
      $Models,
      $Definitions,
      $IsRoot
    >
  }
>

// Inferred, so that hovers show the type instead of the alias.
type PropertyType<
  $Schema,
  $Models,
  $Definitions,
  $IsRoot extends boolean
> = ValueTypeForSchema<$Schema, $Models, $Definitions, $IsRoot> &
  CombinedTypeForSchema<$Schema, $Models, $Definitions> extends infer T
  ? T | ($Schema extends { nullable: true } ? null : never)
  : never

type ValueTypeForSchema<$Schema, $Models, $Definitions, $IsRoot> =
  $Schema extends { const: infer C }
    ? C
    : $Schema extends { enum: readonly (infer E)[] }
      ? E
      : $Schema extends { $ref: infer N }
        ? N extends keyof $Definitions
          ? PropertyType<$Definitions[N], $Models, $Definitions, false>
          : unknown
        : $Schema extends { type: infer N }
          ? ValueTypeForSchemaType<N, $Schema, $Models, $Definitions, $IsRoot>
          : $Schema extends { properties: infer P }
            ? PropertyFields<P, $Models, $Definitions, false>
            : unknown

type CombinedTypeForSchema<$Schema, $Models, $Definitions> = $Schema extends {
  allOf: readonly (infer A)[]
}
  ? UnionToIntersection<
      A extends unknown ? PropertyType<A, $Models, $Definitions, false> : never
    >
  : $Schema extends
        { anyOf: readonly (infer A)[] } | { oneOf: readonly (infer A)[] }
    ? PropertyType<A, $Models, $Definitions, false>
    : unknown

type ValueTypeForSchemaType<$Name, $Schema, $Models, $Definitions, $IsRoot> =
  $Name extends 'string' | 'text' | 'color'
    ? string
    : $Name extends 'number' | 'integer'
      ? number
      : $Name extends 'boolean'
        ? boolean
        : $Name extends 'date' | 'datetime' | 'timestamp'
          ? // `$parseJson()` only converts the dates of root properties.
            $IsRoot extends true
            ? $Schema extends { computed: true }
              ? string
              : Date
            : string
          : $Name extends 'object'
            ? $Schema extends { properties: infer P }
              ? PropertyFields<P, $Models, $Definitions, false>
              : Record<string, unknown>
            : $Name extends 'array'
              ? ArrayTypeForSchema<$Schema, $Models, $Definitions>
              : ModelTypeForName<$Name, $Models>

type ArrayTypeForSchema<$Schema, $Models, $Definitions> = $Schema extends {
  prefixItems: infer I extends readonly unknown[]
}
  ? {
      -readonly [K in keyof I]: PropertyType<I[K], $Models, $Definitions, false>
    }
  : $Schema extends { items: infer I extends object }
    ? PropertyType<I, $Models, $Definitions, false>[]
    : unknown[]

// The type-only members of objection's models, which aren't data:
type ModelTypeMember = 'QueryBuilderType' | 'ColumnNameMapping'

type ModelDataKey<T, K extends keyof T> = K extends
  | ModelTypeMember
  | `$${string}`
  ? never
  : T[K] extends (...args: any[]) => any
    ? never
    : K

type ModelDataProperties<$Model extends Model = Model> = {
  [K in keyof $Model as ModelDataKey<$Model, K>]: $Model[K] extends Model
    ? ModelDataProperties<$Model[K]>
    : $Model[K]
}

/** The Ajv options of a validator. */

type SerializeModelPropertyValue<T> = T extends (infer U)[]
  ? SerializeModelPropertyValue<U>[]
  : T extends Model
    ? SerializedModel<T>
    : T extends Date
      ? string
      : T

/**
 * Extracts the JSON-serialized data properties from a Dito
 * Model, stripping methods, `$`-prefixed, internal and hidden keys.
 * Converts `Date` to `string` to reflect JSON serialization.
 */
export type SerializedModel<T extends Model> = {
  -readonly [K in keyof T as `$hidden:${K & string}` extends keyof T
    ? never
    : ModelDataKey<T, K>]: SerializeModelPropertyValue<T[K]>
}
