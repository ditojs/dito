import multer, { MulterError } from 'multer'
import {
  mapKeys,
  mapValues,
  parseDataPath,
  parseFileSize
} from '@ditojs/utils'
import type { Adapter } from './adapters.ts'
import { checkFileExtension } from './assets.ts'
import { ResponseError } from './errors/ResponseError.ts'
import type { AssetFile } from './storage/AssetFile.ts'
import type { StorageFile } from './storage/Storage.ts'
import { getExtensionType } from './utils/asset.ts'

export interface UploadConfig {
  storage: string
  maxSize?: number | string
  extensions?: string | string[]
  readDimensions?: boolean
  readColorProfile?: boolean
  authorize?: unknown
  maxFiles?: number
}

export interface UploadContext {
  req: { header(name: string): string | undefined }
  env: { incoming: any; outgoing: any }
}

// The actions that store the files of upload components, for a controller's
// `mixins`. `uploads` are keyed by data path, as the `assets` of models, and
// support the wildcards `*` and `**`.
export function createUploadActions(
  adapter: Pick<Adapter, 'app' | 'createAssets'>,
  uploads: Record<string, UploadConfig>
) {
  return mapKeys(
    mapValues(uploads, (definition, dataPath) => ({
      authorize: definition.authorize,
      // Don't hold a connection of the database while files are uploading:
      transacted: false,
      handler: createUploadHandler(adapter, dataPath, definition)
    })),
    dataPath => `post upload/${getRoutePath(dataPath)}`
  )
}

function createUploadHandler(
  adapter: Pick<Adapter, 'app' | 'createAssets'>,
  dataPath: string,
  {
    authorize: _authorize,
    storage: name,
    maxFiles = 100,
    ...settings
  }: UploadConfig
) {
  const fieldName = getFieldNamePattern(dataPath)
  // The `maxSize` of the asset also limits its uploads. Other fields aren't
  // read, and multer would keep them in memory:
  const { maxSize, extensions } = settings
  const limits = {
    fileSize: maxSize == null ? undefined : parseFileSize(maxSize),
    files: maxFiles,
    fields: 0
  }

  return async (context: UploadContext) => {
    const storage = adapter.app.getStorage(name)
    if (!storage) throw new Error(`Unknown storage: '${name}'.`)
    const type = context.req.header('Content-Type') ?? ''
    if (!/^multipart\/form-data/i.test(type)) {
      // Empty message so the server falls back to the status title:
      throw new ResponseError({ status: 415, message: '' })
    }
    // Storages set up their engines along with the application:
    const receive = multer({
      limits,
      storage: storage.getUploadStorage(settings)!,
      fileFilter: (_request, file, callback) => {
        const isIncluded = fieldName.test(file.fieldname)
        if (isIncluded && extensions != null) {
          const name = file.originalname
          try {
            // The storage creates its keys in the same way:
            const key = storage.getUniqueKey(name)
            checkFileExtension({ key, name }, extensions, 415)
          } catch (error) {
            return callback(error as Error)
          }
          // Storages store this type, instead of the one that the client named:
          file.mimetype = getExtensionType(name)
        }
        callback(null, isIncluded)
      }
    }).any()
    // Node's request and response, from `@hono/node-server`:
    const { incoming, outgoing } = context.env
    await new Promise<void>((resolve, reject) =>
      receive(incoming, outgoing, error => (error ? reject(error) : resolve()))
    ).catch(error => {
      throw error instanceof MulterError
        ? new ResponseError({
            status: tooLargeCodes.includes(error.code) ? 413 : 400,
            message: error.message,
            cause: error
          })
        : error
    })
    // The signatures let the models accept the files in the data of forms:
    const files = storage.convertStorageFiles(incoming.files as StorageFile[])
    if (files.length > 0) {
      await adapter.createAssets(storage, files as AssetFile[])
    }
    return files
  }
}

// The errors of multer for files over `maxSize` and `maxFiles`:
const tooLargeCodes = ['LIMIT_FILE_SIZE', 'LIMIT_FILE_COUNT']

function getRoutePath(dataPath: string) {
  return parseDataPath(dataPath)
    .map((token, index) =>
      token === '*'
        ? `:token${index}`
        : token === '**'
          ? `:token${index}{.+}`
          : token
    )
    .join('/')
}

// Forms name the files by their data path, with indices or `create` in place of
// wildcards:
function getFieldNamePattern(dataPath: string) {
  const pattern = parseDataPath(dataPath)
    .map(token =>
      token === '*' ? '[^/]+' : token === '**' ? '.+?' : RegExp.escape(token)
    )
    .join('/')
  return new RegExp(`^${pattern}$`)
}
