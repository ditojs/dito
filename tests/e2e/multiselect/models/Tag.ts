import type { ModelProperties } from '@ditojs/objection'
import { Model } from '@ditojs/objection'

export interface Tag {
  id: number
  name: string
}

export class Tag extends Model {
  static override properties: ModelProperties = {
    name: { type: 'string', required: true }
  }
}
