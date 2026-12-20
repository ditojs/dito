import { integer, pgTable, serial, text } from 'drizzle-orm/pg-core'
import { defineModel } from '@ditojs/drizzle'

export const playlists = pgTable('playlists', {
  id: serial('id').primaryKey(),
  name: text('name').notNull()
})

export const tracks = pgTable('tracks', {
  id: serial('id').primaryKey(),
  // Set by the graph save from the parent relation.
  playlistId: integer('playlist_id').references(() => playlists.id),
  title: text('title').notNull(),
  order: integer('order'),
  nextTrackId: integer('next_track_id')
})

export const ddl = `
CREATE TABLE playlists (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL
);
CREATE TABLE tracks (
  id SERIAL PRIMARY KEY,
  playlist_id INTEGER REFERENCES playlists(id),
  title TEXT NOT NULL,
  "order" INTEGER,
  next_track_id INTEGER
);
`

const schema = { playlists, tracks }

export const Playlist = defineModel({
  schema,
  table: 'playlists',
  relations: r => ({
    tracks: r.many.tracks({
      from: r.playlists.id,
      to: r.tracks.playlistId
    })
  }),
  ownedRelations: ['tracks']
})

export const Track = defineModel({
  schema,
  table: 'tracks',
  relations: r => ({
    // Relates to another track of the same playlist.
    nextTrack: r.one.tracks({
      from: r.tracks.nextTrackId,
      to: r.tracks.id
    })
  })
})
