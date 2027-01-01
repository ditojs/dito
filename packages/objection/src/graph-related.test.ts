import { Model, type ModelProperties } from './index.ts'
import {
  createTestApp,
  createTestDatabase,
  destroyTestApp
} from './test/createTestApp.ts'
import {
  defineModelController,
  type ModelControllerDefinition
} from './index.ts'
import { createRequest } from './test/createRequest.ts'

const versionHeader = 'Dito-Record-Version'

class Album extends Model {
  declare id: number
  declare title: string
  declare labelId: number | null
  declare shelfRoom: string | null

  static override properties: ModelProperties = {
    title: { type: 'string', required: true },
    revision: { type: 'integer', default: 0, version: true },
    labelId: { type: 'integer', foreign: true, nullable: true },
    shelfRoom: { type: 'string', nullable: true },
    shelfNumber: { type: 'integer', nullable: true },
    studioCode: { type: 'string', nullable: true },
    sleeveId: { type: 'integer', foreign: true, nullable: true }
  }

  static override relations: any = {
    label: {
      relation: 'belongsTo',
      from: 'Album.labelId',
      to: 'Label.id'
    },

    // Its id has two properties:
    shelf: {
      relation: 'belongsTo',
      from: ['Album.shelfRoom', 'Album.shelfNumber'],
      to: ['Shelf.room', 'Shelf.number']
    },

    // Its key isn't its id:
    studio: {
      relation: 'belongsTo',
      from: 'Album.studioCode',
      to: 'Studio.code'
    },

    // Its id is hidden from clients:
    sleeve: {
      relation: 'belongsTo',
      from: 'Album.sleeveId',
      to: 'Sleeve.id'
    },

    genres: {
      relation: 'manyToMany',
      from: 'Album.id',
      to: 'Genre.id'
    },

    // The same relations, with settings that change the related records:
    insertedLabel: {
      relation: 'belongsTo',
      from: 'Album.labelId',
      to: 'Label.id',
      graphOptions: { added: 'insert' }
    },

    patchedLabel: {
      relation: 'belongsTo',
      from: 'Album.labelId',
      to: 'Label.id',
      graphOptions: { added: 'throw' }
    },

    deletedLabel: {
      relation: 'belongsTo',
      from: 'Album.labelId',
      to: 'Label.id',
      graphOptions: { removed: 'delete' }
    },

    deletedGenres: {
      relation: 'manyToMany',
      from: 'Album.id',
      to: 'Genre.id',
      graphOptions: { removed: 'delete' }
    },

    discs: {
      relation: 'hasMany',
      from: 'Album.id',
      to: 'Disc.albumId',
      owner: true
    },

    singles: {
      relation: 'hasMany',
      from: 'Album.id',
      to: 'Single.albumId'
    },

    award: {
      relation: 'hasOne',
      from: 'Album.id',
      to: 'Award.albumId'
    }
  }
}

class Label extends Model {
  declare id: number
  declare name: string

  static override properties: ModelProperties = {
    name: { type: 'string', required: true }
  }
}

class Shelf extends Model {
  static override properties: ModelProperties = {
    room: { type: 'string', primary: true },
    number: { type: 'integer', primary: true },
    color: { type: 'string', nullable: true }
  }
}

class Studio extends Model {
  static override properties: ModelProperties = {
    code: { type: 'string', required: true, unique: true },
    name: { type: 'string', nullable: true }
  }
}

class Sleeve extends Model {
  declare id: number

  static override properties: ModelProperties = {
    id: { type: 'integer', primary: true, hidden: true },
    color: { type: 'string', nullable: true }
  }
}

class Genre extends Model {
  declare id: number

  static override properties: ModelProperties = {
    name: { type: 'string', required: true }
  }
}

class Disc extends Model {
  declare id: number
  declare title: string
  declare nextDiscId: number | null

  static override properties: ModelProperties = {
    title: { type: 'string', required: true },
    albumId: { type: 'integer', foreign: true, nullable: true },
    nextDiscId: { type: 'integer', foreign: true, nullable: true }
  }

  static override relations: any = {
    nextDisc: {
      relation: 'belongsTo',
      from: 'Disc.nextDiscId',
      to: 'Disc.id'
    },

    tracks: {
      relation: 'hasMany',
      from: 'Disc.id',
      to: 'Track.discId'
    }
  }
}

class Track extends Model {
  declare id: number
  declare title: string
  declare discId: number | null

  static override properties: ModelProperties = {
    title: { type: 'string', required: true },
    discId: { type: 'integer', foreign: true, nullable: true }
  }
}

class Single extends Model {
  declare id: number
  declare title: string
  declare albumId: number | null

  static override properties: ModelProperties = {
    title: { type: 'string', required: true },
    albumId: { type: 'integer', foreign: true, nullable: true }
  }

  static override relations: any = {
    remixes: {
      relation: 'hasMany',
      from: 'Single.id',
      to: 'Remix.singleId'
    }
  }
}

class Remix extends Model {
  static override properties: ModelProperties = {
    title: { type: 'string', required: true },
    singleId: { type: 'integer', foreign: true, nullable: true }
  }
}

class Award extends Model {
  declare id: number
  declare title: string
  declare albumId: number | null

  static override properties: ModelProperties = {
    title: { type: 'string', required: true },
    albumId: { type: 'integer', foreign: true, nullable: true }
  }
}

const models = {
  Album,
  Label,
  Shelf,
  Studio,
  Sleeve,
  Genre,
  Disc,
  Track,
  Single,
  Remix,
  Award
}

const actions = {
  'post': true,
  'get :id': true,
  'patch :id': true
} as const

describe('related records in the graphs of controllers', () => {
  let app: ReturnType<typeof createTestApp>
  let request: ReturnType<typeof createRequest>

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
      actions,
      ...definition
    })

  beforeAll(async () => {
    app = createTestApp({ models })
    await app.setup()
    await createTestDatabase(app)
    await app.adapter.knex.schema.createTable('AlbumGenre', table => {
      table.integer('albumId')
      table.integer('genreId')
    })
    const relations = { singles: { actions } }
    request = createRequest([
      define('albums', { relations }),
      define('named-albums', {
        graph: {
          related: [
            'label',
            'shelf',
            'genres',
            'singles',
            'award',
            'discs.tracks'
          ]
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
          'patch :id': ({ database, id, data }) =>
            Album.query(database).patchGraphAndFetchById(id, data)
        }
      })
    ])
  })

  afterEach(async () => {
    for (const model of Object.values(models)) {
      await model.query().delete()
    }
    await app.adapter.knex('AlbumGenre').delete()
  })

  afterAll(() => destroyTestApp(app))

  // An album that holds one of two singles, and one of two tracks on its disc:
  const insertAlbum = async () => {
    const album = await Album.query().insertAndFetch({ title: 'Album' })
    const disc = await Disc.query().insertAndFetch({
      title: 'Disc',
      albumId: album.id
    })
    return {
      album,
      disc,
      single: await Single.query().insertAndFetch({
        title: 'Held',
        albumId: album.id
      }),
      otherSingle: await Single.query().insertAndFetch({ title: 'Other' }),
      track: await Track.query().insertAndFetch({
        title: 'Held',
        discId: disc.id
      }),
      otherTrack: await Track.query().insertAndFetch({ title: 'Other' })
    }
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

  const getRows = async () => ({
    albums: await Album.query().orderBy('id'),
    labels: await Label.query(),
    shelves: await Shelf.query(),
    studios: await Studio.query(),
    sleeves: await Sleeve.query(),
    genres: await Genre.query(),
    links: await app.adapter.knex('AlbumGenre'),
    discs: await Disc.query().orderBy('id'),
    tracks: await Track.query().orderBy('id'),
    singles: await Single.query().orderBy('id'),
    remixes: await Remix.query(),
    awards: await Award.query().orderBy('id')
  })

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

  const getSingles = async () =>
    (await Single.query().orderBy('title')).map(({ title, albumId }) => [
      title,
      albumId
    ])

  const getTracks = async () =>
    (await Track.query().orderBy('title')).map(({ title, discId }) => [
      title,
      discId
    ])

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

    // NOTE: Objection's `insertGraph()` can't relate existing records here.
    it('creates them in `post` with a name', async () => {
      const { status, data } = await request('POST', 'named-albums', {
        title: 'New',
        singles: [{ title: 'New' }],
        discs: [{ title: 'New', tracks: [{ title: 'New' }] }]
      })
      expect(status).toBe(201)
      expect(await getSingles()).toEqual([['New', data.id]])
      expect(await getTracks()).toEqual([['New', data.discs[0].id]])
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
      const label = await Label.query().insertAndFetch({ name: 'Label' })
      const genre = await Genre.query().insertAndFetch({ name: 'Genre' })
      await Shelf.query().insert({ room: 'A', number: 1 })
      const { status, data } = await request('POST', 'albums', {
        title: 'New',
        label: { id: label.id, name: 'Ignored' },
        shelf: { room: 'A', number: 1 },
        genres: [{ id: genre.id }]
      })
      expect(status).toBe(201)
      expect(await getRows()).toMatchObject({
        albums: [{ labelId: label.id, shelfRoom: 'A', shelfNumber: 1 }],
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

    it('refuses new records without a name', async () => {
      const { album } = await insertAlbum()
      const rows = await getRows()
      for (const [name, value] of [
        ['label', { name: 'New' }],
        ['label', { '#id': 'label', 'name': 'New' }],
        ['label', { id: null, name: 'New' }],
        ['label', [{ name: 'New' }]],
        ['shelf', { room: 'A', color: 'red' }],
        ['genres', [{ name: 'New' }]]
      ] as const) {
        const refusal = getRefusal(name, name)
        const data = { title: 'New', [name]: value }
        expect(await request('POST', 'albums', data)).toMatchObject(refusal)
        for (const delta of [{}, { '#delta': true }]) {
          expect(
            await patch('albums', album.id, { ...data, ...delta })
          ).toMatchObject(refusal)
        }
      }
      expect(await getRows()).toEqual(rows)
    })

    it('links records by the key of the relation', async () => {
      const studio = { code: 'north', name: 'North' }
      await Studio.query().insert(studio)
      for (const studio of [
        { code: 'north' },
        { code: 'south', name: 'New' }
      ]) {
        const { status } = await request('POST', 'albums', {
          title: 'New',
          studio
        })
        expect(status).toBe(201)
      }
      expect(await getRows()).toMatchObject({
        albums: [{ studioCode: 'north' }, { studioCode: 'south' }],
        studios: [studio]
      })
    })

    it('refuses records with a hidden id without a name', async () => {
      const { album } = await insertAlbum()
      await Sleeve.query().insert({ id: 1, color: 'red' })
      const rows = await getRows()
      const refusal = getRefusal('sleeve', 'sleeve')
      const sleeve = { id: 1, color: 'blue' }
      expect(
        await request('POST', 'albums', { title: 'New', sleeve })
      ).toMatchObject(refusal)
      expect(await patch('albums', album.id, { sleeve })).toMatchObject(refusal)
      expect(await getRows()).toEqual(rows)
    })

    it('refuses relations whose settings change the records', async () => {
      const label = await Label.query().insertAndFetch({ name: 'Label' })
      const genre = await Genre.query().insertAndFetch({ name: 'Genre' })
      const { data: album } = await request('POST', 'albums', {
        title: 'New',
        label: { id: label.id },
        genres: [{ id: genre.id }]
      })
      const rows = await getRows()
      for (const [name, value] of [
        ['insertedLabel', { id: 999, name: 'New' }],
        ['patchedLabel', { id: label.id, name: 'Changed' }],
        ['deletedLabel', null],
        ['deletedGenres', []],
        ['deletedGenres', [{ 'id': genre.id, '#removed': true }]]
      ] as const) {
        for (const delta of [{}, { '#delta': true }]) {
          expect(
            await patch('albums', album.id, { [name]: value, ...delta })
          ).toMatchObject(getRefusal(name, name))
        }
      }
      expect(await getRows()).toEqual(rows)
    })

    it('creates new records with a name', async () => {
      const { status } = await request('POST', 'named-albums', {
        title: 'New',
        label: { name: 'New' },
        genres: [{ name: 'New' }]
      })
      expect(status).toBe(201)
      expect(await getRows()).toMatchObject({
        labels: [{ name: 'New' }],
        genres: [{ name: 'New' }],
        links: [{}]
      })
    })

    it('links records of the same save by `#ref`', async () => {
      const { status } = await request('POST', 'albums', {
        title: 'New',
        discs: [
          { title: 'One', nextDisc: { '#ref': 'two' } },
          { '#id': 'two', 'title': 'Two' }
        ]
      })
      expect(status).toBe(201)
      const [one, two] = await Disc.query().orderBy('title')
      expect(one.nextDiscId).toBe(two.id)
    })
  })

  describe('in relations to one whose record holds the key', () => {
    it('refuses them without a name', async () => {
      const { album } = await insertAlbum()
      const { id } = await Award.query().insertAndFetch({ title: 'Award' })
      const rows = await getRows()
      for (const award of [{ title: 'New' }, { id }, null]) {
        const data = { title: 'New', award }
        const refusal = getRefusal('award', 'award')
        expect(await request('POST', 'albums', data)).toMatchObject(refusal)
        expect(await patch('albums', album.id, data)).toMatchObject(refusal)
      }
      expect(await getRows()).toEqual(rows)
    })

    it('saves them with a name', async () => {
      const { album } = await insertAlbum()
      const { id } = await Award.query().insertAndFetch({ title: 'Award' })
      for (const [award, expected] of [
        [{ id }, [['Award', album.id]]],
        [null, [['Award', null]]],
        [
          { title: 'New' },
          [
            ['Award', null],
            ['New', album.id]
          ]
        ]
      ] as const) {
        const { status } = await patch('named-albums', album.id, { award })
        expect(status).toBe(200)
        const awards = await Award.query().orderBy('id')
        expect(awards.map(({ title, albumId }) => [title, albumId])).toEqual(
          expected
        )
      }
    })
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
        expect(await Remix.query()).toEqual([])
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
      expect(await Remix.query()).toMatchObject([{ singleId: single.id }])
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

  it('throws for names of unknown and owned relations', () => {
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
    class Unregistered extends Model {}
    expect(() =>
      define('albums', { model: Unregistered, graph: { related: ['singles'] } })
    ).toThrow(
      `Unable to define \`graph.related\` of 'Unregistered' before it is ` +
      'registered with an adapter.'
    )
    expect(() =>
      define('albums', {
        relations: { singles: { actions, graph: { related: ['singles'] } } }
      })
    ).toThrow(`Unknown relation in \`graph.related\``)
  })
})
