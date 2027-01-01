import {
  defineController,
  defineMixin,
  type RequestContext
} from '@ditojs/server'
import { asArray } from '@ditojs/utils'
import { Model, TimestampedModel, type ModelProperties } from './index.ts'
import {
  createTestApp,
  createTestDatabase,
  destroyTestApp
} from './test/createTestApp.ts'
import {
  defineListAction,
  defineModelController,
  type Find,
  type ModelControllerDefinition,
  type ModelVariables,
  type RelationDefinition
} from './index.ts'
import { collectSelects } from './test/collectSelects.ts'
import { createRequest } from './test/createRequest.ts'

const versionHeader = 'Dito-Record-Version'

class Line extends TimestampedModel {
  declare id: number
  declare title: string
  declare orderId: number | null

  static override properties: ModelProperties = {
    title: { type: 'string', required: true },
    orderId: { type: 'integer', foreign: true, nullable: true },
    updatedAt: { type: 'timestamp', default: 'now()', version: true }
  }

  static override relations: any = {
    parts: {
      relation: 'hasMany',
      from: 'Line.id',
      to: 'Part.lineId',
      owner: true
    }
  }
}

class Part extends Model {
  declare id: number
  declare name: string

  static override properties: ModelProperties = {
    name: { type: 'string', required: true },
    lineId: { type: 'integer', foreign: true, nullable: true }
  }
}

class Note extends Model {
  declare id: number
  declare text: string
  declare orderId: number | null

  static override properties: ModelProperties = {
    text: { type: 'string', required: true },
    orderId: { type: 'integer', foreign: true, nullable: true }
  }
}

class Badge extends Model {
  declare code: string
  declare orderId: number | null

  static override properties: ModelProperties = {
    code: { type: 'string', primary: true },
    orderId: { type: 'integer', foreign: true, nullable: true }
  }
}

class Tag extends Model {
  declare id: number
  declare name: string

  static override properties: ModelProperties = {
    name: { type: 'string', required: true }
  }
}

class OrderTag extends Model {
  declare id: number
  declare rank: number | null

  static override properties: ModelProperties = {
    orderId: { type: 'integer', foreign: true },
    tagId: { type: 'integer', foreign: true },
    rank: { type: 'integer', nullable: true }
  }
}

class Order extends Model {
  declare id: number
  declare name: string

  static override properties: ModelProperties = {
    name: { type: 'string', required: true }
  }

  static override relations: any = {
    lines: {
      relation: 'hasMany',
      from: 'Order.id',
      to: 'Line.orderId',
      owner: true
    },

    orderNotes: {
      relation: 'hasMany',
      from: 'Order.id',
      to: 'Note.orderId'
    },

    tags: {
      relation: 'manyToMany',
      from: 'Order.id',
      to: 'Tag.id',
      through: {
        from: 'OrderTag.orderId',
        to: 'OrderTag.tagId',
        extra: ['rank']
      }
    },

    badges: {
      relation: 'hasMany',
      from: 'Order.id',
      to: 'Badge.orderId'
    },

    note: {
      relation: 'hasOne',
      from: 'Order.id',
      to: 'Note.orderId'
    }
  }
}

const actions = {
  'get': true,
  'post': true,
  'get :id': true,
  'patch :id': true,
  'delete :id': true
} as const

describe('relations of model controllers', () => {
  let app: ReturnType<typeof createTestApp>
  let first: Order
  let second: Order
  let line: Line
  let otherLine: Line

  beforeAll(async () => {
    app = createTestApp({
      models: { Order, Line, Part, Note, Badge, Tag, OrderTag }
    })
    await app.setup()
    await createTestDatabase(app)
  })

  beforeEach(async () => {
    first = await Order.query().insertAndFetch({ name: 'Open 1' })
    second = await Order.query().insertAndFetch({ name: 'Open 2' })
    line = await Line.query().insertAndFetch({
      title: 'One',
      orderId: first.id
    })
    otherLine = await Line.query().insertAndFetch({
      title: 'Two',
      orderId: second.id
    })
  })

  afterEach(async () => {
    await OrderTag.query().delete()
    await Part.query().delete()
    await Line.query().delete()
    await Note.query().delete()
    await Badge.query().delete()
    await Tag.query().delete()
    await Order.query().delete()
  })

  afterAll(() => destroyTestApp(app))

  const createOrdersRequest = (
    relations: Record<string, RelationDefinition>,
    definition: Partial<ModelControllerDefinition> = {},
    roles?: string[]
  ) =>
    createRequest(
      [
        defineModelController({
          model: Order,
          path: 'orders',
          authorize: true,
          actions: { 'get :id': true },
          relations,
          ...definition
        })
      ],
      { users: { getUser: () => (roles ? { id: 1, roles } : null) } }
    )

  describe('that own their records', () => {
    it('reads, changes and deletes the records of the parent', async () => {
      const request = createOrdersRequest({ lines: { actions } })
      const url = `orders/${first.id}/lines`
      const { data } = await request('GET', url)
      expect(data.map(({ title }: Line) => title)).toEqual(['One'])
      expect((await request('GET', `${url}/${line.id}`)).data.title).toBe('One')
      const patched = await request('PATCH', `${url}/${line.id}`, {
        title: 'Changed'
      })
      expect(patched.data.title).toBe('Changed')
      const deleted = await request('DELETE', `${url}/${line.id}`)
      expect(deleted.data).toEqual({ count: 1 })
      expect(await Line.query().findById(line.id)).toBeUndefined()
    })

    it('creates records in the parent', async () => {
      const request = createOrdersRequest({ lines: { actions } })
      const url = `orders/${first.id}/lines`
      const { status, headers, data } = await request('POST', url, {
        title: 'New'
      })
      expect(status).toBe(201)
      expect(headers.get('Location')).toBe(`/api/${url}/${data.id}`)
      expect((await Line.query().findById(data.id))!.orderId).toBe(first.id)
    })

    it.each(['GET', 'PATCH', 'DELETE'])(
      'answers %s of records of other parents with 404',
      async method => {
        const request = createOrdersRequest({ lines: { actions } })
        const { status } = await request(
          method,
          `orders/${first.id}/lines/${otherLine.id}`,
          method === 'PATCH' ? { title: 'Changed' } : undefined
        )
        expect(status).toBe(404)
        expect((await Line.query().findById(otherLine.id))!.title).toBe('Two')
      }
    )

    it('keeps the records of other parents out of graphs', async () => {
      const request = createOrdersRequest(
        {},
        { graph: true, actions: { 'post': true, 'patch :id': true } }
      )
      const lines = [{ id: otherLine.id, title: 'Taken' }]
      const patched = await request('PATCH', `orders/${first.id}`, { lines })
      expect(patched.status).toBe(404)
      const posted = await request('POST', 'orders', { name: 'New', lines })
      expect(posted.status).toBe(201)
      expect(posted.data.lines[0].id).not.toBe(otherLine.id)
      expect(await otherLine.$query()).toMatchObject({
        orderId: second.id,
        title: 'Two'
      })
    })

    it('answers missing and invalid parents with 404 and 400', async () => {
      const request = createOrdersRequest({ lines: { actions } })
      expect((await request('GET', 'orders/0/lines')).status).toBe(404)
      const { status } = await request('POST', 'orders/0/lines', {
        title: 'New'
      })
      expect(status).toBe(404)
      expect((await request('GET', 'orders/x/lines')).status).toBe(400)
    })
  })

  it.each([false, true])(
    'keeps the records in the parent, with graph: %s',
    async graph => {
      const request = createOrdersRequest({ lines: { actions } }, { graph })
      const { status } = await request(
        'PATCH',
        `orders/${first.id}/lines/${line.id}`,
        { orderId: second.id }
      )
      expect(status).toBe(404)
      expect((await Line.query().findById(line.id))!.orderId).toBe(first.id)
    }
  )

  it('saves graphs of records of the parent', async () => {
    const request = createOrdersRequest(
      {
        lines: {
          actions,
          find: { with: { parts: { orderBy: { name: 'asc' } } } }
        }
      },
      { graph: true }
    )
    const url = `orders/${first.id}/lines`
    const { data } = await request('POST', url, {
      title: 'New',
      parts: [{ name: 'A' }]
    })
    expect(data).toMatchObject({ orderId: first.id, parts: [{ name: 'A' }] })
    const patch = {
      title: 'Changed',
      parts: [{ id: data.parts[0].id, name: 'B' }, { name: 'C' }]
    }
    const patched = await request('PATCH', `${url}/${data.id}`, patch)
    expect(patched.status).toBe(200)
    expect(patched.data).toMatchObject({
      title: 'Changed',
      orderId: first.id,
      parts: [{ name: 'B' }, { name: 'C' }]
    })
    const { status } = await request('PATCH', `${url}/${otherLine.id}`, patch)
    expect(status).toBe(404)
    expect((await Line.query().findById(otherLine.id))!.title).toBe('Two')
  })

  describe('that link their records', () => {
    it('links and unlinks existing records', async () => {
      const request = createOrdersRequest({ orderNotes: { actions } })
      const { id } = await Note.query().insertAndFetch({ text: 'Note' })
      const getOrderId = async () => (await Note.query().findById(id))!.orderId
      const url = `orders/${first.id}/order-notes`
      const { status, headers, data } = await request('POST', url, {
        id,
        text: 'Ignored'
      })
      expect(status).toBe(201)
      expect(headers.get('Location')).toBe(`/api/${url}/${id}`)
      expect(data).toEqual({ id, text: 'Note', orderId: first.id })
      expect(await getOrderId()).toBe(first.id)
      const deleted = await request('DELETE', `${url}/${id}`)
      expect(deleted.data).toEqual({ count: 1 })
      expect(await getOrderId()).toBeNull()
    })

    it('moves records of other parents, unless `find` leaves them out', async () => {
      const note = await Note.query().insertAndFetch({
        text: 'Theirs',
        orderId: second.id
      })
      const url = `orders/${first.id}/order-notes`
      const restricted = createOrdersRequest({
        orderNotes: {
          find: { where: { text: 'Mine' } },
          actions: { post: true }
        }
      })
      const refused = await restricted('POST', url, { id: note.id })
      expect([refused.status, (await note.$query()).orderId]).toEqual([
        404,
        second.id
      ])
      const request = createOrdersRequest({
        orderNotes: { actions: { post: true } }
      })
      expect((await request('POST', url, { id: note.id })).status).toBe(201)
      expect((await note.$query()).orderId).toBe(first.id)
    })

    it('links records by their own id property', async () => {
      const request = createOrdersRequest({ badges: { actions } })
      await Badge.query().insert({ code: 'gold' })
      const url = `orders/${first.id}/badges`
      const { status, data } = await request('POST', url, { code: 'gold' })
      expect([status, data]).toEqual([
        201,
        { code: 'gold', orderId: first.id }
      ])
      expect((await Badge.query().findById('gold'))!.orderId).toBe(first.id)
    })

    it('stores the extra columns of join tables', async () => {
      const request = createOrdersRequest({ tags: { actions } })
      const { id } = await Tag.query().insertAndFetch({ name: 'Tag' })
      const url = `orders/${first.id}/tags`
      const { data } = await request('POST', url, { id, rank: 3 })
      expect(data).toEqual({ id, name: 'Tag', rank: 3 })
      expect((await request('GET', `orders/${second.id}/tags`)).data).toEqual(
        []
      )
    })

    it('refuses to link without an existing record', async () => {
      const request = createOrdersRequest({ orderNotes: { actions } })
      const url = `orders/${first.id}/order-notes`
      expect((await request('POST', url, { id: 999 })).status).toBe(404)
      expect((await request('POST', url, { text: 'New' })).status).toBe(400)
      expect(await Note.query()).toEqual([])
    })
  })

  describe('with `authorize`', () => {
    const getStatuses = async (
      roles: string[] | undefined,
      relation: Partial<RelationDefinition> = {}
    ) => {
      const request = createOrdersRequest(
        { lines: { actions, ...relation } },
        {
          authorize: 'nobody',
          actions: {
            'get :id': { authorize: ['sales', 'admin'] },
            'patch :id': { authorize: 'admin' }
          }
        },
        roles
      )
      const url = `orders/${first.id}/lines`
      return [
        (await request('GET', url)).status,
        (await request('POST', url, { title: 'New' })).status
      ]
    }

    it('needs the authorization of the parent', async () => {
      expect(await getStatuses(undefined)).toEqual([401, 401])
      expect(await getStatuses(['other'])).toEqual([403, 403])
      expect(await getStatuses(['sales'])).toEqual([200, 403])
      expect(await getStatuses(['admin'])).toEqual([200, 201])
    })

    it('replaces that of `patch :id` with its own', async () => {
      const relation = {
        actions: { get: true, post: { authorize: 'sales' } }
      } as const
      expect(await getStatuses(['sales'], relation)).toEqual([200, 201])
      expect(await getStatuses(['admin'], relation)).toEqual([200, 403])
      // It still needs the one of `get :id`:
      expect(await getStatuses(['other'], { authorize: 'other' })).toEqual([
        403,
        403
      ])
    })

    it('authorizes actions that the parent does not route', async () => {
      const request = createOrdersRequest(
        { lines: { actions } },
        { authorize: 'admin', actions: { get: true } },
        ['sales']
      )
      expect((await request('GET', `orders/${first.id}/lines`)).status).toBe(
        403
      )
    })

    it('passes the ids of their own records to functions', async () => {
      const ids: Record<string, unknown>[] = []
      const request = createOrdersRequest(
        {
          lines: {
            actions: {
              'get :id': {
                authorize({ params }) {
                  ids.push({ line: params.id })
                  return true
                }
              }
            }
          }
        },
        {
          authorize({ params }) {
            ids.push({ order: params.id })
            return params.id === `${first.id}`
          }
        }
      )
      const getStatus = async (order: Order, { id }: Line) =>
        (await request('GET', `orders/${order.id}/lines/${id}`)).status
      expect(await getStatus(second, otherLine)).toBe(401)
      ids.length = 0
      expect(await getStatus(first, line)).toBe(200)
      expect(ids).toEqual([{ order: `${first.id}` }, { line: `${line.id}` }])
    })

    it('gives the functions of the parent its id and record', async () => {
      const request = createOrdersRequest(
        { lines: { actions: { get: true } } },
        {
          actions: { get: true },
          async authorize({
            id,
            fetchRecord
          }: RequestContext<any, any, ModelVariables>) {
            return id === first.id && (await fetchRecord()).name === 'Open 1'
          }
        },
        ['sales']
      )
      const getStatus = async ({ id }: Order) =>
        (await request('GET', `orders/${id}/lines`)).status
      expect(await getStatus(first)).toBe(200)
      expect(await getStatus(second)).toBe(403)
    })

    it('fetches that record with the context of the parent', async () => {
      const request = createOrdersRequest(
        { lines: { actions: { get: true } } },
        {
          actions: { get: true },
          find: ({ params }: RequestContext) => ({
            where: { id: Number(params.id) }
          }),
          authorize: async ({
            fetchRecord
          }: RequestContext<any, any, ModelVariables>) => (
            (await fetchRecord()).name === 'Open 1'
          )
        },
        ['sales']
      )
      expect((await request('GET', `orders/${first.id}/lines`)).status).toBe(
        200
      )
    })

    it('needs a setting for each action', () => {
      expect(() =>
        createOrdersRequest(
          { lines: { actions: { get: true, post: true } } },
          {
            authorize: undefined,
            actions: { 'get :id': { authorize: true } }
          }
        )
      ).toThrow(
        `Invalid actions without \`authorize\`: 'post' in 'orders/:parentId/lines'.`
      )
    })
  })

  it('finds parents by their id, within `where` of their `find`', async () => {
    const request = createOrdersRequest(
      { lines: { actions } },
      {
        find: {
          with: { lines: {} },
          where: { name: { like: 'Open%' } },
          modify: query => query.select('Order.name')
        }
      }
    )
    const selects = await collectSelects(app.adapter, async () => {
      const { data } = await request('GET', `orders/${first.id}/lines`)
      expect(data).toHaveLength(1)
    })
    // The parent, then the list (without eager-loading `with` or `modify`):
    expect(selects).toHaveLength(2)
    expect(selects[0]).toMatch(/^select "Order"\."id" from "Order" where /)
    expect(selects[1]).toMatch(/ from "Line" /)
  })

  it('does not run `find.modify` in existence checks or actions with their own shape', async () => {
    const request = createOrdersRequest(
      {},
      {
        find: {
          where: { name: { like: 'Open%' } },
          with: { lines: true },
          modify(query) {
            query.runAfter(result => {
              for (const record of asArray(result)) {
                if (record && typeof record === 'object') {
                  record.lineCount = record.lines.length
                }
              }
              return result
            })
          }
        },
        actions: {
          ...actions,
          'post :id/check': ({ id }) => ({ id }),
          'get names': defineListAction({ properties: { name: true } })
        }
      }
    )

    const created = await request('POST', 'orders', { name: 'Open Created' })
    expect(created.status).toBe(201)
    expect(created.data.lineCount).toBe(0)

    const loaded = await request('GET', `orders/${first.id}`)
    expect(loaded.status).toBe(200)
    expect(loaded.data.lineCount).toBe(1)

    const patched = await request('PATCH', `orders/${first.id}`, {
      name: 'Open 1 updated'
    })
    expect(patched.status).toBe(200)
    expect(patched.data.lineCount).toBe(1)

    const checked = await request('POST', `orders/${first.id}/check`)
    expect(checked.status).toBe(200)
    expect(checked.data).toEqual({ id: first.id })

    // Own shape replaces `find.modify`, so `runAfter` does not read missing
    // `lines`:
    const names = await request('GET', 'orders/names')
    expect(names.status).toBe(200)
    expect(names.data.map(({ name }: Order) => name)).toContain('Open Created')

    const deleted = await request('DELETE', `orders/${created.data.id}`)
    expect(deleted.status).toBe(200)
    expect(deleted.data).toEqual({ count: 1 })
  })

  it('routes `controllers` on the top-level definition only, not on relation definitions', async () => {
    const request = createOrdersRequest(
      {
        lines: {
          actions: { get: true },
          controllers: [
            defineController({
              path: 'nested',
              authorize: true,
              actions: { get: () => ({ nested: true }) }
            })
          ]
        }
      },
      {
        controllers: [
          defineController({
            path: 'extra',
            authorize: true,
            actions: { get: () => ({ extra: true }) }
          })
        ]
      }
    )
    expect((await request('GET', 'orders/extra')).data).toEqual({ extra: true })
    expect(
      (await request('GET', `orders/${first.id}/lines/nested`)).status
    ).toBe(
      404
    )
  })

  it('only finds parents that `find` of the parent finds', async () => {
    const request = createOrdersRequest(
      { lines: { actions } },
      { find: { where: { name: { like: 'Open%' } } } }
    )
    const url = `orders/${first.id}/lines`
    expect((await request('GET', url)).status).toBe(200)
    await first.$query().patch({ name: 'Closed' })
    expect((await request('GET', url)).status).toBe(404)
  })

  it('gives `authorize` the records of the parent and the relation', async () => {
    const hasName =
      (name: string) =>
      async ({ fetchRecord }: RequestContext<any, any, ModelVariables>) => {
        const record = await fetchRecord()
        return (record.name ?? record.title) === name
      }
    const request = createOrdersRequest(
      { lines: { actions: { 'get': true, 'get :id': hasNameAction('One') } } },
      { actions: { 'get :id': { authorize: hasName('Open 1') } } },
      []
    )
    function hasNameAction(name: string) {
      return { authorize: hasName(name) }
    }
    expect((await request('GET', `orders/${first.id}/lines`)).status).toBe(200)
    expect((await request('GET', `orders/${second.id}/lines`)).status).toBe(403)
    const url = `orders/${first.id}/lines/${line.id}`
    expect((await request('GET', url)).status).toBe(200)
    await line.$query().patch({ title: 'Other' })
    expect((await request('GET', url)).status).toBe(403)
    // The lines of other orders aren't found:
    expect(
      (await request('GET', `orders/${first.id}/lines/${otherLine.id}`)).status
    ).toBe(404)
  })

  it('resolves the ids of parents through `resolveId`', async () => {
    // Users only reach their own order, whatever id they send:
    const request = createOrdersRequest(
      { lines: { actions: { get: true } } },
      {
        resolveId: () => first.id,
        authorize: ({ id }) => id === first.id
      }
    )
    for (const id of ['own', second.id]) {
      const { status, data } = await request('GET', `orders/${id}/lines`)
      expect(status).toBe(200)
      expect(data.map(({ title }: Line) => title)).toEqual(['One'])
    }
  })

  it('responds with 401 if `resolveId` finds no parent', async () => {
    const request = createOrdersRequest(
      { lines: { actions: { get: true } } },
      { resolveId: ({ user }) => user?.id, authorize: ({ user }) => !!user }
    )
    expect((await request('GET', 'orders/own/lines')).status).toBe(401)
  })

  it('applies `find` to the versions of records', async () => {
    const request = createOrdersRequest({
      lines: {
        find: { where: { title: 'Other' } },
        actions: { 'get :id': true }
      }
    })
    const url = `orders/${first.id}/lines/${line.id}`
    expect((await request('GET', url)).status).toBe(404)
    expect((await request('GET', `${url}/record-version`)).status).toBe(404)
  })

  it('only changes the records of parents that `find` finds', async () => {
    const request = createOrdersRequest(
      { lines: { actions } },
      { find: { where: { name: 'Closed' } } }
    )
    const url = `orders/${first.id}/lines`
    for (const [method, path, body] of [
      ['GET', url],
      ['POST', url, { title: 'New' }],
      ['PATCH', `${url}/${line.id}`, { title: 'Changed' }],
      ['DELETE', `${url}/${line.id}`]
    ] as const) {
      expect((await request(method, path, body)).status).toBe(404)
    }
    expect(await Line.query().where('orderId', first.id)).toMatchObject([
      { title: 'One' }
    ])
  })

  it('gives `authorize` of the relation the id of the parent', async () => {
    const parentIds: unknown[] = []
    const request = createOrdersRequest({
      lines: {
        actions: {
          get: {
            authorize({ parentId }) {
              parentIds.push(parentId)
              return true
            }
          }
        }
      }
    })
    expect((await request('GET', `orders/${first.id}/lines`)).status).toBe(200)
    expect(parentIds).toEqual([first.id])
  })

  it("checks the parent's `find` before `authorize` fetches a child record", async () => {
    const titles: string[] = []
    const findParams: unknown[] = []
    let allow = false
    const request = createOrdersRequest(
      {
        lines: {
          actions: {
            'get :id': {
              authorize: async ({ fetchRecord }) => {
                titles.push((await fetchRecord()).title)
                return allow
              }
            }
          }
        }
      },
      {
        find: ({ params }) => {
          findParams.push(params.id)
          return { where: { name: 'Open 1' } }
        }
      },
      ['editor']
    )
    expect(
      (await request('GET', `orders/${second.id}/lines/${otherLine.id}`)).status
    ).toBe(404)
    expect(titles).toEqual([])
    expect(findParams).toEqual([`${second.id}`])
    allow = true
    expect(
      (await request('GET', `orders/${first.id}/lines/${line.id}`)).status
    ).toBe(200)
    expect(titles).toEqual(['One'])
    expect(findParams).toEqual([`${second.id}`, `${first.id}`])
  })

  it('finds its records through its own `find`', async () => {
    const titles: Find = { properties: { id: true, title: true } }
    const getKeys = async (relation: Partial<RelationDefinition> = {}) => {
      const request = createOrdersRequest(
        { lines: { actions, ...relation } },
        { find: { properties: { id: true, name: true } } }
      )
      const { data } = await request('GET', `orders/${first.id}/lines`)
      return Object.keys(data[0]).sort()
    }
    // Not through the one of the parent:
    expect(await getKeys()).toEqual([
      'createdAt',
      'id',
      'orderId',
      'title',
      'updatedAt'
    ])
    expect(await getKeys({ find: titles })).toEqual(['id', 'title'])
  })

  it('gives custom actions queries of the records of the parent', async () => {
    const request = createOrdersRequest({
      lines: {
        find: { properties: { id: true, title: true } },
        actions: { 'get all': ({ createQuery }) => createQuery() }
      }
    })
    const { data } = await request('GET', `orders/${first.id}/lines/all`)
    expect(data).toEqual([{ id: line.id, title: 'One' }])
  })

  it('gives custom actions the ids and the record', async () => {
    const request = createOrdersRequest({
      lines: {
        mixins: [
          defineMixin({
            actions: {
              'get :id/ids': async ({ id, parentId, fetchRecord }) => ({
                id,
                parentId,
                title: (await fetchRecord()).title
              })
            }
          })
        ],
        actions: { 'get parent': ({ parentId }) => ({ parentId }) }
      }
    })
    const url = `orders/${first.id}/lines`
    expect((await request('GET', `${url}/parent`)).data).toEqual({
      parentId: first.id
    })
    expect((await request('GET', `${url}/${line.id}/ids`)).data).toEqual({
      id: line.id,
      parentId: first.id,
      title: 'One'
    })
    const { status } = await request('GET', `${url}/${otherLine.id}/ids`)
    expect(status).toBe(404)
  })

  it('checks the versions of the records', async () => {
    const request = createOrdersRequest({ lines: { actions } }, { delta: true })
    const url = `orders/${first.id}/lines`
    const { headers } = await request('GET', `${url}/${line.id}`)
    const version = { [versionHeader]: headers.get(versionHeader)! }
    expect(headers.get('Dito-Record-Graph')).toBe('{}')
    const body = { '#delta': true, 'title': 'Changed' }
    const send = async () =>
      (await request('PATCH', `${url}/${line.id}`, body, version)).status
    expect(await send()).toBe(200)
    expect(await send()).toBe(412)
    for (const [id, status] of [
      [line.id, 204],
      [otherLine.id, 404]
    ]) {
      const path = `${url}/${id}/record-version`
      expect((await request('GET', path)).status).toBe(status)
    }
  })

  it("needs the authorization of the parent's `get :id`", () => {
    expect(() =>
      createOrdersRequest(
        { lines: { authorize: true, actions } },
        { authorize: undefined, actions: { get: { authorize: true } } }
      )
    ).toThrow(
      `Unable to authorize the relation 'lines' in 'orders' without ` +
      "`authorize` of its 'get :id'."
    )
  })

  it('uses the settings of the mixins of the parent', async () => {
    const request = createOrdersRequest(
      { lines: { actions } },
      {
        authorize: undefined,
        mixins: [{ authorize: 'admin' }],
        actions: { get: true }
      },
      ['sales']
    )
    expect((await request('GET', `orders/${first.id}/lines`)).status).toBe(403)
  })

  it('refuses relations before the setup of the app', () => {
    class Draft extends Model {}
    expect(() =>
      defineModelController({
        model: Draft,
        path: 'drafts',
        authorize: true,
        relations: { lines: { actions } }
      })
    ).toThrow(
      `Unable to define the relations of 'drafts' before the setup of the app.`
    )
  })

  it.each([
    ['unknown', `Unknown relation: 'unknown' in 'orders'.`],
    [
      'note',
      `Unsupported relation: 'note' in 'orders' holds a single record.`
    ]
  ])('refuses the relation `%s`', (name, message) => {
    expect(() => createOrdersRequest({ [name]: { actions } })).toThrow(message)
  })

  it('keeps relation paths unnormalized with `normalizePaths: false`', async () => {
    const request = createRequest(
      [
        defineModelController({
          model: Order,
          path: 'orders',
          authorize: true,
          actions: { 'get :id': true },
          relations: { orderNotes: { actions } }
        })
      ],
      { normalizePaths: false }
    )
    expect(
      (await request('GET', `orders/${first.id}/orderNotes`)).status
    ).toBe(200)
    expect(
      (await request('GET', `orders/${first.id}/order-notes`)).status
    ).toBe(404)
  })
})
