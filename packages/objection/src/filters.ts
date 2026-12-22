import type { z } from 'zod'
import {
  dateRangeFilterSchema,
  defineFilter as defineServerFilter,
  parseDateRangeFilter,
  parseTextFilter,
  textFilterSchema,
  type Filter as ServerFilter,
  type FilterWhere as ServerFilterWhere
} from '@ditojs/server/internal'
import type { QueryBuilder } from './query/index.ts'
import { applyIlike } from './shapes.ts'

export type Condition =
  | Record<string, unknown>
  | ((query: QueryBuilder<any>) => void)

export type FilterWhere<Value = any> = ServerFilterWhere<Condition, Value>

export type Filter = ServerFilter<Condition>

export function defineFilter<S extends z.ZodType>(filter: {
  schema: S
  where: FilterWhere<z.output<S>>
}): Filter {
  return defineServerFilter<Condition, S>(filter)
}

// Filters text across `properties`, or the property that the filter is named
// after, by the operators of the admin's text filter:
export function defineTextFilter(properties?: string[]): Filter {
  return defineFilter({
    schema: textFilterSchema,
    where({ value, name }) {
      const pattern = parseTextFilter(value)
      return pattern ? matchText(properties ?? [name], pattern) : undefined
    }
  })
}

// Filters dates between two timestamps, open on either side:
export function defineDateRangeFilter(property?: string): Filter {
  return defineFilter({
    schema: dateRangeFilterSchema,
    where({ value, name }) {
      const range = parseDateRangeFilter(value)
      if (!range) return undefined
      const column = property ?? name
      const { from, to } = range
      return from && to
        ? query => query.whereBetween(column, [from, to])
        : from
          ? query => query.where(column, '>=', from)
          : query => query.where(column, '<=', to!)
    }
  })
}

function matchText(properties: string[], pattern: string) {
  return (query: QueryBuilder<any>) => {
    const modelClass = query.modelClass()
    const tableRef = query.tableRefFor(modelClass)
    for (const property of properties) {
      const column = Object.hasOwn(modelClass.definition.properties, property)
        ? `${tableRef}.${property}`
        : property
      applyIlike(query, column, pattern, { or: true })
    }
  }
}
