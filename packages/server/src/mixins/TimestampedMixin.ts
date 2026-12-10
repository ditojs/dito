import { mixin } from '@ditojs/utils'
import type { ModelClass } from '../models/Model.ts'
import type { QueryBuilder } from '../query/QueryBuilder.ts'
import type { Schema } from '../types.ts'

export const TimestampedMixin = mixin<ModelClass>(
  Model =>
    class extends Model {
      static properties: Schema = {
        createdAt: {
          type: 'timestamp',
          default: 'now()'
        },

        updatedAt: {
          type: 'timestamp',
          default: 'now()'
        }
      }

      static scopes: Schema = {
        timestamped: (query: QueryBuilder) =>
          query
            .select('createdAt', 'updatedAt')
      }

      static hooks: Schema = {
        'before:insert'({ inputItems }: { inputItems: Schema[] }) {
          const now = new Date()
          for (const item of inputItems) {
            item.createdAt = now
            item.updatedAt = now
          }
        },

        'before:update'({ inputItems }: { inputItems: Schema[] }) {
          const now = new Date()
          for (const item of inputItems) {
            item.updatedAt = now
          }
        }
      }
    }
)
