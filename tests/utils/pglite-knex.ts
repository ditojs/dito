// tests/utils/pglite-knex.ts
import { types } from '@electric-sql/pglite'
import { parsePlainDate } from '@ditojs/utils'
import ClientPGLite from './pglite-client.js'

export function createPGliteKnex() {
  const { TZ } = process.env
  return {
    client: ClientPGLite,
    dialect: 'postgres',
    connection: {
      // Parse dates as local midnight, like the `pg` driver does.
      parsers: { [types.DATE]: parsePlainDate },
      // Use the process timezone for the database too, like a typical
      // deployment does.
      ...(TZ && { postgresqlconf: `timezone = '${TZ}'` })
    }
  }
}
