import { isString, isInteger, asArray } from '@ditojs/utils'
import Registry from './Registry.ts'
import { ResponseError } from '@ditojs/app'
import { QueryBuilderError } from '../errors/index.ts'
import type { QueryBuilder } from './QueryBuilder.ts'
import type { OrArrayOf } from '../types.ts'

export type QueryParameterOptions = {
  scope?: OrArrayOf<string>
  filter?: OrArrayOf<string>
  /**
   * A range between two numbers. When expressed as a string, the value is split
   * at the ',' character ignoring any spaces on either side. i.e. `'1,2'` and
   * `'1 , 2'`
   */
  range?: [number | string, number | string] | string
  limit?: number
  offset?: number
  order?: OrArrayOf<string>
}

export type QueryParameterOptionKey = keyof QueryParameterOptions

// The values of query parameters are strings, arrays of them, or what clients
// send otherwise, see `QueryBuilder.find()`:
type QueryParameter = (query: QueryBuilder, key: string, value: any) => void

export const QueryParameters = new Registry<QueryParameter>()

QueryParameters.register({
  scope(query, key, value) {
    // Use `applyScope()` instead of `withScope()`, so the scope applied here
    // can clear earlier `withScope()` statements before `execute()` is run.
    query.applyScope(...asArray(value))
  },

  filter(query, key, value) {
    try {
      for (const filter of asArray(value)) {
        const [, name, json] = filter.match(/^(!?\w+):(.*)$/)
        query.applyFilter(name, ...JSON.parse(`[${json}]`))
      }
    } catch (error: any) {
      // Invalid filters throw errors of any kind, e.g. of `JSON.parse()`:
      throw error instanceof ResponseError
        ? error
        : new QueryBuilderError(
            `Invalid Query filter parameters: ${error.message}.`
          )
    }
  },

  range(query, key, value) {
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
  },

  limit(query, key, value) {
    query.limit(parseCount(key, value))
  },

  offset(query, key, value) {
    query.offset(parseCount(key, value))
  },

  order(query, key, value) {
    if (value) {
      for (const entry of asArray(value)) {
        const [propertyName, direction, nulls] = entry.trim().split(/\s+/)
        if (direction && !['asc', 'desc'].includes(direction)) {
          throw new QueryBuilderError(
            `Invalid order direction: '${direction}'.`
          )
        }
        if (nulls && !['first', 'last'].includes(nulls)) {
          throw new QueryBuilderError(
            `Invalid nulls order: '${nulls}'.`
          )
        }
        // Only order by the properties that clients see, as the order would
        // tell the values of hidden ones, e.g. `hash`:
        const modelClass = query.modelClass()
        const property = modelClass.getProperty(propertyName)
        if (!property || property.hidden || property.computed) {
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
})

// Clients send numbers as strings, where an empty one is none:
function toNumber(value: unknown) {
  return isString(value) ? (value.trim() ? +value : NaN) : value
}

// Counts and positions of rows are whole numbers from 0:
function isCount(value: unknown): value is number {
  return isInteger(value) && value >= 0
}

function parseCount(key: string, value: unknown) {
  const count = toNumber(value)
  if (isCount(count)) {
    return count
  } else {
    throw new QueryBuilderError(`Invalid ${key}: '${value}'.`)
  }
}
