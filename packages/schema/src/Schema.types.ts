type LiteralUnion<T extends U, U = string> = T | (U & Record<never, never>)

/**
 * The names of `type`: the built-in types, and the names of the `types` that
 * `convertSchema()` receives, e.g. the names of models.
 */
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
  | 'password'
  | 'asset'
  | 'buffer'
>

export type ValidateResult =
  | boolean
  | void
  | (string | { message: string; path?: PropertyKey[] })[]

/**
 * A Dito.js schema, checked against the type of the value that it describes.
 * `convertSchema()` converts it to a Zod schema.
 *
 * @template $Value - The TypeScript type that this schema validates.
 * @template $Context - What `validate()` receives next to `data`, the
 * `context` of `convertSchema()`.
 *
 * @example
 * ```ts
 * const schema: Schema<string> = {
 *   type: 'string',
 *   minLength: 1,
 *   validate: ({ data }) => data.trim() === data
 * }
 * ```
 */
export type Schema<$Value = any, $Context = {}> = unknown extends $Value
  ? AnySchema<$Context>
  : (
      | ValueSchema<NonNullable<$Value>, $Context>
      | { union: readonly SchemaValue<NonNullable<$Value>, $Context>[] }
    ) &
      CommonKeywords<$Value, $Context>

/**
 * A schema, or a function that returns it, for schemas that their own
 * initializers can't reference yet, e.g. recursive ones.
 */
type SchemaValue<$Value, $Context> =
  | Schema<$Value, $Context>
  | (() => Schema<$Value, $Context>)

/**
 * Checks the value: returning `false` or throwing fails, with the message of
 * the thrown error. A returned list holds the errors, as messages or with the
 * `path` within the value that they are about. Async functions only run in
 * async validation.
 */
type Validate<$Value, $Context> = (
  params: { data: $Value } & $Context
) => ValidateResult | Promise<ValidateResult>

type CommonKeywords<$Value, $Context> = {
  /** Rejects `null`, `undefined` and `''`. */
  required?: boolean
  // Missing values are not passed to `validate()`:
  validate?: Validate<NonNullable<$Value>, $Context>
} & (null extends $Value
  ? {
      nullable: true
      enum?: readonly ($Value | null)[]
      default?: DefaultValue<$Value> | null
    }
  : {
      nullable?: boolean
      enum?: readonly $Value[]
      default?: DefaultValue<$Value>
    })

// Databases set dates of `now()` themselves:
type DefaultValue<$Value> = $Value | (Date extends $Value ? 'now()' : never)

interface NumberKeywords {
  minimum?: number
  maximum?: number
  range?: readonly [number, number]
  decimals?: number
}

interface StringKeywords {
  minLength?: number
  maxLength?: number
  pattern?: string | RegExp
  format?: LiteralUnion<
    | 'date'
    | 'time'
    | 'datetime'
    | 'email'
    | 'uri'
    | 'url'
    | 'uuid'
    | 'hostname'
    | 'ipv4'
    | 'ipv6'
    | 'color'
  >
}

interface ArrayKeywords {
  minItems?: number
  maxItems?: number
}

// A `tuple` says how many items there are, unless `items` allows more:
type ListKeywords<$Item> =
  | (ArrayKeywords & { items?: $Item; tuple?: never })
  | {
      items?: $Item
      tuple: readonly $Item[]
      minItems?: never
      maxItems?: never
    }

/**
 * The variants of objects, by the values of their tag `discriminator`, each
 * with its own keywords next to the `properties` and `values` that they share.
 */
interface VariantSchema<$Context> {
  type?: 'object'
  properties?: Record<string, SchemaValue<any, $Context>>
  values?: true | SchemaValue<any, $Context>
  validate?: Validate<any, $Context>
}

interface ObjectKeywords<$Context> {
  /** Validates the keys outside `properties`, `true` allows any value. */
  values?: true | SchemaValue<any, $Context>
  /** The keys of maps, as a pattern or a list. */
  keys?: string | RegExp | readonly string[]
  variants?: Record<
    string,
    VariantSchema<$Context> | (() => VariantSchema<$Context>)
  >
  /** The tag of `variants`, `'type'` by default. */
  discriminator?: string
}

// Without `values`, objects hold no other keys, so `properties` needs them all:
type PropertiesKeywords<$Value, $Context> =
  | { properties?: PropertySchemas<$Value, $Context>; values?: never }
  | {
      properties?: Partial<PropertySchemas<KnownKeys<$Value>, $Context>> &
        PropertySchemas<OtherKeys<$Value>, $Context>
      values: true | SchemaValue<any, $Context>
    }

type PropertySchemas<$Value, $Context> = {
  [K in keyof $Value]-?: SchemaValue<$Value[K], $Context>
}

// The keys that a type names, and those that its index signature allows:
type KnownKeys<$Value> = {
  [K in keyof $Value as string extends K ? never : K]: $Value[K]
}
type OtherKeys<$Value> = {
  [K in keyof $Value as string extends K ? K : never]: $Value[K]
}

// The type names that describe values of the type:
type TypeName<$Value> = $Value extends number
  ? 'number' | 'integer'
  : $Value extends string
    ?
        | 'string'
        | 'text'
        | 'color'
        | 'password'
        | 'date'
        | 'datetime'
        | 'timestamp'
    : $Value extends Date
      ? 'date' | 'datetime' | 'timestamp'
      : $Value extends boolean
        ? 'boolean'
        : $Value extends Uint8Array
          ? 'buffer'
          : $Value extends readonly unknown[]
            ? 'array'
            : 'key' | 'name' extends keyof $Value
              ? 'object' | 'asset'
              : 'object'

// Untyped and unknown values take all keywords, and the types that
// `convertSchema()` receives, e.g. model names:
interface AnySchema<$Context>
  extends NumberKeywords,
    StringKeywords,
    ArrayKeywords,
    ObjectKeywords<$Context> {
  type?: SchemaType | readonly SchemaType[]
  nullable?: boolean
  required?: boolean
  default?: any
  enum?: readonly any[]
  validate?: Validate<any, $Context>
  items?: SchemaValue<any, $Context>
  tuple?: readonly SchemaValue<any, $Context>[]
  properties?: Record<string, SchemaValue<any, $Context>>
  union?: readonly SchemaValue<any, $Context>[]
}

// Each type of the value takes its keywords. `type` lists the types of all of
// them, for values of several types:
type ValueSchema<$Value, $Context> = ($Value extends number
  ? NumberKeywords
  : $Value extends string
    ? StringKeywords
    : $Value extends Date | boolean | Uint8Array
      ? {}
      : $Value extends readonly [unknown, ...unknown[]]
        ? {
            tuple: {
              readonly [K in keyof $Value]: SchemaValue<$Value[K], $Context>
            }
          } & (number extends $Value['length']
            ? { items?: SchemaValue<$Value[number], $Context> }
            : {})
        : $Value extends readonly unknown[]
          ? ListKeywords<SchemaValue<$Value[number], $Context>>
          : ObjectKeywords<$Context> & PropertiesKeywords<$Value, $Context>) & {
  type?: TypeName<$Value> | readonly TypeName<$Value>[]
}
