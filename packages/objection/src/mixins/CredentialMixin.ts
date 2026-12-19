import type { Constructor } from 'type-fest'
import { mixin } from '@ditojs/utils'
import type { ModelClass } from '../models/Model.ts'
import type { PlainObject, SchemaObject } from '../types.ts'

// The classes that the mixin creates, to find the models that use it:
const credentialClasses = new WeakSet<object>()

export const CredentialMixin = mixin<ModelClass>(
  Model =>
    class extends Model {
      static {
        credentialClasses.add(this)
      }

      static properties: SchemaObject = {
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

      static hooks: PlainObject = {
        'before:insert'({ inputItems }: { inputItems: PlainObject[] }) {
          const now = new Date()
          for (const item of inputItems) {
            item.createdAt = now
          }
        }
      }
    }
) as <T extends Constructor<{}>>(
  target: T
) => T &
  Constructor<{
    /** `'passkey'` or `'totp'` */
    type: string
    /** The name of the user's model class. */
    userModel: string
    userId: string
    /** The credential id of passkeys. */
    key: string | null
    /** The label that the user gave the credential. */
    name: string | null
    data: Record<string, unknown>
    createdAt: Date
    lastUsedAt: Date | null
  }>

export function isCredentialModel(modelClass: ModelClass) {
  for (
    let current: object | null = modelClass;
    current;
    current = Object.getPrototypeOf(current)
  ) {
    if (credentialClasses.has(current)) return true
  }
  return false
}
