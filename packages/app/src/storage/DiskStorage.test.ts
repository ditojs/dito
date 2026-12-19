import { vi } from 'vitest'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import zlib from 'zlib'
import { Readable } from 'stream'
import { Application } from '../app/Application.ts'
import { DiskStorage } from './DiskStorage.ts'
import { AssetFile } from './AssetFile.ts'
import { Storage } from './index.ts'
import type { PlainObject } from '../types.ts'
import type { StorageFile, UploadRequest } from './Storage.ts'

let basePath: string

beforeEach(async () => {
  basePath = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-disk-storage-'))
})

afterEach(async () => {
  await fs.rm(basePath, { recursive: true, force: true })
})

function createApp() {
  return new Application({
    basePath,
    config: {
      app: { keys: ['secret'] },
      log: { silent: true },
      logger: { prettyPrint: false, level: 'silent' }
    }
  })
}

async function createDiskStorage(config: PlainObject = {}) {
  const storage = new DiskStorage(createApp(), 'covers', {
    type: 'disk',
    path: 'covers',
    url: 'https://library.example.com/covers/',
    ...config
  })
  await storage.setup()
  return storage
}

function readImage(name: string) {
  return fs.readFile(new URL(`./__fixtures__/${name}`, import.meta.url))
}

// Images of 8 by 8 pixels, with the color space of their embedded profile:
const images: [string, string, string | undefined][] = [
  ['gray-profile.jpg', 'image/jpeg', 'gray'],
  ['rgb-profile.jpg', 'image/jpeg', 'rgb'],
  ['no-profile.jpg', 'image/jpeg', undefined],
  ['gray-profile.png', 'image/png', 'gray'],
  ['rgb-profile.png', 'image/png', 'rgb'],
  ['no-profile.png', 'image/png', undefined]
]

function getStoragePath(...parts: string[]) {
  return path.join(basePath, 'covers', ...parts)
}

function uploadFile(
  storage: Storage,
  {
    originalname,
    data,
    mimetype
  }: { originalname: string; data: Buffer; mimetype: string },
  config: PlainObject = {}
) {
  const uploadStorage = storage.getUploadStorage(config)
  const file = {
    fieldname: 'file',
    originalname,
    mimetype,
    stream: Readable.from([data])
  } as StorageFile
  return new Promise<StorageFile>((resolve, reject) => {
    uploadStorage!._handleFile({} as UploadRequest, file, (err, info) =>
      err ? reject(err) : resolve({ ...file, ...info })
    )
  })
}

describe('DiskStorage', () => {
  it('is registered as the `disk` storage type', () => {
    expect(Storage.get('disk')).toBe(DiskStorage)
  })

  it('throws on setup without a configured path', async () => {
    // @ts-expect-error Invalid on purpose.
    const storage = new DiskStorage(createApp(), 'covers', { type: 'disk' })
    await expect(storage.setup()).rejects.toThrow(
      'Missing configuration (path) for storage covers'
    )
  })

  describe('with nested folders (default)', () => {
    it('stores files in folders named after the first key chars', async () => {
      const storage = await createDiskStorage()
      expect(storage.nestedFolders).toBe(true)
      const file = AssetFile.create({ name: 'cover.txt', data: 'Front' })
      await storage.addFile(file, file.data!)
      const [a, b] = file.key
      expect(storage.getFilePath(file)).toBe(getStoragePath(a, b, file.key))
      expect(await fs.readFile(getStoragePath(a, b, file.key), 'utf8')).toBe(
        'Front'
      )
      expect(file.url).toBe(
        `https://library.example.com/covers/${a}/${b}/${file.key}`
      )
      expect(file.size).toBe(5)
      expect((await storage.readFile(file)).toString()).toBe('Front')
    })

    it('lists the keys of nested files, ignoring hidden files', async () => {
      const storage = await createDiskStorage()
      const files = []
      for (const name of ['a.txt', 'b.txt', 'c.txt']) {
        const file = AssetFile.create({ name, data: name })
        await storage.addFile(file, file.data!)
        files.push(file)
      }
      // Files and folders that don't follow the nesting scheme are ignored:
      await fs.writeFile(getStoragePath('.DS_Store'), '')
      await fs.writeFile(getStoragePath('stray.txt'), '')
      await fs.mkdir(getStoragePath('xy', 'z'), { recursive: true })
      await fs.writeFile(getStoragePath('xy', 'z', 'deep.txt'), '')
      const [a, b] = files[0].key
      await fs.writeFile(getStoragePath(a, b, '.hidden'), '')
      await fs.writeFile(getStoragePath(a, 'stray.txt'), '')
      const keys = await storage.listKeys()
      expect(keys!.sort()).toEqual(files.map(file => file.key).sort())
    })

    it('removes files and their emptied folders', async () => {
      const storage = await createDiskStorage()
      const file = AssetFile.create({ name: 'a.txt', data: 'a' })
      await storage.addFile(file, file.data!)
      await storage.removeFile(file)
      const [a, b] = file.key
      await expect(fs.access(getStoragePath(a, b))).rejects.toThrow()
      await expect(fs.access(getStoragePath(a))).rejects.toThrow()
      expect(await fs.readdir(getStoragePath())).toEqual([])
    })

    it('keeps folders that still contain other files', async () => {
      const storage = await createDiskStorage()
      const file = AssetFile.create({ name: 'a.txt', data: 'a' })
      await storage.addFile(file, file.data!)
      const [a, b] = file.key
      const sibling = { key: `${a}${b}sibling.txt` }
      await storage.addFile(sibling, Buffer.from('b'))
      await storage.removeFile(file)
      expect(await fs.readdir(getStoragePath(a, b))).toEqual([sibling.key])
    })

    it('keeps the outer folder when it contains other folders', async () => {
      const storage = await createDiskStorage()
      const first = { key: 'abfirst.txt' }
      const second = { key: 'acsecond.txt' }
      await storage.addFile(first, Buffer.from('1'))
      await storage.addFile(second, Buffer.from('2'))
      await storage.removeFile(first)
      expect(await fs.readdir(getStoragePath('a'))).toEqual(['c'])
    })

    it('rejects when removing missing files', async () => {
      const storage = await createDiskStorage()
      await expect(
        storage.removeFile({ key: 'missing.txt' })
      ).rejects.toMatchObject({ code: 'ENOENT' })
    })

    it('stores uploaded files in nested folders', async () => {
      const storage = await createDiskStorage()
      const uploaded = await uploadFile(storage, {
        originalname: 'Back Cover.TXT',
        mimetype: 'text/plain',
        data: Buffer.from('Back')
      })
      expect(uploaded.key).toMatch(/\.txt$/)
      expect(uploaded.filename).toBe(uploaded.key)
      const [a, b] = uploaded.key
      expect(uploaded.path).toBe(getStoragePath(a, b, uploaded.key))
      expect(await fs.readFile(uploaded.path, 'utf8')).toBe('Back')
      const file = storage.convertStorageFile(uploaded)
      expect(file).toMatchObject({
        key: uploaded.key,
        name: 'Back Cover.TXT',
        type: 'text/plain',
        size: 4,
        url: `https://library.example.com/covers/${a}/${b}/${uploaded.key}`
      })
      expect(await storage.listKeys()).toEqual([uploaded.key])
    })
  })

  it('keeps the paths of files inside the storage folder', async () => {
    const storage = await createDiskStorage({ nestedFolders: false })
    const outside = path.join(basePath, 'outside.txt')
    await fs.writeFile(outside, 'Outside')
    expect(() => storage.getFilePath({ key: '../outside.txt' })).toThrow(
      `Invalid asset key: '../outside.txt'`
    )
    await expect(storage.removeFile({ key: '../outside.txt' })).rejects.toThrow(
      `Invalid asset key: '../outside.txt'`
    )
    await expect(storage.readFile({ key: '../outside.txt' })).rejects.toThrow(
      `Invalid asset key: '../outside.txt'`
    )
    expect(await fs.readFile(outside, 'utf8')).toBe('Outside')
  })

  it('keeps the paths of files of storages at the filesystem root', async () => {
    const storage = new DiskStorage(createApp(), 'root', {
      type: 'disk',
      path: '/'
    })
    await storage.setup()
    expect(storage.getFilePath({ key: 'ab.txt' })).toBe(
      path.resolve('/', 'a', 'b', 'ab.txt')
    )
    expect(() => storage.getFilePath({ key: '..' })).toThrow(
      `Invalid asset key: '..'`
    )
  })

  it('rejects short keys and path separators with nested folders', async () => {
    const storage = await createDiskStorage()
    for (const key of [
      '',
      'a',
      '..',
      'a/../../stray',
      'a\\b.txt',
      'ab\0.txt'
    ]) {
      expect(() => storage.getFilePath({ key })).toThrow(
        `Invalid asset key: '${key}'`
      )
    }
  })

  describe('without nested folders', () => {
    it('stores, lists and removes files in the storage folder', async () => {
      const storage = await createDiskStorage({ nestedFolders: false })
      const file = AssetFile.create({ name: 'a.txt', data: 'a' })
      await storage.addFile(file, file.data!)
      expect(storage.getFilePath(file)).toBe(getStoragePath(file.key))
      expect(file.url).toBe(`https://library.example.com/covers/${file.key}`)
      await fs.writeFile(getStoragePath('.hidden'), '')
      expect(await storage.listKeys()).toEqual([file.key])
      const lastModified = new Date('2026-11-01T10:00:00Z')
      await fs.utimes(getStoragePath(file.key), lastModified, lastModified)
      // Folders aren't listed:
      await fs.mkdir(getStoragePath('folder'))
      expect(await storage.listFiles()).toEqual([
        { key: file.key, lastModified }
      ])
      await fs.rmdir(getStoragePath('folder'))
      await storage.removeFile(file)
      expect(await fs.readdir(getStoragePath())).toEqual(['.hidden'])
    })

    it('skips files removed while listing, and rejects on other errors', async () => {
      const storage = await createDiskStorage({ nestedFolders: false })
      const file = AssetFile.create({ name: 'a.txt', data: 'a' })
      await storage.addFile(file, file.data!)
      // A dangling link is listed but can't be read, like a removed file:
      await fs.symlink(
        getStoragePath('missing.txt'),
        getStoragePath('gone.txt')
      )
      expect(await storage.listFiles()).toEqual([
        { key: file.key, lastModified: expect.any(Date) }
      ])
      await fs.symlink(getStoragePath('loop.txt'), getStoragePath('loop.txt'))
      await expect(storage.listFiles()).rejects.toThrow(
        expect.objectContaining({ code: 'ELOOP' })
      )
    })

    it('stores uploaded files in the storage folder', async () => {
      const storage = await createDiskStorage({ nestedFolders: false })
      const uploaded = await uploadFile(storage, {
        originalname: 'cover.txt',
        mimetype: 'text/plain',
        data: Buffer.from('Cover')
      })
      expect(uploaded.path).toBe(getStoragePath(uploaded.key))
    })
  })

  it('reads image dimensions of uploads with `readDimensions`', async () => {
    const storage = await createDiskStorage()
    const header = Buffer.alloc(33)
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header)
    header.writeUInt32BE(13, 8)
    header.write('IHDR', 12)
    header.writeUInt32BE(64, 16)
    header.writeUInt32BE(48, 20)
    const uploaded = await uploadFile(
      storage,
      { originalname: 'cover.png', mimetype: 'image/png', data: header },
      { readDimensions: true }
    )
    expect(storage.convertStorageFile(uploaded)).toMatchObject({
      width: 64,
      height: 48,
      size: 33
    })
    expect(await fs.readFile(uploaded.path)).toEqual(header)
  })

  it.each(images)(
    'reads the profile of uploaded %s with `readColorProfile`',
    async (name, mimetype, profile) => {
      const storage = await createDiskStorage()
      const data = await readImage(name)
      const uploaded = await uploadFile(
        storage,
        { originalname: name, mimetype, data },
        { readDimensions: true, readColorProfile: true }
      )
      const file = storage.convertStorageFile(uploaded)
      expect(file).toMatchObject({ width: 8, height: 8, size: data.length })
      expect(file.profile).toBe(profile)
      expect(await fs.readFile(uploaded.path)).toEqual(data)
    }
  )

  it('reads no profile of uploads without `readColorProfile`', async () => {
    const storage = await createDiskStorage()
    const uploaded = await uploadFile(
      storage,
      {
        originalname: 'gray-profile.jpg',
        mimetype: 'image/jpeg',
        data: await readImage('gray-profile.jpg')
      },
      { readDimensions: true }
    )
    expect(storage.convertStorageFile(uploaded).profile).toBeUndefined()
  })

  describe('readFileAttributes()', () => {
    it.each(images)(
      'reads the dimensions and profile of stored %s',
      async (name, mimetype, profile) => {
        const storage = await createDiskStorage()
        const data = await readImage(name)
        const file = await storage.addFile(
          AssetFile.create({ name, data, type: mimetype }),
          data
        )
        expect(
          await storage.readFileAttributes(file, {
            readDimensions: true,
            readColorProfile: true
          })
        ).toBe(file)
        expect(file).toMatchObject({ width: 8, height: 8 })
        expect(file.profile).toBe(profile)
      }
    )

    it('only reads the attributes that are asked for', async () => {
      const storage = await createDiskStorage()
      const data = await readImage('gray-profile.png')
      const file = await storage.addFile(
        AssetFile.create({ name: 'gray-profile.png', data }),
        data
      )
      await storage.readFileAttributes(file, { readColorProfile: true })
      expect(file.profile).toBe('gray')
      expect(file.width).toBeUndefined()
    })

    it('only inflates the start of compressed profiles', async () => {
      const storage = await createDiskStorage()
      // A PNG with a profile of 16 MB that compresses to a few kilobytes:
      const profile = Buffer.alloc(16 * 1024 * 1024)
      profile.write('GRAY', 16)
      const chunk = Buffer.concat([
        Buffer.from('iCCPname\0\0'),
        zlib.deflateSync(profile)
      ])
      const length = Buffer.alloc(4)
      length.writeUInt32BE(chunk.length - 4)
      const data = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        length,
        chunk
      ])
      const file = await storage.addFile(
        AssetFile.create({ name: 'profile.png', data }),
        data
      )
      // Spy on the inflating, as its amount can't be seen from the result:
      const inflateSync = vi.spyOn(zlib, 'inflateSync')
      await storage.readFileAttributes(file, { readColorProfile: true })
      expect(file.profile).toBe('gray')
      const [{ value }] = inflateSync.mock.results
      expect(value.length).toBeLessThan(2 * 1024 * 1024)
      inflateSync.mockRestore()
    })

    it('sets nothing on files that are not media', async () => {
      const storage = await createDiskStorage()
      const file = await storage.addFile(
        AssetFile.create({ name: 'notes.txt', data: 'Chapter one' }),
        'Chapter one'
      )
      await storage.readFileAttributes(file, {
        readDimensions: true,
        readColorProfile: true
      })
      expect(file.width).toBeUndefined()
      expect(file.profile).toBeUndefined()
    })
  })

  it('passes errors when the upload folder cannot be created', async () => {
    const storage = await createDiskStorage()
    // A file where the storage folder should be makes `mkdir()` fail.
    await fs.writeFile(getStoragePath(), '')
    await expect(
      uploadFile(storage, {
        originalname: 'a.txt',
        mimetype: 'text/plain',
        data: Buffer.from('a')
      })
    ).rejects.toMatchObject({ code: expect.stringMatching(/EEXIST|ENOTDIR/) })
  })
})
