import { createApi, defineController } from '@ditojs/next'
import { Model, type ModelProperties } from '@ditojs/server'
import {
  createTestApp,
  createTestDatabase,
  destroyTestApp
} from '../../../tests/server/setup.ts'
import { createObjectionAdapter } from './index.ts'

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
    await app.knex.raw(`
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
      adapter: createObjectionAdapter(app),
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
    const { status } = await post(async ({ em }) => {
      expect(em.isTransaction).toBe(true)
      expect(app.requestLocals.transaction).toBe(em)
      await Author.query(em).insert({ name: 'Ada' })
    })
    expect(status).toBe(204)
    expect(await getCount()).toBe(1)
  })

  it('rolls the writes back when a handler throws', async () => {
    const error = new Error('Failed')
    const { status, data } = await post(async ({ em }) => {
      await Author.query(em).insert({ name: 'Ada' })
      throw error
    })
    expect(status).toBe(500)
    expect(data.message).toBe('Internal Server Error')
    expect(errors).toEqual([error])
    expect(await getCount()).toBe(0)
  })

  it('passes the knex of the app to other actions', async () => {
    await post(({ em }) => {
      expect(em).toBe(app.knex)
      expect(app.requestLocals.transaction).toBeUndefined()
    }, false)
    expect(errors).toEqual([])
  })

  it('answers violations of constraints with 409', async () => {
    const { status, data } = await post(async ({ em }) => {
      await Author.query(em).insert({ name: 'Ada' })
      await Author.query(em).insert({ name: 'Ada' })
    })
    expect(status).toBe(409)
    expect(data.type).toBe('UniqueViolationError')
    expect(data.message).not.toContain('insert into')
    expect(await getCount()).toBe(0)
  })

  it('answers constraints that fail in the commit with 409', async () => {
    const { status, data } = await post(async ({ em }) => {
      await Author.query(em).insert({ name: 'Ada' })
      await em.raw('insert into book (author_id) values (-1)')
    })
    expect(status).toBe(409)
    expect(data.type).toBe('ForeignKeyViolationError')
    expect(await getCount()).toBe(0)
  })

  it('keeps the messages of internal database errors from clients', async () => {
    const { status, data } = await post(({ em }) =>
      em.raw('select * from missing')
    )
    expect(status).toBe(500)
    expect(data).toEqual({ message: 'Internal Server Error', status: 500 })
    expect(errors).toHaveLength(1)
  })
})
