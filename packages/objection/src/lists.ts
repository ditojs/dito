import { HttpError, type Handler, type RequestContext } from '@ditojs/server'
import {
  asArray,
  isFunction,
  isInteger,
  isString,
  mapValues
} from '@ditojs/utils'
import type { Context } from 'hono'
import type { Model } from './models/index.ts'
import type { QueryBuilder } from './query/index.ts'
import { applyFilters, type Filter } from './filters.ts'
import { QueryBuilderError } from './errors/index.ts'
import type { Find } from './shapes.ts'
import type { ModelVariables } from './defineModelController.ts'

export type RecordOptions = Find | { find?: Find }
export type ListOptions = Find | { find?: Find; maxRows?: number }

// Tell the options of an action from its `find` alone:
export function getListOptions(options?: ListOptions) {
  return options ? (isFind(options) ? { find: options } : options) : {}
}

function isFind(options: ListOptions): options is Find {
  return (
    isFunction(options) ||
    isString(options) ||
    !('find' in options || 'maxRows' in options)
  )
}

// Declare an action that lists the records of its controller, with its own
// `find` within what the controller finds, and its own `maxRows`:
export function defineListAction(
  options?: ListOptions
): Handler<Record<string, any>, any, ModelVariables> {
  return ({ fetchRecords }) => fetchRecords(options)
}

// Run the query as the request asks for it, with its `filter`, `order` and
// `range`:
export async function listRecords(
  query: QueryBuilder<Model, any>,
  context: RequestContext,
  filters: Record<string, Filter> = {},
  maxRows = 1000
) {
  const values: string[] = []
  const parameters = getQueryParameters(context)
  for (const key of ['filter', 'filter[]']) {
    values.push(...asArray(parameters[key] ?? []))
    delete parameters[key]
  }
  applyParameters(query, parameters)
  await applyFilters(query, context, filters, values)
  const count = getRequestedCount(parameters)
  if (count !== undefined) {
    if (count > maxRows) {
      throw new HttpError(400, {
        message: `Unable to list more than ${maxRows} rows.`
      })
    }
    return query
  } else if (maxRows === Infinity || query.has('limit')) {
    // Shapes can set a limit, as in a list of the top 10:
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
}

// Read all values of repeated parameters, of which the context's `query` only
// holds the first. Leave out those of the action's own `query` schema:
function getQueryParameters(c: Context) {
  const ownQuery: object = c.req.valid('query' as never) ?? {}
  const queries = Object.entries(c.req.queries()).filter(
    ([key]) => !Object.hasOwn(ownQuery, key)
  )
  return mapValues(Object.fromEntries(queries), (values = []) =>
    values.length > 1 ? values : values[0]
  )
}

// The most rows that a request asks for with `range`, which `applyParameters()`
// has validated, also in its array notation. The one that comes last applies:
function getRequestedCount(parameters: Record<string, unknown>) {
  const counts: number[] = []
  for (const key of ['range', 'range[]']) {
    const value = parameters[key]
    if (value) {
      const [start, end] = isString(value) ? value.split(',') : asArray(value)
      counts.push(Number(end) - Number(start) + 1)
    }
  }
  return counts.length > 0 ? Math.max(...counts) : undefined
}

function applyParameters(
  query: QueryBuilder<Model, any>,
  parameters: Record<string, any>
) {
  for (const [key, value] of Object.entries(parameters)) {
    // Support array notation for multiple parameters, as sent by axios:
    const name = key.endsWith('[]') ? key.slice(0, -2) : key
    if (name === 'range') {
      applyRange(query, value)
    } else if (name === 'order') {
      applyOrder(query, value)
    } else {
      throw new QueryBuilderError(`Query parameter '${key}' is not allowed.`)
    }
  }
}

function applyRange(query: QueryBuilder<Model, any>, value: any) {
  if (value) {
    const [from, to] = isString(value) ? value.split(/\s*,\s*/) : value
    const start = toNumber(from)
    const end = toNumber(to)
    if (isCount(start) && isCount(end) && start <= end) {
      query.range(start, end)
    } else {
      throw new QueryBuilderError(`Invalid range: [${start}, ${end}].`)
    }
  }
}

function applyOrder(query: QueryBuilder<Model, any>, value: any) {
  if (value) {
    // The order of the request replaces the one of the shape:
    query.clearOrder()
    for (const entry of asArray(value)) {
      const [propertyName, direction, nulls] = entry.trim().split(/\s+/)
      if (direction && !['asc', 'desc'].includes(direction)) {
        throw new QueryBuilderError(`Invalid order direction: '${direction}'.`)
      }
      if (nulls && !['first', 'last'].includes(nulls)) {
        throw new QueryBuilderError(`Invalid nulls order: '${nulls}'.`)
      }
      // Only order by the properties that clients see, as the order would
      // tell the values of hidden ones, e.g. `hash`:
      const modelClass = query.modelClass()
      const property = modelClass.getProperty(propertyName)
      if (
        !property ||
        property.hidden ||
        property.computed ||
        propertyName === modelClass.uidProp ||
        propertyName === modelClass.uidRefProp
      ) {
        throw new QueryBuilderError(
          `Invalid order property: '${propertyName}'.`
        )
      }
      const columnName = `${query.tableRefFor(modelClass)}.${propertyName}`
      if (nulls) {
        query.orderBy(columnName, direction, nulls)
      } else if (direction) {
        query.orderBy(columnName, direction)
      } else {
        query.orderBy(columnName)
      }
    }
  }
}

// Clients send numbers as strings, where an empty one is none:
function toNumber(value: unknown) {
  return isString(value) ? (value.trim() ? +value : NaN) : value
}

// Positions of rows are whole numbers from 0:
function isCount(value: unknown): value is number {
  return isInteger(value) && value >= 0
}
