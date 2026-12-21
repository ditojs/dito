import { vi } from 'vitest'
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
  AssetFile,
  Storage,
  type StorageConfig
} from '@ditojs/app'
import {
  AssetMixin,
  Model,
  createObjectionAdapter
} from '@ditojs/objection'
import { createDrizzleAdapter, defineModel } from '@ditojs/drizzle'
import { createPGliteKnex } from '../utils/pglite-knex.ts'

const lastModified = new Date('2026-01-01T00:00:00Z')

class MemoryStorage extends Storage {
  dataByKey = new Map<string, Buffer>()

  async _addFile(file: AssetFile, data: Buffer) {
    this.dataByKey.set(file.key, data)
  }

  async _removeFile(file: AssetFile) {
    this.dataByKey.delete(file.key)
  }

  async _readFile(file: AssetFile) {
    const data = this.dataByKey.get(file.key)
    if (!data) throw new Error(`Missing key: ${file.key}`)
    return data
  }

  async _listKeys() {
    return [...this.dataByKey.keys()]
  }

  async _listFiles() {
    return [...this.dataByKey.keys()].map(key => ({ key, lastModified }))
  }
}

describe('cross-adapter asset safety (Objection + Drizzle on one storage)', () => {
  it('does not treat files owned by the other adapter as orphaned', async () => {
    // Objection adapter with its own DB and Asset/Photo tables:
    class Asset extends AssetMixin(Model) {}
    class Photo extends Model {
      static properties = { image: { type: 'object', nullable: true } }
      static assets = { image: { storage: 'shared' } }
    }
    const objection = createObjectionAdapter({
      knex: createPGliteKnex(),
      models: { Asset, Photo },
      deleteExpiredRecordsEvery: false
    })

    // Drizzle adapter with its own DB and assets/tracks tables:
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
    const tracksTable = pgTable('tracks', {
      id: serial('id').primaryKey(),
      artwork: jsonb('artwork').$type<AssetFile | null>()
    })
    const schema = { assetsTable, tracksTable }
    const DrizzleAsset = defineModel({ schema, table: 'assetsTable' })
    const Track = defineModel({
      schema,
      table: 'tracksTable',
      assets: { artwork: { storage: 'shared' } }
    })
    const drizzleClient = await PGlite.create()
    const drizzleAdapter = createDrizzleAdapter({
      models: { Asset: DrizzleAsset, Track },
      database: relations => drizzle({ client: drizzleClient, relations }),
      assets: { model: DrizzleAsset },
      deleteExpiredRecordsEvery: false
    })

    const app = new Application({
      config: { log: { silent: true } },
      adapters: { objection, drizzle: drizzleAdapter }
    })
    const storage = new MemoryStorage(app, 'shared', {} as StorageConfig)
    app.addStorage(storage)
    await app.setupStorages()

    try {
      await objection.knex.schema
        .createTable('Asset', table => {
          table.increments('id').primary()
          table.string('key').notNullable().unique()
          table.jsonb('file')
          table.string('storage').notNullable()
          table.integer('count').defaultTo(0)
          table.timestamp('createdAt')
          table.timestamp('updatedAt')
        })
        .createTable('Photo', table => {
          table.increments('id').primary()
          table.jsonb('image')
        })
      await drizzleClient.exec(`
        CREATE TABLE assets (
          id SERIAL PRIMARY KEY,
          key TEXT NOT NULL UNIQUE,
          storage TEXT NOT NULL,
          file JSONB NOT NULL,
          count INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE tracks (
          id SERIAL PRIMARY KEY,
          artwork JSONB
        );
      `)
      await app.setup()

      const objFile = AssetFile.create({ name: 'obj.jpg', data: 'obj' })
      await storage.addFile(objFile, Buffer.from('obj'))
      const objUpload = { ...objFile }
      storage.signAssetFile(objUpload)
      await objection.createAssets(storage, [objUpload], 1)
      await objection.knex('Photo').insert({ image: JSON.stringify(objFile) })

      const drzFile = AssetFile.create({ name: 'drz.jpg', data: 'drz' })
      await storage.addFile(drzFile, Buffer.from('drz'))
      await drizzleAdapter.assets!.createAssets(
        drizzleAdapter.db,
        'shared',
        [drzFile],
        1
      )
      await drizzleAdapter.db.insert(tracksTable).values({ artwork: drzFile })

      const orphanFile = AssetFile.create({ name: 'orphan.jpg', data: 'x' })
      await storage.addFile(orphanFile, Buffer.from('x'))

      // Removing orphans from either adapter must preserve BOTH adapters'
      // files:
      const removedByObj = await objection.findOrphanedFiles({
        olderThan: 0,
        remove: true
      })
      expect(removedByObj.map(file => file.key)).toEqual([orphanFile.key])
      expect(storage.dataByKey.has(objFile.key)).toBe(true)
      expect(storage.dataByKey.has(drzFile.key)).toBe(true)
      expect(storage.dataByKey.has(orphanFile.key)).toBe(false)

      const orphanFile2 = AssetFile.create({ name: 'orphan2.jpg', data: 'y' })
      await storage.addFile(orphanFile2, Buffer.from('y'))
      const removedByDrz = await drizzleAdapter.findOrphanedFiles({
        olderThan: 0,
        remove: true
      })
      expect(removedByDrz.map(file => file.key)).toEqual([orphanFile2.key])
      expect(storage.dataByKey.has(objFile.key)).toBe(true)
      expect(storage.dataByKey.has(drzFile.key)).toBe(true)
    } finally {
      await objection.knex.destroy()
      await drizzleClient.close()
    }
  })

  it('recounts and protects assets across adapters sharing one asset table and deduplicates overlapping tables', async () => {
    class Asset extends AssetMixin(Model) {}
    class Photo extends Model {
      static properties = { image: { type: 'object', nullable: true } }
      static assets = { image: { storage: 'shared' } }
    }
    // Same `track` table mapped on BOTH adapters (during incremental
    // migration):
    class Track extends Model {
      static properties = { artwork: { type: 'object', nullable: true } }
      static assets = { artwork: { storage: 'shared' } }
    }
    const objection = createObjectionAdapter({
      knex: {
        ...createPGliteKnex(),
        normalizeDbNames: true
      },
      models: { Asset, Photo, Track },
      deleteExpiredRecordsEvery: false
    })
    await objection.knex.raw('select 1')
    const sharedClient: PGlite = (objection.knex.client as any).pglite
    await sharedClient.exec(`
      CREATE TABLE asset (
        id SERIAL PRIMARY KEY,
        key TEXT NOT NULL UNIQUE,
        storage TEXT NOT NULL,
        file JSONB NOT NULL,
        count INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE photo (
        id SERIAL PRIMARY KEY,
        image JSONB
      );
      CREATE TABLE track (
        id SERIAL PRIMARY KEY,
        artwork JSONB
      );
    `)

    const assetTable = pgTable('asset', {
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
    const trackTable = pgTable('track', {
      id: serial('id').primaryKey(),
      artwork: jsonb('artwork').$type<AssetFile | null>()
    })
    const schema = { assetTable, trackTable }
    const DrizzleAsset = defineModel({ schema, table: 'assetTable' })
    const DrizzleTrack = defineModel({
      schema,
      table: 'trackTable',
      assets: { artwork: { storage: 'shared' } }
    })
    const drizzleAdapter = createDrizzleAdapter({
      models: { Asset: DrizzleAsset, Track: DrizzleTrack },
      database: relations => drizzle({ client: sharedClient, relations }),
      assets: { model: DrizzleAsset },
      deleteExpiredRecordsEvery: false
    })

    const app = new Application({
      config: { log: { silent: true } },
      adapters: { objection, drizzle: drizzleAdapter }
    })
    const storage = new MemoryStorage(app, 'shared', {} as StorageConfig)
    app.addStorage(storage)
    await app.setupStorages()

    try {
      await app.setup()

      const photoOnly = AssetFile.create({ name: 'photo.jpg', data: 'p' })
      const trackOnly = AssetFile.create({ name: 'track.jpg', data: 't' })
      const sharedFile = AssetFile.create({ name: 'shared.jpg', data: 's' })
      for (const file of [photoOnly, trackOnly, sharedFile]) {
        await storage.addFile(file, Buffer.from(file.name))
      }
      await drizzleAdapter.assets!.createAssets(
        drizzleAdapter.db,
        'shared',
        [photoOnly, trackOnly, sharedFile],
        0
      )
      await objection
        .knex('photo')
        .insert([
          { image: JSON.stringify(photoOnly) },
          { image: JSON.stringify(sharedFile) }
        ])
      await drizzleAdapter.db
        .insert(trackTable)
        .values([{ artwork: trackOnly }, { artwork: sharedFile }])

      // Recounting via Objection must see Photo (Objection-only) AND
      // deduplicate Track (mapped on both Objection and Drizzle):
      const objRecount = await objection.recountAssets()
      expect(objRecount.missing).toEqual([])
      expect(objRecount.lost).toEqual([])
      expect(
        await drizzleAdapter.assets!.getCount(drizzleAdapter.db, photoOnly.key)
      ).toBe(1)
      expect(
        await drizzleAdapter.assets!.getCount(drizzleAdapter.db, trackOnly.key)
      ).toBe(1)
      expect(
        await drizzleAdapter.assets!.getCount(drizzleAdapter.db, sharedFile.key)
      ).toBe(2)

      // Subsequent recount via Objection sees zero diffs:
      expect(await objection.recountAssets()).toEqual({
        changed: [],
        missing: [],
        lost: []
      })

      // If `trackOnly`'s count drifts to 0, Objection's `releaseUnusedAssets()`
      // must NOT delete it because Drizzle's `Track` still references it:
      await drizzleAdapter.db
        .update(assetTable)
        .set({ count: 0 })
        .where(eq(assetTable.key, trackOnly.key))
      vi.spyOn(app.logger, 'warn').mockImplementation(() => {})
      const released = await objection.releaseUnusedAssets({ olderThan: 0 })
      expect(released).toEqual([])
      expect(storage.dataByKey.has(trackOnly.key)).toBe(true)
      expect(
        await drizzleAdapter.assets!.getCount(drizzleAdapter.db, trackOnly.key)
      ).toBe(1)
    } finally {
      vi.restoreAllMocks()
      await objection.knex.destroy()
    }
  })

  it('recounts and protects cross-adapter references from Drizzle when adapters use separate connections', async () => {
    class Photo extends Model {
      static properties = { image: { type: 'object', nullable: true } }
      static assets = { image: { storage: 'shared' } }
    }
    const objection = createObjectionAdapter({
      knex: createPGliteKnex(),
      models: { Photo },
      deleteExpiredRecordsEvery: false
    })

    const assetTable = pgTable('asset', {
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
    const trackTable = pgTable('track', {
      id: serial('id').primaryKey(),
      artwork: jsonb('artwork').$type<AssetFile | null>()
    })
    const schema = { assetTable, trackTable }
    const DrizzleAsset = defineModel({ schema, table: 'assetTable' })
    const DrizzleTrack = defineModel({
      schema,
      table: 'trackTable',
      assets: { artwork: { storage: 'shared' } }
    })
    const drizzleClient = await PGlite.create()
    const drizzleAdapter = createDrizzleAdapter({
      models: { Asset: DrizzleAsset, Track: DrizzleTrack },
      database: relations => drizzle({ client: drizzleClient, relations }),
      assets: { model: DrizzleAsset },
      deleteExpiredRecordsEvery: false
    })

    const app = new Application({
      config: { log: { silent: true } },
      adapters: { objection, drizzle: drizzleAdapter }
    })
    const storage = new MemoryStorage(app, 'shared', {} as StorageConfig)
    app.addStorage(storage)
    await app.setupStorages()

    try {
      await objection.knex.schema.createTable('Photo', table => {
        table.increments('id').primary()
        table.jsonb('image')
      })
      await drizzleClient.exec(`
        CREATE TABLE asset (
          id SERIAL PRIMARY KEY,
          key TEXT NOT NULL UNIQUE,
          storage TEXT NOT NULL,
          file JSONB NOT NULL,
          count INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE track (
          id SERIAL PRIMARY KEY,
          artwork JSONB
        );
      `)
      await app.setup()

      const photoOnly = AssetFile.create({ name: 'photo.jpg', data: 'p' })
      const sharedFile = AssetFile.create({ name: 'shared.jpg', data: 's' })
      for (const file of [photoOnly, sharedFile]) {
        await storage.addFile(file, Buffer.from(file.name))
      }
      await drizzleAdapter.assets!.createAssets(
        drizzleAdapter.db,
        'shared',
        [photoOnly, sharedFile],
        0
      )
      await objection.knex('Photo').insert([
        { image: JSON.stringify(photoOnly) },
        { image: JSON.stringify(sharedFile) }
      ])
      await drizzleAdapter.db.insert(trackTable).values({ artwork: sharedFile })

      // Drizzle recount sees Objection's Photo references too:
      const recount = await drizzleAdapter.recountAssets()
      expect(recount.missing).toEqual([])
      expect(recount.lost).toEqual([])
      expect(
        await drizzleAdapter.assets!.getCount(drizzleAdapter.db, photoOnly.key)
      ).toBe(1)
      expect(
        await drizzleAdapter.assets!.getCount(drizzleAdapter.db, sharedFile.key)
      ).toBe(2)

      // Drifted count on Objection-referenced asset is corrected, not deleted:
      await drizzleAdapter.db
        .update(assetTable)
        .set({ count: 0 })
        .where(eq(assetTable.key, photoOnly.key))
      vi.spyOn(app.logger, 'warn').mockImplementation(() => {})
      const released = await drizzleAdapter.releaseUnusedAssets({
        olderThan: 0
      })
      expect(released).toEqual([])
      expect(storage.dataByKey.has(photoOnly.key)).toBe(true)
      expect(
        await drizzleAdapter.assets!.getCount(drizzleAdapter.db, photoOnly.key)
      ).toBe(1)
    } finally {
      vi.restoreAllMocks()
      await objection.knex.destroy()
      await drizzleClient.close()
    }
  })

  it('does not duplicate assets across separate adapter asset tables during recountAssets() and deduplicates custom tableName', async () => {
    class Asset extends AssetMixin(Model) {}
    class TrackModel extends Model {
      static tableName = 'custom_tracks'
      static properties = { artwork: { type: 'object', nullable: true } }
      static assets = { artwork: { storage: 'shared' } }
    }
    class Photo extends Model {
      static properties = { image: { type: 'object', nullable: true } }
      static assets = { image: { storage: 'shared' } }
    }
    const objection = createObjectionAdapter({
      knex: createPGliteKnex(),
      models: { Asset, Photo, TrackModel },
      deleteExpiredRecordsEvery: false
    })

    const drizzleClient = await PGlite.create()
    const assetTable = pgTable('asset', {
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
    const customTracksTable = pgTable('custom_tracks', {
      id: serial('id').primaryKey(),
      artwork: jsonb('artwork').$type<AssetFile | null>()
    })
    const schema = { assetTable, customTracksTable }
    const DrizzleAsset = defineModel({ schema, table: 'assetTable' })
    const DrizzleTrack = defineModel({
      schema,
      table: 'customTracksTable',
      assets: { artwork: { storage: 'shared' } }
    })
    const drizzleAdapter = createDrizzleAdapter({
      models: { Asset: DrizzleAsset, Track: DrizzleTrack },
      database: relations => drizzle({ client: drizzleClient, relations }),
      assets: { model: DrizzleAsset },
      deleteExpiredRecordsEvery: false
    })

    const app = new Application({
      config: { log: { silent: true } },
      adapters: { objection, drizzle: drizzleAdapter }
    })
    const storage = new MemoryStorage(app, 'shared', {} as StorageConfig)
    app.addStorage(storage)
    await app.setupStorages()

    try {
      await objection.knex.schema
        .createTable('Asset', table => {
          table.increments('id').primary()
          table.string('key').notNullable().unique()
          table.string('storage').notNullable()
          table.json('file').notNullable()
          table.integer('count').notNullable().defaultTo(0)
          table.timestamp('createdAt')
          table.timestamp('updatedAt')
        })
        .createTable('Photo', table => {
          table.increments('id').primary()
          table.json('image')
        })
        .createTable('custom_tracks', table => {
          table.increments('id').primary()
          table.json('artwork')
        })
      await drizzleClient.exec(`
        CREATE TABLE asset (
          id SERIAL PRIMARY KEY,
          key TEXT NOT NULL UNIQUE,
          storage TEXT NOT NULL,
          file JSONB NOT NULL,
          count INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE custom_tracks (
          id SERIAL PRIMARY KEY,
          artwork JSONB
        );
      `)
      await app.setup()

      const objOnly = AssetFile.create({ name: 'obj-only.jpg', data: 'o' })
      const drzOnly = AssetFile.create({ name: 'drz-only.jpg', data: 'd' })
      for (const file of [objOnly, drzOnly]) {
        await storage.addFile(file, Buffer.from(file.name))
      }
      // Each adapter owns its own asset table on the shared storage:
      const signedObjOnly = { ...objOnly }
      storage.signAssetFile(signedObjOnly)
      await objection.createAssets(storage, [signedObjOnly], 1)
      await objection.knex('Photo').insert({ image: JSON.stringify(objOnly) })
      await drizzleAdapter.assets!.createAssets(
        drizzleAdapter.db,
        'shared',
        [drzOnly],
        1
      )
      // Same row (id=1) mapped in both adapters under custom_tracks:
      await objection.knex('custom_tracks').insert({
        id: 1,
        artwork: JSON.stringify(drzOnly)
      })
      await drizzleAdapter.db
        .insert(customTracksTable)
        .values({ id: 1, artwork: drzOnly })

      // Recount on both adapters must NOT duplicate each other's assets AND
      // must deduplicate custom_tracks row id=1 so count stays 1 (not 2):
      const objRecount = await objection.recountAssets()
      const drzRecount = await drizzleAdapter.recountAssets()
      expect(objRecount.missing).toEqual([])
      expect(drzRecount.missing).toEqual([])
      const objKeys = (await objection.knex('Asset').select('key')).map(
        (r: any) => r.key
      )
      const drzKeys = (await drizzleAdapter.db.select().from(assetTable)).map(
        r => r.key
      )
      expect(objKeys).toEqual([objOnly.key])
      expect(drzKeys).toEqual([drzOnly.key])
      expect(
        await drizzleAdapter.assets!.getCount(drizzleAdapter.db, drzOnly.key)
      ).toBe(1)
    } finally {
      await objection.knex.destroy()
      await drizzleClient.close()
    }
  })
})
