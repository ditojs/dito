import {
  createValidationError,
  HttpError,
  type Actions,
  type HandlerContext,
  type RequestContext
} from '@ditojs/server'
import { bodyValidation } from '@ditojs/server/internal'
import type { Model } from './models/index.ts'
import type { QueryBuilder } from './query/index.ts'
import {
  asArray,
  isArray,
  isEmpty,
  isPlainObject,
  isString,
  mapValues,
  pickBy
} from '@ditojs/utils'
import type { Context } from 'hono'
import type { ModelControllerDefinition } from './defineModelController.ts'
import type { RelationOptions } from './createRelationController.ts'
import { deltaProp } from './graph/records.ts'
import { QueryBuilderError } from './errors/index.ts'
import { applyFilters } from './filters.ts'
import { getNextVersion } from './version.ts'

export function createDefaultActions(
  {
    model,
    graph = false,
    maxRows = 1000,
    filters = {},
    ...definition
  }: ModelControllerDefinition,
  createQuery: (
    context: RequestContext,
    query?: QueryBuilder<Model>
  ) => QueryBuilder<Model>,
  relate?: RelationOptions['relate']
): Actions {
  const allowParam: string[] | undefined = definition.allowParam
    ? asArray(definition.allowParam)
    : undefined

  // Apply the filters of the request by the `filters` of the controller, and
  // its other parameters by the query builder:
  const applyParameters = async (
    query: QueryBuilder<Model, any>,
    context: RequestContext,
    parameters = getQueryParameters(context.c)
  ) => {
    const values: string[] = []
    const others = { ...parameters }
    for (const key of ['filter', 'filter[]']) {
      if (key in others) {
        if (allowParam && !allowParam.includes('filter')) {
          throw new QueryBuilderError(
            `Query parameter '${key}' is not allowed.`
          )
        }
        values.push(...asArray(others[key]))
        delete others[key]
      }
    }
    query.find(others, allowParam)
    await applyFilters(query, context, filters, values)
  }

  // Saves have to leave their records where the action finds them, or fail
  // and roll back with the transaction of the action:
  const checkSaved = async (context: RequestContext, record: Model) => {
    await createQuery(context).findById(record.$id()).throwIfNotFound()
    return record
  }

  return {
    async 'get'(context) {
      const parameters = getQueryParameters(context.c)
      const query = createQuery(context)
      await applyParameters(query, context, parameters)
      const count = getRequestedCount(parameters)
      if (count !== undefined) {
        if (count > maxRows) {
          throw new HttpError(400, {
            message: `Unable to list more than ${maxRows} rows.`
          })
        }
        return query
      } else if (maxRows === Infinity) {
        return query
      } else {
        // Read one row more, to tell lists that are too long from full ones:
        const records = await query.limit(maxRows + 1)
        if (records.length > maxRows) {
          throw new HttpError(400, {
            message: `Unable to list more than ${
              maxRows
            } rows without a \`range\`.`
          })
        }
        return records
      }
    },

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

    async 'get :id'(context) {
      const query = createQuery(context).findById(context.id)
      await applyParameters(query, context)
      return query.throwIfNotFound()
    },

    async 'patch :id'(context) {
      const { em, id, body, c } = context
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
        // Objection can't save graphs through relations, but `id` is known to
        // be one of the parent's records:
        const save = graph
          ? createQuery(context, model.query(em)).patchGraphAndFetchById(
              id,
              data,
              { delta }
            )
          : createQuery(context).patchAndFetchById(id, data)
        return checkSaved(context, await save.throwIfNotFound())
      }
    },

    // Delete records regardless of the controller's scopes, but respect the
    // scopes of the request:
    async 'delete :id'(context) {
      const query = createQuery(context)
        .clearWithScope()
        .findById(context.id)
        .throwIfNotFound()
      await applyParameters(query, context)
      return { count: await (relate ? query.unrelate() : query.delete()) }
    }
  }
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

// The most rows that a request asks for with `range` and `limit`, which
// `find()` has validated, also in their array notation. It applies the one
// that comes last:
function getRequestedCount(parameters: Record<string, unknown>) {
  const counts: number[] = []
  for (const [key, value] of Object.entries(parameters)) {
    const parameter = key.endsWith('[]') ? key.slice(0, -2) : key
    if (parameter === 'range' && value) {
      const [start, end] = isString(value) ? value.split(',') : asArray(value)
      counts.push(Number(end) - Number(start) + 1)
    } else if (parameter === 'limit') {
      counts.push(Number(value))
    }
  }
  return counts.length > 0 ? Math.max(...counts) : undefined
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
