import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { createClient, type Client } from '@libsql/client'
import type { SQL } from 'drizzle-orm'
import { drizzle as drizzleSQLite } from 'drizzle-orm/libsql'
import { drizzle as drizzlePostgres } from 'drizzle-orm/pglite'
import type { DrizzleDb } from '../types.ts'

// The tests are written for Postgres, and run on SQLite with
// `DITO_TEST_DB=sqlite`, through the functions here and in `tables.ts`:
export const isSQLiteTest = process.env.DITO_TEST_DB === 'sqlite'

const sqliteClients = new WeakMap<object, Client>()

// A client of PGlite, or its methods that the tests use on SQLite:
export type TestClient = PGlite

export async function createTestClient(): Promise<TestClient> {
  if (isSQLiteTest) {
    const { client, close } = await createSQLiteDatabase('')
    const testClient = {
      exec: (statements: string) =>
        client.executeMultiple(convertStatements(statements)),
      query: (statement: string, args: any[] = []) =>
        client.execute({ sql: statement.replace(/\$(\d)/g, '?$1'), args }),
      close
    } as unknown as TestClient
    sqliteClients.set(testClient, client)
    return testClient
  } else {
    return PGlite.create()
  }
}

export const drizzle = (

    isSQLiteTest
      ? Object.assign(
          ({ client, ...config }: { client: TestClient }) =>
            drizzleSQLite({ client: sqliteClients.get(client)!, ...config }),
          { mock: drizzleSQLite.mock }
        )
      : drizzlePostgres

) as typeof drizzlePostgres

export function execute(database: DrizzleDb, statement: SQL) {
  return isSQLiteTest ? database.run(statement) : database.execute(statement)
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

// Converts the statements of the tests that SQLite writes differently:
function convertStatements(statements: string) {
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
