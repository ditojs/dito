import type { ModelProperties, ModelRelations } from '@ditojs/objection'
import { Model } from '@ditojs/objection'
import { Tag } from './Tag.js'

export interface Widget {
  id: number
  name: string
  size?: string | null
  shape?: string | null
  color?: string | null
  paint?: string | null
  codes?: string[] | null
  serial?: string | null
  tags?: Tag[]
}

export class Widget extends Model {
  static override properties: ModelProperties = {
    name: { type: 'string', required: true },
    size: { type: 'string', nullable: true },
    shape: { type: 'string', nullable: true },
    color: { type: 'string', nullable: true },
    paint: { type: 'string', nullable: true },
    codes: { type: 'array', nullable: true, items: { type: 'string' } },
    serial: { type: 'string', nullable: true }
  }

  static override relations: ModelRelations = {
    tags: {
      relation: 'manyToMany',
      from: 'Widget.id',
      to: 'Tag.id'
    }
  }
}
