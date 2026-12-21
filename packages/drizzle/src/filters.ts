import { z } from 'zod'
import { asArray, isArray, isString } from '@ditojs/utils'
import {
  createValidationError,
  HttpError,
  type RequestContext,
  type ValidationIssue
} from '@ditojs/server'
import {
  convertQueryValue,
  extendContext,
  queryValidation
} from '@ditojs/server/internal'
import type { Where } from './types.ts'

// ORM-agnostic `FilterWhere` returning plain `Where` data (no Drizzle/Knex
// callback needed!).
export type FilterWhere<Value = any> = (
  context: RequestContext & { value: Value; name: string }
) => Where | undefined | Promise<Where | undefined>

export type Filter = z.ZodType | { schema: z.ZodType; where: FilterWhere }

export function defineFilter<S extends z.ZodType>(filter: {
  schema: S
  where: FilterWhere<z.output<S>>
}): Filter {
  return filter
}

const textOperators = [
  'contains', 'equals', 'starts-with', 'ends-with'
] as const
type TextOperator = (typeof textOperators)[number]

const patterns: Record<TextOperator, (text: string) => string> = {
  'contains': text => `%${text}%`,
  'equals': text => text,
  'starts-with': text => `${text}%`,
  'ends-with': text => `%${text}`
}

export function defineTextFilter(properties?: string[]): Filter {
  return {
    schema: z.union([
      z.string(),
      z.tuple([z.enum(textOperators).or(z.literal('')), z.string()])
    ]),
    where({ value, name }) {
      const [operator, text]: [TextOperator | '', string] = isString(value)
        ? ['', value]
        : value
      if (!text) return undefined
      const escaped = text.replace(/[\\%_]/g, '\\$&')
      const pattern = patterns[operator || 'contains'](escaped)
      const cols = properties ?? [name]
      return cols.length === 1
        ? { [cols[0]]: { ilike: pattern } }
        : { OR: cols.map(col => ({ [col]: { ilike: pattern } })) }
    }
  }
}

export function defineDateRangeFilter(property?: string): Filter {
  const date = z.iso.datetime({ offset: true }).or(z.literal(''))
  return {
    schema: z.union([date, z.tuple([date]), z.tuple([date, date])]),
    where({ value, name }) {
      const [from, to] = asArray(value)
      const col = property ?? name
      if (from && to) {
        return { [col]: { gte: new Date(from), lte: new Date(to) } }
      }
      if (from) return { [col]: { gte: new Date(from) } }
      if (to) return { [col]: { lte: new Date(to) } }
      return undefined
    }
  }
}

export async function parseRequestFilters(
  context: RequestContext,
  filters: Record<string, Filter>,
  values: string[]
): Promise<Where[]> {
  const result: Where[] = []
  const issues: ValidationIssue[] = []
  for (const raw of values) {
    const match = raw.match(/^(!?)([^:]+):(.*)$/s)
    if (!match) {
      throw new HttpError(400, { message: `Invalid filter: '${raw}'.` })
    }
    const [, not, name, json] = match
    let args: unknown[] | null
    try {
      args = JSON.parse(`[${json}]`)
    } catch {
      args = null
    }
    if (!args) {
      throw new HttpError(400, { message: `Invalid filter: '${raw}'.` })
    }
    if (!Object.hasOwn(filters, name)) {
      throw new HttpError(400, { message: `Unknown filter: '${name}'.` })
    }
    const filter = filters[name]
    const { schema, where } =
      'safeParseAsync' in filter
        ? {
            schema: filter,
            // Arrays find the records with any of their values:
            where: ({ value, name }: any) =>
              value === undefined
                ? undefined
                : value === null
                  ? { [name]: { isNull: true } }
                  : { [name]: isArray(value) ? { in: value } : { eq: value } }
          }
        : filter
    const strings = args.flat().map(arg => (arg === null ? '' : `${arg}`))
    const parsed = await schema.safeParseAsync(
      convertQueryValue(schema, strings.length === 1 ? strings[0] : strings)
    )
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        issues.push({ ...issue, path: [name, ...issue.path] })
      }
    } else {
      const cond = await where(
        extendContext(context, { value: parsed.data, name })
      )
      if (cond) {
        result.push(not ? { NOT: cond } : cond)
      }
    }
  }
  if (issues.length > 0) {
    throw createValidationError(issues, {
      ...queryValidation,
      type: 'FilterValidation'
    })
  }
  return result
}
