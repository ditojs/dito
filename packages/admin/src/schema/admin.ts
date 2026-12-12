import type { MaybeRefOrGetter } from 'vue'
import type { ApiConfig, GlobalConfig, Resource } from './api.ts'
import type { Fields, OrFunctionReturning, OrPromiseOf } from './field.ts'
import type { FormSchema, ResolvableForm } from './form.ts'
import type { View } from './view.ts'

// The declarations that the sources and `types/index.d.ts` share, which
// `index.ts` doesn't export.

declare global {
  const dito: GlobalConfig
  interface Window {
    dito: GlobalConfig
  }
}

export type DitoAdminOptions<
  $Views extends Record<string, OrPromiseOf<View>> = Record<
    string,
    OrPromiseOf<View>
  >
> = AdminOptions & {
  /**
   * The base, api, settings and authentication passed from
   * `AdminController`.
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
  views?: OrFunctionReturning<
    OrPromiseOf<
      | $Views
      | OrFunctionReturning<OrPromiseOf<View | Record<string, View>>>[]
    >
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
     * `api.users.self` in a view that the account menu opens.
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
  id?: MaybeRefOrGetter<string | number | null>
}
