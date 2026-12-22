import { z } from 'zod'
import { extendContext } from '../context.ts'
import {
  HttpError,
  createValidationError,
  queryValidation,
  type ValidationIssue
} from '../errors.ts'
import { convertQueryValue } from '../query.ts'
import type { RequestContext } from '../types.ts'

export const textFilterOperators = [
  'contains',
  'equals',
  'starts-with',
  'ends-with'
] as const

export type TextFilterOperator = (typeof textFilterOperators)[number]

export const textFilterSchema = z.union([
  z.string(),
  z.tuple([z.enum(textFilterOperators).or(z.literal('')), z.string()])
])

const isoDateOrEmpty = z.iso.datetime({ offset: true }).or(z.literal(''))

export const dateRangeFilterSchema = z.union([
  isoDateOrEmpty,
  z.tuple([isoDateOrEmpty]),
  z.tuple([isoDateOrEmpty, isoDateOrEmpty])
])

const textPatterns: Record<TextFilterOperator, (text: string) => string> = {
  'contains': text => `%${text}%`,
  'equals': text => text,
  'starts-with': text => `${text}%`,
  'ends-with': text => `%${text}`
}

export function parseTextFilter(
  value: z.output<typeof textFilterSchema>
): string | undefined {
  const [operator, text]: [TextFilterOperator | '', string] =
    typeof value === 'string' ? ['', value] : value
  if (!text) return undefined
  const escaped = text.replace(/[\\%_]/g, '\\$&')
  return textPatterns[operator || 'contains'](escaped)
}

export function parseDateRangeFilter(
  value: z.output<typeof dateRangeFilterSchema>
): { from?: Date; to?: Date } | undefined {
  const [from, to] = typeof value === 'string' ? [value, ''] : value
  if (!from && !to) return undefined
  return {
    ...(from && { from: new Date(from) }),
    ...(to && { to: new Date(to) })
  }
}

export type FilterWhere<Condition, Value = any> = (
  context: RequestContext & { value: Value; name: string }
) => Condition | undefined | Promise<Condition | undefined>

export type Filter<Condition = any> =
  | z.ZodType
  | { schema: z.ZodType; where: FilterWhere<Condition> }

export function defineFilter<Condition, Schema extends z.ZodType>(filter: {
  schema: Schema
  where: FilterWhere<Condition, z.output<Schema>>
}): Filter<Condition> {
  return filter
}

export interface ParsedFilter<Condition> {
  condition: Condition
  negate: boolean
}

// Parse and validate `?filter=` query values against the controller's declared
// filters, returning the resolved conditions along with their negation flag.
export async function parseFilters<Condition>({
  context,
  filters,
  values,
  createPropertyCondition
}: {
  context: RequestContext
  filters: Record<string, Filter<Condition>>
  values: string[]
  createPropertyCondition: (
    name: string,
    value: unknown
  ) => Condition | undefined
}): Promise<ParsedFilter<Condition>[]> {
  const issues: ValidationIssue[] = []
  const parsed: ParsedFilter<Condition>[] = []
  for (const raw of values) {
    const match = raw.match(/^(!?)([^:]+):(.*)$/s)
    if (!match) {
      throw new HttpError(400, { message: `Invalid filter: '${raw}'.` })
    }
    const [, not, name, json] = match
    const args = parseArguments(json)
    if (!args) {
      throw new HttpError(400, { message: `Invalid filter: '${raw}'.` })
    }
    if (!Object.hasOwn(filters, name)) {
      throw new HttpError(400, { message: `Unknown filter: '${name}'.` })
    }
    const filter = filters[name]
    // `'safeParseAsync' in filter` avoids `instanceof` across duplicate Zod
    // copies:
    const { schema, where } =
      'safeParseAsync' in filter
        ? {
            schema: filter,
            where: ({ value }: { value: unknown }) =>
              createPropertyCondition(name, value)
          }
        : filter
    const strings = args.flat().map(arg => (arg === null ? '' : `${arg}`))
    const converted = convertQueryValue(
      schema,
      strings.length === 1 ? strings[0] : strings
    )
    const result = await schema.safeParseAsync(converted)
    if (result.success) {
      const condition = await where(
        extendContext(context, { value: result.data, name })
      )
      if (condition) {
        parsed.push({ condition, negate: !!not })
      }
    } else {
      for (const issue of result.error.issues) {
        issues.push({ ...issue, path: [name, ...issue.path] })
      }
    }
  }
  if (issues.length > 0) {
    throw createValidationError(issues, {
      ...queryValidation,
      type: 'FilterValidation'
    })
  }
  return parsed
}

function parseArguments(json: string): unknown[] | null {
  try {
    return JSON.parse(`[${json}]`)
  } catch {
    return null
  }
}
