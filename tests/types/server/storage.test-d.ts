import { expectTypeOf, describe, it } from 'vitest'
import type multer from 'multer'
import type { Storage, StorageFile, AssetFileObject } from '@ditojs/server'

describe('Storage', () => {
  const storage = {} as Storage

  describe('StorageFile', () => {
    it('inherits Express.Multer.File properties', () => {
      const file = {} as StorageFile
      expectTypeOf(file.originalname)
        .not.toBeAny()
      expectTypeOf(file.originalname)
        .toEqualTypeOf<string>()
      expectTypeOf(file.mimetype).not.toBeAny()
      expectTypeOf(file.mimetype)
        .toEqualTypeOf<string>()
      expectTypeOf(file.size).not.toBeAny()
      expectTypeOf(file.size).toEqualTypeOf<number>()
      expectTypeOf(file.key).not.toBeAny()
      expectTypeOf(file.key).toEqualTypeOf<string>()
    })

    it('is assignable to Express.Multer.File', () => {
      const storageFile = {} as StorageFile
      expectTypeOf(
        storageFile
      ).toMatchTypeOf<Express.Multer.File>()
    })

    it('Express.Multer.File is not assignable to StorageFile', () => {
      const multerFile = {} as Express.Multer.File
      expectTypeOf(
        multerFile
      ).not.toMatchTypeOf<StorageFile>()
    })
  })

  describe('convertStorageFile', () => {
    it('converts StorageFile to AssetFileObject', () => {
      const file = {} as StorageFile
      expectTypeOf(
        storage.convertStorageFile(file)
      ).not.toBeAny()
      expectTypeOf(
        storage.convertStorageFile(file)
      ).toEqualTypeOf<AssetFileObject>()
    })

    it('converts array via convertStorageFiles', () => {
      const files = [] as StorageFile[]
      expectTypeOf(
        storage.convertStorageFiles(files)
      ).not.toBeAny()
      expectTypeOf(
        storage.convertStorageFiles(files)
      ).toEqualTypeOf<AssetFileObject[]>()
    })

    it('rejects plain objects', () => {
      // @ts-expect-error - not a StorageFile
      storage.convertStorageFile({ key: 'x' })
    })
  })

  describe('convertAssetFile', () => {
    it('accepts AssetFileObject', () => {
      const file: AssetFileObject = {
        key: 'abc.jpg',
        name: 'photo.jpg',
        type: 'image/jpeg',
        size: 1024,
        url: '/uploads/abc.jpg'
      }
      expectTypeOf(
        storage.convertAssetFile(file)
      ).toEqualTypeOf<void>()
    })

    it('rejects plain objects missing required fields', () => {
      // @ts-expect-error - missing required AssetFileObject fields
      storage.convertAssetFile({ key: 'x' })
    })
  })

  describe('getUploadStorage', () => {
    it('returns StorageEngine or null', () => {
      const result = storage.getUploadStorage({})
      expectTypeOf(result).not.toBeAny()
      expectTypeOf(result)
        .toEqualTypeOf<multer.StorageEngine | null>()
    })
  })
})

describe('Storage hooks', () => {
  it('converts asset files, also trusted ones', () => {
    const storage = {} as Storage
    storage.convertAssetFile({} as AssetFileObject, { trusted: true })
  })

  it('types the overridable hooks of storages', () => {
    expectTypeOf<Storage['_readFile']>().returns.toEqualTypeOf<
      Promise<Buffer>
    >()
    expectTypeOf<Storage['_listKeys']>().returns.toEqualTypeOf<
      Promise<string[]>
    >()
    expectTypeOf<Storage['_getFileUrl']>().returns.toEqualTypeOf<
      string | undefined
    >()
  })
})
