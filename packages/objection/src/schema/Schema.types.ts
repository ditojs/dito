import type * as objection from 'objection'
import type { Application } from '@ditojs/app'
import type { ObjectionAdapter } from '../ObjectionAdapter.ts'
import type { Validator } from './Validator.ts'
import type { SchemaType } from './schema.ts'
import type { LiteralUnion, OrArrayOf } from '../types.ts'

/* ---------------------- Extended from Ajv JSON Schema --------------------- */

/**
 * Dito.js JSON Schema type, extending the AJV JSON Schema type with
 * Dito.js-specific validation keywords (`validate`, `validateAsync`,
 * `instanceof`).
 *
 * Used throughout the framework for model property definitions, action
 * parameters, and response schemas.
 *
 * @template $Value - The TypeScript type that this schema validates against.
 *
 * @example
 * ```ts
 * const schema: Schema<string> = {
 *   type: 'string',
 *   minLength: 1,
 *   validate: ({ data, app }) => typeof data === 'string'
 * }
 * ```
 */
export type Schema<$Value = any> = JSONSchemaType<$Value> & {
  // keywords/_validate.js
  validate?: (params: {
    data: $Value
    parentData: object | unknown[]
    rootData: object | unknown[]
    instancePath: string
    parentIndex?: number
    parentKey?: string
    ctx: objection.ValidatorContext
    app: Application
    adapter: ObjectionAdapter
    validator: Validator
    options: unknown
  }) => boolean | void

  // keywords/_validate.js
  validateAsync?: (params: {
    data: $Value
    parentData: object | unknown[]
    rootData: object | unknown[]
    instancePath: string
    parentIndex?: number
    parentKey?: string
    ctx: objection.ValidatorContext
    app: Application
    adapter: ObjectionAdapter
    validator: Validator
    options: unknown
  }) => Promise<boolean | void>

  // keywords/_instanceof.js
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

/**
 * The schema of an action parameter, with the source of its value.
 */
export type ParameterSchema<$Value = any> = Schema<$Value> & {
  /**
   * Where the value of the parameter comes from, instead of the parameters
   * of the request:
   * - `'root'`: The whole parameters, e.g. an array in the body.
   * - `'member'`: The member that a member action is called on.
   * - `'path'`, `'query'`, `'body'`: The path parameters, the query or the
   *   body of the request.
   */
  from?: 'root' | 'member' | 'path' | 'query' | 'body'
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
  exclusiveMinimum?: number
  exclusiveMaximum?: number
  multipleOf?: number
  format?: string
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
    | 'uri'
    | 'uri-reference'
    | 'uri-template'
    | 'email'
    | 'hostname'
    | 'ipv4'
    | 'ipv6'
    | 'uuid'
    | 'json-pointer'
    | 'relative-json-pointer'
    | 'datetime'
    | 'timestamp'
    | 'color'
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
                    contains?: UncheckedPartialSchema<T[0]>
                    minItems?: number
                    maxItems?: number
                    minContains?: number
                    maxContains?: number
                    uniqueItems?: true
                    additionalItems?: never
                  }
                : T extends Record<string, any>
                  ? {
                      type: JSONType<'object', IsPartial>
                      additionalProperties?:
                        | boolean
                        | UncheckedJSONSchemaType<T[string], false>
                      unevaluatedProperties?:
                        | boolean
                        | UncheckedJSONSchemaType<T[string], false>
                      properties?: IsPartial extends true
                        ? Partial<UncheckedPropertiesSchema<T>>
                        : UncheckedPropertiesSchema<T>
                      patternProperties?: Record<
                        string,
                        UncheckedJSONSchemaType<T[string], false>
                      >
                      propertyNames?: Omit<
                        UncheckedJSONSchemaType<string, false>,
                        'type'
                      > & {
                        type?: 'string'
                      }
                      dependencies?: {
                        [K in keyof T]?:
                          | Readonly<(keyof T)[]>
                          | UncheckedPartialSchema<T>
                      }
                      dependentRequired?: {
                        [K in keyof T]?: Readonly<(keyof T)[]>
                      }
                      dependentSchemas?: {
                        [K in keyof T]?: UncheckedPartialSchema<T>
                      }
                      minProperties?: number
                      maxProperties?: number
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
      if?: UncheckedPartialSchema<T>
      then?: UncheckedPartialSchema<T>
      else?: UncheckedPartialSchema<T>
      not?: UncheckedPartialSchema<T>
    })
) & {
  [keyword: string]: any
  $id?: string
  $ref?: string
  $defs?: Record<string, UncheckedJSONSchemaType<any, false>>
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
