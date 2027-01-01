import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { AssetError, AssetFile } from '@ditojs/app'
import { createApi, defineController } from '@ditojs/server'
import {
  AssetModel,
  Model,
  defineModelController,
  type ModelProperties
} from './index.ts'
import { createRequest } from './test/createRequest.ts'
import {
  createTestApp,
  createTestDatabase,
  destroyTestApp
} from './test/createTestApp.ts'

class Author extends Model {
  declare id: number
  declare name: string

  static override properties: ModelProperties = {
    name: { type: 'string', required: true, unique: 'name' }
  }
}

describe('createObjectionAdapter()', () => {
  let app: ReturnType<typeof createTestApp>
  const errors: unknown[] = []

  beforeAll(async () => {
    app = createTestApp({ models: { Author } })
    await app.setup()
    await createTestDatabase(app)
    await app.adapter.knex.raw(`
      create table book (
        id serial primary key,
        author_id integer references "Author" (id)
          deferrable initially deferred
      )
    `)
  })

  beforeEach(async () => {
    errors.length = 0
    await Author.query().delete()
  })

  afterAll(() => destroyTestApp(app))

  async function post(handler: (context: any) => unknown, transacted = true) {
    const api = createApi({
      controllers: [
        defineController({
          path: 'authors',
          authorize: true,
          transacted,
          actions: { post: handler }
        })
      ],
      adapter: app.adapter,
      onError: ({ error }) => {
        errors.push(error)
      }
    })
    const response = await api.request('/authors', { method: 'POST' })
    const text = await response.text()
    return { status: response.status, data: text ? JSON.parse(text) : null }
  }

  const getCount = () => Author.query().resultSize()

  it('commits the writes of a transacted action', async () => {
    const { status } = await post(async ({ database }) => {
      expect(database.isTransaction).toBe(true)
      expect(app.requestLocals.transaction).toBe(database)
      await Author.query(database).insert({ name: 'Ada' })
    })
    expect(status).toBe(204)
    expect(await getCount()).toBe(1)
  })

  it('rolls the writes back when a handler throws', async () => {
    const error = new Error('Failed')
    const { status, data } = await post(async ({ database }) => {
      await Author.query(database).insert({ name: 'Ada' })
      throw error
    })
    expect(status).toBe(500)
    expect(data.message).toBe('Internal Server Error')
    expect(errors).toEqual([error])
    expect(await getCount()).toBe(0)
  })

  it('passes the knex of the app to other actions', async () => {
    await post(({ database }) => {
      expect(database).toBe(app.adapter.knex)
      expect(app.requestLocals.transaction).toBeUndefined()
    }, false)
    expect(errors).toEqual([])
  })

  it('answers violations of constraints with 409', async () => {
    const { status, data } = await post(async ({ database }) => {
      await Author.query(database).insert({ name: 'Ada' })
      await Author.query(database).insert({ name: 'Ada' })
    })
    expect(status).toBe(409)
    expect(data.type).toBe('UniqueViolationError')
    expect(data.message).not.toContain('insert into')
    expect(await getCount()).toBe(0)
  })

  it('answers constraints that fail in the commit with 409', async () => {
    const { status, data } = await post(async ({ database }) => {
      await Author.query(database).insert({ name: 'Ada' })
      await database.raw('insert into book (author_id) values (-1)')
    })
    expect(status).toBe(409)
    expect(data.type).toBe('ForeignKeyViolationError')
    expect(await getCount()).toBe(0)
  })

  it('keeps the messages of internal database errors from clients', async () => {
    const { status, data } = await post(({ database }) =>
      database.raw('select * from missing')
    )
    expect(status).toBe(500)
    expect(data).toEqual({ message: 'Internal Server Error', status: 500 })
    expect(errors).toHaveLength(1)
  })
})

describe('ObjectionAdapter.addForeignAssets() security guards', () => {
  it('blocks unsigned allowedImports from copying across storages or reusing existing keys', async () => {
    const tempDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'dito-objection-foreign-')
    )
    const sourceDir = path.join(tempDir, 'source')
    const targetDir = path.join(tempDir, 'target')
    const allowedDir = path.join(tempDir, 'allowed')
    await Promise.all([
      fs.mkdir(sourceDir, { recursive: true }),
      fs.mkdir(targetDir, { recursive: true }),
      fs.mkdir(allowedDir, { recursive: true })
    ])

    class Asset extends AssetModel {}
    const allowedImports = [`${pathToFileURL(allowedDir).href}/**`]
    const app = createTestApp({
      models: { Asset },
      config: {
        app: { keys: ['test-signing-key'] },
        storages: {
          source: {
            type: 'disk',
            path: sourceDir,
            url: 'https://cdn.example/source/',
            nestedFolders: false
          },
          target: {
            type: 'disk',
            path: targetDir,
            url: 'https://cdn.example/target/',
            nestedFolders: false,
            allowedImports
          }
        }
      }
    })
    await app.setup()
    await createTestDatabase(app)
    try {
      const source = app.getStorage('source')!
      const target = app.getStorage('target')!
      const secretKey = source.getUniqueKey('secret.txt')
      const secretFile = await source.addFile(
        { key: secretKey, name: 'secret.txt', type: 'text/plain', size: 12 },
        'top-secret!!'
      )
      source.signAssetFile(secretFile)
      await app.adapter.createAssets(source, [secretFile], 1)

      const decoyPath = path.join(allowedDir, 'decoy.txt')
      await fs.writeFile(decoyPath, 'decoy')
      const decoyUrl = pathToFileURL(decoyPath).href

      // Unsigned client import pointing at another storage's key throws:
      const crossFile: any = {
        key: secretKey,
        name: 'secret.txt',
        type: 'text/plain',
        size: 12,
        url: decoyUrl
      }
      target.convertAssetFile(crossFile, { trusted: false })
      await expect(
        app.adapter.addForeignAssets(target, [crossFile])
      ).rejects.toThrow(AssetError)

      // Unsigned client import colliding with same-storage key imports fresh
      // bytes from `url` under a new unique key:
      const existingKey = target.getUniqueKey('existing.txt')
      const existingFile = await target.addFile(
        { key: existingKey, name: 'existing.txt', type: 'text/plain', size: 8 },
        'original'
      )
      target.signAssetFile(existingFile)
      await app.adapter.createAssets(target, [existingFile], 1)

      const sameFile: any = {
        key: existingKey,
        name: 'decoy.txt',
        type: 'text/plain',
        size: 5,
        url: decoyUrl
      }
      target.convertAssetFile(sameFile, { trusted: false })
      const imported = await app.adapter.addForeignAssets(target, [sameFile])
      expect(imported).toHaveLength(1)
      expect(sameFile.key).not.toBe(existingKey)
      expect(await target.readFile(sameFile)).toEqual(Buffer.from('decoy'))
    } finally {
      await destroyTestApp(app)
      await fs.rm(tempDir, { recursive: true, force: true })
    }
  })

  it('reuses identical unsigned imports under the same key and allocates a new key when content differs', async () => {
    const tempDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'dito-objection-foreign-reuse-')
    )
    const targetDir = path.join(tempDir, 'target')
    const allowedDir = path.join(tempDir, 'allowed')
    await Promise.all([
      fs.mkdir(targetDir, { recursive: true }),
      fs.mkdir(allowedDir, { recursive: true })
    ])

    class Asset extends AssetModel {}
    const app = createTestApp({
      models: { Asset },
      config: {
        app: { keys: ['test-signing-key'] },
        storages: {
          target: {
            type: 'disk',
            path: targetDir,
            url: 'https://cdn.example/target/',
            nestedFolders: false,
            allowedImports: [`${pathToFileURL(allowedDir).href}/**`]
          }
        }
      }
    })
    await app.setup()
    await createTestDatabase(app)
    try {
      const target = app.getStorage('target')!
      const sharedPath = path.join(allowedDir, 'photo.txt')
      await fs.writeFile(sharedPath, 'same content')
      const sharedUrl = pathToFileURL(sharedPath).href
      const key = target.getUniqueKey('photo.txt')

      // First unsigned import stores the file under its key:
      const firstFile: any = {
        key,
        name: 'photo.txt',
        type: 'text/plain',
        size: 12,
        url: sharedUrl
      }
      target.convertAssetFile(firstFile, { trusted: false })
      const firstImported = await app.adapter.addForeignAssets(target, [
        firstFile
      ])
      expect(firstImported).toHaveLength(1)
      expect(firstFile.key).toBe(key)
      expect(await Asset.query().resultSize()).toBe(1)

      // Second unsigned import of the same key with identical bytes reuses the
      // existing asset:
      const secondFile: any = {
        key,
        name: 'photo.txt',
        type: 'text/plain',
        size: 12,
        url: sharedUrl
      }
      target.convertAssetFile(secondFile, { trusted: false })
      const secondImported = await app.adapter.addForeignAssets(target, [
        secondFile
      ])
      expect(secondImported).toEqual([])
      expect(secondFile.key).toBe(key)
      expect(secondFile.url).toBe(`https://cdn.example/target/${key}`)
      expect(await Asset.query().resultSize()).toBe(1)

      // Unsigned import of the same key with different bytes allocates a new
      // key and leaves the original asset untouched:
      const changedPath = path.join(allowedDir, 'changed.txt')
      await fs.writeFile(changedPath, 'different content')
      const thirdFile: any = {
        key,
        name: 'changed.txt',
        type: 'text/plain',
        size: 17,
        url: pathToFileURL(changedPath).href
      }
      target.convertAssetFile(thirdFile, { trusted: false })
      const thirdImported = await app.adapter.addForeignAssets(target, [
        thirdFile
      ])
      expect(thirdImported).toHaveLength(1)
      expect(thirdFile.key).not.toBe(key)
      expect(await Asset.query().resultSize()).toBe(2)
      expect(await target.readFile(thirdFile)).toEqual(
        Buffer.from('different content')
      )
      expect(await target.readFile({ key })).toEqual(
        Buffer.from('same content')
      )
    } finally {
      await destroyTestApp(app)
      await fs.rm(tempDir, { recursive: true, force: true })
    }
  })
})

describe('saves with files of other storages', () => {
  class Page extends Model {
    declare id: number

    static override properties: ModelProperties = {
      bookId: { type: 'integer', foreign: true, nullable: true },
      scan: { type: 'asset', nullable: true }
    }

    static override assets = {
      scan: { storage: 'covers' }
    }
  }

  class Book extends Model {
    declare id: number

    static override properties: ModelProperties = {
      cover: { type: 'asset', nullable: true },
      contract: { type: 'asset', nullable: true },
      content: { type: 'object', nullable: true }
    }

    static override relations: any = {
      pages: {
        relation: 'hasMany',
        from: 'Book.id',
        to: 'Page.bookId',
        owner: true
      }
    }

    static override assets = {
      'cover': { storage: 'covers' },
      'contract': { storage: 'contracts' },
      'content/**/file': { storage: 'covers' }
    }
  }

  class Asset extends AssetModel {
    declare count: number
  }

  let tempDir: string
  let app: ReturnType<typeof createTestApp>
  let request: ReturnType<typeof createRequest>

  beforeAll(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-objection-copies-'))
    const createDiskConfig = (name: string, config = {}) => ({
      type: 'disk',
      path: path.join(tempDir, name),
      nestedFolders: false,
      ...config
    })
    app = createTestApp({
      models: { Book, Page, Asset },
      config: {
        app: { keys: ['test-signing-key'] },
        storages: {
          covers: createDiskConfig('covers', {
            url: 'https://cdn.example/covers/'
          }),
          flyers: createDiskConfig('flyers', {
            url: 'https://cdn.example/flyers/'
          }),
          contracts: createDiskConfig('contracts'),
          letters: createDiskConfig('letters', {
            url: 'https://cdn.example/letters/',
            public: false
          })
        }
      }
    })
    for (const name of Object.keys(app.storages)) {
      await fs.mkdir(path.join(tempDir, name))
    }
    await app.setup()
    await createTestDatabase(app)
    request = createRequest(
      [
        defineModelController({
          model: Book,
          path: 'books',
          authorize: true,
          find: { with: { pages: {} } },
          graph: true,
          actions: { post: true }
        })
      ],
      { onError: () => {} }
    )
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await Page.query().delete()
    await Book.query().delete()
    await Asset.query().delete()
    for (const storage of Object.values(app.storages)) {
      for (const key of await storage.listKeys()) {
        await storage.removeFile({ key })
      }
    }
  })

  afterAll(async () => {
    await destroyTestApp(app)
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  // Returns the file as clients receive it, signed:
  async function createFile(storageName: string, name: string) {
    const storage = app.getStorage(storageName)!
    const file = AssetFile.create({ name, data: name })
    await storage.addFile(file, file.data!)
    await app.adapter.createAssets(storage, [file], 1)
    const signed = { ...file }
    storage.signAssetFile(signed)
    return signed
  }

  const listKeys = (storageName: string) =>
    app.getStorage(storageName)!.listKeys()

  it.each<[string, string, (file: object) => object]>([
    ['a public storage', 'covers', file => ({ cover: file })],
    ['a private storage', 'contracts', file => ({ contract: file })],
    ['nested data', 'covers', file => ({ content: { sections: [{ file }] } })],
    ['related records', 'covers', file => ({ pages: [{ scan: file }] })]
  ])(
    'refuses to copy private files to %s',
    async (_, storageName, createData) => {
      const file = await createFile('letters', 'letter.txt')
      const readFile = vi.spyOn(app.getStorage('letters')!, 'readFile')
      const { status, data } = await request(
        'POST',
        'books',
        createData(file)
      )
      expect(status).toBe(400)
      expect(data.message).toBe(
        `Unable to copy private file 'letter.txt' to storage '${storageName}'`
      )
      expect(readFile).not.toHaveBeenCalled()
      expect(await listKeys(storageName)).toEqual([])
      expect(await Book.query()).toEqual([])
    }
  )

  it('stores none of several files when one of them is private', async () => {
    const sections = [
      { file: await createFile('flyers', 'flyer.txt') },
      { file: await createFile('letters', 'letter.txt') }
    ]
    const addFile = vi.spyOn(app.getStorage('covers')!, 'addFile')
    const { status } = await request('POST', 'books', { content: { sections } })
    expect(status).toBe(400)
    expect(addFile).not.toHaveBeenCalled()
  })

  it('reuses private files in their own storage', async () => {
    const file = await createFile('contracts', 'contract.txt')
    const { status, data } = await request('POST', 'books', { contract: file })
    expect(status).toBe(201)
    expect(data.contract.key).toBe(file.key)
    expect(await listKeys('contracts')).toEqual([file.key])
    expect((await Asset.query().findOne('key', file.key))!.count).toBe(2)
  })

  it('copies files of public storages to private ones', async () => {
    const file = await createFile('flyers', 'flyer.txt')
    const { status, data } = await request('POST', 'books', { contract: file })
    expect(status).toBe(201)
    expect(data.contract.key).not.toBe(file.key)
    expect(data.contract).not.toHaveProperty('url')
    const contracts = app.getStorage('contracts')!
    expect((await contracts.readFile(data.contract)).toString()).toBe(
      'flyer.txt'
    )
  })
})
