import type { ModelProperties } from '@ditojs/objection'
import { Model } from '@ditojs/objection'

export interface Secret {
  id: number
  name: string
}

export class Secret extends Model {
  static override properties: ModelProperties = {
    name: { type: 'string', required: true }
  }
}
