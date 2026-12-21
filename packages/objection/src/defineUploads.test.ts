import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createApi, createHono, defineController } from '@ditojs/server'
import { serve } from '@ditojs/server/node'
import { Application, type AssetFile } from '@ditojs/app'
import {
  AssetMixin,
  createObjectionAdapter,
  defineModelController,
  defineUploads,
  Model,
  type ModelAssets,
  type ModelProperties
} from './index.ts'
import { createTestKnex } from '../../../tests/utils/test-knex.ts'
import {
  createTestApp,
  createTestDatabase,
  destroyTestApp
} from './test/createTestApp.ts'

class Asset extends AssetMixin(Model) {}

class Story extends Model {
  declare id: number
  declare coverImage: AssetFile | null

  static override properties: ModelProperties = {
    coverImage: { type: 'object', nullable: true },
    chapters: { type: 'array', nullable: true }
  }

  static override assets: ModelAssets = {
    'coverImage': { storage: 'files' },
    'chapters/*/image': { storage: 'files' }
  }
}

describe('defineUploads()', () => {
  let directory: string
  let app: ReturnType<typeof createTestApp>
  let server: Awaited<ReturnType<typeof serve>>
  let url: string
  let uploadInTransaction: boolean | undefined

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-uploads-'))
    app = createTestApp({
      models: { Asset, Story },
      config: {
        storages: {
          files: { type: 'disk', path: directory, nestedFolders: false }
        }
      }
    })
    await createTestDatabase(app)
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
            mixins: [defineUploads(app.adapter, Story.definition.assets!)],
            actions: { 'post': true, 'patch :id': true }
          }),
          defineController({
            path: 'imports',
            authorize: () => false,
            mixins: [
              defineUploads(app.adapter, {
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
              uploadInTransaction = Boolean(context.var.database?.isTransaction)
              return next()
            },
            mixins: [
              defineUploads(app.adapter, {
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
            mixins: [defineUploads(app.adapter, Story.definition.assets!)]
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
    await Asset.query().delete()
    for (const file of await fs.readdir(directory)) {
      await fs.unlink(path.join(directory, file))
    }
  })

  afterAll(async () => {
    await server.close()
    await destroyTestApp(app)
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
    expect(await Asset.query()).toMatchObject([{ key: file.key, count: 0 }])

    const story = await send('POST', 'stories', { coverImage: file })
    expect(story.status).toBe(201)
    expect(story.data.coverImage.key).toBe(file.key)
    expect(await Asset.query()).toMatchObject([{ key: file.key, count: 1 }])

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
    expect(await Asset.query()).toEqual([])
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

  it('throws for unknown storages', async () => {
    let caughtError: Error | undefined
    const hono = createHono()
    hono.route(
      '/',
      createApi({
        onError: ({ error }) => {
          caughtError = error
        },
        controllers: [
          defineController({
            path: 'missing',
            authorize: true,
            mixins: [defineUploads(app.adapter, { file: { storage: 'none' } })]
          })
        ]
      })
    )
    const response = await hono.request('/missing/upload/file', {
      method: 'POST'
    })
    expect(response.status).toBe(500)
    expect(caughtError?.message).toBe(`Unknown storage: 'none'.`)
  })

  it('defines uploads before the adapter is attached to an Application', async () => {
    class LocalAsset extends AssetMixin(Model) {}
    const adapter = createObjectionAdapter({
      knex: createTestKnex(),
      models: { LocalAsset },
      assets: { model: LocalAsset },
      deleteExpiredRecordsEvery: false
    })
    const controller = defineController({
      path: 'deferred',
      authorize: true,
      mixins: [defineUploads(adapter, { file: { storage: 'files' } })]
    })
    const hono = createHono()
    hono.route(
      '/',
      createApi({
        onError: () => {},
        controllers: [controller]
      })
    )
    const deferredApp = new Application({
      config: {
        log: { silent: true },
        storages: {
          files: { type: 'disk', path: directory, nestedFolders: false }
        }
      },
      adapters: { main: adapter }
    })
    let localServer: Awaited<ReturnType<typeof serve>> | undefined
    try {
      await createTestDatabase({ adapter })
      await deferredApp.setup()
      localServer = await serve(hono, { host: '127.0.0.1' })
      const { port } = localServer.server.address() as { port: number }
      const body = new FormData()
      body.append(
        'file',
        new Blob(['deferred'], { type: 'text/plain' }),
        'file.txt'
      )
      const response = await fetch(
        `http://127.0.0.1:${port}/deferred/upload/file`,
        { method: 'POST', body }
      )
      expect(response.status).toBe(200)
      const [file] = await response.json()
      expect(await fs.readFile(path.join(directory, file.key), 'utf8')).toBe(
        'deferred'
      )
      expect(await LocalAsset.query()).toMatchObject([
        { key: file.key, count: 0 }
      ])
    } finally {
      await localServer?.close()
      await adapter.knex.destroy()
    }
  })
})

describe('defineModelController() uploads', () => {
  let directory: string
  let app: ReturnType<typeof createTestApp>
  let server: Awaited<ReturnType<typeof serve>>
  let url: string
  let uploadInTransaction: boolean | undefined

  class Plain extends Model {
    static override properties: ModelProperties = {
      title: { type: 'string' }
    }
  }

  class Article extends Model {
    static override properties: ModelProperties = {
      coverImage: { type: 'object', nullable: true },
      gallery: { type: 'array', nullable: true }
    }

    static override assets: ModelAssets = {
      'coverImage': { storage: 'files', maxSize: 10 },
      'gallery/*': { storage: 'files' }
    }
  }

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-model-uploads-'))
    app = createTestApp({
      models: { Asset, Plain, Article },
      config: {
        storages: {
          files: { type: 'disk', path: directory, nestedFolders: false }
        }
      }
    })
    await createTestDatabase(app)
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
              uploadInTransaction = Boolean(context.var.database?.isTransaction)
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
    await Asset.query().delete()
    for (const file of await fs.readdir(directory)) {
      await fs.unlink(path.join(directory, file))
    }
  })

  afterAll(async () => {
    await server.close()
    await destroyTestApp(app)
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

  it('throws for unknown model assets or unregistered models', () => {
    expect(() =>
      defineModelController({
        path: 'bad',
        model: Article,
        uploads: { missing: true }
      })
    ).toThrow(`Unknown asset: 'missing' on 'Article'.`)

    class Unregistered extends Model {
      static override assets: ModelAssets = { cover: { storage: 'files' } }
    }
    expect(() =>
      defineModelController({
        path: 'unregistered',
        model: Unregistered,
        uploads: true
      })
    ).toThrow(
      `Unable to define the uploads of 'Unregistered' before it is registered with an adapter.`
    )
  })
})
