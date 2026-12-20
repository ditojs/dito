import {
  defineDrizzleScenario,
  defineDrizzleScenarioController
} from '../../utils/fixture-app.js'
import { ddl, Playlist, Track } from './models/schema.js'

export { expect } from '@playwright/test'

export const test = defineDrizzleScenario({
  dirname: import.meta.dirname,
  models: { Playlist, Track },
  ddl,
  controllers: ({ app }) => [
    defineDrizzleScenarioController({
      model: Playlist,
      path: 'playlists',
      // `graph: true` saves the tracks and the relations between them,
      // including relations to new tracks through `#id` / `#ref` references.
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
