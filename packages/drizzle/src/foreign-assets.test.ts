import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { eq } from 'drizzle-orm'
import {
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp
} from './test/tables.ts'
import { Application, AssetFile } from '@ditojs/app'
import { createApi, createHono } from '@ditojs/server'
import {
  createDrizzleAdapter,
  defineModel,
  defineModelController
} from './index.ts'
import { insertRecord, patchRecord } from './save.ts'
import { type TestClient, createTestClient, drizzle } from './test/database.ts'

// Minimal valid 1x1 PNG (67 bytes):
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
)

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

const booksTable = pgTable('books', {
  id: serial('id').primaryKey(),
  title: text('title').notNull().unique(),
  cover: jsonb('cover'),
  privateFile: jsonb('private_file'),
  artwork: jsonb('artwork'),
  gallery: jsonb('gallery')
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
CREATE TABLE books (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL UNIQUE,
  cover JSONB,
  private_file JSONB,
  artwork JSONB,
  gallery JSONB
);
`

const schema = { assetsTable, booksTable }

const Asset = defineModel({ schema, table: 'assetsTable' })

const Book = defineModel({
  schema,
  table: 'booksTable',
  properties: {
    cover: { type: 'asset', nullable: true },
    privateFile: { type: 'asset', nullable: true },
    artwork: { type: 'asset', nullable: true },
    gallery: { type: 'array', items: { type: 'asset' }, nullable: true }
  },
  assets: {
    'cover': { storage: 'target', maxSize: '64B' },
    'privateFile': { storage: 'vault', maxSize: '64B' },
    'artwork': {
      storage: 'target',
      readDimensions: true,
      readColorProfile: true
    },
    'gallery/*': { storage: 'target', maxSize: '64B' }
  }
})

async function startFixtureServer() {
  const server = http.createServer((req, res) => {
    const url = req.url ?? '/'
    if (url === '/ok.txt') {
      const body = Buffer.from('remote-hello')
      res.writeHead(200, {
        'content-type': 'text/plain',
        'content-length': String(body.length)
      })
      res.end(body)
    } else {
      res.writeHead(404)
      res.end()
    }
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as { port: number }
  const baseUrl = `http://127.0.0.1:${address.port}`
  const close = () =>
    new Promise<void>((resolve, reject) =>
      server.close(err => (err ? reject(err) : resolve()))
    )
  return { baseUrl, close }
}

async function createHarness(
  client: TestClient,
  allowedHttpOrigins: string[] = []
) {
  await client.exec('TRUNCATE books, assets RESTART IDENTITY CASCADE;')
  const tempDir = await fs.mkdtemp(
    path.join(os.tmpdir(), 'dito-drizzle-foreign-assets-')
  )
  const sourceDir = path.join(tempDir, 'source')
  const targetDir = path.join(tempDir, 'target')
  const vaultDir = path.join(tempDir, 'vault')
  const archiveDir = path.join(tempDir, 'archive')
  const allowedDir = path.join(tempDir, 'allowed')
  const blockedDir = path.join(tempDir, 'blocked')
  await Promise.all([
    fs.mkdir(sourceDir, { recursive: true }),
    fs.mkdir(targetDir, { recursive: true }),
    fs.mkdir(vaultDir, { recursive: true }),
    fs.mkdir(archiveDir, { recursive: true }),
    fs.mkdir(allowedDir, { recursive: true }),
    fs.mkdir(blockedDir, { recursive: true })
  ])

  const allowedImports = [
    `${pathToFileURL(allowedDir).href}/**`,
    ...allowedHttpOrigins
  ]

  const adapter = createDrizzleAdapter({
    models: { Book, Asset },
    assets: { model: Asset },
    deleteExpiredRecordsEvery: false,
    database: relations => drizzle({ client, relations })
  })

  const app = new Application({
    config: {
      log: { errors: false, silent: true },
      app: { keys: ['test-signing-key'] },
      storages: {
        source: {
          type: 'disk',
          path: sourceDir,
          url: 'https://cdn.example/source/',
          nestedFolders: false
        },
        target: {
          type: 'disk',
          path: targetDir,
          url: 'https://cdn.example/target/',
          nestedFolders: false,
          allowedImports
        },
        vault: {
          type: 'disk',
          path: vaultDir,
          nestedFolders: false,
          allowedImports
        },
        archive: {
          type: 'disk',
          path: archiveDir,
          url: 'https://cdn.example/archive/',
          public: false,
          nestedFolders: false
        }
      }
    },
    adapters: { main: adapter }
  })
  await app.setup()

  const hono = createHono()
  hono.route(
    '/',
    createApi({
      onError: () => {},
      controllers: [
        defineModelController({
          path: 'books',
          model: Book,
          authorize: true,
          actions: { post: true }
        })
      ]
    })
  )

  return {
    client,
    app,
    adapter,
    source: app.getStorage('source')!,
    target: app.getStorage('target')!,
    vault: app.getStorage('vault')!,
    archive: app.getStorage('archive')!,
    hono,
    tempDir,
    allowedDir,
    blockedDir,
    async cleanup() {
      await fs.rm(tempDir, { recursive: true, force: true })
    }
  }
}

type Harness = Awaited<ReturnType<typeof createHarness>>

async function seedSourceFile(
  harness: Harness,
  name: string,
  content: Buffer | string,
  storage = harness.source
) {
  const key = storage.getUniqueKey(name)
  const stored = await storage.addFile(
    {
      key,
      name,
      type: 'text/plain',
      size: Buffer.byteLength(content)
    },
    content
  )
  await harness.adapter.assets!.createAssets(
    harness.adapter.db,
    storage.name,
    [stored],
    1
  )
  const signed = { ...stored }
  storage.signAssetFile(signed)
  return { stored, signed }
}

describe('foreign assets', () => {
  let sharedClient: TestClient

  beforeAll(async () => {
    sharedClient = await createTestClient()
    await sharedClient.exec(ddl)
  })

  afterAll(async () => {
    await sharedClient.close()
  })

  describe('cross-storage copy', () => {
    it('copies assets from another storage under a new key and preserves the source', async () => {
      const harness = await createHarness(sharedClient)
      try {
        const { adapter, source, target } = harness
        const { stored, signed } = await seedSourceFile(
          harness,
          'chapter.txt',
          'copied-content'
        )

        const bookId = await adapter.db.transaction(tx =>
          insertRecord(adapter, tx, Book, {
            title: 'Cross-Storage Book',
            cover: signed
          })
        )

        const [book] = await adapter.db
          .select()
          .from(booksTable)
          .where(eq(booksTable.id, bookId))
        const cover = book.cover as AssetFile
        expect(cover).toMatchObject({
          name: 'chapter.txt',
          type: 'text/plain',
          size: Buffer.byteLength('copied-content')
        })
        expect(cover.key).not.toBe(stored.key)
        expect(cover.url).toBeUndefined()
        expect(cover.signature).toBeUndefined()

        // Bytes copied to target, source untouched:
        expect((await target.readFile(cover)).toString()).toBe('copied-content')
        expect((await source.readFile(stored)).toString()).toBe(
          'copied-content'
        )

        // Asset rows and counts match:
        expect(await adapter.assets!.getCount(adapter.db, stored.key)).toBe(1)
        expect(await adapter.assets!.getCount(adapter.db, cover.key)).toBe(1)
        const targetAsset = await adapter.assets!.findByKey(
          adapter.db,
          cover.key
        )
        expect(targetAsset?.storage).toBe('target')
      } finally {
        await harness.cleanup()
      }
    })

    it('copies duplicate cross-storage references once and counts all references', async () => {
      const harness = await createHarness(sharedClient)
      try {
        const { adapter, target } = harness
        const { signed } = await seedSourceFile(harness, 'dup.txt', 'hello')

        const bookId = await adapter.db.transaction(tx =>
          insertRecord(adapter, tx, Book, {
            title: 'Duplicate Copy',
            gallery: [signed, { ...signed }]
          })
        )

        const [book] = await adapter.db
          .select()
          .from(booksTable)
          .where(eq(booksTable.id, bookId))
        const gallery = book.gallery as AssetFile[]
        expect(gallery).toHaveLength(2)
        expect(gallery[0].key).toBe(gallery[1].key)
        expect(gallery[0].key).not.toBe(signed.key)
        expect(
          await adapter.assets!.getCount(adapter.db, gallery[0].key)
        ).toBe(2)
        expect(await target.listKeys()).toEqual([gallery[0].key])
      } finally {
        await harness.cleanup()
      }
    })

    it('rejects cross-storage copies that exceed maxSize and leaves target clean', async () => {
      const harness = await createHarness(sharedClient)
      try {
        const { adapter, target } = harness
        const { signed } = await seedSourceFile(
          harness,
          'big.txt',
          Buffer.alloc(100, 'x')
        )

        await expect(
          adapter.db.transaction(tx =>
            insertRecord(adapter, tx, Book, {
              title: 'Oversized Copy',
              cover: signed
            })
          )
        ).rejects.toThrow(
          `Unable to copy asset 'big.txt' to storage 'target': larger than`
        )
        expect(await target.listKeys()).toEqual([])
        expect(await adapter.db.select().from(booksTable)).toEqual([])
      } finally {
        await harness.cleanup()
      }
    })
  })

  describe('files of private storages', () => {
    let harness: Harness

    beforeEach(async () => {
      harness = await createHarness(sharedClient)
    })

    afterEach(() => harness.cleanup())

    const postBook = (data: object) =>
      harness.hono.request('/books', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(data)
      })

    it.each([
      ['public', 'cover', 'target'],
      ['private', 'privateFile', 'vault']
    ] as const)(
      'refuses to copy them to a %s storage',
      async (_, property, name) => {
        const { adapter, archive } = harness
        const { stored, signed } = await seedSourceFile(
          harness,
          'contract.txt',
          'private-content',
          archive
        )
        const readFile = vi.spyOn(archive, 'readFile')

        const response = await postBook({ title: 'Copy', [property]: signed })
        expect(response.status).toBe(400)
        expect((await response.json()).message).toBe(
          `Unable to copy private file 'contract.txt' to storage '${name}'`
        )
        expect(readFile).not.toHaveBeenCalled()
        expect(await harness[name].listKeys()).toEqual([])
        expect(await adapter.db.select().from(booksTable)).toEqual([])
        expect(await adapter.assets!.getCount(adapter.db, stored.key)).toBe(1)
      }
    )

    it('stores none of several files when one of them is private', async () => {
      const { archive, target } = harness
      const { signed: publicFile } = await seedSourceFile(
        harness,
        'public.txt',
        'public'
      )
      const { signed: privateFile } = await seedSourceFile(
        harness,
        'private.txt',
        'private',
        archive
      )
      const addFile = vi.spyOn(target, 'addFile')

      const response = await postBook({
        title: 'Gallery',
        gallery: [publicFile, privateFile]
      })
      expect(response.status).toBe(400)
      expect(addFile).not.toHaveBeenCalled()
    })

    it('refuses to copy them in saves of server code', async () => {
      const { adapter, archive, target } = harness
      const { stored } = await seedSourceFile(
        harness,
        'contract.txt',
        'private-content',
        archive
      )
      await expect(
        adapter.db.transaction(tx =>
          insertRecord(
            adapter,
            tx,
            Book,
            { title: 'Copy', cover: { ...stored } },
            { fromClient: false }
          )
        )
      ).rejects.toThrow(
        `Unable to copy private file 'contract.txt' to storage 'target'`
      )
      expect(await target.listKeys()).toEqual([])
    })

    it('stores copies that server code creates from their data', async () => {
      const { adapter, archive, target } = harness
      const { stored } = await seedSourceFile(
        harness,
        'contract.txt',
        'private-content',
        archive
      )
      const { name, type } = stored
      const cover = AssetFile.create({
        name,
        type,
        data: await archive.readFile(stored)
      })
      await adapter.db.transaction(tx =>
        insertRecord(
          adapter,
          tx,
          Book,
          { title: 'Copy', cover },
          { fromClient: false }
        )
      )
      expect((await target.readFile(cover)).toString()).toBe('private-content')
    })

    it('reuses them in their own storage', async () => {
      const { adapter, vault } = harness
      const { stored, signed } = await seedSourceFile(
        harness,
        'contract.txt',
        'private-content',
        vault
      )
      const response = await postBook({ title: 'Reuse', privateFile: signed })
      expect(response.status).toBe(201)
      expect((await response.json()).privateFile.key).toBe(stored.key)
      expect(await vault.listKeys()).toEqual([stored.key])
      expect(await adapter.assets!.getCount(adapter.db, stored.key)).toBe(2)
    })

    it('copies files of public storages to private ones', async () => {
      const { vault } = harness
      const { stored, signed } = await seedSourceFile(
        harness,
        'flyer.txt',
        'public-content'
      )
      const response = await postBook({ title: 'Copy', privateFile: signed })
      expect(response.status).toBe(201)
      const { privateFile } = await response.json()
      expect(privateFile.key).not.toBe(stored.key)
      expect(privateFile).not.toHaveProperty('url')
      expect((await vault.readFile(privateFile)).toString()).toBe(
        'public-content'
      )
    })
  })

  describe('inline AssetFile.data imports', () => {
    it('imports AssetFile.create() data on trusted saves and strips data from stored JSON', async () => {
      const harness = await createHarness(sharedClient)
      try {
        const { adapter, target } = harness
        const file = AssetFile.create({
          name: 'inline.txt',
          data: 'inline-secret'
        })

        const bookId = await adapter.db.transaction(tx =>
          insertRecord(
            adapter,
            tx,
            Book,
            { title: 'Inline Book', cover: file },
            { fromClient: false }
          )
        )

        const [book] = await adapter.db
          .select()
          .from(booksTable)
          .where(eq(booksTable.id, bookId))
        expect(book.cover).toStrictEqual({
          key: file.key,
          name: 'inline.txt',
          type: 'text/plain',
          size: Buffer.byteLength('inline-secret')
        })
        expect(
          (await target.readFile(book.cover as AssetFile)).toString()
        ).toBe(
          'inline-secret'
        )
        expect(await adapter.assets!.getCount(adapter.db, file.key)).toBe(1)
        expect(await adapter.recountAssets({ dryRun: true })).toEqual({
          changed: [],
          missing: [],
          lost: []
        })
      } finally {
        await harness.cleanup()
      }
    })

    it('reads image dimensions when importing inline media assets', async () => {
      const harness = await createHarness(sharedClient)
      try {
        const { adapter } = harness
        const png = AssetFile.create({ name: 'pixel.png', data: TINY_PNG })

        const bookId = await adapter.db.transaction(tx =>
          insertRecord(
            adapter,
            tx,
            Book,
            { title: 'PNG Book', artwork: png },
            { fromClient: false }
          )
        )

        const [book] = await adapter.db
          .select()
          .from(booksTable)
          .where(eq(booksTable.id, bookId))
        expect(book.artwork).toMatchObject({
          key: png.key,
          name: 'pixel.png',
          type: 'image/png',
          size: TINY_PNG.length,
          width: 1,
          height: 1
        })
      } finally {
        await harness.cleanup()
      }
    })

    it('reads the color profile when importing inline media assets', async () => {
      const harness = await createHarness(sharedClient)
      try {
        const { adapter } = harness
        // An image of 8 by 8 pixels with an embedded RGB profile:
        const data = await fs.readFile(
          new URL(
            '../../app/src/storage/__fixtures__/rgb-profile.png',
            import.meta.url
          )
        )
        const image = AssetFile.create({ name: 'rgb.png', data })
        const bookId = await adapter.db.transaction(tx =>
          insertRecord(
            adapter,
            tx,
            Book,
            { title: 'RGB Book', artwork: image },
            { fromClient: false }
          )
        )
        const [book] = await adapter.db
          .select()
          .from(booksTable)
          .where(eq(booksTable.id, bookId))
        expect(book.artwork).toMatchObject({
          width: 8,
          height: 8,
          profile: 'rgb'
        })
      } finally {
        await harness.cleanup()
      }
    })

    it('strips client-supplied data so untrusted callers cannot inject file bytes', async () => {
      const harness = await createHarness(sharedClient)
      try {
        const { adapter, target } = harness
        const { signed } = await seedSourceFile(
          harness,
          'real.txt',
          'trusted-bytes'
        )

        // Attacker attaches `data` to a signed file from source storage:
        const bookId = await adapter.db.transaction(tx =>
          insertRecord(
            adapter,
            tx,
            Book,
            {
              title: 'Smuggled Data',
              cover: { ...signed, data: 'evil-bytes' } as unknown as AssetFile
            },
            { fromClient: true }
          )
        )

        const [book] = await adapter.db
          .select()
          .from(booksTable)
          .where(eq(booksTable.id, bookId))
        expect(
          (await target.readFile(book.cover as AssetFile)).toString()
        ).toBe(
          'trusted-bytes'
        )
      } finally {
        await harness.cleanup()
      }
    })
  })

  describe('file:// URL imports', () => {
    it('imports an unsigned file from an allowed file:// directory with a generated key', async () => {
      const harness = await createHarness(sharedClient)
      try {
        const { adapter, target, allowedDir } = harness
        const sourcePath = path.join(allowedDir, 'local.txt')
        await fs.writeFile(sourcePath, 'from-disk')
        const key = AssetFile.getUniqueKey('local.txt')

        const bookId = await adapter.db.transaction(tx =>
          insertRecord(adapter, tx, Book, {
            title: 'Local File Book',
            cover: {
              key,
              name: 'local.txt',
              type: 'text/plain',
              size: 9,
              url: pathToFileURL(sourcePath).href
            }
          })
        )

        const [book] = await adapter.db
          .select()
          .from(booksTable)
          .where(eq(booksTable.id, bookId))
        expect(book.cover).toStrictEqual({
          key,
          name: 'local.txt',
          type: 'text/plain',
          size: 9
        })
        expect(
          (await target.readFile(book.cover as AssetFile)).toString()
        ).toBe(
          'from-disk'
        )
        expect(await adapter.assets!.getCount(adapter.db, key)).toBe(1)
      } finally {
        await harness.cleanup()
      }
    })

    it('rejects unsigned file:// imports with invalid keys', async () => {
      const harness = await createHarness(sharedClient)
      try {
        const { adapter, allowedDir } = harness
        const sourcePath = path.join(allowedDir, 'local.txt')
        await fs.writeFile(sourcePath, 'from-disk')

        for (const key of ['../escape.txt', 'nested/path.txt']) {
          await expect(
            adapter.db.transaction(tx =>
              insertRecord(adapter, tx, Book, {
                title: 'Bad Key Book',
                cover: {
                  key,
                  name: 'local.txt',
                  type: 'text/plain',
                  size: 9,
                  url: pathToFileURL(sourcePath).href
                }
              })
            )
          ).rejects.toThrow(`Invalid asset key for file 'local.txt'`)
        }
      } finally {
        await harness.cleanup()
      }
    })

    it('rejects disallowed file:// sources and path traversal attempts', async () => {
      const harness = await createHarness(sharedClient)
      try {
        const { adapter, allowedDir, blockedDir } = harness
        const secretPath = path.join(blockedDir, 'secret.txt')
        await fs.writeFile(secretPath, 'top-secret')

        // Direct blocked path (client):
        await expect(
          adapter.db.transaction(tx =>
            insertRecord(adapter, tx, Book, {
              title: 'Blocked Client',
              cover: {
                key: AssetFile.getUniqueKey('secret.txt'),
                name: 'secret.txt',
                type: 'text/plain',
                size: 10,
                url: pathToFileURL(secretPath).href
              }
            })
          )
        ).rejects.toThrow(`Invalid asset signature for file 'secret.txt'`)

        // Traversal out of allowedDir (client):
        const traversalUrl = `${
          pathToFileURL(allowedDir).href
        }/../blocked/secret.txt`
        await expect(
          adapter.db.transaction(tx =>
            insertRecord(adapter, tx, Book, {
              title: 'Traversal Client',
              cover: {
                key: AssetFile.getUniqueKey('secret.txt'),
                name: 'secret.txt',
                type: 'text/plain',
                size: 10,
                url: traversalUrl
              }
            })
          )
        ).rejects.toThrow(`Invalid asset signature for file 'secret.txt'`)

        // Disallowed source is refused on server-side saves too, as in
        // Objection's `$parseJson`:
        await expect(
          adapter.db.transaction(tx =>
            insertRecord(
              adapter,
              tx,
              Book,
              {
                title: 'Blocked Server',
                cover: {
                  key: AssetFile.getUniqueKey('secret.txt'),
                  name: 'secret.txt',
                  type: 'text/plain',
                  size: 10,
                  url: pathToFileURL(secretPath).href
                }
              },
              { fromClient: false }
            )
          )
        ).rejects.toThrow(`Invalid asset signature for file 'secret.txt'`)
      } finally {
        await harness.cleanup()
      }
    })

    it('refuses plain objects with disallowed foreign HTTP urls in server code', async () => {
      const fixture = await startFixtureServer()
      const harness = await createHarness(sharedClient)
      try {
        const { adapter, target } = harness

        await expect(
          adapter.db.transaction(tx =>
            insertRecord(
              adapter,
              tx,
              Book,
              {
                title: 'Disallowed Server URL',
                cover: {
                  key: AssetFile.getUniqueKey('ok.txt'),
                  name: 'ok.txt',
                  type: 'text/plain',
                  size: 12,
                  url: `${fixture.baseUrl}/ok.txt`
                }
              },
              { fromClient: false }
            )
          )
        ).rejects.toThrow(`Invalid asset signature for file 'ok.txt'`)
        expect(await target.listKeys()).toEqual([])
      } finally {
        await harness.cleanup()
        await fixture.close()
      }
    })
  })

  describe('HTTP URL imports', () => {
    it('imports an allowed HTTP URL through the HTTP controller', async () => {
      const fixture = await startFixtureServer()
      const harness = await createHarness(sharedClient, [
        `${fixture.baseUrl}/**`
      ])
      try {
        const { adapter, target, hono } = harness
        const key = AssetFile.getUniqueKey('ok.txt')

        const okRes = await hono.request('/books', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            title: 'Remote Book',
            cover: {
              key,
              name: 'ok.txt',
              type: 'text/plain',
              size: 12,
              url: `${fixture.baseUrl}/ok.txt`
            }
          })
        })
        expect(okRes.status).toBe(201)
        const created = await okRes.json()
        expect(created.cover).toMatchObject({
          key,
          name: 'ok.txt',
          type: 'text/plain',
          size: 12,
          url: `https://cdn.example/target/${key}`
        })
        expect(target.verifyAssetFile(created.cover)).toBe(true)
        expect((await target.readFile(created.cover)).toString()).toBe(
          'remote-hello'
        )
        expect(await adapter.assets!.getCount(adapter.db, key)).toBe(1)
        expect(await target.listKeys()).toEqual([key])
      } finally {
        await harness.cleanup()
        await fixture.close()
      }
    })
  })

  describe('reuse, private storage, and rollback cleanup', () => {
    it('reuses already-imported assets and strips foreign urls on private storages', async () => {
      const harness = await createHarness(sharedClient)
      try {
        const { adapter, vault, allowedDir } = harness
        const sourcePath = path.join(allowedDir, 'vault.txt')
        await fs.writeFile(sourcePath, 'classified')
        const key = AssetFile.getUniqueKey('vault.txt')
        const incoming = {
          key,
          name: 'vault.txt',
          type: 'text/plain',
          size: 10,
          url: pathToFileURL(sourcePath).href
        }

        const firstId = await adapter.db.transaction(tx =>
          insertRecord(adapter, tx, Book, {
            title: 'Vault 1',
            privateFile: incoming
          })
        )
        const [first] = await adapter.db
          .select()
          .from(booksTable)
          .where(eq(booksTable.id, firstId))
        expect(first.privateFile).toStrictEqual({
          key,
          name: 'vault.txt',
          type: 'text/plain',
          size: 10
        })
        expect((first.privateFile as AssetFile).url).toBeUndefined()

        // Remove source file on disk to prove the second save reuses the
        // already-imported asset instead of re-reading the foreign source:
        await fs.rm(sourcePath)

        const signedReuse = { ...(first.privateFile as AssetFile) }
        vault.signAssetFile(signedReuse)
        const secondId = await adapter.db.transaction(tx =>
          insertRecord(adapter, tx, Book, {
            title: 'Vault 2',
            privateFile: signedReuse
          })
        )
        const [second] = await adapter.db
          .select()
          .from(booksTable)
          .where(eq(booksTable.id, secondId))
        expect(second.privateFile).toStrictEqual(first.privateFile)
        expect(await adapter.assets!.getCount(adapter.db, key)).toBe(2)
        expect(await vault.listKeys()).toEqual([key])
      } finally {
        await harness.cleanup()
      }
    })

    it('removes already-imported files from storage when a save fails later', async () => {
      const harness = await createHarness(sharedClient)
      try {
        const { adapter, target, allowedDir } = harness
        // Create an existing book so a duplicate title triggers a PG unique
        // violation AFTER the foreign file has been written to target storage:
        await adapter.db.transaction(tx =>
          insertRecord(adapter, tx, Book, { title: 'Existing Title' })
        )

        const filePath = path.join(allowedDir, 'rollback.txt')
        await fs.writeFile(filePath, 'should-be-cleaned')

        await expect(
          adapter.db.transaction(tx =>
            insertRecord(adapter, tx, Book, {
              title: 'Existing Title',
              cover: {
                key: AssetFile.getUniqueKey('rollback.txt'),
                name: 'rollback.txt',
                type: 'text/plain',
                size: 17,
                url: pathToFileURL(filePath).href
              }
            })
          )
        ).rejects.toThrow()

        // Storage must have NO leaked file, and assets table must be empty:
        expect(await target.listKeys()).toEqual([])
        expect(await adapter.db.select().from(assetsTable)).toEqual([])
      } finally {
        await harness.cleanup()
      }
    })

    it('cleans up imported files when a patch fails later in the transaction', async () => {
      const harness = await createHarness(sharedClient)
      try {
        const { adapter, target, allowedDir } = harness
        await adapter.db.transaction(tx =>
          insertRecord(adapter, tx, Book, { title: 'Taken' })
        )
        const bookId = await adapter.db.transaction(tx =>
          insertRecord(adapter, tx, Book, { title: 'Original' })
        )

        const filePath = path.join(allowedDir, 'patch-rollback.txt')
        await fs.writeFile(filePath, 'patch-bytes')

        await expect(
          adapter.db.transaction(tx =>
            patchRecord(adapter, tx, Book, bookId, {
              title: 'Taken',
              cover: {
                key: AssetFile.getUniqueKey('patch-rollback.txt'),
                name: 'patch-rollback.txt',
                type: 'text/plain',
                size: 11,
                url: pathToFileURL(filePath).href
              }
            })
          )
        ).rejects.toThrow()

        expect(await target.listKeys()).toEqual([])
        expect(await adapter.db.select().from(assetsTable)).toEqual([])
      } finally {
        await harness.cleanup()
      }
    })

    it('reports released-asset error for a released file carrying its own public storage url', async () => {
      const harness = await createHarness(sharedClient)
      try {
        const { adapter, target } = harness
        const key = target.getUniqueKey('released.txt')
        const stored = await target.addFile(
          { key, name: 'released.txt', type: 'text/plain', size: 4 },
          'gone'
        )
        await adapter.assets!.createAssets(adapter.db, 'target', [stored], 0)
        const signed = { ...stored }
        target.signAssetFile(signed)

        await adapter.releaseUnusedAssets({ olderThan: 0 })

        await expect(
          adapter.db.transaction(tx =>
            insertRecord(adapter, tx, Book, {
              title: 'Released Public Asset',
              cover: signed
            })
          )
        ).rejects.toThrow(
          `Unable to reference released asset: 'released.txt' ('${key}')`
        )
        expect(await adapter.db.select().from(booksTable)).toEqual([])
      } finally {
        await harness.cleanup()
      }
    })

    it('blocks unsigned allowedImports client payloads from exfiltrating another storage or reusing same-storage keys', async () => {
      const harness = await createHarness(sharedClient)
      try {
        const { adapter, source, target, hono, allowedDir } = harness
        // 1. Cross-storage exfiltration attempt: existing private source key +
        // unsigned allowedImports URL sent by a client must be rejected!
        const { stored: privateAsset } = await seedSourceFile(
          harness,
          'secret.txt',
          'top-secret-bytes'
        )
        const decoyPath = path.join(allowedDir, 'decoy.txt')
        await fs.writeFile(decoyPath, 'public-decoy')
        const decoyUrl = pathToFileURL(decoyPath).href

        const exfilRes = await hono.request('/books', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: 'Exfil Attempt',
            cover: {
              key: privateAsset.key,
              name: 'secret.txt',
              type: 'text/plain',
              size: 16,
              url: decoyUrl
            }
          })
        })
        expect(exfilRes.status).toBe(400)
        expect((await exfilRes.json()).message).toMatch(
          /Invalid asset signature/
        )
        expect(await target.listKeys()).toEqual([])
        expect(await source.readFile(privateAsset)).toEqual(
          Buffer.from('top-secret-bytes')
        )

        // 2. Same-storage key collision with unsigned allowedImports URL:
        // must import fresh bytes from `url` under a new unique key instead of
        // re-signing/reusing the existing target asset!
        const existingTargetKey = target.getUniqueKey('existing.txt')
        const existingTarget = await target.addFile(
          {
            key: existingTargetKey,
            name: 'existing.txt',
            type: 'text/plain',
            size: 13
          },
          'original-data'
        )
        await adapter.assets!.createAssets(
          adapter.db,
          'target',
          [existingTarget],
          1
        )
        const reuseRes = await hono.request('/books', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: 'Same-Storage Collision',
            cover: {
              key: existingTargetKey,
              name: 'decoy.txt',
              type: 'text/plain',
              size: 12,
              url: decoyUrl
            }
          })
        })
        expect(reuseRes.status).toBe(201)
        const savedBook = await reuseRes.json()
        expect(savedBook.cover.key).not.toBe(existingTargetKey)
        expect(await target.readFile(savedBook.cover)).toEqual(
          Buffer.from('public-decoy')
        )
        // Original asset remains untouched with count 1:
        expect(await adapter.assets!.getCount(adapter.db, existingTargetKey))
          .toBe(1)

        // 3. Server-side (`fromClient: false`) cross-storage copy of an
        // unsigned loaded asset still works:
        const serverBookId = await adapter.db.transaction(tx =>
          insertRecord(
            adapter,
            tx,
            Book,
            {
              title: 'Trusted Server Copy',
              cover: { ...privateAsset }
            },
            { fromClient: false }
          )
        )
        const [serverBook] = await adapter.db
          .select()
          .from(booksTable)
          .where(eq(booksTable.id, serverBookId))
        const serverCover = serverBook.cover as AssetFile
        expect(serverCover.key).not.toBe(privateAsset.key)
        expect(await target.readFile(serverCover)).toEqual(
          Buffer.from('top-secret-bytes')
        )
      } finally {
        await harness.cleanup()
      }
    })

    it('reuses identical unsigned imports under the same key and allocates a new key when content differs', async () => {
      const harness = await createHarness(sharedClient)
      try {
        const { adapter, target, hono, allowedDir } = harness
        const sharedPath = path.join(allowedDir, 'shared.txt')
        await fs.writeFile(sharedPath, 'same content')
        const sharedUrl = pathToFileURL(sharedPath).href
        const key = target.getUniqueKey('shared.txt')

        // First unsigned import stores the file under its key:
        const firstRes = await hono.request('/books', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: 'First Identical Import',
            cover: {
              key,
              name: 'shared.txt',
              type: 'text/plain',
              size: 12,
              url: sharedUrl
            }
          })
        })
        expect(firstRes.status).toBe(201)
        const firstBook = await firstRes.json()
        expect(firstBook.cover.key).toBe(key)
        expect(await adapter.assets!.getCount(adapter.db, key)).toBe(1)

        // Second unsigned import of the same key with identical bytes reuses
        // the existing asset:
        const secondRes = await hono.request('/books', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: 'Second Identical Import',
            cover: {
              key,
              name: 'shared.txt',
              type: 'text/plain',
              size: 12,
              url: sharedUrl
            }
          })
        })
        expect(secondRes.status).toBe(201)
        const secondBook = await secondRes.json()
        expect(secondBook.cover.key).toBe(key)
        expect(secondBook.cover.url).toBe(`https://cdn.example/target/${key}`)
        expect(await adapter.assets!.getCount(adapter.db, key)).toBe(2)
        expect(await target.listKeys()).toEqual([key])
        expect(await adapter.db.select().from(assetsTable)).toHaveLength(1)

        // Unsigned import of the same key with different bytes allocates a new
        // key and leaves the original asset untouched:
        const changedPath = path.join(allowedDir, 'changed.txt')
        await fs.writeFile(changedPath, 'different content')
        const thirdRes = await hono.request('/books', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: 'Changed Content Import',
            cover: {
              key,
              name: 'changed.txt',
              type: 'text/plain',
              size: 17,
              url: pathToFileURL(changedPath).href
            }
          })
        })
        expect(thirdRes.status).toBe(201)
        const thirdBook = await thirdRes.json()
        expect(thirdBook.cover.key).not.toBe(key)
        expect(await adapter.assets!.getCount(adapter.db, key)).toBe(2)
        expect(
          await adapter.assets!.getCount(adapter.db, thirdBook.cover.key)
        ).toBe(1)
        expect(await adapter.db.select().from(assetsTable)).toHaveLength(2)
        expect(await target.readFile(thirdBook.cover)).toEqual(
          Buffer.from('different content')
        )
        expect(await target.readFile({ key })).toEqual(
          Buffer.from('same content')
        )
      } finally {
        await harness.cleanup()
      }
    })
  })
})
