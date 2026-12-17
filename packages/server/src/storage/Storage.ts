import path from 'path'
import { URL } from 'url'
import crypto from 'crypto'
import multer from '@koa/multer'
import picomatch from 'picomatch'
import { PassThrough } from 'stream'
import { readMediaAttributes } from 'leather'
import { hyphenate, isString, toPromiseCallback } from '@ditojs/utils'
import { AssetFile } from './AssetFile.ts'
import { readColorProfile } from './colorProfile.ts'
import { AssetError } from '../errors/AssetError.ts'
import { resolveFileUrl } from '../utils/asset.ts'
import type { IncomingMessage } from 'http'
import type { Readable } from 'stream'
import type { Application } from '../app/Application.ts'
import type { PlainObject } from '../types.ts'

// The file objects of multer, with the properties that storages add, and the
// stream of the upload that multer passes on to storage engines:
export type StorageFile = multer.File & {
  key: string
  stream: Readable
  width?: number
  height?: number
  profile?: string
}

type MediaAttributes = Pick<StorageFile, 'width' | 'height' | 'profile'>

const storageClasses: Record<string, typeof Storage> = {}

// NOTE: Videos with their index at the end, which isn't optimized for the web,
// need more than the head, and are stored without dimensions when larger.
// Profiles of images come before their image data, well within the head.
const headLength = 8 * 1024 * 1024

export class Storage {
  declare app: Application
  declare name: string
  declare config: PlainObject
  declare url?: string
  declare path?: string
  declare isPublic: boolean
  declare concurrency: number
  declare storage: multer.StorageEngine | null

  // Set by `register()`, unless the storage class defines it:
  declare static type?: string
  static _fallbackSecret?: Buffer

  isInitialized = false

  constructor(app: Application, name: string, config: PlainObject) {
    this.app = app
    this.name = name
    this.config = config
    this.url = config.url
    this.path = config.path
    // Files of public storages have a `url`. Storages with `url` are public
    // unless `config.public` is `false`.
    this.isPublic = config.public ?? !!config.url
    // Use a default concurrency of 8 for storage IO, e.g. the importing of
    // foreign assets.
    this.concurrency = config.concurrency ?? 8
    // The actual multer storage object.
    this.storage = null
  }

  // Internal, called by the application: storage implementations set
  // themselves up here, like `DiskStorage` and `S3Storage`. Their subclasses
  // override `initialize()`, which stays empty, so they never need to call
  // super.
  // @overridable
  async setup() {}

  // @overridable
  async initialize() {}

  static register(storageClass: typeof Storage) {
    const type = (
      storageClass.type ||
      hyphenate(storageClass.name.match(/^(.*?)(?:Storage|)$/)![1])
    )
    storageClass.type = type
    storageClasses[type] = storageClass
  }

  static get(type: string) {
    return storageClasses[type] || null
  }

  getUploadStorage(config: PlainObject): multer.StorageEngine | null {
    // Returns a storage that inherits from this.storage but overrides
    // _handleFile to pass on `config` to the call of `handleUpload()`
    return this.storage
      ? Object.setPrototypeOf(
          {
            _handleFile: async (
              req: IncomingMessage,
              file: StorageFile,
              callback: (error: unknown, info?: multer.File) => void
            ) => {
              try {
                callback(null, await this._handleUpload(req, file, config))
              } catch (err) {
                callback(err)
              }
            }
          },
          this.storage
        )
      : null
  }

  getUploadHandler(config: PlainObject & multer.Options) {
    const storage = this.getUploadStorage(config)
    return storage ? multer({ ...config, storage }).any() : null
  }

  getUniqueKey(name: string) {
    return AssetFile.getUniqueKey(name)
  }

  isImportSourceAllowed(url: unknown) {
    // Files of storages without `url` have no url to match.
    if (!isString(url)) return false
    return picomatch.isMatch(
      resolveFileUrl(url as string),
      (this.config.allowedImports || []).map(resolveFileUrl)
    )
  }

  convertAssetFile(file: PlainObject, { trusted = false } = {}) {
    const isInstance = file instanceof AssetFile
    // Files from allowed sources keep their `url`, as imports fetch their data
    // from it. `AssetFile` instances that are converted again keep theirs, as
    // they can be such imports.
    const shouldKeepUrl = (
      !trusted && (
        isInstance ||
        this.isImportSourceAllowed(file.url)
      )
    )
    if (!trusted && !isInstance) {
      if (!this.verifyAssetFile(file)) {
        if (!shouldKeepUrl) {
          throw new AssetError(
            `Invalid asset signature for file '${
              file.name ?? file.key
            }'`
          )
        }
        // Nothing vouches for the keys of unsigned imports, so only accept
        // generated ones:
        // `test()` converts the `String` objects that `isString()` accepts:
        if (
          !(isString(file.key) && generatedKeyRegExp.test(file.key as string))
        ) {
          throw new AssetError(
            `Invalid asset key for file '${file.name ?? file.key}'`
          )
        }
      }
      // Signatures don't cover data, and imports load their data from `url`,
      // so never take file data from clients:
      delete file.data
    }
    // Remove signature once the data made it to here.
    delete file.signature
    // All other files get the url of this storage, as stored urls can differ
    // from it.
    if (!shouldKeepUrl && isString(file.key)) {
      const url = this.getFileUrl(file)
      if (url) {
        file.url = url
      } else {
        delete file.url
      }
    }
    AssetFile.convert(file, this)
  }

  convertStorageFile(storageFile: StorageFile) {
    // Convert multer file object to our own file object format:
    const file: PlainObject = {
      key: storageFile.key,
      name: storageFile.originalname,
      type: storageFile.mimetype,
      size: storageFile.size,
      url: this.getFileUrl(storageFile),
      // In case `config.readDimensions` is set:
      width: storageFile.width,
      height: storageFile.height,
      // In case `config.readColorProfile` is set:
      profile: storageFile.profile
    }
    this.signAssetFile(file)
    return file
  }

  convertStorageFiles(storageFiles: StorageFile[]) {
    return storageFiles.map(storageFile => this.convertStorageFile(storageFile))
  }

  async addFile(file: PlainObject, data: Buffer | string) {
    await this._addFile(file, data)
    file.size = Buffer.byteLength(data)
    // TODO: Support `config.readDimensions`, but this can only be done once
    // there are separate storage instances per model assets config!
    this.convertAssetFile(file, { trusted: true })
    return file
  }

  async removeFile(file: PlainObject) {
    await this._removeFile(file)
  }

  async readFile(file: PlainObject) {
    return this._readFile(file)
  }

  async readFileAttributes(file: PlainObject, config: PlainObject) {
    // The storage classes implement `_readFile()`:
    const data = (await this.readFile(file))!
    return Object.assign(file, readAttributes(data, config).attributes)
  }

  async listKeys() {
    return this._listKeys()
  }

  async listFiles() {
    return this._listFiles()
  }

  getFilePath(file: PlainObject) {
    return this._getFilePath(file)
  }

  getFileUrl(file: PlainObject) {
    return this.isPublic ? this._getFileUrl(file) : undefined
  }

  signAssetFile(file: PlainObject) {
    file.signature = this._signAssetFile(file)
  }

  verifyAssetFile(file: PlainObject) {
    // Files without a string key can't carry a valid signature.
    if (isString(file?.key)) {
      const expected = this._signAssetFile(file)
      try {
        return crypto.timingSafeEqual(
          Buffer.from(expected, 'hex'),
          Buffer.from(file.signature, 'hex')
        )
      } catch {
        // Catches missing or malformed signatures.
        // Fall through to return false below.
      }
    }
    return false
  }

  _signAssetFile(file: PlainObject) {
    // Koa also accepts a `Keygrip` as `keys`, but the application sets arrays:
    const secret = (
      (this.app.keys as string[] | undefined)?.[0] ??
      (Storage._fallbackSecret ??= this._createFallbackSecret())
    )
    const { key, name, type, size, url, width, height, profile } = file
    const values = [key, name, type, size, url, width, height]
    // Only sign profiles that are set, to keep the signatures of files
    // without one as they were before profiles were read:
    if (profile != null) {
      values.push(profile)
    }
    // `JSON.stringify()` turns missing values into `null`:
    return crypto
      .createHmac('sha256', secret)
      .update(JSON.stringify(values))
      .digest('hex')
  }

  _createFallbackSecret() {
    console.warn(
      'No app.keys configured for asset signatures. ' +
      'Please note that signatures will not survive ' +
      'process restarts, and users will be unable to ' +
      'update records with asset properties until they ' +
      'reload the page.'
    )
    return crypto.randomBytes(32)
  }

  _getUrl(...parts: string[]) {
    return this.url
      ? new URL(path.posix.join(...parts), this.url).toString()
      : undefined // So that it doesn't show up in JSON data.
  }

  _getPath(...parts: string[]) {
    return this.path
      ? path.resolve(this.app.basePath, this.path, ...parts)
      : undefined // So that it doesn't show up in JSON data.
  }

  // @overridable
  _getFilePath(_file: PlainObject): string | undefined {
    return undefined
  }

  // @overridable
  _getFileUrl(_file: PlainObject): string | undefined {
    return undefined
  }

  // @overridable
  async _addFile(_file: PlainObject, _data: Buffer | string) {}

  // @overridable
  async _removeFile(_file: PlainObject) {}

  // @overridable
  async _readFile(_file: PlainObject): Promise<Buffer | undefined> {
    return undefined
  }

  // @overridable
  async _listKeys(): Promise<string[] | undefined> {
    return undefined
  }

  // @overridable
  async _listFiles(): Promise<
    { key: string; lastModified: Date }[] | undefined
  > {
    return undefined
  }

  async _handleUpload(
    req: IncomingMessage,
    file: StorageFile,
    config: PlainObject
  ) {
    if (
      (config.readDimensions || config.readColorProfile) &&
      /^(image|video)\//.test(file.mimetype)
    ) {
      return this._handleMediaFile(req, file, config)
    } else {
      return this._handleFile(req, file)
    }
  }

  _handleFile(
    req: IncomingMessage,
    file: StorageFile,
    stream: Readable | null = null
  ) {
    // Calls the original `storage._handleFile()`, wrapped in a promise:
    return new Promise<multer.File | undefined>((resolve, reject) => {
      if (stream) {
        // Replace the original `file.stream` with the pass-through stream:
        Object.defineProperty(file, 'stream', {
          configurable: true,
          enumerable: false,
          value: stream
        })
      }
      // Storage engines pass no file on errors:
      this.storage!._handleFile(
        req,
        file,
        toPromiseCallback<multer.File | undefined, unknown>(resolve, reject)
      )
    })
  }

  async _handleMediaFile(
    req: IncomingMessage,
    file: StorageFile,
    config: PlainObject
  ) {
    const { attributes, stream } = await new Promise<{
      attributes: MediaAttributes
      stream: PassThrough
    }>(resolve => {
      let data: Buffer | null = null
      let attributes: MediaAttributes = {}

      const done = (hasUploadEnded = false) => {
        file.stream.off('data', onData).off('end', onEnd)
        if (config.readDimensions && !('width' in attributes)) {
          this.app.emit('error', new Error('Unable to determine image size'))
        }
        const stream = new PassThrough()
        if (hasUploadEnded) {
          // Nothing is left to pipe. `data` is still `null` if the upload is
          // empty, which `end()` accepts.
          stream.end(data)
        } else {
          stream.write(data)
          file.stream.pipe(stream)
        }
        resolve({ attributes, stream })
      }

      const onEnd = () => done(true)

      const onData = (chunk: Buffer) => {
        data = data ? Buffer.concat([data, chunk]) : chunk
        const result = readAttributes(data, config)
        attributes = result.attributes
        // Give up on media without the attributes in their head, instead of
        // buffering and parsing the whole upload:
        if (result.isComplete || data.length >= headLength) {
          done()
        }
      }

      file.stream
        .on('data', onData)
        .on('end', onEnd)
    })

    Object.assign(file, attributes)
    return this._handleFile(req, file, stream)
  }
}

// The keys of `AssetFile.getUniqueKey()`: a name, and an extension without
// path or URL delimiters, `%`, whitespace or control characters.
export const generatedKeyRegExp = /^[\w-]{2,}(\.[^\s\p{Cc}./\\:%?#]*)?$/u

// Reads the attributes that `config` asks for from the head of a media file.
// The result is only complete once the data reaches far enough for all of them.
function readAttributes(data: Buffer, config: PlainObject) {
  const attributes: MediaAttributes = {}
  let isComplete = true
  if (config.readDimensions) {
    let size = null
    try {
      size = readMediaAttributes(data)
    } catch {
      // Ignore errors in `readMediaAttributes()` on partial data.
    }
    // On partial data, sometimes we get results back from leather without
    // actual dimensions, so check for that.
    if (size?.mime && (size.width > 0 || size.height > 0)) {
      attributes.width = size.width
      attributes.height = size.height
    } else {
      isComplete = false
    }
  }
  if (config.readColorProfile) {
    try {
      const profile = readColorProfile(data)
      if (profile) {
        attributes.profile = profile
      }
    } catch {
      // Ignore errors in `readColorProfile()` on partial data.
      isComplete = false
    }
  }
  return { attributes, isComplete }
}
