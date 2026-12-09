import { pickBy } from '@ditojs/utils'
import { formatQuery } from './route.ts'
import type { RouteLocationNormalizedLoaded, Router } from 'vue-router'

type Query = Record<string, any>

interface ListQueryOptions {
  router: Router
  getRoute: () => RouteLocationNormalizedLoaded
  getSourceStore: () => Record<string, any>
  getDefaultQuery: (query: Query) => Query
  isInRoute: () => boolean
  onChange: () => void
}

// The scope, page, order and filters of a list: The route holds them, for
// links and reloads, and the store of the source remembers them for when we
// navigate back. All changes of lists in routes go through the router, lists
// outside of routes, e.g. in dialogs, only store them.
export class ListQuery {
  router: Router
  getRoute: ListQueryOptions['getRoute']
  getSourceStore: ListQueryOptions['getSourceStore']
  getDefaultQuery: ListQueryOptions['getDefaultQuery']
  isInRoute: ListQueryOptions['isInRoute']
  onChange: ListQueryOptions['onChange']
  pendingNavigation: { query: Query; promise: Promise<unknown> } | null

  constructor({
    router,
    getRoute,
    getSourceStore,
    getDefaultQuery,
    isInRoute,
    onChange
  }: ListQueryOptions) {
    this.router = router
    this.getRoute = getRoute
    this.getSourceStore = getSourceStore
    this.getDefaultQuery = getDefaultQuery
    this.isInRoute = isInRoute
    this.onChange = onChange
    this.pendingNavigation = null
  }

  get query(): Query {
    return this.withDefaults(this.getSourceStore().query)
  }

  // A changed query has other pages, so `resetPage` resets the page then:
  update(
    changes: Query,
    { resetPage = false }: { resetPage?: boolean } = {}
  ): Promise<unknown> {
    const { query } = this
    const changedQuery = this.merge(query, changes)
    if (isSameQuery(changedQuery, query)) {
      return Promise.resolve()
    }
    if (resetPage && changedQuery.page != null) {
      changedQuery.page = 0
    }
    if (this.isInRoute()) {
      const promise = this.router.push({ query: changedQuery })
      const navigation = { query: changedQuery, promise }
      this.pendingNavigation = navigation
      const settle = () => {
        if (this.pendingNavigation === navigation) {
          this.pendingNavigation = null
        }
      }
      promise.then(settle, settle)
      return promise
    } else {
      this.getSourceStore().query = changedQuery
      this.onChange()
      return Promise.resolve()
    }
  }

  // Resolve to whether the pending navigation reached its query, as guards
  // may fail or supersede it, or return `null` if there is nothing to await:
  whenNavigated(): Promise<boolean> | null {
    const navigation = this.pendingNavigation
    if (!navigation || this.isRouteQuery(navigation.query)) {
      return null
    }
    const hasNavigated = () => this.isRouteQuery(navigation.query)
    return navigation.promise.then(hasNavigated, hasNavigated)
  }

  isRouteQuery(query: Query): boolean {
    return isSameQuery(query, this.getRoute().query)
  }

  // The route query, e.g. of links, overrides the stored one, and the route
  // receives the merged query with the defaults:
  syncWithRoute(): void {
    const route = this.getRoute()
    const query = this.merge(this.getSourceStore().query, route.query)
    this.getSourceStore().query = query
    if (!isSameQuery(query, route.query)) {
      this.router.replace({ query }).catch(console.error)
    }
  }

  // Return whether the stored query changed, which the source then loads:
  setFromRoute(routeQuery: Query): boolean {
    const query = this.withDefaults(routeQuery)
    const hasChanged = !isSameQuery(query, this.query)
    this.getSourceStore().query = query
    return hasChanged
  }

  withDefaults(query: Query = {}): Query {
    return removeEmptyValues({ ...this.getDefaultQuery(query), ...query })
  }

  // The defaults depend on the query, e.g. the order on the scope, so the
  // values that equal them are left out, and the merged query gets its own:
  merge(query: Query = {}, changes: Query): Query {
    const defaults = this.getDefaultQuery(query)
    const values = pickBy(
      query,
      (value, key) => !isSameQuery({ value }, { value: defaults[key] })
    )
    return this.withDefaults({ ...values, ...changes })
  }
}

function removeEmptyValues(query: Query): Query {
  return pickBy(query, value => value != null)
}

// Compare like the route, with string values and regardless of key order:
function isSameQuery(query1: Query, query2: Query): boolean {
  const getSearchParams = (query: Query) => {
    const searchParams = new URLSearchParams(formatQuery(query))
    searchParams.sort()
    return searchParams.toString()
  }
  return getSearchParams(query1) === getSearchParams(query2)
}
