import type { Constructor } from 'type-fest'
import { mixin } from '@ditojs/utils'
import { TimestampedMixin } from './TimestampedMixin.ts'
import { formatDatabaseFile } from '../utils/asset.ts'
import type { ModelClass, ModelOptions } from '../models/Model.ts'
import type { AssetFileObject } from '../storage/AssetFile.ts'
import type { PlainObject, SchemaObject } from '../types.ts'

// Asset models are always to be time-stamped:
export const AssetMixin = mixin<ModelClass>(
  Model =>
    class extends TimestampedMixin(Model) {
      static properties: SchemaObject = {
        key: {
          type: 'string',
          required: true,
          unique: true,
          index: true
        },

        file: {
          type: 'object',
          // TODO: Support this on 'object':
          // required: true
          properties: {
            // The unique key within the storage (uuid/v4 + file extension)
            key: {
              type: 'string',
              required: true
            },
            // The original filename, and display name when file is shown
            name: {
              type: 'string',
              required: true
            },
            // The file's mime-type
            type: {
              type: 'string',
              required: true
            },
            // The amount of bytes consumed by the file
            size: {
              type: 'integer',
              required: true
            },
            // Use for storages configured for files to be publicly accessible:
            url: {
              type: 'string'
            },
            // These are only used when the storage defines
            // `config.readDimensions`:
            width: {
              type: 'integer'
            },
            height: {
              type: 'integer'
            },
            // The color space of the image's embedded ICC profile, only used
            // when the storage defines `config.readColorProfile`:
            profile: {
              type: 'string'
            }
          }
        },

        storage: {
          type: 'string',
          required: true
        },

        count: {
          type: 'integer',
          unsigned: true,
          default: 0
        }
      }

      // @override
      static async deleteExpiredRecords() {
        await super.deleteExpiredRecords()
        await this.app.releaseUnusedAssets()
      }

      // @override
      $formatDatabaseJson(json: PlainObject) {
        if (json.file) {
          json.file = formatDatabaseFile(json.file)
        }
        return super.$formatDatabaseJson(json)
      }

      // @override
      $parseJson(json: PlainObject, options: ModelOptions = {}) {
        const { trusted = false } = options
        const { file, storage } = json
        // Convert `AssetMixin#file` to an `AssetFile` instance:
        if (file && storage) {
          this.constructor.app
            .getStorage(storage)
            ?.convertAssetFile(file, { trusted })
        }
        return super.$parseJson(json, options)
      }
    }
) as <T extends Constructor<{}>>(
  target: T
) => T &
  Constructor<{
    key: string
    file: AssetFileObject
    storage: string
    count: number
    createdAt: Date
    updatedAt: Date
    $parseJson(
      json: object,
      options?: ModelOptions & { trusted?: boolean }
    ): object
  }>
