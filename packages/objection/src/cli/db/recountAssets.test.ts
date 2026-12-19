import { vi } from 'vitest'
import { stripVTControlCharacters } from 'util'
import { Application, AssetFile, Storage } from '@ditojs/app'
import { createObjectionAdapter } from '../../ObjectionAdapter.ts'
import { Model } from '../../models/index.ts'
import { AssetMixin } from '../../mixins/index.ts'
import type { PlainObject } from '../../types.ts'
import { recountAssets } from './recountAssets.ts'
import { createTestKnex } from '../../../../../tests/utils/test-knex.ts'
import { createTestDatabase } from '../../../../../tests/utils/database.ts'

class MemoryStorage extends Storage {
  keys = new Set<string>()

  async _addFile(file: PlainObject) {
    this.keys.add(file.key)
  }

  async _listKeys() {
    return [...this.keys]
  }
}

class Track extends Model {
  static properties = {
    artwork: { type: 'object', nullable: true }
  }

  static assets = {
    artwork: { storage: 'memory' }
  }
}

class Asset extends AssetMixin(Model) {}

describe('recountAssets()', () => {
  const adapter = createObjectionAdapter(
    new Application({ config: { log: { silent: true } } }),
    { knex: createTestKnex(), models: { Track, Asset } }
  )
  adapter.app.addStorage(new MemoryStorage(adapter.app, 'memory', {}))
  let output: string[]

  beforeAll(async () => {
    await createTestDatabase({ adapter })
  })

  afterAll(async () => {
    await adapter.knex.destroy()
  })

  beforeEach(async () => {
    await Track.query().truncate()
    await Asset.query().truncate()
    output = []
    vi.spyOn(console, 'info').mockImplementation((...args) => {
      output.push(stripVTControlCharacters(args.join(' ')))
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // Stores a track that references `artwork` without counting it, as writes
  // that skip the model hooks do:
  async function insertWithoutHooks(name: string) {
    const file = AssetFile.create({ name, data: name })
    const storage = adapter.app.getStorage('memory')!
    await storage.addFile(file, Buffer.from(name))
    // Sign a copy like an upload, as `createAssets()` expects:
    const upload = { ...file }
    storage.signAssetFile(upload)
    await adapter.createAssets(storage, [upload], 0)
    await adapter
      .knex(Track.tableName)
      .insert({ artwork: JSON.stringify(file) })
    return file
  }

  it('prints the counts that a dry run would change', async () => {
    const file = await insertWithoutHooks('dry.jpg')
    expect(await recountAssets(adapter, '--dry-run')).toBe(true)
    expect(output).toEqual([
      `Asset 'dry.jpg' (${file.key}): count 0 → 1`,
      'Would change 1 counts, would create 0 missing assets, ' +
      'found 0 lost files.'
    ])
    expect((await Asset.query().findOne('key', file.key))!.count).toBe(0)
  })

  it('changes the counts and prints them', async () => {
    const file = await insertWithoutHooks('wet.jpg')
    expect(await recountAssets(adapter)).toBe(true)
    expect(output).toEqual([
      `Asset 'wet.jpg' (${file.key}): count 0 → 1`,
      'Changed 1 counts, created 0 missing assets, found 0 lost files.'
    ])
    expect((await Asset.query().findOne('key', file.key))!.count).toBe(1)
  })

  it('prints the missing assets that it creates', async () => {
    const file = await insertWithoutHooks('missing.jpg')
    await Asset.query().delete().where('key', file.key)
    expect(await recountAssets(adapter)).toBe(true)
    expect(output).toEqual([
      `Asset 'missing.jpg' (${file.key}): missing, 1 references`,
      'Changed 0 counts, created 1 missing assets, found 0 lost files.'
    ])
  })

  it('prints the files that are lost from their storage', async () => {
    const file = await insertWithoutHooks('lost.jpg')
    await Asset.query().delete().where('key', file.key)
    const storage = adapter.app.getStorage('memory') as MemoryStorage
    storage.keys.delete(file.key)
    const [track] = await Track.query()
    expect(await recountAssets(adapter)).toBe(true)
    expect(output).toEqual([
      `Asset 'lost.jpg' (${file.key}): lost from storage 'memory', ` +
      `1 references: Track ${track.id} artwork`,
      'Changed 0 counts, created 0 missing assets, found 1 lost files.'
    ])
    expect(await Asset.query().findOne('key', file.key)).toBeUndefined()
  })
})

describe('recountAssets() with storages that cannot list their keys', () => {
  class UnlistedStorage extends Storage {
    async _addFile() {}
  }

  class Clip extends Model {
    static properties = {
      video: { type: 'object', nullable: true }
    }

    static assets = {
      video: { storage: 'unlisted' }
    }
  }

  class Asset extends AssetMixin(Model) {}

  const adapter = createObjectionAdapter(
    new Application({ config: { log: { silent: true } } }),
    { knex: createTestKnex(), models: { Clip, Asset } }
  )
  adapter.app.addStorage(new UnlistedStorage(adapter.app, 'unlisted', {}))

  beforeAll(async () => {
    await createTestDatabase({ adapter })
  })

  afterAll(async () => {
    await adapter.knex.destroy()
  })

  it('rejects files without assets that it cannot check', async () => {
    const file = AssetFile.create({ name: 'unlisted.mp4', data: 'video' })
    await adapter.knex(Clip.tableName).insert({ video: JSON.stringify(file) })
    await expect(recountAssets(adapter)).rejects.toThrow(
      `Unable to list the keys of storage 'unlisted'.`
    )
  })

  it('sets up storages and models before recounting on an uninitialized adapter', async () => {
    class SetupStorage extends Storage {
      ready = false

      override async setup() {
        this.ready = true
      }

      override async _listKeys() {
        if (!this.ready) throw new Error('Storage not initialized')
        return []
      }
    }

    class Photo extends Model {
      static properties = {
        file: { type: 'object', nullable: true }
      }

      static assets = {
        file: { storage: 'setup' }
      }
    }

    class FreshAsset extends AssetMixin(Model) {}

    const freshAdapter = createObjectionAdapter(
      new Application({ config: { log: { silent: true } } }),
      {
        knex: {
          client: 'better-sqlite3',
          connection: { filename: ':memory:' },
          useNullAsDefault: true
        },
        models: { Photo, Asset: FreshAsset }
      }
    )
    const storage = new SetupStorage(freshAdapter.app, 'setup', {})
    freshAdapter.app.addStorage(storage)
    await freshAdapter.knex.schema
      .createTable('Photo', table => {
        table.increments('id')
        table.json('file')
      })
      .createTable('Asset', table => {
        table.increments('id')
        table.string('key')
        table.json('file')
        table.string('storage')
        table.integer('count')
        table.string('model')
        table.string('dataPath')
        table.timestamp('createdAt')
        table.timestamp('updatedAt')
      })
    expect(storage.ready).toBe(false)
    expect(await recountAssets(freshAdapter)).toBe(true)
    expect(storage.ready).toBe(true)
    await freshAdapter.knex.destroy()
  })
})
