import { sql } from 'drizzle-orm'
import * as mysql from 'drizzle-orm/mysql-core'
import * as pg from 'drizzle-orm/pg-core'
import * as sqlite from 'drizzle-orm/sqlite-core'
import { isMySQLTest, isSQLiteTest } from './database.ts'

// The functions of Postgres that the tests define their tables with, or their
// equals on SQLite and MySQL, which keep the types of Postgres:
const sqliteEquals = {
  pgTable: sqlite.sqliteTable,
  primaryKey: sqlite.primaryKey,
  foreignKey: sqlite.foreignKey,
  index: sqlite.index,
  uniqueIndex: sqlite.uniqueIndex,
  integer: (name?: string) => withArray(sqlite.integer(name!), name),
  text: (name?: string, config?: { enum: [string] }) =>
    withArray(sqlite.text(name!, config), name),
  varchar: (name: string, config: { length: number }) =>
    withArray(sqlite.text(name, config), name),
  boolean: (name: string) => sqlite.integer(name, { mode: 'boolean' }),
  jsonb: (name: string) => sqlite.text(name, { mode: 'json' }),
  numeric: sqlite.numeric,
  timestamp: (name: string) => sqlite.integer(name, { mode: 'timestamp_ms' }),
  date: (name: string, config?: { mode: string }) =>
    config?.mode === 'date'
      ? sqlite.integer(name, { mode: 'timestamp_ms' })
      : sqlite.text(name),
  time: (name: string) => sqlite.text(name),
  uuid: (name: string) => sqlite.text(name),
  bigserial: createSerial,
  serial: createSerial
}

const mysqlEquals = {
  pgTable: mysql.mysqlTable,
  primaryKey: mysql.primaryKey,
  foreignKey: mysql.foreignKey,
  index: mysql.index,
  uniqueIndex: mysql.uniqueIndex,
  integer: (name?: string) => withJsonArray(mysql.int(name!), name),
  text: (name?: string, config?: { enum: [string] }) =>
    withJsonArray(mysql.text(name!, config), name),
  varchar: (name: string, config: { length: number }) =>
    withJsonArray(mysql.varchar(name, config), name),
  boolean: mysql.boolean,
  jsonb: mysql.json,
  numeric: (name: string, config?: { mode: 'number' }) =>
    mysql.decimal(name, { precision: 20, scale: 4, ...config }),
  timestamp(name: string) {
    const column = mysql.datetime(name, { fsp: 3 })
    return Object.assign(column, {
      defaultNow: () => column.default(sql`(utc_timestamp(3))`)
    })
  },
  date: (name: string, config?: { mode: 'date' }) =>
    config?.mode === 'date'
      ? mysql.date(name)
      : mysql.date(name, { mode: 'string' }),
  time: (name: string) => mysql.time(name),
  uuid: (name: string) => mysql.varchar(name, { length: 36 }),
  bigserial: (name: string) =>
    mysql.bigint(name, { mode: 'bigint' }).autoincrement(),
  serial: (name: string) => mysql.int(name).autoincrement()
}

function createSerial(name: string) {
  // SQLite sets the id when it is null:
  const column = sqlite.integer(name).default(sql`null`)
  const primaryKey = column.primaryKey.bind(column)
  return Object.assign(column, {
    primaryKey: () => primaryKey({ autoIncrement: true })
  })
}

// SQLite stores lists as JSON:
function withArray<T extends object>(column: T, name?: string): T {
  return Object.assign(column, {
    array: () => withArray(sqlite.text(name!, { mode: 'json' }), name)
  })
}

// MySQL stores them as JSON too:
function withJsonArray<T extends object>(column: T, name?: string): T {
  return Object.assign(column, {
    array: () => withJsonArray(mysql.json(name!), name)
  })
}

export const {
  bigserial,
  boolean,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  serial,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
  varchar
} = (isSQLiteTest ? sqliteEquals : isMySQLTest ? mysqlEquals : pg) as typeof pg
