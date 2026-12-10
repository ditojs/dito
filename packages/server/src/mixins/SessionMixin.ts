import { mixin } from '@ditojs/utils'
import type { ModelClass } from '../models/Model.ts'
import type { Schema } from '../types.ts'

export const SessionMixin = mixin<ModelClass>(
  Model =>
    class extends Model {
      static properties: Schema = {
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
)
