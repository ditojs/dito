import * as objection from 'objection'
import {
  isArray,
  isString,
  isBoolean,
  isObject,
  isPlainObject,
  asArray,
  clone,
  mapKeys,
  pickBy,
  parseDataPath
} from '@ditojs/utils'
import { QueryParameters } from './QueryParameters.ts'
import { KnexHelper } from '../lib/KnexHelper.ts'
import { GraphProcessor, rejectGraphControlProps } from '../graph/index.ts'
import { QueryBuilderError, RelationError } from '../errors/index.ts'
import { createLookup } from '../utils/object.ts'
import { getScope } from '../utils/scope.ts'
import type { Knex } from 'knex'
import type { Id, Model, ModelClass } from '../models/Model.ts'
import type { QueryBuilder as PublicQueryBuilder } from './QueryBuilder.types.ts'
import type { PlainObject, OrArrayOf } from '../types.ts'

/**
 * Options of the graph methods `upsertGraph()`, `patchGraph()` and
 * `updateGraph()`: Objection.js' options of strict `upsertGraph()` calls,
 * whose `root` and `relations` settings override the ones that Dito.js
 * generates.
 */
export type GraphWriteOptions = Omit<
  objection.StrictUpsertGraphOptions,
  'strict'
> & {
  /**
   * The graph holds a delta: its relations keep the rows that it leaves out,
   * and remove rows marked with `'#removed'` as their `removed` setting says.
   */
  delta?: boolean
}

// objection's private API to convert raw builders, see `raw()`:
/** @internal */
declare module 'objection' {
  interface RawBuilder {
    toKnexRaw(builder: unknown): Knex.Raw
  }
}

const SYMBOL_ALL = Symbol('all')

// The scopes, and whether they apply to the graph:
type Scopes = Record<string, boolean>
type Lookup = Record<string, boolean>
// Scope names, optionally followed by `checkAllowedScopes`:
type ScopeArguments = (string | boolean)[]
type GraphMethod =
  | 'insertGraph'
  | 'insertGraphAndFetch'
  | 'upsertGraph'
  | 'upsertGraphAndFetch'

// The parts of objection's query builder that dito uses. The arguments of
// knex's query methods and the results of queries depend on how they are
// called and chained, so they stay untyped:
interface QueryBuilderBase extends PromiseLike<any>, KnexHelper {
  modelClass(): ModelClass
  knex(): Knex
  clone(): this
  execute(): Promise<any>
  childQueryOf(query: QueryBuilderBase, options?: PlainObject): this
  context(): objection.QueryContext
  context(context: PlainObject): this
  transacting(trx: Knex.Transaction): this
  runAfter(callback: (result: any, query: this) => any): this
  onError(callback: (error: Error, query: this) => any): this
  has(selector: string | RegExp): boolean
  findOperation(selector: string | RegExp): { name: string } | null
  isFind(): boolean
  isDelete(): boolean
  isUnrelate(): boolean
  isInternal(): boolean
  isJoinChildQuery(): boolean
  hasSelects(): boolean
  graphExpressionObject(): PlainObject | null
  toKnexQuery(): Knex.QueryBuilder
  tableRefFor(modelClass: ModelClass): string
  resultSize(): Promise<number>
  modifiers(modifiers: PlainObject): this
  withGraph(expr: unknown, options?: objection.WithGraphOptions): this
  truncate(): PromiseLike<unknown>
  insert(data?: unknown): this
  insertAndFetch(data?: unknown): this
  insertGraph(data: unknown, options?: PlainObject): this
  insertGraphAndFetch(data: unknown, options?: PlainObject): this
  upsertGraph(data: unknown, options?: PlainObject): this
  upsertGraphAndFetch(data: unknown, options?: PlainObject): this
  update(data?: unknown): this
  updateAndFetch(data: unknown): this
  updateAndFetchById(id: unknown, data: unknown): this
  patch(data?: unknown): this
  patchAndFetch(data: unknown): this
  patchAndFetchById(id: unknown, data: unknown): this
  delete(): this
  deleteById(id: unknown): this
  findById(id: unknown): this
  findByIds(ids: unknown[]): this
  relate(ids: unknown): this
  for(ids: unknown): this
  unrelate(): this
  throwIfNotFound(data?: PlainObject): this
  first(...args: any[]): this
  findOne(...args: any[]): this
  select(...args: any[]): this
  count(...args: any[]): this
  where(...args: any[]): this
  andWhere(...args: any[]): this
  andWhereNot(...args: any[]): this
  orWhere(...args: any[]): this
  whereNotNull(column: string): this
  orWhereNull(column: string): this
  whereIn(...args: any[]): this
  whereRaw(...args: any[]): this
  orWhereRaw(...args: any[]): this
  whereBetween(...args: any[]): this
  orderBy(...args: any[]): this
  modify(...args: any[]): this
  alias(alias: string): this
  range(start?: number, end?: number): this
  limit(limit: number): this
  offset(offset: number): this
  forUpdate(...tableNames: string[]): this
  increment(column: string, amount?: number): this
}

// NOTE: The implementation can't extend the public types of the query builder
// in `QueryBuilder.types.ts`: objection declares some of the methods that dito
// overrides as properties, and the others would have to repeat its overloads.
// It is typed against the parts of objection that dito uses and exported with
// the public types, to which it casts itself where it passes itself on:
const ObjectionQueryBuilder = objection.QueryBuilder as unknown as new (
  modelClass: ModelClass
) => QueryBuilderBase

const Implementation = class QueryBuilder extends ObjectionQueryBuilder {
  static {
    KnexHelper.mixin(this.prototype)
  }

  #ignoreGraph = false
  #scopes: Scopes = { default: true } // Eager-apply the default scope
  #allowScopes: Lookup | null = null
  #ignoreScopes: Lookup & { [SYMBOL_ALL]?: boolean } = {}
  #appliedScopes: Scopes = {}
  #allowFilters: Lookup | null = null
  #omits: string[] = []
  #transacted = false

  // @override
  clone() {
    const copy = super.clone()
    copy.#ignoreGraph = this.#ignoreGraph
    copy.#appliedScopes = { ...this.#appliedScopes }
    copy.#allowFilters = this.#allowFilters ? { ...this.#allowFilters } : null
    // Unlike `#copyScopesFromParent()` for child queries, a clone keeps all
    // scopes, graph and non-graph:
    copy.#scopes = { ...this.#scopes }
    copy.#allowScopes = this.#allowScopes ? { ...this.#allowScopes } : null
    copy.#ignoreScopes = { ...this.#ignoreScopes }
    copy.#transacted = this.#transacted
    return copy
  }

  // @override
  async execute(): Promise<any> {
    if (this.#omits.length > 0) {
      this.runAfter((result: OrArrayOf<Model>) => {
        for (const model of asArray(result)) {
          model.$omitFromJson(...this.#omits)
        }
        return result
      })
    }
    // knex rejects `limit` in deletes and leaves out `offset`, which would
    // delete all matching rows instead of a page:
    if (this.isDelete() || this.isUnrelate()) {
      const pagination = this.findOperation(/^(range|limit|offset)$/)
      if (pagination) {
        throw new QueryBuilderError(
          `Unsupported '${pagination.name}' in deletes and unrelates.`
        )
      }
    }
    this.#applyScopes()
    // Execute a clone in the transaction, so that the query itself isn't bound
    // to it and can be executed again:
    return this.#transacted && !this.knex().isTransaction
      ? this.knex().transaction(trx => this.clone().transacting(trx).execute())
      : super.execute()
  }

  hasNormalSelects() {
    // Returns true if the query defines normal selects:
    //   select(), column(), columns()
    return this.has(/^(select|columns?)$/)
  }

  hasSpecialSelects() {
    // Returns true if the query defines special selects:
    //   distinct(), count(), countDistinct(), min(), max(),
    //   sum(), sumDistinct(), avg(), avgDistinct()
    return this.hasSelects() && !this.hasNormalSelects()
  }

  // @override
  childQueryOf(query: QueryBuilder, options?: PlainObject) {
    super.childQueryOf(query, options)
    if (this.isInternal()) {
      // Internal queries shouldn't apply or inherit any scopes, not even the
      // default scope.
      this.#clearScopes(false)
    } else {
      // Inherit the graph scopes from the parent query.
      this.#ignoreGraph = query.#ignoreGraph
      this.#copyScopesFromParent(query)
    }
    return this
  }

  omit(...properties: string[]) {
    this.#omits.push(...properties)
    return this
  }

  #withScope(...args: ScopeArguments) {
    const { checkAllowedScopes, scopes } = getScopes(args)
    for (const expr of scopes) {
      if (expr) {
        const { scope, graph } = getScope(expr)
        if (
          checkAllowedScopes &&
          this.#allowScopes &&
          !Object.hasOwn(this.#allowScopes, scope)
        ) {
          throw new QueryBuilderError(
            `Query scope '${scope}' is not allowed.`
          )
        }
        this.#scopes[scope] ||= graph
      }
    }
    return scopes
  }

  withScope(...args: ScopeArguments) {
    this.#withScope(...args)
    return this
  }

  // Clear all scopes defined with `withScope()` statements, preserving the
  // default scope.
  clearWithScope() {
    return this.#clearScopes(true)
  }

  ignoreScope(...scopes: string[]) {
    if (!this.#ignoreScopes[SYMBOL_ALL]) {
      this.#ignoreScopes =
        scopes.length > 0
          ? {
              ...this.#ignoreScopes,
              ...createLookup(scopes)
            }
          : // Empty arguments = ignore all scopes
            {
              [SYMBOL_ALL]: true
            }
    }
    return this
  }

  applyScope(...args: ScopeArguments) {
    // When directly applying a scope, still use `#withScope() to merge it into
    // `this.#scopes`, so it can still be passed on to forked child queries.
    // This also handles the checks against `#allowScopes`.
    for (const expr of this.#withScope(...args)) {
      if (expr) {
        const { scope, graph } = getScope(expr)
        this.#applyScope(scope, graph)
      }
    }
    return this
  }

  allowScope(...scopes: (string | null | undefined)[]) {
    this.#allowScopes ||= {
      default: true // The default scope is always allowed.
    }
    for (const expr of scopes) {
      if (expr) {
        const { scope } = getScope(expr)
        this.#allowScopes[scope] = true
      }
    }
    return this
  }

  clearAllowScope() {
    this.#allowScopes = null
    return this
  }

  #clearScopes(addDefault: boolean) {
    // `_scopes` is an object where the keys are the scopes and the values
    // indicate if the scope should be eager-applied or not:
    this.#scopes = addDefault
      ? { default: true } // Eager-apply the default scope
      : {}
    return this
  }

  #copyScopesFromParent(query: QueryBuilder) {
    const isSameModelClass = this.modelClass() === query.modelClass()
    // Only copy `#allowScopes` and `_ignoreScopes` if it's for the same model.
    if (isSameModelClass) {
      this.#allowScopes = query.#allowScopes ? { ...query.#allowScopes } : null
      this.#ignoreScopes = { ...query.#ignoreScopes }
    }
    // When copying scopes for child-queries, we also need to take the
    // already applied scopes into account and copy those too.
    const scopes = { ...query.#appliedScopes, ...query.#scopes }
    // If the target is a child query of a graph query, copy all scopes, graph
    // and non-graph. If it is a child query of a related or eager query,
    // copy only the graph scopes.
    const shouldCopyAllScopes = isSameModelClass && query.has(/GraphAndFetch$/)
    this.#scopes = shouldCopyAllScopes
      ? scopes
      : filterScopes(scopes, (scope, graph) => graph) // copy graph-scopes only.
  }

  #applyScopes() {
    if (!this.#ignoreScopes[SYMBOL_ALL]) {
      // Objection's `isFind()` is also true for `upsertGraph()`, which rejects
      // `where` conditions on its root query, and for `truncate()`, which
      // can't have any, so check for them separately:
      const isUpsertGraph = this.has(/^upsertGraph/)
      // Only apply default scopes if this is a normal find query, meaning it
      // does not define any write operations or special selects, e.g. `count`:
      const isNormalFind = (
        this.isFind() &&
        !isUpsertGraph &&
        !this.has('truncate') &&
        !this.hasSpecialSelects()
      )
      // If this isn't a normal find query, ignore all graph operations,
      // to not mess with special selects such as `count`, etc:
      this.#ignoreGraph = !isNormalFind
      // All scopes in `_scopes` were already checked against `#allowScopes`.
      // They themselves are allowed to apply / request other scopes that
      // aren't listed, so clear `#allowScopes` and restore again after:
      const allowScopes = this.#allowScopes
      this.#allowScopes = null
      const collectedScopes: Scopes = {}
      // Scopes can themselves request more scopes by calling `withScope()`
      // In order to prevent that from causing problems while looping over
      // `_scopes`, create a local copy of the entries, set `_scopes` to an
      // empty object during iteration and check if there are new entries after
      // one full loop. Keep doing this until there's nothing left, but keep
      // track of all the applied scopes, so `_scopes` can be set to the the
      // that in the end. This is needed for child queries, see `childQueryOf()`
      let scopes = Object.entries(this.#scopes)
      while (scopes.length > 0) {
        this.#scopes = {}
        for (const [scope, graph] of scopes) {
          // Don't apply `default` scopes on anything else than a normal find
          // query:
          if (isNormalFind || scope !== 'default') {
            this.#applyScope(scope, graph)
            collectedScopes[scope] ||= graph
          } else if (isUpsertGraph) {
            // Keep the `default` scope for the child queries of upserts, e.g.
            // the refetch of `upsertGraphAndFetch()`:
            collectedScopes[scope] ||= graph
          }
        }
        scopes = Object.entries(this.#scopes)
      }
      this.#scopes = collectedScopes
      this.#allowScopes = allowScopes
      this.#ignoreGraph = false
    }
  }

  #applyScope(scope: string, graph: boolean) {
    if (!this.#ignoreScopes[SYMBOL_ALL] && !this.#ignoreScopes[scope]) {
      // Prevent multiple application of scopes. This can easily occur
      // with the nesting and eager-application of graph-scopes, see below.
      // NOTE: The boolean values indicate the `graph` settings, not whether the
      // scopes were applied or not.
      if (!(scope in this.#appliedScopes)) {
        // Only apply graph-scopes that are actually defined on the model:
        const func = this.modelClass().getScope(scope)
        if (func) {
          const query = this as unknown as PublicQueryBuilder<Model>
          func.call(query, query)
        }
        this.#appliedScopes[scope] = graph
      }
      if (graph) {
        // Also bake the scope into any graph expression that may have been
        // set already using `withGraph()` & co.
        const expr = this.graphExpressionObject()
        if (expr) {
          // Add a new modifier to the existing graph expression that
          // recursively adds the graph-scope to the resulting queries. This
          // even works if nested scopes expand the graph expression, because it
          // re-applies itself to the result.
          const name = `^${scope}`
          const modifiers = {
            [name]: (query: QueryBuilder) => {
              query.withScope(
                name,
                // Pass `false` for `checkAllowedScopes` as when `#applyScope()`
                // was called, no further checks are required.
                false
              )
              if (query.isJoinChildQuery()) {
                // Join child queries are never executed, and need to apply
                // their scopes manually. Note that it's OK to call this
                // repeatedly, because `_appliedScopes` prevents multiple
                // application of the same scope.
                query.#applyScopes()
              }
            }
          }
          this.withGraph(
            addGraphScope(this.modelClass(), expr, [name], modifiers, true)
          ).modifiers(modifiers)
        }
      }
    }
  }

  applyFilter(name: string | Record<string, unknown>, ...args: unknown[]) {
    if (isObject(name)) {
      // Multiple filters: applyFilter({ active: [], recent: [30] })
      for (const [key, value] of Object.entries(name)) {
        this.applyFilter(key, ...asArray(value))
      }
      return this
    }

    // A `!` before the name negates the filter, as in `!published`.
    const [, not, filterName] = `${name}`.match(/^(!?)(.*)$/s)!
    if (this.#allowFilters && !this.#allowFilters[filterName]) {
      throw new QueryBuilderError(
        `Query filter '${filterName}' is not allowed.`
      )
    }
    const filter = this.modelClass().definition.filters[filterName]
    if (!filter) {
      throw new QueryBuilderError(
        `Query filter '${filterName}' is not defined.`
      )
    }
    // NOTE: Filters are automatically combine with and operations!
    const handler = (query: PublicQueryBuilder<Model>) => filter(query, ...args)
    return not ? this.andWhereNot(handler) : this.andWhere(handler)
  }

  allowFilter(...filters: string[]) {
    this.#allowFilters ||= {}
    for (const filter of filters) {
      this.#allowFilters[filter] = true
    }
    return this
  }

  // @override
  // Objection's algorithm-agnostic `withGraph()` keeps the algorithms of the
  // relations that are already loaded, and uses the last used one for new
  // ones. Additionally, this handles `#ignoreGraph`:
  withGraph(expr: unknown, options: objection.WithGraphOptions = {}) {
    const { algorithm } = options
    if (algorithm !== undefined && !['fetch', 'join'].includes(algorithm)) {
      throw new QueryBuilderError(
        `Graph algorithm '${algorithm}' is unsupported.`
      )
    }
    if (!this.#ignoreGraph) {
      super.withGraph(expr, options)
    }
    return this
  }

  // @override
  withGraphFetched(expr: unknown, options?: objection.WithGraphOptions) {
    return this.withGraph(expr, { ...options, algorithm: 'fetch' })
  }

  // @override
  withGraphJoined(expr: unknown, options?: objection.WithGraphOptions) {
    return this.withGraph(expr, { ...options, algorithm: 'join' })
  }

  toSQL() {
    return this.toKnexQuery().toSQL()
  }

  raw(...args: Parameters<typeof objection.raw>) {
    // TODO: Figure out a way to support `object.raw()` syntax and return a knex
    // raw expression without accessing the private `RawBuilder.toKnexRaw()`:
    return objection.raw(...args).toKnexRaw(this)
  }

  selectRaw(...args: Parameters<typeof objection.raw>) {
    return this.select(objection.raw(...args))
  }

  // Non-deprecated version of Objection's `pluck()`
  pluck(key: string) {
    return this.runAfter(result =>
      isArray(result)
        ? result.map(it => it?.[key])
        : isObject(result)
          ? result[key]
          : result
    )
  }

  loadDataPath(
    dataPath: OrArrayOf<string>,
    options?: objection.WithGraphOptions
  ) {
    const parsedDataPath = parseDataPath(dataPath)

    const {
      property,
      relation,
      wildcard,
      expression,
      nestedDataPath,
      name
    } = this.modelClass().getPropertyOrRelationAtDataPath(parsedDataPath)

    if (nestedDataPath) {
      // Once a JSON data type is reached, even if it's not at the end of the
      // provided path, load it and assume we're done with the loading part.
      if (
        !(
          wildcard ||
          property && ['object', 'array'].includes(property.type)
        )
      ) {
        throw new QueryBuilderError(
          `Unable to load full data-path '${
            dataPath
          }' (Unmatched: '${
            nestedDataPath
          }').`
        )
      }
    }

    // Handle the special case of root-level property separately,
    // because `withGraph('(@propertyName)')` is not supported.
    if (name && !relation) {
      this.select(name)
    } else {
      this.withGraph(expression, options)
    }
    return this
  }

  // @override
  truncate({ restart = true, cascade = false } = {}) {
    if (this.isPostgreSQL()) {
      // Support `restart` and `cascade` in PostgreSQL truncate queries.
      return this.raw(
        `truncate table ??${
          restart ? ' restart identity' : ''
        }${
          cascade ? ' cascade' : ''
        }`,
        this.modelClass().tableName
      )
    }
    return super.truncate()
  }

  // @override
  insert(data: OrArrayOf<PlainObject>) {
    return this.#insert(data, 'insert')
  }

  // @override
  insertAndFetch(data: OrArrayOf<PlainObject>) {
    return this.#insert(data, 'insertAndFetch')
  }

  #insert(data: OrArrayOf<PlainObject>, method: 'insert' | 'insertAndFetch') {
    // Objection may split arrays into several queries, so insert them in one
    // transaction:
    if (isArray(data) && data.length > 1) {
      this.#transacted = true
    }
    return super[method](data)
  }

  find(
    query?: Record<string, unknown> | null,
    allowParam?: OrArrayOf<string> | Lookup
  ) {
    if (!query) return this
    const allowed = !allowParam
      ? QueryParameters.getAllowed()
      : // If it's already a lookup object just use it, otherwise convert it:
        isPlainObject(allowParam)
        ? allowParam
        : createLookup(allowParam)
    for (const [key, value] of Object.entries(query)) {
      // Support array notation for multiple parameters, as sent by axios:
      const param = key.endsWith('[]') ? key.slice(0, -2) : key
      if (!allowed[param]) {
        throw new QueryBuilderError(`Query parameter '${key}' is not allowed.`)
      }
      const paramHandler = QueryParameters.get(param)
      if (!paramHandler) {
        throw new QueryBuilderError(
          `Invalid query parameter '${param}' in '${key}=${value}'.`
        )
      }
      paramHandler(this as unknown as PublicQueryBuilder<Model>, key, value)
    }
    return this
  }

  // @override
  findById(id: unknown) {
    // Remember id so Model.createNotFoundError() can report it:
    this.context({ byId: id })
    return super.findById(id)
  }

  // @override
  patchAndFetchById(id: unknown, data: PlainObject) {
    this.context({ byId: id })
    return super.patchAndFetchById(id, data)
  }

  // @override
  updateAndFetchById(id: unknown, data: PlainObject) {
    this.context({ byId: id })
    return super.updateAndFetchById(id, data)
  }

  // @override
  deleteById(id: unknown) {
    this.context({ byId: id })
    return super.deleteById(id)
  }

  // Extend Objection's `patchAndFetch()` and `updateAndFetch()` to also support
  // arrays of models, each saved by its id, in one transaction.
  // See: https://gitter.im/Vincit/objection.js?at=5f994a5900a0f3369d366d6f

  patchAndFetch(data: OrArrayOf<PlainObject>) {
    return isArray(data)
      ? this.#saveById(data, 'patch', 'upsertGraphAndFetch')
      : super.patchAndFetch(data)
  }

  updateAndFetch(data: OrArrayOf<PlainObject>) {
    return isArray(data)
      ? this.#saveById(data, 'update', 'upsertGraphAndFetch')
      : super.updateAndFetch(data)
  }

  upsert(data: PlainObject[]) {
    return this.#saveById(data, 'upsert', 'upsertGraph')
  }

  upsertAndFetch(data: PlainObject[]) {
    return this.#saveById(data, 'upsert', 'upsertGraphAndFetch')
  }

  #saveById(
    data: PlainObject[],
    action: 'patch' | 'update' | 'upsert',
    graphMethod: 'upsertGraph' | 'upsertGraphAndFetch'
  ) {
    const modelClass = this.modelClass()
    rejectGraphControlProps(modelClass, data)
    // Upserts also insert models without ids, or with ids that don't exist yet:
    const isUpsert = action === 'upsert'
    const idProperties = modelClass.getIdPropertyArray()
    if (
      !isUpsert &&
      data.some(model => idProperties.some(key => model[key] == null))
    ) {
      throw new QueryBuilderError(`Unable to ${action} models without ids.`)
    }
    // Only save the models, not their relations, and fetch them regardless of
    // the default scope, like `insertAndFetch()`. Objection.js' strict graphs
    // run in a transaction of their own, unless the query already is in one:
    this.ignoreScope('default')
    return super[graphMethod](
      omitRelations(modelClass, data),
      {
        strict: true,
        fetchStrategy: 'OnlyNeeded',
        root: {
          added: isUpsert ? 'insert' : 'throw',
          kept: action === 'update' ? 'update' : 'patch'
        }
      }
    )
  }

  // @override
  insertGraph(data: OrArrayOf<PlainObject>, options?: PlainObject) {
    return this.#writeGraph('insertGraph', data, options, insertGraphDefaults)
  }

  // @override
  insertGraphAndFetch(data: OrArrayOf<PlainObject>, options?: PlainObject) {
    return this.#writeGraph(
      'insertGraphAndFetch',
      data,
      options,
      insertGraphDefaults
    )
  }

  // @override
  upsertGraph(data: OrArrayOf<PlainObject>, options?: PlainObject) {
    return this.#writeGraph('upsertGraph', data, options, upsertGraphDefaults)
  }

  // @override
  upsertGraphAndFetch(data: OrArrayOf<PlainObject>, options?: PlainObject) {
    return this.#writeGraph(
      'upsertGraphAndFetch',
      data,
      options,
      upsertGraphDefaults
    )
  }

  patchGraph(data: OrArrayOf<PlainObject>, options?: PlainObject) {
    return this.#writeGraph('upsertGraph', data, options, patchGraphDefaults)
  }

  patchGraphAndFetch(data: OrArrayOf<PlainObject>, options?: PlainObject) {
    return this.#writeGraph(
      'upsertGraphAndFetch',
      data,
      options,
      patchGraphDefaults
    )
  }

  updateGraph(data: OrArrayOf<PlainObject>, options?: PlainObject) {
    return this.#writeGraph('upsertGraph', data, options, updateGraphDefaults)
  }

  updateGraphAndFetch(data: OrArrayOf<PlainObject>, options?: PlainObject) {
    return this.#writeGraph(
      'upsertGraphAndFetch',
      data,
      options,
      updateGraphDefaults
    )
  }

  upsertGraphAndFetchById(
    id: Id,
    data: PlainObject,
    options?: PlainObject
  ) {
    this.context({ byId: id })
    return this.upsertGraphAndFetch(
      {
        ...data,
        ...this.modelClass().getReference(id)
      },
      options
    )
  }

  patchGraphAndFetchById(
    id: Id,
    data: PlainObject,
    options?: PlainObject
  ) {
    this.context({ byId: id })
    return this.patchGraphAndFetch(
      {
        ...data,
        ...this.modelClass().getReference(id)
      },
      options
    )
  }

  updateGraphAndFetchById(
    id: Id,
    data: PlainObject,
    options?: PlainObject
  ) {
    this.context({ byId: id })
    return this.updateGraphAndFetch(
      {
        ...data,
        ...this.modelClass().getReference(id)
      },
      options
    )
  }

  #writeGraph(
    method: GraphMethod,
    data: OrArrayOf<PlainObject>,
    options: PlainObject | undefined,
    defaults: PlainObject
  ) {
    rejectGraphControlProps(this.modelClass(), data)
    const graphProcessor = new GraphProcessor(
      this.modelClass(),
      data,
      options,
      defaults
    )
    // Strict graphs run in a transaction of their own, unless the query
    // already is in one:
    return super[method](graphProcessor.getData(), graphProcessor.getOptions())
  }

  static mixin(target: object) {
    // Expose a selection of QueryBuilder methods directly on the target,
    // redirecting the calls to `this.query()[method](...)`
    for (const method of mixinMethods) {
      if (method in target) {
        console.warn(
          `There is already a property named '${method}' on '${target}'`
        )
      } else {
        Object.defineProperty(target, method, {
          // The methods are forwarded by name:
          value(
            this: { query(): Record<string, (...args: unknown[]) => unknown> },
            ...args: unknown[]
          ) {
            return this.query()[method](...args)
          },
          configurable: true,
          enumerable: false
        })
      }
    }
  }
}

// The methods are patched by name:
const prototype = Implementation.prototype as unknown as Record<
  string,
  (...args: unknown[]) => unknown
>

// Add conversion of identifiers to all `where` statements, as well as to
// `select` and `orderBy`, by detecting use of model properties and expanding
// them to `${tableRefFor(modelClass}.${propertyName}`, for unambiguous
// identification of used properties in complex statements.
for (const key of [
  'where', 'andWhere', 'orWhere',
  'whereNot', 'orWhereNot',
  'whereIn', 'orWhereIn',
  'whereNotIn', 'orWhereNotIn',
  'whereNull', 'orWhereNull',
  'whereNotNull', 'orWhereNotNull',
  'whereBetween', 'andWhereBetween', 'orWhereBetween',
  'whereNotBetween', 'andWhereNotBetween', 'orWhereNotBetween',
  'whereColumn', 'andWhereColumn', 'orWhereColumn',
  'whereNotColumn', 'andWhereNotColumn', 'orWhereNotColumn',
  'whereComposite', 'andWhereComposite', 'orWhereComposite',
  'whereInComposite',
  'whereNotInComposite',

  'having', 'orHaving',
  'havingIn', 'orHavingIn',
  'havingNotIn', 'orHavingNotIn',
  'havingNull', 'orHavingNull',
  'havingNotNull', 'orHavingNotNull',
  'havingBetween', 'orHavingBetween',
  'havingNotBetween', 'orHavingNotBetween',

  'select', 'column', 'columns', 'first',

  'groupBy', 'orderBy'
]) {
  const method = prototype[key]
  prototype[key] = function (this: Implementation, ...args: unknown[]) {
    const modelClass = this.modelClass()
    const { properties } = modelClass.definition

    // Expands all identifiers known to the model to their extended versions.
    // They are strings, or knex's raw and reference builders:
    const expandIdentifier = (identifier: any): any => {
      // Support expansion of identifiers with aliases, e.g. `name AS newName`
      const alias = (
        isString(identifier) &&
        identifier.match(/^\s*([a-z][\w_]+)(\s+AS\s+.*)$/i)
      )
      return alias
        ? `${expandIdentifier(alias[1])}${alias[2]}`
        : identifier === '*' || identifier in properties
          ? `${this.tableRefFor(modelClass)}.${identifier}`
          : identifier
    }

    const convertArgument = (arg: unknown) => {
      if (isString(arg)) {
        arg = expandIdentifier(arg)
      } else if (isArray(arg)) {
        arg = arg.map(expandIdentifier)
      } else if (isPlainObject(arg)) {
        arg = mapKeys(arg, expandIdentifier)
      }
      return arg
    }

    const length = ['select', 'column', 'columns', 'first'].includes(key)
      ? args.length
      : 1
    for (let i = 0; i < length; i++) {
      args[i] = convertArgument(args[i])
    }
    return method.call(this, ...args)
  }
}

type Implementation = InstanceType<typeof Implementation>

export const QueryBuilder =
  Implementation as unknown as typeof PublicQueryBuilder

export type {
  Page,
  PartialDitoModelGraph,
  PartialModelObject,
  QueryFilterDefinition
} from './QueryBuilder.types.ts'

export type QueryBuilder<
  M extends Model = Model,
  R = M[],
  X = unknown
> = PublicQueryBuilder<M, R, X>

// Strip relations, as array saves only write the models:
function omitRelations(modelClass: ModelClass, data: OrArrayOf<PlainObject>) {
  const relations = modelClass.getRelations()
  const omit = (model: PlainObject) =>
    model instanceof modelClass
      ? model.$clone({ shallow: true })
      : pickBy(model, (value, key) => !(key in relations))
  return isArray(data) ? data.map(omit) : omit(data)
}

function getScopes(scopes: ScopeArguments) {
  let checkAllowedScopes = true
  const last = scopes.at(-1)
  if (isBoolean(last)) {
    checkAllowedScopes = last
    scopes = scopes.slice(0, -1)
  }
  // Without the trailing boolean, only the names of the scopes remain:
  return { checkAllowedScopes, scopes: scopes as string[] }
}

function filterScopes(
  scopes: Scopes,
  callback: (scope: string, graph: boolean) => boolean
) {
  return Object.fromEntries(
    Object.entries(scopes).filter(
      ([scope, graph]) => callback(scope, graph)
    )
  )
}

// The defaults of insertGraph(), upsertGraph(), patchGraph() and
// updateGraph(): the operation and options of their strict graph, and the
// settings of relations that own their models, and of the others, which relate
// theirs:
const insertGraphDefaults = {
  operation: 'insert',
  options: { allowRefs: true },
  owner: { added: 'insert', created: 'insert' },
  related: { added: 'relate', created: 'insert' }
}

const upsertGraphDefaults = {
  operation: 'upsert',
  options: {
    allowRefs: true,
    // When working with large graphs, using the 'OnlyNeeded' fetch-strategy
    // will reduce the number of update queries from a lot to only those
    // rows that have changes.
    fetchStrategy: 'OnlyNeeded',
    root: { added: 'insert', kept: 'patch' }
  },
  owner: {
    removed: 'delete',
    added: 'insert',
    kept: 'patch',
    created: 'insert'
  },
  related: {
    removed: 'unrelate',
    added: 'relate',
    kept: 'patch',
    created: 'insert'
  }
}

const patchGraphDefaults = {
  ...upsertGraphDefaults,
  options: {
    ...upsertGraphDefaults.options,
    root: { added: 'throw', kept: 'patch' }
  },
  owner: { ...upsertGraphDefaults.owner, added: 'throw' }
}

const updateGraphDefaults = {
  ...patchGraphDefaults,
  options: {
    ...patchGraphDefaults.options,
    root: { added: 'throw', kept: 'update' }
  },
  owner: { ...patchGraphDefaults.owner, kept: 'update' }
}

function addGraphScope(
  modelClass: ModelClass,
  expr: PlainObject,
  scopes: string[],
  modifiers: PlainObject,
  isRoot = false
): PlainObject {
  if (isRoot) {
    expr = clone(expr)
  } else {
    // Only add the scope if it's not already defined by the graph expression
    // and if it's actually available in the model's list of modifiers.
    for (const scope of scopes) {
      if (
        !expr.$modify.includes(scope) && (
          modelClass.hasScope(scope) ||
          modifiers[scope]
        )
      ) {
        expr.$modify.push(scope)
      }
    }
  }
  const relations = modelClass.getRelations()
  for (const key in expr) {
    // All enumerable properties that don't start with '$' are child nodes.
    if (key[0] !== '$') {
      const childExpr = expr[key]
      const relation = relations[childExpr.$relation || key]
      if (!relation) {
        throw new RelationError(`Invalid child expression: '${key}'`)
      }
      addGraphScope(relation.relatedModelClass, childExpr, scopes, modifiers)
    }
  }
  return expr
}

// List of all `QueryBuilder` methods to be mixed into `Model` as a short-cut
// for `model.query().METHOD()`
//
// Use this code to find all `QueryBuilder` methods:
//
// function getAllPropertyNames(obj) {
//   const proto = Object.getPrototypeOf(obj)
//   const inherited = proto ? getAllPropertyNames(proto) : []
//   return [...new Set(Object.getOwnPropertyNames(obj).concat(inherited))]
// }
//
// console.dir(getAllPropertyNames(QueryBuilder.prototype).sort(), {
//   colors: true,
//   depth: null,
//   maxArrayLength: null
// })

const mixinMethods = [
  'first',
  'find',
  'findOne',
  'findById',

  'withGraph',
  'withGraphFetched',
  'withGraphJoined',
  'clearWithGraph',

  'withScope',
  'applyScope',
  'clearWithScope',

  'clear',
  'select',

  'insert',
  'upsert',

  'update',
  'patch',
  'delete',

  'updateById',
  'patchById',
  'deleteById',

  'truncate',

  'insertAndFetch',
  'upsertAndFetch',
  'updateAndFetch',
  'patchAndFetch',

  'updateAndFetchById',
  'patchAndFetchById',

  'insertGraph',
  'upsertGraph',
  'insertGraphAndFetch',
  'upsertGraphAndFetch',

  'updateGraph',
  'patchGraph',
  'updateGraphAndFetch',
  'patchGraphAndFetch',

  'upsertGraphAndFetchById',
  'updateGraphAndFetchById',
  'patchGraphAndFetchById',

  'where',
  'whereNot',
  'whereRaw',
  'whereWrapped',
  'whereExists',
  'whereNotExists',
  'whereIn',
  'whereNotIn',
  'whereNull',
  'whereNotNull',
  'whereBetween',
  'whereNotBetween',
  'whereColumn',
  'whereNotColumn',
  'whereComposite',
  'whereInComposite',
  'whereNotInComposite',
  'whereJsonHasAny',
  'whereJsonHasAll',
  'whereJsonIsArray',
  'whereJsonNotArray',
  'whereJsonIsObject',
  'whereJsonNotObject',
  'whereJsonSubsetOf',
  'whereJsonNotSubsetOf',
  'whereJsonSupersetOf',
  'whereJsonNotSupersetOf',

  'having',
  'havingIn',
  'havingNotIn',
  'havingNull',
  'havingNotNull',
  'havingExists',
  'havingNotExists',
  'havingBetween',
  'havingNotBetween',
  'havingRaw',
  'havingWrapped'
]
