import type { ModelProperties } from '@ditojs/app'
import { Model } from '@ditojs/app'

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
