import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  Application,
  AssetError,
  AssetFile,
  Storage,
  type AssetFileObject,
  type StorageConfig
} from './index.ts'
import {
  Adapter,
  type AppAdapter,
  type AppAssetReference
} from './adapters.ts'
import {
  checkImportSize,
  escapeLike,
  fetchImport,
  getAssetFiles,
  validateAssetOptions,
  type AssetRecord
} from './assets.ts'
import { setUnverifiedImport } from './storage/AssetFile.ts'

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
    if (!data) {
      throw new Error(`Unknown key: '${file.key}'`)
    }
    return data
  }

  async _listKeys() {
    return [...this.dataByKey.keys()]
  }

  _getFileUrl(file: AssetFile) {
    return this.url ? `${this.url}${file.key}` : undefined
  }
}

interface StoredAsset extends AssetRecord {
  createdAt: Date
  updatedAt: Date
}

class MemoryAdapter extends Adapter<object, StoredAsset> {
  rows = new Map<string, StoredAsset>()
  refs: AppAssetReference[] = []
  listForUpdateCalls: boolean[] = []
  hasAssetTable = true

  constructor(options = {}) {
    super(options)
    this.models = {}
  }

  async getAssetReferences({ keys }: { keys?: string[] | null } = {}) {
    return keys ? this.refs.filter(ref => keys.includes(ref.key)) : this.refs
  }

  override async createAssets(
    storage: Storage,
    files: (AssetFile | AssetFileObject)[],
    count = 0
  ) {
    const now = new Date()
    for (const file of files) {
      const { signature: _signature, ...storedFile } = file
      this.rows.set(file.key, {
        key: file.key,
        storage: storage.name,
        file: storedFile as AssetFileObject,
        count,
        createdAt: now,
        updatedAt: now
      })
    }
  }

  protected override _hasAssets() {
    return this.hasAssetTable
  }

  protected override async _findAssetByKey(_tx: object | null, key: string) {
    return this.rows.get(key) ?? null
  }

  protected override async _listAssets(
    _tx: object,
    { forUpdate }: { forUpdate: boolean }
  ) {
    this.listForUpdateCalls.push(forUpdate)
    return [...this.rows.values()]
  }

  protected override async _updateAssetCount(
    _tx: object,
    asset: StoredAsset,
    count: number
  ) {
    asset.count = count
    asset.updatedAt = new Date()
  }

  protected override async _findUnusedAssets(
    _tx: object,
    {
      unusedBefore,
      unsavedBefore
    }: { unusedBefore: Date | null; unsavedBefore: Date | null }
  ) {
    return [...this.rows.values()].filter(asset => {
      if (asset.count !== 0) return false
      const isUnsaved = (
        asset.updatedAt.getTime() ===
        asset.createdAt.getTime()
      )
      return isUnsaved
        ? !!unsavedBefore && asset.updatedAt <= unsavedBefore
        : !!unusedBefore && asset.updatedAt <= unusedBefore
    })
  }

  protected override async _deleteAssetsByKeys(
    _tx: object,
    keys: string[]
  ) {
    for (const key of keys) {
      this.rows.delete(key)
    }
  }

  protected override async _withAssetTransaction<T>(
    tx: object | null,
    callback: (tx: object) => Promise<T>
  ) {
    return callback(tx ?? {})
  }

  protected override _getExpiredRecordCleanups(): (() => Promise<unknown>)[] {
    return []
  }
}

describe('shared asset helpers and Adapter', () => {
  describe('validateAssetOptions() and escapeLike()', () => {
    it('applies defaults and accepts false and valid durations', () => {
      expect(validateAssetOptions()).toEqual({
        deleteUnusedAfter: '24h',
        deleteUnsavedAfter: '24h'
      })
      expect(
        validateAssetOptions({
          deleteUnusedAfter: '0s',
          deleteUnsavedAfter: false
        })
      ).toEqual({
        deleteUnusedAfter: '0s',
        deleteUnsavedAfter: false
      })
      expect(
        validateAssetOptions({
          deleteUnusedAfter: false,
          deleteUnsavedAfter: '1ms'
        })
      ).toEqual({
        deleteUnusedAfter: false,
        deleteUnsavedAfter: '1ms'
      })
    })

    it('rejects unknown asset options', () => {
      expect(() =>
        validateAssetOptions({
          cleanupTimeThreshold: '100y'
        } as Record<string, any>)
      ).toThrow(`Unknown asset option: 'assets.cleanupTimeThreshold'.`)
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
      expect(() => validateAssetOptions({ [key]: value } as any)).toThrow(
        `Invalid duration for 'assets.${key}': ${formatted}. Use a duration${
          key === 'deleteUnsavedAfter' ? ' above 0' : ''
        }, or \`false\` to keep the assets.`
      )
    })

    it('escapes SQL LIKE wildcards with !', () => {
      expect(escapeLike('100%_a!b')).toBe('100!%!_a!!b')
    })
  })

  describe('getAssetFiles()', () => {
    it('collects every non-nullish value across single, array, wildcard, and overlapping paths', () => {
      const cover = { key: 'cover.jpg', name: 'cover.jpg' }
      const slide1 = { key: 's1.jpg', name: 's1.jpg' }
      const keyless = { name: 'no-key' }
      const slide2 = AssetFile.create({ name: 's2.jpg', data: 's2' })
      const nested = { key: 'nested.pdf', name: 'nested.pdf' }
      const json = {
        cover,
        gallery: [slide1, null, undefined, keyless, slide2],
        content: {
          blocks: [{ file: nested }, { file: { key: 'dup.pdf' } }]
        }
      }

      const files = getAssetFiles(json, [
        'cover',
        'gallery',
        'content.blocks.0.file',
        'content.**.file',
        'missing.nested.file'
      ])
      expect(files).toEqual([
        { file: cover, path: 'cover', dataPath: 'cover' },
        { file: slide1, path: 'gallery/0', dataPath: 'gallery' },
        { file: keyless, path: 'gallery/3', dataPath: 'gallery' },
        { file: slide2, path: 'gallery/4', dataPath: 'gallery' },
        {
          file: nested,
          path: 'content/blocks/0/file',
          dataPath: 'content.blocks.0.file'
        },
        {
          file: { key: 'dup.pdf' },
          path: 'content/blocks/1/file',
          dataPath: 'content.**.file'
        }
      ])
    })
  })

  describe('checkImportSize() and fetchImport()', () => {
    it('throws AssetError when size exceeds maxBytes', () => {
      expect(() => checkImportSize('Too big', 10, 10)).not.toThrow()
      expect(() => checkImportSize('Too big', 11, 10)).toThrow(
        'Too big: larger than 10 B'
      )
    })

    it('cancels response body on non-OK status and oversized Content-Length, and rejects redirects and oversized streams', async () => {
      const server = http.createServer((req, res) => {
        if (req.url === '/ok.txt') {
          res.writeHead(200, { 'content-length': '5' })
          res.end('hello')
        } else if (req.url === '/redirect.txt') {
          res.writeHead(302, { location: '/ok.txt' })
          res.end()
        } else if (req.url === '/missing.txt') {
          res.writeHead(404)
          res.end('nope')
        } else if (req.url === '/header-large.txt') {
          const body = 'x'.repeat(200)
          res.writeHead(200, { 'content-length': String(body.length) })
          res.end(body)
        } else if (req.url === '/stream-large.txt') {
          res.writeHead(200)
          res.write('a'.repeat(40))
          res.end('b'.repeat(40))
        }
      })
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
      const { port } = server.address() as { port: number }
      const base = `http://127.0.0.1:${port}`
      const cancelSpy = vi.spyOn(ReadableStream.prototype, 'cancel')
      try {
        expect((await fetchImport(`${base}/ok.txt`, 64)).toString()).toBe(
          'hello'
        )
        expect(cancelSpy).not.toHaveBeenCalled()

        await expect(fetchImport(`${base}/redirect.txt`, 64)).rejects.toThrow(
          `Unable to import asset from '${base}/redirect.txt': status 302`
        )

        cancelSpy.mockClear()
        await expect(fetchImport(`${base}/missing.txt`, 64)).rejects.toThrow(
          `Unable to import asset from '${base}/missing.txt': status 404`
        )
        expect(cancelSpy).toHaveBeenCalledTimes(1)

        cancelSpy.mockClear()
        await expect(
          fetchImport(`${base}/header-large.txt`, 64)
        ).rejects.toThrow(
          `Unable to import asset from '${
            base
          }/header-large.txt': larger than 64 B`
        )
        expect(cancelSpy).toHaveBeenCalledTimes(1)

        await expect(
          fetchImport(`${base}/stream-large.txt`, 64)
        ).rejects.toThrow(
          `Unable to import asset from '${
            base
          }/stream-large.txt': larger than 64 B`
        )
      } finally {
        cancelSpy.mockRestore()
        await new Promise<void>(resolve => server.close(() => resolve()))
      }
    })
  })

  describe('Adapter.addForeignAssets()', () => {
    let tempDir: string
    let app: Application
    let adapter: MemoryAdapter
    let source: MemoryStorage
    let target: MemoryStorage
    let vault: MemoryStorage

    beforeEach(async () => {
      tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-app-assets-'))
      adapter = new MemoryAdapter({ deleteExpiredRecordsEvery: false })
      app = new Application({
        config: {
          log: { silent: true, errors: false },
          app: { keys: ['shared-assets-key'] }
        },
        adapters: { main: adapter }
      })
      source = new MemoryStorage(app, 'source', {
        url: 'https://cdn.example/source/'
      } as StorageConfig)
      target = new MemoryStorage(app, 'target', {
        url: 'https://cdn.example/target/',
        allowedImports: [`${pathToFileURL(tempDir).href}/**`]
      } as StorageConfig)
      vault = new MemoryStorage(app, 'vault', {
        allowedImports: [`${pathToFileURL(tempDir).href}/**`]
      } as StorageConfig)
      app.addStorage(source)
      app.addStorage(target)
      app.addStorage(vault)
      await app.setup()
    })

    afterEach(async () => {
      await fs.rm(tempDir, { recursive: true, force: true })
    })

    it('handles empty files, released files without data/url, and own-storage URLs', async () => {
      expect(await adapter.addForeignAssets(target, [])).toEqual([])

      const releasedWithoutUrl = {
        key: target.getUniqueKey('gone.txt'),
        name: 'gone.txt',
        type: 'text/plain',
        size: 4
      } as AssetFile
      expect(
        await adapter.addForeignAssets(target, [releasedWithoutUrl])
      ).toEqual([])

      const releasedOwnUrl = {
        key: target.getUniqueKey('own.txt'),
        name: 'own.txt',
        type: 'text/plain',
        size: 4,
        url: ''
      } as AssetFile
      releasedOwnUrl.url = target.getFileUrl(releasedOwnUrl)
      expect(await adapter.addForeignAssets(target, [releasedOwnUrl])).toEqual(
        []
      )
    })

    it('enforces maxSize on inline data and file:// URLs and rejects missing source storage on copy', async () => {
      const oversized = AssetFile.create({
        name: 'huge.txt',
        data: Buffer.alloc(100, 'x')
      })
      await expect(
        adapter.addForeignAssets(target, [oversized], null, { maxSize: '64B' })
      ).rejects.toThrow(`Unable to import asset 'huge.txt': larger than 64 B`)

      const bigPath = path.join(tempDir, 'big.txt')
      await fs.writeFile(bigPath, Buffer.alloc(100, 'm'))
      const bigFile = {
        key: target.getUniqueKey('big.txt'),
        name: 'big.txt',
        type: 'text/plain',
        size: 100,
        url: pathToFileURL(bigPath).href
      } as AssetFile
      await expect(
        adapter.addForeignAssets(target, [bigFile], null, { maxSize: '64B' })
      ).rejects.toThrow('larger than 64 B')

      const phantom = AssetFile.create({ name: 'ghost.txt', data: 'g' })
      adapter.rows.set(phantom.key, {
        key: phantom.key,
        storage: 'vanished',
        file: {
          key: phantom.key,
          name: phantom.name,
          type: 'text/plain',
          size: phantom.size
        },
        count: 1,
        createdAt: new Date(),
        updatedAt: new Date()
      })
      await expect(
        adapter.addForeignAssets(target, [phantom])
      ).rejects.toThrow(`Unknown storage: 'vanished'.`)
    })

    it('reuses identical unsigned imports, allocates a new key when bytes differ, and blocks cross-storage unverified imports', async () => {
      const filePath = path.join(tempDir, 'shared.txt')
      await fs.writeFile(filePath, 'same bytes')
      const fileUrl = pathToFileURL(filePath).href
      const key = target.getUniqueKey('shared.txt')

      const first = {
        key,
        name: 'shared.txt',
        type: 'text/plain',
        size: 10,
        url: fileUrl
      } as AssetFile
      setUnverifiedImport(first)
      const firstImported = await adapter.addForeignAssets(target, [first])
      expect(firstImported).toHaveLength(1)
      expect(first.key).toBe(key)
      expect(adapter.rows.size).toBe(1)

      const second = {
        key,
        name: 'shared.txt',
        type: 'text/plain',
        size: 10,
        url: fileUrl
      } as AssetFile
      setUnverifiedImport(second)
      const secondImported = await adapter.addForeignAssets(target, [second])
      expect(secondImported).toEqual([])
      expect(second.key).toBe(key)
      expect(second.url).toBe(`https://cdn.example/target/${key}`)
      expect(adapter.rows.size).toBe(1)

      const changedPath = path.join(tempDir, 'changed.txt')
      await fs.writeFile(changedPath, 'other bytes')
      const third = {
        key,
        name: 'changed.txt',
        type: 'text/plain',
        size: 11,
        url: pathToFileURL(changedPath).href
      } as AssetFile
      setUnverifiedImport(third)
      const thirdImported = await adapter.addForeignAssets(target, [third])
      expect(thirdImported).toHaveLength(1)
      expect(third.key).not.toBe(key)
      expect(adapter.rows.size).toBe(2)

      // Unverified import targeting another storage's key throws:
      const sourceFile = await source.addFile(
        {
          key: source.getUniqueKey('secret.txt'),
          name: 'secret.txt',
          type: 'text/plain',
          size: 6
        },
        'secret'
      )
      await adapter.createAssets(source, [sourceFile], 1)
      const crossAttempt = {
        key: sourceFile.key,
        name: 'secret.txt',
        type: 'text/plain',
        size: 6,
        url: fileUrl
      } as AssetFile
      setUnverifiedImport(crossAttempt)
      await expect(
        adapter.addForeignAssets(target, [crossAttempt])
      ).rejects.toThrow(AssetError)
    })

    it('clears claimed attributes when imported media has none and skips onImported on createAssets failure', async () => {
      const fixturePath = path.resolve(
        path.dirname(new URL(import.meta.url).pathname),
        'storage/__fixtures__/no-profile.jpg'
      )
      const imagePath = path.join(tempDir, 'no-profile.jpg')
      await fs.copyFile(fixturePath, imagePath)
      const file = {
        key: vault.getUniqueKey('no-profile.jpg'),
        name: 'no-profile.jpg',
        type: 'image/jpeg',
        width: 100,
        profile: 'rgb',
        url: pathToFileURL(imagePath).href
      } as AssetFile
      await adapter.addForeignAssets(vault, [file], null, {
        readDimensions: true,
        readColorProfile: true
      })
      expect(file.width).toBe(8)
      expect(file.height).toBe(8)
      expect(file.profile).toBeUndefined()
      expect(file.url).toBeUndefined()

      const onImported = vi.fn()
      const spy = vi
        .spyOn(adapter, 'createAssets')
        .mockRejectedValueOnce(new Error('insert failed'))
      try {
        const next = AssetFile.create({ name: 'fail.txt', data: 'abc' })
        await expect(
          adapter.addForeignAssets(target, [next], null, {}, onImported)
        ).rejects.toThrow('insert failed')
        expect(onImported).not.toHaveBeenCalled()
      } finally {
        spy.mockRestore()
      }
    })
  })

  describe('Adapter maintenance and expiry timer', () => {
    it('recounts counts, supports dryRun, creates missing assets, and reports lost files', async () => {
      const adapter = new MemoryAdapter({ deleteExpiredRecordsEvery: false })
      const otherAdapter: AppAdapter = {
        models: {},
        async getAssetKeys() {
          return ['other-adapter-key.txt']
        }
      }
      const app = new Application({
        config: { log: false },
        adapters: { main: adapter, other: otherAdapter }
      })
      const storage = new MemoryStorage(app, 'memory', {} as StorageConfig)
      app.addStorage(storage)
      await app.setup()

      const under = await storage.addFile(
        {
          key: storage.getUniqueKey('under.txt'),
          name: 'under.txt',
          type: 'text/plain',
          size: 1
        },
        'u'
      )
      const missingFile = await storage.addFile(
        {
          key: storage.getUniqueKey('missing.txt'),
          name: 'missing.txt',
          type: 'text/plain',
          size: 1
        },
        'm'
      )
      const lostFile = {
        key: storage.getUniqueKey('lost.txt'),
        name: 'lost.txt',
        type: 'text/plain',
        size: 1
      } as AssetFile
      const otherFile = {
        key: 'other-adapter-key.txt',
        name: 'other.txt',
        type: 'text/plain',
        size: 1
      } as AssetFile
      await adapter.createAssets(storage, [under], 0)
      for (const [index, file] of [
        under,
        under,
        missingFile,
        lostFile,
        otherFile
      ].entries()) {
        adapter.refs.push({
          key: file.key,
          file,
          model: 'Track',
          id: index + 1,
          dataPath: 'artwork',
          storage: 'memory',
          config: { storage: 'memory' }
        })
      }

      const dry = await adapter.recountAssets({ dryRun: true })
      expect(adapter.listForUpdateCalls).toEqual([false])
      expect(dry.changed).toEqual([
        { asset: adapter.rows.get(under.key), count: 2 }
      ])
      expect(dry.missing.map(entry => entry.key)).toEqual([missingFile.key])
      expect(dry.lost.map(entry => entry.key)).toEqual([lostFile.key])
      expect(adapter.rows.get(under.key)?.count).toBe(0)
      expect(adapter.rows.has(missingFile.key)).toBe(false)

      const actual = await adapter.recountAssets()
      expect(adapter.listForUpdateCalls).toEqual([false, true])
      expect(actual.changed).toHaveLength(1)
      expect(adapter.rows.get(under.key)?.count).toBe(2)
      expect(adapter.rows.get(missingFile.key)?.count).toBe(1)
      expect(adapter.rows.has(lostFile.key)).toBe(false)
      expect(adapter.rows.has(otherFile.key)).toBe(false)
    })

    it('validates olderThan, corrects referenced count-0 assets, and deletes unreferenced ones', async () => {
      const adapter = new MemoryAdapter({ deleteExpiredRecordsEvery: false })
      const app = new Application({
        config: { log: { silent: true, errors: false } },
        adapters: { main: adapter }
      })
      const storage = new MemoryStorage(app, 'memory', {} as StorageConfig)
      app.addStorage(storage)
      await app.setup()

      await expect(
        adapter.releaseUnusedAssets({ olderThan: 'soon' })
      ).rejects.toThrow(`Invalid duration for 'olderThan': 'soon'.`)

      adapter.hasAssetTable = false
      expect(await adapter.releaseUnusedAssets()).toEqual([])
      adapter.hasAssetTable = true

      const referenced = await storage.addFile(
        {
          key: storage.getUniqueKey('ref.txt'),
          name: 'ref.txt',
          type: 'text/plain',
          size: 1
        },
        'r'
      )
      const unused = await storage.addFile(
        {
          key: storage.getUniqueKey('unused.txt'),
          name: 'unused.txt',
          type: 'text/plain',
          size: 1
        },
        'u'
      )
      await adapter.createAssets(storage, [referenced, unused], 0)
      adapter.refs.push({
        key: referenced.key,
        file: referenced,
        model: 'Track',
        id: 1,
        dataPath: 'artwork',
        storage: 'memory',
        config: { storage: 'memory' }
      })

      const warn = vi.spyOn(app.logger, 'warn').mockImplementation(() => {})
      try {
        const released = await adapter.releaseUnusedAssets({ olderThan: 0 })
        expect(released.map(asset => asset.key)).toEqual([unused.key])
        expect(adapter.rows.get(referenced.key)?.count).toBe(1)
        expect(adapter.rows.has(unused.key)).toBe(false)
        expect(storage.dataByKey.has(unused.key)).toBe(false)
        expect(storage.dataByKey.has(referenced.key)).toBe(true)
        expect(warn).toHaveBeenCalledTimes(1)
      } finally {
        warn.mockRestore()
      }
    })

    it('prevents overlapping expiry runs, clears prior timer, and awaits stop()', async () => {
      let calls = 0
      let releaseFirst!: () => void
      let markStarted!: () => void
      const firstStarted = new Promise<void>(resolve => {
        markStarted = resolve
      })

      class SlowExpiryAdapter extends MemoryAdapter {
        constructor() {
          super({ deleteExpiredRecordsEvery: 15 })
        }

        protected override _getExpiredRecordCleanups() {
          return [
            () => {
              calls++
              if (calls === 1) {
                markStarted()
                return new Promise<void>(resolve => {
                  releaseFirst = resolve
                })
              }
              return Promise.resolve()
            }
          ]
        }
      }

      const adapter = new SlowExpiryAdapter()
      new Application({ config: { log: false }, adapters: { main: adapter } })
      // Repeated `start()` should clear the prior timer rather than leak:
      adapter.start()
      adapter.start()
      await firstStarted
      // Wait for at least two more interval ticks while first run is in-flight:
      await new Promise(resolve => setTimeout(resolve, 45))
      expect(calls).toBe(1)

      let stopped = false
      const stopPromise = adapter.stop().then(() => {
        stopped = true
      })
      await new Promise(resolve => setTimeout(resolve, 15))
      expect(stopped).toBe(false)
      releaseFirst()
      await stopPromise
      expect(stopped).toBe(true)
    })

    it.each([
      [0, '0'],
      [null, 'null'],
      ['soon', `'soon'`],
      ['25d', `'25d'`],
      ['30d', `'30d'`],
      [Infinity, 'Infinity']
    ])('rejects deleteExpiredRecordsEvery: %o', (value, formatted) => {
      expect(
        () => new MemoryAdapter({ deleteExpiredRecordsEvery: value })
      ).toThrow(
        `Invalid duration for 'deleteExpiredRecordsEvery': ${formatted}. ` +
        'Use a duration up to 24 days, or `false` to turn it off.'
      )
    })

    it('accepts deleteExpiredRecordsEvery up to 24 days and false', () => {
      expect(
        () => new MemoryAdapter({ deleteExpiredRecordsEvery: '24d' })
      ).not.toThrow()
      expect(
        () => new MemoryAdapter({ deleteExpiredRecordsEvery: false })
      ).not.toThrow()
    })

    it('runs each expired-record cleanup independently and throws AggregateError', async () => {
      const ran: string[] = []
      class FailingCleanupAdapter extends MemoryAdapter {
        protected override _getExpiredRecordCleanups() {
          return [
            async () => {
              ran.push('first')
              throw new Error('first failed')
            },
            async () => {
              ran.push('second')
            }
          ]
        }
      }

      const adapter = new FailingCleanupAdapter({
        deleteExpiredRecordsEvery: false
      })
      await expect(adapter.deleteExpiredRecords()).rejects.toMatchObject({
        name: 'AggregateError',
        message: 'Unable to delete all expired records.'
      })
      expect(ran).toEqual(['first', 'second'])
    })
  })
})
