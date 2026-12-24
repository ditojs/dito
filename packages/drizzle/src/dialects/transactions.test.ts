import { setTimeout as wait } from 'node:timers/promises'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { asc } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { createSQLiteDatabase } from '../test/database.ts'
import type { DrizzleDb } from '../types.ts'
import { getCurrentDatabase, queueTransactions } from './transactions.ts'

const books = sqliteTable('books', {
  id: integer().primaryKey({ autoIncrement: true }),
  name: text().notNull()
})

const ddl = `
CREATE TABLE books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL
);
`

describe('queueTransactions()', () => {
  let database: DrizzleDb
  let close: () => Promise<void>

  beforeEach(async () => {
    const created = await createSQLiteDatabase(ddl)
    database = created.database()
    close = created.close
  })

  afterEach(() => close())

  const insert = (db: DrizzleDb, name: string) =>
    db.insert(books).values({ name })

  const getNames = async () => {
    const rows = await database.select().from(books).orderBy(asc(books.id))
    return rows.map((row: { name: string }) => row.name)
  }

  it('runs parallel transactions one after another', async () => {
    queueTransactions(database)
    await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        database.transaction(async (tx: DrizzleDb) => {
          await tx.select().from(books)
          await wait(1)
          await insert(tx, `${index}`)
        })
      )
    )
    expect(await getNames()).toHaveLength(50)
  })

  it('does not keep the results of finished transactions', async () => {
    setFlagsFromString('--expose-gc')
    const collectGarbage = runInNewContext('gc') as () => void
    queueTransactions(database)
    const transact = async () =>
      new WeakRef<object>(await database.transaction(async () => ({})))
    const results: WeakRef<object>[] = []
    for (let i = 0; i < 10; i++) {
      results.push(await transact())
    }
    // The driver may still hold the last one:
    await wait(10)
    collectGarbage()
    const kept = results.filter(result => result.deref())
    expect(kept.length).toBeLessThanOrEqual(1)
  })

  it('has a single queue when set up twice', async () => {
    queueTransactions(database)
    const { transaction } = database
    queueTransactions(database)
    expect(database.transaction).toBe(transaction)
  })

  it('keeps the rows of parallel savepoints when one fails', async () => {
    queueTransactions(database)
    const results = await database.transaction(() =>
      Promise.allSettled([
        database.transaction(async (tx: DrizzleDb) => {
          await insert(tx, 'failed')
          await wait(10)
          throw new Error('Failed.')
        }),
        database.transaction(async (tx: DrizzleDb) => {
          await insert(tx, 'one')
          await wait(20)
          await insert(tx, 'two')
        })
      ])
    )
    expect(results.map(({ status }: { status: string }) => status)).toEqual([
      'rejected',
      'fulfilled'
    ])
    expect(await getNames()).toEqual(['one', 'two'])
  })

  it('nests a transaction of the database as a savepoint', async () => {
    queueTransactions(database)
    await database.transaction(async (tx: DrizzleDb) => {
      await insert(tx, 'outer')
      await expect(
        database.transaction(async (inner: DrizzleDb) => {
          await insert(inner, 'inner')
          throw new Error('Failed.')
        })
      ).rejects.toThrow('Failed.')
    })
    expect(await getNames()).toEqual(['outer'])
  })

  it('continues in the innermost transaction when an outer one is used', async () => {
    queueTransactions(database, { timeout: 100 })
    await database.transaction((outer: DrizzleDb) =>
      outer.transaction(() =>
        outer.transaction((tx: DrizzleDb) => insert(tx, 'deep'))
      )
    )
    expect(await getNames()).toEqual(['deep'])
  })

  it('knows the innermost open transaction', async () => {
    queueTransactions(database)
    expect(getCurrentDatabase(database)).toBe(database)
    let late!: Promise<unknown>
    await database.transaction(async (outer: DrizzleDb) => {
      expect(getCurrentDatabase(database)).toBe(outer)
      await outer.transaction(async (inner: DrizzleDb) => {
        expect(getCurrentDatabase(database)).toBe(inner)
        late = wait(10).then(() => getCurrentDatabase(database))
      })
      expect(await late).toBe(outer)
    })
  })

  it('queues work that outlives its transaction', async () => {
    queueTransactions(database)
    let late!: Promise<unknown>
    await database.transaction(async () => {
      late = wait(10).then(async () => {
        expect(getCurrentDatabase(database)).toBe(database)
        await database.transaction((tx: DrizzleDb) => insert(tx, 'late'))
      })
    })
    await late
    expect(await getNames()).toEqual(['late'])
  })

  it('gives up waiting, and never starts what was given up', async () => {
    queueTransactions(database, { timeout: 100 })
    // Runs outside of the transaction that waits for it, as a shared limiter
    // does:
    const { promise: started, resolve: start } = Promise.withResolvers<void>()
    const waiting = started.then(() =>
      database.transaction((tx: DrizzleDb) => insert(tx, 'given up'))
    )
    await expect(
      database.transaction(async () => {
        start()
        await waiting
      })
    ).rejects.toMatchObject({
      code: 'SQLITE_BUSY',
      message: (
        'Unable to start a transaction within 100 ms: another one is still ' +
        'running, or waits for this one.'
      )
    })
    await database.transaction((tx: DrizzleDb) => insert(tx, 'next'))
    expect(await getNames()).toEqual(['next'])
  })
})
