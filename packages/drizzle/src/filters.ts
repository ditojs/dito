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
import type { Where } from './types.ts'

export type FilterWhere<Value = any> = ServerFilterWhere<Where, Value>

export type Filter = ServerFilter<Where>

export function defineFilter<S extends z.ZodType>(filter: {
  schema: S
  where: FilterWhere<z.output<S>>
}): Filter {
  return defineServerFilter<Where, S>(filter)
}

// Filters text across `properties`, or the property that the filter is named
// after, by the operators of the admin's text filter:
export function defineTextFilter(properties?: string[]): Filter {
  return defineFilter({
    schema: textFilterSchema,
    where({ value, name }) {
      const pattern = parseTextFilter(value)
      if (!pattern) return undefined
      const cols = properties ?? [name]
      return cols.length === 1
        ? { [cols[0]]: { ilike: pattern } }
        : { OR: cols.map(col => ({ [col]: { ilike: pattern } })) }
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
      const col = property ?? name
      const { from, to } = range
      if (from && to) return { [col]: { gte: from, lte: to } }
      if (from) return { [col]: { gte: from } }
      return { [col]: { lte: to } }
    }
  })
}
