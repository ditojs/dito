import { setTimeout as wait } from 'node:timers/promises'
import { asc, eq, sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  date,
  datetime,
  decimal,
  int,
  json,
  mysqlTable,
  primaryKey,
  serial,
  text,
  timestamp,
  varchar,
  type AnyMySqlColumn
} from 'drizzle-orm/mysql-core'
import { drizzle } from 'drizzle-orm/mysql2'
import { createConnection } from 'mysql2/promise'
import { Application } from '@ditojs/app'
import { createUsers, type Users } from '@ditojs/auth'
import { createApi, createHono, defineController } from '@ditojs/server'
import { versionHeader } from '@ditojs/server/internal'
import { createDrizzleAdapter, type DrizzleAdapter } from '../adapter.ts'
import { defineModelController, parseId } from '../controller.ts'
import { findMany } from '../loader.ts'
import { defineModel } from '../model.ts'
import {
  deleteRecord,
  fetchRecord,
  insertRecord,
  patchRecord
} from '../records.ts'
import { createMySQLDatabase, mysqlUrl } from '../test/database.ts'
import type { AnyModel, DrizzleDb, Row, Where } from '../types.ts'
import { hashPassword } from '@ditojs/auth/internal'

// These need a server, unlike the other tests:
const describeMySQL = describe.skipIf(!mysqlUrl)

const books = mysqlTable(
  'books',
  {
    id: int().primaryKey().autoincrement(),
    name: varchar({ length: 40 }).notNull().unique(),
    parentId: int().references((): AnyMySqlColumn => books.id),
    stock: int({ unsigned: true }).notNull().default(1),
    price: decimal({ precision: 6, scale: 2 }),
    soldAt: datetime({ fsp: 3 })
  },
  table => [check('books_name', sql`${table.name} <> ''`)]
)

const ddl = `
CREATE TABLE books (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(40) NOT NULL UNIQUE,
  parentId INT,
  stock INT UNSIGNED NOT NULL DEFAULT 1,
  price DECIMAL(6, 2),
  soldAt DATETIME(3),
  CHECK (name <> ''),
  FOREIGN KEY (parentId) REFERENCES books(id)
);
`

const Book = defineModel({ schema: { books }, table: 'books' })

async function createAdapter(models: Record<string, any>, statements: string) {
  const { database, close } = await createMySQLDatabase(statements)
  const adapter: DrizzleAdapter<any> = createDrizzleAdapter({
    models,
    database
  })
  return { adapter, db: adapter.db as DrizzleDb, close }
}

describeMySQL('MySQL dialect', () => {
  let adapter: DrizzleAdapter<any>
  let db: DrizzleDb
  let close: () => Promise<void>

  beforeAll(async () => {
    ;({ adapter, db, close } = await createAdapter({ Book }, ddl))
    await db.insert(books).values(
      ['Crime', 'thrill', '100% [a]*?', '100x', 'Ärger', 'arg'].map(
        name => ({ name })
      )
    )
  })

  afterAll(() => close())

  const find = async (where: Where, model: AnyModel = Book, database = db) => {
    const rows = await findMany(database, model, {
      shape: { where, orderBy: { id: 'asc' } }
    })
    return (rows as Row[]).map(({ id }) => id)
  }

  it('respects case and accents in `like`', async () => {
    expect(await find({ name: { like: 'c%' } })).toEqual([])
    expect(await find({ name: { like: 'C%' } })).toEqual([1])
    expect(await find({ name: { like: '100\\%%' } })).toEqual([3])
    expect(await find({ name: { like: 'Ä%' } })).toEqual([5])
    expect(await find({ name: { notLike: '%r%' } })).toEqual([3, 4])
  })

  it('only ignores case in `ilike`', async () => {
    expect(await find({ name: { ilike: 'c%' } })).toEqual([1])
    expect(await find({ name: { ilike: 'ä%' } })).toEqual([5])
    expect(await find({ name: { ilike: 'A%' } })).toEqual([6])
    expect(await find({ name: { notIlike: '%R%' } })).toEqual([3, 4])
  })

  it('does not compare text with numbers', async () => {
    expect(await find({ name: 0 })).toEqual([])
    expect(await find({ name: { in: [0, false] } })).toEqual([])
    expect(await find({ name: { eq: 100 } })).toEqual([])
  })

  it('refuses to compare numbers with text', async () => {
    const conditions: Where[] = [
      { id: '1abc' },
      { id: '0x1' },
      { id: '' },
      { id: { ne: 'abc' } },
      { id: { in: ['2abc', '3'] } },
      { id: { notIn: [1, 'abc'] } }
    ]
    for (const where of conditions) {
      await expect(find(where)).rejects.toMatchObject({
        status: 400,
        type: 'DataError'
      })
    }
    expect(await find({ id: { ne: '1' } })).toEqual([2, 3, 4, 5, 6])
  })

  it('compares booleans with their texts', async () => {
    const flags = mysqlTable('flags', {
      id: int().primaryKey(),
      active: boolean()
    })
    const Flag = defineModel({ schema: { flags }, table: 'flags' })
    const { db, close } = await createAdapter(
      { Flag },
      'CREATE TABLE flags (id INT PRIMARY KEY, active BOOLEAN);'
    )
    await db.insert(flags).values([
      { id: 1, active: true },
      { id: 2, active: false }
    ])
    expect(await find({ active: 'true' }, Flag, db)).toEqual([1])
    expect(await find({ active: 'false' }, Flag, db)).toEqual([2])
    expect(await find({ active: { ne: 'true' } }, Flag, db)).toEqual([2])
    expect(await find({ active: { in: ['0', true] } }, Flag, db)).toEqual([
      1, 2
    ])
    await expect(find({ active: 'abc' }, Flag, db)).rejects.toMatchObject({
      status: 400
    })
    await close()
  })

  it('does not find records by ids that only start with theirs', async () => {
    const numbers = mysqlTable('numbers', {
      id: bigint({ mode: 'bigint' }).primaryKey().autoincrement()
    })
    const Number = defineModel({ schema: { numbers }, table: 'numbers' })
    expect(parseId(Number, '12')).toBe('12')
    expect(parseId(Number, '9007199254740993')).toBe('9007199254740993')
    for (const id of ['12abc', '1e2', '1.5', ' 12', '']) {
      expect(parseId(Number, id)).toBeNull()
    }
  })

  it('does not change records by such ids', async () => {
    const withUnknown: Row = { name: 'Changed', parent: null }
    for (const id of ['2abc', '2 or more', '']) {
      const status = { status: 400 }
      await expect(fetchRecord(Book, id)).rejects.toMatchObject(status)
      await expect(
        patchRecord(Book, id, { name: 'Changed' })
      ).rejects.toMatchObject(status)
      await expect(
        patchRecord(Book, id, withUnknown)
      ).rejects.toMatchObject(status)
      await expect(deleteRecord(Book, id)).rejects.toMatchObject(status)
    }
    expect(await find({ name: 'thrill' })).toEqual([2])
  })

  it('compares times with the dates of JSON', async () => {
    const soldAt = '2026-12-24T10:00:00.123Z'
    await db
      .update(books)
      .set({ soldAt: new Date(soldAt) })
      .where(eq(books.id, 1))
    expect(await find({ soldAt })).toEqual([1])
    expect(await find({ soldAt: { in: [soldAt] } })).toEqual([1])
    expect(await find({ soldAt: { gt: soldAt } })).toEqual([])
    // Drizzle also takes them in the conditions of updates:
    await patchRecord(Book, 1, { soldAt })
    expect(await find({ soldAt })).toEqual([1])
  })

  it('sorts null values first or last', async () => {
    const getFirst = async (direction: 'asc' | 'desc', nulls: any) => {
      const [first] = await db
        .select()
        .from(books)
        .orderBy(
          Book.dialect.orderNulls(
            sql`${books.price} ${sql.raw(direction)}`,
            books.price,
            nulls
          )
        )
      return first.price
    }
    await db.update(books).set({ price: '1.50' }).where(eq(books.id, 2))
    for (const direction of ['asc', 'desc'] as const) {
      expect(await getFirst(direction, 'first')).toBeNull()
      expect(await getFirst(direction, 'last')).toBe('1.50')
    }
  })

  it('skips rows without a limit', async () => {
    const rows = await findMany(db, Book, {
      shape: { orderBy: { id: 'asc' } },
      offset: 4,
      maxRows: Infinity
    })
    expect(rows).toHaveLength(2)
  })

  it('counts unsigned columns down to 0', async () => {
    const decrease = (amount: number) =>
      db
        .update(books)
        .set({ stock: Book.dialect.decrease(books.stock, amount) })
        .where(eq(books.id, 1))
    await db.update(books).set({ stock: 5 }).where(eq(books.id, 1))
    await decrease(2)
    expect(await fetchRecord(Book, 1)).toMatchObject({ stock: 3 })
    await decrease(9)
    expect(await fetchRecord(Book, 1)).toMatchObject({ stock: 0 })
  })

  it('answers errors without the stored values', async () => {
    const getError = async (promise: Promise<unknown>) => {
      const error = await promise.then(
        () => null,
        error => error
      )
      const { status, type, message } = adapter.toHttpError!({
        error
      } as any)!
      return { status, type, message }
    }
    const insert = (values: object) => db.insert(books).values(values)
    const reject = (code: string) =>
      getError(Promise.reject(Object.assign(new Error(code), { code })))
    expect(await getError(insert({ name: 'Crime' }))).toEqual({
      status: 409,
      type: 'UniqueViolationError',
      message: `Duplicate entry for key 'books.name'`
    })
    // Values can look like the end of the message:
    const tricky = `x' for key 'y`
    await insert({ name: tricky })
    expect(await getError(insert({ name: tricky }))).toMatchObject({
      message: `Duplicate entry for key 'books.name'`
    })
    await db.delete(books).where(eq(books.name, tricky))
    expect(
      await getError(insert({ name: 'Orphan', parentId: 99 }))
    ).toEqual({
      status: 409,
      type: 'ForeignKeyViolationError',
      // Without the name of the database:
      message: (
        'Cannot add or update a child row: a foreign key constraint fails ' +
        '(`books`, CONSTRAINT `books_ibfk_1` FOREIGN KEY (`parentId`) ' +
        'REFERENCES `books` (`id`))'
      )
    })
    expect(await getError(insert({ name: sql`null` }))).toMatchObject({
      status: 400,
      type: 'NotNullViolationError'
    })
    expect(await getError(insert({ name: '' }))).toMatchObject({
      status: 400,
      type: 'CheckViolationError'
    })
    expect(
      await getError(insert({ name: 'secret '.repeat(9) }))
    ).toEqual({
      status: 400,
      type: 'DataError',
      message: `Data too long for column 'name' at row 1`
    })
    expect(await getError(insert({ name: 'New', stock: -1 }))).toEqual({
      status: 400,
      type: 'DataError',
      message: `Out of range value for column 'stock' at row 1`
    })
    for (const values of [
      { stock: sql`'secret'` },
      { soldAt: sql`'secret'` },
      { price: 'secret' }
    ]) {
      expect(await getError(insert({ name: 'New', ...values }))).toEqual({
        status: 400,
        type: 'DataError',
        message: 'Invalid value'
      })
    }
    expect(await reject('ER_LOCK_WAIT_TIMEOUT')).toMatchObject({
      status: 503,
      type: 'DBError'
    })
  })
})

describeMySQL('MySQL writes', () => {
  // The kinds of ids, all in tables that are otherwise the same:
  const name = varchar({ length: 40 }).default('unnamed')
  const counted = mysqlTable('counted', {
    id: int().primaryKey().autoincrement(),
    name
  })
  const keyed = mysqlTable(
    'keyed',
    { id: int().autoincrement(), name },
    table => [primaryKey({ columns: [table.id] })]
  )
  const serials = mysqlTable('serials', { id: serial().primaryKey(), name })
  const uuids = mysqlTable('uuids', {
    id: varchar({ length: 36 })
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    name
  })
  const big = mysqlTable('big', {
    id: bigint({ mode: 'bigint' }).primaryKey().autoincrement(),
    name
  })
  const schema = { counted, keyed, serials, uuids, big }
  const models = {
    Counted: defineModel({ schema, table: 'counted' }),
    Keyed: defineModel({ schema, table: 'keyed' }),
    Serial: defineModel({ schema, table: 'serials' }),
    Generated: defineModel({ schema, table: 'uuids' }),
    Big: defineModel({ schema, table: 'big' })
  }

  let db: DrizzleDb
  let close: () => Promise<void>

  beforeAll(async () => {
    ;({ db, close } = await createAdapter(
      models,
      `
      CREATE TABLE counted (id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(40) DEFAULT 'unnamed');
      CREATE TABLE keyed (id INT AUTO_INCREMENT, name VARCHAR(40) DEFAULT 'unnamed', PRIMARY KEY (id));
      CREATE TABLE serials (id SERIAL PRIMARY KEY, name VARCHAR(40) DEFAULT 'unnamed');
      CREATE TABLE uuids (id VARCHAR(36) PRIMARY KEY, name VARCHAR(40) DEFAULT 'unnamed');
      CREATE TABLE big (id BIGINT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(40) DEFAULT 'unnamed') AUTO_INCREMENT = 9007199254740993;
      `
    ))
  })

  afterAll(() => close())

  it('returns new rows with their ids and defaults', async () => {
    const insert = (model: AnyModel, values: Row = {}) =>
      model.dialect.write(db, tx => model.dialect.insert(tx, model, values))
    const { Counted, Keyed, Serial, Generated, Big } = models
    for (const model of [Counted, Keyed, Serial]) {
      expect(await insert(model)).toEqual({ id: 1, name: 'unnamed' })
      expect(await insert(model, { id: 7, name: 'Seven' })).toEqual({
        id: 7,
        name: 'Seven'
      })
      expect(await insert(model)).toMatchObject({ id: 8 })
      // MySQL also creates an id for 0:
      expect(await insert(model, { id: 0 })).toMatchObject({ id: 9 })
    }
    expect(await insert(Generated)).toEqual({
      id: expect.stringMatching(/^[\da-f-]{36}$/),
      name: 'unnamed'
    })
    expect(await insert(Generated, { id: 'own' })).toMatchObject({ id: 'own' })
    expect(await insert(Big)).toMatchObject({ id: 9007199254740993n })
  })

  it('refuses ids that MySQL creates itself', () => {
    const tokens = mysqlTable('tokens', {
      id: varchar({ length: 36 })
        .primaryKey()
        .default(sql`(uuid())`)
    })
    expect(() => defineModel({ schema: { tokens }, table: 'tokens' })).toThrow(
      `Invalid id column 'id' of the table 'tokens': MySQL doesn't return ` +
      `ids that it creates itself, so use '$defaultFn()'.`
    )
  })

  it('refuses versions that lose time', () => {
    const define = (updatedAt: any) =>
      defineModel({
        schema: {
          files: mysqlTable('files', { id: int().primaryKey(), updatedAt })
        },
        table: 'files',
        properties: { updatedAt: { version: true } }
      })
    expect(define(datetime({ fsp: 3 })).versionProperty).toBe('updatedAt')
    expect(define(int({ unsigned: true })).versionProperty).toBe('updatedAt')
    for (const column of [
      datetime(),
      timestamp({ fsp: 3 }),
      timestamp({ fsp: 3, mode: 'string' })
    ]) {
      expect(() => define(column)).toThrow(
        `Invalid column 'updatedAt' of the table 'files': the time needs ` +
        `milliseconds, so use 'datetime()' with 'fsp: 3'.`
      )
    }
    expect(() => define(date())).toThrow('Versions are integers or timestamps')
  })

  it('refuses a single connection', async () => {
    const client = await createConnection(mysqlUrl!)
    expect(() =>
      createDrizzleAdapter({ models, database: () => drizzle({ client }) })
    ).toThrow(`Unsupported MySQL client: use a pool of 'mysql2'.`)
    await client.end()
  })
})

describeMySQL('MySQL transactions', () => {
  const notes = mysqlTable('notes', {
    id: int().primaryKey().autoincrement(),
    name: varchar({ length: 40 }).notNull(),
    version: int({ unsigned: true }).notNull().default(1)
  })
  const users = mysqlTable('users', {
    id: int().primaryKey().autoincrement(),
    username: varchar({ length: 40 }).notNull().unique(),
    hash: text(),
    lastLogin: datetime({ fsp: 3 })
  })
  const sessions = mysqlTable('sessions', {
    id: varchar({ length: 255 }).primaryKey(),
    value: json().$type<Record<string, unknown>>().notNull(),
    expiresAt: datetime({ fsp: 3 })
  })
  const schema = { notes, users, sessions }
  const Note = defineModel({
    schema,
    table: 'notes',
    properties: { version: { version: true } }
  })
  const User = defineModel({
    schema,
    table: 'users',
    properties: { hash: { hidden: true } }
  })
  const Session = defineModel({ schema, table: 'sessions' })

  let adapter: DrizzleAdapter<any>
  let db: DrizzleDb
  let auth: Users
  let hono: ReturnType<typeof createHono>
  let close: () => Promise<void>

  // Updates both notes, with time for another request in between:
  const renameBoth = async (database: DrizzleDb, ids: number[]) => {
    for (const id of ids) {
      await database
        .update(notes)
        .set({ name: `Renamed ${ids.join(', ')}` })
        .where(eq(notes.id, id))
      await wait(50)
    }
  }

  beforeEach(async () => {
    ;({ adapter, db, close } = await createAdapter(
      { Note, User, Session },
      `
      CREATE TABLE notes (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(40) NOT NULL,
        version INT UNSIGNED NOT NULL DEFAULT 1
      );
      CREATE TABLE users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        username VARCHAR(40) NOT NULL UNIQUE,
        hash TEXT,
        lastLogin DATETIME(3)
      );
      CREATE TABLE sessions (
        id VARCHAR(255) PRIMARY KEY,
        value JSON NOT NULL,
        expiresAt DATETIME(3)
      );
      `
    ))
    const app = new Application({
      config: { log: false, app: { keys: ['test-signing-key'] } },
      adapters: { main: adapter }
    })
    await app.setup()
    auth = createUsers(User, {
      secrets: ['session-secret-0123456789abcdef'],
      session: { model: Session, expiresAfter: '1h', secure: false }
    })
    await db
      .insert(users)
      .values({ username: 'ada', hash: await hashPassword('open sesame') })
    hono = createHono({ csrf: false })
    hono.route(
      '/',
      createApi({
        users: auth,
        controllers: [
          defineModelController({
            path: 'notes',
            model: Note,
            authorize: true,
            transacted: false,
            actions: {
              'get': true,
              'post': true,
              'get :id': true,
              'patch :id': true,
              'delete :id': true
            }
          }),
          defineController({
            path: 'rename',
            authorize: true,
            transacted: true,
            actions: {
              'post up': ({ database }) => renameBoth(database, [1, 2]),
              'post down': ({ database }) => renameBoth(database, [2, 1])
            }
          }),
          defineController({
            path: 'users',
            mixins: [auth.defineActions()]
          })
        ]
      })
    )
  })

  afterEach(() => close())

  const request = (
    method: string,
    path: string,
    body?: object,
    headers?: object
  ) =>
    hono.fetch(
      new Request(`http://localhost/${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body && JSON.stringify(body)
      })
    )

  const getNames = async () => {
    const rows = await db.select().from(notes).orderBy(asc(notes.id))
    return rows.map(({ name }: { name: string }) => name)
  }

  it('saves in parallel', async () => {
    const responses = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        request('POST', 'notes', { name: `Note ${index}` })
      )
    )
    expect(new Set(responses.map(({ status }) => status))).toEqual(
      new Set([201])
    )
    const saved = await Promise.all(responses.map(res => res.json()))
    const names = await getNames()
    // Each request gets its own row:
    expect(names).toHaveLength(20)
    for (const { id, name } of saved as { id: number; name: string }[]) {
      expect(names[id - 1]).toBe(name)
    }
  })

  it('saves unchanged records, and refuses outdated ones', async () => {
    const id = await insertRecord(Note, { name: 'Note' })
    const patch = (name: string, version?: string) =>
      request(
        'PATCH',
        `notes/${id}`,
        { name },
        version ? { [versionHeader]: version } : {}
      )
    const response = await request('GET', `notes/${id}`)
    const version = response.headers.get(versionHeader)!
    expect((await patch('Note')).status).toBe(200)
    expect((await patch('Changed', version)).status).toBe(200)
    expect((await patch('Outdated', version)).status).toBe(412)
    expect(await getNames()).toEqual(['Changed'])
    expect((await request('PATCH', 'notes/99', { name: 'None' })).status).toBe(
      404
    )
    expect((await request('DELETE', `notes/${id}`)).status).toBe(200)
    expect((await request('DELETE', `notes/${id}`)).status).toBe(404)
  })

  it('sees what others stored, unless the app says otherwise', async () => {
    const countLater = (options?: object) =>
      db.transaction(async (tx: DrizzleDb) => {
        const before = await tx.select().from(notes)
        await db.insert(notes).values({ name: 'Later' })
        const after = await tx.select().from(notes)
        return after.length - before.length
      }, options)
    expect(await countLater()).toBe(1)
    expect(await countLater({ isolationLevel: 'repeatable read' })).toBe(0)
  })

  it('answers deadlocks with 503, and stores nothing of them', async () => {
    await db.insert(notes).values([{ name: 'One' }, { name: 'Two' }])
    const responses = await Promise.all([
      request('POST', 'rename/up'),
      request('POST', 'rename/down')
    ])
    const statuses = responses.map(({ status }) => status)
    expect(statuses.toSorted()).toEqual([204, 503])
    const winner = statuses[0] === 204 ? 'Renamed 1, 2' : 'Renamed 2, 1'
    expect(await getNames()).toEqual([winner, winner])
    expect((await request('POST', 'rename/up')).status).toBe(204)
  })

  it('logs in while a transaction runs', async () => {
    const transaction = db.transaction(async (tx: DrizzleDb) => {
      await tx.insert(notes).values({ name: 'Slow' })
      await wait(100)
    })
    const response = await request('POST', 'users/login', {
      username: 'ada',
      password: 'open sesame'
    })
    expect(response.status).toBe(200)
    await transaction
    expect(await db.select().from(sessions)).toHaveLength(1)
  })

  it('rolls back the writes of the app together', async () => {
    await expect(
      db.transaction(async (database: DrizzleDb) => {
        const id = await insertRecord(Note, { name: 'Lost' }, { database })
        await patchRecord(Note, id, { name: 'Also lost' }, { database })
        throw new Error('Failed.')
      })
    ).rejects.toThrow('Failed.')
    expect(await getNames()).toEqual([])
  })
})

describeMySQL('MySQL seeds', () => {
  const countries = mysqlTable('countries', {
    id: int().primaryKey().autoincrement(),
    name: text().notNull(),
    // Refers to a table that refers back:
    capitalId: int().references((): AnyMySqlColumn => cities.id)
  })
  const cities = mysqlTable('cities', {
    id: int().primaryKey().autoincrement(),
    name: text().notNull(),
    countryId: int().references(() => countries.id)
  })
  const streets = mysqlTable('streets', {
    id: int().primaryKey().autoincrement(),
    cityId: int().references(() => cities.id, { onDelete: 'restrict' })
  })
  const lamps = mysqlTable('lamps', {
    id: int().primaryKey().autoincrement(),
    streetId: int().references(() => streets.id)
  })
  const schema = { countries, cities, streets, lamps }
  const Country = defineModel({ schema, table: 'countries' })
  const Street = defineModel({ schema, table: 'streets' })

  let adapter: DrizzleAdapter<any>
  let db: DrizzleDb
  let close: () => Promise<void>

  beforeEach(async () => {
    ;({ adapter, db, close } = await createAdapter(
      { Country, Street },
      `
      CREATE TABLE countries (id INT AUTO_INCREMENT PRIMARY KEY, name TEXT NOT NULL, capitalId INT);
      CREATE TABLE cities (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name TEXT NOT NULL,
        countryId INT,
        FOREIGN KEY (countryId) REFERENCES countries(id)
      );
      ALTER TABLE countries ADD FOREIGN KEY (capitalId) REFERENCES cities(id);
      CREATE TABLE streets (
        id INT AUTO_INCREMENT PRIMARY KEY,
        cityId INT,
        FOREIGN KEY (cityId) REFERENCES cities(id) ON DELETE RESTRICT
      );
      CREATE TABLE lamps (
        id INT AUTO_INCREMENT PRIMARY KEY,
        streetId INT,
        FOREIGN KEY (streetId) REFERENCES streets(id)
      );
      `
    ))
    await db.insert(countries).values({ name: 'Old' })
    await db.insert(cities).values({ name: 'Old', countryId: 1 })
    await db.update(countries).set({ capitalId: 1 })
    await db.insert(streets).values({ cityId: 1 })
    await db.insert(lamps).values({ streetId: 1 })
  })

  afterEach(() => close())

  it('clears tables that refer to the seeded one', async () => {
    expect(await adapter.seedModel('Street', [{ cityId: 1 }])).toEqual([2])
    expect(await db.select().from(lamps)).toEqual([])
    expect(await db.select().from(cities)).toHaveLength(1)
  })

  it('clears tables that refer to each other', async () => {
    expect(await adapter.seedModel('Country', [{ name: 'New' }])).toEqual([2])
    for (const table of [cities, streets, lamps]) {
      expect(await db.select().from(table)).toEqual([])
    }
  })

  it('continues after ids that were seeded', async () => {
    await adapter.seedModel('Country', [{ id: 7, name: 'Seventh' }])
    expect(await insertRecord(Country, { name: 'Next' })).toBe(8)
  })

  it('keeps the data when a seed fails', async () => {
    await expect(
      adapter.seedModel('Country', [{ name: 'New' }, { name: 1 }])
    ).rejects.toThrow()
    expect(await db.select().from(countries)).toEqual([
      { id: 1, name: 'Old', capitalId: 1 }
    ])
    expect(await db.select().from(lamps)).toHaveLength(1)
  })

  it('refuses to clear records that other tables still refer to', async () => {
    // This one is not in the schema:
    await db.execute(sql`
      create table signs (
        cityId int,
        foreign key (cityId) references cities(id)
      )
    `)
    await db.execute(sql`insert into signs values (1)`)
    await expect(
      adapter.seedModel('Country', [{ name: 'New' }])
    ).rejects.toMatchObject({ cause: { code: 'ER_ROW_IS_REFERENCED_2' } })
    expect(await db.select().from(countries)).toEqual([
      { id: 1, name: 'Old', capitalId: 1 }
    ])
    expect(await db.select().from(lamps)).toHaveLength(1)
  })
})
