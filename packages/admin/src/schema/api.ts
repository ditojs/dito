import type { DateFormat, NumberFormat, TimeFormat } from '@ditojs/utils'
import type { RequireAtLeastOne } from 'type-fest'
import type { LiteralUnion } from '../utils/types.ts'
import type { Field } from './field.ts'
import type { FormSchema } from './form.ts'
import type { PageSchema, ViewSchema } from './view.ts'

export interface GlobalConfig {
  /** Global API configuration shared across the admin. */
  api?: ApiConfig
  /** Base URL path for the admin application. */
  base?: string
  /** Arbitrary settings, available as `admin.context.settings`. */
  settings?: {
    /** A class added to the root element of the admin. */
    rootClass?: string
    /**
     * Whether sorting by dragging uses SortableJS' fallback instead of the
     * native drag and drop of the browser.
     *
     * @defaultValue `false`
     */
    forceDragFallback?: boolean
    [key: string]: any
  }
  /**
   * The authentication features that the users controller at `api.users`
   * routes.
   */
  authentication?: {
    /**
     * Set with the passkey actions, through `PasskeyService`. Adds a passkey
     * login to the login dialog, and the user's passkeys to the Security
     * dialog of the account menu.
     */
    hasPasskeys?: boolean
    /**
     * Set with the TOTP actions, through `TotpService`. Adds the setup of
     * two-factor authentication with TOTP to the Security dialog of the
     * account menu.
     */
    hasTotp?: boolean
    /**
     * Set with `'post password'`. Adds the password change to the Security
     * dialog of the account menu.
     */
    hasPasswordChange?: boolean
    /**
     * Set with the password reset actions, through
     * `config.app.authentication.passwordReset`. Adds a "Forgot?"
     * button to the password field of the login dialog, which asks the server
     * to email a link that opens the admin with `#password-reset=` and the
     * token, to set a new password.
     */
    hasPasswordReset?: boolean
  }
}

/**
 * A function that performs an HTTP request and returns the parsed
 * response. Used by the admin to communicate with the Dito.js
 * server API.
 *
 * @template T The expected type of the response data.
 */
export type RequestMethod = <T>(options: {
  /** The URL to send the request to. */
  url: string
  /**
   * The HTTP method to use.
   *
   * @defaultValue `'get'`
   */
  method?: HttpMethod
  /**
   * Request body payload, sent as JSON, or as it is if it's `FormData`.
   */
  data?: unknown
  /** URL query parameters. */
  query?:
    | Record<string, string | number | (string | number)[]>
    | [string, string | number][]
    | null
  /** Additional HTTP headers to include. */
  headers?: Record<string, string> | null
  /** Abort signal to cancel the request. */
  signal?: AbortSignal | null
  /**
   * Milliseconds after which the request is aborted.
   *
   * @defaultValue {@link ApiConfig.timeout}
   */
  timeout?: number | null
}) => Promise<RequestMethodResponse<T>>

/**
 * The response returned by {@link RequestMethod}, extending the
 * standard `Response` with a parsed `data` property.
 *
 * @template T The type of the parsed response data.
 */
export type RequestMethodResponse<T> = Response & { data: T }

/**
 * Describes a resource in the Dito.js server API. Resources can be
 * nested via {@link ApiResource.parent} to build hierarchical API
 * paths. The {@link ApiResource.type} determines how the path is
 * constructed:
 *
 * - `'collection'` — uses `path` directly (e.g. `users`)
 * - `'member'` — appends `id` to the path (e.g. `users/5`)
 * - `'upload'` — builds an upload path under the parent collection
 *   (e.g. `users/upload/avatar`)
 *
 * Paths are built recursively through the `parent` chain, so a
 * member nested under a collection produces paths like
 * `users/1/comments/3`.
 */
export interface ApiResource {
  /**
   * Determines how the resource path is constructed. Without it, the path is
   * built as for `'collection'`.
   *
   * @see {@link ApiResource} for the path-building rules per type.
   */
  type?: LiteralUnion<'collection' | 'member' | 'upload'>
  /**
   * URL path segment for this resource. If it starts with `/`, it is
   * treated as absolute and parent nesting is skipped. Otherwise it
   * is appended to the parent's resolved path.
   */
  path?: string
  /** HTTP method for the resource request. */
  method?: HttpMethod
  /**
   * Identifier of a specific resource item, used when
   * {@link ApiResource.type} is `'member'` to append the id to the
   * resolved path.
   */
  id?: string | number
  /**
   * Parent resource for nested API paths. The parent's path is
   * resolved first and this resource's path is appended to it,
   * enabling hierarchical URLs.
   */
  parent?: ApiResource
  /** Query parameters appended to the request URL. */
  query?: Record<string, string | number | (string | number)[]>
}

/**
 * Configuration for the admin's API layer. Merged from three
 * sources in order of priority: the constructor `api` parameter,
 * `dito.api` (passed from `AdminController` on the server), and
 * built-in defaults.
 */
export interface ApiConfig {
  /**
   * The base URL prepended to all API requests. Relative request
   * URLs are combined with this value.
   */
  url?: string
  /**
   * Locale used for date, time, and number formatting throughout
   * the admin.
   *
   * @defaultValue `'en-US'`
   */
  locale?: string
  /**
   * Default format options for numbers, dates, and times. Merged
   * with the built-in `defaultFormats` from `@ditojs/utils`.
   * Individual schemas can override these on a per-field basis.
   */
  formats?: {
    number?: NumberFormat
    date?: DateFormat
    time?: TimeFormat
  }
  /**
   * The function used to perform HTTP requests. Defaults to a
   * built-in `fetch` wrapper that applies {@link ApiConfig.headers},
   * {@link ApiConfig.cors}, and {@link ApiConfig.getApiUrl}
   * automatically for API URLs.
   */
  request?: RequestMethod
  /**
   * Controls admin notification toasts. Set to `false` to disable
   * all notifications, or provide an object to customize display
   * duration.
   *
   * @defaultValue `true`
   */
  notifications?:
    | boolean
    | {
        /**
         * Milliseconds per character used to calculate notification
         * display duration. The formula is:
         * `(40 + text.length + title.length) * durationFactor`.
         *
         * @defaultValue `20`
         */
        durationFactor: number
      }
  /**
   * Milliseconds after which requests are aborted, so that
   * nothing waits for them forever, e.g. submitting forms for
   * pending loads of options. Requests can set their own.
   *
   * @defaultValue `null`, no timeout
   */
  timeout?: number | null
  /**
   * CORS settings applied to API requests (where
   * {@link ApiConfig.isApiUrl} returns `true`).
   */
  cors?: {
    /**
     * Enables cross-site requests with credentials
     * (`credentials: 'include'`).
     */
    credentials: boolean
  }
  /**
   * When `true`, sets {@link ApiConfig.normalizePath} to
   * `hyphenate` (camelCase to kebab-case) and
   * {@link ApiConfig.denormalizePath} to `camelize` (kebab-case to
   * camelCase). Used for automatic path conversion between JS
   * naming conventions and URL paths.
   *
   * @defaultValue Inherits from
   * `Application.config.app.normalizePaths`, falling back
   * to `false`.
   */
  normalizePaths?: boolean
  /**
   * Converts a camelCase path segment to its URL form. Applied
   * when building schema routes and upload paths.
   *
   * @defaultValue `hyphenate` when {@link ApiConfig.normalizePaths}
   * is `true`, otherwise an identity function.
   */
  normalizePath?: (path: string) => string
  /**
   * Converts a URL path segment back to its camelCase form.
   *
   * @defaultValue `camelize` when {@link ApiConfig.normalizePaths}
   * is `true`, otherwise an identity function.
   */
  denormalizePath?: (path: string) => string
  /**
   * Authentication resource configuration. The `path` defines the
   * user collection endpoint, and `login`, `logout`, and `session`
   * are nested as child resources under it (e.g. `users/login`). The
   * password changes, password resets, passkeys and TOTP use the action
   * names of `UsersController` under it (e.g. `users/passkey-login`). A
   * string is short for `{ path }`.
   */
  users?:
    | string
    | {
        /**
         * The collection path for the user model.
         *
         * @defaultValue None: the endpoints are at the root of the API.
         */
        path?: string
        /** Login endpoint. */
        login?: {
          /**
           * @defaultValue `'login'`
           */
          path?: string
          /**
           * @defaultValue `'post'`
           */
          method?: HttpMethod
        }
        /** Logout endpoint. */
        logout?: {
          /**
           * @defaultValue `'logout'`
           */
          path?: string
          /**
           * @defaultValue `'post'`
           */
          method?: HttpMethod
        }
        /**
         * Session endpoint for checking an existing authenticated
         * session on page load.
         */
        session?: {
          /**
           * @defaultValue `'session'`
           */
          path?: string
          /**
           * @defaultValue `'get'`
           */
          method?: HttpMethod
        }
        /**
         * The endpoint of the logged-in user, which the account settings load
         * and patch.
         */
        self?: {
          /**
           * @defaultValue `'self'`
           */
          path?: string
        }
      }
  /**
   * Custom resource path handlers, keyed by resource type. Merged
   * with the built-in handlers (`any`, `default`, `collection`,
   * `member`, `upload`). Each handler receives an
   * {@link ApiResource} and returns the resolved path string.
   */
  resources?: Record<string, (resource: ApiResource) => string>

  /**
   * HTTP headers included in all API requests (where
   * {@link ApiConfig.isApiUrl} returns `true`). Merged with the
   * default `Content-Type: application/json` header, and can be
   * further overridden per-request.
   *
   * @defaultValue `{ 'Content-Type': 'application/json' }`
   */
  headers?: Record<string, string>

  /**
   * Returns the full API URL for a given request configuration.
   * Prepends {@link ApiConfig.url} to relative URLs and appends
   * formatted query parameters.
   */
  getApiUrl?: (options: {
    url: string
    query?:
      | Record<string, string | number | (string | number)[]>
      | [string, string | number][]
      | null
  }) => string

  /**
   * Returns `true` if the given URL is an API URL: a relative URL, which
   * {@link ApiConfig.getApiUrl} resolves against the API, or an absolute URL
   * inside {@link ApiConfig.url}, ending at a path boundary: `/api/books` is
   * inside `/api`, `/api-docs` isn't. When `true`, the request includes
   * {@link ApiConfig.headers} and respects {@link ApiConfig.cors} settings.
   */
  isApiUrl?: (url: string) => boolean

  /**
   * Default schema property values per schema type. During
   * schema setup, defaults for a matching type are applied
   * to the schema: top-level properties that are `undefined` are
   * set directly, while existing object properties are
   * deep-merged. When a function is provided, it receives the
   * schema and can return defaults or modify it directly.
   *
   * The keys are the type names, e.g. `'tree-list'`. Their camelized forms,
   * e.g. `treeList`, work too, e.g. for the exports of a module passed as
   * `import * as defaults`.
   *
   * @example
   * ```js
   * defaults: {
   *   'multiselect': {
   *     searchable: true
   *   },
   *   'tree-list': {
   *     draggable: true
   *   }
   * }
   * ```
   */
  defaults?: Record<
    string,
    | Record<string, any>
    | ((
        schema: Field | FormSchema | ViewSchema | PageSchema
      ) => Record<string, any> | void)
  >
}

type ResourceOptions = RequireAtLeastOne<{
  path?: string
  method?: HttpMethod
  data?: unknown
  /** Query parameters appended to the request URL. */
  query?: Record<string, string | number | (string | number)[]>
}>

/**
 * A path, the options of a request, or a function that returns either,
 * called with the defaults of the request, e.g. its `method`.
 */
export type Resource =
  | string
  | ResourceOptions
  | ((defaults: Record<string, any>) => string | ResourceOptions)

export type HttpMethod =
  | 'get'
  | 'head'
  | 'post'
  | 'put'
  | 'delete'
  | 'patch'
  | 'options'
  | 'trace'
  | 'connect'
