import {
  getColumns,
  getTableName,
  is,
  type Column,
  type SQL,
  type Table
} from 'drizzle-orm'
import { MySqlTable, type MySqlColumn } from 'drizzle-orm/mysql-core'
import { PgTable, type PgColumn } from 'drizzle-orm/pg-core'
import { SQLiteTable, type SQLiteColumn } from 'drizzle-orm/sqlite-core'
import { mapValues } from '@ditojs/utils'
import type { DrizzleDb, Model, Row } from '../types.ts'
import { mysqlDialect } from './mysql.ts'
import { postgresDialect } from './postgres.ts'
import { sqliteDialect } from './sqlite.ts'

// What differs between the databases that Drizzle supports:
export interface Dialect {
  getTableConfig(table: Table): {
    primaryKeys: { columns: Column[] }[]
    foreignKeys: {
      reference(): {
        columns: Column[]
        foreignTable: Table
        foreignColumns: Column[]
      }
    }[]
  }

  // Whether the column holds dates without a time, as `Date` objects:
  isDateColumn(column: Column): boolean

  // How deep the lists of array columns are, or 0 for other columns:
  getArrayDepth(column: Column): number

  // What to use instead of the column to store the milliseconds of `Date`
  // objects unchanged, if it doesn't:
  getTimestampAdvice(column: Column): string | null

  // What to use instead of the column for ids, if new rows can't be found by
  // those that the database creates:
  getIdAdvice(column: Column): string | null

  // Whether the database creates the ids of the column:
  isGeneratedId(column: Column): boolean

  // Prepares the database of an adapter, once:
  setupDatabase(database: DrizzleDb): void

  // The transaction that the running code is in, or the given database:
  getCurrentDatabase(database: DrizzleDb): DrizzleDb

  // Runs writes that need no transaction of their own:
  write<T>(
    database: DrizzleDb,
    callback: (database: DrizzleDb) => Promise<T>
  ): Promise<T>

  // Converts what the driver doesn't take, such as the dates of JSON:
  convertValue(column: Column | SQL, value: unknown): unknown

  // Converts what the database would compare differently than Postgres:
  convertOperand(column: Column | SQL, value: unknown): unknown

  // Compares the column with a list of any length:
  isAnyOf(column: Column, values: unknown[]): SQL

  // Compare texts, with `\` in the pattern before what isn't a wildcard:
  like(column: Column | SQL, pattern: string): SQL
  notLike(column: Column | SQL, pattern: string): SQL

  // Compare texts regardless of case:
  ilike(column: Column | SQL, pattern: string): SQL
  notIlike(column: Column | SQL, pattern: string): SQL

  castToText(column: Column): SQL

  // The column less the amount, but never below 0:
  decrease(column: Column, amount: number): SQL

  // Sorts null values first or last, in the given order of the column:
  orderNulls(
    order: SQL,
    column: Column | SQL,
    position: 'first' | 'last'
  ): SQL

  // Skips rows in queries without a limit:
  offset(query: any, offset: number): any

  // Locks the rows that the query finds until the transaction ends:
  lock(query: any): any

  // Write a row and return it as stored:
  insert(database: DrizzleDb, model: Model, values: Row): Promise<Row>
  update(
    database: DrizzleDb,
    model: Model,
    id: unknown,
    values: Row,
    condition?: SQL
  ): Promise<Row | undefined>

  // Write any rows of a table and return how many, counted by the column:
  updateRows(
    database: DrizzleDb,
    table: Table,
    values: Row,
    where: SQL | undefined,
    column: Column
  ): Promise<number>
  deleteRows(
    database: DrizzleDb,
    table: Table,
    where: SQL | undefined,
    column: Column
  ): Promise<number>

  // Empties the table of the model, and all that refer to it:
  clearTables(transaction: DrizzleDb, model: Model): Promise<void>

  // Lets new ids follow those that were inserted with their values:
  syncSequence(transaction: DrizzleDb, model: Model): Promise<void>

  // What the server answers to an error of the driver, if it's a known one:
  getDatabaseError(
    error: unknown
  ): { status: number; type: string; message?: string } | undefined
}

// The type of the columns of a table. Drizzle's queries only take columns of
// their own database. Models of any table have columns of any type:
export type ColumnOf<TTable extends Table> = 0 extends 1 & TTable
  ? any
  : TTable extends PgTable
    ? PgColumn
    : TTable extends SQLiteTable
      ? SQLiteColumn
      : TTable extends MySqlTable
        ? MySqlColumn
        : Column

// Converts the values of a row of the table, which can also be a join table:
export function convertRow(dialect: Dialect, table: Table, row: Row): Row {
  const columns = getColumns(table) as Record<string, Column>
  return mapValues(row, (value, key) =>
    key in columns ? dialect.convertValue(columns[key], value) : value
  )
}

export function getDialect(table: Table): Dialect {
  if (is(table, PgTable)) {
    return postgresDialect
  } else if (is(table, SQLiteTable)) {
    return sqliteDialect
  } else if (is(table, MySqlTable)) {
    return mysqlDialect
  }
  throw new Error(
    `Unsupported table '${getTableName(table)}': only tables of ` +
    'PostgreSQL, SQLite and MySQL.'
  )
}
