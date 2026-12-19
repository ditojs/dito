import fs from 'fs/promises'
import path from 'path'
import multer from 'multer'
import { mapConcurrently } from '@ditojs/utils'
import { removeIfEmpty } from '../utils/fs.ts'
import {
  Storage,
  type DiskStorageConfig,
  type StorageFile
} from './Storage.ts'
import { AssetError } from '../errors/AssetError.ts'
import type { AssetFile, AssetFileObject } from './AssetFile.ts'

// NOTE: `setup()` checks `path`, so `_getPath()` always returns one here.
export class DiskStorage extends Storage<DiskStorageConfig> {
  static type = 'disk'

  declare nestedFolders: boolean

  // @override
  async setup() {
    if (!this.path) {
      throw new Error(`Missing configuration (path) for storage ${this.name}`)
    }
    this.nestedFolders = this.config.nestedFolders ?? true
    this.storage = multer.diskStorage({
      // Multer's callbacks receive the internal storage file objects:
      destination: (req, file, cb) => {
        const storageFile = file as StorageFile
        // Add `storageFile.key` property to internal storage file object.
        storageFile.key = this.getUniqueKey(storageFile.originalname)
        const dir = this._getPath(this._getNestedFolder(storageFile.key))!
        fs.mkdir(dir, { recursive: true })
          .then(() => cb(null, dir))
          // Multer ignores the destination of errors:
          .catch(cb as (error: Error) => void)
      },

      filename: (req, file, cb) => {
        // Use added `storageFile.key` property for multer's `filename` also.
        cb(null, (file as StorageFile).key)
      }
    })
  }

  // @override
  _getFilePath(file: Pick<AssetFileObject, 'key'>) {
    const { key } = file
    if (
      !key ||
      key.includes('\0') ||
      (this.nestedFolders && (key.length < 2 || /[/\\]/.test(key)))
    ) {
      throw new AssetError(`Invalid asset key: '${key}'`)
    }
    const filePath = this._getPath(this._getNestedFolder(key), key)!
    // Never address files outside of the storage folder or the folder itself,
    // whatever the key. `path.join()` also handles folders at the root.
    const folder = path.join(this._getPath()!, path.sep)
    if (!filePath.startsWith(folder) || filePath === folder) {
      throw new AssetError(`Invalid asset key: '${key}'`)
    }
    return filePath
  }

  // @override
  _getFileUrl(file: Pick<AssetFileObject, 'key'>) {
    return this._getUrl(this._getNestedFolder(file.key, true), file.key)
  }

  // @override
  async _addFile(
    file: Pick<AssetFile, 'key' | 'type'>,
    data: Buffer | string
  ) {
    const filePath = this._getFilePath(file)
    const dir = path.dirname(filePath)
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(filePath, data)
  }

  // @override
  async _removeFile(file: Pick<AssetFileObject, 'key'>) {
    const filePath = this._getFilePath(file)
    await fs.unlink(filePath)
    if (this.nestedFolders) {
      // Clean up nested folders created with first two chars of `file.key`:
      const dir = path.dirname(filePath)
      if (await removeIfEmpty(dir)) {
        await removeIfEmpty(path.dirname(dir))
      }
    }
  }

  // @override
  async _readFile(file: Pick<AssetFileObject, 'key'>) {
    return fs.readFile(this._getFilePath(file))
  }

  // @override
  async _listKeys() {
    if (!this.nestedFolders) {
      const files: string[] = []
      for (const file of await fs.readdir(this._getPath()!)) {
        if (!file.startsWith('.')) {
          files.push(file)
        }
      }
      return files
    }

    const readDir = (...parts: string[]) =>
      fs.readdir(this._getPath(...parts)!, { withFileTypes: true })

    const files: string[] = []
    const list1 = await readDir()
    await mapConcurrently(
      list1,
      async level1 => {
        if (level1.isDirectory() && level1.name.length === 1) {
          const list2 = await readDir(level1.name)
          await mapConcurrently(
            list2,
            async level2 => {
              if (level2.isDirectory() && level2.name.length === 1) {
                const nestedFolder = this._getPath(level1.name, level2.name)!
                for (const file of await fs.readdir(nestedFolder)) {
                  if (!file.startsWith('.')) {
                    files.push(file)
                  }
                }
              }
            }
          )
        }
      }
    )
    return files
  }

  // @override
  async _listFiles() {
    const files = await mapConcurrently(
      await this._listKeys(),
      async key => {
        try {
          const stats = await fs.stat(this._getFilePath({ key }))
          if (stats.isFile()) {
            return { key, lastModified: stats.mtime }
          }
        } catch (error) {
          // Skip the files that are removed while listing:
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
      },
      { concurrency: 16 }
    )
    // `filter(Boolean)` doesn't narrow the type of the files:
    return files.filter(Boolean) as { key: string; lastModified: Date }[]
  }

  _getNestedFolder(key: string, posix = false) {
    // Store files in nested folders created with the first two chars of the
    // key, for faster access & management with large amounts of files.
    return this.nestedFolders
      ? (posix ? path.posix : path).join(key[0], key[1])
      : ''
  }
}
