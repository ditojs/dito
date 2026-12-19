import {
  defineScenario,
  defineScenarioController
} from '../../utils/fixture-app.js'
import { Playlist } from './models/Playlist.js'
import { Track } from './models/Track.js'

export { expect } from '@playwright/test'

export const test = defineScenario({
  dirname: import.meta.dirname,
  models: { Playlist, Track },
  controllers: () => [
    defineScenarioController({
      model: Playlist,
      path: 'playlists',
      // `graph: true` saves the tracks and the relations between them,
      // including relations to new tracks through Objection's `#id` / `#ref`
      // references.
      // Load the next tracks as references, `{ id }`, which the admin
      // replaces with their options:
      find: {
        with: {
          tracks: {
            orderBy: { order: 'asc', id: 'asc' },
            with: { nextTrack: { properties: { id: true } } }
          }
        }
      },
      graph: true
    })
  ]
})
