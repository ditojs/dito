import { z } from 'zod'
import {
  isObject,
  isArray,
  isFunction,
  isString,
  isRegExp,
  isAsync,
  isPromise,
  asArray,
  equals,
  clone
} from '@ditojs/utils'
import { formats } from './formats.ts'
import type { ValidateResult } from './Schema.types.ts'

// Inserts apply `required` and the defaults, patches only validate the given
// properties. Async `validate()` functions only run in async validation.
// `formats` and `types` add to the built-in ones, by name, and `validate()`
// functions receive `context` next to `data`:
export interface ConvertOptions {
  patch?: boolean
  async?: boolean
  formats?: Record<string, z.ZodType>
  types?: Record<string, z.ZodType>
  context?: Record<string, unknown>
}

interface State extends Required<ConvertOptions> {
  schemas: Map<unknown, z.ZodType>
}

// Schemas are objects of any shape, or functions that return them:
type AnySchema = any
type SchemaObject = Record<string, any>

export function convertSchema(
  schema: AnySchema,
  {
    patch = false,
    async = false,
    formats = {},
    types = {},
    context = {}
  }: ConvertOptions = {}
) {
  return convert(schema, {
    patch,
    async,
    formats,
    types,
    context,
    schemas: new Map()
  })
}

// Converts schemas once, by the object or by the function that returns it, so
// that recursive schemas reach themselves through `z.lazy()` while converting,
// also those that factories return. `resolved` is the value of the function,
// if the caller resolved it already:
function convert(
  schema: AnySchema,
  state: State,
  resolved?: SchemaObject
): z.ZodType {
  const { schemas } = state
  let result = schemas.get(schema)
  if (!result) {
    schemas.set(
      schema,
      z.lazy(() => schemas.get(schema)!)
    )
    result = isFunction(schema)
      ? convert(resolved ?? schema(), state)
      : convertValue(schema, state)
    schemas.set(schema, result)
  }
  return result
}

// Functions return schemas that their own initializers can't reference yet,
// e.g. recursive ones:
function resolve(schema: AnySchema) {
  return isFunction(schema) ? schema() : schema
}

// Patches only relax the top-level properties; nested values are replaced as
// whole values and must satisfy their own schema:
function getNestedState(state: State): State {
  return state.patch ? { ...state, patch: false, schemas: new Map() } : state
}

function convertValue(schema: AnySchema, state: State): z.ZodType {
  if (!isObject(schema)) {
    throw new Error(`Invalid schema: '${JSON.stringify(schema)}'.`)
  }
  for (const key in schema) {
    if (!keywords.has(key)) {
      throw new Error(`Unknown keyword '${key}' in schema.`)
    }
  }
  const {
    type,
    required,
    nullable,
    enum: values,
    union,
    validate,
    discriminator
  }: SchemaObject = schema
  if (required !== undefined && typeof required !== 'boolean') {
    throw new Error(`Invalid required: '${JSON.stringify(required)}'.`)
  }
  // Reject empty names and the objects of JSON Schema's `discriminator`:
  if (
    discriminator !== undefined &&
    !(isString(discriminator) && discriminator)
  ) {
    throw new Error(
      `Invalid discriminator: '${JSON.stringify(discriminator)}', name the ` +
      'tag property with a string.'
    )
  }
  // Unions check the types of their schemas themselves:
  const typeNames: string[] = asArray(
    type ?? (union ? null : getImpliedType(schema)) ?? []
  )
  const convertType = (type: string) => convertTypeValue(type, schema, state)
  const parts: z.ZodType[] =
    typeNames.length > 1
      ? [z.union(typeNames.map(convertType), getTypeMessage(typeNames))]
      : typeNames.length > 0
        ? [convertType(typeNames[0])]
        : []
  if (values) {
    parts.push(convertValues(values))
  }
  if (union) {
    parts.push(
      z.union(
        union.map((schema: AnySchema) => convert(schema, state)),
        'must be one of the allowed values'
      )
    )
  }
  let result: z.ZodType =
    parts.length > 0
      ? parts.reduce((schema, other) => schema.and(other))
      : z.unknown()
  if (validate && (state.async || !isAsync(validate))) {
    result = result.superRefine(getValidateCheck(validate, state))
  }
  if (nullable) {
    result = result.nullable()
  }
  if (required) {
    // Dito.js' `required` means neither nullish nor an empty string:
    result = z
      .unknown()
      .refine(value => value != null && value !== '', 'is required')
      .pipe(result)
  }
  return result
}

// The type that the keywords of a schema imply, also the one that all schemas
// of a `union` share:
export function getImpliedType(schema: AnySchema): string | null {
  const {
    properties,
    values,
    keys,
    variants,
    items,
    tuple,
    union,
    minItems,
    maxItems,
    minLength,
    maxLength,
    pattern,
    format,
    minimum,
    maximum,
    range,
    decimals
  }: SchemaObject = resolve(schema)
  if (union) {
    const types = new Set(
      union.map((schema: AnySchema) => {
        const resolved = resolve(schema)
        return resolved.type ?? getImpliedType(resolved)
      })
    )
    const [type] = types
    return types.size === 1 && typeof type === 'string' ? type : null
  }
  return properties || values !== undefined || keys || variants
    ? 'object'
    : items || tuple || minItems != null || maxItems != null
      ? 'array'
      : minLength != null || maxLength != null || pattern || format
        ? 'string'
        : minimum != null || maximum != null || range || decimals != null
          ? 'number'
          : null
}

function convertTypeValue(
  type: string,
  schema: AnySchema,
  state: State
): z.ZodType {
  switch (type) {
    case 'string':
    case 'text':
    case 'color':
    case 'password': {
      const { minLength, maxLength, pattern, format } = schema
      let string = z.string()
      if (minLength != null) string = string.min(minLength)
      if (maxLength != null) string = string.max(maxLength)
      if (pattern) {
        string = string.regex(
          getPattern(pattern),
          `must match pattern "${pattern}"`
        )
      }
      // Colors are strings in the format of the admin's color type:
      return [format, type === 'color' && 'color']
        .filter(Boolean)
        .reduce<z.ZodType>(
          (schema, format) => schema.and(getFormat(format, state)),
          string
        )
    }
    case 'number':
    case 'integer': {
      const { minimum, maximum, range, decimals } = schema
      if (range && !(isArray(range) && range.length === 2)) {
        throw new Error(`Invalid range: ${JSON.stringify(range)}.`)
      }
      let number =
        type === 'integer'
          ? // Zod reports values that aren't numbers as expected numbers:
            z.int({
              error: issue =>
                issue.code === 'invalid_type'
                  ? getTypeMessage(['integer'])
                  : undefined
            })
          : z.number()
      for (const min of [minimum, range?.[0]]) {
        if (min != null) number = number.min(min)
      }
      for (const max of [maximum, range?.[1]]) {
        if (max != null) number = number.max(max)
      }
      return decimals != null
        ? number.refine(...getDecimalsCheck(decimals))
        : number
    }
    case 'boolean':
      return z.boolean()
    case 'null':
      return z.null()
    case 'array':
      return convertArray(schema, state)
    case 'object':
      return convertObject(schema, state)
    case 'date':
    case 'datetime':
    case 'timestamp':
      return dateSchema
    case 'buffer':
      return z.instanceof(Buffer, { error: 'must be a buffer' })
    case 'asset':
      return convert(asset, state)
    default: {
      const value = state.types[type]
      if (!value) {
        throw new Error(`Unknown type '${type}'.`)
      }
      return value
    }
  }
}

function convertArray(schema: AnySchema, state: State): z.ZodType {
  const { items, tuple, minItems, maxItems } = schema
  const nestedState = getNestedState(state)
  const rest = items ? convert(items, nestedState) : null
  if (tuple) {
    // Tuples hold exactly their items, and any number of `items` after them:
    for (const [key, value] of Object.entries({ minItems, maxItems })) {
      if (value != null) {
        throw new Error(`Invalid ${key} next to tuple: '${value}'.`)
      }
    }
    const [first, ...others] = tuple.map(
      (schema: AnySchema) => convert(schema, nestedState)
    )
    if (!first) {
      throw new Error(`Invalid tuple: '${JSON.stringify(tuple)}'.`)
    }
    return rest
      ? z.tuple([first, ...others], rest)
      : z.tuple([first, ...others])
  } else {
    let array = z.array(rest ?? z.unknown())
    if (minItems != null) array = array.min(minItems)
    if (maxItems != null) array = array.max(maxItems)
    return array
  }
}

function convertObject(schema: AnySchema, state: State): z.ZodType {
  const {
    properties,
    values,
    keys,
    variants,
    discriminator = 'type'
  } = schema
  if (variants) {
    return convertVariants(schema, discriminator, state)
  }
  const nestedState = getNestedState(state)
  if (values === false) {
    throw new Error(`Invalid values: 'false'.`)
  }
  const valueSchema =
    values && values !== true
      ? convert(values, nestedState)
      : values || keys
        ? z.unknown()
        : null
  if (keys) {
    const keySchema =
      typeof keys === 'string' || isRegExp(keys)
        ? z.string().regex(getPattern(keys))
        : isArray(keys) && keys.length > 0
          ? z.enum(keys)
          : null
    if (!keySchema || properties) {
      throw new Error(`Invalid keys: '${JSON.stringify(keys)}'.`)
    }
    return z.partialRecord(keySchema, valueSchema!)
  } else {
    const shape: Record<string, z.ZodType> = {}
    for (const [key, value] of Object.entries<AnySchema>(properties ?? {})) {
      const property = resolve(value)
      const schema = convert(value, nestedState, property)
      const { required, default: defaultValue } = property
      shape[key] = state.patch
        ? schema.optional()
        : defaultValue !== undefined && defaultValue !== 'now()'
          ? schema.prefault(() => clone(defaultValue))
          : required
            ? schema
            : schema.optional()
    }
    // Objects with properties hold no other keys, unless `values` allows them:
    return valueSchema
      ? z.object(shape).catchall(valueSchema)
      : properties
        ? z.strictObject(shape)
        : z.looseObject(shape)
  }
}

// Variants share the `properties` and `values` next to them, and Zod picks the
// variant by the value of its tag, as the key of `variants`, which it can only
// read from plain objects:
function convertVariants(
  schema: AnySchema,
  discriminator: string,
  state: State
) {
  const { properties, values, variants } = schema
  const [first, ...rest] = Object.entries<AnySchema>(variants).map(
    ([tag, value]) => {
      const variant = resolve(value)
      if (!isObject(variant)) {
        throw new Error(`Invalid variant: '${JSON.stringify(variant)}'.`)
      }
      const { properties: own, ...keywords }: SchemaObject = variant
      const schema: z.ZodType<unknown, any> = convert(
        {
          values,
          ...keywords,
          properties: {
            ...properties,
            ...own,
            [discriminator]: { enum: [tag], required: true }
          }
        },
        state
      )
      return z.looseObject({ [discriminator]: z.literal(tag) }).pipe(schema)
    }
  )
  if (!first) {
    throw new Error(`Invalid variants: '${JSON.stringify(variants)}'.`)
  }
  return z.discriminatedUnion(discriminator, [first, ...rest], {
    // Only the tag's own issue, the other ones get the messages of
    // `getIssueMessage()`:
    error: issue =>
      issue.code !== 'invalid_union'
        ? undefined
        : isObject(issue.input) && issue.input[discriminator] != null
          ? 'must be one of the allowed values'
          : 'is required'
  })
}

function convertValues(values: unknown[]) {
  return values.every(value => !isObject(value) && !isArray(value))
    ? z.literal(values as z.core.util.Literal[])
    : z.unknown().refine(
        value => values.some(entry => equals(entry, value)),
        'must be one of the allowed values'
      )
}

function getFormat(name: string, state: State) {
  const format = state.formats[name] ?? formats[name]
  if (!format) {
    throw new Error(`Unknown format '${name}'.`)
  }
  return format
}

// Strings are compiled with `u`, regular expressions keep their flags, except
// `g` and `y`, with which `test()` starts where the last match ended:
function getPattern(pattern: string | RegExp) {
  if (isRegExp(pattern) && /[gy]/.test(pattern.flags)) {
    throw new Error(`Invalid pattern: '${pattern}'.`)
  }
  return isRegExp(pattern) ? pattern : new RegExp(pattern, 'u')
}

function getDecimalsCheck(decimals: number) {
  if (!(Number.isInteger(decimals) && decimals >= 0)) {
    throw new Error(`Invalid decimals: ${JSON.stringify(decimals)}.`)
  }
  return [
    (value: number) => (
      (numberFormat.format(value).split('.')[1] ?? '').length <= decimals
    ),
    decimals === 0
      ? 'must be a whole number'
      : decimals === 1
        ? 'must be a number with at most one decimal place'
        : `must be a number with at most ${decimals} decimal places`
  ] as const
}

function getValidateCheck(validate: Function, { context }: State) {
  return (data: unknown, payload: z.RefinementCtx) => {
    // Report the returned errors at the value, or at their `path` within it:
    const handleResult = (result: ValidateResult) => {
      const errors = isArray(result)
        ? result
        : result === false
          ? ['is invalid']
          : []
      for (const error of errors) {
        const { message, path } = isString(error) ? { message: error } : error
        payload.addIssue({ code: 'custom', message, path })
      }
    }
    // `validate()` functions throw anything, errors without a message are
    // reported by their string conversion:
    const handleError = (error: any) =>
      payload.addIssue(error?.message || String(error))
    try {
      const result = validate({ ...context, data })
      return isPromise(result)
        ? result.then(handleResult, handleError)
        : handleResult(result)
    } catch (error) {
      handleError(error)
    }
  }
}

// The asset files that storages describe, see the `asset` type:
const asset = {
  type: 'object',
  properties: {
    key: { type: 'string', required: true },
    name: { type: 'string', required: true },
    type: { type: 'string', required: true },
    size: { type: 'integer', required: true },
    url: { type: 'string', format: 'uri' },
    width: { type: 'integer' },
    height: { type: 'integer' },
    profile: { type: 'string' }
  }
}

const keywords = new Set([
  // The structure of values:
  'type',
  'properties',
  'values',
  'keys',
  'variants',
  'discriminator',
  'items',
  'tuple',
  'union',
  'nullable',
  'required',
  'default',
  // Checks of values:
  'enum',
  'format',
  'minimum',
  'maximum',
  'range',
  'decimals',
  'minLength',
  'maxLength',
  'pattern',
  'minItems',
  'maxItems',
  'validate',
  // The facts that models and migrations read:
  'primary',
  'foreign',
  'unique',
  'index',
  'unsigned',
  'specificType',
  'computed',
  'hidden',
  'version'
])

// Dates are validated as `Date` objects, or as strings that models didn't
// convert:
const dateSchema = z.union(
  [z.date(), z.iso.date(), z.iso.datetime({ offset: true })],
  'must be a date'
)

// The messages complete the sentences of the admin, `The ${label} field
// ${message}.`, so we give Zod's issues our own, as the validators of the
// admin word them. Messages that schemas set themselves win:
export function getIssueMessage(issue: z.core.$ZodRawIssue) {
  switch (issue.code) {
    case 'invalid_type':
      return issue.input === undefined
        ? 'is required'
        : getTypeMessage([issue.expected])
    case 'too_small':
    case 'too_big': {
      const isSmall = issue.code === 'too_small'
      const limit = Number(isSmall ? issue.minimum : issue.maximum)
      return issue.origin === 'string'
        ? isSmall && limit === 1
          ? 'must not be empty'
          : `must be at ${isSmall ? 'least' : 'most'} ${
              limit === 1 ? 'one character' : `${limit} characters`
            } long`
        : issue.origin === 'array'
          ? `must contain at ${isSmall ? 'least' : 'most'} ${
              limit === 1 ? 'one item' : `${limit} items`
            }`
          : `must be ${limit} or ${isSmall ? 'more' : 'less'}`
    }
    case 'invalid_format':
      return `must be a valid ${formatNames[issue.format] ?? issue.format}`
    case 'invalid_value':
      return issue.values.length === 1
        ? `must be ${JSON.stringify(issue.values[0])}`
        : 'must be one of the allowed values'
    case 'unrecognized_keys': {
      const keys = issue.keys.map(key => `"${key}"`)
      const last = keys.pop()
      return keys.length > 0
        ? `must not contain the keys ${keys.join(', ')} and ${last}`
        : `must not contain the key ${last}`
    }
    case 'invalid_key':
      return 'is not an allowed key'
    case 'invalid_union':
      return 'must be one of the allowed values'
    default:
      return 'is invalid'
  }
}

function getTypeMessage(types: string[]) {
  const names = types.map(type => typeNames[type] ?? 'an object')
  const last = names.pop()
  return `must be ${names.length > 0 ? `${names.join(', ')} or ${last}` : last}`
}

// The names of the types in messages, also those that Zod expects:
const typeNames: Record<string, string> = {
  string: 'a string',
  text: 'a string',
  color: 'a string',
  password: 'a string',
  number: 'a number',
  integer: 'a whole number',
  int: 'a whole number',
  boolean: 'a boolean',
  null: 'null',
  array: 'a list',
  tuple: 'a list',
  date: 'a date',
  datetime: 'a date',
  timestamp: 'a date'
}

const formatNames: Record<string, string> = {
  email: 'email address',
  url: 'URL',
  uuid: 'UUID',
  date: 'date',
  time: 'time',
  datetime: 'date and time',
  hostname: 'hostname',
  ipv4: 'IPv4 address',
  ipv6: 'IPv6 address'
}

// Format numbers with all their decimals and without exponent, as
// `String(1e-7)` is `'1e-7'`:
const numberFormat = new Intl.NumberFormat('en', {
  maximumFractionDigits: 100,
  useGrouping: false
})
