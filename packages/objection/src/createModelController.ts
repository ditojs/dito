import {
  HttpError,
  defineController,
  type ActionSettings,
  type Actions,
  type Handler,
  type HandlerContext,
  type Middleware
} from '@ditojs/server'
import { getLayers, resolveController } from '@ditojs/server/internal'
import { asArray, isObject, mapValues, pickBy } from '@ditojs/utils'
import { createDefaultActions } from './createDefaultActions.ts'
import type { ModelControllerDefinition } from './defineModelController.ts'
import { checkDelta, getRelationGraph, recordGraphHeader } from './delta.ts'
import { getRecordId } from './getRecordId.ts'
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
    allowScope = true,
    allowFilter = true,
    allowParam,
    graph = false,
    resolveId = ({ id }) => id,
    relations,
    ...layer
  } = definition
  const { path, authorize, transacted, scope, delta } = layer
  const keys = getLayers(layer).flatMap(({ actions = {} }) =>
    Object.keys(actions)
  )
  if (keys.includes(recordVersionKey)) {
    throw new Error(`Invalid action: '${recordVersionKey}' is reserved.`)
  }

  const createQuery = (
    { em, c }: Pick<HandlerContext, 'em' | 'c'>,
    query = relation?.createQuery({ em, c }) ?? model.query(em)
  ) => {
    const scopes = asArray(getSetting(c.var.action, 'scope'))
    if (allowScope !== true) {
      query.allowScope(...asArray(allowScope || []), ...scopes)
    }
    if (allowFilter !== true) {
      query.allowFilter(...asArray(allowFilter || []))
    }
    return query.withScope(...scopes)
  }

  const defaultActions = pickBy(
    createDefaultActions(definition, createQuery, relation?.relate),
    (action, key) => keys.includes(key)
  )

  const setupRecord: Middleware = async (c, next) => {
    // Other actions can have an `:id` further on in their path:
    if (/ :id\b/.test(c.var.action)) {
      const id = getRecordId(
        model,
        await resolveId({
          ...c.var,
          params: c.req.param(),
          c,
          id: c.req.param('id')!
        })
      )
      // Also custom actions only find the records of the parent:
      await relation
        ?.createQuery({ em: c.var.em, c })
        .findById(id)
        .throwIfNotFound()
      c.set('id', id)
      c.set('getRecord', async () =>
        createQuery({ em: c.var.em, c }).findById(id).throwIfNotFound()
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
    mixins: [
      {
        middleware: [...asArray(relation?.middleware), setupRecord],
        actions: defaultActions
      },
      layer
    ],
    actions: mapValues(defaultActions, (action, key) => createHandler(key))
  })

  const actions = resolveController(controller)
  const getSetting = <K extends keyof ActionSettings>(key: string, name: K) =>
    actions.find(action => action.key === key)?.getSetting(name)

  // Forms check through this action whether a save would be refused. It shows
  // when records change, so it needs the authorization of `get :id`:
  return actions.some(({ key }) => key === 'get :id')
    ? {
        ...controller,
        actions: {
          ...controller.actions,
          [recordVersionKey]: {
            authorize: getSetting('get :id', 'authorize'),
            async handler({ em, id, c }) {
              if (!model.versionProperty) throw new HttpError(404)
              c.header(
                versionHeader,
                formatVersion(await readVersion(model, em, id))
              )
            }
          }
        } satisfies Actions
      }
    : controller
}
