import type { ModelProperties, ModelRelations } from '@ditojs/objection'
import { Model } from '@ditojs/objection'
import { Track } from './Track.js'

export interface Playlist {
  id: number
  name: string
  tracks?: Track[]
}

export class Playlist extends Model {
  static override properties: ModelProperties = {
    name: { type: 'string', required: true }
  }

  static override relations: ModelRelations = {
    tracks: {
      relation: 'hasMany',
      from: 'Playlist.id',
      to: 'Track.playlistId',
      owner: true,
      scope: 'ordered'
    }
  }
}
