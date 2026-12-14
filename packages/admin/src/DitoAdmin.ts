import { createApp, h as createElement, type App } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import {
  isString,
  assignDeeply,
  hyphenate,
  camelize,
  defaultFormats
} from '@ditojs/utils'
import * as components from './components/index.ts'
import * as types from './types/index.ts'
import DitoRoot from './components/DitoRoot.vue'
import DitoView from './components/DitoView.vue'
import ResizeDirective from './directives/resize.ts'
import { getResource } from './utils/resource.ts'
import { request, getApiUrl, isApiUrl } from './utils/request.ts'
import { ViewRegistry } from './utils/ViewRegistry.ts'
import { AdminContext } from './utils/AdminContext.ts'
import { adminContextKey } from './utils/keys.ts'
import type { Api, Resource } from './utils/types.ts'
import type { GlobalConfig } from './schema/index.ts'
import type { AdminOptions, DitoAdminOptions } from './schema/admin.ts'

// The options other than `dito`, `api` and `views`:
const knownOptions = ['login', 'spinner', 'account']

export default class DitoAdmin {
  /** The DOM element the admin is mounted to, also when given a selector. */
  readonly el: Element
  /** The resolved API configuration. */
  readonly api: Api
  /** The constructor options other than `dito`, `api` and `views`. */
  readonly options: AdminOptions
  /** The context of the admin. */
  readonly context: AdminContext
  /** The Vue application instance. */
  readonly app: App

  constructor(
    element: Element | string,
    {
      // The `dito` object passed from `AdminController`, a global `const` that
      // `globalThis` doesn't list:
      dito: ditoObject = (globalThis as { dito?: GlobalConfig }).dito ?? {},
      api: apiConfig,
      views = {},
      ...options
    }: DitoAdminOptions = {}
  ) {
    // Merge the `api` settings of `config.admin` with the passed ones, and
    // complete them with the defaults below:
    const api = (this.api = assignDeeply({}, ditoObject.api, apiConfig) as Api)
    this.options = options
    for (const key of Object.keys(options)) {
      if (!knownOptions.includes(key)) {
        console.warn(`Unknown DitoAdmin option: '${key}'.`)
      }
    }
    api.locale ||= 'en-US'
    api.formats = assignDeeply({}, defaultFormats, api.formats)
    api.request ||= options => request(api, options)
    api.getApiUrl ||= options => getApiUrl(api, options)
    api.isApiUrl ||= url => isApiUrl(api, url)
    // `api.normalizePaths` (plural) sets both directions:
    api.normalizePath ||= api.normalizePaths ? hyphenate : path => path
    api.denormalizePath ||= api.normalizePaths ? camelize : path => path
    // Defaults for the schemas of component types, nested per type, as objects
    // or functions that return them or modify the schema directly:
    api.defaults ||= {}

    // Allow configuring the auth resources, e.g. `api.users.path = '/admins'`:
    const users = getResource(api.users, { type: 'collection' }) || {}
    const methods = { login: 'post', logout: 'post', session: 'get' }
    for (const [name, method] of Object.entries(methods)) {
      users[name] = getResource(users[name] || name, { method, parent: users })
    }
    // The own user, that the account settings load and patch:
    users.self = getResource(users.self || 'self', { parent: users })
    // The server only detects its authentication features under the names of
    // dito's actions, so we derive their resources from these:
    const actions = [
      'password',
      'passwordReset',
      'passwordResetConfirm',
      'passkeyLoginOptions',
      'passkeyLogin',
      'passkeyOptions',
      'loginCode',
      'totpConfirm',
      'confirmAccess'
    ]
    for (const name of actions) {
      users[name] = getResource(hyphenate(name), {
        method: 'post',
        parent: users
      })
    }
    // The passkeys and the TOTP of the own user, that the security dialog
    // manages:
    users.passkeys = getResource('passkeys', {
      type: 'collection',
      parent: users
    })
    users.totp = getResource('totp', { parent: users })
    api.users = users

    // Apps may override the handlers of resource paths. `any()` also receives
    // the missing parents of resources, which `ApiConfig` leaves out:
    api.resources = {
      any(resource: Resource | null | undefined) {
        const handler = this[resource?.type] || this.default
        return resource && handler.call(this, resource)
      },

      default(resource: Resource) {
        const parentPath = this.any(resource.parent)
        return parentPath
          ? `${parentPath}/${resource.path}`
          : resource.path
      },

      collection(resource: Resource) {
        return this.default(resource)
      },

      member(resource: Resource) {
        return `${this.default(resource)}/${resource.id}`
      },

      upload(resource: Resource) {
        // Dito.js Server handles upload routes on the collection resource:
        return `${this.collection(resource.parent)}/upload/${resource.path}`
      },

      ...api.resources
    } as Api['resources']

    api.headers = {
      'Content-Type': 'application/json',
      ...api.headers
    }

    // Selectors that match nothing fail when mounting below:
    const el = (this.el = isString(element)
      ? document.querySelector(element)!
      : element)

    const router = createRouter({
      // Keep vue-router from complaining until `ViewRegistry` sets up routes:
      routes: [
        {
          name: 'catch-all',
          path: '/:_(.*)',
          components: {}
        }
      ],
      history: createWebHistory(ditoObject.base),
      linkActiveClass: '',
      linkExactActiveClass: ''
    })

    const viewRegistry = new ViewRegistry({
      api,
      router,
      unresolvedViews: views,
      account: options.account,
      routeComponents: { view: DitoView }
    })

    const admin = (this.context = new AdminContext({
      api,
      router,
      viewRegistry,
      settings: ditoObject.settings ?? {},
      authentication: ditoObject.authentication ?? {},
      login: options.login
    }))

    const app = (this.app = createApp({
      provide: { [adminContextKey]: admin },

      render: () =>
        createElement(DitoRoot, {
          ref: 'root',
          class: admin.settings.rootClass,
          options
        })
    }))

    // Prevent endless loops of error messages during render functions:
    app.config.errorHandler = console.error

    app.directive('resize', ResizeDirective)

    // Components use each other through their global names, as do the custom
    // components of apps, which also keeps them from being tree-shaken:
    for (const [name, component] of Object.entries({
      ...components,
      ...types
    })) {
      app.component(name, component)
    }

    app.use(router)

    el.classList.add('dito-app')
    app.mount(el)
  }
}
