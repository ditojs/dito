import { mixin } from '@ditojs/utils'
import type { ModelClass } from '../models/Model.ts'
import type { Schema } from '../types.ts'

export const CredentialMixin = mixin<ModelClass>(
  Model =>
    class extends Model {
      static properties: Schema = {
        type: {
          type: 'string',
          required: true
        },

        // The credentials of all user models share one table, so they refer to
        // their users by model name and id, without foreign keys:
        userModel: {
          type: 'string',
          required: true,
          unique: 'userModel_key'
        },

        userId: {
          type: 'string',
          required: true
        },

        // The credential id of passkeys, registered only once:
        key: {
          type: 'string',
          nullable: true,
          unique: 'userModel_key'
        },

        name: {
          type: 'string',
          nullable: true
        },

        data: {
          type: 'object',
          hidden: true
        },

        createdAt: {
          type: 'timestamp'
        },

        lastUsedAt: {
          type: 'timestamp',
          nullable: true
        }
      }

      static hooks: Schema = {
        'before:insert'({ inputItems }: { inputItems: Schema[] }) {
          const now = new Date()
          for (const item of inputItems) {
            item.createdAt = now
          }
        }
      }
    }
)
