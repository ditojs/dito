import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { Application } from '@ditojs/app'
import { createApi, createHono, type User } from '@ditojs/server'
import { createDrizzleAdapter, type DrizzleAdapter } from './adapter.ts'
import {
  defineModelController,
  type ModelControllerDefinition
} from './controller.ts'
import {
  ddl,
  Genre,
  genres,
  Imprint,
  Printing,
  Book,
  books,
  bookGenres,
  Edition,
  editions
} from './test/demo-schema.ts'
import { defineTextFilter } from './filters.ts'
import type { DrizzleDb, Shape } from './types.ts'

describe('Drizzle relation sub-controllers (end-to-end on @ditojs/server + PGlite)', () => {
  let client: PGlite
  let db: DrizzleDb
  let app: Application
  let adapter: DrizzleAdapter
  let hono: ReturnType<typeof createHono>
  let storageDir: string
  let currentUser: User | null = null
  let bookAId: number
  let bookBId: number
  let draftBookId: number
  let genreCrimeId: number
  let genrePoetryId: number

  const send = async (
    method: string,
    urlPath: string,
    { body, user }: { body?: unknown; user?: User | null } = {}
  ) => {
    currentUser =
      user === undefined ? { id: 1, roles: ['viewer', 'editor'] } : user
    const res = await hono.fetch(
      new Request(`http://localhost${urlPath}`, {
        method,
        headers:
          body !== undefined ? { 'Content-Type': 'application/json' } : {},
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      })
    )
    const text = await res.text()
    return {
      status: res.status,
      headers: res.headers,
      body: text ? JSON.parse(text) : undefined
    }
  }

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-drizzle-'))
    client = await PGlite.create()
    await client.exec(ddl)

    adapter = createDrizzleAdapter({
      models: {
        Book,
        Edition,
        Printing,
        Imprint,
        Genre
      },
      database: relations => drizzle({ client, relations })
    })
    app = new Application({
      config: {
        log: false,
        app: { keys: ['test-signing-key'] },
        storages: {
          documents: {
            type: 'disk',
            path: storageDir,
            url: 'http://localhost/uploads'
          }
        }
      },
      adapters: { main: adapter }
    })
    await app.setup()
    db = adapter.db

    const [fA, fB, fDraft] = await db
      .insert(books)
      .values([
        {
          isbn: 'isbn-a',
          name: 'Ulysses',
          slug: 'ulysses',
          revision: [1, 0],
          published: true,
          order: 1
        },
        {
          isbn: 'isbn-b',
          name: 'Emma',
          slug: 'emma',
          revision: [1, 0],
          published: true,
          order: 2
        },
        {
          isbn: 'isbn-d',
          name: 'Draft',
          slug: 'draft',
          revision: [1, 0],
          published: false,
          order: 3
        }
      ])
      .returning()
    bookAId = fA.id
    bookBId = fB.id
    draftBookId = fDraft.id

    const [c1, c2] = await db
      .insert(genres)
      .values([{ name: 'Crime' }, { name: 'Poetry' }])
      .returning()
    genreCrimeId = c1.id
    genrePoetryId = c2.id

    const parentDef: ModelControllerDefinition = {
      model: Book,
      path: 'books',
      graph: true,
      authorize: ['viewer', 'editor'],
      find: { where: { published: true } },
      resolveId: ({ id }) => (id === 'featured' ? bookAId : id),
      actions: {
        'get': true,
        'get :id': true,
        'patch :id': { authorize: 'editor' }
      },
      relations: {
        editions: {
          find: 'ordered',
          filters: { name: defineTextFilter() },
          actions: {
            'get': true,
            'post': true,
            'get :id': true,
            'patch :id': true,
            'delete :id': true
          }
        },
        genres: {
          find: { properties: { id: true, name: true, order: true } },
          filters: { name: defineTextFilter() },
          actions: {
            'get': true,
            'post': { authorize: 'curator' },
            'get :id': true,
            'delete :id': { authorize: 'curator' }
          }
        }
      }
    }

    const parentController = defineModelController(parentDef)

    // Parents whose genres name the `order` of their link table, or not:
    const createCategoriesParent = (path: string, find?: Shape) =>
      defineModelController({
        model: Book,
        path,
        authorize: true,
        actions: { 'get :id': true },
        relations: { genres: { find, actions: { get: true } } }
      })

    // Ids that only the alias `featured` resolves:
    const aliasesController = defineModelController({
      model: Book,
      path: 'aliased-books',
      authorize: true,
      resolveId: ({ id }) => (id === 'featured' ? bookAId : undefined),
      actions: { 'get :id': true }
    })

    hono = createHono({ csrf: false })
    hono.route(
      '/api',
      createApi({
        users: { getUser: () => currentUser },
        controllers: [
          parentController,
          aliasesController,
          createCategoriesParent('plain-books', {
            properties: { id: true, name: true }
          }),
          createCategoriesParent('named-books', {
            properties: { id: true, name: true, order: true },
            orderBy: { order: 'asc' }
          })
        ]
      })
    )
  })

  afterAll(async () => {
    await client.close()
    await fs.rm(storageDir, { recursive: true, force: true })
  })

  it('responds with 401 or 404 if resolveId finds no id, as without a record', async () => {
    const path = '/api/aliased-books'
    expect((await send('GET', `${path}/featured`)).status).toBe(200)
    expect((await send('GET', `${path}/other`, { user: null })).status).toBe(
      401
    )
    const other = await send('GET', `${path}/other`)
    expect(other.status).toBe(404)
  })

  it('names the model and the id of records that it does not find', async () => {
    const missing = { body: { message: `'Book' model with id 999 not found` } }
    expect(await send('GET', '/api/books/999')).toMatchObject({
      status: 404,
      ...missing
    })
    expect(
      await send('PATCH', '/api/books/999', { body: { name: 'A' } })
    ).toMatchObject({ status: 404, ...missing })
    expect(await send('GET', '/api/books/999/editions')).toMatchObject({
      status: 404,
      ...missing
    })
  })

  it('handles owned to-many CRUD, cross-parent isolation, parent find scope, and resolveId', async () => {
    // POST creates child under book A (using parent `resolveId` alias
    // 'featured'):
    const createA = await send(
      'POST',
      '/api/books/featured/editions',
      {
        body: {
          name: 'Paperback',
          order: 1,
          printings: [{ name: 'First Print', pages: 400, order: 1 }]
        }
      }
    )
    expect(createA.status).toBe(201)
    expect(createA.headers.get('location')).toBe(
      `/api/books/featured/editions/${createA.body.id}`
    )
    expect(createA.body.bookId).toBe(bookAId)
    expect(createA.body.printings.length).toBe(1)
    const editionAId = createA.body.id

    // `resolveId` also resolves the id of the controller's own routes:
    const featured = await send('GET', '/api/books/featured')
    expect(featured.status).toBe(200)
    expect(featured.body.id).toBe(bookAId)

    // But not the ids of its relations, which have none of their own:
    const alias = await send('GET', '/api/books/featured/editions/featured')
    expect(alias).toMatchObject({
      status: 400,
      body: {
        type: 'ModelValidation',
        message: 'The provided data for the Edition model is not valid',
        errors: { id: [{ message: 'must be a whole number' }] }
      }
    })

    // POST creates child under book B:
    const createB = await send(
      'POST',
      `/api/books/${bookBId}/editions`,
      {
        body: { name: 'Cyrillic', order: 1 }
      }
    )
    expect(createB.status).toBe(201)
    const editionBId = createB.body.id

    // GET lists only book A's editions:
    const listA = await send('GET', `/api/books/${bookAId}/editions`)
    expect(listA.status).toBe(200)
    expect(listA.body.map((s: any) => s.name)).toStrictEqual(['Paperback'])

    // Cross-parent isolation: book B's edition is 404 under book A:
    expect(
      await send('GET', `/api/books/${bookAId}/editions/${editionBId}`)
    ).toMatchObject({
      status: 404,
      body: { message: `'Edition' model with id ${editionBId} not found` }
    })
    expect(
      (
        await send(
          'PATCH',
          `/api/books/${bookAId}/editions/${editionBId}`,
          {
            body: { name: 'Hijacked' }
          }
        )
      ).status
    ).toBe(404)
    expect(
      (
        await send(
          'DELETE',
          `/api/books/${bookAId}/editions/${editionBId}`
        )
      ).status
    ).toBe(404)

    // Parent `find.where` excludes unpublished draft book (404):
    expect(
      (await send('GET', `/api/books/${draftBookId}/editions`)).status
    ).toBe(404)

    // PATCH own child succeeds:
    const patched = await send(
      'PATCH',
      `/api/books/${bookAId}/editions/${editionAId}`,
      { body: { name: 'Paperback Plus' } }
    )
    expect(patched.status).toBe(200)
    expect(patched.body.name).toBe('Paperback Plus')

    // PATCH moving `bookId` away from parent rolls back with 404:
    const moved = await send(
      'PATCH',
      `/api/books/${bookAId}/editions/${editionAId}`,
      { body: { bookId: bookBId } }
    )
    expect(moved.status).toBe(404)
    const stillInA = await send(
      'GET',
      `/api/books/${bookAId}/editions/${editionAId}`
    )
    expect(stillInA.status).toBe(200)
    expect(stillInA.body.bookId).toBe(bookAId)

    // DELETE own child succeeds:
    const deleted = await send(
      'DELETE',
      `/api/books/${bookAId}/editions/${editionAId}`
    )
    expect(deleted.status).toBe(200)
    expect(deleted.body).toStrictEqual({ count: 1 })
    expect(
      (await send('GET', `/api/books/${bookAId}/editions/${editionAId}`)).status
    ).toBe(404)
  })

  it('handles non-owned links (relate / list with extra / unrelate preserving target)', async () => {
    const curator: User = { id: 2, roles: ['viewer', 'curator'] }

    // Relate Crime (order 2) and Poetry (order 1) to book A:
    const rel1 = await send(
      'POST',
      `/api/books/${bookAId}/genres`,
      {
        user: curator,
        body: { id: genreCrimeId, order: 2 }
      }
    )
    expect(rel1.status).toBe(201)
    expect(rel1.body.name).toBe('Crime')
    expect(rel1.body.order).toBe(2)

    const rel2 = await send(
      'POST',
      `/api/books/${bookAId}/genres`,
      {
        user: curator,
        body: { id: genrePoetryId, order: 1 }
      }
    )
    expect(rel2.status).toBe(201)
    expect(rel2.body.order).toBe(1)

    // Relating a missing target returns 404:
    expect(
      (
        await send('POST', `/api/books/${bookAId}/genres`, {
          user: curator,
          body: { id: 999999 }
        })
      ).status
    ).toBe(404)

    // GET lists linked genres with pivot `order`, supports filter and
    // range:
    const list = await send(
      'GET',
      `/api/books/${bookAId}/genres?range=0,10`
    )
    expect(list.status).toBe(200)
    expect(list.body.total).toBe(2)
    expect(
      list.body.results.map((c: any) => ({ name: c.name, order: c.order }))
    ).toStrictEqual([
      { name: 'Crime', order: 2 },
      { name: 'Poetry', order: 1 }
    ])

    const filtered = await send(
      'GET',
      `/api/books/${bookAId}/genres?filter=name:"poetry"`
    )
    expect(filtered.status).toBe(200)
    expect(filtered.body.map((c: any) => c.name)).toStrictEqual(['Poetry'])

    // Unlinked genre on book B returns 404:
    expect(
      (
        await send(
          'GET',
          `/api/books/${bookBId}/genres/${genreCrimeId}`
        )
      ).status
    ).toBe(404)

    // DELETE unrelates without deleting the Genre target row:
    const unrelated = await send(
      'DELETE',
      `/api/books/${bookAId}/genres/${genreCrimeId}`,
      { user: curator }
    )
    expect(unrelated.status).toBe(200)
    expect(unrelated.body).toStrictEqual({ count: 1 })

    const stillExists = await db
      .select()
      .from(genres)
      .where(eq(genres.id, genreCrimeId))
    expect(stillExists.length).toBe(1)
  })

  it('loads and orders by the extras of the link table where they are named', async () => {
    await db.insert(bookGenres).values([
      { bookId: draftBookId, genreId: genrePoetryId, order: 5 },
      { bookId: draftBookId, genreId: genreCrimeId, order: 1 }
    ])
    const getNames = async (urlPath: string) => {
      const { status, body } = await send('GET', urlPath)
      expect(status).toBe(200)
      return body.map((genre: any) => genre.name)
    }
    const plain = `/api/plain-books/${draftBookId}/genres`
    const named = `/api/named-books/${draftBookId}/genres`

    // Extras that `properties` leaves out are not loaded:
    const { body: plainBody } = await send('GET', plain)
    expect(
      plainBody.every((genre: any) => !('order' in genre))
    ).toBeTruthy()

    // Those that it names are loaded, and the records ordered by them:
    const { body: namedBody } = await send('GET', named)
    expect(
      namedBody.map((genre: any) => [genre.name, genre.order])
    ).toStrictEqual([['Crime', 1], ['Poetry', 5]])
    expect(await getNames(`${named}?order=order desc`)).toStrictEqual([
      'Poetry',
      'Crime'
    ])
    // Also by those that are not loaded:
    expect(await getNames(`${plain}?order=order desc`)).toStrictEqual([
      'Poetry',
      'Crime'
    ])
  })

  it('enforces parent get :id / patch :id authorization inheritance and relation overrides', async () => {
    const viewer: User = { id: 10, roles: ['viewer'] }
    const curatorOnly: User = { id: 11, roles: ['curator'] }
    const viewerCurator: User = { id: 12, roles: ['viewer', 'curator'] }

    // Unauthenticated → 401:
    expect(
      (
        await send('GET', `/api/books/${bookAId}/editions`, {
          user: null
        })
      ).status
    ).toBe(401)

    // Viewer can GET (inherits parent `get :id`) but cannot POST (needs parent
    // `patch :id` = 'editor'):
    expect(
      (
        await send('GET', `/api/books/${bookAId}/editions`, {
          user: viewer
        })
      ).status
    ).toBe(200)
    expect(
      (
        await send('POST', `/api/books/${bookAId}/editions`, {
          user: viewer,
          body: { name: 'Forbidden', order: 1 }
        })
      ).status
    ).toBe(403)

    // Relation override (`authorize: 'curator'`) still requires parent `get
    // :id` ('viewer' | 'editor'):
    expect(
      (
        await send('POST', `/api/books/${bookBId}/genres`, {
          user: curatorOnly,
          body: { id: genreCrimeId }
        })
      ).status
    ).toBe(403)
    expect(
      (
        await send('POST', `/api/books/${bookBId}/genres`, {
          user: viewerCurator,
          body: { id: genreCrimeId }
        })
      ).status
    ).toBe(201)
  })

  it('rejects unknown relations, to-one relations, and parents without get :id authorize', () => {
    const baseDef: ModelControllerDefinition = {
      model: Book,
      path: 'books',
      authorize: true,
      actions: { 'get :id': true }
    }

    expect(() =>
      defineModelController({
        ...baseDef,
        relations: { nonexistent: { actions: { get: true } } }
      })
    ).toThrow(/Unknown relation: 'nonexistent'/)
    expect(() =>
      defineModelController({
        ...baseDef,
        relations: { imprint: { actions: { get: true } } }
      })
    ).toThrow(/holds a single record/)

    expect(() =>
      defineModelController({
        model: Book,
        path: 'books',
        actions: { 'get :id': true },
        relations: { editions: { actions: { get: true } } }
      })
    ).toThrow(/without `authorize` of its 'get :id'/)

    // Writes need the parent's `patch :id`, or an `authorize` of their own:
    expect(() =>
      createApi({
        controllers: [
          defineModelController({
            model: Book,
            path: 'books',
            actions: { 'get :id': { authorize: true } },
            relations: { editions: { actions: { post: true } } }
          })
        ]
      })
    ).toThrow(
      `Invalid actions without \`authorize\`: 'post' in ` +
      `'books/:parentId/editions'.`
    )
  })

  it('gives the functions of the parent its id and record', async () => {
    // The contexts of model controllers don't type `id` and `fetchRecord`:
    const authorize = async ({ id, fetchRecord }: any) => (
      id !== bookBId && (await fetchRecord()).published
    )
    const app = createHono({ csrf: false })
    app.route(
      '/api',
      createApi({
        users: { getUser: () => currentUser },
        controllers: [
          defineModelController({
            model: Book,
            path: 'books',
            find: { where: { published: true } },
            // Without a route of its own for `get :id`:
            authorize,
            actions: { get: true },
            relations: { editions: { actions: { get: true } } }
          }),
          // With a route of its own:
          defineModelController({
            model: Book,
            path: 'routed-books',
            find: { where: { published: true } },
            actions: {
              'get :id': { authorize }
            },
            relations: { editions: { actions: { get: true } } }
          })
        ]
      })
    )
    const getStatus = async (path: string, id: number) => {
      currentUser = { id: 1, roles: [] }
      const res = await app.fetch(
        new Request(`http://localhost/api/${path}/${id}/editions`)
      )
      return res.status
    }
    for (const path of ['books', 'routed-books']) {
      expect(await getStatus(path, bookAId)).toBe(200)
      expect(await getStatus(path, bookBId)).toBe(403)
      // The parent's `find` leaves drafts out:
      expect(await getStatus(path, draftBookId)).toBe(404)
    }
  })

  it('refuses to link records without their id', async () => {
    const { status, body } = await send(
      'POST',
      `/api/books/${bookAId}/genres`,
      {
        user: { id: 2, roles: ['viewer', 'curator'] },
        body: { name: 'Essay' }
      }
    )
    expect(status).toBe(400)
    expect(body.message).toBe(`Missing 'id' to relate 'Genre'.`)
  })

  it('passes parent params.id to parent find also during relation authorize fetchRecord', async () => {
    const [edition] = await db
      .insert(editions)
      .values({ bookId: bookAId, name: 'Scoped Edition', order: 99 })
      .returning()
    const seenIds: string[] = []
    const app = createHono({ csrf: false })
    app.route(
      '/api',
      createApi({
        users: { getUser: () => currentUser },
        controllers: [
          defineModelController({
            model: Book,
            path: 'scoped-books',
            authorize: true,
            find: ({ params }) => {
              seenIds.push(params.id)
              return { where: { id: Number(params.id), published: true } }
            },
            actions: { 'get :id': true },
            relations: {
              editions: {
                actions: {
                  'get :id': {
                    authorize: async ({ fetchRecord }) =>
                      !!(await fetchRecord())
                  }
                }
              }
            }
          })
        ]
      })
    )
    try {
      currentUser = { id: 1, roles: [] }
      const ok = await app.fetch(
        new Request(
          `http://localhost/api/scoped-books/${bookAId}/editions/${edition.id}`
        )
      )
      expect(ok.status).toBe(200)
      expect(seenIds.length).toBeGreaterThan(0)
      expect(seenIds.every(id => id === String(bookAId))).toBe(true)

      const draft = await app.fetch(
        new Request(
          `http://localhost/api/scoped-books/${draftBookId}/editions/${
            edition.id
          }`
        )
      )
      expect(draft.status).toBe(404)
    } finally {
      await db.delete(editions).where(eq(editions.id, edition.id))
    }
  })
})
