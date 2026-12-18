import fs from 'fs/promises'
import http from 'http'
import os from 'os'
import path from 'path'
import type { StorageConfig } from '@ditojs/app'
import type { ModelProperties } from '@ditojs/objection'
import { AssetFile, ResponseError, Storage } from '@ditojs/app'
import { Model, AssetMixin } from '@ditojs/objection'
import {
  createTestApp,
  createTestDatabase,
  destroyTestApp
} from './setup.js'

// Storage configs are typed per built-in storage type only, so we cast them:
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

// Model classes are bound to one app, so each test app gets its own classes.
function createDocumentClass() {
  return class Document extends Model {
    declare id: number
    declare file: AssetFile | null

    static override properties: ModelProperties = {
      file: {
        type: 'object',
        nullable: true
      }
    }

    static override assets = {
      file: { storage: 'memory' }
    }
  }
}

function createApp(models: Record<string, any>) {
  const app = createTestApp({ models })
  app.addStorage(new MemoryStorage(app, 'memory', {} as StorageConfig))
  return app
}

describe('asset handling without an Asset model', () => {
  const Document = createDocumentClass()
  const app = createApp({ Document })

  beforeAll(async () => {
    await createTestDatabase(app)
  })

  afterAll(async () => {
    await destroyTestApp(app)
  })

  it('inserts, updates and deletes items with asset data paths', async () => {
    const document = await Document.query().insertAndFetch({
      file: AssetFile.create({ name: 'first.txt', data: 'first' })
    })
    expect(document.file?.name).toBe('first.txt')
    await Document.query().patchAndFetchById(document.id, {
      file: AssetFile.create({ name: 'second.txt', data: 'second' })
    })
    await Document.query().deleteById(document.id)
    expect(await Document.query()).toEqual([])
  })

  it('returns arrays from all asset methods', async () => {
    const storage = app.getStorage('memory')!
    const file = AssetFile.create({ name: 'file.txt', data: 'data' })
    expect(await app.adapter.createAssets(storage, [file])).toEqual([])
    expect(
      await app.adapter.handleAddedAndRemovedAssets(storage, [file], [], [])
    ).toEqual([])
    expect(await app.adapter.addForeignAssets(storage, [file])).toEqual([])
    expect(await app.adapter.handleModifiedAssets(storage, [file])).toEqual([])
    expect(await app.adapter.releaseUnusedAssets()).toEqual([])
  })
})

describe('asset handling with an Asset model', () => {
  const Document = createDocumentClass()
  class Asset extends AssetMixin(Model) {}
  const app = createApp({ Document, Asset })

  beforeAll(async () => {
    await createTestDatabase(app)
  })

  afterAll(async () => {
    await destroyTestApp(app)
  })

  it('imports added files and counts their references', async () => {
    const document = await Document.query().insertAndFetch({
      file: AssetFile.create({ name: 'counted.txt', data: 'counted' })
    })
    const key = document.file!.key
    const storage = app.getStorage('memory') as MemoryStorage
    expect(storage.dataByKey.get(key)?.toString()).toBe('counted')
    const asset = await Asset.query().findOne('key', key)
    expect(asset).toMatchObject({ count: 1, storage: 'memory' })
  })

  it('runs app overrides of the asset methods on model writes', async () => {
    // Spies replace the methods on the app instance, just like overrides in
    // an Application subclass, and call through to the originals.
    const methodNames = [
      'handleAddedAndRemovedAssets',
      'handleModifiedAssets',
      'addForeignAssets',
      'createAssets'
    ] as const
    const spies = methodNames.map(name => vi.spyOn(app.adapter, name))
    try {
      const document = await Document.query().insertAndFetch({
        file: AssetFile.create({ name: 'overridden.txt', data: 'before' })
      })
      const modifiedFile = AssetFile.create({
        name: 'overridden.txt',
        data: 'after'
      })
      modifiedFile.key = document.file!.key
      await Document.query().patchById(document.id, { file: modifiedFile })
      for (const spy of spies) {
        expect(spy).toHaveBeenCalled()
      }
      const storage = app.getStorage('memory') as MemoryStorage
      expect(storage.dataByKey.get(modifiedFile.key)?.toString()).toBe('after')
    } finally {
      for (const spy of spies) {
        spy.mockRestore()
      }
    }
  })

  it('warns about modified files that cannot be restored on rollback', async () => {
    const document = await Document.query().insertAndFetch({
      file: AssetFile.create({ name: 'original.txt', data: 'original' })
    })
    const modifiedFile = AssetFile.create({
      name: 'original.txt',
      data: 'modified'
    })
    modifiedFile.key = document.file!.key

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const trx = await Document.startTransaction()
      await Document.query(trx).patchById(document.id, { file: modifiedFile })
      await trx.rollback(new Error('Rolled back'))
      // Nobody awaits the handling of rollbacks, so we wait for its warning:
      await vi.waitFor(() =>
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining(
            `Unable to restore these already modified files: 'original.txt'`
          )
        )
      )
    } finally {
      warn.mockRestore()
    }
  })
})

describe('Application.addStorage()', () => {
  const app = createTestApp()

  afterAll(async () => {
    await destroyTestApp(app)
  })

  it('names the type of an unsupported storage', () => {
    expect(() =>
      app.addStorage(
        { type: 'unknown' } as unknown as StorageConfig,
        'files'
      )
    ).toThrow(
      `Unsupported storage: 'unknown'`
    )
  })
})

describe('Asset handling', () => {
  const Document = createDocumentClass()
  class Asset extends AssetMixin(Model) {}
  const app = createTestApp({ models: { Document, Asset } })
  const allowedImports: string[] = ['https://covers.example.com/**']
  // Without `url`, so that signed files have no url to match the imports.
  const storage = new MemoryStorage(app, 'memory', {
    allowedImports
  } as unknown as StorageConfig)
  app.addStorage(storage)
  let importDirectory: string

  beforeAll(async () => {
    await createTestDatabase(app)
    importDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-import-'))
    allowedImports.push(`file://${importDirectory}/**`)
  })

  afterAll(async () => {
    await destroyTestApp(app)
    await fs.rm(importDirectory, { recursive: true, force: true })
  })

  function createForeignFile(name: string, url?: string) {
    return {
      key: `${name}-${Math.random().toString(36).slice(2)}`,
      name,
      type: 'text/plain',
      ...(url && { url })
    } as AssetFile
  }

  // Stores and signs a file like an upload, as expected by `createAssets()`.
  async function createUploadedFile(name: string, data: string) {
    const file = AssetFile.create({ name, data })
    await storage.addFile(file, Buffer.from(data))
    storage.signAssetFile(file)
    return file
  }

  describe('addForeignAssets()', () => {
    it('imports files from allowed file urls', async () => {
      const filePath = path.join(importDirectory, 'chapter.txt')
      await fs.writeFile(filePath, 'Chapter one')
      const file = createForeignFile('chapter.txt', `file://${filePath}`)
      const info = vi.spyOn(app.logger, 'info').mockImplementation(() => {})
      try {
        const [imported] = await app.adapter.addForeignAssets(storage, [file])
        expect(storage.dataByKey.get(file.key)?.toString()).toBe(
          'Chapter one'
        )
        expect(imported).toMatchObject({ key: file.key, size: 11 })
        // The imported file properties are merged back into the passed file.
        expect(file.size).toBe(11)
        expect(storage.verifyAssetFile(file)).toBe(true)
        expect(await Asset.query().findOne('key', file.key)).toMatchObject({
          count: 0,
          storage: 'memory'
        })
        expect(info).toHaveBeenCalledWith(
          expect.stringContaining('is from a foreign source')
        )
      } finally {
        info.mockRestore()
      }
    })

    it('imports files from allowed remote urls', async () => {
      const fetch = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(new Response('Remote cover'))
      const info = vi.spyOn(app.logger, 'info').mockImplementation(() => {})
      const url = 'https://covers.example.com/novel.txt'
      const file = createForeignFile('novel.txt', url)
      try {
        const imported = await app.adapter.addForeignAssets(storage, [file])
        expect(fetch).toHaveBeenCalledWith(
          url,
          expect.objectContaining({ redirect: 'manual' })
        )
        expect(imported).toHaveLength(1)
        expect(storage.dataByKey.get(file.key)?.toString()).toBe(
          'Remote cover'
        )
      } finally {
        fetch.mockRestore()
        info.mockRestore()
      }
    })

    it('rejects redirects and error responses of allowed sources', async () => {
      // A real server, as only real responses tell what `fetch()` follows:
      const server = http.createServer((req, res) => {
        if (req.url === '/moved.txt') {
          res.writeHead(302, { location: 'https://elsewhere.example.com/' })
        } else {
          res.writeHead(404)
        }
        res.end('Not here')
      })
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
      const { port } = server.address() as { port: number }
      const source = `http://127.0.0.1:${port}`
      allowedImports.push(`${source}/**`)
      const info = vi.spyOn(app.logger, 'info').mockImplementation(() => {})
      try {
        for (const [name, status] of [
          ['moved.txt', 302],
          ['missing.txt', 404]
        ]) {
          const url = `${source}/${name}`
          await expect(
            app.adapter.addForeignAssets(storage, [
              createForeignFile(`${name}`, url)
            ])
          ).rejects.toThrow(
            `Unable to import asset from '${url}': status ${status}`
          )
        }
      } finally {
        allowedImports.pop()
        info.mockRestore()
        await new Promise(resolve => server.close(resolve))
      }
    })

    it('rejects files from allowed sources larger than `maxSize`', async () => {
      // Once with `Content-Length`, once chunked without it:
      const server = http.createServer((req, res) => {
        const data = 'x'.repeat(2000)
        if (req.url === '/sized.txt') {
          res.writeHead(200, { 'content-length': data.length })
          res.end(data)
        } else {
          res.write(data.slice(0, 1000))
          res.end(data.slice(1000))
        }
      })
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
      const { port } = server.address() as { port: number }
      const source = `http://127.0.0.1:${port}`
      allowedImports.push(`${source}/**`)
      const info = vi.spyOn(app.logger, 'info').mockImplementation(() => {})
      try {
        for (const name of ['sized.txt', 'streamed.txt']) {
          const url = `${source}/${name}`
          const file = createForeignFile(name, url)
          await expect(
            app.adapter.addForeignAssets(storage, [file], null, {
              maxSize: '1kB'
            })
          ).rejects.toThrow(
            `Unable to import asset from '${url}': larger than 1 kB`
          )
          expect(storage.dataByKey.has(file.key)).toBe(false)
        }
      } finally {
        allowedImports.pop()
        info.mockRestore()
        await new Promise(resolve => server.close(resolve))
      }
    })

    it('rejects files from sources that are not allowed', async () => {
      const file = createForeignFile(
        'secret.txt',
        'https://elsewhere.example.com/secret.txt'
      )
      await expect(
        app.adapter.addForeignAssets(storage, [file])
      ).rejects.toThrow(
        `Unable to import asset from foreign source: 'secret.txt' ` +
        `('https://elsewhere.example.com/secret.txt'): ` +
        'The source needs to be explicitly allowed.'
      )
      expect(storage.dataByKey.has(file.key)).toBe(false)
    })

    it('rejects imported files of model writes with other key formats', async () => {
      const fetch = vi.spyOn(globalThis, 'fetch')
      try {
        await expect(
          Document.query().insert({
            file: {
              key: '../escape.txt',
              name: 'escape.txt',
              type: 'text/plain',
              url: 'https://covers.example.com/escape.txt'
            } as AssetFile
          })
        ).rejects.toThrow(`Invalid asset key for file 'escape.txt'`)
        expect(fetch).not.toHaveBeenCalled()
        expect(storage.dataByKey.has('../escape.txt')).toBe(false)
      } finally {
        fetch.mockRestore()
      }
    })

    it('rejects unknown files without data or url', async () => {
      const file = createForeignFile('lost.txt')
      await expect(
        app.adapter.addForeignAssets(storage, [file])
      ).rejects.toThrow(
        `Unable to import asset from foreign source: 'lost.txt' ` +
        `('${file.key}')`
      )
    })

    it('reuses already imported assets for all files with the same key', async () => {
      const [asset]: any[] = await app.adapter.createAssets(storage, [
        await createUploadedFile('known.txt', 'known')
      ])
      const first = { key: asset.key, name: 'first.txt' } as AssetFile
      const second = { key: asset.key, name: 'second.txt' } as AssetFile
      const imported = await app.adapter.addForeignAssets(storage, [
        first,
        second
      ])
      expect(imported).toEqual([])
      expect(first).toMatchObject({ name: 'known.txt', type: 'text/plain' })
      expect(second).toMatchObject({ name: 'known.txt', type: 'text/plain' })
    })
  })

  describe('handleModifiedAssets()', () => {
    it('ignores files without data', async () => {
      const file = createForeignFile('unchanged.txt')
      expect(await app.adapter.handleModifiedAssets(storage, [file])).toEqual(
        []
      )
    })

    it('rejects modified files without an asset', async () => {
      const file = AssetFile.create({ name: 'orphan.txt', data: 'orphan' })
      await expect(
        app.adapter.handleModifiedAssets(storage, [file])
      ).rejects.toThrow(
        `Unable to update modified asset from memory source: 'orphan.txt' ` +
        `('${file.key}')`
      )
    })
  })

  describe('releaseUnusedAssets()', () => {
    const day = 24 * 60 * 60 * 1000

    // Creates an asset without references that last changed two days ago,
    // after its creation if it is unused, or at its creation if unsaved:
    async function createExpiredAsset(name: string, isUnused: boolean) {
      const file = await createUploadedFile(name, name)
      await app.adapter.createAssets(storage, [file], 0)
      const updatedAt = new Date(Date.now() - 2 * day)
      const createdAt = isUnused ? new Date(Date.now() - 3 * day) : updatedAt
      await Asset.knex()(Asset.tableName)
        .where('key', file.key)
        .update({ createdAt, updatedAt })
      return file.key
    }

    it('runs through `app.deleteExpiredRecords()`', async () => {
      const unusedKey = await createExpiredAsset('expired-unused.txt', true)
      const unsavedKey = await createExpiredAsset('expired-unsaved.txt', false)
      await app.adapter.deleteExpiredRecords()
      for (const key of [unusedKey, unsavedKey]) {
        expect(await Asset.query().findOne('key', key)).toBeUndefined()
        expect(storage.dataByKey.has(key)).toBe(false)
      }
    })

    it('keeps assets with `false` durations', async () => {
      const unusedKey = await createExpiredAsset('kept-unused.txt', true)
      const unsavedKey = await createExpiredAsset('kept-unsaved.txt', false)
      const assets = app.adapter.config.assets
      const { deleteUnusedAfter, deleteUnsavedAfter } = assets
      const getReleasedKeys = async () =>
        (await app.adapter.releaseUnusedAssets()).map((asset: any) => asset.key)
      try {
        assets.deleteUnusedAfter = false
        assets.deleteUnsavedAfter = false
        expect(await getReleasedKeys()).toEqual([])
        assets.deleteUnsavedAfter = '24h'
        expect(await getReleasedKeys()).toEqual([unsavedKey])
        assets.deleteUnusedAfter = '24h'
        assets.deleteUnsavedAfter = false
        expect(await getReleasedKeys()).toEqual([unusedKey])
      } finally {
        Object.assign(assets, { deleteUnusedAfter, deleteUnsavedAfter })
      }
    })

    it('removes unreferenced assets and their files', async () => {
      const file = await createUploadedFile('unused.txt', 'unused')
      await app.adapter.createAssets(storage, [file], 0)
      const released: any[] = await app.adapter.releaseUnusedAssets({
        olderThan: 0
      })
      expect(released.map(asset => asset.key)).toContain(file.key)
      expect(storage.dataByKey.has(file.key)).toBe(false)
      expect(await Asset.query().findOne('key', file.key)).toBeUndefined()
    })

    it('keeps referenced assets', async () => {
      const file = await createUploadedFile('used.txt', 'used')
      await app.adapter.createAssets(storage, [file], 1)
      const released: any[] = await app.adapter.releaseUnusedAssets({
        olderThan: 0
      })
      expect(released.map(asset => asset.key)).not.toContain(file.key)
      expect(await Asset.query().findOne('key', file.key)).toBeDefined()
    })

    it('rejects invalid durations', async () => {
      const file = await createUploadedFile('pending.txt', 'pending')
      await app.adapter.createAssets(storage, [file], 0)
      await expect(
        app.adapter.releaseUnusedAssets({ olderThan: 'soon' })
      ).rejects.toThrow(
        `Invalid duration for 'olderThan': 'soon'. Use a duration, or ` +
        '`false` to keep the assets.'
      )
      expect(storage.dataByKey.has(file.key)).toBe(true)
      expect(await Asset.query().findOne('key', file.key)).toBeDefined()
    })

    it('emits errors of files that cannot be removed', async () => {
      const file = await createUploadedFile('stuck.txt', 'stuck')
      await app.adapter.createAssets(storage, [file], 0)
      const error = new Error('Storage is read-only')
      const removeFile = vi
        .spyOn(storage, 'removeFile')
        .mockRejectedValue(error)
      const onError = vi.fn()
      app.on('error', onError)
      try {
        const released: any[] = await app.adapter.releaseUnusedAssets({
          olderThan: 0
        })
        const asset = released.find(asset => asset.key === file.key)
        expect(asset?.error).toBe(error)
        expect(onError).toHaveBeenCalledWith(error)
        // The asset is deleted nevertheless.
        expect(await Asset.query().findOne('key', file.key)).toBeUndefined()
      } finally {
        app.off('error', onError)
        removeFile.mockRestore()
      }
    })
  })

  describe('rollback handling', () => {
    it('removes imported files again when the transaction is rolled back', async () => {
      const info = vi.spyOn(console, 'info').mockImplementation(() => {})
      try {
        const trx = await Document.startTransaction()
        const document = await Document.query(trx).insertAndFetch({
          file: AssetFile.create({ name: 'draft.txt', data: 'draft' })
        })
        const { key } = document.file!
        expect(storage.dataByKey.has(key)).toBe(true)
        await trx.rollback(new Error('Rolled back'))
        // Nobody awaits the removal, so we wait for it:
        await vi.waitFor(() => expect(storage.dataByKey.has(key)).toBe(false))
        expect(info).toHaveBeenCalledWith(
          `Received 'Error: Rolled back', removing imported files again: ` +
          `'draft.txt'`
        )
      } finally {
        info.mockRestore()
      }
    })

    it('removes imported files again when a transaction handler throws', async () => {
      const info = vi.spyOn(console, 'info').mockImplementation(() => {})
      let key: string
      try {
        await expect(
          Document.transaction(async trx => {
            const document = await Document.query(trx).insertAndFetch({
              file: AssetFile.create({ name: 'failed.txt', data: 'failed' })
            })
            key = document.file!.key
            expect(storage.dataByKey.has(key)).toBe(true)
            throw new Error('Handler failed')
          })
        ).rejects.toThrow('Handler failed')
        await vi.waitFor(() => expect(storage.dataByKey.has(key)).toBe(false))
      } finally {
        info.mockRestore()
      }
    })

    it('emits errors of imported files that cannot be removed', async () => {
      const info = vi.spyOn(console, 'info').mockImplementation(() => {})
      const error = new Error('Storage is read-only')
      const removeFile = vi
        .spyOn(storage, 'removeFile')
        .mockRejectedValue(error)
      const onError = vi.fn()
      app.on('error', onError)
      try {
        const trx = await Document.startTransaction()
        await Document.query(trx).insert({
          file: AssetFile.create({ name: 'stuck.txt', data: 'stuck' })
        })
        await trx.rollback(new Error('Rolled back'))
        await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(error))
      } finally {
        app.off('error', onError)
        removeFile.mockRestore()
        info.mockRestore()
      }
    })
  })
})

describe('asset handling across storages', () => {
  class Book extends Model {
    declare id: number
    declare cover: AssetFile | null
    declare scan: AssetFile | null

    static override properties: ModelProperties = {
      cover: { type: 'object', nullable: true },
      scan: { type: 'object', nullable: true }
    }

    static override assets = {
      cover: { storage: 'covers' },
      scan: { storage: 'scans', maxSize: '1kB' }
    }
  }
  class Asset extends AssetMixin(Model) {}
  const app = createTestApp({ models: { Book, Asset } })
  const covers = new MemoryStorage(app, 'covers', {} as StorageConfig)
  const scans = new MemoryStorage(app, 'scans', {} as StorageConfig)
  app.addStorage(covers)
  app.addStorage(scans)

  beforeAll(async () => {
    await createTestDatabase(app)
  })

  afterAll(async () => {
    await destroyTestApp(app)
  })

  // Returns the cover as the admin sends it back, signed:
  async function createCover(data: string) {
    const book = await Book.query().insertAndFetch({
      cover: AssetFile.create({ name: 'cover.txt', data })
    })
    return JSON.parse(JSON.stringify(book)).cover as AssetFile
  }

  it('copies files of other storages under a new key', async () => {
    const cover = await createCover('Emma')
    const info = vi.spyOn(app.logger, 'info').mockImplementation(() => {})
    try {
      // The copy's properties are merged into the passed file:
      const coverKey = cover.key
      const book = await Book.query().insertAndFetch({ scan: cover })
      const { key } = book.scan!
      expect(key).not.toBe(coverKey)
      expect(scans.dataByKey.get(key)?.toString()).toBe('Emma')
      expect(await Asset.query().findOne('key', key)).toMatchObject({
        count: 1,
        storage: 'scans'
      })
      expect(await Asset.query().findOne('key', coverKey)).toMatchObject({
        count: 1,
        storage: 'covers'
      })
      expect(info).toHaveBeenCalledWith(
        expect.stringContaining('is from storage')
      )
    } finally {
      info.mockRestore()
    }
  })

  it('reuses files of the same storage', async () => {
    const cover = await createCover('Persuasion')
    const book = await Book.query().insertAndFetch({ cover })
    expect(book.cover!.key).toBe(cover.key)
    expect(covers.dataByKey.get(cover.key)?.toString()).toBe('Persuasion')
    expect(covers.dataByKey.size).toBe(2)
    expect(await Asset.query().findOne('key', cover.key)).toMatchObject({
      count: 2,
      storage: 'covers'
    })
  })

  it('rejects copies of files larger than `maxSize`', async () => {
    const cover = await createCover('x'.repeat(2000))
    const { size } = scans.dataByKey
    const info = vi.spyOn(app.logger, 'info').mockImplementation(() => {})
    try {
      await expect(Book.query().insert({ scan: cover })).rejects.toThrow(
        `Unable to copy asset 'cover.txt' to storage 'scans': larger than 1 kB`
      )
      expect(scans.dataByKey.size).toBe(size)
    } finally {
      info.mockRestore()
    }
  })
})

describe('asset urls', () => {
  class UrlStorage extends MemoryStorage {
    override _getFileUrl(file: AssetFile) {
      return new URL(file.key, this.url).toString()
    }
  }

  class Poster extends Model {
    declare id: number
    declare image: AssetFile | null
    declare scan: AssetFile | null

    static override properties: ModelProperties = {
      image: { type: 'object', nullable: true },
      scan: { type: 'object', nullable: true }
    }

    static override assets = {
      image: { storage: 'images' },
      scan: { storage: 'scans' }
    }
  }
  class Asset extends AssetMixin(Model) {}
  const app = createTestApp({ models: { Poster, Asset } })
  const images = new UrlStorage(app, 'images', {
    url: 'https://old.example.com/'
  } as StorageConfig)
  const scans = new UrlStorage(app, 'scans', {
    url: 'https://scans.example.com/',
    public: false
  } as StorageConfig)
  app.addStorage(images)
  app.addStorage(scans)

  beforeAll(async () => {
    await createTestDatabase(app)
  })

  afterAll(async () => {
    await destroyTestApp(app)
  })

  afterEach(() => {
    images.url = 'https://old.example.com/'
  })

  // SQLite returns JSON columns as text:
  const parseColumn = (value: unknown) =>
    typeof value === 'string' ? JSON.parse(value) : value

  it('stores files without url and signature', async () => {
    const poster = await Poster.query().insertAndFetch({
      image: AssetFile.create({ name: 'stored.jpg', data: 'stored' })
    })
    const { key } = poster.image!
    expect(poster.image!.url).toBe(`https://old.example.com/${key}`)
    const json = JSON.parse(JSON.stringify(poster))
    await Poster.query().patchById(poster.id, { image: json.image })
    const row = await app.adapter
      .knex(Poster.tableName)
      .where('id', poster.id)
      .first()
    const image = parseColumn(row.image)
    expect(image).toMatchObject({ key, name: 'stored.jpg' })
    expect(image).not.toHaveProperty('url')
    expect(image).not.toHaveProperty('signature')
    const asset = await app.adapter
      .knex(Asset.tableName)
      .where('key', key)
      .first()
    expect(parseColumn(asset.file)).not.toHaveProperty('url')
  })

  it('reads the url of the storage, also over stored urls', async () => {
    const poster = await Poster.query().insertAndFetch({
      image: AssetFile.create({ name: 'moved.jpg', data: 'moved' })
    })
    const { key } = poster.image!
    await app.adapter
      .knex(Poster.tableName)
      .where('id', poster.id)
      .update({
        image: JSON.stringify({
          ...poster.image,
          url: 'https://stale.example.com/moved.jpg'
        })
      })
    images.url = 'https://new.example.com/'
    const loaded = (await Poster.query().findById(poster.id))!
    expect(loaded.image!.url).toBe(`https://new.example.com/${key}`)
    const json = loaded.toJSON()
    expect(json.image!.url).toBe(`https://new.example.com/${key}`)
    expect(images.verifyAssetFile(json.image!)).toBe(true)
    const asset = (await Asset.query().findOne('key', key))!
    expect(asset.file.url).toBe(`https://new.example.com/${key}`)
  })

  it('gives copies to private storages no url', async () => {
    const poster = await Poster.query().insertAndFetch({
      image: AssetFile.create({ name: 'copied.jpg', data: 'copied' })
    })
    const { key } = poster.image!
    const info = vi.spyOn(app.logger, 'info').mockImplementation(() => {})
    try {
      // The copy changes the passed file in place, and `insert()` returns it
      // without reading it again:
      const copy = await Poster.query().insert({ scan: poster.image })
      expect(copy.scan!.key).not.toBe(key)
      expect(copy.scan).not.toHaveProperty('url')
    } finally {
      info.mockRestore()
    }
  })

  it('gives files of private storages no url', async () => {
    const poster = await Poster.query().insertAndFetch({
      scan: AssetFile.create({ name: 'private.pdf', data: 'private' })
    })
    expect(poster.scan).not.toHaveProperty('url')
    const loaded = (await Poster.query().findById(poster.id))!
    expect(loaded.scan).not.toHaveProperty('url')
    expect(loaded.toJSON().scan).not.toHaveProperty('url')
  })
})

describe('asset reference counting', () => {
  class Album extends Model {
    declare id: number
    declare cover: AssetFile | null
    declare photos: AssetFile[] | null
    declare tracks: Track[]

    static override properties: ModelProperties = {
      cover: { type: 'object', nullable: true },
      photos: { type: 'array', items: { type: 'object' }, nullable: true }
    }

    static override relations = {
      tracks: {
        relation: 'hasMany',
        from: 'Album.id',
        to: 'Track.albumId',
        owner: true
      }
    } as any

    static override assets = {
      cover: { storage: 'memory' },
      photos: { storage: 'memory' }
    }
  }

  class Track extends Model {
    declare id: number
    declare albumId: number | null
    declare artwork: AssetFile | null

    static override properties: ModelProperties = {
      albumId: { type: 'integer', nullable: true },
      artwork: { type: 'object', nullable: true }
    }

    static override assets = {
      artwork: { storage: 'memory' }
    }
  }

  class Asset extends AssetMixin(Model) {}
  const app = createApp({ Album, Track, Asset })
  const storage = app.getStorage('memory') as MemoryStorage

  beforeAll(async () => {
    await createTestDatabase(app)
  })

  afterAll(async () => {
    await destroyTestApp(app)
  })

  // Stores a file like the upload route, and returns it as the admin sends it
  // back, signed and not persisted yet:
  async function upload(name: string) {
    const file = AssetFile.create({ name, data: name })
    await storage.addFile(file, Buffer.from(name))
    storage.signAssetFile(file)
    await app.adapter.createAssets(storage, [file], 0)
    // Uploads happen before their data is saved, and the release tells never
    // persisted assets by `updatedAt = createdAt`, so backdate both:
    const date = new Date(Date.now() - 1000)
    await Asset.knex()(Asset.tableName)
      .where('key', file.key)
      .update({ createdAt: date, updatedAt: date })
    return copy(file)
  }

  // Copies data like the clipboard, through JSON:
  function copy<T>(data: T): T {
    return JSON.parse(JSON.stringify(data))
  }

  async function getCount(file: AssetFile) {
    const asset = await Asset.query().findOne('key', file.key)
    return asset?.count
  }

  async function withDeleteUnusedAfter(
    duration: string | number,
    callback: () => Promise<void>
  ) {
    const assets = app.adapter.config.assets
    const { deleteUnusedAfter } = assets
    assets.deleteUnusedAfter = duration
    try {
      await callback()
    } finally {
      assets.deleteUnusedAfter = deleteUnusedAfter
    }
  }

  it('counts one asset for an upload stored in several records', async () => {
    const file = await upload('shared.jpg')
    await Album.query().insert({ cover: copy(file) })
    await Album.query().insert({ cover: copy(file) })
    expect(await Asset.query().where('key', file.key)).toHaveLength(1)
    expect(await getCount(file)).toBe(2)
  })

  it('reuses persisted assets stored in other records', async () => {
    const album = await Album.query().insertAndFetch({
      cover: await upload('persisted.jpg')
    })
    const { cover } = copy(album)
    await Album.query().insert({ cover })
    expect(await getCount(cover!)).toBe(2)
  })

  it('counts down when files are replaced or records deleted', async () => {
    const file = await upload('replaced.jpg')
    const first = await Album.query().insertAndFetch({ cover: copy(file) })
    const second = await Album.query().insertAndFetch({ cover: copy(file) })
    const other = await upload('other.jpg')
    await Album.query().patchById(first.id, { cover: other })
    expect(await getCount(file)).toBe(1)
    expect(await getCount(other)).toBe(1)
    await Album.query().deleteById(second.id)
    expect(await getCount(file)).toBe(0)
    await Album.query().patchById(first.id, { cover: null })
    expect(await getCount(other)).toBe(0)
  })

  it('counts each occurrence of a file in one property', async () => {
    const file = await upload('repeated.jpg')
    const album = await Album.query().insertAndFetch({
      photos: [copy(file), copy(file)]
    })
    expect(await getCount(file)).toBe(2)
    await Album.query().patchById(album.id, {
      photos: [copy(file), copy(file), copy(file)]
    })
    expect(await getCount(file)).toBe(3)
    await Album.query().patchById(album.id, { photos: [copy(file)] })
    expect(await getCount(file)).toBe(1)
    await Album.query().patchById(album.id, { photos: [] })
    expect(await getCount(file)).toBe(0)
  })

  it('counts added and removed files of several keys together', async () => {
    const first = await upload('first.jpg')
    const second = await upload('second.jpg')
    const album = await Album.query().insertAndFetch({
      photos: [copy(first), copy(first), copy(second)]
    })
    expect(await getCount(first)).toBe(2)
    expect(await getCount(second)).toBe(1)
    await Album.query().patchById(album.id, {
      photos: [copy(second), copy(second), copy(second)]
    })
    expect(await getCount(first)).toBe(0)
    expect(await getCount(second)).toBe(3)
  })

  it('counts a file stored in several properties of a record', async () => {
    const file = await upload('cover-and-photo.jpg')
    const album = await Album.query().insertAndFetch({
      cover: copy(file),
      photos: [copy(file)]
    })
    expect(await getCount(file)).toBe(2)
    await Album.query().patchById(album.id, { cover: null })
    expect(await getCount(file)).toBe(1)
  })

  it('counts a file stored in several records of a graph', async () => {
    const file = await upload('artwork.jpg')
    const album = await Album.query().insertGraphAndFetch({
      tracks: [{ artwork: copy(file) }, { artwork: copy(file) }]
    })
    expect(await getCount(file)).toBe(2)
    await Track.query().deleteById(album.tracks[0].id)
    expect(await getCount(file)).toBe(1)
    await Track.query().deleteById(album.tracks[1].id)
    expect(await getCount(file)).toBe(0)
  })

  it('counts a file in all records that a query deletes', async () => {
    const file = await upload('deleted.jpg')
    const albums = await Promise.all([
      Album.query().insertAndFetch({ cover: copy(file) }),
      Album.query().insertAndFetch({ cover: copy(file) }),
      Album.query().insertAndFetch({ cover: copy(file) })
    ])
    expect(await getCount(file)).toBe(3)
    const ids = albums.map(album => album.id)
    await Album.query().whereIn('id', ids).delete()
    expect(await getCount(file)).toBe(0)
  })

  it('counts a file in all records that a query patches', async () => {
    const file = await upload('patched.jpg')
    const albums = await Promise.all([
      Album.query().insertAndFetch({ cover: null }),
      Album.query().insertAndFetch({ cover: null })
    ])
    const ids = albums.map(album => album.id)
    await Album.query()
      .whereIn('id', ids)
      .patch({ cover: copy(file) })
    expect(await getCount(file)).toBe(2)
    await Album.query().whereIn('id', ids).patch({ cover: null })
    expect(await getCount(file)).toBe(0)
  })

  it('counts no references for patches without records', async () => {
    const file = await upload('missing.jpg')
    await Album.query().patchById(-1, { cover: copy(file) })
    expect(await getCount(file)).toBe(0)
  })

  it('releases files at the next run after their last reference without delay', async () => {
    await withDeleteUnusedAfter(0, async () => {
      const album = await Album.query().insertAndFetch({
        cover: await upload('released.jpg')
      })
      const { key } = album.cover!
      await Album.query().patchById(album.id, { cover: null })
      expect(storage.dataByKey.has(key)).toBe(true)
      await app.adapter.deleteExpiredRecords()
      expect(await Asset.query().findOne('key', key)).toBeUndefined()
      expect(storage.dataByKey.has(key)).toBe(false)
    })
  })

  it('keeps unsaved uploads for `deleteUnsavedAfter` without delay for unused ones', async () => {
    await withDeleteUnusedAfter(0, async () => {
      const pending = await upload('pending.jpg')
      await app.adapter.deleteExpiredRecords()
      expect(await getCount(pending)).toBe(0)
      expect(storage.dataByKey.has(pending.key)).toBe(true)
      await Album.query().insert({ cover: pending })
      expect(await getCount(pending)).toBe(1)
    })
  })

  it('keeps released files for `deleteUnusedAfter`', async () => {
    const album = await Album.query().insertAndFetch({
      cover: await upload('restored.jpg')
    })
    // The copy of a deleted record can be stored again:
    const { cover } = copy(album)
    await Album.query().deleteById(album.id)
    expect(await getCount(cover!)).toBe(0)
    await app.adapter.releaseUnusedAssets()
    await Album.query().insert({ cover })
    expect(await getCount(cover!)).toBe(1)
  })
})

describe('asset references', () => {
  class Album extends Model {
    declare id: number
    declare cover: AssetFile | null
    declare photos: (AssetFile | null)[] | null

    static override properties: ModelProperties = {
      cover: { type: 'object', nullable: true },
      photos: {
        type: 'array',
        items: { type: 'object', nullable: true },
        nullable: true
      }
    }

    static override assets = {
      cover: { storage: 'memory', readDimensions: true },
      photos: { storage: 'memory' }
    }
  }

  class Track extends Model {
    declare id: number
    declare artwork: AssetFile | null

    static override properties: ModelProperties = {
      artwork: { type: 'object', nullable: true }
    }

    static override assets = {
      artwork: { storage: 'memory' }
    }
  }

  class Clip extends Model {
    declare id: number
    declare hidden: boolean
    declare video: AssetFile | null

    static override properties: ModelProperties = {
      hidden: { type: 'boolean', default: false },
      video: { type: 'object', nullable: true }
    }

    static override scopes = {
      default: (query: any) => query.where('hidden', false)
    }

    static override assets = {
      video: { storage: 'memory' }
    }
  }

  class Page extends Model {
    declare id: number
    declare content: Record<string, any> | null

    static override properties: ModelProperties = {
      content: { type: 'object', nullable: true }
    }

    static override assets = {
      '**.file': { storage: 'memory' },
      '**.files': { storage: 'memory' }
    }
  }

  class Article extends Model {
    declare id: number
    declare content: Record<string, any> | null

    static override properties: ModelProperties = {
      content: { type: 'object', nullable: true }
    }

    // Overlapping data paths that both reach the files of `content.items`:
    static override assets = {
      'content.items[**].file': { storage: 'memory', readDimensions: true },
      '**.file': { storage: 'memory' }
    }
  }

  class Brochure extends Model {
    declare id: number
    declare content: Record<string, any> | null

    static override properties: ModelProperties = {
      content: { type: 'object', nullable: true }
    }

    // Overlapping data paths with different storages:
    static override assets = {
      'content.items[**].file': { storage: 'memory' },
      '**.file': { storage: 'other' }
    }
  }

  class Asset extends AssetMixin(Model) {}
  const app = createApp({
    Album,
    Track,
    Clip,
    Page,
    Article,
    Brochure,
    Asset
  })
  app.addStorage(new MemoryStorage(app, 'other', {} as StorageConfig))
  const storage = app.getStorage('memory') as MemoryStorage

  beforeAll(async () => {
    await createTestDatabase(app)
  })

  afterAll(async () => {
    await destroyTestApp(app)
  })

  // Stores a file like the upload route, and returns it as the admin sends it
  // back, signed and not persisted yet:
  async function upload(name: string) {
    const file = AssetFile.create({ name, data: name })
    await storage.addFile(file, Buffer.from(name))
    storage.signAssetFile(file)
    await app.adapter.createAssets(storage, [file], 0)
    // Uploads happen before their data is saved, and the release tells never
    // persisted assets by `updatedAt = createdAt`, so backdate both:
    const date = new Date(Date.now() - 1000)
    await Asset.knex()(Asset.tableName)
      .where('key', file.key)
      .update({ createdAt: date, updatedAt: date })
    return copy(file)
  }

  // Copies data like the clipboard, through JSON:
  function copy<T>(data: T): T {
    return JSON.parse(JSON.stringify(data))
  }

  async function getCount(file: AssetFile) {
    const asset = await Asset.query().findOne('key', file.key)
    return asset?.count
  }

  async function withDeleteUnusedAfter(
    duration: string | number,
    callback: () => Promise<void>
  ) {
    const assets = app.adapter.config.assets
    const { deleteUnusedAfter } = assets
    assets.deleteUnusedAfter = duration
    try {
      await callback()
    } finally {
      assets.deleteUnusedAfter = deleteUnusedAfter
    }
  }

  // Simulates writes that skip the asset hooks, e.g. of scripts and seeds:
  async function insertWithoutHooks(data: Record<string, unknown>) {
    const [row] = await Track.knex()(Track.tableName)
      .insert({ artwork: JSON.stringify(data.artwork) })
      .returning('id')
    return row.id ?? row
  }

  it('finds every place that stores a file', async () => {
    const file = await upload('everywhere.jpg')
    const other = await upload('elsewhere.jpg')
    const album = await Album.query().insertAndFetch({
      cover: copy(file),
      photos: [copy(other), copy(file)]
    })
    const track = await Track.query().insertAndFetch({ artwork: copy(file) })
    const references = await app.adapter.getAssetReferences({
      keys: [file.key]
    })
    expect(
      references.map(({ model, id, dataPath, storage }) => ({
        model,
        id,
        dataPath,
        storage
      }))
    ).toEqual(
      expect.arrayContaining([
        { model: 'Album', id: album.id, dataPath: 'cover', storage: 'memory' },
        {
          model: 'Album',
          id: album.id,
          dataPath: 'photos/1',
          storage: 'memory'
        },
        {
          model: 'Track',
          id: track.id,
          dataPath: 'artwork',
          storage: 'memory'
        }
      ])
    )
    expect(references).toHaveLength(3)
    expect(references[0]).toMatchObject({
      key: file.key,
      file: { key: file.key }
    })
  })

  it('includes the asset config that each file was found through', async () => {
    const file = await upload('configured.jpg')
    await Album.query().insert({ cover: copy(file), photos: [copy(file)] })
    const references = await app.adapter.getAssetReferences({
      keys: [file.key]
    })
    expect(
      references.map(({ dataPath, config }) => ({ dataPath, config }))
    ).toEqual(
      expect.arrayContaining([
        {
          dataPath: 'cover',
          config: { storage: 'memory', readDimensions: true }
        },
        { dataPath: 'photos/0', config: { storage: 'memory' } }
      ])
    )
  })

  it('matches keys exactly, not as text', async () => {
    const file = await upload('exact.jpg')
    // The name contains the key, which the text search finds:
    const other = await upload('other.jpg')
    const artwork = { ...copy(other), name: file.key } as AssetFile
    storage.signAssetFile(artwork)
    await Track.query().insert({ artwork })
    expect(await app.adapter.getAssetReferences({ keys: [file.key] })).toEqual(
      []
    )
  })

  it('finds the references of all files without keys', async () => {
    const file = await upload('listed.jpg')
    await Track.query().insert({ artwork: copy(file) })
    const references = await app.adapter.getAssetReferences({
      models: ['Track']
    })
    expect(references.map(reference => reference.key)).toContain(file.key)
    expect(references.every(reference => reference.model === 'Track')).toBe(
      true
    )
  })

  it('rejects unknown models', async () => {
    await expect(
      app.adapter.getAssetReferences({ models: ['Unknown'] })
    ).rejects.toThrow(`Unknown model: 'Unknown'.`)
  })

  it('filters references by storage', async () => {
    const file = await upload('stored.jpg')
    await Track.query().insert({ artwork: copy(file) })
    expect(
      await app.adapter.getAssetReferences({
        keys: [file.key],
        storage: 'other'
      })
    ).toEqual([])
    expect(
      await app.adapter.getAssetReferences({
        keys: [file.key],
        storage: 'memory'
      })
    ).toHaveLength(1)
  })

  it('keeps referenced files and corrects their count', async () => {
    const warn = vi.spyOn(app.logger, 'warn').mockImplementation(() => {})
    try {
      await withDeleteUnusedAfter(0, async () => {
        const file = await upload('missed.jpg')
        const track = await Track.query().insertAndFetch({
          artwork: copy(file)
        })
        await insertWithoutHooks({ artwork: copy(file) })
        // Without the counted reference, the next run would release the file:
        await Track.query().deleteById(track.id)
        await app.adapter.deleteExpiredRecords()
        expect(await getCount(file)).toBe(1)
        expect(storage.dataByKey.has(file.key)).toBe(true)
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining('has 1 references but a count of 0')
        )
      })
    } finally {
      warn.mockRestore()
    }
  })

  it('recounts the references of all assets', async () => {
    const missed = await upload('recount-missed.jpg')
    const left = await upload('recount-left.jpg')
    const pending = await upload('recount-pending.jpg')
    await Track.query().insert({ artwork: copy(missed) })
    await insertWithoutHooks({ artwork: copy(missed) })
    const track = await Track.query().insertAndFetch({ artwork: copy(left) })
    await Track.knex()(Track.tableName).where('id', track.id).delete()
    const { changed, missing } = await app.adapter.recountAssets()
    const countsByKey = Object.fromEntries(
      changed.map(({ asset, count }) => [asset.key, [asset.count, count]])
    )
    expect(countsByKey[missed.key]).toEqual([1, 2])
    expect(countsByKey[left.key]).toEqual([1, 0])
    expect(countsByKey[pending.key]).toBeUndefined()
    expect(missing).toEqual([])
    expect((await Asset.query().findOne('key', missed.key))?.count).toBe(2)
    expect((await Asset.query().findOne('key', left.key))?.count).toBe(0)
    expect((await app.adapter.recountAssets()).changed).toEqual([])
  })

  it('only reports wrong counts in a dry run', async () => {
    const file = await upload('recount-dry.jpg')
    await insertWithoutHooks({ artwork: copy(file) })
    const { changed } = await app.adapter.recountAssets({ dryRun: true })
    expect(changed).toContainEqual({
      asset: expect.objectContaining({ key: file.key, count: 0 }),
      count: 1
    })
    expect((await Asset.query().findOne('key', file.key))?.count).toBe(0)
    await app.adapter.recountAssets()
  })

  it('creates the missing assets of referenced files', async () => {
    const file = await upload('recount-missing.jpg')
    const track = await Track.query().insertAndFetch({ artwork: copy(file) })
    await Asset.knex()(Asset.tableName).where('key', file.key).delete()
    // Files without assets can't be stored in other places:
    const { artwork } = copy(track)
    await expect(Track.query().insert({ artwork })).rejects.toThrow(
      `Unable to import asset from foreign source: 'recount-missing.jpg'`
    )
    const { missing } = await app.adapter.recountAssets()
    expect(missing).toEqual([
      {
        key: file.key,
        references: [expect.objectContaining({ id: track.id })]
      }
    ])
    expect(await Asset.query().findOne('key', file.key)).toMatchObject({
      count: 1,
      storage: 'memory',
      file: { name: 'recount-missing.jpg' }
    })
    await Track.query().insert({ artwork: copy(track).artwork })
    expect((await Asset.query().findOne('key', file.key))?.count).toBe(2)
  })

  it('reports referenced files that are lost from their storage', async () => {
    const file = await upload('recount-lost.jpg')
    const track = await Track.query().insertAndFetch({ artwork: copy(file) })
    await Asset.knex()(Asset.tableName).where('key', file.key).delete()
    storage.dataByKey.delete(file.key)
    const { missing, lost } = await app.adapter.recountAssets()
    expect(missing).toEqual([])
    expect(lost).toEqual([
      {
        key: file.key,
        references: [expect.objectContaining({ id: track.id })]
      }
    ])
    expect(await Asset.query().findOne('key', file.key)).toBeUndefined()
  })

  it('finds files of records that default scopes hide', async () => {
    const file = await upload('hidden.mp4')
    await Clip.query().insert({ hidden: true, video: copy(file) })
    const references = await app.adapter.getAssetReferences({
      keys: [file.key]
    })
    expect(references).toHaveLength(1)
    expect(references[0]).toMatchObject({ model: 'Clip', dataPath: 'video' })
  })

  it('finds keys that JSON escapes', async () => {
    const file = await upload('quoted."x\\y')
    await Track.query().insert({ artwork: copy(file) })
    expect(
      await app.adapter.getAssetReferences({ keys: [file.key] })
    ).toHaveLength(1)
  })

  it('counts and finds files at wildcard data paths', async () => {
    const file = await upload('nested.jpg')
    const page = await Page.query().insertAndFetch({
      content: {
        header: { file: copy(file) },
        items: [{ file: copy(file) }, { text: 'Text' }]
      }
    })
    expect(await getCount(file)).toBe(2)
    const references = await app.adapter.getAssetReferences({
      keys: [file.key]
    })
    expect(references.map(reference => reference.dataPath).sort()).toEqual([
      'content/header/file',
      'content/items/0/file'
    ])
    await Page.query().patchById(page.id, { content: {} })
    expect(await getCount(file)).toBe(0)
  })

  it('counts each location of overlapping data paths once', async () => {
    const file = await upload('overlapping.jpg')
    const article = await Article.query().insertAndFetch({
      content: { items: [{ file: copy(file) }] }
    })
    expect(await getCount(file)).toBe(1)
    await Article.query().patchById(article.id, {
      content: { items: [{ file: copy(file) }, { file: copy(file) }] }
    })
    expect(await getCount(file)).toBe(2)
    await Article.query().patchById(article.id, {
      content: { items: [{ file: copy(file) }] }
    })
    expect(await getCount(file)).toBe(1)
    await Article.query().patchById(article.id, { content: { items: [] } })
    expect(await getCount(file)).toBe(0)
    await Article.query().patchById(article.id, {
      content: { items: [{ file: copy(file) }] }
    })
    expect(await getCount(file)).toBe(1)
    await Article.query().deleteById(article.id)
    expect(await getCount(file)).toBe(0)
  })

  it('finds each location of overlapping data paths once, through the first', async () => {
    const file = await upload('overlapping-found.jpg')
    // Skip the asset hooks, to only test how references are found:
    await Article.knex()(Article.tableName).insert({
      content: JSON.stringify({ header: { file }, items: [{ file }, { file }] })
    })
    const references = await app.adapter.getAssetReferences({
      keys: [file.key]
    })
    const config = { storage: 'memory', readDimensions: true }
    expect(
      references.map(({ dataPath, config }) => ({ dataPath, config }))
    ).toEqual(
      expect.arrayContaining([
        { dataPath: 'content/items/0/file', config },
        { dataPath: 'content/items/1/file', config },
        { dataPath: 'content/header/file', config: { storage: 'memory' } }
      ])
    )
    expect(references).toHaveLength(3)
  })

  it('filters overlapping data paths by the storage of the first', async () => {
    const file = await upload('overlapping-filtered.jpg')
    // Skip the asset hooks, to only test how references are found:
    await Brochure.knex()(Brochure.tableName).insert({
      content: JSON.stringify({ items: [{ file }] })
    })
    expect(
      await app.adapter.getAssetReferences({
        keys: [file.key],
        storage: 'memory'
      })
    ).toHaveLength(1)
    expect(
      await app.adapter.getAssetReferences({
        keys: [file.key],
        storage: 'other'
      })
    ).toEqual([])
  })

  it('loads files of overlapping data paths with the first storage', async () => {
    const file = await upload('overlapping-loaded.jpg')
    const brochure = await Brochure.query().insertAndFetch({
      content: { items: [{ file: copy(file) }] }
    })
    const loaded = await Brochure.query().findById(brochure.id)
    expect(loaded!.content!.items[0].file.storage.name).toBe('memory')
    const json = loaded!.toJSON()
    expect(storage.verifyAssetFile(json.content!.items[0].file)).toBe(true)
  })

  it('loads and signs the files of loaded records', async () => {
    const cover = await upload('signed-cover.jpg')
    const photo = await upload('signed-photo.jpg')
    const album = await Album.query().insertAndFetch({
      cover: copy(cover),
      photos: [copy(photo), null, copy(photo)]
    })
    expect(await getCount(photo)).toBe(2)
    const loaded = (await Album.query().findById(album.id))!
    const [first, empty, last] = loaded.photos!
    for (const file of [loaded.cover!, first!, last!]) {
      expect(file).toBeInstanceOf(AssetFile)
      expect(file.storage).toBe(storage)
    }
    expect(empty).toBeNull()
    const json = loaded.toJSON()
    const photos = json.photos!
    for (const file of [json.cover!, photos[0]!, photos[2]!]) {
      expect(storage.verifyAssetFile(file)).toBe(true)
    }
    expect(photos[1]).toBeNull()
    // Sign copies, leaving the files of the record untouched:
    expect(loaded.cover).not.toHaveProperty('signature')
    expect(loaded.photos![0]).not.toHaveProperty('signature')
  })

  it('ignores the data of signed files sent by clients', async () => {
    const other = await Album.query().insertAndFetch({
      cover: await upload('foreign.jpg')
    })
    const album = await Album.query().insertAndFetch({ cover: null })
    const { cover } = copy(other.toJSON())
    await Album.query().patchById(album.id, { cover: copy(cover) })
    await Album.query().patchById(album.id, {
      cover: { ...cover!, data: Buffer.from('overwritten') } as AssetFile
    })
    expect(storage.dataByKey.get(cover!.key)?.toString()).toBe('foreign.jpg')
  })

  it('loads and signs the files of wildcard data paths', async () => {
    const file = await upload('signed-nested.jpg')
    const page = await Page.query().insertAndFetch({
      content: {
        header: { file: copy(file) },
        footer: { file: null },
        gallery: { files: [copy(file), copy(file)] }
      }
    })
    const loaded = (await Page.query().findById(page.id))!
    const { header, gallery } = loaded.content!
    for (const loadedFile of [header.file, ...gallery.files]) {
      expect(loadedFile).toBeInstanceOf(AssetFile)
      expect(loadedFile.storage).toBe(storage)
    }
    const content = loaded.toJSON().content!
    for (const signedFile of [content.header.file, ...content.gallery.files]) {
      expect(storage.verifyAssetFile(signedFile)).toBe(true)
    }
    expect(content.footer.file).toBeNull()
    // Sign copies, leaving the files of the record untouched:
    for (const loadedFile of [header.file, ...gallery.files]) {
      expect(loadedFile).toBeInstanceOf(AssetFile)
      expect(loadedFile).not.toHaveProperty('signature')
    }
  })

  it('recounts each location of overlapping data paths once', async () => {
    const file = await upload('overlapping-recount.jpg')
    // Skip the asset hooks, to only test how references are counted:
    await Article.knex()(Article.tableName).insert({
      content: JSON.stringify({ items: [{ file }, { file }] })
    })
    await app.adapter.recountAssets()
    expect(await getCount(file)).toBe(2)
  })

  describe('in transactions', () => {
    it('releases unused files after the transaction is committed', async () => {
      await withDeleteUnusedAfter(0, async () => {
        const track = await Track.query().insertAndFetch({
          artwork: await upload('committed.jpg')
        })
        const { key } = track.artwork!
        await Track.transaction(async trx => {
          await Track.query(trx).patchById(track.id, { artwork: null })
        })
        await app.adapter.deleteExpiredRecords()
        expect(storage.dataByKey.has(key)).toBe(false)
        expect(await Asset.query().findOne('key', key)).toBeUndefined()
      })
    })

    it('keeps the files of rolled back transactions', async () => {
      await withDeleteUnusedAfter(0, async () => {
        const track = await Track.query().insertAndFetch({
          artwork: await upload('rolled-back.jpg')
        })
        const { key } = track.artwork!
        await expect(
          Track.transaction(async trx => {
            await Track.query(trx).patchById(track.id, { artwork: null })
            throw new Error('Rolled back')
          })
        ).rejects.toThrow('Rolled back')
        await app.adapter.deleteExpiredRecords()
        expect(storage.dataByKey.has(key)).toBe(true)
        expect(await getCount(track.artwork!)).toBe(1)
      })
    })
  })

  it('rejects references to assets released in the meantime', async () => {
    const file = await upload('raced.jpg')
    // A concurrent release needs a second connection, so we release the asset
    // where `addForeignAssets()` would only find it:
    const addForeignAssets = vi
      .spyOn(app.adapter, 'addForeignAssets')
      .mockImplementation(async () => {
        await Asset.query().delete().where('key', file.key)
        return []
      })
    try {
      await expect(
        Track.query().insert({ artwork: copy(file) })
      ).rejects.toThrow(`Unable to reference released asset: 'raced.jpg'`)
    } finally {
      addForeignAssets.mockRestore()
    }
  })
})

describe('Application.findOrphanedFiles()', () => {
  const Document = createDocumentClass()
  class Asset extends AssetMixin(Model) {}
  const app = createApp({ Document, Asset })
  const storage = app.getStorage('memory') as MemoryStorage

  beforeAll(async () => {
    await createTestDatabase(app)
  })

  afterAll(async () => {
    await destroyTestApp(app)
  })

  // Stores a file without an asset, modified two days ago unless `isRecent`:
  async function storeFile(name: string, isRecent = false) {
    const file = AssetFile.create({ name, data: name })
    await storage.addFile(file, Buffer.from(name))
    if (!isRecent) {
      const day = 24 * 60 * 60 * 1000
      storage.lastModifiedByKey.set(file.key, new Date(Date.now() - 2 * day))
    }
    return file
  }

  it('finds old files without asset or reference, and removes them', async () => {
    const orphaned = await storeFile('orphaned.txt')
    const recent = await storeFile('recent.txt', true)
    const referenced = await storeFile('referenced.txt')
    await Document.knex()(Document.tableName).insert({
      file: JSON.stringify(referenced)
    })
    const tracked = await storeFile('tracked.txt')
    const signed = { ...tracked } as AssetFile
    storage.signAssetFile(signed)
    await app.adapter.createAssets(storage, [signed])
    const files = await app.adapter.findOrphanedFiles()
    expect(files).toEqual([
      {
        storage: 'memory',
        key: orphaned.key,
        lastModified: storage.lastModifiedByKey.get(orphaned.key)
      }
    ])
    expect(storage.dataByKey.has(orphaned.key)).toBe(true)
    expect(await app.adapter.findOrphanedFiles({ remove: true })).toEqual(files)
    expect(storage.dataByKey.has(orphaned.key)).toBe(false)
    for (const file of [recent, referenced, tracked]) {
      expect(storage.dataByKey.has(file.key)).toBe(true)
    }
    expect(await app.adapter.findOrphanedFiles({ olderThan: 0 })).toEqual([
      expect.objectContaining({ key: recent.key })
    ])
  })

  it('skips keys in other formats and filters by storage', async () => {
    const other = new MemoryStorage(app, 'other', {} as StorageConfig)
    app.addStorage(other)
    const file = await storeFile('filtered.txt')
    const date = storage.lastModifiedByKey.get(file.key)!
    for (const key of ['backups/dump.sql', 'fonts/']) {
      storage.dataByKey.set(key, Buffer.from(''))
      storage.lastModifiedByKey.set(key, date)
    }
    other.dataByKey.set('elsewhere.txt', Buffer.from(''))
    other.lastModifiedByKey.set('elsewhere.txt', date)
    const getKeys = async (options?: { storages: string[] }) =>
      (await app.adapter.findOrphanedFiles(options)).map(file => file.key)
    expect(await getKeys({ storages: ['memory'] })).toEqual([file.key])
    expect(await getKeys({ storages: ['other'] })).toEqual(['elsewhere.txt'])
    expect(await getKeys()).toEqual([file.key, 'elsewhere.txt'])
    await app.adapter.findOrphanedFiles({ storages: ['memory'], remove: true })
    for (const key of ['backups/dump.sql', 'fonts/']) {
      expect(storage.dataByKey.has(key)).toBe(true)
    }
  })

  it('reports files that cannot be removed', async () => {
    const file = await storeFile('stuck.txt')
    const error = new Error('Storage is read-only')
    const removeFile = vi
      .spyOn(storage, 'removeFile')
      .mockRejectedValue(error)
    const onError = vi.fn()
    app.on('error', onError)
    try {
      const files = await app.adapter.findOrphanedFiles({
        storages: ['memory'],
        remove: true
      })
      expect(files.find(({ key }) => key === file.key)?.error).toBe(error)
      expect(onError).toHaveBeenCalledWith(error)
    } finally {
      app.off('error', onError)
      removeFile.mockRestore()
    }
  })

  it('rejects invalid durations', async () => {
    await expect(
      app.adapter.findOrphanedFiles({ olderThan: 'soon' })
    ).rejects.toThrow(
      `Invalid duration for 'olderThan': 'soon'. Use a duration.`
    )
  })

  it('rejects storages that it cannot check', async () => {
    class UnlistedStorage extends Storage {}
    app.addStorage(new UnlistedStorage(app, 'unlisted', {} as StorageConfig))
    await expect(
      app.adapter.findOrphanedFiles({ storages: ['unlisted'] })
    ).rejects.toThrow(`Unable to list the files of storage 'unlisted'.`)
    await expect(
      app.adapter.findOrphanedFiles({ storages: ['unknown'] })
    ).rejects.toThrow(`Unknown storage: 'unknown'.`)
  })
})

describe('attributes of files that are not uploaded', () => {
  class Photo extends Model {
    declare id: number
    declare image: AssetFile | null
    declare plain: AssetFile | null

    static override properties: ModelProperties = {
      image: { type: 'object', nullable: true },
      plain: { type: 'object', nullable: true }
    }

    static override assets = {
      image: {
        storage: 'memory',
        readDimensions: true,
        readColorProfile: true
      },
      plain: { storage: 'memory' }
    }
  }
  class Asset extends AssetMixin(Model) {}
  const app = createTestApp({ models: { Photo, Asset } })
  const fixtures = path.join(
    import.meta.dirname,
    '../../packages/app/src/storage/__fixtures__'
  )
  const storage = new MemoryStorage(app, 'memory', {
    allowedImports: [`file://${fixtures}/**`]
  } as unknown as StorageConfig)
  const archive = new MemoryStorage(app, 'archive', {} as StorageConfig)
  app.addStorage(storage)
  app.addStorage(archive)

  // Images of 8 by 8 pixels:
  const images: [name: string, profile: string | undefined][] = [
    ['gray-profile.jpg', 'gray'],
    ['no-profile.jpg', undefined]
  ]
  const readImage = (name: string) => fs.readFile(path.join(fixtures, name))

  beforeAll(async () => {
    await createTestDatabase(app)
  })

  beforeEach(() => {
    vi.spyOn(app.logger, 'info').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await destroyTestApp(app)
  })

  // Reads the file of the record and of its asset again from the database.
  async function getStoredFiles(id: number, name: 'image' | 'plain' = 'image') {
    const file = (await Photo.query().findById(id))![name]!
    const asset = await Asset.query().findOne('key', file.key)
    return [file, asset!.file]
  }

  async function expectAttributes(
    id: number,
    size: number | undefined,
    profile: string | undefined
  ) {
    for (const file of await getStoredFiles(id)) {
      expect(file.width).toBe(size)
      expect(file.height).toBe(size)
      expect(file.profile).toBe(profile)
    }
  }

  function createImport(name: string, attributes: object = {}) {
    return {
      key: AssetFile.getUniqueKey(name),
      name,
      type: 'image/jpeg',
      url: `file://${path.join(fixtures, name)}`,
      ...attributes
    } as AssetFile
  }

  it.each(images)('reads them from the imported %s', async (name, profile) => {
    const { id } = await Photo.query().insert({ image: createImport(name) })
    await expectAttributes(id, 8, profile)
  })

  it('replaces the attributes that imports claim', async () => {
    const { id } = await Photo.query().insert({
      image: createImport('no-profile.jpg', { width: 100, profile: 'rgb' })
    })
    await expectAttributes(id, 8, undefined)
  })

  it.each(images)(
    'reads them from %s copied between storages',
    async (name, profile) => {
      const data = await readImage(name)
      const file = AssetFile.create({ name, data })
      await archive.addFile(file, data)
      archive.signAssetFile(file)
      await app.adapter.createAssets(archive, [file])
      storage.signAssetFile(file)
      const { id } = await Photo.query().insert({ image: file })
      await expectAttributes(id, 8, profile)
    }
  )

  it.each(images)(
    'reads them from %s created in code',
    async (name, profile) => {
      const data = await readImage(name)
      const { id } = await Photo.query().insert({
        image: AssetFile.create({ name, data })
      })
      await expectAttributes(id, 8, profile)
    }
  )

  it.each([
    ['gray-profile.jpg', 'no-profile.jpg', undefined],
    ['no-profile.jpg', 'gray-profile.jpg', 'gray']
  ])(
    'reads them again when %s is replaced with %s',
    async (before, after, profile) => {
      const image = AssetFile.create({
        name: before,
        data: await readImage(before)
      })
      const { id } = await Photo.query().insert({ image })
      const replaced = AssetFile.create({
        name: after,
        data: await readImage(after)
      })
      replaced.key = image.key
      await Photo.query().patchById(id, { image: replaced })
      await expectAttributes(id, 8, profile)
    }
  )

  it('stores files without attributes as they are', async () => {
    for (const [name, data] of [
      ['notes.txt', 'Chapter one'],
      ['broken.jpg', 'Chapter one']
    ]) {
      const { id } = await Photo.query().insert({
        image: AssetFile.create({ name, data })
      })
      await expectAttributes(id, undefined, undefined)
      const [file] = await getStoredFiles(id)
      expect(file).toMatchObject({ name, size: 11 })
    }
  })

  it('reads none without the options', async () => {
    const name = 'gray-profile.jpg'
    const { id } = await Photo.query().insert({ plain: createImport(name) })
    for (const file of await getStoredFiles(id, 'plain')) {
      expect(file.name).toBe(name)
      expect(file).not.toHaveProperty('width')
      expect(file).not.toHaveProperty('profile')
    }
  })
})
