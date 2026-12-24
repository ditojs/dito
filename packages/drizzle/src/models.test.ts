import { sql } from 'drizzle-orm'
import { createDrizzleAdapter } from './adapter.ts'
import { findMany } from './loader.ts'
import { defineModel } from './model.ts'
import {
  Address,
  books,
  ddl,
  Genre,
  genres,
  imprints,
  schema
} from './test/demo-schema.ts'
import type { AnyModel, Row } from './types.ts'
import {
  createTestClient,
  drizzle,
  insertRows,
  type TestClient
} from './test/database.ts'

describe('Drizzle models', () => {
  const setup = (models: Record<string, AnyModel>, client?: TestClient) =>
    createDrizzleAdapter({
      models,
      database: relations => drizzle({ client, relations })
    })

  it('refuses tables without one primary key', () => {
    expect(() => defineModel({ schema, table: 'bookGenres' })).toThrow(
      `Models need one primary key column, unlike the table 'bookGenres'.`
    )
  })

  it('refuses computed properties with both `sql` and `get`', () => {
    expect(() =>
      defineModel({
        schema,
        table: 'genres',
        properties: {
          label: {
            // @ts-expect-error: computed properties have either.
            sql: () => sql<string>`'label'`,
            // @ts-expect-error: computed properties have either.
            get: () => 'label'
          }
        }
      })
    ).toThrow(
      `The property 'label' of the model of the table 'genres' has both ` +
      '`sql` and `get`.'
    )
  })

  it('refuses `nullable` properties of columns that never hold null', () => {
    const define = (rule: { nullable?: boolean; required?: boolean }) =>
      defineModel({ schema, table: 'genres', properties: { name: rule } })

    expect(() => define({ nullable: true })).toThrow(
      `The property 'name' of the model of the table 'genres' is ` +
      '`nullable`, but its column is not.'
    )
    // Values that hooks fill in can still be left out:
    expect(() => define({ required: false })).not.toThrow()
    expect(() => define({ nullable: false })).not.toThrow()
  })

  it('refuses models of other schemas', () => {
    const Other = defineModel({ schema: { genres }, table: 'genres' })
    expect(() => setup({ Address, Other })).toThrow(
      `The model 'Other' is of another schema.`
    )
  })

  it('refuses owned relations that the model does not have', () => {
    const Imprint = defineModel({
      schema,
      table: 'imprints',
      ownedRelations: ['books']
    })
    expect(() => setup({ Imprint })).toThrow(
      `Unknown relation in \`ownedRelations\` of the model 'Imprint': 'books'.`
    )
  })

  it('refuses relations to tables without a model', () => {
    const Imprint = defineModel({
      schema,
      table: 'imprints',
      relations: r => ({
        books: r.many.books({ from: r.imprints.id, to: r.books.imprintId })
      })
    })
    expect(() => setup({ Imprint })).toThrow(
      `The relation 'books' of the model 'Imprint' leads to a table without ` +
      `a model: 'books'.`
    )
  })

  it('refuses relations on several columns', () => {
    const Order = defineModel({
      schema,
      table: 'orders',
      relations: r => ({
        address: r.one.addresses({
          from: [r.orders.billingAddressId, r.orders.id],
          to: [r.addresses.id, r.addresses.customerId]
        })
      })
    })
    expect(() => setup({ Order, Address })).toThrow(
      `Unsupported relation 'address' of the model 'Order': only relations ` +
      'on one column.'
    )
  })

  describe('with relations that have a `where`', () => {
    let client: TestClient

    beforeAll(async () => {
      client = await createTestClient()
      await client.exec(ddl)
    })

    afterAll(async () => {
      await client.close()
    })

    const Book = defineModel({ schema, table: 'books' })

    it('loads only the related records that meet it', async () => {
      const Imprint = defineModel({
        schema,
        table: 'imprints',
        relations: r => ({
          publishedBooks: r.many.books({
            from: r.imprints.id,
            to: r.books.imprintId,
            where: { published: true }
          })
        })
      })
      const { db } = setup({ Imprint, Book, Genre }, client)
      const [imprint] = await insertRows(db, imprints, {
        name: 'Swiss Classics'
      })
      await db.insert(books).values(
        [true, false].map(published => ({
          isbn: `isbn-${published}`,
          name: published ? 'Emma' : 'Draft',
          slug: published ? 'emma' : 'draft',
          revision: [1, 0] as [number, number],
          published,
          imprintId: imprint.id
        }))
      )
      const [row] = (await findMany(db, Imprint, {
        shape: {
          properties: { id: true },
          with: { publishedBooks: { properties: { name: true } } }
        }
      })) as Row[]
      expect(row.publishedBooks).toStrictEqual([{ name: 'Emma' }])
    })

    it('refuses inverse relations of those with a `where`', () => {
      const Imprint = defineModel({
        schema,
        table: 'imprints',
        relations: r => ({
          publishedBooks: r.many.books({
            from: r.imprints.id,
            to: r.books.imprintId,
            where: { published: true },
            alias: 'published'
          })
        })
      })
      const PublishedBook = defineModel({
        schema,
        table: 'books',
        relations: r => ({
          imprint: r.one.imprints({ alias: 'published' })
        })
      })
      expect(() => setup({ Imprint, PublishedBook, Genre })).toThrow(
        `Unsupported relation 'imprint' of the model 'PublishedBook': its ` +
        'inverse has a `where`.'
      )
    })
  })
})
