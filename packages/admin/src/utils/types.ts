import type { ApiConfig, ApiResource } from '../schema/index.ts'

// The schemas, data and resources that the admin's modules handle, which they
// don't type further:
export type Schema = Record<string, any>
export type Data = Record<string, any>
export type Resource = Record<string, any>

// The API configuration with the `url` that `AdminController` passes, the
// defaults that `DitoAdmin` sets up, and the resources of `users` that it
// derives:
export type Api = Omit<ApiConfig, 'users'> &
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
      | 'defaults'
    >
  > & {
    // `getResource()` gives the resources of `users` the paths of their
    // parents at least:
    users: Record<string, ApiResource & { path: string }>
  }

/**
 * Strips properties with `never` values from a type.
 */
export type OmitNever<T> = {
  [K in keyof T as [T[K]] extends [never] ? never : K]: T[K]
} & {}

export type LiteralUnion<T extends U, U = string> =
  T | (U & Record<never, never>)
