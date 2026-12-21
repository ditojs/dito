import { Application } from '@ditojs/app'
import {
  createObjectionAdapter,
  Model,
  type ModelProperties,
  type ModelShapes
} from './index.ts'
import { applyShape, mergeShapes, type Shape } from './shapes.ts'
import {
  createTestApp,
  createTestDatabase,
  destroyTestApp
} from './test/createTestApp.ts'

class Author extends Model {
  static override properties: ModelProperties = {
    name: { type: 'string', required: true },
    email: { type: 'string', hidden: true }
  }

  static override relations: any = {
    books: { relation: 'hasMany', from: 'Author.id', to: 'Book.authorId' }
  }

  static override shapes: ModelShapes = {
    names: { properties: { name: true } }
  }
}

let earliestYear = 1843

class Book extends Model {
  static override properties: ModelProperties = {
    title: { type: 'string', required: true },
    year: { type: 'integer', nullable: true },
    authorId: { type: 'integer', foreign: true, nullable: true }
  }

  static override relations: any = {
    author: { relation: 'belongsTo', from: 'Book.authorId', to: 'Author.id' },
    tags: {
      relation: 'manyToMany',
      from: 'Book.id',
      to: 'Tag.id',
      through: { from: 'BookTag.bookId', to: 'BookTag.tagId' }
    }
  }

  static override shapes: ModelShapes = {
    titles: { properties: { title: true }, orderBy: { title: 'asc' } },
    withAuthor: {
      properties: { title: true },
      with: { author: 'names' },
      where: { year: 1843 }
    },
    recent: () => ({
      properties: { title: true },
      where: { year: { gte: earliestYear } }
    })
  }
}

class Tag extends Model {
  static override properties: ModelProperties = {
    name: { type: 'string', required: true },
    color: { type: 'string' }
  }
}

class BookTag extends Model {
  static override properties: ModelProperties = {
    bookId: { type: 'integer', foreign: true },
    tagId: { type: 'integer', foreign: true }
  }
}

describe('shapes', () => {
  let app: ReturnType<typeof createTestApp>

  beforeAll(async () => {
    app = createTestApp({ models: { Author, Book, Tag, BookTag } })
    await createTestDatabase(app)
    await Author.query().insertGraph({
      name: 'Ada',
      email: 'ada@example.com',
      books: [
        { title: 'Engines', year: 1843, tags: [{ name: 'old', color: 'red' }] },
        { title: 'Notes', year: 1842, tags: [{ name: 'new', color: 'blue' }] }
      ]
    })
    await Book.query().insert({ title: 'Anonymous' })
  })

  afterAll(() => destroyTestApp(app))

  const find = async (model: typeof Model, shape: Shape | string) =>
    JSON.parse(JSON.stringify(await applyShape(model.query(), shape)))

  const findTitles = async (where: Shape['where']) => {
    const books = await find(Book, { where, orderBy: { title: 'asc' } })
    return books.map((book: any) => book.title)
  }

  it('loads all properties without `properties`, except the hidden ones', async () => {
    expect(await find(Author, {})).toEqual([{ id: 1, name: 'Ada' }])
  })

  it('only loads the named properties and relations', async () => {
    expect(
      await find(Book, {
        properties: { title: true },
        with: {
          author: { properties: { name: true } },
          tags: { properties: { name: true } }
        },
        where: { year: 1843 }
      })
    ).toEqual([
      { title: 'Engines', author: { name: 'Ada' }, tags: [{ name: 'old' }] }
    ])
  })

  it('loads all properties of relations with `true`', async () => {
    expect(
      await find(Book, {
        properties: { title: true },
        with: { author: true },
        where: { year: 1843 }
      })
    ).toEqual([{ title: 'Engines', author: { id: 1, name: 'Ada' } }])
  })

  it('applies the shapes of relations, also nested ones', async () => {
    expect(
      await find(Author, {
        properties: { name: true },
        with: {
          books: {
            properties: { title: true },
            where: { year: { lt: 1843 } },
            with: { tags: { properties: { color: true } } }
          }
        }
      })
    ).toEqual([
      { name: 'Ada', books: [{ title: 'Notes', tags: [{ color: 'blue' }] }] }
    ])
  })

  it('orders records and those of relations', async () => {
    const [author] = await find(Author, {
      with: { books: { properties: { title: true }, orderBy: { year: 'asc' } } }
    })
    expect(author.books).toEqual([{ title: 'Notes' }, { title: 'Engines' }])
    expect(await findTitles({})).toEqual(['Anonymous', 'Engines', 'Notes'])
  })

  it.each<[Shape['where'], string[]]>([
    [{ year: 1843 }, ['Engines']],
    [{ year: { eq: 1843 } }, ['Engines']],
    [{ year: { ne: 1843 } }, ['Notes']],
    [{ year: { gt: 1842 } }, ['Engines']],
    [{ year: { gte: 1842, lte: 1842 } }, ['Notes']],
    [{ year: { lt: 1843 } }, ['Notes']],
    [{ year: { in: [1842, 1843] } }, ['Engines', 'Notes']],
    [{ year: { notIn: [1842] } }, ['Engines']],
    [{ title: { like: 'No%' } }, ['Notes']],
    [{ title: { notLike: 'No%' } }, ['Anonymous', 'Engines']],
    [{ title: { ilike: 'no%' } }, ['Notes']],
    [{ title: { notIlike: 'no%' } }, ['Anonymous', 'Engines']],
    [{ year: { isNull: true } }, ['Anonymous']],
    [{ year: { isNotNull: true } }, ['Engines', 'Notes']],
    [{ year: 1843, title: 'Notes' }, []],
    [{ OR: [{ year: 1843 }, { title: 'Notes' }] }, ['Engines', 'Notes']],
    [{ OR: [] }, []],
    [{ AND: [{ year: { gt: 1800 } }, { title: 'Notes' }] }, ['Notes']],
    [{ NOT: { year: 1843 } }, ['Notes']],
    [{ NOT: {} }, []],
    [{ NOT: [] as any }, []],
    [
      { title: { ne: 'Notes' }, OR: [{ year: 1842 }, { year: 1843 }] },
      ['Engines']
    ]
  ])('finds the records of %j', async (where, titles) => {
    expect(await findTitles(where)).toEqual(titles)
  })

  it('hands over the query for the rest, after the data', async () => {
    expect(
      await find(Book, {
        properties: { title: true },
        where: { year: { isNull: true } },
        query: query => query.select(Book.raw('upper(title) as loud'))
      })
    ).toEqual([{ title: 'Anonymous', loud: 'ANONYMOUS' }])
  })

  it.each<[any, string]>([
    [{ limit: 1 }, `Unsupported key in the shape of a query: 'limit'.`],
    [
      { columns: { title: true } },
      `Unsupported key in the shape of a query: 'columns'.`
    ],
    [
      { properties: { title: false } },
      "Unsupported value of the property 'title': only `true`."
    ],
    [{ with: { author: false } }, `Invalid shape of the relation 'author'.`],
    [
      { where: { year: undefined } },
      `Invalid value to compare 'year' with: undefined. ` +
      'Use `isNull` for records without a value.'
    ],
    [
      { where: { year: { gt: null } } },
      `Invalid value to compare 'year' with: null. ` +
      'Use `isNull` for records without a value.'
    ],
    [
      { where: { year: [1842] } },
      "Invalid value to compare 'year' with: use `in`."
    ],
    [
      { where: { year: { between: [1, 2] } } },
      `Unsupported condition on 'year': 'between'.`
    ],
    [
      { where: { year: { isNull: false } } },
      `Unsupported condition on 'year': 'isNull'.`
    ]
  ])('rejects the shape %j', (shape, message) => {
    expect(() => applyShape(Book.query(), shape)).toThrow(message)
  })

  describe('find()', () => {
    const toJson = async (query: PromiseLike<unknown>) =>
      JSON.parse(JSON.stringify(await query))

    it('applies the shape to the query, which chains', async () => {
      const { id } = (await Book.query().findOne('title', 'Engines'))!
      expect(
        await toJson(
          Book.query()
            .find({ properties: { title: true } })
            .findById(id)
        )
      ).toEqual({ title: 'Engines' })
      expect(
        await Book.query()
          .find({ where: { year: 1842 } })
          .findById(id)
      ).toBeUndefined()
    })

    it('applies the shape to related queries', async () => {
      const author = (await Author.query().findOne('name', 'Ada'))!
      expect(
        await toJson(
          author.$relatedQuery('books').find({
            properties: { title: true },
            orderBy: { year: 'asc' }
          })
        )
      ).toEqual([{ title: 'Notes' }, { title: 'Engines' }])
    })

    it('applies the shape to writes', async () => {
      expect(
        await Book.query()
          .find({ where: { year: 1843 } })
          .patch({ title: 'Engines' })
      ).toBe(1)
      expect(
        await Book.query()
          .find({ where: { title: 'Nothing' } })
          .patch({ title: 'Engines' })
      ).toBe(0)
    })

    it('adds up the shapes of several calls', async () => {
      expect(
        await toJson(
          Book.query()
            .find({
              properties: { title: true },
              where: { year: { gt: 1800 } }
            })
            .find({ where: { year: { lt: 1843 } } })
            .find({ with: { author: { properties: { name: true } } } })
        )
      ).toEqual([{ title: 'Notes', author: { name: 'Ada' } }])
    })

    it('is a shortcut of models', async () => {
      expect(
        await toJson(
          Book.find({
            properties: { title: true },
            where: { year: { isNotNull: true } },
            orderBy: { year: 'asc' }
          })
        )
      ).toEqual([{ title: 'Notes' }, { title: 'Engines' }])
    })
  })

  describe('named shapes', () => {
    it('finds with the shape that the model names', async () => {
      expect(await find(Book, 'titles')).toEqual([
        { title: 'Anonymous' },
        { title: 'Engines' },
        { title: 'Notes' }
      ])
      expect(JSON.parse(JSON.stringify(await Book.find('titles')))).toEqual(
        await find(Book, 'titles')
      )
    })

    it('loads relations with the shapes that their models name', async () => {
      expect(await find(Book, 'withAuthor')).toEqual([
        { title: 'Engines', author: { name: 'Ada' } }
      ])
    })

    it('calls shapes that are functions on each use', async () => {
      expect(await find(Book, 'recent')).toEqual([{ title: 'Engines' }])
      earliestYear = 1844
      expect(await find(Book, 'recent')).toEqual([])
    })

    it('rejects names that the model does not have', async () => {
      expect(() => applyShape(Book.query(), 'names')).toThrow(
        `Unknown shape of the model 'Book': 'names'.`
      )
      expect(() => applyShape(Book.query(), 'toString')).toThrow(
        `Unknown shape of the model 'Book': 'toString'.`
      )
      await expect(find(Book, { with: { author: 'titles' } })).rejects.toThrow(
        `Unknown shape of the model 'Author': 'titles'.`
      )
    })
  })

  describe('mergeShapes()', () => {
    const first: Shape = {
      properties: { id: true, title: true },
      with: { author: { properties: { name: true } } },
      where: { year: { isNotNull: true } },
      orderBy: { year: 'asc' },
      query: query => query.where('title', 'Notes')
    }

    it('takes the second shape within the conditions of the first', async () => {
      const shape = mergeShapes(first, {
        properties: { title: true },
        with: { tags: { properties: { name: true } } },
        where: { year: { gt: 1842 } }
      })
      expect(shape).toEqual({
        properties: { title: true },
        with: { tags: { properties: { name: true } } },
        where: { AND: [{ year: { isNotNull: true } }, { year: { gt: 1842 } }] }
      })
      expect(await find(Book, shape)).toEqual([
        { title: 'Engines', tags: [{ name: 'old' }] }
      ])
    })

    it('keeps the conditions of the first without ones in the second', () => {
      expect(mergeShapes(first, { properties: { title: true } })).toEqual({
        properties: { title: true },
        where: { year: { isNotNull: true } }
      })
    })

    it('takes the first shape without a second', () => {
      expect(mergeShapes(first)).toBe(first)
    })

    it('takes the second shape without conditions in the first', () => {
      const second: Shape = { properties: { title: true } }
      expect(mergeShapes({ orderBy: { year: 'asc' } }, second)).toBe(second)
    })
  })

  it('translates ilike and notIlike on SQLite', async () => {
    class Note extends Model {
      static properties = { title: { type: 'string' } }
    }
    const sqliteAdapter = createObjectionAdapter({
      knex: {
        client: 'better-sqlite3',
        connection: { filename: ':memory:' },
        useNullAsDefault: true
      },
      models: { Note }
    })
    const sqliteApp = new Application({
      config: { log: { silent: true } },
      adapters: { main: sqliteAdapter }
    })
    await sqliteApp.setup()
    await sqliteAdapter.knex.schema.createTable('Note', table => {
      table.increments('id')
      table.string('title')
    })
    await Note.query().insert([
      { title: 'Notes' },
      { title: 'Engines' }
    ])
    expect(
      (await Note.find({ where: { title: { ilike: 'no%' } } })).map(
        note => note.title
      )
    ).toEqual(['Notes'])
    expect(
      (await Note.find({ where: { title: { notIlike: 'no%' } } })).map(
        note => note.title
      )
    ).toEqual(['Engines'])
    await sqliteAdapter.knex.destroy()
  })
})
