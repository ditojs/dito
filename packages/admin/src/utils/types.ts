import type {
  ApiConfig,
  OrFunctionReturning,
  OrPromiseOf
} from '../schema/index.ts'

// The schemas, data and resources that the admin's modules handle, which they
// don't type further:
export type Schema = Record<string, any>
export type Data = Record<string, any>
export type Resource = Record<string, any>

// Schemas can also be loaded, by a promise or a function that returns one, e.g.
// `() => import('./form.js')`, of modules that export one schema:
export type LoadableSchema<$Schema> =
  | $Schema
  | OrFunctionReturning<OrPromiseOf<$Schema> | Promise<Record<string, $Schema>>>

// Several schemas can be loaded at once, also as the default export of modules:
export type Loadable<$Schemas> = OrFunctionReturning<
  OrPromiseOf<$Schemas> | Promise<{ default: $Schemas }>
>

export type LoadableSchemas<$Schema> = Loadable<
  Record<string, LoadableSchema<$Schema>>
>

// Requests leave out parameters that are `null` or `undefined`:
type QueryValue = string | number | boolean | null | undefined
export type QueryRecord = Record<string, QueryValue | QueryValue[]>
export type QueryEntries = [string, QueryValue][]

// The API configuration with the `url` that `createAdmin()` passes, and the
// defaults that `DitoAdmin` sets up:
export type Api = ApiConfig &
  Required<
    Pick<
      ApiConfig,
      | 'url'
      | 'locale'
      | 'formats'
      | 'request'
      | 'getApiUrl'
      | 'isApiUrl'
      | 'normalizePath'
      | 'denormalizePath'
      | 'resources'
      | 'headers'
      | 'users'
      | 'defaults'
    >
  >

/**
 * Strips properties with `never` values from a type. `any` stays `any`, which
 * the mapped type alone turns into an object with any keys. A conditional type
 * around both would only relate the contexts of equal items to each other.
 */
export type OmitNever<T> = {
  [K in keyof T as [T[K]] extends [never] ? never : K]: T[K]
} & (0 extends 1 & T ? any : unknown)

export type LiteralUnion<T extends U, U = string> =
  T | (U & Record<never, never>)
