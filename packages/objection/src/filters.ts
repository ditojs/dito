import { z } from 'zod'
import {
  createValidationError,
  HttpError,
  type RequestContext,
  type ValidationIssue
} from '@ditojs/server'
import { convertQueryValue, queryValidation } from '@ditojs/server/internal'
import type { Model } from './models/index.ts'
import { QueryFilters, type QueryBuilder } from './query/index.ts'
import { asArray, isString } from '@ditojs/utils'

// The condition of a filter: the values of properties, or a function that
// adds to the query. Without one, the filter is skipped.
type Condition =
  | Record<string, unknown>
  | ((query: QueryBuilder<Model>) => void)
  | undefined

export type FilterWhere<Value = any> = (
  context: RequestContext & { value: Value; name: string }
) => Condition | Promise<Condition>

// A schema alone is short for `{ [name]: value }`.
export type Filter = z.ZodType | { schema: z.ZodType; where: FilterWhere }

export function defineFilter<S extends z.ZodType>(filter: {
  schema: S
  where: FilterWhere<z.output<S>>
}): Filter {
  return filter
}

const operators = ['contains', 'equals', 'starts-with', 'ends-with'] as const

// The admin's `text` filter sends `filter=name:"text"`, or with operators
// `filter=name:"operator","text"`. Without properties, a filter applies to the
// property of its name.
export function defineTextFilter(properties?: string[]): Filter {
  return {
    schema: z.union([
      z.string(),
      z.tuple([z.enum(operators).or(z.literal('')), z.string()])
    ]),
    where({ value, name }: { value: string | [string, string]; name: string }) {
      const [operator, text] = isString(value) ? ['', value] : value
      return text
        ? createTypeCondition('text', properties ?? [name], { operator, text })
        : undefined
    }
  }
}

// The admin's `date-range` filter sends `filter=name:"from","to"`, either of
// which may be empty.
export function defineDateRangeFilter(property?: string): Filter {
  const date = z.iso.datetime({ offset: true }).or(z.literal(''))
  return {
    schema: z.union([date, z.tuple([date]), z.tuple([date, date])]),
    where({ value, name }: { value: string | string[]; name: string }) {
      const [from, to] = asArray(value)
      return from || to
        ? createTypeCondition('date-range', [property ?? name], { from, to })
        : undefined
    }
  }
}

// Apply the filters of a request, `name:args` with the arguments as JSON, by
// the filters of the controller. A `!` before the name negates the filter.
export async function applyFilters(
  query: QueryBuilder<Model, any>,
  context: RequestContext,
  filters: Record<string, Filter>,
  values: string[]
) {
  const issues: ValidationIssue[] = []
  for (const value of values) {
    const [, not, name, json] = value.match(/^(!?)(\w+):(.*)$/s) ?? []
    const args = parseArguments(json)
    if (!args) {
      throw new HttpError(400, { message: `Invalid filter: '${value}'.` })
    }
    if (!Object.hasOwn(filters, name)) {
      throw new HttpError(400, { message: `Unknown filter: '${name}'.` })
    }
    const filter = filters[name]
    // Not `instanceof`, which fails with two copies of Zod:
    const { schema, where } =
      'safeParseAsync' in filter
        ? { schema: filter, where: getPropertyCondition }
        : filter
    // Convert the arguments by the schema, as query values are. `null` keeps
    // its position as '', and several arguments give the schema an array:
    const strings = args.flat().map(arg => (arg === null ? '' : `${arg}`))
    const { data, error } = await schema.safeParseAsync(
      convertQueryValue(schema, strings.length === 1 ? strings[0] : strings)
    )
    if (error) {
      for (const issue of error.issues) {
        issues.push({ ...issue, path: [name, ...issue.path] })
      }
    } else {
      const condition = await where({ ...context, value: data, name })
      if (condition) {
        // Objection's `where()` takes both, and groups those of functions:
        const where: any = condition
        if (not) {
          query.whereNot(where)
        } else {
          query.where(where)
        }
      }
    }
  }
  if (issues.length > 0) {
    throw createValidationError(issues, {
      ...queryValidation,
      type: 'FilterValidation'
    })
  }
}

const getPropertyCondition: FilterWhere = ({ value, name }) => ({
  [name]: value
})

// The condition of one of the filter types of `QueryFilters`, that any of the
// properties may meet.
function createTypeCondition(
  type: string,
  properties: string[],
  values: Record<string, unknown>
) {
  const { handler } = QueryFilters.get(type)!
  return (query: QueryBuilder<Model>) => {
    for (const property of properties) {
      query.orWhere((query: QueryBuilder<Model>) =>
        handler(query, property, values)
      )
    }
  }
}

function parseArguments(json = ''): unknown[] | null {
  try {
    return JSON.parse(`[${json}]`)
  } catch {
    return null
  }
}
