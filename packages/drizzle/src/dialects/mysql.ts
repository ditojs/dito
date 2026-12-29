import {
  and,
  Column,
  eq,
  inArray,
  is,
  sql,
  type SQL,
  type Table
} from 'drizzle-orm'
import {
  getTableConfig,
  MySqlAsyncTransaction,
  type MySqlDateTime
} from 'drizzle-orm/mysql-core'
import { isBoolean, isNumber } from '@ditojs/utils'
import type { DrizzleDb, Model, Row } from '../types.ts'
import type { Dialect } from './index.ts'
import { convertBoolean, createOperandError } from './operands.ts'
import { getReferringTables } from './references.ts'

export const mysqlDialect: Dialect = {
  getTableConfig,

  isDateColumn(column) {
    return column.columnType === 'MySqlDate'
  },

  getArrayDepth() {
    return 0
  },

  // The times of `timestamp()` depend on the time zone of the connection:
  getTimestampAdvice(column) {
    return (
      column.columnType === 'MySqlDateTime' &&
      ((column as MySqlDateTime<any>).fsp ?? 0) >= 3
    )
      ? null
      : `use 'datetime()' with 'fsp: 3'`
  },

  getIdAdvice(column) {
    return column.default !== undefined && !column.defaultFn
      ? `MySQL doesn't return ids that it creates itself, so use ` +
        `'$defaultFn()'`
      : null
  },

  isGeneratedId(column) {
    return column.hasDefault
  },

  setupDatabase(database) {
    // Transactions on a single connection would run into each other:
    if (!('getConnection' in database.$client)) {
      throw new Error(`Unsupported MySQL client: use a pool of 'mysql2'.`)
    }
    // By default, MySQL's transactions keep reading what was stored when they
    // started, also after waiting for others, unlike those of Postgres:
    const transact = database.transaction.bind(database)
    database.transaction = (
      callback: (tx: DrizzleDb) => Promise<unknown>,
      options?: object
    ) => transact(callback, { isolationLevel: 'read committed', ...options })
  },

  getCurrentDatabase(database) {
    return database
  },

  // Rows are read again after writing them, so let nothing come between:
  write(database, callback) {
    return is(database, MySqlAsyncTransaction)
      ? callback(database)
      : database.transaction(callback)
  },

  // The columns of times refuse the format of JSON:
  convertValue(column, value) {
    return typeof value === 'string' && isDateTimeColumn(column)
      ? new Date(value)
      : value
  },

  // MySQL compares text with numbers by the number that the text starts with,
  // or 0. Compare text with text, and refuse to compare numbers with it:
  convertOperand(column, value) {
    if (is(column, Column)) {
      if (column.dataType === 'boolean') {
        return convertBoolean(column, value)
      } else if (numericTypes.test(column.dataType)) {
        if (typeof value === 'string' && !isNumeric(column, value)) {
          throw createOperandError(column, value)
        }
        return value
      } else if (column.dataType.startsWith('string')) {
        return isNumber(value) || isBoolean(value) ? `${value}` : value
      }
    }
    return mysqlDialect.convertValue(column, value)
  },

  isAnyOf(column, values) {
    return inArray(column, values)
  },

  // Compare accents too, which the default collation ignores along with case:
  like(column, pattern) {
    return sql`${column} like ${pattern} collate utf8mb4_bin`
  },

  notLike(column, pattern) {
    return sql`${column} not like ${pattern} collate utf8mb4_bin`
  },

  ilike(column, pattern) {
    return sql`${column} like ${pattern} collate utf8mb4_0900_as_ci`
  },

  notIlike(column, pattern) {
    return sql`${column} not like ${pattern} collate utf8mb4_0900_as_ci`
  },

  castToText(column) {
    return sql`cast(${column} as char)`
  },

  // Unsigned columns fail below 0, before `greatest()` sees the result:
  decrease(column, amount) {
    return sql`greatest(cast(${column} as signed) - ${amount}, 0)`
  },

  orderNulls(order, column, position) {
    return position === 'first'
      ? sql`${column} is not null, ${order}`
      : sql`${column} is null, ${order}`
  },

  offset(query, offset) {
    return query.limit(Number.MAX_SAFE_INTEGER).offset(offset)
  },

  lock(query) {
    return query.for('update')
  },

  async insert(database, model, values) {
    const { idColumn } = model
    const id = values[idColumn] ?? model.getColumn(idColumn).defaultFn?.()
    const [{ insertId }] = await database
      .insert(model.table)
      .values(id === undefined ? values : { ...values, [idColumn]: id })
    // MySQL creates an id for 0 too:
    return (await readRow(database, model, id || insertId))!
  },

  async update(database, model, id, values, condition) {
    const { idColumn } = model
    const [{ affectedRows }] = await database
      .update(model.table)
      .set(values)
      .where(and(eq(model.getColumn(idColumn), id), condition))
    return affectedRows > 0
      ? readRow(database, model, values[idColumn] ?? id)
      : undefined
  },

  async updateRows(database, table, values, where) {
    const [{ affectedRows }] = await database
      .update(table)
      .set(values)
      .where(where)
    return affectedRows
  },

  async deleteRows(database, table, where) {
    const [{ affectedRows }] = await database.delete(table).where(where)
    return affectedRows
  },

  // `TRUNCATE` would end the transaction:
  async clearTables(transaction, { table, schema }) {
    const tables = getReferringTables(table, schema, getTableConfig)
    // Let tables that refer to themselves or to each other be emptied one
    // after another, without references to those that are emptied before them:
    for (const [index, table] of tables.entries()) {
      const columns = getTableConfig(table)
        .foreignKeys.map(key => key.reference())
        .filter(({ foreignTable }) =>
          tables.slice(0, index + 1).includes(foreignTable)
        )
        .flatMap(({ columns }) => columns)
        .filter(column => !column.notNull)
      if (columns.length > 0) {
        const values = columns.map(
          ({ name }) => sql`${sql.identifier(name)} = null`
        )
        await transaction.execute(
          sql`update ${table} set ${sql.join(values, sql`, `)}`
        )
      }
    }
    for (const table of tables) {
      await transaction.delete(table)
    }
  },

  // Ids follow the highest one by themselves:
  async syncSequence() {},

  getDatabaseError(error) {
    // Drizzle wraps the errors of the driver, which hold their code:
    const { code, message } = ((error as any)?.cause ?? error) as {
      code?: string
      message?: string
    }
    if (code && Object.hasOwn(databaseErrors, code)) {
      const [status, type] = databaseErrors[code]
      return { status, type, message: getErrorMessage(code, message) }
    }
  }
}

// The types of the columns that MySQL compares as numbers:
const numericTypes = /^(number|bigint)\b|^string u?(numeric|int64)$/

function isNumeric(column: Column, value: string) {
  return /int64$/.test(column.dataType)
    ? /^-?\d+$/.test(value)
    : /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(value)
}

function isDateTimeColumn(column: Column | SQL) {
  return is(column, Column) && column.dataType === 'object date'
}

async function readRow(
  database: DrizzleDb,
  model: Model,
  id: unknown
): Promise<Row | undefined> {
  const [row] = await database
    .select()
    .from(model.table as Table)
    .where(eq(model.getColumn(model.idColumn), id))
  return row
}

// Some of MySQL's messages contain the stored or the refused value, and those
// of foreign keys the name of the database:
function getErrorMessage(code: string, message = '') {
  return code === 'ER_DUP_ENTRY'
    ? `Duplicate entry for key '${message.match(/.* for key '(.*)'$/s)?.[1]}'`
    : code.includes('WRONG_VALUE')
      ? 'Invalid value'
      : message.replace(/ \(`[^`]+`\./, ' (')
}

// The statuses and types of Objection's database errors, by MySQL's codes:
const databaseErrors: Record<string, [number, string]> = {
  ER_DUP_ENTRY: [409, 'UniqueViolationError'],
  ER_NO_REFERENCED_ROW_2: [409, 'ForeignKeyViolationError'],
  ER_ROW_IS_REFERENCED_2: [409, 'ForeignKeyViolationError'],
  ER_BAD_NULL_ERROR: [400, 'NotNullViolationError'],
  ER_NO_DEFAULT_FOR_FIELD: [400, 'NotNullViolationError'],
  ER_CHECK_CONSTRAINT_VIOLATED: [400, 'CheckViolationError'],
  ER_DATA_TOO_LONG: [400, 'DataError'],
  ER_WARN_DATA_OUT_OF_RANGE: [400, 'DataError'],
  ER_TRUNCATED_WRONG_VALUE: [400, 'DataError'],
  ER_TRUNCATED_WRONG_VALUE_FOR_FIELD: [400, 'DataError'],
  ER_WRONG_VALUE: [400, 'DataError'],
  ER_LOCK_DEADLOCK: [503, 'DBError'],
  ER_LOCK_WAIT_TIMEOUT: [503, 'DBError']
}
