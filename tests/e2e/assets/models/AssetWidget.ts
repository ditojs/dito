import type { AssetFileObject, ModelProperties } from '@ditojs/app'
import { Model } from '@ditojs/app'

export interface AssetWidget {
  id: number
  files: AssetFileObject[]
  file: AssetFileObject | null
  filesSmall: AssetFileObject[]
}

export class AssetWidget extends Model {
  static override properties: ModelProperties = {
    files: {
      type: 'array',
      items: { type: 'object' },
      default: []
    },
    file: {
      type: 'object',
      nullable: true
    },
    filesSmall: {
      type: 'array',
      items: { type: 'object' },
      default: []
    }
  }

  static assets = {
    files: { storage: 'test' },
    file: { storage: 'test' },
    filesSmall: { storage: 'test' }
  }
}
