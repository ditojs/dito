import { Application } from '@ditojs/app'
import { createApi, createHono } from '@ditojs/server'
import { createDrizzleAdapter, type DrizzleAdapter } from './adapter.ts'
import {
  defineModelController,
  type ModelControllerDefinition
} from './controller.ts'
import { defineModel } from './model.ts'
import { patchRecord } from './save.ts'
import {
  createTestClient,
  drizzle,
  insertRows,
  type TestClient
} from './test/database.ts'
import { integer, pgTable, serial, text } from './test/tables.ts'

const versionHeader = 'Dito-Record-Version'

const labels = pgTable('labels', {
  id: serial('id').primaryKey(),
  name: text('name').notNull()
})

const genres = pgTable('genres', {
  id: serial('id').primaryKey(),
  name: text('name').notNull()
})

const albums = pgTable('albums', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  revision: integer('revision').notNull().default(0),
  labelId: integer('label_id').references(() => labels.id)
})

const albumGenres = pgTable('album_genres', {
  albumId: integer('album_id')
    .notNull()
    .references(() => albums.id),
  genreId: integer('genre_id')
    .notNull()
    .references(() => genres.id)
})

const discs = pgTable('discs', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  albumId: integer('album_id').references(() => albums.id),
  nextDiscId: integer('next_disc_id')
})

const tracks = pgTable('tracks', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  discId: integer('disc_id').references(() => discs.id)
})

const singles = pgTable('singles', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  albumId: integer('album_id').references(() => albums.id)
})

const remixes = pgTable('remixes', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  singleId: integer('single_id').references(() => singles.id)
})

const awards = pgTable('awards', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  albumId: integer('album_id')
    .unique()
    .references(() => albums.id)
})

const ddl = `
CREATE TABLE labels (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL
);
CREATE TABLE genres (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL
);
CREATE TABLE albums (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  label_id INTEGER REFERENCES labels(id)
);
CREATE TABLE album_genres (
  album_id INTEGER NOT NULL REFERENCES albums(id),
  genre_id INTEGER NOT NULL REFERENCES genres(id)
);
CREATE TABLE discs (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  album_id INTEGER REFERENCES albums(id),
  next_disc_id INTEGER
);
CREATE TABLE tracks (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  disc_id INTEGER REFERENCES discs(id)
);
CREATE TABLE singles (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  album_id INTEGER REFERENCES albums(id)
);
CREATE TABLE remixes (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  single_id INTEGER REFERENCES singles(id)
);
CREATE TABLE awards (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  album_id INTEGER UNIQUE REFERENCES albums(id)
);
`

const schema = {
  labels,
  genres,
  albums,
  albumGenres,
  discs,
  tracks,
  singles,
  remixes,
  awards
}

const Label = defineModel({ schema, table: 'labels' })
const Genre = defineModel({ schema, table: 'genres' })
const Track = defineModel({ schema, table: 'tracks' })
const Remix = defineModel({ schema, table: 'remixes' })
const Award = defineModel({ schema, table: 'awards' })

const Album = defineModel({
  schema,
  table: 'albums',
  properties: {
    revision: { version: true }
  },
  relations: r => ({
    label: r.one.labels({
      from: r.albums.labelId,
      to: r.labels.id
    }),
    genres: r.many.genres({
      from: r.albums.id.through(r.albumGenres.albumId),
      to: r.genres.id.through(r.albumGenres.genreId)
    }),
    discs: r.many.discs({
      from: r.albums.id,
      to: r.discs.albumId
    }),
    singles: r.many.singles({
      from: r.albums.id,
      to: r.singles.albumId
    }),
    award: r.one.awards({
      from: r.albums.id,
      to: r.awards.albumId
    })
  }),
  ownedRelations: ['discs']
})

const Disc = defineModel({
  schema,
  table: 'discs',
  relations: r => ({
    nextDisc: r.one.discs({
      from: r.discs.nextDiscId,
      to: r.discs.id
    }),
    tracks: r.many.tracks({
      from: r.discs.id,
      to: r.tracks.discId
    })
  })
})

const Single = defineModel({
  schema,
  table: 'singles',
  relations: r => ({
    remixes: r.many.remixes({
      from: r.singles.id,
      to: r.remixes.singleId
    })
  })
})

const actions = {
  'post': true,
  'get :id': true,
  'patch :id': true
} as const

describe('related records in the graphs of controllers', () => {
  let client: TestClient
  let adapter: DrizzleAdapter
  let hono: ReturnType<typeof createHono>

  const define = (
    path: string,
    definition: Partial<ModelControllerDefinition> = {}
  ) =>
    defineModelController({
      model: Album,
      path,
      authorize: true,
      graph: true,
      delta: true,
      find: { with: { discs: true } },
      actions,
      ...definition
    })

  const request = async (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {}
  ) => {
    const response = await hono.request(`/api/${path}`, {
      method,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...headers
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    return {
      status: response.status,
      headers: response.headers,
      data: await response.json()
    }
  }

  beforeAll(async () => {
    client = await createTestClient()
    await client.exec(ddl)
    adapter = createDrizzleAdapter({
      models: {
        Label,
        Genre,
        Album,
        Disc,
        Track,
        Single,
        Remix,
        Award
      },
      database: relations => drizzle({ client, relations })
    })
    const app = new Application({
      config: { log: false },
      adapters: { main: adapter }
    })
    await app.setup()
    const relations = { singles: { actions } }
    hono = createHono({ csrf: false })
    hono.route(
      '/api',
      createApi({
        controllers: [
          define('albums', { relations }),
          define('named-albums', {
            graph: {
              related: ['label', 'genres', 'singles', 'discs.tracks']
            },
            relations
          }),
          define('own-albums', {
            relations: {
              singles: { actions, graph: { related: ['remixes'] } }
            }
          }),
          define('listed-albums', {
            actions: {
              'patch :id': async ({ database, id, data, fetchRecord }) => {
                await patchRecord(adapter, database, Album, id, data, {
                  graph: true
                })
                return fetchRecord()
              }
            }
          })
        ]
      })
    )
  })

  afterEach(async () => {
    for (const table of [
      albumGenres,
      awards,
      remixes,
      singles,
      tracks,
      discs,
      albums,
      genres,
      labels
    ]) {
      await adapter.db.delete(table)
    }
  })

  afterAll(async () => {
    await client.close()
  })

  // An album that holds one of two singles, and one of two tracks on its disc:
  const insertAlbum = async () => {
    const { db } = adapter
    const [album] = await insertRows(db, albums, { title: 'Album' })
    const [disc] = await insertRows(db, discs, {
      title: 'Disc',
      albumId: album.id
    })
    const [single, otherSingle] = await insertRows(db, singles, [
      { title: 'Held', albumId: album.id },
      { title: 'Other' }
    ])
    const [track, otherTrack] = await insertRows(db, tracks, [
      { title: 'Held', discId: disc.id },
      { title: 'Other' }
    ])
    return { album, disc, single, otherSingle, track, otherTrack }
  }

  const patch = async (
    path: string,
    id: number,
    data: Record<string, unknown>
  ) => {
    const url = `${path}/${id}`
    const { headers } = await request('GET', url)
    return request(
      'PATCH',
      url,
      data,
      data['#delta'] ? { [versionHeader]: headers.get(versionHeader)! } : {}
    )
  }

  const getRows = async () => {
    const { db } = adapter
    return {
      albums: await db.select().from(albums).orderBy(albums.id),
      labels: await db.select().from(labels),
      genres: await db.select().from(genres),
      links: await db.select().from(albumGenres),
      discs: await db.select().from(discs).orderBy(discs.id),
      tracks: await db.select().from(tracks).orderBy(tracks.id),
      singles: await db.select().from(singles).orderBy(singles.id),
      remixes: await db.select().from(remixes),
      awards: await db.select().from(awards)
    }
  }

  const getRefusal = (path: string, name: string) => ({
    status: 400,
    data: {
      type: 'BodyValidation',
      errors: {
        [path]: [
          {
            message: (
              `can't be saved unless \`graph.related\` of the controller ` +
              `names '${name}'`
            )
          }
        ]
      }
    }
  })

  const getSingles = async () => {
    const rows: { title: string; albumId: number | null }[] = await adapter.db
      .select()
      .from(singles)
      .orderBy(singles.title)
    return rows.map(({ title, albumId }) => [title, albumId])
  }

  const getTracks = async () => {
    const rows: { title: string; discId: number | null }[] = await adapter.db
      .select()
      .from(tracks)
      .orderBy(tracks.title)
    return rows.map(({ title, discId }) => [title, discId])
  }

  describe('in lists whose records hold the key', () => {
    it('refuses them in `post` without a name', async () => {
      const { otherSingle, otherTrack } = await insertAlbum()
      const rows = await getRows()
      for (const singles of [
        [{ title: 'New' }],
        [{ id: otherSingle.id }],
        [{ '#ref': 'single' }],
        [],
        null
      ]) {
        expect(
          await request('POST', 'albums', { title: 'New', singles })
        ).toMatchObject(getRefusal('singles', 'singles'))
      }
      for (const tracks of [[{ title: 'New' }], [{ id: otherTrack.id }], []]) {
        expect(
          await request('POST', 'albums', {
            title: 'New',
            discs: [{ title: 'One' }, { title: 'Two', tracks }]
          })
        ).toMatchObject(getRefusal('discs/1/tracks', 'discs.tracks'))
      }
      expect(await getRows()).toEqual(rows)
    })

    it('saves them in `post` with a name', async () => {
      const { album, disc, otherSingle, otherTrack } = await insertAlbum()
      const { status, data } = await request('POST', 'named-albums', {
        title: 'New',
        singles: [{ title: 'New' }, { id: otherSingle.id }],
        discs: [
          { title: 'New', tracks: [{ title: 'New' }, { id: otherTrack.id }] }
        ]
      })
      expect(status).toBe(201)
      expect(await getSingles()).toEqual([
        ['Held', album.id],
        ['New', data.id],
        ['Other', data.id]
      ])
      expect(await getTracks()).toEqual([
        ['Held', disc.id],
        ['New', data.discs[0].id],
        ['Other', data.discs[0].id]
      ])
    })

    it.each([false, true])(
      'refuses them in `patch :id` without a name, with delta: %s',
      async delta => {
        const { album, disc, single, otherSingle, track, otherTrack } =
          await insertAlbum()
        const rows = await getRows()
        const base = { title: 'Changed', ...(delta && { '#delta': true }) }
        for (const singles of [
          [{ id: single.id }, { title: 'New' }],
          [{ id: single.id }, { id: otherSingle.id }],
          [{ 'id': single.id, '#removed': true }],
          [{ id: single.id }],
          [],
          null
        ]) {
          expect(
            await patch('albums', album.id, { ...base, singles })
          ).toMatchObject(getRefusal('singles', 'singles'))
        }
        for (const tracks of [
          [{ id: track.id }, { title: 'New' }],
          [{ id: track.id }, { id: otherTrack.id }],
          [{ 'id': track.id, '#removed': true }],
          []
        ]) {
          expect(
            await patch('albums', album.id, {
              ...base,
              discs: [{ id: disc.id, tracks }]
            })
          ).toMatchObject(getRefusal('discs/0/tracks', 'discs.tracks'))
        }
        expect(await getRows()).toEqual(rows)
      }
    )

    it('saves them in `patch :id` with a name', async () => {
      const { album, disc, otherSingle, otherTrack } = await insertAlbum()
      const { status } = await patch('named-albums', album.id, {
        singles: [{ title: 'New' }, { id: otherSingle.id }],
        discs: [
          { id: disc.id, tracks: [{ title: 'New' }, { id: otherTrack.id }] }
        ]
      })
      expect(status).toBe(200)
      expect(await getSingles()).toEqual([
        ['Held', null],
        ['New', album.id],
        ['Other', album.id]
      ])
      expect(await getTracks()).toEqual([
        ['Held', null],
        ['New', disc.id],
        ['Other', disc.id]
      ])
    })

    it('saves them in deltas with a name', async () => {
      const { album, disc, single, otherSingle, track, otherTrack } =
        await insertAlbum()
      const added = await patch('named-albums', album.id, {
        '#delta': true,
        'singles': [{ title: 'New' }, { id: otherSingle.id }],
        'discs': [
          { id: disc.id, tracks: [{ title: 'New' }, { id: otherTrack.id }] }
        ]
      })
      expect(added.status).toBe(200)
      const removed = await patch('named-albums', album.id, {
        '#delta': true,
        'singles': [{ 'id': single.id, '#removed': true }],
        'discs': [
          { id: disc.id, tracks: [{ 'id': track.id, '#removed': true }] }
        ]
      })
      expect(removed.status).toBe(200)
      expect(await getSingles()).toEqual([
        ['Held', null],
        ['New', album.id],
        ['Other', album.id]
      ])
      expect(await getTracks()).toEqual([
        ['Held', null],
        ['New', disc.id],
        ['Other', disc.id]
      ])
    })

    it('checks inside the records of named relations', async () => {
      const { album, single } = await insertAlbum()
      const rows = await getRows()
      for (const reference of [{ title: 'New' }, { id: single.id }]) {
        expect(
          await patch('named-albums', album.id, {
            singles: [{ ...reference, remixes: [{ title: 'New' }] }]
          })
        ).toMatchObject(getRefusal('singles/0/remixes', 'singles.remixes'))
      }
      expect(await getRows()).toEqual(rows)
    })
  })

  describe('in relations that link', () => {
    it('links existing records without a name', async () => {
      const { db } = adapter
      const [label] = await insertRows(db, labels, { name: 'Label' })
      const [genre] = await insertRows(db, genres, { name: 'Genre' })
      const { status, data } = await request('POST', 'albums', {
        title: 'New',
        label: { id: label.id, name: 'Ignored' },
        genres: [{ id: genre.id }]
      })
      expect(status).toBe(201)
      expect(await getRows()).toMatchObject({
        albums: [{ labelId: label.id }],
        labels: [{ name: 'Label' }],
        links: [{ albumId: data.id, genreId: genre.id }]
      })
      const removed = await patch('albums', data.id, {
        '#delta': true,
        'label': null,
        'genres': [{ 'id': genre.id, '#removed': true }]
      })
      expect(removed.status).toBe(200)
      expect(await getRows()).toMatchObject({
        albums: [{ labelId: null }],
        labels: [{ name: 'Label' }],
        genres: [{ name: 'Genre' }],
        links: []
      })
    })

    it('refuses new records, also with a name', async () => {
      const { album } = await insertAlbum()
      const rows = await getRows()
      for (const path of ['albums', 'named-albums']) {
        for (const [name, value, key] of [
          ['label', { name: 'New' }, 'label'],
          ['label', { '#id': 'label', 'name': 'New' }, 'label'],
          ['genres', [{ name: 'New' }], 'genres/0']
        ] as const) {
          const refusal = {
            status: 400,
            data: {
              errors: { [key]: [{ message: 'must be a reference object' }] }
            }
          }
          const data = { title: 'New', [name]: value }
          expect(await request('POST', path, data)).toMatchObject(refusal)
          for (const delta of [{}, { '#delta': true }]) {
            expect(
              await patch(path, album.id, { ...data, ...delta })
            ).toMatchObject(refusal)
          }
        }
      }
      expect(await getRows()).toEqual(rows)
    })

    it('links records of the same save by `#ref`', async () => {
      const { status, data } = await request('POST', 'albums', {
        title: 'New',
        discs: [
          { title: 'One', nextDisc: { '#ref': 'two' } },
          { '#id': 'two', 'title': 'Two' }
        ]
      })
      expect(status).toBe(201)
      const getDisc = (title: string) =>
        data.discs.find((disc: { title: string }) => disc.title === title)
      expect(getDisc('One').nextDiscId).toBe(getDisc('Two').id)
    })
  })

  it('refuses single records that hold the key', async () => {
    const { album } = await insertAlbum()
    const [{ id }] = await insertRows(adapter.db, awards, { title: 'Award' })
    const rows = await getRows()
    for (const award of [{ title: 'New' }, { id }, null]) {
      const data = { title: 'New', award }
      const refusal = {
        status: 400,
        data: {
          errors: { award: [{ message: `can't be saved with its parent` }] }
        }
      }
      expect(await request('POST', 'albums', data)).toMatchObject(refusal)
      expect(await patch('albums', album.id, data)).toMatchObject(refusal)
    }
    expect(await getRows()).toEqual(rows)
  })

  describe('of relation controllers', () => {
    it.each(['albums', 'named-albums'])(
      'saves graphs without the names of `%s`',
      async path => {
        const { album, single, otherSingle } = await insertAlbum()
        const url = `${path}/${album.id}/singles`
        expect(
          await request('PATCH', `${url}/${single.id}`, {
            remixes: [{ title: 'New' }]
          })
        ).toMatchObject(getRefusal('remixes', 'remixes'))
        // Linking a record ignores its other data:
        const linked = await request('POST', url, {
          id: otherSingle.id,
          remixes: []
        })
        expect(linked.status).toBe(201)
        expect((await getRows()).remixes).toEqual([])
      }
    )

    it('saves the relations that they name themselves', async () => {
      const { album, single } = await insertAlbum()
      const { status } = await request(
        'PATCH',
        `own-albums/${album.id}/singles/${single.id}`,
        { remixes: [{ title: 'New' }] }
      )
      expect(status).toBe(200)
      expect((await getRows()).remixes).toMatchObject([
        { singleId: single.id }
      ])
    })
  })

  it('leaves the graphs that handlers save themselves as they are', async () => {
    const { album } = await insertAlbum()
    const { status } = await request('PATCH', `listed-albums/${album.id}`, {
      singles: [{ title: 'New' }]
    })
    expect(status).toBe(200)
    expect(await getSingles()).toContainEqual(['New', album.id])
  })

  it('throws for names of unknown, owned and unsupported relations', () => {
    const defineRelated =
      (...related: string[]) =>
      () =>
        define('albums', { graph: { related } })
    for (const path of ['', 'title', 'tracks', 'singles.tracks']) {
      expect(defineRelated('singles', path)).toThrow(
        `Unknown relation in \`graph.related\` of 'albums': '${path}'.`
      )
    }
    expect(defineRelated('discs')).toThrow(
      `Invalid relation in \`graph.related\` of 'albums': 'discs' is owned ` +
      'and needs no name.'
    )
    expect(defineRelated('award')).toThrow(
      `Unsupported relation in \`graph.related\` of 'albums': 'award' holds ` +
      'a single record that refers to its parent.'
    )
    const unregistered = defineModel({ schema, table: 'albums' })
    expect(() =>
      define('albums', { model: unregistered, graph: { related: ['singles'] } })
    ).toThrow(
      `Unable to define \`graph.related\` of 'albums' before it is ` +
      'registered with an adapter.'
    )
  })
})
