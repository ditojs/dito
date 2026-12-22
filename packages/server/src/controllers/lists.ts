import { asArray, isFunction, isInteger, isString } from '@ditojs/utils'
import { HttpError } from '../errors.ts'
import type { Handler, RequestContext } from '../types.ts'

export type OrderDirection =
  | 'asc'
  | 'desc'
  | 'asc first'
  | 'asc last'
  | 'desc first'
  | 'desc last'

export type OrderEntry = [property: string, direction: OrderDirection]

export type RecordOptions<Find> = Find | { find?: Find }

export type ListOptions<Find> = Find | { find?: Find; maxRows?: number }

export interface ParsedListParams {
  filterValues: string[]
  orderBy?: OrderEntry[]
  range?: [number, number]
}

// Tell the options of a list or record call from its `find` alone:
export function getListOptions<Find>(
  options?: ListOptions<Find>
): { find?: Find; maxRows?: number } {
  return options && isFind(options) ? { find: options } : (options ?? {})
}

function isFind<Find>(options: ListOptions<Find>): options is Find {
  return (
    isFunction(options) ||
    isString(options) ||
    !('find' in (options as object) || 'maxRows' in (options as object))
  )
}

// Declare an action that lists the records of its controller, with its own
// `find` within what the controller finds, and its own `maxRows`:
export function defineListAction<
  Find,
  Variables extends {
    fetchRecords: (options?: ListOptions<Find>) => Promise<any>
  }
>(options?: ListOptions<Find>): Handler<Record<string, any>, any, Variables> {
  return async context => context.fetchRecords(options)
}

// Parse `filter`, `order` and `range` query parameters, rejecting any unknown
// parameter not already validated by the action's own `query` schema:
export function parseListParams(
  context: RequestContext,
  isOrderableProperty: (property: string) => boolean,
  maxRows?: number
): ParsedListParams {
  const ownQuery = (context.req.valid('query' as never) ?? {}) as Record<
    string,
    unknown
  >
  const params: Record<string, string | string[]> = {}
  for (const [key, values] of Object.entries(context.req.queries())) {
    if (values && !Object.hasOwn(ownQuery, key)) {
      params[key] = values.length > 1 ? values : values[0]
    }
  }
  const filterValues: string[] = []
  for (const key of ['filter', 'filter[]']) {
    if (Object.hasOwn(params, key)) {
      filterValues.push(...asArray(params[key]))
      delete params[key]
    }
  }

  let range: [number, number] | undefined
  let orderBy: OrderEntry[] | undefined

  for (const [key, value] of Object.entries(params)) {
    const name = key.endsWith('[]') ? key.slice(0, -2) : key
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
      if (maxRows !== undefined) {
        checkRangeMaxRows(range, maxRows)
      }
    } else if (name === 'order') {
      if (!value) continue
      orderBy = []
      for (const entry of asArray(value)) {
        const parts = entry.trim().split(/\s+/)
        const [property, direction = 'asc', nulls] = parts
        if (!['asc', 'desc'].includes(direction)) {
          throw new HttpError(400, `Invalid order direction: '${direction}'.`)
        }
        if (
          (nulls && !['first', 'last'].includes(nulls)) ||
          parts.length > 3
        ) {
          throw new HttpError(
            400,
            `Invalid nulls order: '${parts.slice(2).join(' ')}'.`
          )
        }
        if (!isOrderableProperty(property)) {
          throw new HttpError(400, `Invalid order property: '${property}'.`)
        }
        orderBy.push([
          property,
          (nulls ? `${direction} ${nulls}` : direction) as OrderDirection
        ])
      }
    } else {
      throw new HttpError(400, `Query parameter '${key}' is not allowed.`)
    }
  }
  return { filterValues, orderBy, range }
}

export function checkRangeMaxRows(range: [number, number], maxRows: number) {
  if (range[1] - range[0] + 1 > maxRows) {
    throw new HttpError(400, `Unable to list more than ${maxRows} rows.`)
  }
}

export function checkUnboundedMaxRows(length: number, maxRows: number) {
  if (length > maxRows) {
    throw new HttpError(
      400,
      `Unable to list more than ${maxRows} rows without a \`range\`.`
    )
  }
}

function toNumber(value: unknown) {
  return isString(value) ? (value.trim() ? +value : NaN) : Number(value)
}

function isCount(value: number) {
  return isInteger(value) && value >= 0
}
