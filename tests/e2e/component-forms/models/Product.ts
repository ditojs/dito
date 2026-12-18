import type { ModelProperties } from '@ditojs/objection'
import { Model } from '@ditojs/objection'

export interface Product {
  id: number
  name: string
  price?: number | null
}

export class Product extends Model {
  static override properties: ModelProperties = {
    name: { type: 'string', required: true },
    price: { type: 'integer', nullable: true }
  }
}
