import type { PgColumn } from 'drizzle-orm/pg-core'
import {
  asArray,
  isInteger,
  isObject,
  isPlainObject,
  isFunction,
  isString,
  mapValues,
  pickBy
} from '@ditojs/utils'
import {
  createValidationError,
  HttpError,
  isAuthorized,
  type ActionSettings,
  type Actions,
  type Authorize,
  type ControllerDefinition,
  type Handler,
  type Middleware,
  type MixinDefinition,
  type RequestContext
} from '@ditojs/server'
import {
  bodyValidation,
  createRequestContext,
  extendContext,
  getLayers,
  resolveController
} from '@ditojs/server/internal'
import {
  checkDelta,
  deltaProp,
  getRelationGraph,
  recordGraphHeader
} from './delta.ts'
import { parseRequestFilters, type Filter } from './filters.ts'
import {
  findById,
  findKeysById,
  findMany,
  type RecordScope
} from './loader.ts'
import { createNotFoundError } from './model.ts'
import { deleteRecord, insertRecord, patchRecord } from './save.ts'
import { createRelationController } from './relationController.ts'
import { isRecord, serializeResult } from './serialize.ts'
import { sharedState } from './shared.ts'
import {
  hasFilter,
  mergeShapes,
  resolveFind,
  type OrderDirection
} from './shapes.ts'
import { checkUserChanges } from './userChanges.ts'
import type { AnyModel, Find, Row } from './types.ts'
import { defineUploads, type UploadDefinition } from './uploads.ts'
import {
  checkVersion,
  formatVersion,
  getCheckedVersion,
  getNextVersion,
  getRecordVersion,
  readVersion,
  versionHeader
} from './version.ts'

declare module '@ditojs/server' {
  interface ActionSettings {
    // In model controllers: whether `patch :id` takes only the changes of
    // forms, if the model has a version.
    delta?: boolean
  }
}

const recordVersionKey = 'get :id/record-version'

export type ListOptions = Find | { find?: Find; maxRows?: number }

type ModelUploadSettings = Pick<
  UploadDefinition,
  'maxSize' | 'maxFiles' | 'authorize'
>

// The variables of the context in model controllers: in their actions and
// their functions of `authorize` and `resolveId`, and as `c.var` in their
// middleware.
export interface ModelVariables {
  // The model of the controller.
  model: AnyModel
  // In actions: loads the list that the request asks for with `filter`,
  // `order` and `range`, through the `find` of the controller and the given
  // one. Lists with a `range` respond with `{ results, total }`, and lists of
  // more than `maxRows` rows with 400.
  fetchRecords: (options?: ListOptions) => Promise<any>
  // In record actions: the id of the path, converted to the type of the
  // model's id. Invalid ids respond with 400. `resolveId` can resolve aliases
  // such as `self`.
  id: any
  // In record actions: loads the record through the `find` of the controller
  // and the given one, or responds with 404. Each call reads it again, so that
  // actions can respond with what they changed.
  fetchRecord: (extra?: Find | { find?: Find }) => Promise<any>
}

// In relations, also the id of the parent, converted to the type of its
// model's id:
export type RelationVariables<Variables = ModelVariables> = Variables & {
  parentId: any
}

export interface ModelControllerDefinition<Variables = ModelVariables>
  extends ControllerDefinition<Variables> {
  model: AnyModel
  find?: Find
  filters?: Record<string, Filter>
  maxRows?: number
  graph?: boolean
  // Uploads for the model's `assets`, or overrides for individual ones:
  uploads?: boolean | Record<string, boolean | ModelUploadSettings>
  // Controllers for the records of relations, at `:parentId/<relation>`. They
  // use the `graph`, `delta` and `transacted` of the controller unless they
  // have their own.
  relations?: Record<string, RelationDefinition<Variables>>
}

export interface RelationDefinition<Variables = ModelVariables>
  extends Omit<
    ModelControllerDefinition<RelationVariables<Variables>>,
    'model' | 'path' | 'relations' | 'uploads'
  > {}

// The variables of relation controllers, with the key of the parent that
// relates its records, which their middleware sets:
export type ParentVariables = RelationVariables<{ parentKey: unknown }>

// What sets the controller of a relation apart from others of its model.
export interface RelationOptions {
  middleware: Middleware<ParentVariables>
  // The records of the parent, with the extra columns of their link table:
  getScope: (context: RequestContext) => RecordScope | Promise<RecordScope>
  // The values that tie new records to the parent, in relations that own
  // their records:
  getValues?: (context: RequestContext) => Row
  // Links an existing record, resolving to its id, and unlinks one, resolving
  // to the count. Relations that own their records create and delete them
  // instead of linking and unlinking them.
  relate?: (context: RequestContext, data: Row) => Promise<unknown>
  unrelate?: (context: RequestContext, id: unknown) => Promise<number>
}

export function defineModelController(
  definition: ModelControllerDefinition
): ControllerDefinition {
  const { controllers = [], relations = {} } = definition
  const controller = createModelController(definition)
  return {
    ...controller,
    controllers: [
      ...controllers,
      ...Object.entries(relations).map(([name, relation]) =>
        createRelationController(definition, controller, name, relation)
      )
    ]
  }
}

// A relation controls the records of one parent.
export function createModelController(
  definition: ModelControllerDefinition<any>,
  relation?: RelationOptions
): ControllerDefinition<any> {
  const {
    model,
    find,
    filters = {},
    maxRows = 1000,
    graph = false,
    uploads,
    relations: _relations,
    ...layer
  } = definition
  const uploadMixin = createModelUploads(model, uploads)

  const keys = getLayers(layer).flatMap(({ actions = {} }) =>
    Object.entries(actions).flatMap(([key, action]) =>
      action !== undefined ? [key] : []
    )
  )
  if (keys.includes(recordVersionKey)) {
    throw new Error(`Invalid action: '${recordVersionKey}' is reserved.`)
  }
  const isRecordAction = (key: string) => / :id\b/.test(key)
  const isRecordWrite = (key: string) => (
    isRecordAction(key) && !key.startsWith('get ')
  )

  // The records of the parent in a relation, or all of the model:
  const getScope = (context: RequestContext) => relation?.getScope(context)

  // Checks that the record is one that the controller finds: one of its
  // relation, within `where` of its `find`.
  const checkExists = async (context: RequestContext, id: any) => {
    const shape = resolveFind(model, find, context)
    if (relation || hasFilter(shape)) {
      const found = await findKeysById(
        context.database,
        model,
        id,
        [],
        shape,
        await getScope(context),
        context
      )
      if (!found) throw createNotFoundError(model, id)
    }
  }

  const fetchRecord = async (
    context: RequestContext,
    id: any,
    extra?: Find | { find?: Find }
  ) => {
    const extraFind =
      isPlainObject(extra) && 'find' in extra
        ? (extra as { find?: Find }).find
        : (extra as Find | undefined)
    const shape = mergeShapes(
      resolveFind(model, find, context),
      resolveFind(model, extraFind, context)
    )
    const row = await findById(
      context.database,
      model,
      id,
      shape,
      context,
      await getScope(context)
    )
    if (!row) throw createNotFoundError(model, id)
    return row
  }

  const fetchRecords = async (
    context: RequestContext,
    options?: ListOptions
  ) => {
    const list = getListOptions(options)
    const shape = mergeShapes(
      resolveFind(model, find, context),
      resolveFind(model, list.find, context)
    )
    const scope = await getScope(context)
    const { filterValues, orderBy, range } = parseListParams(
      context,
      model,
      scope?.join?.columns
    )
    const extraWhere = await parseRequestFilters(context, filters, filterValues)
    return findMany(context.database, model, {
      shape,
      extraWhere,
      scope,
      orderBy,
      range,
      maxRows: list.maxRows ?? maxRows,
      context
    })
  }

  const setupVariables: Middleware<ModelVariables> = async (c, next) => {
    c.set('model', model)
    c.set('fetchRecords', options =>
      fetchRecords(createRequestContext(c), options)
    )
    if (isRecordAction(c.var.action)) {
      const context = createRequestContext(c)
      const id = await resolveRecordId(definition, context, context.params.id)
      // Only run 1-row PK existence check (and skip on default `get :id` which
      // immediately fetches through `find`).
      if (c.var.action !== 'get :id') {
        await checkExists(context, id)
      }
      c.set('id', id)
      c.set('fetchRecord', extra =>
        fetchRecord(createRequestContext(c), id, extra)
      )
    }
    await next()
  }

  const defaultActions: Actions<ModelVariables> = pickBy(
    {
      'get': context => fetchRecords(context),

      'post': async context => {
        const { data, database, req, status, header } = context
        checkBodyObject(data)
        const id = relation?.relate
          ? await relation.relate(context, data)
          : await insertRecord(model.adapter, database, model, data, {
              graph,
              forcedValues: relation?.getValues?.(context)
            })
        const record = await fetchRecord(context, id)
        const urlPath = new URL(req.url).pathname.replace(/\/$/, '')
        status(201)
        header('Location', `${urlPath}/${id}`)
        return record
      },

      'get :id': context => fetchRecord(context, context.id),

      'patch :id': async context => {
        const { id, data, database } = context
        checkBodyObject(data)
        const { [deltaProp]: delta, ...rest } = data
        await patchRecord(model.adapter, database, model, id, rest, {
          graph,
          delta,
          forcedValues: relation?.getValues?.(context),
          nextVersion: getNextVersion(context, model),
          checkedVersion: getCheckedVersion(context)
        })
        return fetchRecord(context, id)
      },

      'delete :id': async context => {
        const { id } = context
        return {
          count: relation?.unrelate
            ? await relation.unrelate(context, id)
            : await deleteRecord(model.adapter, context.database, model, id)
        }
      }
    } as Actions<ModelVariables>,
    (_action, key) => keys.includes(key)
  )

  // Runs around the handlers of the controller and its mixins:
  const createHandler =
    (key: string): Handler<Record<string, any>, any, ModelVariables> =>
    async context => {
      const { id, database, data, req, header, next } = context
      const hasVersion = !!model.versionProperty
      const takesDelta = hasVersion && !!getSetting('patch :id', 'delta')
      checkDelta(context, takesDelta && key === 'patch :id')
      if (hasVersion && isRecordWrite(key) && req.header(versionHeader)) {
        await checkVersion(model, id, context)
      }
      if (isObject(data)) {
        await checkUserChanges(
          model.adapter,
          model,
          isRecordWrite(key) ? id : null,
          context
        )
      }
      const result = await next()
      if (hasVersion && key !== 'get' && isRecord(model, result)) {
        header(versionHeader, await getRecordVersion(model, database, result))
        if (takesDelta) {
          // Without `graph`, forms send changed relations as whole values:
          header(
            recordGraphHeader,
            JSON.stringify(graph ? getRelationGraph(model, result) : {})
          )
        }
      }
      return result
    }

  // Handlers see the raw rows, with their hidden columns and dates. What they
  // return is serialized here, once, where it leaves the controller:
  const createAction = (
    key: string
  ): Handler<Record<string, any>, any, ModelVariables> => {
    const handler: Handler<Record<string, any>, any, ModelVariables> = (
      key in defaultActions || isRecordWrite(key)
    )
      ? createHandler(key)
      : ({ next }) => next()
    return async context =>
      serializeResult(model.adapter.app, await handler(context))
  }

  const controller: ControllerDefinition<any> = {
    path: layer.path,
    // The settings of `layer` only count for its own actions:
    authorize: layer.authorize,
    transacted: layer.transacted,
    delta: layer.delta,
    mixins: [
      {
        middleware: [...asArray(relation?.middleware), setupVariables],
        actions: defaultActions
      },
      ...(uploadMixin ? [uploadMixin] : []),
      layer
    ],
    actions: Object.fromEntries(keys.map(key => [key, createAction(key)]))
  }

  const actions = resolveController(controller)
  const getAction = actions.find(({ key }) => key === 'get :id')
  const getSetting = <K extends keyof ActionSettings>(key: string, name: K) =>
    actions.find(action => action.key === key)?.getSetting(name)

  // The functions of `authorize` run before `setupVariables`, and those of
  // record actions also for the relations of the record, so they get the model
  // and the record of their own context and action:
  const authorizations = Object.fromEntries(
    actions.flatMap(({ key, authorize }) =>
      asArray(authorize).some(isFunction)
        ? [[key, createAuthorize(key, authorize!)]]
        : []
    )
  )

  function createAuthorize(key: string, authorize: Authorize<any>): Authorize {
    return async context => {
      if (isRecordAction(key)) {
        const id = await resolveRecordId(definition, context, context.params.id)
        return isAuthorized(
          extendContext(context, {
            model,
            id,
            fetchRecord: (extra?: Find) => fetchRecord(context, id, extra)
          }),
          authorize
        )
      }
      return isAuthorized(extendContext(context, { model }), authorize)
    }
  }

  const controllerActions: Actions<any> = {
    ...controller.actions,
    ...mapValues(authorizations, (authorize, key) => {
      const handler = controller.actions?.[key as keyof Actions]
      return { ...(isFunction(handler) && { handler }), authorize }
    })
  }

  // Forms check through this action whether a save would be refused. It shows
  // when records change, so it needs the authorization of `get :id`:
  return getAction
    ? {
        ...controller,
        actions: {
          ...controllerActions,
          [recordVersionKey]: {
            authorize: (
              authorizations['get :id'] ?? getAction.getSetting('authorize')
            ),
            handler: async context => {
              if (!model.versionProperty) throw new HttpError(404)
              const version = await readVersion(
                model,
                context.database,
                context.id
              )
              context.header(versionHeader, formatVersion(version))
            }
          }
        }
      }
    : { ...controller, actions: controllerActions }
}

// Declare an action that lists the records of its controller, with its own
// `find` within what the controller finds, and its own `maxRows`:
export function defineListAction(
  options?: ListOptions
): Handler<Record<string, any>, any, ModelVariables> {
  return async context => context.fetchRecords(options)
}

// Tell the options of an action from its `find` alone:
function getListOptions(options?: ListOptions) {
  return options ? (isFind(options) ? { find: options } : options) : {}
}

function isFind(options: ListOptions): options is Find {
  return (
    isFunction(options) ||
    isString(options) ||
    !('find' in options || 'maxRows' in options)
  )
}

// The ids that the requests resolved, by the definitions that resolved them
// and by their raw ids:
const resolvedIds = sharedState(
  'controller/resolvedIds',
  () =>
    new WeakMap<Request, Map<MixinDefinition<any>, Map<string, Promise<any>>>>()
)

// Resolves an id of the path with the `resolveId` of the controller's last
// layer that has one, to the type of the model's id. Aliases such as `self`
// stand for no record without a login. Each request resolves an id once, also
// if its `authorize` and its action both ask for it:
export function resolveRecordId(
  definition: MixinDefinition<any> & { model: AnyModel },
  context: RequestContext,
  rawId: string
): Promise<any> {
  const resolve = async () => {
    const { model } = definition
    const resolveId = getLayers(definition).findLast(
      layer => layer.resolveId
    )?.resolveId
    const resolved = resolveId
      ? await resolveId(extendContext(context, { id: rawId, model }))
      : rawId
    if (resolved == null) throw new HttpError(context.user ? 404 : 401)
    const id = parseId(model, String(resolved))
    if (id === null) {
      throw createValidationError(
        [
          {
            path: [model.idColumn],
            message: 'must be a whole number',
            code: 'invalid_type'
          }
        ],
        {
          message: `The provided data for the ${model.name} model is not valid`
        }
      )
    }
    return id
  }

  const request = context.req.raw
  const idsByDefinition = resolvedIds.get(request) ?? new Map()
  resolvedIds.set(request, idsByDefinition)
  const ids = idsByDefinition.get(definition) ?? new Map()
  idsByDefinition.set(definition, ids)
  if (!ids.has(rawId)) {
    ids.set(rawId, resolve())
  }
  return ids.get(rawId)
}

// Converts an id, such as the one of a path, to the type of the model's id, or
// to `null` where it isn't one.
export function parseId(model: AnyModel, raw: string | number) {
  const text = String(raw)
  const { dataType } = model.getColumn(model.idColumn)
  // Drizzle names the kind of number too, as in 'number int32':
  if (/^number\b/.test(dataType)) {
    if (!/^-?\d+$/.test(text)) return null
    const id = Number(text)
    if (!Number.isSafeInteger(id)) return null
    if (dataType === 'number int32' && (id < -2147483648 || id > 2147483647)) {
      return null
    }
    return id
  }
  return text
}

function checkBodyObject(data: unknown) {
  if (!isPlainObject(data)) {
    throw createValidationError(
      [{ message: 'must be object', code: 'type' }],
      bodyValidation
    )
  }
}

// The `extraColumns` are those that records of relations through a join table
// can be ordered by, besides their own.
function parseListParams(
  context: RequestContext,
  model: AnyModel,
  extraColumns: Record<string, PgColumn> = {}
) {
  const ownQuery: object = context.req.valid('query' as never) ?? {}
  const queries = Object.entries(context.req.queries()).filter(
    ([key]) => !Object.hasOwn(ownQuery, key)
  )
  const params = mapValues(Object.fromEntries(queries), (values = []) =>
    values.length > 1 ? values : values[0]
  )

  const filterValues: string[] = []
  for (const key of ['filter', 'filter[]']) {
    if (Object.hasOwn(params, key)) {
      filterValues.push(...asArray(params[key]))
      delete params[key]
    }
  }

  let range: [number, number] | undefined
  let orderBy: Record<string, OrderDirection> | undefined

  for (const [key, value] of Object.entries(params)) {
    const name = key.endsWith('[]') ? key.slice(0, -2) : key
    // Empty values are no range or order:
    if (name === 'range') {
      if (!value) continue
      const [from, to] = isString(value)
        ? value.split(/\s*,\s*/)
        : asArray(value)
      const start = toNumber(from)
      const end = toNumber(to)
      if (!isCount(start) || !isCount(end) || start > end) {
        throw new HttpError(400, `Invalid range: [${start}, ${end}].`)
      }
      range = [start, end]
    } else if (name === 'order') {
      if (!value) continue
      orderBy = Object.create(null)
      for (const entry of asArray(value)) {
        const parts = String(entry).trim().split(/\s+/)
        const [prop, dir = 'asc', nulls] = parts
        if (!['asc', 'desc'].includes(dir)) {
          throw new HttpError(400, `Invalid order direction: '${dir}'.`)
        }
        if ((nulls && !['first', 'last'].includes(nulls)) || parts.length > 3) {
          throw new HttpError(
            400,
            `Invalid nulls order: '${parts.slice(2).join(' ')}'.`
          )
        }
        if (
          !Object.hasOwn(extraColumns, prop) &&
          (!Object.hasOwn(model.columns, prop) || model.hidden.includes(prop))
        ) {
          throw new HttpError(400, `Invalid order property: '${prop}'.`)
        }
        orderBy![prop] = (nulls ? `${dir} ${nulls}` : dir) as OrderDirection
      }
    } else {
      throw new HttpError(400, `Query parameter '${key}' is not allowed.`)
    }
  }

  return { filterValues, orderBy, range }
}

// Clients send numbers as strings, where an empty one is none:
function toNumber(value: unknown) {
  return isString(value) ? (value.trim() ? +value : NaN) : value
}

// Positions of rows are whole numbers from 0:
function isCount(value: unknown): value is number {
  return isInteger(value) && value >= 0
}

function createModelUploads(
  model: ModelControllerDefinition['model'],
  uploads: ModelControllerDefinition['uploads']
) {
  if (uploads) {
    if (!model.adapter) {
      throw new Error(
        `Unable to define the uploads of '${
          model.name || model.tableName
        }' before it is registered with an adapter.`
      )
    }
    const { assets } = model
    const definitions: Record<string, UploadDefinition> =
      uploads === true
        ? assets
        : Object.fromEntries(
            Object.entries(uploads)
              .filter(([, setting]) => setting)
              .map(([name, setting]) => {
                const asset = assets[name]
                if (!asset) {
                  throw new Error(
                    `Unknown asset: '${name}' on '${
                      model.name || model.tableName
                    }'.`
                  )
                }
                return [
                  name,
                  setting === true ? asset : { ...asset, ...setting }
                ]
              })
          )
    if (Object.keys(definitions).length > 0) {
      return defineUploads(model.adapter, definitions)
    }
  }
  return null
}
