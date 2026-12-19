import { z } from 'zod'
import {
  isObject,
  isArray,
  isFunction,
  isString,
  isAsync,
  isPromise,
  asArray,
  equals,
  clone
} from '@ditojs/utils'
import { asset, color } from './types/index.ts'
import type { ObjectionAdapter } from '../ObjectionAdapter.ts'
import type { ModelClass, Relation } from '../models/Model.ts'
import type { SchemaObject, LiteralUnion, OrArrayOf } from '../types.ts'
import type { ValidateResult } from './Schema.types.ts'

export type SchemaType = LiteralUnion<
  | 'string'
  | 'text'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'object'
  | 'array'
  | 'null'
  | 'date'
  | 'datetime'
  | 'timestamp'
  | 'color'
>

// Inserts apply `required` and the defaults, patches only validate the given
// properties. Async `validate()` functions only run in async validation. Graphs
// validate relations too. `validate()` receives these options:
export interface ConvertOptions {
  patch?: boolean
  async?: boolean
  graph?: boolean
}

interface Context extends Required<ConvertOptions> {
  adapter: ObjectionAdapter
  patchObject: boolean
  definitions: SchemaObject
  schemas: Map<unknown, z.ZodType>
}

// Schemas are objects, or booleans:
type AnySchema = any

export function convertSchema(
  schema: AnySchema,
  adapter: ObjectionAdapter,
  options: ConvertOptions = {}
) {
  return convert(schema, createContext(schema, adapter, options))
}

// Validate models by their properties, and by their relations in graphs. The
// model's own `validate()` sees the relations too:
export function convertModel(modelClass: ModelClass, options: ConvertOptions) {
  const { validate, ...jsonSchema } = modelClass.jsonSchema
  const context = createContext(jsonSchema, modelClass.adapter, options)
  const relations = context.graph
    ? Object.values(modelClass.getRelations())
    : []
  const schema = convert(jsonSchema, context)
  // Validate what the models hold, not what their getters compute: Zod reads
  // every property of the schema, also those of the prototype.
  return z.preprocess(
    value => (isObject(value) ? { ...value } : value),
    addValidateChecks(
      relations.length > 0
        ? schema.and(
            z.strictObject(
              Object.fromEntries(
                relations.map(relation => [
                  relation.name,
                  convertRelation(relation, options).optional()
                ])
              )
            )
          )
        : schema,
      [{ validate }],
      context
    )
  )
}

function createContext(
  schema: AnySchema,
  adapter: ObjectionAdapter,
  { patch = false, async = false, graph = false }: ConvertOptions
): Context {
  return {
    adapter,
    patch,
    patchObject: patch,
    async,
    graph,
    definitions: collectDefinitions(schema),
    schemas: new Map()
  }
}

// Collect the nested definitions of a schema, which `$ref` reaches by name
// from anywhere in it:
export function collectDefinitions(
  schema: AnySchema,
  definitions: SchemaObject = {},
  visited = new Set<unknown>()
) {
  if ((isObject(schema) || isArray(schema)) && !visited.has(schema)) {
    visited.add(schema)
    const entries: [string, unknown][] = Object.entries(
      (isObject(schema) && schema.definitions) || {}
    )
    for (const [name, definition] of entries) {
      if (!name.startsWith('#')) {
        throw new Error(
          `Invalid definition '${
            name
          }', the name of nested Dito.js definitions must start with '#'.`
        )
      }
      if (name in definitions && !equals(definitions[name], definition)) {
        throw new Error(
          `Invalid definition '${name}', declared twice with different schemas.`
        )
      }
      definitions[name] ??= definition
    }
    for (const value of Object.values(schema)) {
      collectDefinitions(value, definitions, visited)
    }
  }
  return definitions
}

function convert(schema: AnySchema, context: Context): z.ZodType {
  const { schemas } = context
  if (!schemas.has(schema)) {
    // Recursive schemas reach themselves through `z.lazy()` while converting:
    schemas.set(
      schema,
      z.lazy(() => schemas.get(schema)!)
    )
    schemas.set(schema, convertSources(getSources(schema, context), context))
  }
  return schemas.get(schema)!
}

// Flatten a schema with the definitions that it references and the parts of
// its `allOf` into a list of sources, which validate as one schema. This way,
// objects are closed at the outer level and see the properties of all parts.
// The schema comes after its reference, so its own `type`, `nullable` and
// `default` win:
function getSources(schema: AnySchema, context: Context): SchemaObject[] {
  if (isObject(schema)) {
    for (const key in schema) {
      if (!knownKeywords.has(key)) {
        throw new Error(`Unknown keyword '${key}' in schema.`)
      }
    }
    const { $ref, type, allOf }: SchemaObject = schema
    const reference =
      typeof $ref === 'string'
        ? getDefinition($ref, context)
        : typeof type === 'string'
          ? (builtInTypes[type] ?? null)
          : null
    const sources = reference ? getSources(reference, context) : []
    // Object definitions without properties or alternatives stay open
    // wherever they're used:
    if (
      typeof $ref === 'string' &&
      reference.type === 'object' &&
      !sources.some(
        source => hasObjectKeywords(source) || source.oneOf || source.anyOf
      )
    ) {
      sources.push({ unevaluatedProperties: true })
    }
    return [
      ...sources,
      schema,
      ...(allOf?.flatMap((part: AnySchema) => getSources(part, context)) ?? [])
    ]
  } else if (schema === false) {
    throw new Error('Unsupported schema: false')
  } else {
    return []
  }
}

function getDefinition($ref: string, context: Context) {
  if ($ref.startsWith('#')) {
    const definition = context.definitions[$ref]
    if (!definition) {
      throw new Error(`Unknown definition '${$ref}'.`)
    }
    return definition
  } else {
    throw new Error(`Unsupported reference '${$ref}'.`)
  }
}

function convertSources(
  sources: SchemaObject[],
  context: Context
): z.ZodType {
  const index = sources.findIndex(({ oneOf, anyOf }) => oneOf || anyOf)
  let schema =
    index >= 0
      ? convertAlternatives(sources, index, context)
      : convertValue(sources, context)
  if (sources.findLast(({ nullable }) => nullable !== undefined)?.nullable) {
    schema = schema.nullable()
  }
  if (sources.some(({ required }) => required === true)) {
    // Dito.js' `required` means neither nullish nor an empty string:
    schema = z
      .unknown()
      .refine(value => value != null && value !== '', 'is required')
      .pipe(schema)
  }
  return schema
}

function convertAlternatives(
  sources: SchemaObject[],
  index: number,
  context: Context
): z.ZodType {
  const { oneOf, anyOf, discriminator, ...source } = sources[index]
  // Validate each alternative together with all other sources, which only the
  // whole schema makes nullable, required and checks with `validate()`:
  const others = sources.map((other, i) => ({
    ...(i === index ? source : other),
    nullable: false,
    required: isArray(other.required) ? other.required : false,
    validate: undefined
  }))
  const alternatives: AnySchema[] = oneOf ?? anyOf
  const variantsSources = alternatives.map(alternative => [
    ...others,
    ...getSources(alternative, context)
  ])
  const variants: z.ZodType<unknown, any>[] = variantsSources.map(sources =>
    convertSources(sources, context)
  )
  if (discriminator) {
    const { propertyName } = discriminator
    // Zod picks the variant by the values of its tag, which it can only read
    // from plain objects:
    const [first, ...rest] = variants.map((variant, i) =>
      z
        .looseObject({
          [propertyName]: z.literal(
            getTagValues(variantsSources[i], propertyName)
          )
        })
        .pipe(variant)
    )
    return addValidateChecks(
      z.discriminatedUnion(propertyName, [first, ...rest], {
        // Only the tag's own issue, the other ones get the messages of
        // `getIssueMessage()`:
        error: issue =>
          issue.code !== 'invalid_union'
            ? undefined
            : isObject(issue.input) && issue.input[propertyName] != null
              ? 'must be one of the allowed values'
              : 'is required'
      }),
      sources,
      context
    )
  } else {
    return addValidateChecks(
      oneOf
        ? z.xor(variants, 'must match exactly one schema in oneOf')
        : z.union(variants, 'must match a schema in anyOf'),
      sources,
      context
    )
  }
}

function getTagValues(sources: SchemaObject[], name: string) {
  for (const { properties } of sources) {
    const { const: value, enum: values } = properties?.[name] ?? {}
    if (value !== undefined || values) {
      return value !== undefined ? [value] : values
    }
  }
  throw new Error(`Invalid discriminator '${name}' without values.`)
}

function convertValue(sources: SchemaObject[], context: Context) {
  // All sources apply their checks, as in JSON Schema:
  const hasKeyword = (...keys: string[]) =>
    sources.some(source => keys.some(key => source[key] != null))
  const getValues = (key: string) =>
    sources.map(source => source[key]).filter(value => value != null)
  const type: OrArrayOf<string> | undefined = sources
    .map(({ type }) => type)
    .findLast(
      type => (
        type !== undefined &&
        !(typeof type === 'string' && type in builtInTypes)
      )
    )
  const impliedType = sources.some(hasObjectKeywords)
    ? 'object'
    : hasKeyword('items', 'prefixItems', 'minItems', 'maxItems')
      ? 'array'
      : hasKeyword('minLength', 'maxLength', 'pattern', 'format')
        ? 'string'
        : hasKeyword('minimum', 'maximum', 'multipleOf', 'range', 'decimals')
          ? 'number'
          : null

  const convertType = (type: string): z.ZodType => {
    switch (type) {
      case 'string':
      case 'text': {
        let schema = z.string()
        for (const { minLength, maxLength, pattern } of sources) {
          if (minLength != null) schema = schema.min(minLength)
          if (maxLength != null) schema = schema.max(maxLength)
          if (pattern) {
            schema = schema.regex(
              new RegExp(pattern, 'u'),
              `must match pattern "${pattern}"`
            )
          }
        }
        return getValues('format').reduce<z.ZodType>(
          (schema, format) => schema.and(getFormat(format, context)),
          schema
        )
      }
      case 'number':
      case 'integer': {
        let schema =
          type === 'integer'
            ? // Zod reports values that aren't numbers as expected numbers:
              z.int({
                error: issue =>
                  issue.code === 'invalid_type'
                    ? getTypeMessage(['integer'])
                    : undefined
              })
            : z.number()
        for (const source of sources) {
          const { minimum, maximum, multipleOf, range, decimals } = source
          if (range && !(isArray(range) && range.length === 2)) {
            throw new Error(`Invalid range: ${JSON.stringify(range)}.`)
          }
          for (const min of [minimum, range?.[0]]) {
            if (min != null) schema = schema.min(min)
          }
          for (const max of [maximum, range?.[1]]) {
            if (max != null) schema = schema.max(max)
          }
          if (multipleOf != null) schema = schema.multipleOf(multipleOf)
          if (decimals != null && decimals !== '*') {
            schema = schema.refine(...getDecimalsCheck(decimals))
          }
        }
        return schema
      }
      case 'boolean':
        return z.boolean()
      case 'null':
        return z.null()
      case 'array': {
        const minItems = Math.max(0, ...getValues('minItems'))
        const maxItems = Math.min(...getValues('maxItems'))
        const items = getValues('items')
        const rest = items.includes(false)
          ? null
          : convertAll(items.length > 0 ? items : [true], context)
        const prefixItems = getValues('prefixItems')
        if (prefixItems.length > 0) {
          // As in JSON Schema, only `minItems` requires the items of tuples,
          // which check their own length within `prefixItems`:
          const longest = prefixItems.reduce((longest, items) =>
            items.length > longest.length ? items : longest
          )
          const { length } = longest
          const tuple = z.tuple(
            longest.map((_: AnySchema, index: number) => {
              const schema = convertAll(
                prefixItems.map(items => items[index] ?? true),
                context
              )
              return index < minItems ? schema : schema.optional()
            })
          )
          return (rest ? tuple.rest(rest) : tuple).check(
            ...(minItems > length ? [z.minLength(minItems)] : []),
            ...(
              maxItems < Infinity && (rest || maxItems < length)
                ? [z.maxLength(maxItems)]
                : []
            )
          )
        } else {
          // `items: false` allows no items:
          let schema = rest
            ? z.array(rest)
            : z.array(z.unknown()).max(0, 'must be empty')
          if (minItems > 0) schema = schema.min(minItems)
          if (maxItems < Infinity) schema = schema.max(maxItems)
          return schema
        }
      }
      case 'object':
        return convertObject(sources, context)
      case 'date':
      case 'datetime':
      case 'timestamp':
        return dateSchema
      default: {
        const modelClass = context.adapter.models[type]
        if (!modelClass) {
          throw new Error(`Unknown type '${type}'.`)
        }
        // Data of models in properties holds its relations, as in graphs:
        const { patchObject, async } = context
        return z.lazy(() =>
          modelClass._getValidationSchema({
            patch: patchObject,
            async,
            graph: true
          })
        )
      }
    }
  }

  const typeNames = asArray(type ?? impliedType ?? [])
  const parts: z.ZodType[] =
    typeNames.length > 1
      ? [z.union(typeNames.map(convertType), getTypeMessage(typeNames))]
      : typeNames.length > 0
        ? [convertType(typeNames[0])]
        : []
  for (const source of sources) {
    if (source.enum || source.const !== undefined) {
      parts.push(convertValues(source.enum ?? [source.const]))
    }
  }
  let schema: z.ZodType =
    parts.length > 0
      ? parts.reduce((schema, other) => schema.and(other))
      : z.unknown()
  for (const instanceOf of getValues('instanceof')) {
    schema = schema.refine(...getInstanceOfCheck(instanceOf, context))
  }
  return addValidateChecks(schema, sources, context)
}

function addValidateChecks(
  schema: z.ZodType,
  sources: SchemaObject[],
  context: Context
) {
  for (const { validate } of sources) {
    if (validate && (context.async || !isAsync(validate))) {
      schema = schema.superRefine(getValidateCheck(validate, context))
    }
  }
  return schema
}

function convertValues(values: unknown[]) {
  return values.every(value => !isObject(value) && !isArray(value))
    ? z.literal(values as z.core.util.Literal[])
    : z.unknown().refine(
        value => values.some(entry => equals(entry, value)),
        'must be one of the allowed values'
      )
}

function convertObject(sources: SchemaObject[], context: Context) {
  const propertiesByKey: Record<string, AnySchema[]> = {}
  const patternProperties: Record<string, AnySchema[]> = {}
  const requiredKeys = new Set<string>()
  let additionalProperties: AnySchema = null
  let isOpen = false
  let isClosed = false
  for (const source of sources) {
    for (const [key, property] of Object.entries<AnySchema>(
      source.properties ?? {}
    )) {
      ;(propertiesByKey[key] ??= []).push(property)
      if (property?.required === true) {
        requiredKeys.add(key)
      }
    }
    for (const key of Array.isArray(source.required) ? source.required : []) {
      requiredKeys.add(key)
    }
    for (const [pattern, property] of Object.entries<AnySchema>(
      source.patternProperties ?? {}
    )) {
      ;(patternProperties[pattern] ??= []).push(property)
    }
    if (isObject(source.additionalProperties)) {
      additionalProperties = source.additionalProperties
    }
    isOpen ||= (
      source.additionalProperties === true ||
      source.unevaluatedProperties === true
    )
    isClosed ||= (
      source.additionalProperties === false ||
      source.unevaluatedProperties === false
    )
  }

  const { patchObject } = context
  // Patches only make the top-level object's properties optional; nested JSON
  // objects are replaced as whole values and must satisfy their own schema:
  const childContext = patchObject
    ? { ...context, patchObject: false, schemas: new Map() }
    : context
  const shape: Record<string, z.ZodType> = {}
  for (const key of requiredKeys) {
    propertiesByKey[key] ??= [true]
  }
  for (const [key, properties] of Object.entries(propertiesByKey)) {
    const schema = convertAll(properties, childContext)
    const value = properties.findLast(
      property => (
        property?.default !== undefined && property.default !== 'now()'
      )
    )?.default
    shape[key] = patchObject
      ? schema.optional()
      : value !== undefined
        ? schema.prefault(() => clone(value))
        : requiredKeys.has(key)
          ? schema
          : schema.optional()
  }
  const patterns = Object.entries(patternProperties).map(
    ([pattern, properties]) => ({
      regex: new RegExp(pattern, 'u'),
      schema: convertAll(properties, childContext)
    })
  )
  const hasPatterns = patterns.length > 0
  const object: z.ZodType = additionalProperties
    ? hasPatterns
      ? z.looseObject(shape)
      : z.object(shape).catchall(convert(additionalProperties, childContext))
    : !isClosed && (isOpen || !sources.some(hasObjectKeywords))
      ? z.looseObject(shape)
      : z.strictObject(shape)
  // Zod's intersections only reject the keys that both sides reject, so the
  // properties and the patterns see each other's keys:
  const schema = patterns.reduce<z.ZodType>(
    (schema, { regex, schema: value }) =>
      schema.and(z.record(z.string().regex(regex), value)),
    object
  )
  // When both `patternProperties` and `additionalProperties` are set, the
  // latter only applies to keys matching neither `properties` nor any pattern:
  return additionalProperties && hasPatterns
    ? schema.and(
        z.record(
          z
            .string()
            .refine(
              key => (
                !Object.hasOwn(shape, key) &&
                !patterns.some(({ regex }) => regex.test(key))
              )
            ),
          convert(additionalProperties, childContext)
        )
      )
    : schema
}

function convertAll(schemas: AnySchema[], context: Context) {
  return schemas
    .map(schema => convert(schema, context))
    .reduce((schema, other) => schema.and(other))
}

function convertRelation(relation: Relation, options: ConvertOptions) {
  const { name, ownerModelClass, relatedModelClass } = relation
  const { owner } = ownerModelClass.definition.relations[name]
  const isOneToOne = relation.isOneToOne()
  // Accept null in one-to-one relations and references in relations that don't
  // own their data, and validate everything else as the related model. Zod
  // has no conditional schemas, so we parse the model's schema ourselves:
  const item = z.any().transform((value, payload) => {
    if (
      value === null && isOneToOne ||
      !owner && relatedModelClass.isReference(value)
    ) {
      return value
    } else {
      const schema = relatedModelClass._getValidationSchema(options)
      const handleResult = (result: z.ZodSafeParseResult<unknown>) => {
        if (result.success) {
          return result.data
        } else {
          // `addIssue()` takes the issues as plain objects:
          for (const issue of result.error.issues) {
            payload.addIssue({ ...issue })
          }
          return z.NEVER
        }
      }
      const params = { error: getIssueMessage }
      return options.async
        ? schema.safeParseAsync(value, params).then(handleResult)
        : handleResult(schema.safeParse(value, params))
    }
  })
  return isOneToOne ? item : z.array(item)
}

function getFormat(name: string, context: Context) {
  const format = context.adapter.config.formats[name] ?? formats[name]
  if (!format) {
    throw new Error(`Unknown format '${name}'.`)
  }
  return format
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

function getInstanceOfCheck(
  instanceOf: OrArrayOf<string | Function>,
  context: Context
) {
  const ctors = asArray(instanceOf).map(type =>
    typeof type === 'string'
      ? constructors[type] ?? context.adapter.models[type] ?? null
      : isFunction(type)
        ? type
        : null
  )
  if (ctors.includes(null)) {
    throw new Error(`Invalid instanceof: ${String(instanceOf)}.`)
  }
  return [
    (value: unknown) => ctors.some(ctor => ctor && value instanceof ctor),
    `must be an instance of ${
      asArray(instanceOf)
        .map(type => (typeof type === 'string' ? type : type.name))
        .join(', ')
    }`
  ] as const
}

function getValidateCheck(
  validate: Function,
  { adapter, patch, async, graph }: Context
) {
  const options = { patch, async, graph }
  return (data: unknown, payload: z.RefinementCtx) => {
    const { app } = adapter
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
      const result = validate({ data, app, adapter, options })
      return isPromise(result)
        ? result.then(handleResult, handleError)
        : handleResult(result)
    } catch (error) {
      handleError(error)
    }
  }
}

function hasObjectKeywords({
  properties,
  patternProperties,
  additionalProperties
}: SchemaObject) {
  return !!(
    properties ||
    patternProperties ||
    additionalProperties === false ||
    isObject(additionalProperties)
  )
}

// The types that Dito.js defines through schemas:
const builtInTypes: Record<string, SchemaObject> = { asset, color }

const knownKeywords = new Set([
  // The structure of values:
  'type',
  '$ref',
  '$id',
  'definitions',
  'properties',
  'patternProperties',
  'additionalProperties',
  'unevaluatedProperties',
  'required',
  'items',
  'prefixItems',
  'allOf',
  'anyOf',
  'oneOf',
  'discriminator',
  'nullable',
  'default',
  // Checks of values:
  'const',
  'enum',
  'format',
  'minimum',
  'maximum',
  'multipleOf',
  'range',
  'decimals',
  'minLength',
  'maxLength',
  'pattern',
  'minItems',
  'maxItems',
  'instanceof',
  'validate',
  // Annotations, and the facts that models and migrations read:
  'title',
  'description',
  '$comment',
  'examples',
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

// Dates are validated as `Date` objects, or as strings that `$parseJson()`
// didn't convert:
const dateSchema = z.union(
  [z.date(), z.iso.date(), z.iso.datetime({ offset: true })],
  'must be a date'
)

// The messages of model validation complete the sentences of the admin,
// `The ${label} field ${message}.`, so we give Zod's issues our own, as the
// validators of the admin word them. Messages that schemas set themselves win:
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
        ? 'must be equal to constant'
        : 'must be one of the allowed values'
    case 'not_multiple_of':
      return `must be a multiple of ${issue.divisor}`
    case 'unrecognized_keys':
      return 'must NOT have unevaluated properties'
    case 'invalid_union':
      return 'must match a schema in anyOf'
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

// The formats of JSON Schema, and Dito.js' own:
const formats: Record<string, z.ZodType> = {
  'date': z.iso.date(),
  'time': z.iso.time(),
  // Times with an optional zone, as ajv-formats checks them:
  'iso-time': z
    .string()
    .regex(
      /^([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?(z|[+-]([01]\d|2[0-3])(:?[0-5]\d)?)?$/i,
      'must be a valid time'
    ),
  'date-time': z.iso.datetime({ offset: true }),
  // The pattern of ajv-formats, as 7.x checked emails, instead of the stricter
  // one of Zod:
  'email': z.email({
    pattern:
      /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i
  }),
  'uri': z.url(),
  'url': z.url(),
  'uuid': z.uuid(),
  'hostname': z.hostname(),
  'ipv4': z.ipv4(),
  'ipv6': z.ipv6(),
  // The hex colors that the admin's color type stores: `#rgb`, `#rgba`,
  // `#rrggbb` or `#rrggbbaa`:
  'color': z
    .string()
    .regex(
      /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i,
      'must be a hex color'
    ),
  'empty': z.string().max(0, 'must be empty'),
  // Only a hint for the admin's inputs:
  'password': z.string()
}

const constructors: Record<string, Function> = {
  Object,
  Array,
  Function,
  String,
  Number,
  Boolean,
  Date,
  RegExp,
  Buffer
}

// Format numbers with all their decimals and without exponent, as
// `String(1e-7)` is `'1e-7'`:
const numberFormat = new Intl.NumberFormat('en', {
  maximumFractionDigits: 100,
  useGrouping: false
})
