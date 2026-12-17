import type { ModelProperties } from '@ditojs/app'
import { Model } from '@ditojs/app'

export interface Widget {
  id: number
  name: string
}

export class Widget extends Model {
  static override properties: ModelProperties = {
    name: {
      type: 'string',
      required: true
    }
  }
}
