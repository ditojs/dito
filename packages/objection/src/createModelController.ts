import {
  HttpError,
  isAuthorized,
  type ActionSettings,
  type Actions,
  type Authorize,
  type ControllerDefinition,
  type Handler,
  type Middleware,
  type RequestContext
} from '@ditojs/server'
import {
  createRequestContext,
  extendContext,
  getLayers,
  resolveController,
  setControllerAdapter
} from '@ditojs/server/internal'
import {
  asArray,
  isFunction,
  isObject,
  mapValues,
  pickBy
} from '@ditojs/utils'
import { getListOptions, listRecords, type RecordOptions } from './lists.ts'
import {
  applyShape,
  getCheckShape,
  mergeShapes,
  resolveFind,
  type Find
} from './shapes.ts'
import { createDefaultActions } from './createDefaultActions.ts'
import type {
  ModelControllerDefinition,
  ModelVariables
} from './defineModelController.ts'
import { defineUploads, type UploadDefinition } from './defineUploads.ts'
import { checkDelta, getRelationGraph } from './delta.ts'
import { recordGraphHeader } from './graph/records.ts'
import { resolveRecordId } from './getRecordId.ts'
import type { RelationOptions } from './createRelationController.ts'
import { checkUserChanges } from './userChanges.ts'
import {
  checkVersion,
  formatVersion,
  getRecordVersion,
  readVersion,
  versionHeader
} from './version.ts'

const recordVersionKey = 'get :id/record-version'

// The actions `get`, `post`, `get :id`, `patch :id` and `delete :id` have
// default handlers, which run for the keys that the controller or its mixins
// list in `actions`.
// A relation controls the records of one parent, and its definition has its
// variables too.
export function createModelController(
  definition: ModelControllerDefinition<any>,
  relation?: RelationOptions
): ControllerDefinition<any> {
  const { model, graph = false, relations, uploads, ...layer } = definition
  const { path, authorize, transacted, delta, filters, maxRows } = layer
  const uploadMixin = createModelUploads(model, uploads)
  const keys = getLayers(layer).flatMap(({ actions = {} }) =>
    Object.entries(actions).flatMap(([key, value]) =>
      value !== undefined ? [key] : []
    )
  )
  if (keys.includes(recordVersionKey)) {
    throw new Error(`Invalid action: '${recordVersionKey}' is reserved.`)
  }

  // All records of the model, or those of the parent in a relation:
  const createModelQuery = (context: RequestContext) => (
    relation?.createQuery(context) ?? model.query(context.database)
  )

  // The records that the controller finds, which actions narrow by their own
  // `find`:
  const createQuery = (context: RequestContext, find?: Find) =>
    applyShape(
      createModelQuery(context),
      mergeShapes(
        resolveFind(model, definition.find, context),
        resolveFind(model, find, context)
      )
    )

  // Also custom actions and saves only work on records that the controller
  // finds: those of its relation, within `where` of its `find`.
  const checkRecord = async (context: RequestContext, id: any) => {
    const shape = resolveFind(model, definition.find, context)
    if (relation || shape?.where) {
      await applyShape(createModelQuery(context), getCheckShape(model, shape))
        .findById(id)
        .throwIfNotFound()
    }
  }

  const fetchRecord = async (
    context: RequestContext,
    // Ids have the type of the model's id, as `id` of the actions:
    id: any,
    options?: RecordOptions
  ) =>
    createQuery(context, getListOptions(options).find)
      .findById(id)
      .throwIfNotFound()

  const defaultActions = pickBy(
    createDefaultActions(
      definition,
      createQuery,
      checkRecord,
      relation?.relate
    ),
    (action, key) => keys.includes(key)
  )

  // Other actions can have an `:id` further on in their path:
  const isRecordAction = (key: string) => / :id\b/.test(key)
  const isRecordWrite = (key: string) => (
    isRecordAction(key) && !key.startsWith('get ')
  )

  // `authorize` and `setupVariables` both need the record's id, so resolve it
  // once per request:
  const resolvedIds = new WeakMap<Request, Promise<any>>()
  const getId = (context: RequestContext) => {
    const request = context.req.raw
    if (!resolvedIds.has(request)) {
      resolvedIds.set(
        request,
        resolveRecordId(definition, context, context.params.id)
      )
    }
    return resolvedIds.get(request)
  }

  const setupVariables: Middleware<ModelVariables> = async (c, next) => {
    c.set('model', model)
    // Read the context on each call, for the transaction of the action:
    c.set('createQuery', () => createQuery(createRequestContext(c)))
    c.set('fetchRecords', async options => {
      const context = createRequestContext(c)
      const list = getListOptions(options)
      return listRecords(
        createQuery(context, list.find),
        context,
        filters,
        list.maxRows ?? maxRows
      )
    })
    if (isRecordAction(c.var.action)) {
      const context = createRequestContext(c)
      const id = await getId(context)
      await checkRecord(context, id)
      c.set('id', id)
      c.set('fetchRecord', options =>
        fetchRecord(createRequestContext(c), id, options)
      )
    }
    await next()
  }

  // Runs around the handlers of the controller and its mixins:
  const createHandler =
    (key: string): Handler<Record<string, any>, any, ModelVariables> =>
    async context => {
      const { database, id, data, req, header, next } = context
      const hasVersion = !!model.versionProperty
      const takesDelta = hasVersion && !!getSetting('patch :id', 'delta')
      const isPatch = key === 'patch :id'
      const isWrite = isRecordWrite(key)
      checkDelta(context, takesDelta && isPatch)
      if (hasVersion && isWrite && req.header(versionHeader)) {
        await checkVersion(model, context)
      }
      if (isObject(data)) {
        await checkUserChanges(model, isWrite ? id : null, context)
      }
      const result = await next()
      if (hasVersion && key !== 'get' && result instanceof model) {
        header(versionHeader, await getRecordVersion(model, database, result))
        if (takesDelta) {
          // Without `graph`, forms send changed relations as whole values:
          header(
            recordGraphHeader,
            JSON.stringify(graph ? getRelationGraph(result) : {})
          )
        }
      }
      return result
    }

  const controller: ControllerDefinition<any> = {
    path,
    // The settings of `layer` only count for its own actions:
    authorize,
    transacted,
    delta,
    mixins: [
      {
        middleware: [...asArray(relation?.middleware), setupVariables],
        actions: defaultActions
      },
      ...(uploadMixin ? [uploadMixin] : []),
      layer
    ],
    actions: Object.fromEntries(
      keys
        .filter(key => key in defaultActions || isRecordWrite(key))
        .map(key => [key, createHandler(key)])
    )
  }

  const actions = resolveController(controller)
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
        const id = await getId(context)
        return isAuthorized(
          extendContext(context, {
            model,
            id,
            fetchRecord: (options?: RecordOptions) =>
              fetchRecord(context, id, options)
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
  return setControllerAdapter(
    {
      ...controller,
      actions: actions.some(({ key }) => key === 'get :id')
        ? ({
            ...controllerActions,
            [recordVersionKey]: {
              authorize: (
                authorizations['get :id'] ?? getSetting('get :id', 'authorize')
              ),
              async handler({ database, id, header }) {
                if (!model.versionProperty) throw new HttpError(404)
                header(
                  versionHeader,
                  formatVersion(await readVersion(model, database, id))
                )
              }
            }
          } satisfies Actions<ModelVariables>)
        : controllerActions
    },
    () => model.adapter
  )
}

function createModelUploads(
  model: ModelControllerDefinition['model'],
  uploads: ModelControllerDefinition['uploads']
) {
  if (uploads) {
    if (!model.adapter) {
      throw new Error(
        `Unable to define the uploads of '${model.name}' before it is ` +
        'registered with an adapter.'
      )
    }
    const assets = model.definition.assets ?? {}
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
                    `Unknown asset: '${name}' on '${model.name}'.`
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
