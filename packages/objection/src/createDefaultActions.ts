import {
  createValidationError,
  type Actions,
  type RequestContext
} from '@ditojs/server'
import { bodyValidation } from '@ditojs/server/internal'
import type { Model } from './models/index.ts'
import type { QueryBuilder } from './query/index.ts'
import { isArray, isEmpty, isPlainObject, pickBy } from '@ditojs/utils'
import type { ModelControllerDefinition } from './defineModelController.ts'
import type { RelationOptions } from './createRelationController.ts'
import { deltaProp } from './graph/records.ts'
import { getNextVersion } from './version.ts'

export function createDefaultActions(
  { model, find, graph = false }: ModelControllerDefinition,
  createQuery: (context: RequestContext) => QueryBuilder<Model>,
  relate?: RelationOptions['relate']
): Actions {
  // Objection can't save graphs through relations or conditions. The record is
  // known to be one that the action finds, so keep the rest of `find`, such as
  // its scopes:
  const createGraphQuery = (context: RequestContext) => {
    const query = model.query(context.database)
    find?.(query, context)
    return query.clearWhere()
  }

  // Saves have to leave their records where the action finds them, or fail
  // and roll back with the transaction of the action:
  const checkSaved = async (context: RequestContext, record: Model) => {
    await createQuery(context).findById(record.$id()).throwIfNotFound()
    return record
  }

  return {
    'get': ({ fetchRecords }) => fetchRecords(),

    async 'post'(context) {
      const { body, c } = context
      checkBody(body)
      const query = createQuery(context)
      const data = getWritableData(model, body)
      const record: Model = await (
        relate
          ? relate(query, body)
          : graph
            ? query.insertGraphAndFetch(data)
            : query.insertAndFetch(data)
      )
      await checkSaved(context, record)
      const path = new URL(c.req.url).pathname.replace(/\/$/, '')
      c.status(201)
      c.header('Location', `${path}/${record.$id()}`)
      return record
    },

    'get :id': ({ fetchRecord }) => fetchRecord(),

    async 'patch :id'(context) {
      const { id, body, c } = context
      checkBody(body)
      const { [deltaProp]: delta, ...rest } = body
      // The path says which record it is, not the body:
      const idProperties = Object.keys(model.getReference(id))
      const data = pickBy(
        getWritableData(model, rest),
        (value, key) => !idProperties.includes(key)
      )
      if (delta && isEmpty(data)) {
        // Empty deltas change nothing, so keep the version:
        return createQuery(context).findById(id).throwIfNotFound()
      } else {
        Object.assign(data, getNextVersion(c, model))
        const save = graph
          ? createGraphQuery(context).patchGraphAndFetchById(id, data, {
              delta
            })
          : createQuery(context).patchAndFetchById(id, data)
        return checkSaved(context, await save.throwIfNotFound())
      }
    },

    // The scopes that `find` adds are for reading records, so delete without
    // them:
    async 'delete :id'(context) {
      const query = createQuery(context)
        .clearWithScope()
        .findById(context.id)
        .throwIfNotFound()
      return { count: await (relate ? query.unrelate() : query.delete()) }
    }
  }
}

// Keep what clients may write, also in the related records of graphs: not the
// properties that are hidden from them, nor the versions that saves count.
function getWritableData(
  model: typeof Model,
  data: Record<string, any>
): Record<string, any> {
  const { hiddenAttributes, versionProperty } = model
  // Objection types the relations, with its own model classes:
  const relations: Record<string, any> = model.getRelations()
  const getRelatedData = (name: string, value: unknown) =>
    isPlainObject(value)
      ? getWritableData(relations[name].relatedModelClass, value)
      : value
  return Object.fromEntries(
    Object.entries(data)
      .filter(
        ([key]) => !hiddenAttributes.includes(key) && key !== versionProperty
      )
      .map(([key, value]) => [
        key,
        relations[key]
          ? isArray(value)
            ? value.map(related => getRelatedData(key, related))
            : getRelatedData(key, value)
          : value
      ])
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
