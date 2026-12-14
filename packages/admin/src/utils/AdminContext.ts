import { computed, shallowReactive, shallowRef } from 'vue'
import type { Html } from '@ditojs/utils'
import type { Router } from 'vue-router'
import { LoadingTracker } from './LoadingTracker.ts'
import type { RouteContext } from './RouteContext.ts'
import { flattenViews } from './schema/setup.ts'
import { confirm, prompt, alert } from './dialogs.ts'
import type { RouteTree } from './RouteTree.ts'
import { Session, type LoginOptions } from './Session.ts'
import type { ViewRegistry } from './ViewRegistry.ts'
import type { Api } from './types.ts'
import type AdminUser from '../AdminUser.ts'
import type {
  GlobalConfig,
  PageSchema,
  SchemaContext,
  View,
  ViewSchema
} from '../schema/index.ts'

export type DialogOptions = Parameters<SchemaContext['showDialog']>[0]
export type NotifyOptions = Parameters<SchemaContext['notify']>[0]

// The authentication features that the server enables:
export interface Authentication {
  hasPasskeys?: boolean
  hasTotp?: boolean
  hasPasswordChange?: boolean
  hasPasswordReset?: boolean
}

type Settings = NonNullable<GlobalConfig['settings']>

// Rendered by `DitoRoot`:
export interface DialogsAndNotifications {
  // Dialogs resolve to their data, to the value of `closeDialog()`, or to
  // `undefined` when cancelled:
  showDialog<$Result = unknown>(
    options: DialogOptions
  ): Promise<$Result | undefined>
  notify(options: NotifyOptions): void
}

/**
 * The context of the admin, as `DitoAdmin.context`. `user`, `views` and
 * `flattenedViews` change with each login, and are reactive.
 */
export class AdminContext implements Pick<
  SchemaContext,
  'showDialog' | 'confirm' | 'prompt' | 'alert' | 'notify'
> {
  /** The admin API configuration. */
  readonly api: Api
  /** @internal */
  readonly router: Router
  /** The settings of the `dito` object, e.g. `rootClass`. */
  readonly settings: Settings
  /** @internal */
  readonly authentication: Authentication
  /** Logs users in and out through the `api.users` resources. */
  readonly session: Session
  readonly #user = shallowRef<AdminUser | null>(null)
  /** @internal */
  readonly title = document.title || 'Dito.js Admin'
  // The pending requests of the admin, for the header's spinner:
  /** @internal */
  readonly loadingTracker = new LoadingTracker()
  // The routes by level. Routes that are being left stay until they're
  // unmounted, or replaced by the ones of the new route:
  /** @internal */
  readonly routes = shallowReactive<RouteContext[]>([])
  readonly #viewRegistry: ViewRegistry
  readonly #flattenedViews = computed(() => flattenViews(this.views))
  #dialogsAndNotifications: DialogsAndNotifications | null = null

  /** @internal */
  constructor({
    api,
    router,
    viewRegistry,
    settings,
    authentication,
    login
  }: {
    api: Api
    router: Router
    viewRegistry: ViewRegistry
    settings: Settings
    authentication: Authentication
    login?: LoginOptions
  }) {
    this.api = api
    this.router = router
    this.settings = settings
    this.authentication = authentication
    this.session = new Session({
      adminContext: this,
      viewRegistry,
      user: this.#user,
      login
    })
    this.#viewRegistry = viewRegistry
  }

  /** The logged in user, `null` when logged out. */
  get user(): AdminUser | null {
    return this.#user.value
  }

  /** @internal */
  get isWidePage(): boolean {
    return this.routes.some(route => route.isActive && route.isWide)
  }

  /** @internal */
  get routeTree(): RouteTree | null {
    return this.#viewRegistry.routeTree
  }

  // The views are the app's views, resolved, which the registry and
  // `flattenViews()` handle as plain schemas:
  /** All registered top-level views. */
  get views(): Record<string, View> {
    return this.#viewRegistry.views as Record<string, View>
  }

  /** All views flattened into a single record. */
  get flattenedViews(): Record<string, ViewSchema | PageSchema> {
    return this.#flattenedViews.value as Record<string, ViewSchema | PageSchema>
  }

  /** @internal */
  attachDialogsAndNotifications(
    dialogsAndNotifications: DialogsAndNotifications
  ) {
    this.#dialogsAndNotifications = dialogsAndNotifications
  }

  showDialog<$Result = unknown>(options: DialogOptions) {
    return this.#dialogsAndNotifications!.showDialog<$Result>(options)
  }

  confirm(
    message: string | Html,
    options?: { action?: string }
  ): Promise<boolean> {
    return confirm({ adminContext: this }, message, options)
  }

  prompt<$Value = unknown>(
    message: string | Html,
    options?: { action?: string; value?: $Value; type?: string }
  ): Promise<$Value | undefined> {
    return prompt({ adminContext: this }, message, options)
  }

  alert(
    message: string | Html,
    options?: { action?: string }
  ): Promise<void> {
    return alert({ adminContext: this }, message, options)
  }

  notify(options: NotifyOptions) {
    this.#dialogsAndNotifications!.notify(options)
  }
}
