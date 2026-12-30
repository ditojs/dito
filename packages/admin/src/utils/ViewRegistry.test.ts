import { vi } from 'vitest'
import { watch } from 'vue'
import { mountAdmin } from '../test/mount.ts'
import { ViewRegistry } from './ViewRegistry.ts'
import DitoView from '../components/DitoView.vue'

describe('ViewRegistry', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  // Creates a registry for `views` with the router and API of an admin
  // without views of its own:
  async function createViewRegistry(views: unknown) {
    const admin = await mountAdmin({ views: {} })
    const { api, router } = admin.context
    const viewRegistry = new ViewRegistry({
      api,
      router,
      unresolvedViews: views,
      routeComponents: { view: DitoView }
    })
    return { admin, viewRegistry }
  }

  it('provides the views only along with their route tree', async () => {
    const { admin, viewRegistry } = await createViewRegistry({
      catalog: {
        type: 'menu',
        label: 'Catalog',
        items: {
          authors: { type: 'view', label: 'Authors', fields: {} }
        }
      }
    })
    // `DitoMenu` links to the paths of the route tree as soon as the views
    // are provided:
    const providedPaths: string[] = []
    watch(
      () => viewRegistry.views,
      () =>
        providedPaths.push(
          admin.router.resolve({
            name: viewRegistry.routeTree?.nodes[0].linkRouteName
          }).path
        ),
      { flush: 'sync' }
    )
    expect(await viewRegistry.resolve()).toBe(true)
    expect(providedPaths).toEqual(['/catalog/authors'])
  })

  it('returns false when the views fail to resolve', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { viewRegistry } = await createViewRegistry(async () => {
      throw new Error('Forbidden')
    })
    expect(await viewRegistry.resolve()).toBe(false)
    expect(error).toHaveBeenCalledWith(new Error('Forbidden'))
    expect(viewRegistry.views).toEqual({})
    expect(viewRegistry.routeTree).toBe(null)
  })
})
