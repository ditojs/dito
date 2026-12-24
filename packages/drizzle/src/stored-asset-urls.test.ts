import { eq, sql } from 'drizzle-orm'
import {
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp
} from './test/tables.ts'
import { isPlainObject } from '@ditojs/utils'
import {
  Application,
  AssetFile,
  Storage,
  type AssetFileObject,
  type StorageConfig
} from '@ditojs/app'
import { createApi, createHono } from '@ditojs/server'
import { createDrizzleAdapter, type DrizzleAdapter } from './adapter.ts'
import { formatDatabaseRow } from './assets.ts'
import { defineModelController } from './controller.ts'
import { defineModel } from './model.ts'
import { fetchRecord, fetchRecords } from './records.ts'
import { deleteRecord, insertRecord, patchRecord } from './save.ts'
import type { Model, Row } from './types.ts'
import { type TestClient, createTestClient, drizzle } from './test/database.ts'

class MemoryStorage extends Storage {
  dataByKey = new Map<string, Buffer>()
  baseUrl?: string

  constructor(
    app: Application,
    name: string,
    config: StorageConfig & { baseUrl?: string }
  ) {
    super(app, name, config)
    this.baseUrl = config.baseUrl
  }

  override _getFileUrl(file: Pick<AssetFileObject, 'key'>) {
    return this.baseUrl ? `${this.baseUrl}/${file.key}` : undefined
  }

  override async _addFile(file: AssetFile, data: Buffer) {
    this.dataByKey.set(file.key, Buffer.from(data))
  }

  override async _readFile(file: AssetFile) {
    return this.dataByKey.get(file.key)!
  }

  override async _listKeys() {
    return [...this.dataByKey.keys()]
  }
}

const assetsTable = pgTable('assets', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  storage: text('storage').notNull(),
  file: jsonb('file').$type<AssetFileObject>().notNull(),
  count: integer('count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
})

const albumsTable = pgTable('albums', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  cover: jsonb('cover').$type<Record<string, any> | null>(),
  content: jsonb('content').$type<Record<string, any> | null>(),
  privateFile: jsonb('private_file').$type<Record<string, any> | null>(),
  featuredTrackId: integer('featured_track_id')
})

const tracksTable = pgTable('tracks', {
  id: serial('id').primaryKey(),
  albumId: integer('album_id').notNull(),
  title: text('title').notNull(),
  artwork: jsonb('artwork').$type<Record<string, any> | null>()
})

const ddl = `
DROP TABLE IF EXISTS tracks;
DROP TABLE IF EXISTS albums;
DROP TABLE IF EXISTS assets;
CREATE TABLE assets (
  id SERIAL PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  storage TEXT NOT NULL,
  file JSONB NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE albums (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  cover JSONB,
  content JSONB,
  private_file JSONB,
  featured_track_id INTEGER
);
CREATE TABLE tracks (
  id SERIAL PRIMARY KEY,
  album_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  artwork JSONB
);
`

const schema = { assetsTable, albumsTable, tracksTable }

describe('Drizzle stored asset URLs', () => {
  let client: TestClient
  let adapter: DrizzleAdapter
  let hono: ReturnType<typeof createHono>
  let publicStorage: MemoryStorage
  let privateStorage: MemoryStorage
  let Asset: Model
  let Album: Model
  let queries: string[]
  let hookUrls: Record<string, (string | undefined)[]>

  const seedFile = async (storage: MemoryStorage, key: string) => {
    const file = await storage.addFile(
      { key, name: key, type: 'text/plain' },
      Buffer.from('bytes')
    )
    await adapter.createAssets(storage, [file], 0)
    const signed: Partial<AssetFileObject> = { ...file }
    storage.signAssetFile(signed)
    return signed as AssetFileObject
  }

  const legacyFile = (key: string, url = `https://stale.example/${key}`) => ({
    key,
    name: key,
    type: 'text/plain',
    size: 5,
    url
  })

  beforeAll(async () => {
    client = await createTestClient()
  })

  afterAll(async () => {
    await client.close()
  })

  beforeEach(async () => {
    await client.exec(ddl)
    queries = []
    hookUrls = {
      afterInsert: [],
      beforeUpdateStored: [],
      afterUpdate: [],
      beforeDelete: [],
      afterDelete: []
    }

    Asset = defineModel({ schema, table: 'assetsTable' })
    const Track = defineModel({
      schema,
      table: 'tracksTable',
      properties: {
        artworkUrl: {
          depends: ['artwork'],
          get: (row: Row) => row.artwork?.url ?? null
        }
      },
      assets: { artwork: { storage: 'public' } }
    })
    Album = defineModel({
      schema,
      table: 'albumsTable',
      properties: {
        coverUrl: {
          depends: ['cover'],
          get: (row: Row) => row.cover?.url ?? null
        },
        firstTrackUrl: {
          depends: ['tracks.artwork'],
          get: (row: Row) => row.tracks?.[0]?.artwork?.url ?? null
        }
      },
      relations: r => ({
        tracks: r.many.tracksTable({
          from: r.albumsTable.id,
          to: r.tracksTable.albumId
        }),
        featuredTrack: r.one.tracksTable({
          from: r.albumsTable.featuredTrackId,
          to: r.tracksTable.id
        })
      }),
      ownedRelations: ['tracks'],
      assets: {
        'cover': { storage: 'public' },
        'content.**.file': { storage: 'public' },
        'content.**.files': { storage: 'public' },
        'privateFile': { storage: 'private' }
      },
      hooks: {
        'after:insert'({ items }) {
          hookUrls.afterInsert.push(items[0].cover?.url)
        },
        'before:update'({ stored }) {
          hookUrls.beforeUpdateStored.push(stored![0].cover?.url)
        },
        'after:update'({ items }) {
          hookUrls.afterUpdate.push(items[0].cover?.url)
        },
        'before:delete'({ items }) {
          hookUrls.beforeDelete.push(items[0].cover?.url)
        },
        'after:delete'({ items }) {
          hookUrls.afterDelete.push(items[0].cover?.url)
        }
      }
    })

    adapter = createDrizzleAdapter({
      models: { Asset, Album, Track },
      database: relations =>
        drizzle({
          client,
          relations,
          logger: { logQuery: query => queries.push(query) }
        }),
      assets: { deleteUnusedAfter: 0, deleteUnsavedAfter: 1 },
      deleteExpiredRecordsEvery: false
    })
    const app = new Application({
      config: { log: false, app: { keys: ['test-secret'] } },
      adapters: { main: adapter }
    })
    publicStorage = new MemoryStorage(app, 'public', {
      public: true,
      baseUrl: 'https://cdn.example/files'
    } as StorageConfig & { baseUrl: string })
    privateStorage = new MemoryStorage(app, 'private', {
      public: false
    } as StorageConfig)
    app.addStorage(publicStorage)
    app.addStorage(privateStorage)
    await app.setup()

    hono = createHono()
    hono.route(
      '/api',
      createApi({
        controllers: [
          defineModelController({
            model: Album,
            path: 'albums',
            graph: true,
            authorize: true,
            find: { with: { tracks: true } },
            actions: {
              'post': true,
              'get :id': true,
              'patch :id': true
            }
          })
        ]
      })
    )
  })

  it('stores no url or signature in the assets table', async () => {
    await seedFile(publicStorage, 'a.txt')
    const [raw] = await adapter.db
      .select()
      .from(assetsTable)
      .where(eq(assetsTable.key, 'a.txt'))
    expect(raw.file).not.toHaveProperty('url')
    expect(raw.file).not.toHaveProperty('signature')
  })

  it('stores no url or signature on insert, update, graph save, and deferred patch', async () => {
    const cover1 = await seedFile(publicStorage, 'cover-1.txt')
    const cover2 = await seedFile(publicStorage, 'cover-2.txt')
    const nested = await seedFile(publicStorage, 'nested.txt')
    const listed = await seedFile(publicStorage, 'listed.txt')
    const art1 = await seedFile(publicStorage, 'art-1.txt')
    const art2 = await seedFile(publicStorage, 'art-2.txt')

    // Graph insert with `#ref` cycle (triggers deferred patch):
    const payload = {
      title: 'One',
      cover: { ...cover1 },
      content: { hero: { file: { ...nested } }, files: [{ ...listed }] },
      featuredTrack: { '#ref': 't1' },
      tracks: [{ '#id': 't1', 'title': 'Intro', 'artwork': { ...art1 } }]
    }
    const id = await insertRecord(adapter, adapter.db, Album, payload, {
      graph: true
    })

    // Caller's data is not mutated:
    expect(payload.cover.url).toBe('https://cdn.example/files/cover-1.txt')
    expect(payload.cover.signature).toBe(cover1.signature)
    expect(payload.content.hero.file.url).toBe(
      'https://cdn.example/files/nested.txt'
    )

    const [album] = await adapter.db
      .select()
      .from(albumsTable)
      .where(eq(albumsTable.id, id))
    const [track] = await adapter.db
      .select()
      .from(tracksTable)
      .where(eq(tracksTable.albumId, id))
    expect(album.featuredTrackId).toBe(track.id)
    for (const file of [
      album.cover,
      album.content?.hero.file,
      album.content?.files[0],
      track.artwork
    ]) {
      expect(file).not.toHaveProperty('url')
      expect(file).not.toHaveProperty('signature')
    }

    // Graph update also strips url and signature on root and owned child:
    await patchRecord(
      adapter,
      adapter.db,
      Album,
      id,
      {
        cover: { ...cover2 },
        tracks: [{ id: track.id, title: 'Intro', artwork: { ...art2 } }]
      },
      { graph: true }
    )
    const [updatedAlbum] = await adapter.db
      .select()
      .from(albumsTable)
      .where(eq(albumsTable.id, id))
    const [updatedTrack] = await adapter.db
      .select()
      .from(tracksTable)
      .where(eq(tracksTable.id, track.id))
    expect(updatedAlbum.cover).not.toHaveProperty('url')
    expect(updatedTrack.artwork).not.toHaveProperty('url')
  })

  it('keeps raw SQL values, dates, non-file objects, and caller AssetFile data intact', () => {
    const rawSql = sql`'{"note":"plain"}'::jsonb`
    const createdAt = new Date('2026-01-02T03:04:05Z')
    const file: any = {
      key: 'inline.txt',
      name: 'inline.txt',
      url: 'https://cdn.example/files/inline.txt',
      signature: 'sig'
    }
    AssetFile.convert(file, publicStorage)
    file.data = Buffer.from('secret')

    const formatted = formatDatabaseRow(Album, {
      title: 'Mixed',
      createdAt,
      cover: file,
      content: { empty: {} },
      privateFile: rawSql
    })
    expect(formatted.createdAt).toBe(createdAt)
    expect(formatted.privateFile).toBe(rawSql)
    expect(formatted.content).toStrictEqual({ empty: {} })
    expect(formatted.cover).toStrictEqual({
      key: 'inline.txt',
      name: 'inline.txt',
      type: 'text/plain',
      size: 6
    })
    expect(file.url).toBe('https://cdn.example/files/inline.txt')
    expect(file.data.toString()).toBe('secret')
  })

  it('sets the current url on loaded records, relations, and computed properties', async () => {
    const [inserted] = await adapter.db
      .insert(albumsTable)
      .values({
        title: 'Legacy',
        cover: legacyFile('cover.txt'),
        content: {
          hero: { file: legacyFile('nested.txt') },
          files: [legacyFile('listed.txt')]
        }
      })
      .returning()
    await adapter.db.insert(tracksTable).values({
      albumId: inserted.id,
      title: 'Track',
      artwork: legacyFile('art.txt')
    })

    const loaded = await fetchRecord(Album, inserted.id, {
      properties: {
        id: true,
        cover: true,
        content: true,
        coverUrl: true,
        firstTrackUrl: true
      },
      with: {
        tracks: { properties: { id: true, artwork: true, artworkUrl: true } }
      }
    })

    expect(loaded.cover.url).toBe('https://cdn.example/files/cover.txt')
    expect(isPlainObject(loaded.cover)).toBe(true)
    expect(loaded.content.hero.file.url).toBe(
      'https://cdn.example/files/nested.txt'
    )
    expect(loaded.content.files[0].url).toBe(
      'https://cdn.example/files/listed.txt'
    )
    expect(loaded.coverUrl).toBe('https://cdn.example/files/cover.txt')
    expect(loaded.firstTrackUrl).toBe('https://cdn.example/files/art.txt')
    expect(loaded.tracks[0].artworkUrl).toBe(
      'https://cdn.example/files/art.txt'
    )

    // Changing the storage URL updates reads immediately without touching DB:
    publicStorage.baseUrl = 'https://v2.example'
    const reloaded = await fetchRecord(Album, inserted.id)
    expect(reloaded.cover.url).toBe('https://v2.example/cover.txt')
    const [raw] = await adapter.db
      .select()
      .from(albumsTable)
      .where(eq(albumsTable.id, inserted.id))
    expect(raw.cover?.url).toBe('https://stale.example/cover.txt')
  })

  it('omits url for storages without URLs, also on legacy rows', async () => {
    const [inserted] = await adapter.db
      .insert(albumsTable)
      .values({
        title: 'Private',
        privateFile: legacyFile('secret.txt')
      })
      .returning()

    const loaded = await fetchRecord(Album, inserted.id)
    expect(loaded.privateFile).not.toHaveProperty('url')
    expect(isPlainObject(loaded.privateFile)).toBe(true)
  })

  it('sets the current url on rows handed to save hooks and asset table reads', async () => {
    const cover = await seedFile(publicStorage, 'hook.txt')
    const priv = await seedFile(privateStorage, 'priv.txt')
    await adapter.db
      .update(assetsTable)
      .set({ file: legacyFile(cover.key) })
      .where(eq(assetsTable.key, cover.key))

    const id = await insertRecord(
      adapter,
      adapter.db,
      Album,
      { title: 'Hooks', cover: { ...cover }, privateFile: { ...priv } },
      { graph: false }
    )
    publicStorage.baseUrl = 'https://v2.example'
    await patchRecord(
      adapter,
      adapter.db,
      Album,
      id,
      { title: 'Hooks 2' },
      { graph: false }
    )

    expect(hookUrls.afterInsert).toEqual(['https://cdn.example/files/hook.txt'])
    expect(hookUrls.beforeUpdateStored).toEqual(['https://v2.example/hook.txt'])
    expect(hookUrls.afterUpdate).toEqual(['https://v2.example/hook.txt'])

    const found = await adapter.assets!.findByKey(adapter.db, cover.key)
    expect(found?.file.url).toBe('https://v2.example/hook.txt')
    const foundPriv = await adapter.assets!.findByKey(adapter.db, priv.key)
    expect(foundPriv?.file).not.toHaveProperty('url')

    const assetRows = await fetchRecords(Asset)
    expect(assetRows.find(row => row.key === cover.key)?.file.url).toBe(
      'https://v2.example/hook.txt'
    )
    expect(
      assetRows.find(row => row.key === priv.key)?.file
    ).not.toHaveProperty('url')

    const refs = await adapter.getAssetReferences({
      keys: [cover.key, priv.key]
    })
    expect(refs.find(ref => ref.key === cover.key)?.file.url).toBe(
      'https://v2.example/hook.txt'
    )
    expect(refs.find(ref => ref.key === priv.key)?.file).not.toHaveProperty(
      'url'
    )

    await deleteRecord(adapter, adapter.db, Album, id)
    expect(hookUrls.beforeDelete).toEqual(['https://v2.example/hook.txt'])
    expect(hookUrls.afterDelete).toEqual(['https://v2.example/hook.txt'])
  })

  it('writes nothing on an unchanged save of a row with an old url', async () => {
    const cover = await seedFile(publicStorage, 'keep.txt')
    await adapter.assets!.incrementCounts(adapter.db, [cover as AssetFile])
    const [inserted] = await adapter.db
      .insert(albumsTable)
      .values({ title: 'Same', cover: legacyFile('keep.txt') })
      .returning()

    const loaded = await fetchRecord(Album, inserted.id)
    const signed: Partial<AssetFileObject> = { ...loaded.cover }
    publicStorage.signAssetFile(signed)

    queries.length = 0
    await patchRecord(
      adapter,
      adapter.db,
      Album,
      inserted.id,
      { title: 'Same', cover: signed },
      { graph: true }
    )
    await patchRecord(
      adapter,
      adapter.db,
      Album,
      inserted.id,
      { title: 'Same', cover: signed },
      { graph: false }
    )

    expect(queries.filter(query => /^\s*update\b/i.test(query))).toEqual([])
    const [raw] = await adapter.db
      .select()
      .from(albumsTable)
      .where(eq(albumsTable.id, inserted.id))
    expect(raw.cover?.url).toBe('https://stale.example/keep.txt')
  })

  it('keeps HTTP JSON responses signed while storing no url', async () => {
    const cover = await seedFile(publicStorage, 'http.txt')
    const priv = await seedFile(privateStorage, 'http-priv.txt')

    const postRes = await hono.fetch(
      new Request('http://localhost/api/albums', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'HTTP', cover, privateFile: priv })
      })
    )
    expect(postRes.status).toBe(201)
    const created = await postRes.json()
    expect(created.cover).toStrictEqual({
      key: cover.key,
      name: cover.name,
      type: cover.type,
      size: cover.size,
      url: 'https://cdn.example/files/http.txt',
      signature: expect.any(String)
    })
    expect(created.privateFile).toStrictEqual({
      key: priv.key,
      name: priv.name,
      type: priv.type,
      size: priv.size,
      signature: expect.any(String)
    })

    const getRes = await hono.fetch(
      new Request(`http://localhost/api/albums/${created.id}`)
    )
    expect(await getRes.json()).toStrictEqual(created)

    const [raw] = await adapter.db
      .select()
      .from(albumsTable)
      .where(eq(albumsTable.id, created.id))
    expect(raw.cover).not.toHaveProperty('url')
    expect(raw.privateFile).not.toHaveProperty('url')
  })
})
