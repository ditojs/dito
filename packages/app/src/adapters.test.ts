import { Application, AssetFile, Storage, type StorageConfig } from './index.ts'
import {
  findAppOrphanedFiles,
  getAllAssetReferences,
  type AppAdapter
} from './adapters.ts'
import {
  addDuration,
  checkDuration,
  getDuration,
  subtractDuration
} from './utils/duration.ts'

class MemoryStorage extends Storage {
  files = new Map<string, Date>()

  async _removeFile(file: AssetFile) {
    this.files.delete(file.key)
  }

  async _listFiles() {
    return [...this.files.entries()].map(([key, lastModified]) => ({
      key,
      lastModified
    }))
  }
}

describe('application adapters and cross-adapter helpers', () => {
  it('exposes adapters on app.adapters by key', () => {
    const emptyApp = new Application({ config: { log: false } })
    expect(emptyApp.adapters).toEqual({})

    const objection: AppAdapter = { models: { Book: {} } }
    const drizzle: AppAdapter = { models: { Track: {} } }
    const app = new Application({
      config: { log: false },
      adapters: { objection, drizzle }
    })

    expect(app.adapters.objection).toBe(objection)
    expect(app.adapters.drizzle).toBe(drizzle)
    expect(Object.keys(app.adapters)).toEqual(['objection', 'drizzle'])
  })

  it('supports multiple adapters of the same kind under different keys', () => {
    const createAdapter = (label: string): AppAdapter & { label: string } => ({
      label,
      models: { [label]: {} }
    })
    const main = createAdapter('Main')
    const analytics = createAdapter('Analytics')
    const app = new Application({
      config: { log: false },
      adapters: { main, analytics }
    })

    expect(app.adapters.main).toBe(main)
    expect(app.adapters.analytics).toBe(analytics)
    expect(Object.entries(app.adapters)).toEqual([
      ['main', main],
      ['analytics', analytics]
    ])
    expect(
      () =>
        new Application({
          config: { log: false },
          adapters: { first: main, second: main }
        })
    ).toThrow(`Unable to register the same adapter twice (as 'second').`)
  })

  it('runs attach, setup, start, and stop hooks and keeps setup() idempotent', async () => {
    const events: string[] = []
    let attachedApp: Application | null = null
    let setupCount = 0
    let startCount = 0
    let stopCount = 0

    const main: AppAdapter = {
      models: {},
      attach(app) {
        attachedApp = app
        events.push('main:attach')
      },
      async setup() {
        setupCount++
        events.push('main:setup')
      },
      start() {
        startCount++
        events.push('main:start')
      },
      async stop() {
        stopCount++
        events.push('main:stop')
      }
    }
    const secondary: AppAdapter = {
      models: {},
      attach() {
        events.push('secondary:attach')
      },
      async setup() {
        events.push('secondary:setup')
      },
      start() {
        events.push('secondary:start')
      },
      async stop() {
        events.push('secondary:stop')
      }
    }

    const app = new Application({
      config: { log: false },
      adapters: { main, secondary }
    })
    expect(attachedApp).toBe(app)
    expect(events).toEqual(['main:attach', 'secondary:attach'])

    await app.setup()
    await app.setup()
    expect(setupCount).toBe(1)
    expect(events).toEqual([
      'main:attach',
      'secondary:attach',
      'main:setup',
      'secondary:setup'
    ])

    await app.start()
    expect(setupCount).toBe(1)
    expect(startCount).toBe(1)
    expect(events).toEqual([
      'main:attach',
      'secondary:attach',
      'main:setup',
      'secondary:setup',
      'main:start',
      'secondary:start'
    ])

    await app.stop()
    expect(stopCount).toBe(1)
    expect(events).toEqual([
      'main:attach',
      'secondary:attach',
      'main:setup',
      'secondary:setup',
      'main:start',
      'secondary:start',
      'main:stop',
      'secondary:stop'
    ])
  })

  it('deduplicates references to the same table, id, dataPath, and key across adapters', async () => {
    const file = AssetFile.create({ name: 'a.jpg', data: 'a' })
    const refA = {
      key: file.key,
      file,
      model: 'Track',
      id: 1,
      dataPath: 'artwork',
      storage: 'shared',
      config: { storage: 'shared' }
    }
    const refB = {
      key: file.key,
      file,
      model: 'Photo',
      id: 1,
      dataPath: 'artwork',
      storage: 'shared',
      config: { storage: 'shared' }
    }
    let receivedTx1: unknown
    let receivedTx2: unknown
    const a1: AppAdapter = {
      models: { Track: {}, Photo: {} },
      getAssetConfig: ({ models } = {}) =>
        Object.fromEntries(
          (models ?? []).map(m => [m.toLowerCase(), {}])
        ),
      async getAssetReferences({ transaction } = {}) {
        receivedTx1 = transaction
        return [refA, refB]
      }
    }
    const a2: AppAdapter = {
      models: { Track: {} },
      getAssetConfig: () => ({ track: {} }),
      async getAssetReferences({ transaction } = {}) {
        receivedTx2 = transaction
        return [refA]
      }
    }
    const app = new Application({
      config: { log: false },
      adapters: { objection: a1, drizzle: a2 }
    })

    const tx = { isTx: true }
    const refs = await getAllAssetReferences(app, {
      transaction: tx,
      adapter: a1
    })
    expect(refs).toEqual([refA, refB])
    expect(receivedTx1).toBe(tx)
    expect(receivedTx2).toBeNull()
  })

  it('unions asset keys and references in findAppOrphanedFiles()', async () => {
    const old = new Date('2025-01-01T00:00:00Z')
    const keptByA1 = AssetFile.create({ name: 'a1.txt', data: '1' }).key
    const keptByA2Ref = AssetFile.create({ name: 'a2.txt', data: '2' }).key
    const orphan = AssetFile.create({ name: 'orphan.txt', data: '3' }).key
    const nonGenerated = 'subfolder/manual file.txt'

    const app = new Application({
      config: { log: false },
      adapters: {
        objection: {
          models: {},
          getAssetKeys: async () => [keptByA1],
          getAssetReferences: async () => []
        },
        drizzle: {
          models: {},
          getAssetKeys: async () => null,
          getAssetReferences: async () => [
            {
              key: keptByA2Ref,
              file: AssetFile.create({ name: 'a2.txt', data: '2' }),
              model: 'Track',
              id: 1,
              dataPath: 'artwork',
              storage: 'files',
              config: { storage: 'files' }
            }
          ]
        }
      }
    })
    const storage = new MemoryStorage(app, 'files', {} as StorageConfig)
    app.addStorage(storage)
    await app.setupStorages()
    for (const key of [keptByA1, keptByA2Ref, orphan, nonGenerated]) {
      storage.files.set(key, old)
    }

    const found = await findAppOrphanedFiles(app, {
      olderThan: 0,
      remove: true
    })
    expect(found.map(f => f.key)).toEqual([orphan])
    expect(storage.files.has(keptByA1)).toBe(true)
    expect(storage.files.has(keptByA2Ref)).toBe(true)
    expect(storage.files.has(nonGenerated)).toBe(true)
    expect(storage.files.has(orphan)).toBe(false)
  })

  it('returns empty from findAppOrphanedFiles() when no adapter has an asset model', async () => {
    const app = new Application({
      config: { log: false },
      adapters: {
        drizzle: {
          models: {},
          getAssetKeys: async () => null
        }
      }
    })
    const storage = new MemoryStorage(app, 'files', {} as StorageConfig)
    app.addStorage(storage)
    await app.setupStorages()
    storage.files.set(
      AssetFile.create({ name: 'a.txt', data: '1' }).key,
      new Date('2025-01-01T00:00:00Z')
    )
    expect(await findAppOrphanedFiles(app, { olderThan: 0 })).toEqual([])
  })

  it('validates and adjusts durations', () => {
    expect(getDuration(500)).toBe(500)
    expect(getDuration('1s')).toBe(1000)
    expect(
      checkDuration('d', false, { min: 0, allowFalse: true, usage: 'Use it.' })
    ).toBe(false)
    expect(checkDuration('d', '2s', { min: 0, usage: 'Use it.' })).toBe(2000)
    expect(() => checkDuration('d', -1, { min: 0, usage: 'Use it.' })).toThrow(
      `Invalid duration for 'd': -1. Use it.`
    )
    const base = new Date('2026-01-01T00:00:10.000Z')
    expect(addDuration(new Date(base), '5s').toISOString()).toBe(
      '2026-01-01T00:00:15.000Z'
    )
    expect(subtractDuration(new Date(base), '5s').toISOString()).toBe(
      '2026-01-01T00:00:05.000Z'
    )
  })
})
