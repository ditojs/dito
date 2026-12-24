import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { createClient, type Client } from '@libsql/client'
import {
  eq,
  getColumns,
  type InferInsertModel,
  type InferSelectModel,
  type SQL,
  type Table
} from 'drizzle-orm'
import { drizzle as drizzleSQLite } from 'drizzle-orm/libsql'
import { drizzle as drizzleMySQL } from 'drizzle-orm/mysql2'
import { drizzle as drizzlePostgres } from 'drizzle-orm/pglite'
import { createConnection, createPool, type Pool } from 'mysql2/promise'
import { getDialect } from '../dialects/index.ts'
import type { DrizzleDb } from '../types.ts'

// The tests are written for Postgres, and run on SQLite and MySQL with
// `DITO_TEST_DB`, through the functions here and in `tables.ts`. MySQL needs a
// server too, whose URL is in `DITO_TEST_MYSQL_URL`:
export const isSQLiteTest = process.env.DITO_TEST_DB === 'sqlite'
export const isMySQLTest = process.env.DITO_TEST_DB === 'mysql'
export const isPostgresTest = !isSQLiteTest && !isMySQLTest
export const mysqlUrl = process.env.DITO_TEST_MYSQL_URL

// The type to cast to for whole numbers:
export const integerType = isMySQLTest ? 'signed' : 'integer'

const clients = new WeakMap<object, Client | Pool>()

// A client of PGlite, or its methods that the tests use on the others:
export type TestClient = PGlite

export async function createTestClient(): Promise<TestClient> {
  if (isSQLiteTest) {
    const { client, close } = await createSQLiteDatabase('')
    const testClient = {
      exec: (statements: string) =>
        client.executeMultiple(convertSQLiteStatements(statements)),
      query: (statement: string, args: any[] = []) =>
        client.execute({ sql: statement.replace(/\$(\d)/g, '?$1'), args }),
      close
    } as unknown as TestClient
    clients.set(testClient, client)
    return testClient
  } else if (isMySQLTest) {
    const { pool, connection, close } = await createMySQLDatabase('')
    const testClient = {
      exec: (statements: string) =>
        connection.query(convertMySQLStatements(statements)),
      async query(statement: string, args: any[] = []) {
        const [rows] = await connection.query(
          statement.replace(/\$\d/g, '?'),
          args
        )
        return { rows }
      },
      close
    } as unknown as TestClient
    clients.set(testClient, pool)
    return testClient
  } else {
    return PGlite.create()
  }
}

// Give the others the type of one, since the tests only use what they share:
const driver = (
  isSQLiteTest ? drizzleSQLite : isMySQLTest ? drizzleMySQL : null
) as typeof drizzleSQLite | null

export const drizzle = (

    driver
      ? Object.assign(
          ({ client, ...config }: { client: TestClient }) =>
            driver({ client: clients.get(client) as any, ...config }),
          { mock: driver.mock }
        )
      : drizzlePostgres

) as typeof drizzlePostgres

export function execute(database: DrizzleDb, statement: SQL) {
  return isSQLiteTest ? database.run(statement) : database.execute(statement)
}

// Inserts one or more rows, and returns them as they are stored:
export async function insertRows<TTable extends Table>(
  database: DrizzleDb,
  table: TTable,
  values: InferInsertModel<TTable> | InferInsertModel<TTable>[]
): Promise<InferSelectModel<TTable>[]> {
  const rows = [values].flat() as Record<string, any>[]
  if (isMySQLTest) {
    // MySQL only returns the id of a row, so read it again:
    const [primaryKey] = getDialect(table).getTableConfig(table).primaryKeys
    const [name, column] = Object.entries(getColumns(table)).find(
      ([, column]) => column.primary || primaryKey?.columns.includes(column)
    )!
    const stored = []
    for (const row of rows) {
      const [{ insertId }] = await database.insert(table).values(row)
      const [record] = await database
        .select()
        .from(table)
        .where(eq(column, row[name] ?? insertId))
      stored.push(record)
    }
    return stored
  } else {
    return database.insert(table).values(rows).returning()
  }
}

// Creates a SQLite database in a temporary file, since the one in memory only
// has a single connection, which transactions take:
export async function createSQLiteDatabase(statements: string) {
  const directory = mkdtempSync(join(tmpdir(), 'dito-drizzle-'))
  const client = createClient({ url: `file:${join(directory, 'test.db')}` })
  await client.executeMultiple(`PRAGMA journal_mode = WAL;\n${statements}`)
  return {
    client,
    database: (relations?: any): DrizzleDb =>
      drizzleSQLite({ client, relations }),
    async close() {
      client.close()
      rmSync(directory, { recursive: true, force: true })
    }
  }
}

// Creates a database of its own on the server of the tests:
export async function createMySQLDatabase(statements: string) {
  const database = `dito_test_${randomUUID().replaceAll('-', '')}`
  // Take names in double quotes, but only in the statements of the tests:
  const connection = await createConnection({
    uri: mysqlUrl!,
    multipleStatements: true
  })
  await connection.query(`
    CREATE DATABASE ${database};
    USE ${database};
    SET sql_mode = concat(@@sql_mode, ',ANSI_QUOTES');
    ${statements}
  `)
  const pool = createPool({ uri: mysqlUrl!, database })
  return {
    pool,
    connection,
    database: (relations?: any): DrizzleDb =>
      drizzleMySQL({ client: pool, relations }),
    async close() {
      await pool.end()
      await connection.query(`DROP DATABASE ${database}`)
      await connection.end()
    }
  }
}

// Converts the statements of the tests that MySQL writes differently:
function convertMySQLStatements(statements: string) {
  const converted = statements
    // Quote what is a word of its own on MySQL:
    .replace(/(?<=[(,]\s*)key\b(?= \w|[,)])/g, '"key"')
    .replace(
      /\b(BIG)?SERIAL PRIMARY KEY\b/gi,
      (_, big = '') => `${big}INT AUTO_INCREMENT PRIMARY KEY`
    )
    .replace(/\bSERIAL\b/gi, 'INT AUTO_INCREMENT UNIQUE')
    .replace(/\bTIMESTAMP(TZ| WITH TIME ZONE)?\b/gi, 'DATETIME(3)')
    .replace(/\bNOW\(\)/gi, '(UTC_TIMESTAMP(3))')
    .replace(/::jsonb?\b/gi, '')
    .replace(/(\w+(?:\(\d+\))?)(?:\[\])+/g, 'JSON')
    .replace(/\bJSONB\b/gi, 'JSON')
    .replace(/\bJSON\b([^,\n]*?) DEFAULT ('[^']*')/gi, 'JSON$1 DEFAULT ($2)')
    .replace(/\bUUID\b/gi, 'VARCHAR(36)')
    .replace(/\bNUMERIC\b(?!\()/gi, 'DECIMAL(20, 4)')
    // Keys need a length:
    .replace(/\bTEXT\b/g, 'VARCHAR(255)')
    // MySQL ignores the references of columns, so make them the table's:
    .replace(
      /(?<=[(,]\s*)("?(?!FOREIGN|CONSTRAINT)\w+"?)( [^,;]*?) (REFERENCES \w+\s?\(\w+\)(?: ON (?:DELETE|UPDATE) (?:CASCADE|RESTRICT|SET NULL))*)/gi,
      '$1$2, FOREIGN KEY ($1) $3'
    )
    .replace(
      /\bTRUNCATE (?:TABLE )?([\w\s,]+?) RESTART IDENTITY(?: CASCADE)?/gi,
      (_, names: string) =>
        [
          'SET foreign_key_checks = 0',
          ...names.split(',').map(name => `TRUNCATE TABLE ${name.trim()}`),
          'SET foreign_key_checks = 1'
        ].join(';\n')
    )
  if (/(?<!FOREIGN KEY \("?\w+"?\)\s+)REFERENCES/i.test(converted)) {
    throw new Error(`Unable to convert the references in: ${converted}`)
  }
  return converted
}

// Converts the statements of the tests that SQLite writes differently:
function convertSQLiteStatements(statements: string) {
  return addForeignKeys(statements)
    .replace(
      /\b(BIG)?SERIAL PRIMARY KEY\b/gi,
      'INTEGER PRIMARY KEY AUTOINCREMENT'
    )
    .replace(/\bSERIAL\b/gi, 'INTEGER')
    .replace(/\bTIMESTAMP(TZ| WITH TIME ZONE)?\b/gi, 'INTEGER')
    .replace(/::jsonb?\b/gi, '')
    .replace(/\bJSONB?\b/gi, 'TEXT')
    .replace(/(\w+(?:\(\d+\))?)(?:\[\])+/g, 'TEXT')
    .replace(
      /\bNOW\(\)/gi,
      `(cast((julianday('now') - 2440587.5) * 86400000 as integer))`
    )
    .replace(
      /\bTRUNCATE (?:TABLE )?([\w\s,]+?) RESTART IDENTITY(?: CASCADE)?/gi,
      (_, names: string) => {
        const tables = names.split(',').map(name => name.trim())
        return [
          'PRAGMA foreign_keys = OFF',
          ...tables.map(table => `DELETE FROM ${table}`),
          `DELETE FROM sqlite_sequence WHERE name IN (${
            tables.map(table => `'${table}'`).join(', ')
          })`,
          'PRAGMA foreign_keys = ON'
        ].join(';\n')
      }
    )
}

// Moves foreign keys that are added later to their columns, as SQLite can't
// add them, but takes those to tables that don't exist yet:
function addForeignKeys(statements: string) {
  const foreignKeys: [table: string, column: string, reference: string][] = []
  const others = statements.replace(
    /ALTER TABLE (\w+)\s+ADD CONSTRAINT \w+\s+FOREIGN KEY \((\w+)\) (REFERENCES [^;]+);/g,
    (_, table: string, column: string, reference: string) => {
      foreignKeys.push([table, column, reference])
      return ''
    }
  )
  return foreignKeys.reduce(
    (statements, [table, column, reference]) =>
      statements.replace(
        new RegExp(`(CREATE TABLE ${table} \\([^;]*?\\b${column} \\w+)`),
        `$1 ${reference}`
      ),
    others
  )
}
