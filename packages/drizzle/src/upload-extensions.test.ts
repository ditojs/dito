import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Application, AssetFile } from '@ditojs/app'
import { createApi, createHono } from '@ditojs/server'
import { serve } from '@ditojs/server/node'
import {
  createDrizzleAdapter,
  defineModel,
  defineModelController,
  type DrizzleAdapter
} from './index.ts'
import { insertRecord } from './save.ts'
import { type TestClient, createTestClient, drizzle } from './test/database.ts'
import {
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp
} from './test/tables.ts'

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

const articlesTable = pgTable('articles', {
  id: serial('id').primaryKey(),
  cover: jsonb('cover'),
  gallery: jsonb('gallery'),
  photo: jsonb('photo'),
  scan: jsonb('scan')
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
CREATE TABLE articles (
  id SERIAL PRIMARY KEY,
  cover JSONB,
  gallery JSONB,
  photo JSONB,
  scan JSONB
);
`

const schema = { assetsTable, articlesTable }

const Asset = defineModel({ schema, table: 'assetsTable' })

const Article = defineModel({
  schema,
  table: 'articlesTable',
  assets: {
    'cover': { storage: 'files', extensions: ['.JPG', 'png'] },
    'gallery/*': { storage: 'files', extensions: 'jpg, png' },
    'photo': { storage: 'photos', extensions: ['jpg'] },
    'scan': { storage: 'files' }
  }
})

const LegacyArticle = defineModel({
  schema,
  table: 'articlesTable',
  assets: {
    'cover': { storage: 'files' },
    'gallery/*': { storage: 'files' }
  }
})

describe('extensions of assets', () => {
  let directory: string
  let client: TestClient
  let adapter: DrizzleAdapter
  let server: Awaited<ReturnType<typeof serve>>
  let url: string

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-extensions-'))
    for (const name of ['files', 'photos', 'imports']) {
      await fs.mkdir(path.join(directory, name))
    }
    client = await createTestClient()
    await client.exec(ddl)
    adapter = createDrizzleAdapter({
      models: { Article, LegacyArticle, Asset },
      database: relations => drizzle({ client, relations })
    })
    const app = new Application({
      config: {
        log: { errors: false, silent: true },
        app: { keys: ['test-extensions-key'] },
        storages: {
          files: {
            type: 'disk',
            url: 'https://example.com/files/',
            path: path.join(directory, 'files'),
            nestedFolders: false,
            allowedImports: [
              `${pathToFileURL(path.join(directory, 'imports')).href}/**`
            ]
          },
          photos: {
            type: 'disk',
            path: path.join(directory, 'photos'),
            nestedFolders: false
          }
        }
      },
      adapters: { main: adapter }
    })
    const actions = {
      'get :id': true,
      'post': true,
      'patch :id': true
    } as const
    const hono = createHono()
    hono.route(
      '/',
      createApi({
        onError: () => {},
        controllers: [
          defineModelController({
            path: 'articles',
            model: Article,
            authorize: true,
            uploads: true,
            actions
          }),
          defineModelController({
            path: 'drafts',
            model: Article,
            authorize: true,
            uploads: { cover: { extensions: 'txt' } },
            actions
          }),
          defineModelController({
            path: 'legacy-articles',
            model: LegacyArticle,
            authorize: true,
            actions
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
    await adapter.db.delete(articlesTable)
    await adapter.db.delete(assetsTable)
    for (const name of ['files', 'photos', 'imports']) {
      for (const file of await fs.readdir(path.join(directory, name))) {
        await fs.unlink(path.join(directory, name, file))
      }
    }
  })

  afterAll(async () => {
    await server?.close()
    await client.close()
    await fs.rm(directory, { recursive: true })
  })

  const getAssets = () => adapter.db.select().from(assetsTable)

  const insertArticle = (data: object) =>
    insertRecord(
      adapter,
      adapter.db,
      Article,
      { ...data },
      { fromClient: false }
    )

  const upload = async (
    route: string,
    field: string,
    files: [name: string, type: string][]
  ) => {
    const body = new FormData()
    for (const [name, type] of files) {
      body.append(field, new Blob(['content'], { type }), name)
    }
    const response = await fetch(`${url}/${route}`, { method: 'POST', body })
    return { status: response.status, data: await response.json() }
  }

  const uploadFile = async (field: string, name: string) => {
    const { data } = await upload(`articles/upload/${field}`, field, [
      [name, 'text/plain']
    ])
    return data[0] as AssetFile
  }

  const send = async (method: string, route: string, body: object) => {
    const response = await fetch(`${url}/${route}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    return { status: response.status, data: await response.json() }
  }

  const createImport = async (name: string, content = 'content') => {
    const file = path.join(directory, 'imports', `${content}-${name}`)
    await fs.writeFile(file, content)
    return {
      key: AssetFile.getUniqueKey(name),
      name,
      type: 'text/html',
      size: content.length,
      url: pathToFileURL(file).href
    }
  }

  const listFiles = () => fs.readdir(path.join(directory, 'files'))

  it.each(['page.html', 'jpg', '.jpg', 'page.jpg.html', 'pagejpg'])(
    'answers uploads of %s with 415 and stores nothing',
    async name => {
      const { status, data } = await upload('articles/upload/cover', 'cover', [
        ['one.jpg', 'image/jpeg'],
        [name, 'image/jpeg']
      ])
      expect(status).toBe(415)
      expect(data.message).toBe(
        `Unsupported extension of file '${name}': Allowed are 'jpg', 'png'.`
      )
      expect(await listFiles()).toEqual([])
      expect(await getAssets()).toEqual([])
    }
  )

  it('stores the type of the extension, not the one of the client', async () => {
    const { data } = await upload('articles/upload/cover', 'cover', [
      ['one.jpg', 'text/html']
    ])
    expect(data[0].type).toBe('image/jpeg')
    const article = await send('POST', 'articles', { cover: data[0] })
    expect(article.data.cover.type).toBe('image/jpeg')

    // Without `extensions`, the type stays the one of the client:
    const { type } = await uploadFile('scan', 'one.jpg')
    expect(type).toBe('text/plain')
  })

  it('overrides the extensions of the model for uploads only', async () => {
    const { status, data } = await upload('drafts/upload/cover', 'cover', [
      ['notes.txt', 'text/plain']
    ])
    expect(status).toBe(200)
    expect(
      (await upload('drafts/upload/cover', 'cover', [['a.jpg', 'image/jpeg']]))
        .status
    ).toBe(415)
    expect((await send('POST', 'drafts', { cover: data[0] })).status).toBe(400)
  })

  it('checks files that are reused from other fields', async () => {
    const notes = await uploadFile('scan', 'notes.txt')
    const refused = await send('POST', 'articles', { cover: notes })
    expect(refused.status).toBe(400)
    expect(refused.data.message).toBe(
      `Unsupported extension of file 'notes.txt': Allowed are 'jpg', 'png'.`
    )
    const image = await uploadFile('scan', 'image.JPG')
    const created = await send('POST', 'articles', { cover: image })
    expect(created.status).toBe(201)

    // Also when the record has the file in another field:
    const { data } = await send('POST', 'articles', { scan: notes })
    const moved = await send('PATCH', `articles/${data.id}`, {
      cover: data.scan
    })
    expect(moved.status).toBe(400)
  })

  it('checks files that are copied from other storages', async () => {
    const notes = await uploadFile('scan', 'notes.txt')
    expect((await send('POST', 'articles', { photo: notes })).status).toBe(400)
    expect(await fs.readdir(path.join(directory, 'photos'))).toEqual([])

    const image = await uploadFile('scan', 'image.jpg')
    expect(image.type).toBe('text/plain')
    const { status, data } = await send('POST', 'articles', { photo: image })
    expect(status).toBe(201)
    expect(data.photo.key).not.toBe(image.key)
    expect(data.photo.type).toBe('image/jpeg')
  })

  it('checks imported files', async () => {
    const page = await createImport('page.html')
    expect((await send('POST', 'articles', { cover: page })).status).toBe(400)
    // The extension of the key counts too:
    const image = await createImport('image.jpg')
    for (const key of [page.key, 'without-extension']) {
      const { status } = await send('POST', 'articles', {
        cover: { ...image, key }
      })
      expect(status).toBe(400)
    }
    expect(await listFiles()).toEqual([])

    const { status, data } = await send('POST', 'articles', { cover: image })
    expect(status).toBe(201)
    expect(data.cover.type).toBe('image/jpeg')
  })

  it('checks imports under the key of a stored file', async () => {
    const image = await createImport('image.jpg')
    const { data } = await send('POST', 'articles', { cover: image })
    const page = await createImport('page.html', 'other')
    const { status } = await send('PATCH', `articles/${data.id}`, {
      cover: { ...page, key: image.key }
    })
    expect(status).toBe(400)
    expect(await listFiles()).toEqual([image.key])
  })

  it('checks files that code creates', async () => {
    const create = (name: string) =>
      AssetFile.create({ name, data: 'content', type: 'text/html' })
    await expect(insertArticle({ cover: create('page.html') })).rejects.toThrow(
      `Unsupported extension of file 'page.html'`
    )
    await insertArticle({ cover: create('image.png') })
    expect(await getAssets()).toMatchObject([{ file: { type: 'image/png' } }])
  })

  it('keeps stored files with other extensions', async () => {
    // Store the files through the model without `extensions` of the same table:
    const notes = await uploadFile('scan', 'notes.txt')
    const other = await uploadFile('scan', 'other.txt')
    const { data } = await send('POST', 'legacy-articles', {
      cover: notes,
      gallery: [notes, other]
    })
    const route = `articles/${data.id}`
    const article = await (await fetch(`${url}/${route}`)).json()
    const image = await uploadFile('cover', 'image.jpg')
    const saved = await send('PATCH', route, {
      cover: article.cover,
      gallery: [image, article.gallery[1], article.gallery[0]]
    })
    expect(saved.status).toBe(200)
    expect(saved.data).toMatchObject({
      cover: { name: 'notes.txt', type: 'text/plain' },
      gallery: [
        { name: 'image.jpg' },
        { name: 'other.txt' },
        { name: 'notes.txt' }
      ]
    })
    // They are still new to other records:
    const copied = await send('POST', 'articles', { cover: article.cover })
    expect(copied.status).toBe(400)
  })
})
