import {
  createValidationError,
  type Actions,
  type HandlerContext
} from '@ditojs/server'
import { bodyValidation } from '@ditojs/server/internal'
import type { Model, QueryBuilder } from '@ditojs/app'
import { asArray, isEmpty, isPlainObject, mapValues } from '@ditojs/utils'
import type { Context } from 'hono'
import type { ModelControllerDefinition } from './defineModelController.ts'
import type { RelationOptions } from './createRelationController.ts'
import { deltaProp } from './delta.ts'
import { getNextVersion } from './version.ts'

export function createDefaultActions(
  { model, graph = false, ...definition }: ModelControllerDefinition,
  createQuery: (
    context: Pick<HandlerContext, 'em' | 'c'>,
    query?: QueryBuilder<Model>
  ) => QueryBuilder<Model>,
  relate?: RelationOptions['relate']
) {
  const allowParam = definition.allowParam && asArray(definition.allowParam)

  return {
    'get': context =>
      createQuery(context).find(getQueryParameters(context.c), allowParam),

    async 'post'(context) {
      const { body, c } = context
      checkBody(body)
      const query = createQuery(context)
      const record: Model = await (
        relate
          ? relate(query, body)
          : graph
            ? query.insertGraphAndFetch(body)
            : query.insertAndFetch(body)
      )
      const path = new URL(c.req.url).pathname.replace(/\/$/, '')
      c.status(201)
      c.header('Location', `${path}/${record.$id()}`)
      return record
    },

    'get :id': context =>
      createQuery(context)
        .findById(context.id)
        .find(getQueryParameters(context.c), allowParam)
        .throwIfNotFound(),

    'patch :id'(context) {
      const { em, id, body, c } = context
      checkBody(body)
      const { [deltaProp]: delta, ...data } = body
      if (delta && isEmpty(data)) {
        // Empty deltas change nothing, so keep the version:
        return createQuery(context).findById(id).throwIfNotFound()
      } else {
        Object.assign(data, getNextVersion(c, model))
        // Objection can't save graphs through relations, but `id` is known to
        // be one of the parent's records:
        const save = graph
          ? createQuery(context, model.query(em)).patchGraphAndFetchById(
              id,
              data,
              { delta }
            )
          : createQuery(context).patchAndFetchById(id, data)
        return save.throwIfNotFound()
      }
    },

    // Delete records regardless of the controller's scopes, but respect the
    // scopes of the request:
    async 'delete :id'(context) {
      const query = createQuery(context)
        .clearWithScope()
        .findById(context.id)
        .find(getQueryParameters(context.c), allowParam)
        .throwIfNotFound()
      return { count: await (relate ? query.unrelate() : query.delete()) }
    }
  } satisfies Actions
}

// Read all values of repeated parameters, of which the context's `query` only
// holds the first. Leave out those of the action's own `query` schema:
function getQueryParameters(c: Context) {
  const ownQuery: object = c.req.valid('query' as never) ?? {}
  const queries = Object.entries(c.req.queries()).filter(
    ([key]) => !Object.hasOwn(ownQuery, key)
  )
  return mapValues(Object.fromEntries(queries), values =>
    values.length > 1 ? values : values[0]
  )
}

// Other JSON values, such as `null`, fail inside of Objection instead of in the
// validation of the model:
function checkBody(body: unknown) {
  if (!isPlainObject(body)) {
    throw createValidationError(
      [{ message: 'must be object', code: 'type' }],
      bodyValidation
    )
  }
}
