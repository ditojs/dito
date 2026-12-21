import {
  HttpError,
  defineMixin,
  type Actions,
  type Authorize,
  type Handler
} from '@ditojs/server'
import type { AssetFile, StorageFile } from '@ditojs/app'
import {
  mapKeys,
  mapValues,
  parseDataPath,
  parseFileSize
} from '@ditojs/utils'
import type { Context } from 'hono'
import multer, { MulterError } from 'multer'
import type { DrizzleAdapter } from './adapter.ts'
import type { AssetFieldConfig } from './types.ts'

export interface UploadDefinition extends AssetFieldConfig {
  // By default, the setting of the controller.
  authorize?: Authorize
  // The most files of one request, by default 100.
  maxFiles?: number
}

// The actions that store the files of upload components, for a controller's
// `mixins`. `uploads` are keyed by data path, as the `assets` of models, and
// support the wildcards `*` and `**`.
export function defineUploads(
  adapter: DrizzleAdapter,
  uploads: Record<string, UploadDefinition>
) {
  return defineMixin({
    actions: mapKeys(
      mapValues(uploads, (definition, dataPath) => ({
        authorize: definition.authorize,
        // Don't hold a connection of the database while files are uploading:
        transacted: false,
        handler: createUploadHandler(adapter, dataPath, definition)
      })),
      dataPath => `post upload/${getRoutePath(dataPath)}`
    ) as Actions
  })
}

function createUploadHandler(
  adapter: DrizzleAdapter,
  dataPath: string,
  {
    authorize: _authorize,
    storage: name,
    maxFiles = 100,
    ...settings
  }: UploadDefinition
): Handler {
  const fieldName = getFieldNamePattern(dataPath)
  // The `maxSize` of the asset also limits its uploads. Other fields aren't
  // read, and multer would keep them in memory:
  const { maxSize } = settings
  const limits = {
    fileSize: maxSize == null ? undefined : parseFileSize(maxSize),
    files: maxFiles,
    fields: 0
  }

  return async context => {
    const storage = adapter.app.getStorage(name)
    if (!storage) throw new Error(`Unknown storage: '${name}'.`)
    const type = context.req.header('Content-Type') ?? ''
    if (!/^multipart\/form-data/i.test(type)) {
      throw new HttpError(415)
    }
    // Storages set up their engines along with the application:
    const receive = multer({
      limits,
      storage: storage.getUploadStorage(settings)!,
      fileFilter: (_request, file, callback) =>
        callback(null, fieldName.test(file.fieldname))
    }).any()
    // Node's request and response, from `@hono/node-server`:
    const { incoming, outgoing } = (context as Context).env
    await new Promise<void>((resolve, reject) =>
      receive(incoming, outgoing, error => (error ? reject(error) : resolve()))
    ).catch(error => {
      throw error instanceof MulterError
        ? new HttpError(tooLargeCodes.includes(error.code) ? 413 : 400, {
            message: error.message,
            cause: error
          })
        : error
    })
    // The signatures let the models accept the files in the data of forms:
    const files = storage.convertStorageFiles(incoming.files as StorageFile[])
    if (files.length > 0 && adapter.assets) {
      await adapter.assets.createAssets(
        adapter.db,
        storage.name,
        files as AssetFile[]
      )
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
