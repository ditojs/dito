import path from 'path'
import mime from 'mime-types'
import { v4 as uuidv4 } from 'uuid'
import { dataUriToBuffer } from 'data-uri-to-buffer'
import { isString } from '@ditojs/utils'
import type { Storage } from './Storage.ts'

const SYMBOL_STORAGE = Symbol('storage')
const SYMBOL_DATA = Symbol('data')

type AssetFileData = string | Buffer | ArrayBufferView | ArrayBuffer

export class AssetFile {
  declare key: string
  declare name: string
  // `false` when the type can't be looked up, see `set data`:
  declare type?: string | false
  declare width?: number
  declare height?: number
  declare profile?: string
  declare size: number
  declare url?: string
  declare signature?: string;
  declare [SYMBOL_STORAGE]?: Storage;
  declare [SYMBOL_DATA]?: Buffer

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

  get data(): Buffer | null {
    return this[SYMBOL_DATA] || null
  }

  set data(data: AssetFileData) {
    if (isString(data)) {
      if (data.startsWith('data:')) {
        const { type, buffer } = dataUriToBuffer(data)
        data = Buffer.from(buffer)
        this.type ||= type || mime.lookup(this.name)
      } else {
        data = Buffer.from(data)
        this.type ||= mime.lookup(this.name) || 'text/plain'
      }
    } else {
      // Buffer & co. `Buffer.from()` takes all of them, in separate overloads:
      data = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer)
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
    storage: Storage
  ): asserts object is AssetFile {
    Object.setPrototypeOf(object, AssetFile.prototype)
    setHiddenProperty(object, SYMBOL_STORAGE, storage)
  }

  static create(options: ConstructorParameters<typeof AssetFile>[0]) {
    return new AssetFile(options)
  }

  static getUniqueKey(name: string) {
    return `${uuidv4()}${path.extname(name).toLowerCase()}`
  }
}

function setHiddenProperty(object: object, key: symbol, value: unknown) {
  Object.defineProperty(object, key, {
    configurable: true,
    enumerable: false,
    writable: true,
    value
  })
}
