import { HttpError, type Handler, type RequestContext } from '@ditojs/server'
import { asArray, isFunction, isString, mapValues } from '@ditojs/utils'
import type { Context } from 'hono'
import type { Model } from './models/index.ts'
import type { QueryBuilder } from './query/index.ts'
import { applyFilters, type Filter } from './filters.ts'
import type { Find } from './shapes.ts'

export type RecordOptions = Find | { find?: Find }
export type ListOptions = Find | { find?: Find; maxRows?: number }

// Tell the options of an action from its `find` alone:
export function getListOptions(options: ListOptions) {
  return isFind(options) ? { find: options } : options
}

function isFind(options: ListOptions): options is Find {
  return isFunction(options) || !('find' in options || 'maxRows' in options)
}

// Declare an action that lists the records of its controller, with its own
// `find` on top of the controller's, and its own `maxRows`:
export function defineListAction(options?: ListOptions): Handler {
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
  // Apply the filters by the `filters` of the controller, and the other
  // parameters by the query builder, which knows more than requests may use:
  query.find(parameters, ['order', 'range'])
  await applyFilters(query, context, filters, values)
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

// The most rows that a request asks for with `range`, which `find()` has
// validated, also in its array notation. It applies the one that comes last:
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
