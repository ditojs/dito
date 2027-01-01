import { vi } from 'vitest'
import crypto from 'crypto'
import fs from 'fs/promises'
import path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { PassThrough, Readable } from 'stream'
import * as leather from 'leather'
import { Application } from '../app/Application.ts'
import { Storage } from './Storage.ts'
import { AssetFile, isUnverifiedImport } from './AssetFile.ts'
import type multer from 'multer'
import type { PlainObject } from '../types.ts'
import type { StorageFile, UploadRequest } from './Storage.ts'

// Only to count the calls, the functions stay the real ones:
vi.mock('leather', { spy: true })

function createApp(app: PlainObject = { keys: ['test-secret'] }) {
  return new Application({
    basePath: '/app',
    config: {
      app,
      log: { silent: true },
      logger: { prettyPrint: false, level: 'silent' }
    }
  })
}

function createStorage() {
  return new Storage(createApp(), 'test', {})
}

function createImportStorage() {
  return new Storage(createApp(), 'test', {
    allowedImports: ['https://example.com/**']
  })
}

function simulateUpload(storage: Storage, key: string, originalname: string) {
  return storage.convertStorageFile({
    key,
    originalname,
    mimetype: 'image/png',
    size: 2048
  } as StorageFile)
}

describe('Storage: asset key signature verification', () => {
  it('preserves the key through a full upload-then-save cycle', () => {
    const storage = createStorage()
    const uploaded = simulateUpload(storage, 'real-key.png', 'photo.png')
    const fromClient = { ...uploaded }
    storage.convertAssetFile(fromClient, { trusted: false })
    expect(fromClient.key).toBe('real-key.png')
  })

  it('throws when a forged key is submitted', () => {
    const storage = createStorage()
    const file = { key: 'victim-key.png', name: 'photo.png' }
    expect(() => {
      storage.convertAssetFile(file, { trusted: false })
    }).toThrow('Invalid asset signature')
  })

  it('accepts unsigned files from allowed import sources', () => {
    const storage = createImportStorage()
    for (const key of ['5f3e8a2c-1b4d-4c6e-9f0a-7d2b3c4e5f6a.png', 'cover']) {
      const file = { key, name: 'cover.png', url: 'https://example.com/a.png' }
      storage.convertAssetFile(file, { trusted: false })
      expect(file.key).toBe(key)
    }
  })

  it('rejects unsigned imported files with keys of other formats', () => {
    const storage = createImportStorage()
    for (const key of [
      '../escape.txt',
      '/absolute.txt',
      'nested/key.txt',
      'nested\\key.txt',
      '..',
      '.',
      '.htaccess',
      'a',
      'a.png',
      'a.b',
      'key.tar.gz',
      'key.p g',
      'key.png?x',
      'key.png#x',
      'key.png%00',
      'key.png\0',
      'http:example.org',
      '%2e%2e'
    ]) {
      const file = { key, name: 'x.txt', url: 'https://example.com/x.txt' }
      expect(() => {
        storage.convertAssetFile(file, { trusted: false })
      }).toThrow(`Invalid asset key for file 'x.txt'`)
    }
  })

  it('accepts unsigned imported files with generated keys', () => {
    const storage = createImportStorage()
    for (const name of ['photo.JPÉ', 'code.c++', 'image.jp-g', 'trailing.']) {
      const key = AssetFile.getUniqueKey(name)
      const file = { key, name, url: 'https://example.com/a.png' }
      storage.convertAssetFile(file, { trusted: false })
      expect(file.key).toBe(key)
    }
  })

  it('rejects unsigned files without string keys', () => {
    const storage = createImportStorage()
    for (const key of [undefined, null, 42, { length: 2 }]) {
      const file = { key, name: 'x.txt', url: 'https://example.com/x.txt' }
      expect(() => {
        // @ts-expect-error Invalid on purpose.
        storage.convertAssetFile(file, { trusted: false })
      }).toThrow(`Invalid asset file 'x.txt'`)
      const other = { key, name: 'x.txt', url: 'https://other.com/x.txt' }
      expect(() => {
        // @ts-expect-error Invalid on purpose.
        storage.convertAssetFile(other, { trusted: false })
      }).toThrow(`Invalid asset file 'x.txt'`)
    }
  })

  it('accepts signed files with keys of other formats', () => {
    const storage = createImportStorage()
    const fromClient = {
      key: 'legacy/key.png',
      name: 'photo.png',
      url: 'https://example.com/a.png'
    }
    storage.signAssetFile(fromClient)
    storage.convertAssetFile(fromClient, { trusted: false })
    expect(fromClient.key).toBe('legacy/key.png')
  })

  it('throws when a valid signature is paired with a swapped key', () => {
    const storage = createStorage()
    const uploaded = simulateUpload(storage, 'legit.png', 'legit.png')
    const forged = { ...uploaded, key: 'victim-file.png' }
    expect(() => {
      storage.convertAssetFile(forged, { trusted: false })
    }).toThrow('Invalid asset signature')
  })

  it('does not throw when addFile() converts a server-created file', async () => {
    const storage = createStorage()
    const file = { key: 'imported.png', name: 'import.png' }
    const data = Buffer.from('fake-image-data')
    await storage.addFile(file, data)
    expect(file.key).toBe('imported.png')
  })

  it('strips signature after conversion', () => {
    const storage = createStorage()
    const uploaded = simulateUpload(storage, 'upload.png', 'photo.png')
    const fromClient = { ...uploaded }
    storage.convertAssetFile(fromClient, { trusted: false })
    expect('signature' in fromClient).toBe(false)
  })

  it('rejects traversal attempts in allowedImports URLs', () => {
    const storage = new Storage(createApp(), 'test', {
      allowedImports: [
        'file:///app/imports/**',
        'https://example.com/public/**'
      ]
    })
    expect(storage.isImportSourceAllowed('file:///app/imports/ok.png')).toBe(
      true
    )
    expect(
      storage.isImportSourceAllowed('https://example.com/public/ok.png')
    ).toBe(true)
    for (const url of [
      'file:///app/imports/%2e%2e/%2e%2e/etc/passwd',
      'file:///app/imports/sub/..%2f..%2fetc/passwd',
      'https://example.com/public/%2e%2e/%2e%2e/admin/secret.json',
      'https://example.com/public/%5c..%5c..%5cadmin/secret.json',
      'https://example.com/public/foo\\..\\..\\admin/secret.json',
      'not-a-valid-url'
    ]) {
      expect(storage.isImportSourceAllowed(url)).toBe(false)
    }
  })
})

// A storage that keeps files in memory, to test the generic `Storage` logic.
class MemoryStorage extends Storage {
  dataByKey = new Map<string, Buffer>()

  _getFilePath(file: PlainObject) {
    return this._getPath(file.key)
  }

  _getFileUrl(file: PlainObject) {
    return this._getUrl(file.key)
  }

  async _addFile(file: PlainObject, data: Buffer) {
    this.dataByKey.set(file.key, data)
  }

  async _removeFile(file: PlainObject) {
    this.dataByKey.delete(file.key)
  }

  async _readFile(file: PlainObject) {
    return this.dataByKey.get(file.key)!
  }

  async _listKeys() {
    return [...this.dataByKey.keys()]
  }
}

function createMemoryStorage(config: PlainObject = {}) {
  const app = createApp()
  vi.spyOn(app, 'emit')
  return new MemoryStorage(app, 'memory', config)
}

// Creates the start of a PNG file, enough to read its dimensions.
function createPngHeader(width: number, height: number) {
  const buffer = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer)
  buffer.writeUInt32BE(13, 8)
  buffer.write('IHDR', 12)
  buffer.writeUInt32BE(width, 16)
  buffer.writeUInt32BE(height, 20)
  buffer[24] = 8
  buffer[25] = 6
  return buffer
}

function createBox(type: string, ...contents: Buffer[]) {
  const header = Buffer.alloc(8)
  const content = Buffer.concat(contents)
  header.writeUInt32BE(header.length + content.length)
  header.write(type, 4, 'latin1')
  return Buffer.concat([header, content])
}

// Creates a box whose size follows its type, in 64 bits.
function createLargeBox(type: string, content: Buffer) {
  const header = Buffer.alloc(16)
  header.writeUInt32BE(1)
  header.write(type, 4, 'latin1')
  header.writeBigUInt64BE(BigInt(header.length + content.length), 8)
  return Buffer.concat([header, content])
}

function createTrack(handler: string, width = 0, height = 0) {
  const trackHeader = Buffer.alloc(84)
  trackHeader.writeUInt16BE(width, 76)
  trackHeader.writeUInt16BE(height, 80)
  return createBox(
    'trak',
    createBox('tkhd', trackHeader),
    createBox('edts', Buffer.alloc(28)),
    createBox(
      'mdia',
      createBox('mdhd', Buffer.alloc(24)),
      createBox('hdlr', Buffer.alloc(8), Buffer.from(handler), Buffer.alloc(13))
    )
  )
}

function createVideo(brand = 'isom', ...boxes: Buffer[]) {
  return Buffer.concat([
    createBox('ftyp', Buffer.from(brand), Buffer.alloc(8)),
    ...boxes,
    createBox(
      'moov',
      createBox('mvhd', Buffer.alloc(100)),
      createTrack('soun'),
      createTrack('vide', 1920, 1080)
    )
  ])
}

// The file that the storage engine passes on, with the uploaded data:
type UploadedFile = StorageFile & { data: Buffer }

// A multer-like storage engine that consumes the file stream.
function createUploadEngine(): multer.StorageEngine {
  return {
    _handleFile(req, file: StorageFile, callback) {
      const chunks: Buffer[] = []
      file.stream.on('data', (chunk: Buffer) => chunks.push(chunk))
      file.stream.on('error', callback)
      file.stream.on('end', () => {
        callback(null, {
          key: `${file.originalname}-key`,
          data: Buffer.concat(chunks)
        } as UploadedFile)
      })
    },
    _removeFile(req, file, callback) {
      callback(null)
    }
  }
}

function createUpload(chunks: Buffer[], mimetype = 'image/png') {
  return {
    originalname: 'cover.png',
    mimetype,
    stream: Readable.from(chunks)
  } as StorageFile
}

describe('Storage: constructor', () => {
  it('takes its settings from the config', () => {
    const storage = createMemoryStorage({
      url: 'https://cdn.example.com/files/',
      path: 'uploads',
      concurrency: 2
    })
    expect(storage.name).toBe('memory')
    expect(storage.url).toBe('https://cdn.example.com/files/')
    expect(storage.path).toBe('uploads')
    expect(storage.concurrency).toBe(2)
    expect(storage.storage).toBe(null)
    expect(storage.isInitialized).toBe(false)
  })

  it('uses a default concurrency of 8', () => {
    expect(createMemoryStorage().concurrency).toBe(8)
  })
})

describe('Storage: public files', () => {
  it('makes storages with url public by default', () => {
    expect(createMemoryStorage({ url: 'https://cdn.example.com/' }).isPublic)
      .toBe(true)
    expect(createMemoryStorage().isPublic).toBe(false)
  })

  it('gives files of private storages no url', () => {
    const storage = createMemoryStorage({
      url: 'https://cdn.example.com/',
      public: false
    })
    expect(storage.getFileUrl({ key: 'a.txt' })).toBeUndefined()
    const file = { key: 'a.txt', url: 'https://cdn.example.com/a.txt' }
    storage.convertAssetFile(file, { trusted: true })
    expect(file).not.toHaveProperty('url')
  })

  it('gives files without key no url', () => {
    const storage = createMemoryStorage({ url: 'https://cdn.example.com/' })
    const file = { name: 'legacy.txt' }
    storage.convertAssetFile(file, { trusted: true })
    expect(file).not.toHaveProperty('url')
  })

  it('rejects non-object values for trusted and untrusted conversions', () => {
    const storage = createMemoryStorage()
    for (const value of ['not-a-file', 123, []]) {
      expect(() =>
        storage.convertAssetFile(value as any, { trusted: false })
      ).toThrow('Invalid asset file')
      expect(() =>
        storage.convertAssetFile(value as any, { trusted: true })
      ).toThrow('Invalid asset file')
    }
  })

  it('rejects untrusted files without a string key', () => {
    const storage = createMemoryStorage({
      allowedImports: ['https://example.com/**']
    })
    expect(() =>
      storage.convertAssetFile({ name: 'missing.txt' }, { trusted: false })
    ).toThrow(`Invalid asset file 'missing.txt'`)
    expect(() =>
      storage.convertAssetFile(
        { name: 'missing.txt', url: 'https://example.com/missing.txt' },
        { trusted: false }
      )
    ).toThrow(`Invalid asset file 'missing.txt'`)
    expect(() =>
      storage.convertAssetFile({ key: 123 as any }, { trusted: false })
    ).toThrow('Invalid asset file')
  })

  it('replaces the urls of converted files with its own', () => {
    const storage = createMemoryStorage({ url: 'https://new.example.com/' })
    const file = { key: 'a.txt', url: 'https://old.example.com/a.txt' }
    storage.convertAssetFile(file, { trusted: true })
    expect(file.url).toBe('https://new.example.com/a.txt')
  })

  it('keeps the urls of files from allowed sources, also signed ones', () => {
    const storage = new Storage(createApp(), 'test', {
      url: 'https://cdn.example.com/',
      allowedImports: ['https://example.com/**']
    })
    const unsigned: Record<string, any> = {
      key: storage.getUniqueKey('a.png'),
      url: 'https://example.com/a.png'
    }
    storage.convertAssetFile(unsigned, { trusted: false })
    expect(unsigned.url).toBe('https://example.com/a.png')
    expect(isUnverifiedImport(unsigned as AssetFile)).toBe(true)
    expect('isUnverifiedImport' in unsigned).toBe(false)
    const signed: Record<string, any> = {
      key: 'other',
      url: 'https://example.com/b.png'
    }
    storage.signAssetFile(signed)
    storage.convertAssetFile(signed, { trusted: false })
    expect(signed.url).toBe('https://example.com/b.png')
    expect(isUnverifiedImport(signed as AssetFile)).toBe(false)
    const trusted: Record<string, any> = {
      key: 'cover',
      url: 'https://example.com/a.png'
    }
    storage.convertAssetFile(trusted, { trusted: true })
    expect(isUnverifiedImport(trusted as AssetFile)).toBe(false)
  })
})

describe('Storage.register()', () => {
  it('derives the type from the class name', () => {
    class CloudArchiveStorage extends Storage {}
    Storage.register(CloudArchiveStorage)
    expect(CloudArchiveStorage.type).toBe('cloud-archive')
    expect(Storage.get('cloud-archive')).toBe(CloudArchiveStorage)
  })

  it('accepts class names without a `Storage` suffix', () => {
    class Shelf extends Storage {}
    Storage.register(Shelf)
    expect(Shelf.type).toBe('shelf')
  })

  it('keeps an explicitly defined type', () => {
    class BookStorage extends Storage {
      static type = 'books'
    }
    Storage.register(BookStorage)
    expect(Storage.get('books')).toBe(BookStorage)
    expect(Storage.get('book')).toBe(null)
  })

  it('returns null for unknown types', () => {
    expect(Storage.get('unknown')).toBe(null)
  })
})

describe('Storage: file operations', () => {
  it('adds files and sets their size and url', async () => {
    const storage = createMemoryStorage({ url: 'https://cdn.example.com/' })
    const file = AssetFile.create({ name: 'chapter.txt', data: 'Chapter' })
    const data = Buffer.from('Chapter one')
    const result = await storage.addFile(file, data)
    expect(result).toBe(file)
    expect(file.size).toBe(11)
    expect(file.url).toBe(`https://cdn.example.com/${file.key}`)
    expect(file.storage).toBe(storage)
    expect(await storage.readFile(file)).toBe(data)
    expect(await file.read()).toBe(data)
    expect(await storage.listKeys()).toEqual([file.key])
  })

  it('removes files', async () => {
    const storage = createMemoryStorage()
    const file = await storage.addFile({ key: 'a.txt' }, Buffer.from('a'))
    await storage.removeFile(file)
    expect(await storage.listKeys()).toEqual([])
  })

  it('returns file paths relative to the app base path', () => {
    const storage = createMemoryStorage({ path: 'uploads' })
    expect(storage.getFilePath({ key: 'a.txt' })).toBe(
      path.resolve('/app', 'uploads', 'a.txt')
    )
  })

  it('returns no file paths or urls without path and url', () => {
    const storage = createMemoryStorage()
    expect(storage.getFilePath({ key: 'a.txt' })).toBeUndefined()
    expect(storage.getFileUrl({ key: 'a.txt' })).toBeUndefined()
  })

  it('joins file urls with the path of the base url', () => {
    const storage = createMemoryStorage({ url: 'https://cdn.example.com/f/' })
    expect(storage.getFileUrl({ key: 'a.txt' })).toBe(
      'https://cdn.example.com/f/a.txt'
    )
  })

  it('provides no-op default implementations', async () => {
    const storage = new Storage(createApp(), 'base', {})
    await storage.setup()
    await storage.initialize()
    const file = { key: 'a.txt' }
    expect(storage.getFilePath(file)).toBeUndefined()
    expect(storage.getFileUrl(file)).toBeUndefined()
    await expect(storage.removeFile(file)).resolves.toBeUndefined()
  })

  it('throws for reading and listing by default', async () => {
    const storage = createStorage()
    await expect(storage.readFile({ key: 'a.txt' })).rejects.toThrow(
      `Unable to read the files of storage 'test'.`
    )
    await expect(storage.listKeys()).rejects.toThrow(
      `Unable to list the keys of storage 'test'.`
    )
    await expect(storage.listFiles()).rejects.toThrow(
      `Unable to list the files of storage 'test'.`
    )
  })
})

describe('Storage: dimensions of videos', () => {
  const addVideo = (data: Buffer) =>
    createMemoryStorage().addFile(
      { key: 'movie.mp4', name: 'movie.mp4', type: 'video/mp4' },
      data,
      { readDimensions: true }
    )

  it.each(['isom', 'M4V ', 'qt  '])(
    `reads the video track of '%s' files`,
    async brand => {
      expect(await addVideo(createVideo(brand))).toMatchObject({
        width: 1920,
        height: 1080
      })
    }
  )

  it('reads videos with their index after the data', async () => {
    const data = Buffer.alloc(1000, 1)
    const padding = createBox('free', Buffer.alloc(16))
    for (const box of [createBox('mdat', data), createLargeBox('mdat', data)]) {
      expect(await addVideo(createVideo('isom', box, padding))).toMatchObject({
        width: 1920,
        height: 1080
      })
    }
  })

  it('stores invalid and incomplete videos without dimensions', async () => {
    // Reading can't be stopped from within the process, so use one of its own
    // with a deadline:
    const videos = [
      // Boxes that are smaller than their header:
      ...[2, 4, 7].map(size => {
        const box = createBox('hdlr')
        box.writeUInt32BE(size)
        return createVideo('isom', box).subarray(0, 28)
      }),
      createVideo('isom', createLargeBox('free', Buffer.alloc(0)).fill(0, 8)),
      // A handler without content, and a video that ends before its track:
      createVideo('isom', createBox('hdlr')).subarray(0, 28),
      createVideo().subarray(0, 200)
    ]
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [
        '--conditions=@ditojs/source',
        '--input-type=module',
        '--eval',
        `
        import { Application, Storage } from '${
          new URL('../index.ts', import.meta.url)
        }'
        const app = new Application({ config: { log: false } })
        const storage = new Storage(app, 'videos', {})
        for (const video of ${
          JSON.stringify(videos.map(video => video.toString('base64')))
        }) {
          const file = await storage.addFile(
            { key: 'movie.mp4', name: 'movie.mp4', type: 'video/mp4' },
            Buffer.from(video, 'base64'),
            { readDimensions: true }
          )
          console.log('width' in file)
        }
        process.exit()
        `
      ],
      { timeout: 10_000 }
    )
    expect(stdout.trim().split('\n')).toEqual(videos.map(() => 'false'))
  })
})

describe('Storage: dimensions of PNM images', () => {
  const addImage = (data: Buffer) =>
    createMemoryStorage().addFile(
      { key: 'scan.ppm', name: 'scan.ppm', type: 'image/x-portable-pixmap' },
      data,
      { readDimensions: true }
    )

  it('reads them from the start of the file', async () => {
    const head = Buffer.from('P6\n# Scanned in 1928\n640 480\n255\n')
    const image = Buffer.concat([head, Buffer.alloc(100_000)])
    expect(await addImage(image)).toMatchObject({ width: 640, height: 480 })
  })

  it('only looks for them there', async () => {
    const lines = Buffer.alloc(1_000_000, '\n')
    const start = performance.now()
    const file = await addImage(Buffer.concat([Buffer.from('P6\n'), lines]))
    expect(performance.now() - start).toBeLessThan(500)
    expect(file).not.toHaveProperty('width')
  })
})

describe('Storage: conversion of files', () => {
  it('converts multer files to asset file data', () => {
    const storage = createMemoryStorage({ url: 'https://cdn.example.com/' })
    const [file] = storage.convertStorageFiles([
      {
        key: 'abc.png',
        originalname: 'cover.png',
        mimetype: 'image/png',
        size: 100,
        width: 320,
        height: 200,
        profile: 'gray'
      } as StorageFile
    ])
    expect(file).toEqual({
      key: 'abc.png',
      name: 'cover.png',
      type: 'image/png',
      size: 100,
      url: 'https://cdn.example.com/abc.png',
      width: 320,
      height: 200,
      profile: 'gray',
      signature: expect.stringMatching(/^[0-9a-f]{64}$/)
    })
    expect(storage.verifyAssetFile(file)).toBe(true)
  })

  it('accepts existing AssetFile instances without signature', () => {
    const storage = createMemoryStorage()
    const file = AssetFile.create({ name: 'a.txt', data: 'a' })
    storage.convertAssetFile(file)
    expect(file.storage).toBe(storage)
  })

  it('accepts unsigned files from allowed import sources', () => {
    const storage = createMemoryStorage({
      allowedImports: ['https://images.example.com/**', 'file://imports/*']
    })
    const remote = {
      key: 'remote.png',
      url: 'https://images.example.com/covers/remote.png'
    }
    storage.convertAssetFile(remote)
    expect(remote).toBeInstanceOf(AssetFile)
    const local = {
      key: 'local.png',
      url: `file://${path.resolve('imports/local.png')}`
    }
    storage.convertAssetFile(local)
    expect(local).toBeInstanceOf(AssetFile)
  })

  it('rejects unsigned files from other sources', () => {
    const storage = createMemoryStorage({
      allowedImports: ['https://images.example.com/**']
    })
    expect(() =>
      storage.convertAssetFile({
        key: 'a.png',
        url: 'https://evil.example.com/a.png'
      })
    ).toThrow(`Invalid asset signature for file 'a.png'`)
    expect(() =>
      storage.convertAssetFile({
        key: 'b.png',
        name: 'b.png',
        url: 'file:///etc/passwd'
      })
    ).toThrow(`Invalid asset signature for file 'b.png'`)
  })

  it('accepts trusted files without signature', () => {
    const storage = createMemoryStorage()
    const file = { key: 'a.png', signature: 'whatever' }
    storage.convertAssetFile(file, { trusted: true })
    expect(file).toBeInstanceOf(AssetFile)
    expect('signature' in file).toBe(false)
  })

  it('isImportSourceAllowed() rejects everything without config', () => {
    const storage = createMemoryStorage()
    expect(storage.isImportSourceAllowed('https://example.com/a.png')).toBe(
      false
    )
    expect(storage.isImportSourceAllowed(undefined)).toBe(false)
  })

  it('isImportSourceAllowed() rejects missing urls with config', () => {
    const storage = createMemoryStorage({
      allowedImports: ['https://images.example.com/**']
    })
    expect(storage.isImportSourceAllowed(undefined)).toBe(false)
  })

  it('accepts signed files without url when imports are allowed', () => {
    const storage = createMemoryStorage({
      allowedImports: ['https://images.example.com/**']
    })
    const file = { key: 'signed.png', name: 'signed.png' }
    storage.signAssetFile(file)
    storage.convertAssetFile(file)
    expect(file).toBeInstanceOf(AssetFile)
  })
})

describe('Storage: signatures', () => {
  it('signs files so that they can be verified', () => {
    const storage = createMemoryStorage()
    const file: PlainObject = { key: 'a.png' }
    storage.signAssetFile(file)
    expect(file.signature).toMatch(/^[0-9a-f]{64}$/)
    expect(storage.verifyAssetFile(file)).toBe(true)
  })

  it('keeps the signatures of files without profile', () => {
    const storage = createMemoryStorage()
    const file = {
      key: 'abc.png',
      name: 'cover.png',
      type: 'image/png',
      size: 100,
      url: 'https://cdn.example.com/abc.png',
      width: 320,
      height: 200
    }
    // The signature as it was made before profiles were read:
    const signature = crypto
      .createHmac('sha256', 'test-secret')
      .update(JSON.stringify(Object.values(file)))
      .digest('hex')
    expect(storage.verifyAssetFile({ ...file, signature })).toBe(true)
  })

  it('rejects signed files with added or removed profiles', () => {
    const storage = createMemoryStorage()
    const file: PlainObject = { key: 'abc.jpg', name: 'cover.jpg' }
    storage.signAssetFile(file)
    expect(storage.verifyAssetFile({ ...file, profile: 'gray' })).toBe(false)
    const fileWithProfile: PlainObject = { ...file, profile: 'gray' }
    storage.signAssetFile(fileWithProfile)
    expect(storage.verifyAssetFile(fileWithProfile)).toBe(true)
    // As clients may send it:
    const fileWithNull: PlainObject = { ...fileWithProfile, profile: null }
    expect(storage.verifyAssetFile(fileWithNull)).toBe(false)
    const { profile, ...fileWithoutProfile } = fileWithProfile
    expect(storage.verifyAssetFile(fileWithoutProfile)).toBe(false)
  })

  it('accepts signed files sent back unchanged', () => {
    const storage = createMemoryStorage({ url: 'https://cdn.example.com/' })
    const uploaded = storage.convertStorageFile({
      key: 'abc.png',
      originalname: 'cover.png',
      mimetype: 'image/png',
      size: 100,
      width: 320,
      height: 200
    } as StorageFile)
    const fromClient = JSON.parse(JSON.stringify(uploaded))
    storage.convertAssetFile(fromClient)
    expect(fromClient).toBeInstanceOf(AssetFile)
  })

  it('rejects signed files with changed metadata', () => {
    const storage = createMemoryStorage({ url: 'https://cdn.example.com/' })
    const uploaded = storage.convertStorageFile({
      key: 'abc.png',
      originalname: 'cover.png',
      mimetype: 'image/png',
      size: 100,
      width: 320,
      height: 200,
      profile: 'rgb'
    } as StorageFile)
    for (const [key, value] of Object.entries({
      url: 'javascript:alert(1)',
      name: 'invoice.pdf',
      type: 'text/html',
      size: 101,
      width: 321,
      height: 201,
      profile: 'gray'
    })) {
      expect(() =>
        storage.convertAssetFile({ ...uploaded, [key]: value })
      ).toThrow('Invalid asset signature')
    }
  })

  it('rejects signatures created with other keys', () => {
    const storage = createMemoryStorage()
    const other = new Storage(
      createApp({ keys: ['other-secret'] }),
      'other',
      {}
    )
    const file = { key: 'a.png' }
    other.signAssetFile(file)
    expect(storage.verifyAssetFile(file)).toBe(false)
  })

  it('rejects missing, malformed and truncated signatures', () => {
    const storage = createMemoryStorage()
    const file: PlainObject = { key: 'a.png' }
    // @ts-expect-error Invalid on purpose.
    expect(storage.verifyAssetFile(null)).toBe(false)
    expect(storage.verifyAssetFile(file)).toBe(false)
    expect(storage.verifyAssetFile({ ...file, signature: 'xyz' })).toBe(false)
    storage.signAssetFile(file)
    expect(
      storage.verifyAssetFile({ ...file, signature: file.signature.slice(2) })
    ).toBe(false)
  })

  it('signs with a shared fallback secret when no keys exist', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      Storage._fallbackSecret = undefined
      const storage1 = new Storage(createApp({}), 'one', {})
      const storage2 = new Storage(createApp({}), 'two', {})
      const file = { key: 'a.png' }
      storage1.signAssetFile(file)
      expect(storage2.verifyAssetFile(file)).toBe(true)
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0][0]).toContain('No app.keys configured')
    } finally {
      Storage._fallbackSecret = undefined
      warn.mockRestore()
    }
  })
})

describe('Storage: uploads', () => {
  it('returns no upload storage without a multer storage', () => {
    const storage = createMemoryStorage()
    expect(storage.getUploadStorage({})).toBe(null)
  })

  it('creates upload storages that inherit from the multer storage', () => {
    const storage = createMemoryStorage()
    storage.storage = createUploadEngine()
    const uploadStorage = storage.getUploadStorage({})
    expect(Object.getPrototypeOf(uploadStorage)).toBe(storage.storage)
    expect(uploadStorage!._removeFile).toBe(storage.storage._removeFile)
  })

  it('handles uploads through the multer storage', async () => {
    const storage = createMemoryStorage()
    storage.storage = createUploadEngine()
    const uploadStorage = storage.getUploadStorage({})
    const result = await new Promise<UploadedFile>((resolve, reject) => {
      uploadStorage!._handleFile(
        {} as UploadRequest,
        createUpload([Buffer.from('text')], 'text/plain'),
        (err, result) => (err ? reject(err) : resolve(result as UploadedFile))
      )
    })
    expect(result.data.toString()).toBe('text')
  })

  it('passes upload errors on to the callback', async () => {
    const storage = createMemoryStorage()
    storage.storage = {
      _handleFile(req, file, callback) {
        callback(new Error('Disk full'))
      }
    } as multer.StorageEngine
    const uploadStorage = storage.getUploadStorage({})
    const error = await new Promise<Error>(resolve => {
      uploadStorage!._handleFile(
        {} as UploadRequest,
        createUpload([]),
        resolve
      )
    })
    expect(error.message).toBe('Disk full')
  })

  it('reads the dimensions of images with `readDimensions`', async () => {
    const storage = createMemoryStorage()
    storage.storage = createUploadEngine()
    const header = createPngHeader(320, 200)
    const rest = Buffer.from('rest of the image')
    // Split the header so the dimensions are only known after two chunks:
    const file = createUpload([
      header.subarray(0, 10),
      header.subarray(10),
      rest
    ])
    const result = (await storage._handleUpload({} as UploadRequest, file, {
      readDimensions: true
    })) as UploadedFile
    expect(file.width).toBe(320)
    expect(file.height).toBe(200)
    // The full data still reaches the multer storage:
    expect(result.data).toEqual(Buffer.concat([header, rest]))
    expect(storage.app.emit).not.toHaveBeenCalled()
  })

  it('reports media files without readable dimensions', async () => {
    const storage = createMemoryStorage()
    storage.storage = createUploadEngine()
    const file = createUpload([Buffer.from('not an image')], 'video/mp4')
    const result = (await storage._handleUpload({} as UploadRequest, file, {
      readDimensions: true
    })) as UploadedFile
    expect(file.width).toBeUndefined()
    expect(result.data.toString()).toBe('not an image')
    expect(storage.app.emit).toHaveBeenCalledWith(
      'error',
      new Error('Unable to determine image size')
    )
  })

  it('stops reading dimensions after the head of the upload', async () => {
    const storage = createMemoryStorage()
    storage.storage = createUploadEngine()
    const stream = new PassThrough()
    const file = {
      originalname: 'movie.mp4',
      mimetype: 'video/mp4',
      stream: stream as Readable
    } as StorageFile
    const promise = storage._handleUpload({} as UploadRequest, file, {
      readDimensions: true
    })
    const head = Buffer.alloc(9 * 1024 * 1024)
    stream.write(head)
    // Give up before the upload ends:
    await vi.waitFor(() => {
      expect(storage.app.emit).toHaveBeenCalledWith(
        'error',
        new Error('Unable to determine image size')
      )
    })
    stream.end(Buffer.from('rest'))
    const result = (await promise) as UploadedFile
    expect(file.width).toBeUndefined()
    expect(result.data).toEqual(Buffer.concat([head, Buffer.from('rest')]))
  })

  it('parses the head of uploads again only once it has doubled', async () => {
    const storage = createMemoryStorage()
    storage.storage = createUploadEngine()
    const readMediaAttributes = vi.mocked(leather.readMediaAttributes)
    readMediaAttributes.mockClear()
    const chunks = Array.from({ length: 256 }, () => Buffer.alloc(1024))
    const file = createUpload(chunks)
    const result = (await storage._handleUpload({} as UploadRequest, file, {
      readDimensions: true
    })) as UploadedFile
    // After 1, 2, 4, … 256 chunks, and at the end:
    expect(readMediaAttributes).toHaveBeenCalledTimes(10)
    expect(result.data).toEqual(Buffer.concat(chunks))
  })

  it('reads dimensions that are only complete at the end', async () => {
    const storage = createMemoryStorage()
    storage.storage = createUploadEngine()
    const video = createVideo('isom', createBox('mdat', Buffer.alloc(300)))
    const chunks = [
      video.subarray(0, 400),
      video.subarray(400, 500),
      video.subarray(500)
    ]
    const file = createUpload(chunks, 'video/mp4')
    const result = (await storage._handleUpload({} as UploadRequest, file, {
      readDimensions: true
    })) as UploadedFile
    expect(file).toMatchObject({ width: 1920, height: 1080 })
    expect(result.data).toEqual(video)
  })

  test('handles empty media uploads with `readDimensions`', async () => {
    const storage = createMemoryStorage()
    storage.storage = createUploadEngine()
    const stream = new PassThrough()
    const file = {
      originalname: 'empty.png',
      mimetype: 'image/png',
      stream: stream as Readable
    } as StorageFile
    const promise = storage._handleUpload({} as UploadRequest, file, {
      readDimensions: true
    })
    // Emit `end` directly, so a thrown error surfaces here and not as an
    // uncaught exception.
    expect(() => stream.emit('end')).not.toThrow()
    await promise
  })

  it('reads profiles that follow the dimensions in later chunks', async () => {
    const storage = createMemoryStorage()
    storage.storage = createUploadEngine()
    const data = await fs.readFile(
      new URL('./__fixtures__/rgb-profile.png', import.meta.url)
    )
    const chunks = []
    for (let offset = 0; offset < data.length; offset += 16) {
      chunks.push(data.subarray(offset, offset + 16))
    }
    const file = createUpload(chunks)
    const result = (await storage._handleUpload({} as UploadRequest, file, {
      readDimensions: true,
      readColorProfile: true
    })) as UploadedFile
    expect(file).toMatchObject({ width: 8, height: 8, profile: 'rgb' })
    expect(result.data).toEqual(data)
    expect(storage.app.emit).not.toHaveBeenCalled()
  })

  it('reports no missing dimensions with only `readColorProfile`', async () => {
    const storage = createMemoryStorage()
    storage.storage = createUploadEngine()
    const file = createUpload([Buffer.from('not an image')])
    const result = (await storage._handleUpload({} as UploadRequest, file, {
      readColorProfile: true
    })) as UploadedFile
    expect(file.profile).toBeUndefined()
    expect(result.data.toString()).toBe('not an image')
    expect(storage.app.emit).not.toHaveBeenCalled()
  })

  it('does not read dimensions of other file types', async () => {
    const storage = createMemoryStorage()
    storage.storage = createUploadEngine()
    const file = createUpload([createPngHeader(10, 10)], 'application/pdf')
    await storage._handleUpload({} as UploadRequest, file, {
      readDimensions: true
    })
    expect(file.width).toBeUndefined()
  })

  it('does not read dimensions without `readDimensions`', async () => {
    const storage = createMemoryStorage()
    storage.storage = createUploadEngine()
    const file = createUpload([createPngHeader(10, 10)])
    await storage._handleUpload({} as UploadRequest, file, {})
    expect(file.width).toBeUndefined()
  })

  it('rejects when a media upload stream errors', async () => {
    const storage = createMemoryStorage()
    storage.storage = createUploadEngine()
    const stream = new PassThrough()
    const file = { ...createUpload([]), stream }
    const promise = storage._handleUpload({} as UploadRequest, file, {
      readDimensions: true
    })
    stream.destroy(new Error('Stream failed'))
    await expect(promise).rejects.toThrow('Stream failed')
  })

  it('forwards stream errors after piping a media upload', async () => {
    const storage = createMemoryStorage()
    storage.storage = createUploadEngine()
    const stream = new PassThrough()
    const file = { ...createUpload([]), stream }
    const promise = storage._handleUpload({} as UploadRequest, file, {
      readDimensions: true
    })
    stream.write(createPngHeader(10, 10))
    await new Promise(resolve => setImmediate(resolve))
    stream.destroy(new Error('Aborted mid-upload'))
    await expect(promise).rejects.toThrow('Aborted mid-upload')
  })
})
