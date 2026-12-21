import { eq } from 'drizzle-orm'
import {
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp
} from 'drizzle-orm/pg-core'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import {
  Application,
  AssetError,
  AssetFile,
  Storage,
  type StorageConfig
} from '@ditojs/app'
import { getAdapter } from '@ditojs/app/internal'
import { createDrizzleAdapter } from './adapter.ts'
import { addForeignAssets } from './assets.ts'
import { defineModel } from './model.ts'
import { deleteRecord, insertRecord, patchRecord } from './save.ts'

class MemoryStorage extends Storage {
  dataByKey = new Map<string, Buffer>()
  lastModifiedByKey = new Map<string, Date>()

  async _addFile(file: AssetFile, data: Buffer) {
    this.dataByKey.set(file.key, data)
    this.lastModifiedByKey.set(file.key, new Date())
  }

  async _removeFile(file: AssetFile) {
    this.dataByKey.delete(file.key)
  }

  async _readFile(file: AssetFile) {
    const data = this.dataByKey.get(file.key)
    if (!data) {
      throw new Error(`Unknown key: '${file.key}'`)
    }
    return data
  }

  async _listKeys() {
    return [...this.dataByKey.keys()]
  }

  async _listFiles() {
    return [...this.dataByKey.keys()].map(key => ({
      key,
      lastModified: this.lastModifiedByKey.get(key)!
    }))
  }
}

const assetsTable = pgTable('assets', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  storage: text('storage').notNull(),
  file: jsonb('file').$type<AssetFile>().notNull(),
  count: integer('count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
})

const sessionsTable = pgTable('sessions', {
  id: text('id').primaryKey(),
  value: jsonb('value').$type<Record<string, unknown>>().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true })
})

const tracksTable = pgTable('tracks', {
  id: serial('id').primaryKey(),
  artwork: jsonb('artwork').$type<AssetFile | null>(),
  gallery: jsonb('gallery').$type<AssetFile[]>().notNull().default([]),
  content: jsonb('content').$type<Record<string, unknown> | null>()
})

const ddl = `
CREATE TABLE assets (
  id SERIAL PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  storage TEXT NOT NULL,
  file JSONB NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  expires_at TIMESTAMPTZ
);
CREATE TABLE tracks (
  id SERIAL PRIMARY KEY,
  artwork JSONB,
  gallery JSONB NOT NULL DEFAULT '[]'::jsonb,
  content JSONB
);
`

const schema = { assetsTable, sessionsTable, tracksTable }

const Session = defineModel({
  schema,
  table: 'sessionsTable'
})

const Asset = defineModel({ schema, table: 'assetsTable' })

const Track = defineModel({
  schema,
  table: 'tracksTable',
  assets: {
    'artwork': { storage: 'memory' },
    'gallery': { storage: 'memory' },
    'content.**.file': { storage: 'other' }
  }
})

const day = 24 * 60 * 60 * 1000
const hour = 60 * 60 * 1000

async function setupHarness(
  client: PGlite,
  { assets, ...adapterOptions }: Record<string, any> = {}
) {
  await client.exec('TRUNCATE assets, sessions, tracks RESTART IDENTITY')
  const app = new Application({
    config: {
      log: { errors: false },
      app: { keys: ['test-assets-key'] }
    }
  })
  const memory = new MemoryStorage(app, 'memory', {} as StorageConfig)
  const other = new MemoryStorage(app, 'other', {} as StorageConfig)
  app.addStorage(memory)
  app.addStorage(other)
  await app.setup()

  const adapter = createDrizzleAdapter(app, {
    models: { Session, Track, Asset },
    createDatabase: relations => drizzle({ client, relations }),
    assets: { model: Asset, ...assets },
    ...adapterOptions
  })
  // As `createUsers()` does, for the deletion of expired sessions:
  adapter.createSessionStore(Session)
  return { app, adapter, memory, other }
}

async function storeFile(
  storage: MemoryStorage,
  name: string,
  { ageMs = 0 } = {}
) {
  const file = AssetFile.create({ name, data: name })
  await storage.addFile(file, Buffer.from(name))
  if (ageMs > 0) {
    storage.lastModifiedByKey.set(file.key, new Date(Date.now() - ageMs))
  }
  return file
}

describe('DrizzleAdapter options, expired records, and asset maintenance', () => {
  let sharedClient: PGlite

  beforeAll(async () => {
    sharedClient = await PGlite.create()
    await sharedClient.exec(ddl)
  })

  afterAll(async () => {
    await sharedClient.close()
  })

  describe('options validation', () => {
    function createTestAdapter({
      assets,
      ...options
    }: Record<string, any> = {}) {
      const app = new Application({ config: { log: false } })
      app.addStorage(new MemoryStorage(app, 'memory', {} as StorageConfig))
      app.addStorage(new MemoryStorage(app, 'other', {} as StorageConfig))
      return createDrizzleAdapter(app, {
        models: { Session, Track, Asset },
        createDatabase: () => ({}) as any,
        assets: { model: Asset, ...assets },
        ...options
      })
    }

    it('throws with a hint when `assets` is configured without an Asset model', () => {
      const app = new Application({ config: { log: false } })
      expect(() =>
        createDrizzleAdapter(app, {
          models: { Track },
          createDatabase: () => ({}) as any,
          assets: { deleteUnusedAfter: '1h' }
        })
      ).toThrow(
        "No model 'Asset': add one, or set `assets.model` in `createDrizzleAdapter()`."
      )
    })

    it('defaults assets to the Asset model and lets explicit assets.model win', async () => {
      const altAssetsTable = pgTable('alt_assets', {
        id: serial('id').primaryKey(),
        key: text('key').notNull().unique(),
        storage: text('storage').notNull(),
        file: jsonb('file').$type<AssetFile>().notNull(),
        count: integer('count').notNull().default(0),
        createdAt: timestamp('created_at', { withTimezone: true })
          .notNull()
          .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
          .notNull()
          .defaultNow()
      })
      const altSchema = { ...schema, altAssetsTable }
      const AltTrack = defineModel({
        schema: altSchema,
        table: 'tracksTable',
        assets: { artwork: { storage: 'memory' } }
      })
      const DefaultAsset = defineModel({
        schema: altSchema,
        table: 'assetsTable'
      })
      const AltAsset = defineModel({
        schema: altSchema,
        table: 'altAssetsTable'
      })
      const client = new PGlite()
      await client.exec(
        ddl +
        `
          CREATE TABLE alt_assets (
            id SERIAL PRIMARY KEY,
            key TEXT NOT NULL UNIQUE,
            storage TEXT NOT NULL,
            file JSONB NOT NULL,
            count INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          `
      )
      try {
        // Default found when `assets` omits `model`:
        const app1 = new Application({ config: { log: false } })
        app1.addStorage(new MemoryStorage(app1, 'memory', {} as StorageConfig))
        app1.addStorage(new MemoryStorage(app1, 'other', {} as StorageConfig))
        await app1.setup()
        const defaultAdapter = createDrizzleAdapter(app1, {
          models: { Track, Asset },
          createDatabase: relations => drizzle({ client, relations }),
          assets: { deleteUnusedAfter: '1h' },
          deleteExpiredRecordsEvery: false
        })
        const file1 = AssetFile.create({ name: 'default.txt', data: 'a' })
        await defaultAdapter.assets!.createAssets(defaultAdapter.db, 'memory', [
          file1
        ])
        expect(await defaultAdapter.db.select().from(assetsTable)).toHaveLength(
          1
        )

        // Default also found when `assets` option is omitted altogether:
        const app2 = new Application({ config: { log: false } })
        app2.addStorage(new MemoryStorage(app2, 'memory', {} as StorageConfig))
        app2.addStorage(new MemoryStorage(app2, 'other', {} as StorageConfig))
        await app2.setup()
        const implicitAdapter = createDrizzleAdapter(app2, {
          models: { Track, Asset },
          createDatabase: relations => drizzle({ client, relations }),
          deleteExpiredRecordsEvery: false
        })
        expect(implicitAdapter.assets).not.toBeNull()

        // Explicit `assets.model` wins over `Asset`:
        await client.exec('TRUNCATE TABLE assets RESTART IDENTITY')
        const app3 = new Application({ config: { log: false } })
        app3.addStorage(new MemoryStorage(app3, 'memory', {} as StorageConfig))
        app3.addStorage(new MemoryStorage(app3, 'other', {} as StorageConfig))
        await app3.setup()
        const explicitAdapter = createDrizzleAdapter(app3, {
          models: { Track: AltTrack, Asset: DefaultAsset, AltAsset },
          createDatabase: relations => drizzle({ client, relations }),
          assets: { model: AltAsset, deleteUnusedAfter: '1h' },
          deleteExpiredRecordsEvery: false
        })
        const file2 = AssetFile.create({ name: 'explicit.txt', data: 'b' })
        await explicitAdapter.assets!.createAssets(
          explicitAdapter.db,
          'memory',
          [file2]
        )
        expect(
          await explicitAdapter.db.select().from(altAssetsTable)
        ).toHaveLength(1)
        expect(
          await explicitAdapter.db.select().from(assetsTable)
        ).toHaveLength(0)
      } finally {
        await client.close()
      }
    })

    it('rejects unknown asset options', () => {
      expect(() =>
        createTestAdapter({ assets: { cleanupTimeThreshold: '100y' } })
      ).toThrow(`Unknown asset option: 'assets.cleanupTimeThreshold'.`)
    })

    it('accepts false and valid durations for asset options', () => {
      for (const assets of [
        { deleteUnusedAfter: '0s', deleteUnsavedAfter: false },
        { deleteUnusedAfter: false, deleteUnsavedAfter: '1ms' }
      ]) {
        expect(() => createTestAdapter({ assets })).not.toThrow()
      }
    })

    it.each([
      ['deleteUnusedAfter', null, 'null'],
      ['deleteUnusedAfter', '', `''`],
      ['deleteUnusedAfter', 'soon', `'soon'`],
      ['deleteUnusedAfter', -1, '-1'],
      ['deleteUnusedAfter', true, 'true'],
      ['deleteUnsavedAfter', 0, '0'],
      ['deleteUnsavedAfter', '0s', `'0s'`]
    ])('rejects assets.%s: %o', (key, value, formatted) => {
      expect(() => createTestAdapter({ assets: { [key]: value } })).toThrow(
        `Invalid duration for 'assets.${key}': ${formatted}. Use a duration${
          key === 'deleteUnsavedAfter' ? ' above 0' : ''
        }, or \`false\` to keep the assets.`
      )
    })

    it.each([
      [0, '0'],
      [null, 'null'],
      ['soon', `'soon'`],
      ['25d', `'25d'`],
      ['30d', `'30d'`],
      [Infinity, 'Infinity']
    ])('rejects deleteExpiredRecordsEvery: %o', (value, formatted) => {
      expect(() =>
        createTestAdapter({ deleteExpiredRecordsEvery: value })
      ).toThrow(
        `Invalid duration for 'deleteExpiredRecordsEvery': ${formatted}. ` +
        'Use a duration up to 24 days, or `false` to turn it off.'
      )
    })

    it('accepts deleteExpiredRecordsEvery up to 24 days and false', () => {
      expect(() =>
        createTestAdapter({ deleteExpiredRecordsEvery: '24d' })
      ).not.toThrow()
      expect(() =>
        createTestAdapter({ deleteExpiredRecordsEvery: false })
      ).not.toThrow()
    })
  })

  describe('expired records and timers', () => {
    it('deletes expired sessions and unused assets via deleteExpiredRecords()', async () => {
      const { adapter, memory } = await setupHarness(sharedClient, {
        deleteExpiredRecordsEvery: false
      })
      await adapter.db.insert(sessionsTable).values([
        {
          id: 'expired',
          value: { userId: 1 },
          expiresAt: new Date(Date.now() - hour)
        },
        {
          id: 'active',
          value: { userId: 2 },
          expiresAt: new Date(Date.now() + hour)
        }
      ])

      const file = await storeFile(memory, 'expired-unused.txt')
      await adapter.assets!.createAssets(adapter.db, 'memory', [file])
      await adapter.db
        .update(assetsTable)
        .set({
          createdAt: new Date(Date.now() - 3 * day),
          updatedAt: new Date(Date.now() - 2 * day)
        })
        .where(eq(assetsTable.key, file.key))

      await adapter.deleteExpiredRecords()

      const remainingSessions = await adapter.db.select().from(sessionsTable)
      expect(remainingSessions.map((row: any) => row.id)).toEqual(['active'])
      expect(await adapter.assets!.getCount(adapter.db, file.key)).toBeNull()
      expect(memory.dataByKey.has(file.key)).toBe(false)
    })

    it('deletes the expired sessions of the models of session stores', async () => {
      await sharedClient.exec(
        'TRUNCATE assets, sessions, tracks RESTART IDENTITY'
      )
      const app = new Application({
        config: {
          log: { errors: false },
          app: { keys: ['test-custom-session-key'] }
        }
      })
      app.addStorage(new MemoryStorage(app, 'memory', {} as StorageConfig))
      app.addStorage(new MemoryStorage(app, 'other', {} as StorageConfig))
      await app.setup()

      const AuthSession = defineModel({ schema, table: 'sessionsTable' })
      const adapter = createDrizzleAdapter(app, {
        models: { AuthSession, Track },
        createDatabase: relations =>
          drizzle({ client: sharedClient, relations }),
        deleteExpiredRecordsEvery: false
      })
      adapter.createSessionStore(AuthSession)
      await adapter.db.insert(sessionsTable).values([
        {
          id: 'old',
          value: { userId: 1 },
          expiresAt: new Date(Date.now() - hour)
        },
        {
          id: 'fresh',
          value: { userId: 2 },
          expiresAt: new Date(Date.now() + hour)
        }
      ])

      await adapter.deleteExpiredRecords()
      const remaining = await adapter.db.select().from(sessionsTable)
      expect(remaining.map((row: any) => row.id)).toEqual(['fresh'])
    })

    it('runs each cleanup on its own and throws AggregateError on failures', async () => {
      const { app, adapter, memory } = await setupHarness(sharedClient, {
        deleteExpiredRecordsEvery: false
      })
      await adapter.db.insert(sessionsTable).values({
        id: 'expired',
        value: { userId: 1 },
        expiresAt: new Date(Date.now() - hour)
      })
      const file = await storeFile(memory, 'still-deleted.txt')
      await adapter.assets!.createAssets(adapter.db, 'memory', [file])
      await adapter.db
        .update(assetsTable)
        .set({
          createdAt: new Date(Date.now() - 3 * day),
          updatedAt: new Date(Date.now() - 2 * day)
        })
        .where(eq(assetsTable.key, file.key))

      // Break the sessions table so session cleanup fails, while asset
      // cleanup still runs:
      await sharedClient.exec('DROP TABLE sessions')
      try {
        const onError = vi.fn()
        app.on('error', onError)
        await expect(adapter.deleteExpiredRecords()).rejects.toMatchObject({
          name: 'AggregateError',
          message: 'Unable to delete all expired records.'
        })
        expect(onError).not.toHaveBeenCalled()
        expect(await adapter.assets!.getCount(adapter.db, file.key)).toBeNull()
      } finally {
        await sharedClient.exec(`
          CREATE TABLE sessions (
            id TEXT PRIMARY KEY,
            value JSONB NOT NULL,
            expires_at TIMESTAMPTZ
          );
        `)
      }
    })

    it('runs deleteExpiredRecords() on after:start interval and stops on before:stop', async () => {
      const { app, adapter } = await setupHarness(sharedClient, {
        deleteExpiredRecordsEvery: '10m'
      })
      await adapter.db.insert(sessionsTable).values({
        id: 'expired-1',
        value: { userId: 1 },
        expiresAt: new Date(Date.now() - hour)
      })
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      try {
        await app.start()
        await vi.advanceTimersByTimeAsync(10 * 60 * 1000 - 1)
        expect(await adapter.db.select().from(sessionsTable)).toHaveLength(1)
        await vi.advanceTimersByTimeAsync(1)
        expect(await adapter.db.select().from(sessionsTable)).toHaveLength(0)

        // Emit `before:stop` before `after:stop` to prove the timer is cleared
        // before teardown closes the database:
        await adapter.db.insert(sessionsTable).values({
          id: 'expired-2',
          value: { userId: 2 },
          expiresAt: new Date(Date.now() - hour)
        })
        await app.emit('before:stop')
        await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
        expect(await adapter.db.select().from(sessionsTable)).toHaveLength(1)
        await app.stop()
      } finally {
        vi.useRealTimers()
      }
    })

    it('emits timer errors on app and skips timer when deleteExpiredRecordsEvery is false', async () => {
      const { app, adapter } = await setupHarness(sharedClient, {
        deleteExpiredRecordsEvery: '10m'
      })
      const failure = new Error('Cleanup failed')
      const spy = vi
        .spyOn(adapter, 'deleteExpiredRecords')
        .mockRejectedValue(failure)
      const onError = vi.fn()
      app.on('error', onError)
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      try {
        await app.start()
        await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
        await app.stop()
        expect(onError).toHaveBeenCalledExactlyOnceWith(failure)
      } finally {
        vi.useRealTimers()
        spy.mockRestore()
      }

      const disabled = await setupHarness(sharedClient, {
        deleteExpiredRecordsEvery: false
      })
      const disabledSpy = vi.spyOn(disabled.adapter, 'deleteExpiredRecords')
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      try {
        await disabled.app.start()
        await vi.advanceTimersByTimeAsync(hour * 2)
        await disabled.app.stop()
        expect(disabledSpy).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
        disabledSpy.mockRestore()
      }
    })
  })

  describe('getAssetReferences() and recountAssets()', () => {
    it('finds references across single, array, and nested wildcard paths with filters', async () => {
      const { adapter, memory, other } = await setupHarness(sharedClient, {
        deleteExpiredRecordsEvery: false
      })
      const cover = await storeFile(memory, 'cover.jpg')
      const slide = await storeFile(memory, 'quoted."x\\y')
      const nested = await storeFile(other, 'nested.pdf')

      const [track] = await adapter.db
        .insert(tracksTable)
        .values({
          artwork: cover,
          gallery: [slide],
          content: { blocks: [{ file: nested }] }
        })
        .returning()

      const allRefs = await adapter.getAssetReferences()
      expect(allRefs).toHaveLength(3)
      expect(allRefs.map(ref => [ref.key, ref.storage, ref.id])).toEqual(
        expect.arrayContaining([
          [cover.key, 'memory', track.id],
          [slide.key, 'memory', track.id],
          [nested.key, 'other', track.id]
        ])
      )

      const byStorage = await adapter.getAssetReferences({ storage: 'other' })
      expect(byStorage.map(ref => ref.key)).toEqual([nested.key])

      const byEscapedKey = await adapter.getAssetReferences({
        keys: [slide.key]
      })
      expect(byEscapedKey).toHaveLength(1)
      expect(byEscapedKey[0].key).toBe(slide.key)

      await expect(
        adapter.getAssetReferences({ models: ['Unknown'] })
      ).rejects.toThrow(`Unknown model: 'Unknown'.`)
    })

    it('recounts wrong counts, supports dryRun, creates missing assets, and reports lost files', async () => {
      const { adapter, memory } = await setupHarness(sharedClient, {
        deleteExpiredRecordsEvery: false
      })
      const under = await storeFile(memory, 'under.jpg')
      const over = await storeFile(memory, 'over.jpg')
      const missingFile = await storeFile(memory, 'missing.jpg')
      const lostFile = await storeFile(memory, 'lost.jpg')
      memory.dataByKey.delete(lostFile.key)

      await adapter.assets!.createAssets(adapter.db, 'memory', [under, over])
      await adapter.db
        .update(assetsTable)
        .set({ count: 3 })
        .where(eq(assetsTable.key, over.key))

      await adapter.db.insert(tracksTable).values([
        { artwork: under, gallery: [missingFile] },
        { artwork: under, gallery: [lostFile] }
      ])

      const dry = await adapter.recountAssets({ dryRun: true })
      expect(dry.changed.map(c => [c.asset.key, c.count])).toEqual(
        expect.arrayContaining([
          [under.key, 2],
          [over.key, 0]
        ])
      )
      expect(dry.missing.map(m => m.key)).toEqual([missingFile.key])
      expect(dry.lost.map(l => l.key)).toEqual([lostFile.key])
      expect(await adapter.assets!.getCount(adapter.db, under.key)).toBe(0)
      expect(
        await adapter.assets!.getCount(adapter.db, missingFile.key)
      ).toBeNull()

      const actual = await adapter.recountAssets()
      expect(actual.changed).toHaveLength(2)
      expect(actual.missing).toHaveLength(1)
      expect(actual.lost).toHaveLength(1)
      expect(await adapter.assets!.getCount(adapter.db, under.key)).toBe(2)
      expect(await adapter.assets!.getCount(adapter.db, over.key)).toBe(0)
      expect(
        await adapter.assets!.getCount(adapter.db, missingFile.key)
      ).toBe(1)
      expect(
        await adapter.assets!.getCount(adapter.db, lostFile.key)
      ).toBeNull()

      const second = await adapter.recountAssets()
      expect(second.changed).toEqual([])
      expect(second.missing).toEqual([])
      expect(second.lost).toHaveLength(1)
    })
  })

  describe('releaseUnusedAssets()', () => {
    it('respects deleteUnusedAfter vs deleteUnsavedAfter and false durations', async () => {
      const { adapter, memory } = await setupHarness(sharedClient, {
        deleteExpiredRecordsEvery: false,
        assets: { deleteUnusedAfter: false, deleteUnsavedAfter: '24h' }
      })
      const unused = await storeFile(memory, 'unused.txt')
      const unsaved = await storeFile(memory, 'unsaved.txt')
      const used = await storeFile(memory, 'used.txt')

      await adapter.assets!.createAssets(adapter.db, 'memory', [
        unused,
        unsaved,
        used
      ])
      await adapter.db
        .update(assetsTable)
        .set({
          createdAt: new Date(Date.now() - 3 * day),
          updatedAt: new Date(Date.now() - 2 * day)
        })
        .where(eq(assetsTable.key, unused.key))
      const unsavedTime = new Date(Date.now() - 2 * day)
      await adapter.db
        .update(assetsTable)
        .set({ createdAt: unsavedTime, updatedAt: unsavedTime })
        .where(eq(assetsTable.key, unsaved.key))
      await adapter.db
        .update(assetsTable)
        .set({ count: 1 })
        .where(eq(assetsTable.key, used.key))

      // Only `unsaved` matches (`deleteUnusedAfter: false`):
      const released1 = await adapter.releaseUnusedAssets()
      expect(released1.map(a => a.key)).toEqual([unsaved.key])
      expect(memory.dataByKey.has(unsaved.key)).toBe(false)
      expect(memory.dataByKey.has(unused.key)).toBe(true)

      // Explicit `olderThan: 0` releases `unused`, keeps `used`:
      const released2 = await adapter.releaseUnusedAssets({ olderThan: 0 })
      expect(released2.map(a => a.key)).toEqual([unused.key])
      expect(memory.dataByKey.has(unused.key)).toBe(false)
      expect(memory.dataByKey.has(used.key)).toBe(true)

      // Explicit `olderThan: false` releases nothing:
      expect(await adapter.releaseUnusedAssets({ olderThan: false })).toEqual(
        []
      )
    })

    it('corrects count instead of deleting when a count-0 asset is still referenced', async () => {
      const { app, adapter, memory } = await setupHarness(sharedClient, {
        deleteExpiredRecordsEvery: false
      })
      const warn = vi.spyOn(app.logger, 'warn').mockImplementation(() => {})
      try {
        const referenced = await storeFile(memory, 'still-referenced.txt')
        await adapter.assets!.createAssets(adapter.db, 'memory', [referenced])
        await adapter.db.insert(tracksTable).values({ artwork: referenced })

        const released = await adapter.releaseUnusedAssets({ olderThan: 0 })
        expect(released).toEqual([])
        expect(
          await adapter.assets!.getCount(adapter.db, referenced.key)
        ).toBe(1)
        expect(memory.dataByKey.has(referenced.key)).toBe(true)
        expect(warn).toHaveBeenCalledTimes(1)
      } finally {
        warn.mockRestore()
      }
    })

    it('rejects invalid olderThan and emits removeFile errors while still deleting the row', async () => {
      const { app, adapter, memory } = await setupHarness(sharedClient, {
        deleteExpiredRecordsEvery: false
      })
      await expect(
        adapter.releaseUnusedAssets({ olderThan: 'soon' })
      ).rejects.toThrow(
        `Invalid duration for 'olderThan': 'soon'. Use a duration, or ` +
        '`false` to keep the assets.'
      )

      const stuck = await storeFile(memory, 'stuck.txt')
      await adapter.assets!.createAssets(adapter.db, 'memory', [stuck])
      const err = new Error('Storage is read-only')
      const removeSpy = vi.spyOn(memory, 'removeFile').mockRejectedValue(err)
      const onError = vi.fn()
      app.on('error', onError)
      try {
        const released = await adapter.releaseUnusedAssets({ olderThan: 0 })
        expect(released).toHaveLength(1)
        expect(released[0].key).toBe(stuck.key)
        expect(released[0].error).toBe(err)
        expect(onError).toHaveBeenCalledWith(err)
        expect(
          await adapter.assets!.getCount(adapter.db, stuck.key)
        ).toBeNull()
      } finally {
        removeSpy.mockRestore()
      }
    })
  })

  describe('findOrphanedFiles()', () => {
    it('finds old orphaned Dito-generated files, filters by storage, and removes them', async () => {
      const { adapter, memory, other } = await setupHarness(sharedClient, {
        deleteExpiredRecordsEvery: false
      })
      const orphaned = await storeFile(memory, 'orphaned.txt', {
        ageMs: 2 * day
      })
      const recent = await storeFile(memory, 'recent.txt')
      const referenced = await storeFile(memory, 'referenced.txt', {
        ageMs: 2 * day
      })
      await adapter.db.insert(tracksTable).values({ artwork: referenced })

      const tracked = await storeFile(memory, 'tracked.txt', {
        ageMs: 2 * day
      })
      await adapter.assets!.createAssets(adapter.db, 'memory', [tracked])

      // Non-generated key should be ignored:
      memory.dataByKey.set('backups/dump.sql', Buffer.from(''))
      memory.lastModifiedByKey.set(
        'backups/dump.sql',
        new Date(Date.now() - 2 * day)
      )

      const otherOrphan = await storeFile(other, 'other-orphan.txt', {
        ageMs: 2 * day
      })

      const foundMemory = await adapter.findOrphanedFiles({
        storages: ['memory']
      })
      expect(foundMemory).toEqual([
        {
          storage: 'memory',
          key: orphaned.key,
          lastModified: memory.lastModifiedByKey.get(orphaned.key)
        }
      ])

      const foundAll = await adapter.findOrphanedFiles()
      expect(foundAll.map(f => f.key)).toEqual([
        orphaned.key,
        otherOrphan.key
      ])

      const removed = await adapter.findOrphanedFiles({
        storages: ['memory'],
        remove: true
      })
      expect(removed).toEqual(foundMemory)
      expect(memory.dataByKey.has(orphaned.key)).toBe(false)
      expect(memory.dataByKey.has('backups/dump.sql')).toBe(true)
      expect(memory.dataByKey.has(recent.key)).toBe(true)
      expect(memory.dataByKey.has(referenced.key)).toBe(true)
      expect(memory.dataByKey.has(tracked.key)).toBe(true)

      const withZeroAge = await adapter.findOrphanedFiles({
        storages: ['memory'],
        olderThan: 0
      })
      expect(withZeroAge.map(f => f.key)).toEqual([recent.key])
    })

    it('reports removeFile errors and rejects invalid durations or storages', async () => {
      const { app, adapter, memory } = await setupHarness(sharedClient, {
        deleteExpiredRecordsEvery: false
      })
      await expect(
        adapter.findOrphanedFiles({ olderThan: 'soon' })
      ).rejects.toThrow(
        `Invalid duration for 'olderThan': 'soon'. Use a duration.`
      )

      await expect(
        adapter.findOrphanedFiles({ storages: ['unknown'] })
      ).rejects.toThrow(`Unknown storage: 'unknown'.`)

      class UnlistedStorage extends Storage {}
      app.addStorage(
        new UnlistedStorage(app, 'unlisted', {} as StorageConfig)
      )
      await expect(
        adapter.findOrphanedFiles({ storages: ['unlisted'] })
      ).rejects.toThrow(`Unable to list the files of storage 'unlisted'.`)

      const stuck = await storeFile(memory, 'stuck-orphan.txt', {
        ageMs: 2 * day
      })
      const err = new Error('Storage is read-only')
      const removeSpy = vi.spyOn(memory, 'removeFile').mockRejectedValue(err)
      const onError = vi.fn()
      app.on('error', onError)
      try {
        const files = await adapter.findOrphanedFiles({
          storages: ['memory'],
          remove: true
        })
        expect(files.find(f => f.key === stuck.key)?.error).toBe(err)
        expect(onError).toHaveBeenCalledWith(err)
      } finally {
        removeSpy.mockRestore()
      }
    })
  })

  describe('asset reference counting during saves', () => {
    it('tracks array assets, verifies their signatures, and agrees with recountAssets()', async () => {
      const { adapter, memory } = await setupHarness(sharedClient, {
        deleteExpiredRecordsEvery: false
      })
      const first = await storeFile(memory, 'first.png')
      const second = await storeFile(memory, 'second.png')
      await adapter.assets!.createAssets(adapter.db, 'memory', [first, second])

      const signedFirst = { ...first }
      const signedSecond = { ...second }
      memory.signAssetFile(signedFirst)
      memory.signAssetFile(signedSecond)

      // Forged signature inside an array asset field must be rejected:
      await expect(
        insertRecord(adapter, adapter.db, Track, {
          gallery: [{ ...signedFirst, key: 'tampered.png' }]
        })
      ).rejects.toThrow(`Invalid asset signature for file 'first.png'`)

      const savedId = await insertRecord(adapter, adapter.db, Track, {
        gallery: [signedFirst, signedSecond]
      })
      expect(await adapter.assets!.getCount(adapter.db, first.key)).toBe(1)
      expect(await adapter.assets!.getCount(adapter.db, second.key)).toBe(1)
      expect(await adapter.recountAssets({ dryRun: true })).toEqual({
        changed: [],
        missing: [],
        lost: []
      })

      // Removing one entry from the array decrements only that file's count:
      await patchRecord(adapter, adapter.db, Track, savedId, {
        gallery: [signedFirst]
      })
      expect(await adapter.assets!.getCount(adapter.db, first.key)).toBe(1)
      expect(await adapter.assets!.getCount(adapter.db, second.key)).toBe(0)
      expect(await adapter.recountAssets({ dryRun: true })).toEqual({
        changed: [],
        missing: [],
        lost: []
      })

      const released = await adapter.releaseUnusedAssets({ olderThan: 0 })
      expect(released.map(asset => asset.key)).toEqual([second.key])
      expect(memory.dataByKey.has(first.key)).toBe(true)
      expect(memory.dataByKey.has(second.key)).toBe(false)
    })

    it('counts repeated references to the same asset across fields and array entries', async () => {
      const { adapter, memory } = await setupHarness(sharedClient, {
        deleteExpiredRecordsEvery: false
      })
      const shared = await storeFile(memory, 'shared.png')
      await adapter.assets!.createAssets(adapter.db, 'memory', [shared])
      const signed = { ...shared }
      memory.signAssetFile(signed)

      const savedId = await insertRecord(adapter, adapter.db, Track, {
        artwork: signed,
        gallery: [signed, signed]
      })
      expect(await adapter.assets!.getCount(adapter.db, shared.key)).toBe(3)
      expect(await adapter.recountAssets({ dryRun: true })).toEqual({
        changed: [],
        missing: [],
        lost: []
      })

      // Drop one reference (`artwork`):
      await patchRecord(adapter, adapter.db, Track, savedId, {
        artwork: null
      })
      expect(await adapter.assets!.getCount(adapter.db, shared.key)).toBe(2)
      expect(await adapter.recountAssets({ dryRun: true })).toEqual({
        changed: [],
        missing: [],
        lost: []
      })

      // Drop one of the two array references:
      await patchRecord(adapter, adapter.db, Track, savedId, {
        gallery: [signed]
      })
      expect(await adapter.assets!.getCount(adapter.db, shared.key)).toBe(1)

      // Deleting the record drops the final reference so release removes it:
      await deleteRecord(adapter, adapter.db, Track, savedId)
      expect(await adapter.assets!.getCount(adapter.db, shared.key)).toBe(0)
      const released = await adapter.releaseUnusedAssets({ olderThan: 0 })
      expect(released.map(asset => asset.key)).toEqual([shared.key])
    })

    it('refuses saves that reference an already released asset and rolls back', async () => {
      const { adapter, memory } = await setupHarness(sharedClient, {
        deleteExpiredRecordsEvery: false
      })
      const file = await storeFile(memory, 'expired-upload.png')
      await adapter.assets!.createAssets(adapter.db, 'memory', [file])
      const signed = { ...file }
      memory.signAssetFile(signed)

      // Asset expires and is released while the form is still open:
      await adapter.releaseUnusedAssets({ olderThan: 0 })
      expect(memory.dataByKey.has(file.key)).toBe(false)

      await expect(
        adapter.db.transaction(tx =>
          insertRecord(adapter, tx, Track, { artwork: signed })
        )
      ).rejects.toThrow(AssetError)
      await expect(
        adapter.db.transaction(tx =>
          insertRecord(adapter, tx, Track, { artwork: signed })
        )
      ).rejects.toThrow(
        `Unable to reference released asset: '${file.name}' ('${file.key}')`
      )
      expect(await adapter.db.select().from(tracksTable)).toEqual([])
    })

    it('strips signature inside createAssets() without mutating caller files', async () => {
      const { adapter, memory } = await setupHarness(sharedClient, {
        deleteExpiredRecordsEvery: false
      })
      const file = await storeFile(memory, 'signed.png')
      memory.signAssetFile(file)
      const originalSignature = file.signature
      await adapter.assets!.createAssets(adapter.db, 'memory', [file])

      expect(file.signature).toBe(originalSignature)
      const [row] = await adapter.db
        .select()
        .from(assetsTable)
        .where(eq(assetsTable.key, file.key))
      expect(row.file.signature).toBeUndefined()
    })

    it('accepts unsigned stored asset objects when fromClient is false, while rejecting them from clients', async () => {
      const { adapter, memory } = await setupHarness(sharedClient, {
        deleteExpiredRecordsEvery: false
      })
      const file = await storeFile(memory, 'cloned.png')
      await adapter.assets!.createAssets(adapter.db, 'memory', [file])
      const signed = { ...file }
      memory.signAssetFile(signed)

      const firstId = await insertRecord(adapter, adapter.db, Track, {
        artwork: signed
      })
      const [stored] = await adapter.db
        .select()
        .from(tracksTable)
        .where(eq(tracksTable.id, firstId))
      expect(stored.artwork?.signature).toBeUndefined()

      // Client saves (fromClient: true) still require a valid signature:
      await expect(
        insertRecord(adapter, adapter.db, Track, {
          artwork: stored.artwork
        })
      ).rejects.toThrow(AssetError)
      await expect(
        patchRecord(adapter, adapter.db, Track, firstId, {
          artwork: stored.artwork
        })
      ).rejects.toThrow(AssetError)

      // Server saves (fromClient: false) trust already-stored asset objects
      // and update asset reference counts:
      const clonedId = await insertRecord(
        adapter,
        adapter.db,
        Track,
        { artwork: stored.artwork },
        { fromClient: false }
      )
      expect(await adapter.assets!.getCount(adapter.db, file.key)).toBe(2)

      await patchRecord(
        adapter,
        adapter.db,
        Track,
        clonedId,
        { gallery: [stored.artwork] },
        { fromClient: false }
      )
      expect(await adapter.assets!.getCount(adapter.db, file.key)).toBe(3)
    })
  })

  describe('getAssetConfig(), findOrphanedFiles(), and addForeignAssets() edge cases', () => {
    it('returns model and normalized DB asset configs, supports wildcards, and validates paths', async () => {
      const snakeTable = pgTable('media_items', {
        id: serial('id').primaryKey(),
        coverImage: jsonb('cover_image'),
        extraData: jsonb('extra_data')
      })
      const nestedSchema = { snakeTable }
      const MediaItem = defineModel({
        schema: nestedSchema,
        table: 'snakeTable',
        assets: {
          'coverImage': { storage: 'memory' },
          '**/file': { storage: 'memory' }
        }
      })
      const PlainItem = defineModel({
        schema: nestedSchema,
        table: 'snakeTable'
      })
      const app = new Application({ config: { log: false } })
      app.addStorage(new MemoryStorage(app, 'memory', {} as StorageConfig))
      const adapter = createDrizzleAdapter(app, {
        models: { MediaItem, PlainItem },
        createDatabase: () => ({}) as any,
        deleteExpiredRecordsEvery: false
      })

      expect(adapter.getAssetConfig()).toEqual({
        MediaItem: {
          'coverImage': { coverImage: { storage: 'memory' } },
          '**': { '**/file': { storage: 'memory' } }
        }
      })
      expect(
        adapter.getAssetConfig({
          models: ['MediaItem'],
          normalizeDbNames: true
        })
      ).toEqual({
        media_items: {
          'cover_image': { cover_image: { storage: 'memory' } },
          '**': { '**/file': { storage: 'memory' } }
        }
      })
      expect(() => adapter.getAssetConfig({ models: ['Missing'] })).toThrow(
        `Unknown model: 'Missing'.`
      )

      // Without an assets model, findOrphanedFiles() returns [] and
      // AppAdapter helpers handle unknown models and missing asset tables:
      expect(await adapter.findOrphanedFiles()).toEqual([])
      const appAdapter = getAdapter(app, 'drizzle')!
      expect(appAdapter.getTableName!('Missing')).toBe('Missing')
      expect(await appAdapter.getAssetKeys!()).toBeNull()

      // Nested relation asset path is rejected:
      const relSchema = {
        parent: pgTable('rel_parent', { id: serial('id').primaryKey() }),
        child: pgTable('rel_child', {
          id: serial('id').primaryKey(),
          parentId: integer('parent_id')
        })
      }
      const ChildItem = defineModel({
        schema: relSchema,
        table: 'child'
      })
      const RelationItem = defineModel({
        schema: relSchema,
        table: 'parent',
        relations: r => ({
          children: r.many.child({
            from: r.parent.id,
            to: r.child.parentId
          })
        }),
        assets: {
          'children/file': { storage: 'memory' }
        }
      })
      const relAdapter = createDrizzleAdapter(
        new Application({
          config: {
            log: false,
            storages: { memory: { type: 'disk', path: '/tmp/dito-unused' } }
          }
        }),
        {
          models: { RelationItem, ChildItem },
          createDatabase: () => ({}) as any,
          deleteExpiredRecordsEvery: false
        }
      )
      expect(() => relAdapter.getAssetConfig()).toThrow(
        'Assets on nested relations are not supported'
      )
    })

    it('handles empty files, unknown source storage, and released own-storage URLs in addForeignAssets()', async () => {
      const { adapter, memory } = await setupHarness(sharedClient, {
        deleteExpiredRecordsEvery: false
      })
      expect(
        await addForeignAssets(adapter, memory, [], adapter.db)
      ).toEqual([])

      // Asset stored in an unknown storage name throws AssetError:
      const phantomFile = AssetFile.create({ name: 'ghost.png', data: 'g' })
      await adapter.db.insert(assetsTable).values({
        key: phantomFile.key,
        storage: 'vanished',
        file: phantomFile,
        count: 1
      })
      await expect(
        addForeignAssets(adapter, memory, [phantomFile], adapter.db)
      ).rejects.toThrow(`Unknown storage: 'vanished'.`)

      // Released asset pointing at this storage's own URL is skipped cleanly:
      const releasedKey = memory.getUniqueKey('released.png')
      const releasedFile = {
        key: releasedKey,
        name: 'released.png',
        type: 'image/png',
        size: 1,
        url: ''
      } as AssetFile
      releasedFile.url = memory.getFileUrl(releasedFile)
      expect(
        await addForeignAssets(adapter, memory, [releasedFile], adapter.db)
      ).toEqual([])

      // Empty createAssets(), empty keys, unknown model, explicit transaction,
      // and root wildcard asset references:
      await adapter.assets!.createAssets(adapter.db, 'memory', [])
      expect(await adapter.getAssetReferences({ keys: [] })).toEqual([])
      await expect(
        adapter.getAssetReferences({ models: ['Missing'] })
      ).rejects.toThrow(`Unknown model: 'Missing'.`)
      await adapter.db.transaction(async tx => {
        await adapter.releaseUnusedAssets({ transaction: tx })
        const recount = await adapter.recountAssets({
          dryRun: true,
          transaction: tx
        })
        expect(recount.missing).toEqual([])
      })

      const WildcardTrack = defineModel({
        schema,
        table: 'tracksTable',
        assets: { '**/file': { storage: 'memory' } }
      })
      const wildApp = new Application({ config: { log: false } })
      wildApp.addStorage(
        new MemoryStorage(wildApp, 'memory', {} as StorageConfig)
      )
      const wildAdapter = createDrizzleAdapter(wildApp, {
        models: { WildcardTrack },
        createDatabase: relations =>
          drizzle({ client: sharedClient, relations }),
        deleteExpiredRecordsEvery: false
      })
      expect(await wildAdapter.getAssetReferences()).toEqual([])
      expect(await wildAdapter.getAssetReferences({ keys: [] })).toEqual([])
    })
  })
})
