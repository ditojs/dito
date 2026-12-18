import type { ModelProperties } from '@ditojs/objection'
import { Model } from '@ditojs/objection'

export interface Widget {
  id: number
  name: string
  published: boolean
}

export class Widget extends Model {
  static override properties: ModelProperties = {
    name: { type: 'string', required: true },
    published: { type: 'boolean', default: false }
  }
}
