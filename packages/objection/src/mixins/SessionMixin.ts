import type { Constructor } from 'type-fest'
import { mixin } from '@ditojs/utils'
import type { ModelClass } from '../models/Model.ts'
import type { SchemaObject } from '../types.ts'

export const SessionMixin = mixin<ModelClass>(
  Model =>
    class extends Model {
      static properties: SchemaObject = {
        id: {
          type: 'string',
          primary: true
        },

        value: {
          type: 'object'
        },

        expiresAt: {
          type: 'timestamp',
          nullable: true,
          index: true
        }
      }

      // @override
      static async deleteExpiredRecords() {
        await super.deleteExpiredRecords()
        await this.query().where('expiresAt', '<', new Date()).delete()
      }
    }
) as <T extends Constructor<{}>>(
  target: T
) => T &
  Constructor<{
    id: string
    value: Record<string, unknown>
    expiresAt: Date | null
  }>
