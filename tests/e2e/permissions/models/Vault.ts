import type { ModelProperties } from '@ditojs/objection'
import { Model } from '@ditojs/objection'

export interface Vault {
  id: number
  name: string
  // Loaded through the list's own resource, not stored with the vault.
  secrets?: never
}

export class Vault extends Model {
  static override properties: ModelProperties = {
    name: { type: 'string', required: true }
  }
}
