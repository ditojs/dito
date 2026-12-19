import * as objection from 'objection'
import {
  isArray,
  isString,
  isObject,
  isPlainObject,
  asArray,
  mapKeys,
  pickBy,
  parseDataPath
} from '@ditojs/utils'
import { KnexHelper } from '../lib/KnexHelper.ts'
import { GraphProcessor, rejectGraphControlProps } from '../graph/index.ts'
import { applyShape, type Shape } from '../shapes.ts'
import { QueryBuilderError } from '../errors/index.ts'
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
  hasSelects(): boolean
  toKnexQuery(): Knex.QueryBuilder
  tableRefFor(modelClass: ModelClass): string
  resultSize(): Promise<number>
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

  #omits: string[] = []
  #transacted = false

  // @override
  clone() {
    const copy = super.clone()
    copy.#omits = [...this.#omits]
    copy.#transacted = this.#transacted
    return copy
  }

  // @override
  async execute(): Promise<any> {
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
    // Execute a clone in the transaction, so that the query itself isn't bound
    // to it and can be executed again:
    if (this.#transacted && !this.knex().isTransaction) {
      return this.knex().transaction(trx =>
        this.clone().transacting(trx).execute()
      )
    }
    const result = await super.execute()
    if (this.#omits.length > 0 && result) {
      const items =
        isPlainObject(result) && isArray(result.results)
          ? result.results
          : asArray(result)
      for (const item of items) {
        if (item instanceof objection.Model) {
          item.$omitFromJson(this.#omits)
        }
      }
    }
    return result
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

  omit(...properties: string[]) {
    this.#omits.push(...properties)
    return this
  }

  // @override
  // Objection's algorithm-agnostic `withGraph()` keeps the algorithms of the
  // relations that are already loaded, and uses the last used one for new
  // ones:
  withGraph(expr: unknown, options: objection.WithGraphOptions = {}) {
    const { algorithm } = options
    if (algorithm !== undefined && !['fetch', 'join'].includes(algorithm)) {
      throw new QueryBuilderError(
        `Graph algorithm '${algorithm}' is unsupported.`
      )
    }
    return super.withGraph(expr, options)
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
          property && (property.type === 'object' || property.type === 'array')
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

  find(shape: Shape | string) {
    applyShape(this as unknown as PublicQueryBuilder<Model>, shape)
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
    // Only save the models, not their relations. Objection.js' strict graphs
    // run in a transaction of their own, unless the query already is in one:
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
  PartialModelObject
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
