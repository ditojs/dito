import { vi } from 'vitest'
import { reactive, nextTick } from 'vue'
import { DataSchemaResolver } from './DataSchemaResolver.ts'
import SchemaContext from '../SchemaContext.ts'
import type { Context } from './schema/types.ts'

function createResolver(dataSchema: unknown, context: Context = {}) {
  const pendingLoads: Promise<unknown>[] = []
  const resolver = new DataSchemaResolver(dataSchema, {
    createContext: () => context,
    onLoadStart: promise => pendingLoads.push(promise)
  })
  const waitForPendingLoads = () => Promise.all(pendingLoads)
  return { resolver, pendingLoads, waitForPendingLoads }
}

describe('DataSchemaResolver', () => {
  it('resolves data schemas that are values', () => {
    const options = ['Small', 'Large']
    const { resolver } = createResolver(options)
    expect(resolver.value).toBe(options)
    expect(resolver.isLoading).toBe(false)
  })

  it('resolves `data` values and functions', () => {
    const item = reactive({ title: 'Hello' })
    const { resolver } = createResolver(
      { data: ({ item }: SchemaContext) => item.title.toUpperCase() },
      { item }
    )
    expect(resolver.value).toBe('HELLO')
    item.title = 'Bye'
    expect(resolver.value).toBe('BYE')
    expect(createResolver({ data: 'Static' }).resolver.value).toBe('Static')
  })

  it('resolves `dataPath` relative to the item of the context', () => {
    const rootData = reactive({ sizes: ['S', 'M'], item: { sizes: ['L'] } })
    const context = new SchemaContext(null, { rootData, itemDataPath: 'item' })
    const resolve = (dataPath: string) =>
      createResolver({ dataPath }, context).resolver.value
    expect(resolve('sizes')).toBe(rootData.item.sizes)
    expect(resolve('../sizes')).toBe(rootData.sizes)
    expect(resolve('/sizes')).toBe(rootData.sizes)
  })

  it('evaluates and loads nothing before it is read', async () => {
    const data = vi.fn(() => async () => ['A'])
    const { resolver, pendingLoads } = createResolver({ data })
    await nextTick()
    expect(data).not.toHaveBeenCalled()
    expect(pendingLoads).toHaveLength(0)
    expect(resolver.value).toBe(undefined)
    expect(data).toHaveBeenCalledTimes(1)
    expect(pendingLoads).toHaveLength(1)
  })

  it('loads values asynchronously, keeping their object identity', async () => {
    const options = [{ id: 1 }]
    const { resolver, waitForPendingLoads } = createResolver({
      data: async () => options
    })
    expect(resolver.value).toBe(undefined)
    expect(resolver.isLoading).toBe(true)
    await waitForPendingLoads()
    expect(resolver.value).toBe(options)
    expect(resolver.isLoading).toBe(false)
  })

  it('loads again only when the dependencies of `data()` change', async () => {
    const item = reactive({ category: 'news', title: 'Hello' })
    const load = vi.fn(async (category: string) => [`${category}-1`])
    const { resolver, waitForPendingLoads } = createResolver(
      {
        data: ({ item }: SchemaContext) => {
          const { category } = item
          return async () => load(category)
        }
      },
      { item }
    )
    resolver.value
    await waitForPendingLoads()
    expect(resolver.value).toEqual(['news-1'])
    item.title = 'Changed'
    expect(resolver.value).toEqual(['news-1'])
    item.category = 'sports'
    expect(resolver.value).toBe(undefined)
    await waitForPendingLoads()
    expect(resolver.value).toEqual(['sports-1'])
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('discards the values of outdated loads', async () => {
    const item = reactive({ category: 'news' })
    const resolvers: Record<string, () => void> = {}
    const { resolver, waitForPendingLoads } = createResolver(
      {
        data: ({ item }: SchemaContext) => {
          const { category } = item
          return () =>
            new Promise(resolve => {
              resolvers[category] = () => resolve(category)
            })
        }
      },
      { item }
    )
    resolver.value
    item.category = 'sports'
    resolver.value
    await nextTick()
    resolvers.sports()
    resolvers.news()
    await waitForPendingLoads()
    expect(resolver.value).toBe('sports')
  })

  it('waits for pending loads in `waitForValue()`', async () => {
    const item = reactive({ category: 'news' })
    const resolvers: Record<string, () => void> = {}
    const { resolver } = createResolver(
      {
        data: ({ item }: SchemaContext) => {
          const { category } = item
          return () =>
            new Promise(resolve => {
              resolvers[category] = () => resolve(category)
            })
        }
      },
      { item }
    )
    const valuePromise = resolver.waitForValue()
    await nextTick()
    // Replace the pending load, which `waitForValue()` waits for too:
    item.category = 'sports'
    resolver.value
    await nextTick()
    resolvers.news()
    resolvers.sports()
    expect(await valuePromise).toBe('sports')
    expect(await resolver.waitForValue()).toBe('sports')
  })

  it('keeps the error of the last load in `lastLoadError`', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = new Error('Failed')
    const { resolver, waitForPendingLoads } = createResolver({
      data: async () => {
        throw error
      }
    })
    resolver.value
    await waitForPendingLoads()
    expect(resolver.value).toBe(undefined)
    expect(resolver.isLoading).toBe(false)
    expect(resolver.lastLoadError).toBe(error)
    expect(console.error).toHaveBeenCalledWith(error)
    vi.restoreAllMocks()
  })

  it('forgets the error of loads that are outdated', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const item = reactive({ id: 1 })
    const { resolver, waitForPendingLoads } = createResolver(
      {
        data: ({ item }: SchemaContext) => {
          const { id } = item
          return async () => {
            if (id === 1) throw new Error('Failed')
            return id
          }
        }
      },
      { item }
    )
    resolver.value
    await waitForPendingLoads()
    expect(resolver.lastLoadError).toBeInstanceOf(Error)
    item.id = 2
    expect(resolver.lastLoadError).toBe(null)
    expect(await resolver.waitForValue()).toBe(2)
    vi.restoreAllMocks()
  })

  it('starts each load only once while it is pending', async () => {
    const load = vi.fn(async () => 'loaded')
    const { resolver, pendingLoads } = createResolver({ data: () => load })
    expect(resolver.value).toBe(undefined)
    expect(resolver.isLoading).toBe(true)
    expect(resolver.value).toBe(undefined)
    expect(pendingLoads).toHaveLength(1)
    expect(await resolver.waitForValue()).toBe('loaded')
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('resolves data schemas without `data` and `dataPath` to nothing', () => {
    const { resolver } = createResolver({ label: 'name' })
    expect(resolver.value).toBe(undefined)
    expect(resolver.isLoading).toBe(false)
    expect(resolver.lastLoadError).toBe(null)
  })
})
