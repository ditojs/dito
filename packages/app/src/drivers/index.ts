import { SQLiteClient } from './SQLiteClient.ts'
import { PostgreSQLClient } from './PostgreSQLClient.ts'

// Map knex client names to dito's own client classes:
export const drivers = {
  'better-sqlite3': SQLiteClient,
  'postgresql': PostgreSQLClient
}
