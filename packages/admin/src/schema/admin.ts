import type { MaybeRefOrGetter } from 'vue'
import type { Loadable, LoadableSchema } from '../utils/types.ts'
import type { ApiConfig, GlobalConfig, Resource } from './api.ts'
import type { Fields } from './field.ts'
import type { FormSchema, ResolvableForm } from './form.ts'
import type { View } from './view.ts'

// The declarations that the public API's signatures use, which `index.ts`
// doesn't export.

declare global {
  // `createAdmin()` always provides `base`, `api` and `settings`:
  const dito: Required<GlobalConfig>
  interface Window {
    dito: Required<GlobalConfig>
  }
}

export type DitoAdminOptions<
  $Views extends Record<string, LoadableSchema<View>> = Record<
    string,
    LoadableSchema<View>
  >
> = AdminOptions & {
  /**
   * The base, api and settings passed from
   * `createAdmin()`.
   *
   * @defaultValue `globalThis.dito`
   */
  dito?: GlobalConfig
  api?: ApiConfig
  /**
   * The views keyed by name, or an array of views with names, e.g. of
   * dynamic imports of modules that export one view by name.
   *
   * @defaultValue `{}`
   */
  views?: Loadable<
    | $Views
    | LoadableSchema<View>[]
  >
}

export interface AdminOptions {
  login?: {
    /**
     * Fields added to the login dialog after `username` and `password`. Their
     * values are sent with the credentials.
     */
    additionalFields?: Fields
    redirectAfterLogin?: string
  }
  /**
   * Controls the loading spinner displayed in the
   * admin header. Set to `null` to disable it.
   */
  spinner?: {
    size?: string
    color?: string
  } | null
  account?: {
    /**
     * The form of the account settings, which edit the logged-in user through
     * `self` of `api.users` in a view that the account menu opens.
     */
    settings?: ResolvableForm
  }
}

export type UseDitoFormOptions<$Item = any> = Omit<
  FormSchema<$Item>,
  'type'
> & {
  /**
   * The resource of the item. Forms without one only validate their data
   * when they're submitted, without a request.
   */
  resource?: Resource
  /**
   * The id of the item to load and save, or `null` to create one.
   *
   * @defaultValue `null`
   */
  id?: MaybeRefOrGetter<string | number | null | undefined>
}
