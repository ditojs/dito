import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp
} from 'drizzle-orm/pg-core'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { Application, type AssetFile } from '@ditojs/app'
import { createApi, createHono, defineController } from '@ditojs/server'
import { serve } from '@ditojs/server/node'
import {
  createDrizzleAdapter,
  defineModel,
  defineModelController,
  defineUploads,
  type DrizzleAdapter
} from './index.ts'

const assetsTable = pgTable('assets', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  storage: text('storage').notNull(),
  file: jsonb('file').$type<AssetFile>().notNull(),
  count: integer('count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
})

const storiesTable = pgTable('stories', {
  id: serial('id').primaryKey(),
  coverImage: jsonb('cover_image').$type<AssetFile | null>(),
  chapters: jsonb('chapters').$type<Record<string, unknown>[] | null>()
})

const plainTable = pgTable('plain', {
  id: serial('id').primaryKey(),
  title: text('title').notNull()
})

const articlesTable = pgTable('articles', {
  id: serial('id').primaryKey(),
  coverImage: jsonb('cover_image').$type<AssetFile | null>(),
  gallery: jsonb('gallery').$type<AssetFile[] | null>()
})

const ddl = `
CREATE TABLE assets (
  id SERIAL PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  storage TEXT NOT NULL,
  file JSONB NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE stories (
  id SERIAL PRIMARY KEY,
  cover_image JSONB,
  chapters JSONB
);
CREATE TABLE plain (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL
);
CREATE TABLE articles (
  id SERIAL PRIMARY KEY,
  cover_image JSONB,
  gallery JSONB
);
`

const schema = { assetsTable, storiesTable, plainTable, articlesTable }

const Asset = defineModel({ schema, table: 'assetsTable' })

const Story = defineModel({
  schema,
  table: 'storiesTable',
  properties: {
    coverImage: { type: 'object', nullable: true },
    chapters: { type: 'array', nullable: true }
  },
  assets: {
    'coverImage': { storage: 'files' },
    'chapters/*/image': { storage: 'files' }
  }
})

const Plain = defineModel({
  schema,
  table: 'plainTable'
})

const Article = defineModel({
  schema,
  table: 'articlesTable',
  properties: {
    coverImage: { type: 'object', nullable: true },
    gallery: { type: 'array', nullable: true }
  },
  assets: {
    'coverImage': { storage: 'files', maxSize: 10 },
    'gallery/*': { storage: 'files' }
  }
})

describe('defineUploads()', () => {
  let directory: string
  let client: PGlite
  let app: Application
  let adapter: DrizzleAdapter
  let server: Awaited<ReturnType<typeof serve>>
  let url: string
  let uploadInTransaction: boolean | undefined

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-uploads-'))
    client = await PGlite.create()
    await client.exec(ddl)
    adapter = createDrizzleAdapter({
      models: { Story, Asset },
      database: relations => drizzle({ client, relations }),
      assets: { model: Asset }
    })
    app = new Application({
      config: {
        log: { errors: false },
        app: { keys: ['test-uploads-key'] },
        storages: {
          files: { type: 'disk', path: directory, nestedFolders: false }
        }
      },
      adapters: { main: adapter }
    })
    const hono = createHono()
    hono.route(
      '/',
      createApi({
        onError: () => {},
        controllers: [
          defineModelController({
            path: 'stories',
            model: Story,
            authorize: true,
            mixins: [defineUploads(adapter, Story.assets)],
            actions: { 'post': true, 'patch :id': true }
          }),
          defineController({
            path: 'imports',
            authorize: () => false,
            mixins: [
              defineUploads(adapter, {
                '**': {
                  storage: 'files',
                  authorize: true,
                  maxSize: 10
                },
                'private': { storage: 'files' },
                'sized': { storage: 'files', authorize: true, maxSize: 10 },
                'many/*': { storage: 'files', authorize: true },
                'pages/*': {
                  storage: 'files',
                  authorize: true,
                  maxFiles: 1
                }
              })
            ]
          }),
          defineController({
            path: 'transacted-imports',
            authorize: true,
            transacted: true,
            middleware: (context, next) => {
              uploadInTransaction = context.var.database !== adapter.db
              return next()
            },
            mixins: [
              defineUploads(adapter, {
                file: { storage: 'files' }
              })
            ]
          })
        ]
      })
    )
    hono.route(
      '/raw',
      createApi({
        normalizePaths: false,
        onError: () => {},
        controllers: [
          defineModelController({
            path: 'stories',
            model: Story,
            authorize: true,
            mixins: [defineUploads(adapter, Story.assets)]
          })
        ]
      })
    )
    await app.setup()
    server = await serve(hono, { host: '127.0.0.1' })
    const { port } = server.server.address() as { port: number }
    url = `http://127.0.0.1:${port}`
  })

  afterEach(async () => {
    await adapter.db.delete(assetsTable)
    for (const file of await fs.readdir(directory)) {
      await fs.unlink(path.join(directory, file))
    }
  })

  afterAll(async () => {
    await server?.close()
    await client.close()
    await fs.rm(directory, { recursive: true })
  })

  const upload = async (route: string, files: Record<string, string>) => {
    const body = new FormData()
    for (const [name, content] of Object.entries(files)) {
      body.append(name, new Blob([content], { type: 'text/plain' }), 'file.txt')
    }
    const response = await fetch(`${url}/${route}`, { method: 'POST', body })
    return { status: response.status, data: await response.json() }
  }

  const send = async (method: string, route: string, body: object) => {
    const response = await fetch(`${url}/${route}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    return { status: response.status, data: await response.json() }
  }

  it('stores files that records then use', async () => {
    const { status, data } = await upload('stories/upload/cover-image', {
      coverImage: 'a cover'
    })
    expect(status).toBe(200)
    const [file] = data
    expect(file).toMatchObject({
      name: 'file.txt',
      type: 'text/plain',
      size: 7,
      signature: expect.any(String)
    })
    expect(await fs.readFile(path.join(directory, file.key), 'utf8')).toBe(
      'a cover'
    )
    const uploadedAssets = await adapter.db.select().from(assetsTable)
    expect(uploadedAssets).toMatchObject([{ key: file.key, count: 0 }])
    expect(uploadedAssets[0].file.signature).toBeUndefined()

    const story = await send('POST', 'stories', { coverImage: file })
    expect(story.status).toBe(201)
    expect(story.data.coverImage.key).toBe(file.key)
    expect(await adapter.db.select().from(assetsTable)).toMatchObject([
      { key: file.key, count: 1 }
    ])

    const patch = { coverImage: { ...file, key: 'other.txt' } }
    const { id } = story.data
    const forged = await send('PATCH', `stories/${id}`, patch)
    expect(forged.status).toBe(400)
  })

  it('takes the files of nested data', async () => {
    const { data } = await upload('stories/upload/chapters/0/image', {
      'chapters/0/image': 'first',
      'chapters/create/image': 'second'
    })
    expect(data).toHaveLength(2)
  })

  it('leaves out the files of other fields', async () => {
    const { data } = await upload('stories/upload/cover-image', {
      'title': 'a title',
      'chapters/0/image': 'an image'
    })
    expect(data).toEqual([])
    expect(await fs.readdir(directory)).toEqual([])
  })

  it('removes the files of uploads over the limit', async () => {
    const { status } = await upload('imports/upload/any/path', {
      first: 'small',
      second: 'larger than the limit'
    })
    expect(status).toBe(413)
    expect(await fs.readdir(directory)).toEqual([])
    expect(await adapter.db.select().from(assetsTable)).toEqual([])
  })

  it('limits the size of files to `maxSize`', async () => {
    const route = 'imports/upload/sized'
    expect((await upload(route, { sized: 'small' })).status).toBe(200)
    const { status } = await upload(route, { sized: 'larger than the limit' })
    expect(status).toBe(413)
  })

  it('limits the number of files to `maxFiles`', async () => {
    const { status, data } = await upload('imports/upload/pages/0', {
      'pages/0': 'first',
      'pages/1': 'second'
    })
    expect(status).toBe(413)
    expect(data.message).toBe('Too many files')
    expect(await fs.readdir(directory)).toEqual([])
  })

  it('takes 100 files by default', async () => {
    const getFiles = (count: number) =>
      Object.fromEntries(
        Array.from({ length: count }, (_, index) => [`many/${index}`, 'file'])
      )
    const route = 'imports/upload/many/0'
    expect((await upload(route, getFiles(100))).data).toHaveLength(100)
    expect((await upload(route, getFiles(101))).status).toBe(413)
  })

  it('takes files only, no other fields', async () => {
    const body = new FormData()
    body.append('any', new Blob(['content']), 'file.txt')
    body.append('note', 'x'.repeat(1000))
    const response = await fetch(`${url}/imports/upload/any`, {
      method: 'POST',
      body
    })
    expect(response.status).toBe(400)
    expect((await response.json()).message).toBe('Too many fields')
  })

  it('authorizes as the controller, unless the upload does', async () => {
    const files = { private: 'content' }
    expect((await upload('imports/upload/any', files)).status).toBe(200)
    expect((await upload('imports/upload/private', files)).status).toBe(401)
  })

  it('only takes form data', async () => {
    const { status } = await send('POST', 'stories/upload/cover-image', {})
    expect(status).toBe(415)
    // Also without a type:
    const response = await fetch(`${url}/stories/upload/cover-image`, {
      method: 'POST'
    })
    expect(response.status).toBe(415)
  })

  it('matches the type of form data case-insensitively', async () => {
    const body = new FormData()
    body.append('coverImage', new Blob(['a cover']), 'file.txt')
    // Serialize the form data with its boundary, to send it with another case:
    const request = new Request(url, { method: 'POST', body })
    const response = await fetch(`${url}/stories/upload/cover-image`, {
      method: 'POST',
      headers: {
        'Content-Type': request.headers
          .get('Content-Type')!
          .replace('multipart/form-data', 'Multipart/Form-Data')
      },
      body: await request.arrayBuffer()
    })
    expect(response.status).toBe(200)
  })

  it('runs uploads outside transactions even when the controller is transacted', async () => {
    uploadInTransaction = undefined
    const { status } = await upload('transacted-imports/upload/file', {
      file: 'content'
    })
    expect(status).toBe(200)
    expect(uploadInTransaction).toBe(false)
  })

  it('keeps upload paths unnormalized with `normalizePaths: false`', async () => {
    expect(
      (await upload('raw/stories/upload/coverImage', { coverImage: 'a cover' }))
        .status
    ).toBe(200)
    expect(
      (
        await upload('raw/stories/upload/cover-image', {
          coverImage: 'a cover'
        })
      ).status
    ).toBe(404)
  })

  it('resolves storages lazily so defineUploads() works before Application and fails on unknown storage', async () => {
    const errors: Error[] = []
    const badHono = createHono()
    badHono.route(
      '/api',
      createApi({
        adapter,
        controllers: [
          defineController({
            path: 'missing',
            authorize: true,
            mixins: [defineUploads(adapter, { file: { storage: 'none' } })]
          })
        ],
        onError: ({ error }) => {
          errors.push(error)
        }
      })
    )
    const res = await badHono.request('/api/missing/upload/file', {
      method: 'POST'
    })
    expect(res.status).toBe(500)
    expect(errors[0]?.message).toBe(`Unknown storage: 'none'.`)

    // Defining uploads on an unattached adapter works before `new Application`:
    const unattached = createDrizzleAdapter({
      models: { Story, Asset },
      database: relations => drizzle({ client, relations }),
      deleteExpiredRecordsEvery: false
    })
    const mixin = defineUploads(unattached, {
      coverImage: { storage: 'files' }
    })
    expect(mixin.actions).toHaveProperty('post upload/coverImage')
  })
})

describe('defineModelController() uploads', () => {
  let directory: string
  let client: PGlite
  let app: Application
  let adapter: DrizzleAdapter
  let server: Awaited<ReturnType<typeof serve>>
  let url: string
  let uploadInTransaction: boolean | undefined
  let authorizeModelName: string | undefined

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-model-uploads-'))
    client = await PGlite.create()
    await client.exec(ddl)
    adapter = createDrizzleAdapter({
      models: { Plain, Article, Asset },
      database: relations => drizzle({ client, relations }),
      assets: { model: Asset }
    })
    app = new Application({
      config: {
        log: { errors: false },
        app: { keys: ['test-model-uploads-key'] },
        storages: {
          files: { type: 'disk', path: directory, nestedFolders: false }
        }
      },
      adapters: { main: adapter }
    })
    const hono = createHono()
    hono.route(
      '/',
      createApi({
        onError: () => {},
        users: {
          getUser: c =>
            c.req.header('X-Role')
              ? { id: 1, roles: [c.req.header('X-Role')!] }
              : null
        },
        controllers: [
          defineModelController({
            path: 'no-uploads',
            model: Article,
            authorize: true
          }),
          defineModelController({
            path: 'plain',
            model: Plain,
            authorize: true,
            uploads: true
          }),
          defineModelController({
            path: 'all-uploads',
            model: Article,
            authorize: true,
            transacted: true,
            middleware: (context, next) => {
              uploadInTransaction = context.var.database !== adapter.db
              return next()
            },
            uploads: true,
            actions: { post: true }
          }),
          defineModelController({
            path: 'selected-uploads',
            model: Article,
            authorize: true,
            uploads: {
              'coverImage': { maxSize: 4, maxFiles: 1, authorize: 'editor' },
              'gallery/*': false
            }
          }),
          defineModelController({
            path: 'picked-uploads',
            model: Article,
            authorize: true,
            uploads: { coverImage: true }
          }),
          defineModelController({
            path: 'fn-authorize-uploads',
            model: Article,
            authorize: true,
            uploads: {
              coverImage: {
                authorize: (context: any) => {
                  authorizeModelName = context.model?.name
                  return context.req.header('X-Allow') === 'yes'
                }
              }
            }
          })
        ]
      })
    )
    await app.setup()
    server = await serve(hono, { host: '127.0.0.1' })
    const address = server.server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Expected TCP address')
    }
    url = `http://127.0.0.1:${address.port}`
  })

  afterEach(async () => {
    await adapter.db.delete(assetsTable)
    for (const file of await fs.readdir(directory)) {
      await fs.unlink(path.join(directory, file))
    }
  })

  afterAll(async () => {
    await server?.close()
    await client.close()
    await fs.rm(directory, { recursive: true })
  })

  const upload = async (
    route: string,
    files: [string, string][],
    headers?: Record<string, string>
  ) => {
    const body = new FormData()
    for (const [name, content] of files) {
      body.append(name, new Blob([content], { type: 'text/plain' }), 'file.txt')
    }
    const response = await fetch(`${url}/${route}`, {
      method: 'POST',
      headers,
      body
    })
    return { status: response.status, data: await response.json() }
  }

  it('routes no uploads by default', async () => {
    const { status } = await upload('no-uploads/upload/cover-image', [
      ['coverImage', 'hi']
    ])
    expect(status).toBe(404)
  })

  it('routes all model assets with uploads: true outside transactions', async () => {
    uploadInTransaction = undefined
    const cover = await upload('all-uploads/upload/cover-image', [
      ['coverImage', 'a cover']
    ])
    expect(cover.status).toBe(200)
    expect(uploadInTransaction).toBe(false)
    expect(cover.data).toHaveLength(1)

    const gallery = await upload('all-uploads/upload/gallery/0', [
      ['gallery/0', 'photo']
    ])
    expect(gallery.status).toBe(200)
    expect(gallery.data).toHaveLength(1)
  })

  it('merges per-asset upload overrides over the model assets', async () => {
    // Disabled asset is not routed:
    expect(
      (await upload('selected-uploads/upload/gallery/0', [['gallery/0', 'x']]))
        .status
    ).toBe(404)

    // `authorize` override applies:
    expect(
      (
        await upload('selected-uploads/upload/cover-image', [
          ['coverImage', 'ok']
        ])
      ).status
    ).toBe(401)
    expect(
      (
        await upload(
          'selected-uploads/upload/cover-image',
          [['coverImage', 'ok']],
          { 'X-Role': 'viewer' }
        )
      ).status
    ).toBe(403)
    expect(
      (
        await upload(
          'selected-uploads/upload/cover-image',
          [['coverImage', 'ok']],
          { 'X-Role': 'editor' }
        )
      ).status
    ).toBe(200)

    // `maxSize` and `maxFiles` overrides apply:
    expect(
      (
        await upload(
          'selected-uploads/upload/cover-image',
          [['coverImage', '12345']],
          { 'X-Role': 'editor' }
        )
      ).status
    ).toBe(413)
    expect(
      (
        await upload(
          'selected-uploads/upload/cover-image',
          [
            ['coverImage', 'a'],
            ['coverImage', 'b']
          ],
          { 'X-Role': 'editor' }
        )
      ).status
    ).toBe(413)
    // `true` entry inherits the model asset's settings (`maxSize: 10`) and
    // leaves unlisted assets unrouted:
    expect(
      (
        await upload('picked-uploads/upload/cover-image', [
          ['coverImage', '1234567890']
        ])
      ).status
    ).toBe(200)
    expect(
      (
        await upload('picked-uploads/upload/cover-image', [
          ['coverImage', '12345678901']
        ])
      ).status
    ).toBe(413)
    expect(
      (await upload('picked-uploads/upload/gallery/0', [['gallery/0', 'x']]))
        .status
    ).toBe(404)
  })

  it('passes `model` to function `authorize` overrides on uploads', async () => {
    authorizeModelName = undefined
    expect(
      (
        await upload('fn-authorize-uploads/upload/cover-image', [
          ['coverImage', 'ok']
        ])
      ).status
    ).toBe(401)
    expect(authorizeModelName).toBe('Article')

    expect(
      (
        await upload(
          'fn-authorize-uploads/upload/cover-image',
          [['coverImage', 'ok']],
          { 'X-Allow': 'yes' }
        )
      ).status
    ).toBe(200)
  })

  it('throws for unknown model assets', () => {
    expect(() =>
      defineModelController({
        path: 'bad',
        model: Article,
        uploads: { missing: true }
      })
    ).toThrow(`Unknown asset: 'missing' on 'Article'.`)
  })
})
