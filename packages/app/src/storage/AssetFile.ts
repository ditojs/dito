import path from 'path'
import mime from 'mime-types'
import { v4 as uuidv4 } from 'uuid'
import { dataUriToBuffer } from 'data-uri-to-buffer'
import { isString } from '@ditojs/utils'
import { keyExtensionPattern } from '../utils/asset.ts'
import type { Storage } from './Storage.ts'

export type AssetFileObject = {
  // The unique key within the storage (uuid/v4 + file extension)
  key: string
  // The original filename
  name: string
  // The file's mime-type
  type: string
  // The amount of bytes consumed by the file
  size: number
  // The public url of the file, if its storage is public
  url?: string
  // The width of the image, if its asset sets `readDimensions`
  width?: number
  // The height of the image, if its asset sets `readDimensions`
  height?: number
  // The color space of the image's embedded ICC profile, like `'gray'`,
  // `'rgb'` or `'cmyk'`, if its asset sets `readColorProfile`
  profile?: string
  // HMAC signature of the key, present in upload responses, stripped before
  // persistence.
  signature?: string
}

const SYMBOL_STORAGE = Symbol('storage')
const SYMBOL_DATA = Symbol('data')
const SYMBOL_UNVERIFIED_IMPORT = Symbol('unverifiedImport')

type AssetFileData = string | Buffer | ArrayBufferView | ArrayBuffer

export class AssetFile {
  declare key: string
  declare name: string
  declare type?: string
  declare width?: number
  declare height?: number
  declare profile?: string
  declare size: number
  declare url?: string
  declare signature?: string;
  declare [SYMBOL_STORAGE]?: Storage;
  declare [SYMBOL_DATA]?: Buffer;
  declare [SYMBOL_UNVERIFIED_IMPORT]?: boolean

  constructor({
    name,
    data,
    type,
    width,
    height,
    profile
  }: {
    name: string
    data: AssetFileData
    type?: string
    width?: number
    height?: number
    profile?: string
  }) {
    this.key = AssetFile.getUniqueKey(name)
    this.name = name
    // Set `type` before `data`, so it can be used as default in `set data`
    this.type = type
    this.width = width
    this.height = height
    this.profile = profile
    this.data = data
  }

  get storage() {
    return this[SYMBOL_STORAGE] || null
  }

  get isUnverifiedImport(): boolean {
    return !!this[SYMBOL_UNVERIFIED_IMPORT]
  }

  get data(): Buffer | null {
    return this[SYMBOL_DATA] || null
  }

  set data(data: AssetFileData) {
    if (isString(data)) {
      if (data.startsWith('data:')) {
        const { type, buffer } = dataUriToBuffer(data)
        data = Buffer.from(buffer)
        this.type ||= type || mime.lookup(this.name) || undefined
      } else {
        data = Buffer.from(data)
        this.type ||= mime.lookup(this.name) || 'text/plain'
      }
    } else {
      // Buffer & co. `Buffer.from()` takes all of them, in separate overloads:
      data = Buffer.isBuffer(data)
        ? data
        : ArrayBuffer.isView(data)
          ? Buffer.from(data.buffer, data.byteOffset, data.byteLength)
          : Buffer.from(data)
      this.type ||= (
        (data as Buffer & { type?: string }).type || // See Storage._readFile()
        mime.lookup(this.name) ||
        'application/octet-stream'
      )
    }
    // All branches above convert `data` to a buffer:
    this.size = Buffer.byteLength(data as Buffer)
    setHiddenProperty(this, SYMBOL_DATA, data)
  }

  get path() {
    return this.storage?.getFilePath(this)
  }

  async read() {
    return this.storage?.readFile(this) || null
  }

  static convert(
    object: object,
    storage: Storage,
    { unverifiedImport = false } = {}
  ): asserts object is AssetFile {
    Object.setPrototypeOf(object, AssetFile.prototype)
    setHiddenProperty(object, SYMBOL_STORAGE, storage)
    if (unverifiedImport) {
      setHiddenProperty(object, SYMBOL_UNVERIFIED_IMPORT, true)
    } else {
      Reflect.deleteProperty(object, SYMBOL_UNVERIFIED_IMPORT)
    }
  }

  static create(options: ConstructorParameters<typeof AssetFile>[0]) {
    return new AssetFile(options)
  }

  static getUniqueKey(name: string) {
    const extension = path.extname(name).toLowerCase()
    const safeExtension = safeExtensionRegExp.test(extension) ? extension : ''
    return `${uuidv4()}${safeExtension}`
  }
}

const safeExtensionRegExp = new RegExp(`^${keyExtensionPattern}$`, 'u')

function setHiddenProperty(object: object, key: symbol, value: unknown) {
  Object.defineProperty(object, key, {
    configurable: true,
    enumerable: false,
    writable: true,
    value
  })
}
