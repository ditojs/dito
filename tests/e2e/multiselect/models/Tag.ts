import type { ModelProperties } from '@ditojs/app'
import { Model } from '@ditojs/app'

export interface Tag {
  id: number
  name: string
}

export class Tag extends Model {
  static override properties: ModelProperties = {
    name: { type: 'string', required: true }
  }
}
