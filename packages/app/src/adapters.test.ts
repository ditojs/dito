import { Application, AssetFile, Storage, type StorageConfig } from './index.ts'
import {
  findAppOrphanedFiles,
  getAdapter,
  getAdapters,
  getAllAssetReferences,
  registerAdapter,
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

describe('adapter registry and cross-adapter helpers', () => {
  it('registers adapters by name and rejects duplicate names on the same app', () => {
    const app = new Application({ config: { log: false } })
    const objection: AppAdapter = { name: 'objection', models: {} }
    const drizzle: AppAdapter = { name: 'drizzle', models: {} }

    expect(getAdapters(app)).toEqual([])
    expect(getAdapter(app, 'objection')).toBeNull()

    registerAdapter(app, objection)
    registerAdapter(app, drizzle)

    expect(getAdapters(app)).toEqual([objection, drizzle])
    expect(getAdapter(app, 'objection')).toBe(objection)
    expect(getAdapter(app, 'drizzle')).toBe(drizzle)
    expect(getAdapter(app, 'other')).toBeNull()

    expect(() =>
      registerAdapter(app, { name: 'objection', models: {} })
    ).toThrow(
      `An adapter named 'objection' is already registered on this application.`
    )
  })

  it('deduplicates references to the same table, id, dataPath, and key across adapters', async () => {
    const app = new Application({ config: { log: false } })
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
      name: 'objection',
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
      name: 'drizzle',
      models: { Track: {} },
      getAssetConfig: () => ({ track: {} }),
      async getAssetReferences({ transaction } = {}) {
        receivedTx2 = transaction
        return [refA]
      }
    }
    registerAdapter(app, a1)
    registerAdapter(app, a2)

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
    const app = new Application({ config: { log: false } })
    const storage = new MemoryStorage(app, 'files', {} as StorageConfig)
    app.addStorage(storage)
    await app.setupStorages()

    const old = new Date('2025-01-01T00:00:00Z')
    const keptByA1 = AssetFile.create({ name: 'a1.txt', data: '1' }).key
    const keptByA2Ref = AssetFile.create({ name: 'a2.txt', data: '2' }).key
    const orphan = AssetFile.create({ name: 'orphan.txt', data: '3' }).key
    const nonGenerated = 'subfolder/manual file.txt'
    for (const key of [keptByA1, keptByA2Ref, orphan, nonGenerated]) {
      storage.files.set(key, old)
    }

    registerAdapter(app, {
      name: 'objection',
      models: {},
      getAssetKeys: async () => [keptByA1],
      getAssetReferences: async () => []
    })
    registerAdapter(app, {
      name: 'drizzle',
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
    })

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
    const app = new Application({ config: { log: false } })
    const storage = new MemoryStorage(app, 'files', {} as StorageConfig)
    app.addStorage(storage)
    await app.setupStorages()
    storage.files.set(
      AssetFile.create({ name: 'a.txt', data: '1' }).key,
      new Date('2025-01-01T00:00:00Z')
    )
    registerAdapter(app, {
      name: 'drizzle',
      models: {},
      getAssetKeys: async () => null
    })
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
