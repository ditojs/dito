import type * as objection from 'objection'
import type { Knex } from 'knex'
import type { SetReturnType } from 'type-fest'
import type { KnexHelper } from '../lib/KnexHelper.ts'
import type { Id } from '../models/Model.ts'
import type { Model } from '../models/Model.types.ts'
import type { GraphWriteOptions } from './QueryBuilder.ts'
import type {
  QueryParameterOptions,
  QueryParameterOptionKey
} from './QueryParameters.ts'
import type { Schema } from '../schema/Schema.types.ts'
import type { LiteralUnion, OrArrayOf } from '../types.ts'

export type Page<$Model extends Model = Model> = {
  total: number
  results: $Model[]
}

/**
 * Scope names, where falsy values are skipped. A boolean as the last argument
 * controls whether the scopes are checked against the allowed scopes.
 */
type QueryScopeArguments =
  | (string | null | undefined)[]
  | [...(string | null | undefined)[], boolean]

export declare class QueryBuilder<
  M extends Model,
  R = M[],
  X = unknown
> extends objection.QueryBuilder<M, R, X> {
  /**
   * Exposes a selection of query builder methods on the target, redirecting
   * the calls to `this.query()[method](...)`.
   */
  static mixin(target: object): void

  /** Clones the query with scope/filter state. */
  clone(): this
  /**
   * Inherits scopes from a parent query.
   * @override
   */
  childQueryOf(
    query: QueryBuilder<Model>,
    options?: Record<string, any>
  ): this

  /**
   * Creates a find query with the filters of this query, without its
   * `runAfter` callbacks, resolved value and fetched graph.
   */
  toFindQuery(): QueryBuilder<M, M[]>
  /** @internal */
  modelClass: () => objection.ModelClass<M> & typeof Model

  /**
   * Returns true if the query defines normal selects: select(), column(),
   * columns()
   */
  hasNormalSelects(): boolean
  /**
   * Returns true if the query defines special selects:
   * distinct(), count(), countDistinct(), min(), max(),
   * sum(), sumDistinct(), avg(), avgDistinct()
   */
  hasSpecialSelects(): boolean
  withScope(...scopes: QueryScopeArguments): this
  /**
   * Clear all scopes defined with `withScope()` statements,
   * preserving the default scope.
   */
  clearWithScope(): this
  ignoreScope(...scopes: string[]): this
  applyScope(...scopes: QueryScopeArguments): this
  allowScope(...scopes: (string | null | undefined)[]): this
  clearAllowScope(): this
  applyFilter(name: string, ...args: unknown[]): this
  applyFilter(filters: { [name: string]: unknown[] }): this
  allowFilter(...filters: string[]): this
  /** Omits properties from the query result. */
  omit(...properties: string[]): this
  /**
   * Objection's `withGraph()`, which keeps the algorithms of the relations
   * that are already loaded, and uses the last used one for new ones. Scopes
   * applied to queries that aren't normal finds, e.g. with `count()`, don't
   * load graphs.
   * @override
   */
  withGraph<const E extends objection.RelationExpression<M>>(
    expr: E,
    options?: objection.WithGraphOptions
  ): objection.WithGraphQueryBuilder<this, E>

  toSQL(): { sql: string; bindings: unknown[] }
  raw: Knex.RawBuilder
  selectRaw: SetReturnType<Knex.RawBuilder, this>
  pluck(key: string): this
  loadDataPath(
    dataPath: string[] | string,
    options?: objection.WithGraphOptions
  ): this

  /**
   * Applies query parameters through the handlers registered in
   * {@link QueryParameters}, which may handle parameters beyond the built-in
   * ones. Array notation keys, e.g. `'filter[]'`, are supported as well.
   */
  find(
    query: (QueryParameterOptions & Record<string, unknown>) | null | undefined,
    allowParam?:
      | LiteralUnion<QueryParameterOptionKey>[]
      | {
          [key in LiteralUnion<QueryParameterOptionKey>]?: boolean
        }
  ): this

  /**
   * Also supports arrays of models, each patched by its id in one
   * transaction. Models without ids are rejected.
   */
  patchAndFetch(
    data: objection.PartialModelPatch<M>[]
  ): objection.ArrayQueryBuilder<this>

  patchAndFetch(
    data: objection.PartialModelPatch<M>
  ): objection.SingleQueryBuilder<this>

  /**
   * Also supports arrays of models, each updated by its id in one
   * transaction. Models without ids are rejected.
   */
  updateAndFetch(
    data: objection.PartialModelRow<M>[]
  ): objection.ArrayQueryBuilder<this>

  updateAndFetch(
    data: objection.PartialModelRow<M>
  ): objection.SingleQueryBuilder<this>

  /**
   * Patches the models by their ids and inserts the missing ones, in one
   * transaction. Their relations are left untouched.
   */
  upsert(
    data: objection.PartialModelRow<M>[]
  ): objection.ArrayQueryBuilder<this>

  upsert(
    data: objection.PartialModelRow<M>
  ): objection.SingleQueryBuilder<this>

  /**
   * Patches the models by their ids and inserts the missing ones, in one
   * transaction, and fetches them. Their relations are left untouched.
   */
  upsertAndFetch(
    data: objection.PartialModelRow<M>[]
  ): objection.ArrayQueryBuilder<this>

  upsertAndFetch(
    data: objection.PartialModelRow<M>
  ): objection.SingleQueryBuilder<this>

  // Objection.js' graph methods, also taking the strict settings without
  // `strict: true`, which Dito.js sets:
  insertGraph: objection.InsertGraphMethod<M> & {
    <QB extends objection.AnyQueryBuilder>(
      this: QB,
      data: PartialDitoModelGraph<M>[],
      options?: Omit<objection.StrictInsertGraphOptions, 'strict'>
    ): objection.ArrayQueryBuilder<QB>
    <QB extends objection.AnyQueryBuilder>(
      this: QB,
      data: PartialDitoModelGraph<M>,
      options?: Omit<objection.StrictInsertGraphOptions, 'strict'>
    ): objection.SingleQueryBuilder<QB>
  }

  insertGraphAndFetch: objection.InsertGraphMethod<M> & {
    <QB extends objection.AnyQueryBuilder>(
      this: QB,
      data: PartialDitoModelGraph<M>[],
      options?: Omit<objection.StrictInsertGraphOptions, 'strict'>
    ): objection.ArrayQueryBuilder<QB>
    <QB extends objection.AnyQueryBuilder>(
      this: QB,
      data: PartialDitoModelGraph<M>,
      options?: Omit<objection.StrictInsertGraphOptions, 'strict'>
    ): objection.SingleQueryBuilder<QB>
  }

  upsertGraph: objection.UpsertGraphMethod<M> & {
    <QB extends objection.AnyQueryBuilder>(
      this: QB,
      data: PartialDitoModelGraph<M>[],
      options?: Omit<objection.StrictUpsertGraphOptions, 'strict'>
    ): objection.ArrayQueryBuilder<QB>
    <QB extends objection.AnyQueryBuilder>(
      this: QB,
      data: PartialDitoModelGraph<M>,
      options?: Omit<objection.StrictUpsertGraphOptions, 'strict'>
    ): objection.SingleQueryBuilder<QB>
  }

  upsertGraphAndFetch: objection.UpsertGraphMethod<M> & {
    <QB extends objection.AnyQueryBuilder>(
      this: QB,
      data: PartialDitoModelGraph<M>[],
      options?: Omit<objection.StrictUpsertGraphOptions, 'strict'>
    ): objection.ArrayQueryBuilder<QB>
    <QB extends objection.AnyQueryBuilder>(
      this: QB,
      data: PartialDitoModelGraph<M>,
      options?: Omit<objection.StrictUpsertGraphOptions, 'strict'>
    ): objection.SingleQueryBuilder<QB>
  }

  upsertGraphAndFetchById(
    // Arrays for composite ids:
    id: OrArrayOf<Id>,
    data: PartialDitoModelGraph<M>,
    options?: GraphWriteOptions
  ): objection.SingleQueryBuilder<this>

  updateGraph(
    data: PartialDitoModelGraph<M>[],
    options?: GraphWriteOptions
  ): objection.ArrayQueryBuilder<this>

  updateGraph(
    data: PartialDitoModelGraph<M>,
    options?: GraphWriteOptions
  ): objection.SingleQueryBuilder<this>

  updateGraphAndFetch(
    data: PartialDitoModelGraph<M>[],
    options?: GraphWriteOptions
  ): objection.ArrayQueryBuilder<this>

  updateGraphAndFetch(
    data: PartialDitoModelGraph<M>,
    options?: GraphWriteOptions
  ): objection.SingleQueryBuilder<this>

  updateGraphAndFetchById(
    // Arrays for composite ids:
    id: OrArrayOf<Id>,
    data: PartialDitoModelGraph<M>,
    options?: GraphWriteOptions
  ): objection.SingleQueryBuilder<this>

  patchGraph(
    data: PartialDitoModelGraph<M>[],
    options?: GraphWriteOptions
  ): objection.ArrayQueryBuilder<this>

  patchGraph(
    data: PartialDitoModelGraph<M>,
    options?: GraphWriteOptions
  ): objection.SingleQueryBuilder<this>

  patchGraphAndFetch(
    data: PartialDitoModelGraph<M>[],
    options?: GraphWriteOptions
  ): objection.ArrayQueryBuilder<this>

  patchGraphAndFetch(
    data: PartialDitoModelGraph<M>,
    options?: GraphWriteOptions
  ): objection.SingleQueryBuilder<this>

  patchGraphAndFetchById(
    // Arrays for composite ids:
    id: OrArrayOf<Id>,
    data: PartialDitoModelGraph<M>,
    options?: GraphWriteOptions
  ): objection.SingleQueryBuilder<this>

  // Returns the query builder, which objection declares as `Promise<void>`.
  truncate(options?: {
    restart?: boolean
    cascade?: boolean
  }): this & Promise<void>

  RebindType: QueryBuilder<this['~M'], this['~R'], this['~X']>
}
export interface QueryBuilder<M extends Model, R = M[], X = unknown>
  extends Omit<KnexHelper, 'knex'> {}

type QueryFilterHandler = (
  query: QueryBuilder<Model>,
  property: string,
  ...args: unknown[]
) => void

// A handler, which can hold its `parameters` as a property, or an object:
export type QueryFilterDefinition =
  | (QueryFilterHandler & { parameters?: Record<string, Schema> })
  | {
      parameters?: Record<string, Schema>
      handler: QueryFilterHandler
    }

export type PartialModelObject<T extends Model> = {
  [K in objection.NonFunctionPropertyNames<T>]?: objection.Defined<
    T[K]
  > extends Model
    ? T[K]
    : objection.Defined<T[K]> extends Array<infer I>
      ? I extends Model
        ? I[]
        : objection.Expression<T[K]>
      : objection.Expression<T[K]>
}

export type PartialDitoModelGraph<M extends Partial<Model>> = {
  [K in objection.NonFunctionPropertyNames<M>]?: PartialDitoModelGraphField<
    M[K]
  >
} & objection.GraphParameters & {
    /** Marks a row of a delta that its relation removes. */
    '#removed'?: true
  }

// Nullable relations, e.g. of `belongsTo`, accept graphs as well as `null`:
type PartialDitoModelGraphField<F> =
  NonNullable<F> extends infer D extends Model
    ? PartialDitoModelGraph<D> | Extract<F, null>
    : objection.Defined<F> extends Array<infer I>
      ? I extends Partial<Model>
        ? PartialDitoModelGraph<I>[]
        : F
      : F
