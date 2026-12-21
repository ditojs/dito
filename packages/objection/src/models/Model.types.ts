import type * as objection from 'objection'
import type { ModelOptions as ObjectionModelOptions } from 'objection'
import type { Knex } from 'knex'
import type { z } from 'zod'
import type { HttpError, ValidationIssue } from '@ditojs/server'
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
import type { ModelShapes } from '../shapes.ts'
import type { NotFoundError, ResponseError } from '@ditojs/app'
import type { EventEmitter } from '@ditojs/app'
import type { KnexHelper } from '../lib/KnexHelper.ts'
import type { AssetFile, AssetFileObject } from '@ditojs/app'
import type {
  PartialDitoModelGraph,
  QueryBuilder
} from '../query/QueryBuilder.types.ts'
import type { Schema, ValidateResult } from '@ditojs/schema'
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
   * Objection.js' other name of `modify`: a callback to apply when loading the
   * relation's models.
   */
  filter?: (query: QueryBuilder<Model>) => void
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
   * An optional callback to modify the relation query, e.g.
   * `modify: query => query.where('active', true)`. This is the
   * Objection.js-native way to modify relation queries.
   */
  modify?: (query: QueryBuilder<Model>) => void
  /**
   * The settings of strict graphs for the models of this relation in the
   * graph methods, e.g. `{ removed: 'preserve' }`, which override
   * the ones that Dito.js generates.
   */
  graphOptions?: objection.GraphRelationSettings
}

// What the `validate()` functions of models receive next to `data`:
interface ModelValidateContext {
  app: Application
  adapter: ObjectionAdapter
  options: { patch: boolean; async: boolean; graph: boolean }
}

export type ModelProperty<T = any> = Schema<T, ModelValidateContext> & {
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
   * The database type of the column in the migrations, e.g. `'integer[]'`,
   * by calling the .specificType() method. Columns of a specific type don't
   * hold JSON.
   */
  specificType?: string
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

export interface ModelOptions extends ObjectionModelOptions {
  graph?: boolean
  async?: boolean
  mutable?: boolean
  /** @internal */
  trusted?: boolean
  /** @internal */
  skipParseRelations?: boolean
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
// these can't be compatible with, e.g. `query()` returns objection's
// QueryBuilder. Dito mixes the event emitter and the knex helpers into the
// static side of models.
interface ObjectionModelStatic
  extends Omit<
    typeof objection.Model,
    | 'QueryBuilder'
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

  /**
   * The shapes of the model by name, for `find('name')` and wherever else a
   * shape of the model is expected.
   *
   * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/queries.md#named-shapes|Named shapes}
   */
  static shapes?: ModelShapes

  /**
   * Additional schema keywords that are deep-merged
   * into the model's schema (built from
   * {@link Model.properties}). Checks across properties go into
   * {@link Model.validate}.
   *
   * @example
   * ```ts
   * static schema = {
   *   properties: {
   *     name: { maxLength: 40 }
   *   }
   * }
   * ```
   */
  static schema: Omit<Partial<Schema<any, ModelValidateContext>>, 'validate'>

  /**
   * Validates the whole model's data, to check its properties against each
   * other, after they passed their own checks. Receives and returns what the
   * `validate` keyword's functions do.
   *
   * @example
   * ```ts
   * static validate({ data }) {
   *   if (data.isAvailable && !data.publishedAt) {
   *     throw new Error('needs a publication date when available')
   *   }
   * }
   * ```
   *
   * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/validation.md#validating-a-whole-model|Validating a whole model}
   */
  static validate?(
    params: { data: any } & ModelValidateContext
  ): ValidateResult | Promise<ValidateResult>

  static hooks: ModelHooks<Model>

  static assets: ModelAssets

  /**
   * Model options, merged from the class hierarchy into `definition.options`,
   * Mixin options merged across the inheritance chain.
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

  /**
   * Returns the cached schema of the model's properties, with
   * {@link Model.schema} merged in.
   */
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
   * Handles the modifiers `@column`, which `loadDataPath()` uses to select
   * columns.
   * @internal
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
   * Creates a typed validation or relation error from raw error data, and
   * the validation error of `@ditojs/server` from the issues of model
   * validation.
   * @override
   */
  static createValidationError(error: {
    type: string
    message?: string
    errors?: unknown
    issues?: readonly ValidationIssue[]
    options?: Record<string, any>
    json?: any
  }): ResponseError | HttpError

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
  static _getValidationSchema(options: {
    patch?: boolean
    async?: boolean
    graph?: boolean
  }): z.ZodType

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

// Properties are schemas, or functions that return them, as inside schemas:
export type ModelProperties<$Model extends Model = Model> = [
  keyof SerializedModel<$Model>
] extends [never]
  ? Record<string, ModelProperty | (() => ModelProperty)>
  : {
      [K in keyof $Model as ModelDataKey<$Model, K>]?:
        | ModelProperty<$Model[K]>
        | (() => ModelProperty<$Model[K]>)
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
        PropertyFields<$Properties, $Models, true> &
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

// The keys of the properties whose schemas match, also those that functions
// return:
type KeysMatching<$Properties, $Match> = {
  [K in keyof $Properties]: ResolveSchema<$Properties[K]> extends $Match
    ? K
    : never
}[keyof $Properties]

type PropertyFields<
  $Properties,
  $Models,
  $IsRoot extends boolean,
  $Required extends keyof $Properties = KeysMatching<
    $Properties,
    { required: true }
  >
> = Simplify<
  {
    -readonly [K in $Required]: PropertyType<$Properties[K], $Models, $IsRoot>
  } & {
    -readonly [K in Exclude<keyof $Properties, $Required>]?: PropertyType<
      $Properties[K],
      $Models,
      $IsRoot
    >
  }
>

// Inferred, so that hovers show the type instead of the alias. Functions return
// the schemas of recursive values:
type PropertyType<
  $Schema,
  $Models,
  $IsRoot extends boolean
> = $Schema extends () => infer S
  ? PropertyType<S, $Models, $IsRoot>
  : ValueTypeForSchema<$Schema, $Models, $IsRoot> extends infer T
    ? T | ($Schema extends { nullable: true } ? null : never)
    : never

type ValueTypeForSchema<$Schema, $Models, $IsRoot> = $Schema extends {
  enum: readonly (infer E)[]
}
  ? E
  : $Schema extends { union: readonly (infer U)[] }
    ? PropertyType<U, $Models, false>
    : $Schema extends { type: infer N }
      ? N extends readonly (infer M)[]
        ? ValueTypeForSchemaType<M, $Schema, $Models, $IsRoot>
        : ValueTypeForSchemaType<N, $Schema, $Models, $IsRoot>
      : $Schema extends
            | { properties: unknown }
            | { values: unknown }
            | { keys: unknown }
            | { variants: unknown }
        ? ObjectTypeForSchema<$Schema, $Models>
        : $Schema extends { items: unknown } | { tuple: unknown }
          ? ArrayTypeForSchema<$Schema, $Models>
          : unknown

type ValueTypeForSchemaType<$Name, $Schema, $Models, $IsRoot> = $Name extends
  'string' | 'text' | 'color' | 'password'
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
        : $Name extends 'asset'
          ? AssetFileObject
          : $Name extends 'buffer'
            ? Buffer
            : $Name extends 'null'
              ? null
              : $Name extends 'object'
                ? ObjectTypeForSchema<$Schema, $Models>
                : $Name extends 'array'
                  ? ArrayTypeForSchema<$Schema, $Models>
                  : ModelTypeForName<$Name, $Models>

// Variants hold the shared properties, their own and their tag. Maps hold the
// values by their keys, objects with properties also others with `values`:
type ObjectTypeForSchema<$Schema, $Models> = $Schema extends {
  variants: infer V
}
  ? {
      [K in keyof V]: Simplify<
        PropertyFields<
          Omit<
            $Schema extends { properties: infer P } ? P : {},
            keyof VariantProperties<V[K]> | VariantTag<$Schema>
          > &
            VariantProperties<V[K]>,
          $Models,
          false
        > & { [T in VariantTag<$Schema>]: K }
      > &
        (true extends HasValues<$Schema> | HasValues<ResolveSchema<V[K]>>
          ? Record<string, unknown>
          : {})
    }[keyof V]
  : $Schema extends { properties: infer P }
    ? PropertyFields<P, $Models, false> &
        (true extends HasValues<$Schema> ? Record<string, unknown> : {})
    : $Schema extends { keys: readonly (infer K extends string)[] }
      ? { [_ in K]?: ValuesType<$Schema, $Models> }
      : Record<string, ValuesType<$Schema, $Models>>

type VariantTag<$Schema> = $Schema extends {
  discriminator: infer D extends string
}
  ? D
  : 'type'

type HasValues<$Schema> = $Schema extends { values: unknown } ? true : false

type ResolveSchema<$Schema> = $Schema extends () => infer S ? S : $Schema

type VariantProperties<$Variant> =
  ResolveSchema<$Variant> extends { properties: infer P } ? P : {}

// The type of the values of maps, of any type without `values` or with `true`:
type ValuesType<$Schema, $Models> = $Schema extends { values: infer V }
  ? V extends true
    ? unknown
    : PropertyType<V, $Models, false>
  : unknown

type ArrayTypeForSchema<$Schema, $Models> = $Schema extends {
  tuple: infer T extends readonly unknown[]
}
  ? [
      ...{ -readonly [K in keyof T]: PropertyType<T[K], $Models, false> },
      ...($Schema extends { items: infer I extends object }
        ? PropertyType<I, $Models, false>[]
        : [])
    ]
  : $Schema extends { items: infer I extends object }
    ? PropertyType<I, $Models, false>[]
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
