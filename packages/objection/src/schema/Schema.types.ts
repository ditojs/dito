import type { Application } from '@ditojs/app'
import type { ObjectionAdapter } from '../ObjectionAdapter.ts'
import type { SchemaType } from './schema.ts'
import type { LiteralUnion, OrArrayOf } from '../types.ts'

/* -------------------- Extended from JSON Schema types -------------------- */

export type ValidateResult =
  | boolean
  | void
  | (string | { message: string; path?: PropertyKey[] })[]

/**
 * Dito.js JSON Schema type, extending the JSON Schema type with Dito.js'
 * keywords (`validate`, `instanceof`). Models validate their data with Zod
 * schemas that Dito.js generates from it.
 *
 * Used throughout the framework for model property definitions.
 *
 * @template $Value - The TypeScript type that this schema validates against.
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
export type Schema<$Value = any> = JSONSchemaType<$Value> & {
  /**
   * Checks the value: returning `false` or throwing fails, with the message
   * of the thrown error. A returned list holds the errors, as messages or
   * with the `path` within the value that they are about. Async functions
   * only run in async validation.
   */
  validate?: (params: {
    data: $Value
    app: Application
    adapter: ObjectionAdapter
    options: { patch: boolean; async: boolean; graph: boolean }
  }) => ValidateResult | Promise<ValidateResult>

  /**
   * Validates whether the value is an instance of at least one of the passed
   * types.
   */
  instanceof?: OrArrayOf<
    | LiteralUnion<
        | 'Object'
        | 'Array'
        | 'Function'
        | 'String'
        | 'Number'
        | 'Boolean'
        | 'Date'
        | 'RegExp'
        | 'Buffer'
      >
    | Function
    | typeof Object
    | typeof Array
    | typeof Function
    | typeof String
    | typeof Number
    | typeof Boolean
    | typeof Date
    | typeof RegExp
    | typeof Buffer
  >
}

type StrictNullChecksWrapper<
  Name extends string,
  Type
> = undefined extends null
  ? `strictNullChecks must be true in tsconfig to use ${Name}`
  : Type
export type UnionToIntersection<U> = (
  U extends any ? (_: U) => void : never
) extends (_: infer I) => void
  ? I
  : never
type SomeJSONSchema = UncheckedJSONSchemaType<Known, true>
type UncheckedPartialSchema<T> = Partial<
  UncheckedJSONSchemaType<T, true>
>
type PartialSchema<T> = StrictNullChecksWrapper<
  'PartialSchema',
  UncheckedPartialSchema<T>
>
type JSONType<
  T extends string,
  IsPartial extends boolean
> = IsPartial extends true ? T | undefined : T
interface NumberKeywords {
  minimum?: number
  maximum?: number
  multipleOf?: number
  range?: [number, number]
  decimals?: number | '*'
}
interface StringKeywords {
  minLength?: number
  maxLength?: number
  pattern?: string
  format?: LiteralUnion<
    | 'date'
    | 'time'
    | 'date-time'
    | 'email'
    | 'uri'
    | 'url'
    | 'uuid'
    | 'hostname'
    | 'ipv4'
    | 'ipv6'
    | 'color'
    | 'empty'
  >
}

// The first two unions allow arbitrary unions of types
type UncheckedJSONSchemaType<T, IsPartial extends boolean> = (
  | {
      $ref: string
    }
  // Untyped values also take the types that Dito.js adds, e.g. `'asset'` and
  // model names:
  | (0 extends 1 & T ? { type: SchemaType } : never)
  | {
      anyOf: readonly UncheckedJSONSchemaType<T, IsPartial>[]
    }
  | {
      oneOf: readonly UncheckedJSONSchemaType<T, IsPartial>[]
    }
  | ({
      type: readonly (T extends number
        ? JSONType<'number' | 'integer', IsPartial>
        : T extends string
          ? JSONType<'string', IsPartial>
          : T extends boolean
            ? JSONType<'boolean', IsPartial>
            : never)[]
    } & UnionToIntersection<
      T extends number
        ? NumberKeywords
        : T extends string
          ? StringKeywords
          : T extends boolean
            ? {}
            : never
    >)
  | ((T extends number
      ? {
          type: JSONType<'number' | 'integer', IsPartial>
        } & NumberKeywords
      : T extends string
        ? {
            type: JSONType<
              'string' | 'text' | 'date' | 'datetime' | 'timestamp' | 'color',
              IsPartial
            >
          } & StringKeywords
        : T extends Date
          ? {
              type: JSONType<'date' | 'datetime' | 'timestamp', IsPartial>
            }
          : T extends boolean
            ? {
                type: JSONType<'boolean', IsPartial>
              }
            : T extends readonly [any, ...any[]]
              ? {
                  type: JSONType<'array', IsPartial>
                  prefixItems: {
                    readonly [K in keyof T]-?: UncheckedJSONSchemaType<
                      T[K],
                      false
                    > &
                      Nullable<T[K]>
                  } & {
                    length: T['length']
                  }
                  minItems: T['length']
                } & (
                  | {
                      maxItems: T['length']
                    }
                  | {
                      items: false
                    }
                )
              : T extends readonly any[]
                ? {
                    type: JSONType<'array', IsPartial>
                    prefixItems?: readonly UncheckedJSONSchemaType<
                      T[0],
                      false
                    >[]
                    items?: UncheckedJSONSchemaType<T[0], false> | false
                    minItems?: number
                    maxItems?: number
                  }
                : T extends Record<string, any>
                  ? {
                      type: JSONType<'object', IsPartial>
                      additionalProperties?:
                        | boolean
                        | UncheckedJSONSchemaType<T[string], false>
                      unevaluatedProperties?: boolean
                      properties?: IsPartial extends true
                        ? Partial<UncheckedPropertiesSchema<T>>
                        : UncheckedPropertiesSchema<T>
                      patternProperties?: Record<
                        string,
                        UncheckedJSONSchemaType<T[string], false>
                      >
                    } & (IsPartial extends true
                      ? {
                          required: Readonly<(keyof T)[] | boolean>
                        }
                      : [UncheckedRequiredMembers<T>] extends [never]
                        ? {
                            required?:
                              | Readonly<UncheckedRequiredMembers<T>[]>
                              | boolean
                          }
                        : {
                            required:
                              | Readonly<UncheckedRequiredMembers<T>[]>
                              | boolean
                          })
                  : T extends null
                    ? {
                        type: JSONType<'null', IsPartial>
                        nullable: true
                      }
                    : never) & {
      allOf?: Readonly<UncheckedPartialSchema<T>[]>
      anyOf?: Readonly<UncheckedPartialSchema<T>[]>
      oneOf?: Readonly<UncheckedPartialSchema<T>[]>
    })
) & {
  [keyword: string]: any
  $id?: string
  $ref?: string
  definitions?: Record<string, UncheckedJSONSchemaType<any, false>>
}

type JSONSchemaType<T> = StrictNullChecksWrapper<
  'JSONSchemaType',
  UncheckedJSONSchemaType<T, false>
>
type Known =
  | {
      [key: string]: Known
    }
  | [Known, ...Known[]]
  | Known[]
  | number
  | string
  | boolean
  | null
type UncheckedPropertiesSchema<T> = {
  [K in keyof T]-?:
    | (UncheckedJSONSchemaType<T[K], false> & Nullable<T[K]>)
    | {
        $ref: string
      }
}
type PropertiesSchema<T> = StrictNullChecksWrapper<
  'PropertiesSchema',
  UncheckedPropertiesSchema<T>
>
type UncheckedRequiredMembers<T> = {
  [K in keyof T]-?: undefined extends T[K] ? never : K
}[keyof T]
type RequiredMembers<T> = StrictNullChecksWrapper<
  'RequiredMembers',
  UncheckedRequiredMembers<T>
>
// Untyped values (`any`) can be nullable, but don't have to be:
type Nullable<T> = 0 extends 1 & T
  ? { nullable?: boolean }
  : undefined extends T
    ? {
        nullable: true
        const?: null
        enum?: Readonly<(T | null)[]>
        default?: T | null
      }
    : {
        const?: T
        enum?: Readonly<T[]>
        default?: T
      }
