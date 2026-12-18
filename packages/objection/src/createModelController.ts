import {
  HttpError,
  defineController,
  isAuthorized,
  type ActionSettings,
  type Actions,
  type Authorize,
  type Handler,
  type Middleware,
  type RequestContext
} from '@ditojs/server'
import {
  createRequestContext,
  getLayers,
  resolveController
} from '@ditojs/server/internal'
import {
  asArray,
  isFunction,
  isObject,
  mapValues,
  pickBy
} from '@ditojs/utils'
import { createDefaultActions } from './createDefaultActions.ts'
import type { ModelControllerDefinition } from './defineModelController.ts'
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
// A relation controls the records of one parent.
export function createModelController(
  definition: ModelControllerDefinition,
  relation?: RelationOptions
) {
  const {
    model,
    allowScope = false,
    allowParam,
    graph = false,
    relations,
    ...layer
  } = definition
  const { path, authorize, transacted, scope, delta, modify } = layer
  const keys = getLayers(layer).flatMap(({ actions = {} }) =>
    Object.keys(actions)
  )
  if (keys.includes(recordVersionKey)) {
    throw new Error(`Invalid action: '${recordVersionKey}' is reserved.`)
  }

  // The records that the actions may find:
  const createBaseQuery = (context: RequestContext, key = context.action) => {
    const query = relation?.createQuery(context) ?? model.query(context.em)
    getSetting(key, 'modify')?.(query, context)
    return query
  }

  const getScopes = (key: string) => asArray(getSetting(key, 'scope'))

  // The `createQuery()` of the actions:
  const createQuery = (context: RequestContext, key = context.action) =>
    createBaseQuery(context, key).withScope(...getScopes(key))

  // The default handlers apply the parameters of requests to their queries,
  // which may only use the allowed scopes:
  const createRequestQuery = (
    context: RequestContext,
    query = createBaseQuery(context)
  ) => {
    const scopes = getScopes(context.action)
    if (allowScope !== true) {
      query.allowScope(...asArray(allowScope || []), ...scopes)
    }
    return query.withScope(...scopes)
  }

  const defaultActions = pickBy(
    createDefaultActions(definition, createRequestQuery, relation?.relate),
    (action, key) => keys.includes(key)
  )

  // Other actions can have an `:id` further on in their path:
  const isRecordAction = (key: string) => / :id\b/.test(key)

  const setupVariables: Middleware = async (c, next) => {
    // Read the context on each call, for the transaction of the action:
    c.set('createQuery', () => createQuery(createRequestContext(c)))
    if (isRecordAction(c.var.action)) {
      const context = createRequestContext(c)
      const id = await resolveRecordId(definition, context, context.params.id)
      // Also custom actions and saves of graphs only find these records:
      if (relation || getSetting(c.var.action, 'modify')) {
        await createBaseQuery(context).findById(id).throwIfNotFound()
      }
      c.set('id', id)
      c.set('fetchRecord', async () =>
        c.var.createQuery().findById(id).throwIfNotFound()
      )
    }
    await next()
  }

  // Runs around the handlers of the controller and its mixins:
  const createHandler =
    (key: string): Handler =>
    async context => {
      const { em, id, body, c, next } = context
      const hasVersion = !!model.versionProperty
      const takesDelta = hasVersion && !!getSetting('patch :id', 'delta')
      const isPatch = key === 'patch :id'
      checkDelta(context, takesDelta && isPatch)
      if (hasVersion && isPatch && c.req.header(versionHeader)) {
        await checkVersion(model, context)
      }
      if (isObject(body)) {
        await checkUserChanges(model, isPatch ? id : null, context)
      }
      const result = await next()
      if (hasVersion && key !== 'get' && result instanceof model) {
        c.header(versionHeader, await getRecordVersion(model, em, result))
        if (takesDelta) {
          // Without `graph`, forms send changed relations as whole values:
          c.header(
            recordGraphHeader,
            JSON.stringify(graph ? getRelationGraph(result) : {})
          )
        }
      }
      return result
    }

  const controller = defineController({
    path,
    // The settings of `layer` only count for its own actions:
    authorize,
    transacted,
    scope,
    delta,
    modify,
    mixins: [
      {
        middleware: [...asArray(relation?.middleware), setupVariables],
        actions: defaultActions
      },
      layer
    ],
    actions: mapValues(defaultActions, (action, key) => createHandler(key))
  })

  const actions = resolveController(controller)
  // The version of a record is part of its `get :id`:
  const getSetting = <K extends keyof ActionSettings>(key: string, name: K) =>
    actions
      .find(
        action => action.key === (key === recordVersionKey ? 'get :id' : key)
      )
      ?.getSetting(name)

  // The functions that authorize record actions run before `setupVariables`,
  // and also for the relations of the record, so they get the record of their
  // own context and action:
  const authorizations = Object.fromEntries(
    actions.flatMap(({ key, authorize }) =>
      isRecordAction(key) && asArray(authorize).some(isFunction)
        ? [[key, createAuthorize(key, authorize!)]]
        : []
    )
  )

  function createAuthorize(key: string, authorize: Authorize): Authorize {
    return async context => {
      const id = await resolveRecordId(definition, context, context.params.id)
      return isAuthorized(
        {
          ...context,
          id,
          fetchRecord: async () =>
            createQuery(context, key).findById(id).throwIfNotFound()
        },
        authorize
      )
    }
  }

  const controllerActions: Actions = {
    ...controller.actions,
    ...mapValues(authorizations, (authorize, key) => {
      const handler = controller.actions?.[key as keyof Actions]
      return { ...(isFunction(handler) && { handler }), authorize }
    })
  }

  // Forms check through this action whether a save would be refused. It shows
  // when records change, so it needs the authorization of `get :id`:
  return {
    ...controller,
    actions: actions.some(({ key }) => key === 'get :id')
      ? ({
          ...controllerActions,
          [recordVersionKey]: {
            authorize: (
              authorizations['get :id'] ?? getSetting('get :id', 'authorize')
            ),
            async handler({ em, id, c }) {
              if (!model.versionProperty) throw new HttpError(404)
              c.header(
                versionHeader,
                formatVersion(await readVersion(model, em, id))
              )
            }
          }
        } satisfies Actions)
      : controllerActions
  }
}
