import type { Constructor } from 'type-fest'
import { mixin } from '@ditojs/utils'
import type { ModelClass } from '../models/Model.ts'
import type { QueryBuilder } from '../query/QueryBuilder.ts'
import type { PlainObject, SchemaObject } from '../types.ts'

export const TimestampedMixin = mixin<ModelClass>(
  Model =>
    class extends Model {
      static properties: SchemaObject = {
        createdAt: {
          type: 'timestamp',
          default: 'now()'
        },

        updatedAt: {
          type: 'timestamp',
          default: 'now()'
        }
      }

      static scopes: PlainObject = {
        timestamped: (query: QueryBuilder) =>
          query
            .select('createdAt', 'updatedAt')
      }

      static hooks: PlainObject = {
        'before:insert'({ inputItems }: { inputItems: PlainObject[] }) {
          const now = new Date()
          for (const item of inputItems) {
            item.createdAt = now
            item.updatedAt = now
          }
        },

        'before:update'({ inputItems }: { inputItems: PlainObject[] }) {
          const now = new Date()
          for (const item of inputItems) {
            // The time of creation stays, as on insert whatever is passed:
            delete item.createdAt
            item.updatedAt = now
          }
        }
      }
    }
) as <T extends Constructor<{}>>(
  target: T
) => T &
  Constructor<{
    createdAt: Date
    updatedAt: Date
  }>
