import type { ModelProperties } from '@ditojs/app'
import { Model } from '@ditojs/app'

export interface Secret {
  id: number
  name: string
}

export class Secret extends Model {
  static override properties: ModelProperties = {
    name: { type: 'string', required: true }
  }
}
