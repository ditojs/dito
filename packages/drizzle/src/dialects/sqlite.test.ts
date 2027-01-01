import { setTimeout as wait } from 'node:timers/promises'
import { eq, sql } from 'drizzle-orm'
import {
  check,
  integer,
  primaryKey,
  sqliteTable,
  text,
  type AnySQLiteColumn
} from 'drizzle-orm/sqlite-core'
import { Application } from '@ditojs/app'
import { createUsers, type Users } from '@ditojs/auth'
import { createApi, createHono, defineController } from '@ditojs/server'
import { createDrizzleAdapter, type DrizzleAdapter } from '../adapter.ts'
import { defineModelController } from '../controller.ts'
import { findMany } from '../loader.ts'
import { defineModel } from '../model.ts'
import { fetchRecord, insertRecord, patchRecord } from '../records.ts'
import { createSQLiteDatabase } from '../test/database.ts'
import type { DrizzleDb, Where } from '../types.ts'
import { hashPassword } from '@ditojs/auth/internal'

const books = sqliteTable(
  'books',
  {
    id: integer().primaryKey({ autoIncrement: true }),
    name: text().notNull().unique(),
    parentId: integer().references((): AnySQLiteColumn => books.id)
  },
  table => [check('books_name', sql`${table.name} <> ''`)]
)

const schema = { books }

const ddl = `
CREATE TABLE books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE CHECK (name <> ''),
  parentId INTEGER REFERENCES books(id)
);
`

const Book = defineModel({ schema, table: 'books' })

describe('SQLite dialect', () => {
  let adapter: DrizzleAdapter<any>
  let db: DrizzleDb
  let close: () => Promise<void>

  beforeAll(async () => {
    const created = await createSQLiteDatabase(ddl)
    close = created.close
    adapter = createDrizzleAdapter({
      models: { Book },
      database: relations => created.database(relations)
    })
    db = adapter.db
    await db
      .insert(books)
      .values(
        ['Crime', 'crime', '100% [a]*?', '100x', 'Ärger', 'ärger'].map(
          name => ({ name })
        )
      )
  })

  afterAll(() => close())

  const find = async (where: Where) => {
    const rows = await findMany(db, Book, {
      shape: { where, orderBy: { id: 'asc' } }
    })
    return (rows as { name: string }[]).map(({ name }) => name)
  }

  it('respects case in `like`, and takes its patterns literally', async () => {
    expect(await find({ name: { like: 'c%' } })).toEqual(['crime'])
    expect(await find({ name: { like: '%_RIME' } })).toEqual([])
    expect(await find({ name: { like: '_rime' } })).toEqual(['Crime', 'crime'])
    expect(await find({ name: { like: '100\\%%' } })).toEqual(['100% [a]*?'])
    expect(await find({ name: { like: '%[a]*?' } })).toEqual(['100% [a]*?'])
    expect(await find({ name: { like: '%\\[a]%' } })).toEqual(['100% [a]*?'])
    expect(await find({ name: { notLike: '%r%' } })).toEqual([
      '100% [a]*?',
      '100x'
    ])
  })

  it('ignores the case of A–Z in `ilike`', async () => {
    expect(await find({ name: { ilike: 'C%' } })).toEqual(['Crime', 'crime'])
    expect(await find({ name: { ilike: '100\\%%' } })).toEqual(['100% [a]*?'])
    expect(await find({ name: { ilike: 'ä%' } })).toEqual(['ärger'])
    expect(await find({ name: { notIlike: '%R%' } })).toEqual([
      '100% [a]*?',
      '100x'
    ])
  })

  it('compares with more values than SQLite takes parameters', async () => {
    const { dialect } = Book
    const ids = Array.from({ length: 40_000 }, (_, index) => index)
    const byId = await db
      .select()
      .from(books)
      .where(dialect.isAnyOf(books.id, ids))
    expect(byId).toHaveLength(6)
    const byName = await db
      .select()
      .from(books)
      .where(dialect.isAnyOf(books.name, ['crime', '100x', 'none']))
    expect(byName).toHaveLength(2)
  })

  it('compares booleans with their texts', async () => {
    const flags = sqliteTable('flags', {
      id: integer().primaryKey(),
      active: integer({ mode: 'boolean' })
    })
    const Flag = defineModel({ schema: { flags }, table: 'flags' })
    const created = await createSQLiteDatabase(
      'CREATE TABLE flags (id INTEGER PRIMARY KEY, active INTEGER);'
    )
    const { db } = createDrizzleAdapter({
      models: { Flag },
      database: relations => created.database(relations)
    })
    await db.insert(flags).values([{ active: true }, { active: false }])
    const find = async (active: any) => {
      const rows = await findMany(db, Flag, { shape: { where: { active } } })
      return (rows as { id: number }[]).map(({ id }) => id)
    }
    expect(await find('true')).toEqual([1])
    expect(await find('false')).toEqual([2])
    expect(await find('FALSE')).toEqual([2])
    expect(await find({ ne: 'true' })).toEqual([2])
    await expect(find('abc')).rejects.toMatchObject({ status: 400 })
    await created.close()
  })

  it('compares timestamps with the dates of JSON', async () => {
    const files = sqliteTable('files', {
      id: integer().primaryKey(),
      createdAt: integer({ mode: 'timestamp_ms' })
    })
    const File = defineModel({ schema: { files }, table: 'files' })
    const created = await createSQLiteDatabase(
      'CREATE TABLE files (id INTEGER PRIMARY KEY, createdAt INTEGER);'
    )
    const { db } = createDrizzleAdapter({
      models: { File },
      database: relations => created.database(relations)
    })
    const date = '2026-12-24T10:00:00.123Z'
    await db.insert(files).values([{ createdAt: new Date(date) }, {}])
    const find = async (createdAt: any) =>
      (await findMany(db, File, {
        shape: { where: { createdAt } }
      })) as object[]
    expect(await find(date)).toHaveLength(1)
    expect(await find({ in: [date] })).toHaveLength(1)
    expect(await find({ gt: date })).toHaveLength(0)
    await created.close()
  })

  it('searches many columns for references to assets', async () => {
    const names = Array.from({ length: 11 }, (_, index) => `file${index}`)
    const pages = sqliteTable('pages', {
      id: integer().primaryKey(),
      ...Object.fromEntries(
        names.map(name => [name, text({ mode: 'json' })])
      )
    })
    const Page = defineModel({
      schema: { pages },
      table: 'pages',
      assets: Object.fromEntries(
        names.map(name => [name, { storage: 'files' }])
      )
    })
    const created = await createSQLiteDatabase(
      `CREATE TABLE pages (id INTEGER PRIMARY KEY, ${
        names.map(name => `${name} TEXT`).join(', ')
      });`
    )
    const adapter = createDrizzleAdapter({
      models: { Page },
      database: relations => created.database(relations)
    })
    const keys = Array.from({ length: 100 }, (_, index) => `key${index}`)
    expect(await adapter.getAssetReferences({ keys })).toEqual([])
    await created.close()
  })

  it('skips rows without a limit', async () => {
    const rows = await findMany(db, Book, {
      shape: { orderBy: { id: 'asc' } },
      offset: 4,
      maxRows: Infinity
    })
    expect(rows).toHaveLength(2)
  })

  it('creates the ids of keys that the table declares', async () => {
    const genres = sqliteTable(
      'genres',
      { id: integer().notNull(), name: text().notNull() },
      table => [primaryKey({ columns: [table.id] })]
    )
    const Genre = defineModel({ schema: { genres }, table: 'genres' })
    const created = await createSQLiteDatabase(`
      CREATE TABLE genres (
        id INTEGER NOT NULL,
        name TEXT NOT NULL,
        PRIMARY KEY (id)
      );
    `)
    const adapter = createDrizzleAdapter({
      models: { Genre },
      database: relations => created.database(relations)
    })
    expect(await insertRecord(Genre, { name: 'Crime' })).toBe(1)
    const api = createApi({
      adapter,
      controllers: [
        defineModelController({
          model: Genre,
          path: 'genres',
          authorize: true,
          actions: { post: true }
        })
      ]
    })
    // Clients can't choose them:
    const response = await createHono()
      .route('/', api)
      .request('/genres', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 40, name: 'Poetry' })
      })
    expect(await response.json()).toMatchObject({ id: 2 })
    await created.close()
  })

  it('names the conflict without the stored value', async () => {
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
    expect(await getError(insert({ name: 'Crime' }))).toEqual({
      status: 409,
      type: 'UniqueViolationError',
      message: 'SQLITE_CONSTRAINT: UNIQUE constraint failed: books.name'
    })
    expect(await getError(insert({ id: 1, name: 'New' }))).toMatchObject({
      status: 409,
      type: 'UniqueViolationError'
    })
    expect(
      await getError(insert({ name: 'Orphan', parentId: 99 }))
    ).toMatchObject({ status: 409, type: 'ForeignKeyViolationError' })
    expect(await getError(insert({ name: sql`null` }))).toMatchObject({
      status: 400,
      type: 'NotNullViolationError'
    })
    expect(await getError(insert({ name: '' }))).toMatchObject({
      status: 400,
      type: 'CheckViolationError'
    })
    expect(
      await getError(insert({ id: sql`'text'`, name: 'Text' }))
    ).toMatchObject({ status: 400, type: 'DataError' })
    expect(
      await getError(
        Promise.reject(
          Object.assign(new Error('Busy.'), { code: 'SQLITE_BUSY' })
        )
      )
    ).toEqual({ status: 503, type: 'DBError', message: 'Busy.' })
  })
})

const users = sqliteTable('users', {
  id: integer().primaryKey({ autoIncrement: true }),
  username: text().notNull().unique(),
  hash: text(),
  lastLogin: integer({ mode: 'timestamp_ms' })
})

const sessions = sqliteTable('sessions', {
  id: text().primaryKey(),
  value: text({ mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  expiresAt: integer({ mode: 'timestamp_ms' })
})

const credentials = sqliteTable('credentials', {
  id: integer().primaryKey({ autoIncrement: true }),
  type: text().notNull(),
  userModel: text().notNull(),
  userId: text().notNull(),
  key: text(),
  name: text(),
  data: text({ mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  createdAt: integer({ mode: 'timestamp_ms' }),
  lastUsedAt: integer({ mode: 'timestamp_ms' })
})

const appSchema = { books, users, sessions, credentials }

const appDdl = `
${ddl}
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  hash TEXT,
  lastLogin INTEGER
);
CREATE TABLE sessions (id TEXT PRIMARY KEY, value TEXT NOT NULL, expiresAt INTEGER);
CREATE TABLE credentials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  userModel TEXT NOT NULL,
  userId TEXT NOT NULL,
  key TEXT,
  name TEXT,
  data TEXT NOT NULL,
  createdAt INTEGER,
  lastUsedAt INTEGER
);
`

describe('SQLite transactions', () => {
  const AppBook = defineModel({ schema: appSchema, table: 'books' })
  const User = defineModel({
    schema: appSchema,
    table: 'users',
    properties: { hash: { hidden: true } }
  })
  const Session = defineModel({ schema: appSchema, table: 'sessions' })
  const Credential = defineModel({ schema: appSchema, table: 'credentials' })

  let adapter: DrizzleAdapter<any>
  let db: DrizzleDb
  let auth: Users
  let hono: ReturnType<typeof createHono>
  let close: () => Promise<void>

  beforeEach(async () => {
    const created = await createSQLiteDatabase(appDdl)
    close = created.close
    adapter = createDrizzleAdapter({
      models: { Book: AppBook, User, Session, Credential },
      database: relations => created.database(relations)
    })
    db = adapter.db
    const app = new Application({
      config: { log: false, app: { keys: ['test-signing-key'] } },
      adapters: { main: adapter }
    })
    await app.setup()
    auth = createUsers(User, {
      secrets: ['session-secret-0123456789abcdef'],
      session: { model: Session, expiresAfter: '1h', secure: false },
      credentials: { model: Credential },
      name: 'Dito Test',
      totp: { secret: 'totp-secret-0123456789abcdef0123456789' }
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
            path: 'books',
            model: AppBook,
            authorize: true,
            transacted: false,
            actions: { post: true }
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

  const post = (path: string, body: object) =>
    hono.fetch(
      new Request(`http://localhost/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
    )

  const getNames = async () => {
    const rows = await db.select().from(books)
    return rows.map(({ name }: { name: string }) => name)
  }

  it('saves in parallel', async () => {
    const responses = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        post('books', { name: `Book ${index}` })
      )
    )
    expect(new Set(responses.map(({ status }) => status))).toEqual(
      new Set([201])
    )
    expect(await getNames()).toHaveLength(20)
  })

  it('logs in while a transaction runs', async () => {
    let finished = false
    const transaction = db.transaction(async (tx: DrizzleDb) => {
      await tx.insert(books).values({ name: 'Slow' })
      await wait(100)
      finished = true
    })
    const response = await post('users/login', {
      username: 'ada',
      password: 'open sesame'
    })
    expect(response.status).toBe(200)
    expect(finished).toBe(true)
    await transaction
    expect(await db.select().from(sessions)).toHaveLength(1)
  })

  it('reads what it wrote inside a transaction of the app', async () => {
    await db.transaction(async () => {
      const id = await insertRecord(AppBook, { name: 'Draft' })
      expect(await fetchRecord(AppBook, id)).toMatchObject({ name: 'Draft' })
      await patchRecord(AppBook, id, { name: 'Final' })
      expect(await fetchRecord(AppBook, id)).toMatchObject({ name: 'Final' })
    })
    expect(await getNames()).toEqual(['Final'])
  })

  it('rolls back writes together with the transaction around them', async () => {
    const source = adapter.createUserSource(User)
    const store = adapter.createSessionStore(Session)
    const expiresAt = new Date(Date.now() + 60_000)
    await expect(
      db.transaction(async () => {
        const user = (await source.findByUsername('ada'))!
        await source.setLastLogin(user, new Date())
        await store.insert('one', {}, expiresAt)
        expect(await store.find('one')).toEqual({})
        await insertRecord(AppBook, { name: 'Lost' })
        throw new Error('Failed.')
      })
    ).rejects.toThrow('Failed.')
    expect(await getNames()).toEqual([])
    expect(await store.find('one')).toBeNull()
    const [user] = await db.select().from(users).where(eq(users.id, 1))
    expect(user.lastLogin).toBeNull()
  })

  it('refuses to check credentials inside a transaction', async () => {
    const store = adapter.createCredentials(User, Credential)
    const user = { id: 1 } as any
    await store.insert(user, 'totp', { data: {} })
    const lock = () =>
      store.lockFirst(user, 'totp', async credential => credential?.id)
    expect(await lock()).toBe(1)
    await expect(db.transaction(lock)).rejects.toThrow(
      'Unable to check a credential inside a transaction on SQLite: failed ' +
      'attempts would be rolled back with it. Set `transacted: false` on the ' +
      'action.'
    )
  })

  it('refuses synchronous drivers', () => {
    expect(() =>
      createDrizzleAdapter({
        models: { Book: AppBook },
        database: () => ({ resultKind: 'sync' }) as DrizzleDb
      })
    ).toThrow(
      'Unsupported SQLite driver: use `drizzle-orm/libsql` with a database file.'
    )
  })
})

describe('SQLite seeds', () => {
  const countries = sqliteTable('countries', {
    id: integer().primaryKey({ autoIncrement: true }),
    name: text().notNull(),
    // Refers to a table that refers back:
    capitalId: integer().references((): AnySQLiteColumn => cities.id)
  })
  const cities = sqliteTable('cities', {
    id: integer().primaryKey({ autoIncrement: true }),
    name: text().notNull(),
    countryId: integer().references(() => countries.id)
  })
  const streets = sqliteTable('streets', {
    id: integer().primaryKey({ autoIncrement: true }),
    cityId: integer().references(() => cities.id, { onDelete: 'restrict' })
  })
  const colors = sqliteTable('colors', {
    id: integer().primaryKey({ autoIncrement: true })
  })
  const schema = { countries, cities, streets, colors }
  const Country = defineModel({ schema, table: 'countries' })

  let adapter: DrizzleAdapter<any>
  let db: DrizzleDb
  let close: () => Promise<void>

  beforeEach(async () => {
    const created = await createSQLiteDatabase(`
      CREATE TABLE countries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        capitalId INTEGER REFERENCES cities(id)
      );
      CREATE TABLE cities (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        countryId INTEGER REFERENCES countries(id)
      );
      CREATE TABLE streets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cityId INTEGER REFERENCES cities(id) ON DELETE RESTRICT
      );
      CREATE TABLE colors (id INTEGER PRIMARY KEY AUTOINCREMENT);
    `)
    close = created.close
    adapter = createDrizzleAdapter({
      models: { Country },
      database: relations => created.database(relations)
    })
    db = adapter.db
    await db.insert(countries).values({ name: 'Old' })
    await db.insert(cities).values({ name: 'Old', countryId: 1 })
    await db.update(countries).set({ capitalId: 1 })
    await db.insert(streets).values({ cityId: 1 })
    await db.insert(colors).values({})
  })

  afterEach(() => close())

  it('clears tables that refer to the seeded one, and restarts ids', async () => {
    expect(await adapter.seedModel('Country', [{ name: 'New' }])).toEqual([1])
    expect(await db.select().from(cities)).toEqual([])
    expect(await db.select().from(streets)).toEqual([])
    expect(await db.select().from(colors)).toHaveLength(1)
    const [street] = await db.insert(streets).values({}).returning()
    expect(street.id).toBe(1)
  })

  it('continues after ids that were seeded', async () => {
    await adapter.seedModel('Country', [{ id: 7, name: 'Seventh' }])
    const id = await insertRecord(Country, { name: 'Next' })
    expect(id).toBe(8)
  })

  it('keeps the data when a seed fails', async () => {
    await expect(
      adapter.seedModel('Country', [{ name: 'New' }, { name: 1 }])
    ).rejects.toThrow()
    const rows = await db.select().from(countries)
    expect(rows).toEqual([{ id: 1, name: 'Old', capitalId: 1 }])
    expect(await db.select().from(streets)).toHaveLength(1)
  })

  it('works without tables that count their ids', async () => {
    const tags = sqliteTable('tags', { id: integer().primaryKey() })
    const Tag = defineModel({ schema: { tags }, table: 'tags' })
    const created = await createSQLiteDatabase(
      'CREATE TABLE tags (id INTEGER PRIMARY KEY);'
    )
    const adapter = createDrizzleAdapter({
      models: { Tag },
      database: relations => created.database(relations)
    })
    expect(await adapter.seedModel('Tag', [{}, {}])).toEqual([1, 2])
    expect(await adapter.seedModel('Tag', [{}])).toEqual([1])
    await created.close()
  })
})

describe('SQLite timestamps', () => {
  const defineTable = (mode: 'timestamp' | 'timestamp_ms') =>
    sqliteTable('files', {
      id: integer().primaryKey(),
      key: text().notNull(),
      createdAt: integer({ mode }),
      updatedAt: integer({ mode })
    })

  it('refuses versions without milliseconds', () => {
    const define = (mode: 'timestamp' | 'timestamp_ms') =>
      defineModel({
        schema: { files: defineTable(mode) },
        table: 'files',
        properties: { updatedAt: { version: true } }
      })
    expect(define('timestamp_ms').versionProperty).toBe('updatedAt')
    expect(() => define('timestamp')).toThrow(
      `Invalid column 'updatedAt' of the table 'files': the time needs ` +
      `milliseconds, so use the mode 'timestamp_ms'.`
    )
  })

  it('refuses asset models without milliseconds', () => {
    const create = (mode: 'timestamp' | 'timestamp_ms') =>
      createDrizzleAdapter({
        models: {
          Asset: defineModel({
            schema: { files: defineTable(mode) },
            table: 'files'
          })
        },
        database: () => ({ transaction: () => {} }) as DrizzleDb
      })
    expect(() => create('timestamp_ms')).not.toThrow()
    expect(() => create('timestamp')).toThrow(
      `Invalid column 'createdAt' of the table 'files'`
    )
  })
})
