import { Column, getTableName, inArray, is, sql, type Table } from 'drizzle-orm'
import {
  getTableConfig,
  SQLiteTable,
  type SQLiteTimestamp
} from 'drizzle-orm/sqlite-core'
import { isNumber, isString } from '@ditojs/utils'
import type { Dialect } from './index.ts'
import { returningDialect } from './returning.ts'
import {
  getCurrentDatabase,
  queueTransactions,
  runInTransaction
} from './transactions.ts'

export const sqliteDialect: Dialect = {
  ...returningDialect,

  getTableConfig,

  isDateColumn() {
    return false
  },

  isArrayColumn() {
    return false
  },

  isPreciseTimestamp(column) {
    return (column as SQLiteTimestamp<any>).mode === 'timestamp_ms'
  },

  setupDatabase(database) {
    if (database.resultKind === 'sync') {
      throw new Error(
        'Unsupported SQLite driver: use `drizzle-orm/libsql` with a database ' +
        'file.'
      )
    }
    // Take the lock for writing at the start: transactions that read first
    // fail when they write after others did.
    queueTransactions(database, { config: { behavior: 'immediate' } })
  },

  getCurrentDatabase,

  // Writes wait in the queue too, as they would fail while a transaction runs:
  write: runInTransaction,

  // The columns of timestamps only take `Date` objects:
  convertValue(column, value) {
    return (
      typeof value === 'string' &&
      is(column, Column) &&
      column.dataType === 'object date'
    )
      ? new Date(value)
      : value
  },

  // Compare with a list in a single parameter, since SQLite takes at most
  // 32766 of them in a query, and `inArray()` needs one for each value:
  isAnyOf(column, values) {
    const list = values.map(value => column.mapToDriverValue(value))
    return list.every(value => isString(value) || isNumber(value))
      ? sql`${column} in (select value from json_each(${JSON.stringify(list)}))`
      : inArray(column, values)
  },

  // The `LIKE` of SQLite ignores case, but its `GLOB` doesn't:
  like(column, pattern) {
    return sql`${column} glob ${convertPattern(pattern)}`
  },

  notLike(column, pattern) {
    return sql`${column} not glob ${convertPattern(pattern)}`
  },

  ilike(column, pattern) {
    return sql`${column} like ${pattern} escape '\\'`
  },

  notIlike(column, pattern) {
    return sql`${column} not like ${pattern} escape '\\'`
  },

  castToText(column) {
    return sql`cast(${column} as text)`
  },

  greatest(value, other) {
    return sql`max(${value}, ${other})`
  },

  offset(query, offset) {
    return query.limit(-1).offset(offset)
  },

  // Transactions take the lock of the whole database when they start:
  lock(query) {
    return query
  },

  async clearTables(transaction, { table, schema }) {
    const tables = getReferringTables(table, schema)
    // Let tables that refer to each other be emptied one after another:
    await transaction.run(sql`pragma defer_foreign_keys = on`)
    for (const table of tables) {
      await transaction.delete(table)
    }
    await transaction.run(sql`pragma defer_foreign_keys = off`)
    // Restart the ids. The table only exists if a table counts them:
    const [sequence] = await transaction.all(
      sql`select name from sqlite_master where name = 'sqlite_sequence'`
    )
    if (sequence) {
      const names = tables.map(table => getTableName(table))
      await transaction.run(
        sql`delete from sqlite_sequence where ${inArray(sql`name`, names)}`
      )
    }
  },

  // Ids follow the highest one by themselves:
  async syncSequence() {},

  getDatabaseError(error) {
    // Drizzle wraps the errors of the driver, which hold their codes:
    const { code, extendedCode, message } = (
      (error as any)?.cause ??
      error
    ) as { code?: string; extendedCode?: string; message?: string }
    const key = extendedCode ?? code
    if (key && Object.hasOwn(databaseErrors, key)) {
      const [status, type] = databaseErrors[key]
      return { status, type, message }
    }
  }
}

// Finds all tables of the schema that refer to the table, directly or through
// others, before those they refer to, and the table itself:
function getReferringTables(table: Table, schema: Record<string, unknown>) {
  const tables = Object.values(schema).filter(value => is(value, SQLiteTable))
  const visited = new Set<Table>()
  const sorted: Table[] = []
  const visit = (table: Table) => {
    if (!visited.has(table)) {
      visited.add(table)
      for (const other of tables) {
        const { foreignKeys } = getTableConfig(other)
        if (foreignKeys.some(key => key.reference().foreignTable === table)) {
          visit(other)
        }
      }
      sorted.push(table)
    }
  }
  visit(table)
  return sorted
}

// Converts the pattern of a `LIKE` to that of a `GLOB`, which takes its own
// wildcards literally in brackets:
function convertPattern(pattern: string) {
  return pattern.replace(
    /\\(.)|[%_*?[]/gs,
    (match, escaped?: string) =>
      match === '%'
        ? '*'
        : match === '_'
          ? '?'
          : (escaped ?? match).replace(/[*?[]/, '[$&]')
  )
}

// The statuses and types of Objection's database errors, by SQLite's codes:
const databaseErrors: Record<string, [number, string]> = {
  SQLITE_CONSTRAINT_UNIQUE: [409, 'UniqueViolationError'],
  SQLITE_CONSTRAINT_PRIMARYKEY: [409, 'UniqueViolationError'],
  SQLITE_CONSTRAINT_FOREIGNKEY: [409, 'ForeignKeyViolationError'],
  SQLITE_CONSTRAINT_NOTNULL: [400, 'NotNullViolationError'],
  SQLITE_CONSTRAINT_CHECK: [400, 'CheckViolationError'],
  SQLITE_CONSTRAINT_DATATYPE: [400, 'DataError'],
  SQLITE_MISMATCH: [400, 'DataError'],
  SQLITE_BUSY: [503, 'DBError'],
  SQLITE_BUSY_SNAPSHOT: [503, 'DBError'],
  SQLITE_BUSY_TIMEOUT: [503, 'DBError']
}
