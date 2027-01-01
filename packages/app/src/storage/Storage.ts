import path from 'path'
import { URL, fileURLToPath } from 'url'
import crypto from 'crypto'
import multer from 'multer'
import picomatch from 'picomatch'
import { PassThrough } from 'stream'
import {
  hyphenate,
  isPlainObject,
  isString,
  toPromiseCallback
} from '@ditojs/utils'
import {
  AssetFile,
  isUnverifiedImport,
  setUnverifiedImport,
  type AssetFileObject
} from './AssetFile.ts'
import { readColorProfile } from './colorProfile.ts'
import { readMediaAttributes } from './mediaAttributes.ts'
import { AssetError } from '../errors/AssetError.ts'
import {
  getExtensionType,
  keyExtensionPattern,
  resolveFileUrl
} from '../utils/asset.ts'
import type { Readable } from 'stream'
import type { Class } from 'type-fest'
import type { Application } from '../app/Application.ts'
import type { PlainObject } from '../types.ts'

export type StorageConfigs = { [key: string]: StorageConfig }

export interface CommonStorageConfig {
  /**
   * The concurrency at which assets are added to storage.
   *
   * @defaultValue `8`
   */
  concurrency?: number
  /**
   * The base URL at which assets are accessible.
   */
  url?: string
  /**
   * The path at which assets are stored, resolved against the base path of
   * the application.
   */
  path?: string
  /**
   * Whether the files are public, with a `url` resolved against `url` each
   * time they are read.
   *
   * @defaultValue `true` with `url`, else `false`
   */
  public?: boolean
  allowedImports?: string[]
}

export interface S3StorageConfig extends CommonStorageConfig {
  type: 's3'
  bucket: string
  /** The configuration of the aws-lite S3 client. */
  s3: {
    /**
     * The URL of the S3 service.
     *
     * @defaultValue `https://s3.${region}.amazonaws.com`
     */
    endpoint?: string
    region: string
    credentials: {
      accessKeyId: string
      secretAccessKey: string
      sessionToken?: string
    }
  }
  /** The canned ACL of stored objects, e.g. `'public-read'`. */
  acl?: string
  cacheControl?: string
  contentDisposition?: string
  contentEncoding?: string
  storageClass?: string
  serverSideEncryption?: string
  sseKmsKeyId?: string
}

export interface DiskStorageConfig extends CommonStorageConfig {
  type: 'disk'
  /**
   * The path to the directory where assets are stored on.
   */
  path: string
  /**
   * Whether to store files in a two-level nested folder structure using the
   * first two characters of the file key.
   *
   * @defaultValue `true`
   */
  nestedFolders?: boolean
}

export type StorageConfig = S3StorageConfig | DiskStorageConfig

/** A file as `Storage#listFiles()` lists it. */
export interface ListedFile {
  key: string
  lastModified: Date
}

// The request that multer passes to storage engines:
export type UploadRequest = Parameters<
  multer.StorageEngine['_handleFile']
>[0]

// The file objects of multer, with the properties that storages add, and the
// stream of the upload that multer passes on to storage engines:
export type StorageFile = Express.Multer.File & {
  key: string
  stream: Readable
  width?: number
  height?: number
  profile?: string
}

type StorageClass = Class<Storage> & { type?: string }

type MediaAttributes = Pick<StorageFile, 'width' | 'height' | 'profile'>

const storageClasses: Record<string, StorageClass> = {}

// NOTE: Videos with their index at the end, which isn't optimized for the web,
// need more than the head, and are stored without dimensions when larger.
// Profiles of images come before their image data, well within the head.
const headLength = 8 * 1024 * 1024

export class Storage<
  $Config extends CommonStorageConfig = CommonStorageConfig
> {
  declare app: Application
  declare name: string
  declare config: $Config
  declare url?: string
  declare path?: string
  declare isPublic: boolean
  declare concurrency: number
  declare storage: multer.StorageEngine | null

  // Set by `register()`, unless the storage class defines it:
  declare static type?: string
  static _fallbackSecret?: Buffer

  isInitialized = false

  constructor(app: Application, name: string, config: $Config) {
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

  static register(storageClass: StorageClass) {
    const type = (
      storageClass.type ||
      hyphenate(storageClass.name.match(/^(.*?)(?:Storage|)$/)![1])
    )
    storageClass.type = type
    storageClasses[type] = storageClass
  }

  static get(type: string): StorageClass | null {
    return storageClasses[type] || null
  }

  getUploadStorage(config: PlainObject): multer.StorageEngine | null {
    // Returns a storage that inherits from this.storage but overrides
    // _handleFile to pass on `config` to the call of `handleUpload()`
    return this.storage
      ? Object.setPrototypeOf(
          {
            _handleFile: async (
              req: UploadRequest,
              file: StorageFile,
              callback: (
                error: unknown,
                info?: Partial<Express.Multer.File>
              ) => void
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

  getUniqueKey(name: string) {
    return AssetFile.getUniqueKey(name)
  }

  isImportSourceAllowed(url: unknown) {
    // Files of storages without `url` have no url to match.
    const normalized = typeof url === 'string' && normalizeImportUrl(url)
    return (
      !!normalized &&
      picomatch.isMatch(
        normalized,
        (this.config.allowedImports || []).map(resolveFileUrl)
      )
    )
  }

  convertAssetFile(file: Partial<AssetFileObject>, { trusted = false } = {}) {
    const isInstance = file instanceof AssetFile
    if (!isInstance && !isPlainObject(file)) {
      throw new AssetError('Invalid asset file')
    }
    // Files from allowed sources keep their `url`, as imports fetch their data
    // from it. `AssetFile` instances that are converted again keep theirs, as
    // they can be such imports.
    let unverifiedImport = isInstance && !trusted && isUnverifiedImport(file)
    const shouldKeepUrl = (
      !trusted && (
        isInstance ||
        this.isImportSourceAllowed(file.url)
      )
    )
    if (!trusted && !isInstance) {
      if (!isString(file.key)) {
        throw new AssetError(
          isString(file.name)
            ? `Invalid asset file '${file.name}'`
            : 'Invalid asset file'
        )
      }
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
          !(isString(file.key) && generatedKeyRegExp.test(file.key))
        ) {
          throw new AssetError(
            `Invalid asset key for file '${file.name ?? file.key}'`
          )
        }
        unverifiedImport = true
      }
      // Signatures don't cover data, and imports load their data from `url`,
      // so never take file data from clients:
      Reflect.deleteProperty(file, 'data')
    }
    // Remove signature once the data made it to here.
    delete file.signature
    // All other files get the url of this storage, as stored urls can differ
    // from it.
    if (!shouldKeepUrl && isString(file.key)) {
      const url = this.getFileUrl(file as AssetFileObject)
      if (url) {
        file.url = url
      } else {
        delete file.url
      }
    }
    AssetFile.convert(file, this)
    if (unverifiedImport) {
      setUnverifiedImport(file)
    }
  }

  convertStorageFile(storageFile: StorageFile): AssetFileObject {
    // Convert multer file object to our own file object format:
    const file: AssetFileObject = {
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

  async addFile(
    file: Partial<AssetFileObject> & Pick<AssetFileObject, 'key'>,
    data: Buffer | string,
    config: PlainObject = {}
  ) {
    if (config.extensions != null) {
      file.type = getExtensionType(file.key)
    }
    await this._addFile(file, data)
    file.size = Buffer.byteLength(data)
    // Read the attributes that uploads of the asset would read:
    if (isMediaType(file.type)) {
      Object.assign(file, readAttributes(Buffer.from(data), config).attributes)
    }
    this.convertAssetFile(file, { trusted: true })
    // The file is an `AssetFile` once it is converted:
    return file as AssetFile
  }

  async removeFile(file: Pick<AssetFileObject, 'key'>) {
    await this._removeFile(file)
  }

  async readFile(file: Pick<AssetFileObject, 'key'>) {
    return this._readFile(file)
  }

  async readFileAttributes<$File extends Pick<AssetFileObject, 'key'>>(
    file: $File,
    config: PlainObject
  ) {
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

  getFilePath(file: Pick<AssetFileObject, 'key'>) {
    return this._getFilePath(file)
  }

  getFileUrl(file: Pick<AssetFileObject, 'key'>) {
    return this.isPublic ? this._getFileUrl(file) : undefined
  }

  signAssetFile(file: Partial<AssetFileObject>) {
    file.signature = this._signAssetFile(file)
  }

  verifyAssetFile(file: Partial<AssetFileObject>) {
    // Files without a string key can't carry a valid signature.
    if (isString(file?.key)) {
      const expected = this._signAssetFile(file)
      try {
        return crypto.timingSafeEqual(
          Buffer.from(expected, 'hex'),
          Buffer.from(file.signature!, 'hex')
        )
      } catch {
        // Catches missing or malformed signatures.
        // Fall through to return false below.
      }
    }
    return false
  }

  _signAssetFile(file: Partial<AssetFileObject>) {
    const secret = (
      this.app.keys?.[0] ??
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
  _getFilePath(_file: Pick<AssetFileObject, 'key'>): string | undefined {
    return undefined
  }

  // @overridable
  _getFileUrl(_file: Pick<AssetFileObject, 'key'>): string | undefined {
    return undefined
  }

  // @overridable
  async _addFile(
    _file: Pick<AssetFile, 'key' | 'type'>,
    _data: Buffer | string
  ) {}

  // @overridable
  async _removeFile(_file: Pick<AssetFileObject, 'key'>) {}

  // @overridable
  async _readFile(_file: Pick<AssetFileObject, 'key'>): Promise<Buffer> {
    throw new AssetError(`Unable to read the files of storage '${this.name}'.`)
  }

  // @overridable
  async _listKeys(): Promise<string[]> {
    throw new AssetError(`Unable to list the keys of storage '${this.name}'.`)
  }

  // @overridable
  async _listFiles(): Promise<ListedFile[]> {
    throw new AssetError(`Unable to list the files of storage '${this.name}'.`)
  }

  async _handleUpload(
    req: UploadRequest,
    file: StorageFile,
    config: PlainObject
  ) {
    if (
      (config.readDimensions || config.readColorProfile) &&
      isMediaType(file.mimetype)
    ) {
      return this._handleMediaFile(req, file, config)
    } else {
      return this._handleFile(req, file)
    }
  }

  _handleFile(
    req: UploadRequest,
    file: StorageFile,
    stream: Readable | null = null
  ) {
    // Calls the original `storage._handleFile()`, wrapped in a promise:
    return new Promise<Partial<Express.Multer.File> | undefined>(
      (resolve, reject) => {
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
          toPromiseCallback<Partial<Express.Multer.File> | undefined, unknown>(
            resolve,
            reject
          )
        )
      }
    )
  }

  async _handleMediaFile(
    req: UploadRequest,
    file: StorageFile,
    config: PlainObject
  ) {
    const { attributes, stream } = await new Promise<{
      attributes: MediaAttributes
      stream: PassThrough
    }>((resolve, reject) => {
      const chunks: Buffer[] = []
      let length = 0
      let nextLength = 0

      const cleanup = () => {
        file.stream
          .off('data', onData)
          .off('end', onEnd)
          .off('error', onError)
      }

      const read = (hasUploadEnded: boolean) => {
        const data = Buffer.concat(chunks)
        const { attributes, isComplete } = readAttributes(data, config)
        // Give up on media without the attributes in their head, instead of
        // buffering and parsing the whole upload:
        if (isComplete || hasUploadEnded || length >= headLength) {
          cleanup()
          if (config.readDimensions && !('width' in attributes)) {
            this.app.emit('error', new Error('Unable to determine image size'))
          }
          const stream = new PassThrough()
          if (hasUploadEnded) {
            // Nothing is left to pipe:
            stream.end(data)
          } else {
            file.stream.on('error', error => stream.destroy(error))
            stream.write(data)
            file.stream.pipe(stream)
          }
          resolve({ attributes, stream })
        } else {
          // Parsing starts over each time, so wait for twice the data:
          nextLength = Math.min(length * 2, headLength)
        }
      }

      const onData = (chunk: Buffer) => {
        chunks.push(chunk)
        length += chunk.length
        if (length >= nextLength) {
          read(false)
        }
      }

      const onEnd = () => read(true)

      const onError = (error: Error) => {
        cleanup()
        reject(error)
      }

      file.stream
        .on('data', onData)
        .on('end', onEnd)
        .on('error', onError)
    })

    Object.assign(file, attributes)
    return this._handleFile(req, file, stream)
  }
}

// The keys of `AssetFile.getUniqueKey()`.
export const generatedKeyRegExp = new RegExp(
  `^[\\w-]{2,}(${keyExtensionPattern})?$`,
  'u'
)

// Canonicalize import URLs before matching against `allowedImports`.
function normalizeImportUrl(url: string): string | null {
  try {
    if (url.startsWith('file://')) {
      const resolved = new URL(resolveFileUrl(url))
      if (resolved.protocol !== 'file:') return null
      return `file://${path.resolve(fileURLToPath(resolved))}`
    }
    const parsed = new URL(url)
    parsed.pathname = parsed.pathname.replace(/%5c/gi, '/')
    return new URL(parsed.href).href
  } catch {
    return null
  }
}

function isMediaType(type: string | undefined) {
  return /^(image|video)\//.test(type ?? '')
}

// Reads the attributes that `config` asks for from the head of a media file.
// Files without a profile get an `undefined` one, which replaces old ones.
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
    // On partial data, sometimes we get results back without actual dimensions,
    // so check for that.
    if (size?.mime && (size.width > 0 || size.height > 0)) {
      attributes.width = size.width
      attributes.height = size.height
    } else {
      isComplete = false
    }
  }
  if (config.readColorProfile) {
    try {
      attributes.profile = readColorProfile(data) ?? undefined
    } catch {
      // Ignore errors in `readColorProfile()` on partial data.
      isComplete = false
    }
  }
  return { attributes, isComplete }
}
