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
import { applyShape, resolveFind } from './shapes.ts'
import { getNextVersion } from './version.ts'

export function createDefaultActions(
  { model, find, graph = false }: ModelControllerDefinition,
  createQuery: (context: RequestContext) => QueryBuilder<Model>,
  relate?: RelationOptions['relate']
): Actions {
  // Objection can't save graphs through relations or conditions. The record is
  // known to be one that the action finds, so keep the rest of `find`, such as
  // its relations:
  const createGraphQuery = (context: RequestContext) => {
    const shape = resolveFind(find, context) ?? {}
    return applyShape(model.query(context.database), shape).clearWhere()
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
      const { data, req, status, header } = context
      checkData(data)
      const query = createQuery(context)
      const writableData = getWritableData(model, data)
      const record: Model = await (
        relate
          ? relate(query, data)
          : graph
            ? query.insertGraphAndFetch(writableData)
            : query.insertAndFetch(writableData)
      )
      await checkSaved(context, record)
      const path = new URL(req.url).pathname.replace(/\/$/, '')
      status(201)
      header('Location', `${path}/${record.$id()}`)
      return record
    },

    'get :id': ({ fetchRecord }) => fetchRecord(),

    async 'patch :id'(context) {
      const { id, data } = context
      checkData(data)
      const { [deltaProp]: delta, ...rest } = data
      // The path says which record it is, not the data:
      const idProperties = Object.keys(model.getReference(id))
      const writableData = pickBy(
        getWritableData(model, rest),
        (value, key) => !idProperties.includes(key)
      )
      if (delta && isEmpty(writableData)) {
        // Empty deltas change nothing, so keep the version:
        return createQuery(context).findById(id).throwIfNotFound()
      } else {
        Object.assign(writableData, getNextVersion(context, model))
        const save = graph
          ? createGraphQuery(context).patchGraphAndFetchById(
              id,
              writableData,
              { delta }
            )
          : createQuery(context).patchAndFetchById(id, writableData)
        return checkSaved(context, await save.throwIfNotFound())
      }
    },

    // Scopes are for reading records, so delete without them:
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
function checkData(data: unknown) {
  if (!isPlainObject(data)) {
    throw createValidationError(
      [{ message: 'must be object', code: 'type' }],
      bodyValidation
    )
  }
}
