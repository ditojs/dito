import { shallowRef } from 'vue'
import { mapConcurrently } from '@ditojs/utils'
import { resolveSchema, resolveViews, setupView } from './schema/setup.ts'
import { RouteTree, type RouteComponents } from './RouteTree.ts'
import { getUserResources } from './resource.ts'
import type { RouteRecordRaw, Router } from 'vue-router'
import type { Api, Schema } from './types.ts'
import type { AdminOptions } from '../schema/admin.ts'

type Account = NonNullable<AdminOptions['account']>

// The views are resolved anew for each login, as the schemas may depend on the
// user, e.g. through functions or modules that request the API.

export class ViewRegistry {
  #api: Api
  #router: Router
  #unresolvedViews: unknown
  #account: Account | undefined
  #routeComponents: RouteComponents
  #views = shallowRef<Record<string, Schema>>({})
  #routeTree = shallowRef<RouteTree | null>(null)
  #removeRoutes: (() => void) | null = null

  constructor({
    api,
    router,
    unresolvedViews,
    account,
    routeComponents
  }: {
    api: Api
    router: Router
    unresolvedViews: unknown
    account?: Account
    routeComponents: RouteComponents
  }) {
    this.#api = api
    this.#router = router
    this.#unresolvedViews = unresolvedViews
    this.#account = account
    this.#routeComponents = routeComponents
  }

  get views(): Record<string, Schema> {
    return this.#views.value
  }

  get routeTree(): RouteTree | null {
    return this.#routeTree.value
  }

  // Return `false` if the views can't be resolved, e.g. as the API refused a
  // request of their schemas:
  async resolve(): Promise<boolean> {
    let views
    let hiddenViews
    try {
      views = await resolveViews(this.#unresolvedViews)
      hiddenViews = await resolveAccountViews(this.#api, this.#account)
    } catch (error) {
      console.error(error)
      return false
    }
    await mapConcurrently(
      [...Object.entries(views), ...Object.entries(hiddenViews)],
      ([name, schema]) => setupView(this.#api, schema, name)
    )
    const routeTree = new RouteTree(views, this.#api, hiddenViews)
    const { fullPath } = this.#router.currentRoute.value
    this.#removeRoutes?.()
    this.#removeRoutes = addRoutes(this.#router, [
      { name: 'root', path: '/', components: {} },
      ...routeTree.createRouteRecords(this.#routeComponents)
    ])
    // Only provide the views once their routes are added, as `DitoMenu` links
    // to them by their names:
    this.#routeTree.value = routeTree
    this.#views.value = views
    this.#router.replace(fullPath)
    return true
  }

  // The routes stay until the views are resolved again:
  clear(): Promise<unknown> {
    this.#views.value = {}
    this.#routeTree.value = null
    return this.#router.push('/')
  }
}

// The account settings edit the own user, in a view without a menu item:
async function resolveAccountViews(
  api: Api,
  { settings }: Account = {}
): Promise<Record<string, Schema>> {
  const form = settings && (await resolveSchema(settings, true))
  return form
    ? {
        accountSettings: {
          type: 'view',
          label: form.label ?? 'Settings',
          path: 'account/settings',
          field: { type: 'object', resource: getUserResources(api).self, form }
        }
      }
    : {}
}

function addRoutes(router: Router, routes: RouteRecordRaw[]): () => void {
  const removers = routes.map(route => router.addRoute(route))
  return () => {
    for (const remove of removers) {
      remove()
    }
  }
}
