import { z } from 'zod'
import { HttpError, type RequestContext } from '../index.ts'
import {
  checkBodyObject,
  checkDelta,
  checkRangeMaxRows,
  checkUnboundedMaxRows,
  checkUserChanges,
  checkVersion,
  createControlPropError,
  createRequestContext,
  deltaProp,
  defineFilter,
  defineListAction,
  formatVersion,
  getCheckedVersion,
  getListOptions,
  getNextVersion,
  getRecordVersion,
  getRelationGraph,
  hasFilter,
  isRecordAction,
  isRecordWrite,
  mergeShapes,
  nextTimestampVersion,
  parseDateRangeFilter,
  parseFilters,
  parseListParams,
  parseTextFilter,
  resolveFind,
  resolveShape,
  versionHeader
} from '../internal.ts'

describe('shared controller helpers', () => {
  describe('shapes', () => {
    interface TestShape {
      properties?: Record<string, boolean>
      where?: Record<string, any>
      query?: () => string
    }

    it('resolves named and function shapes and rejects unknown names', () => {
      const shapes: Record<string, TestShape | (() => TestShape)> = {
        published: { where: { published: true } },
        recent: () => ({ where: { recent: true } })
      }
      expect(resolveShape('Book', shapes, 'published')).toEqual({
        where: { published: true }
      })
      expect(resolveShape('Book', shapes, 'recent')).toEqual({
        where: { recent: true }
      })
      expect(() => resolveShape('Book', shapes, 'missing')).toThrow(
        `Unknown shape of the model 'Book': 'missing'.`
      )
      expect(() => resolveShape('Book', shapes, 'toString')).toThrow(
        `Unknown shape of the model 'Book': 'toString'.`
      )
      const ctx = { user: { id: 1 } } as unknown as RequestContext
      expect(
        resolveFind('Book', shapes, c => (c.user ? 'published' : 'recent'), ctx)
      ).toEqual({ where: { published: true } })
      expect(hasFilter({ where: { a: 1 } })).toBe(true)
      expect(hasFilter({ query: () => {} })).toBe(true)
      expect(hasFilter({ properties: { id: true } } as any)).toBe(false)
    })

    it('merges where with AND and preserves first.query unless second defines one', () => {
      const firstQuery = () => 'first'
      const secondQuery = () => 'second'
      const first: TestShape = { where: { a: 1 }, query: firstQuery }
      const second: TestShape = { properties: { id: true }, where: { b: 2 } }
      expect(mergeShapes(first, second)).toEqual({
        properties: { id: true },
        where: { AND: [{ a: 1 }, { b: 2 }] },
        query: firstQuery
      })
      expect(mergeShapes(first, { query: secondQuery })).toEqual({
        where: { a: 1 },
        query: secondQuery
      })
      expect(mergeShapes(first)).toBe(first)
      const plain: TestShape = { properties: { id: true } }
      expect(mergeShapes<TestShape>({}, plain)).toBe(plain)
    })
  })

  describe('lists and filters', () => {
    const createContext = (
      query: Record<string, string[]>,
      ownQuery: Record<string, unknown> = {}
    ) =>
      createRequestContext({
        req: {
          param: () => ({}),
          queries: () => query,
          valid: () => ownQuery
        },
        var: {}
      } as any)

    it('parses range, list order (including duplicates and order[]), filters, and rejects invalid params as 400 HttpError', async () => {
      const parsed = parseListParams(
        createContext(
          {
            'filter': ['since:2000'],
            'filter[]': ['!archived:true'],
            'range': ['0,9'],
            'order': ['title', 'year desc last', 'title desc'],
            'own': ['1']
          },
          { own: '1' }
        ),
        prop => ['title', 'year'].includes(prop)
      )
      expect(parsed).toEqual({
        filterValues: ['since:2000', '!archived:true'],
        range: [0, 9],
        orderBy: [
          ['title', 'asc'],
          ['year', 'desc last'],
          ['title', 'desc']
        ]
      })

      expect(
        parseListParams(
          createContext({ 'order[]': ['year asc', 'year desc'] }),
          prop => prop === 'year'
        ).orderBy
      ).toEqual([
        ['year', 'asc'],
        ['year', 'desc']
      ])

      expect(
        parseListParams(createContext({ order: [''], range: [''] }), () => true)
      ).toEqual({ filterValues: [], orderBy: undefined, range: undefined })

      const expectHttp400 = (fn: () => unknown, message: string) => {
        let caught: unknown
        try {
          fn()
        } catch (error) {
          caught = error
        }
        expect(caught).toBeInstanceOf(HttpError)
        expect((caught as HttpError).status).toBe(400)
        expect((caught as HttpError).message).toBe(message)
      }

      expectHttp400(
        () => parseListParams(createContext({ foo: ['1'] }), () => true),
        `Query parameter 'foo' is not allowed.`
      )
      expectHttp400(
        () => parseListParams(createContext({ range: ['5,2'] }), () => true),
        'Invalid range: [5, 2].'
      )
      expectHttp400(
        () => parseListParams(createContext({ range: [','] }), () => true),
        'Invalid range: [NaN, NaN].'
      )
      expectHttp400(
        () =>
          parseListParams(createContext({ order: ['year up'] }), () => true),
        `Invalid order direction: 'up'.`
      )
      expectHttp400(
        () =>
          parseListParams(
            createContext({ order: ['year asc first extra'] }),
            () => true
          ),
        `Invalid nulls order: 'first extra'.`
      )
      expectHttp400(
        () =>
          parseListParams(
            createContext({ order: ['secret asc'] }),
            prop => prop === 'year'
          ),
        `Invalid order property: 'secret'.`
      )
      expectHttp400(
        () => checkRangeMaxRows([0, 10], 10),
        'Unable to list more than 10 rows.'
      )
      expectHttp400(
        () =>
          parseListParams(
            createContext({ 'range': ['0,9999'], 'range[]': ['0,2'] }),
            () => true,
            10
          ),
        'Unable to list more than 10 rows.'
      )
      expectHttp400(
        () => checkUnboundedMaxRows(11, 10),
        'Unable to list more than 10 rows without a `range`.'
      )
      expect(getListOptions('published')).toEqual({ find: 'published' })
      expect(getListOptions({ maxRows: 5 })).toEqual({ maxRows: 5 })
      const fetchRecords = vi.fn(async (options?: unknown) => options)
      expect(
        await defineListAction({ maxRows: 5 })({ fetchRecords } as any)
      ).toEqual({ maxRows: 5 })
    })

    it('parses filter names matching [^:]+, preserves full Zod issues in FilterValidation, and formats text/date filters', async () => {
      const filters = {
        'created-at': defineFilter({
          schema: z.number().min(10),
          where: ({ value }) => ({ since: value })
        }),
        'tag': z.array(z.string())
      }
      const context = createContext({})
      const parsed = await parseFilters({
        context,
        filters,
        values: ['!created-at:2020', 'tag:["a","b"]'],
        createPropertyCondition: (name, value) => ({ [name]: value })
      })
      expect(parsed).toEqual([
        { condition: { since: 2020 }, negate: true },
        { condition: { tag: ['a', 'b'] }, negate: false }
      ])

      await expect(
        parseFilters({
          context,
          filters,
          values: ['missing-colon'],
          createPropertyCondition: () => undefined
        })
      ).rejects.toThrow(`Invalid filter: 'missing-colon'.`)

      await expect(
        parseFilters({
          context,
          filters,
          values: ['created-at:"unclosed'],
          createPropertyCondition: () => undefined
        })
      ).rejects.toThrow(`Invalid filter: 'created-at:"unclosed'.`)

      await expect(
        parseFilters({
          context,
          filters,
          values: ['toString:1'],
          createPropertyCondition: () => undefined
        })
      ).rejects.toThrow(`Unknown filter: 'toString'.`)

      const validationErr = await parseFilters({
        context,
        filters,
        values: ['created-at:5'],
        createPropertyCondition: () => undefined
      }).catch(error => error)
      expect(validationErr).toBeInstanceOf(HttpError)
      expect(validationErr.type).toBe('FilterValidation')
      expect(validationErr.errors['created-at'][0]).toMatchObject({
        keyword: 'too_small'
      })

      expect(parseTextFilter('a%b_c\\d')).toBe('%a\\%b\\_c\\\\d%')
      expect(parseTextFilter(['starts-with', 'foo'])).toBe('foo%')
      expect(parseTextFilter(['ends-with', 'foo'])).toBe('%foo')
      expect(parseTextFilter(['equals', 'foo'])).toBe('foo')
      expect(parseTextFilter('')).toBeUndefined()

      expect(
        parseDateRangeFilter([
          '2026-01-01T00:00:00Z',
          '2026-02-01T00:00:00Z'
        ])
      ).toEqual({
        from: new Date('2026-01-01T00:00:00Z'),
        to: new Date('2026-02-01T00:00:00Z')
      })
      expect(parseDateRangeFilter(['', ''])).toBeUndefined()
    })
  })

  describe('delta, version, userChanges and action helpers', () => {
    it('validates #delta control properties and builds relation graphs', () => {
      const reqWithVersion = {
        header: (h: string) => (h === versionHeader ? '1' : undefined)
      }
      const reqWithoutVersion = { header: () => undefined }
      expect(() =>
        checkDelta(
          { data: { [deltaProp]: true }, req: reqWithVersion as any },
          true
        )
      ).not.toThrow()
      expect(() =>
        checkDelta(
          { data: { [deltaProp]: true }, req: reqWithVersion as any },
          false
        )
      ).toThrow(`Unsupported graph control property '#delta'.`)
      expect(() =>
        checkDelta(
          { data: { [deltaProp]: true }, req: reqWithoutVersion as any },
          true
        )
      ).toThrow(
        `Deltas require the version of the record in '${versionHeader}'.`
      )
      expect(createControlPropError('#removed', ['editions', 0]).message).toBe(
        `Unsupported graph control property '#removed' at 'editions/0'.`
      )
      expect(
        getRelationGraph(
          { id: 1, items: [{ id: 2, notes: [{ id: 3 }] }] },
          (_record, model) =>
            model === 'Order'
              ? [['items', 'Item']]
              : model === 'Item'
                ? [['notes', 'Note']]
                : [],
          'Order'
        )
      ).toEqual({ items: { notes: {} } })
      expect(
        getRelationGraph({ id: 1, tags: [{ id: 2 }] }, item =>
          'tags' in item ? ['tags'] : []
        )
      ).toEqual({ tags: {} })
    })

    it('checks versions with 412, advances timestamp versions monotonically, and backfills missing record versions', async () => {
      const raw = new Request('http://localhost/items/1')
      const req = {
        raw,
        header: (h: string) => (h === versionHeader ? '1' : undefined)
      } as any
      await checkVersion({ req }, async () => 1)
      expect(getCheckedVersion({ req })).toBe(1)
      expect(
        getNextVersion({ req }, { property: 'version', isInteger: true })
      ).toEqual({ version: 2 })

      await expect(checkVersion({ req }, async () => 2)).rejects.toMatchObject({
        status: 412
      })

      const future = new Date(Date.now() + 10_000)
      const next = nextTimestampVersion(future) as Date
      expect(next.getTime()).toBe(future.getTime() + 1)

      const record: Record<string, any> = { id: 1, version: undefined }
      expect(
        await getRecordVersion(
          record,
          { property: 'version', isInteger: true },
          async () => 7
        )
      ).toBe('7')
      expect(record.version).toBe(7)

      const omitted: Record<string, any> = { id: 1 }
      expect(
        await getRecordVersion(
          omitted,
          { property: 'version', isInteger: true },
          async () => 8
        )
      ).toBe('8')
      expect('version' in omitted).toBe(false)
      expect(formatVersion(null)).toBe('null')
    })

    it('guards checkUserChanges relation lookups with Object.hasOwn() and checks action/body helpers', async () => {
      const confirm = vi.fn(async () => {})
      const config = {
        isLoginModel: (model: string) => model === 'Editor',
        getModel: (model: string) => ({
          userSettings:
            model === 'Editor'
              ? { username: 'username', propertyChanges: [] }
              : undefined,
          properties: { username: {} },
          relations:
            model === 'Desk'
              ? [
                  {
                    name: 'editor',
                    model: 'Editor',
                    owned: true,
                    getId: (r: any) => r.id
                  }
                ]
              : []
        }),
        readProperties: async () => ({ username: 'ada' })
      }
      // Inherited relation property on prototype must not be traversed:
      const data = Object.create({
        editor: { id: 1, password: 'new-password' }
      })
      await checkUserChanges(
        'Desk',
        1,
        data,
        { checkConfirmedAccess: confirm },
        config,
        true
      )
      expect(confirm).not.toHaveBeenCalled()

      // Own relation property changing username triggers confirmed access:
      await checkUserChanges(
        'Desk',
        1,
        { editor: { id: 1, username: 'bob' } },
        { checkConfirmedAccess: confirm },
        config,
        true
      )
      expect(confirm).toHaveBeenCalledTimes(1)

      expect(isRecordAction('get :id')).toBe(true)
      expect(isRecordAction('get')).toBe(false)
      expect(isRecordWrite('patch :id')).toBe(true)
      expect(isRecordWrite('get :id')).toBe(false)
      expect(() => checkBodyObject([])).toThrow()
    })
  })
})
