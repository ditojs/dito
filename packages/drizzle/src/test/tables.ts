import { sql } from 'drizzle-orm'
import * as pg from 'drizzle-orm/pg-core'
import * as sqlite from 'drizzle-orm/sqlite-core'
import { isSQLiteTest } from './database.ts'

// The functions of Postgres that the tests define their tables with, or their
// equals on SQLite, which keep the types of Postgres:
const equals = {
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
} = (isSQLiteTest ? equals : pg) as typeof pg
