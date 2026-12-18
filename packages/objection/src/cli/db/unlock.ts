import pico from 'picocolors'
import type { Knex } from 'knex'

export async function unlock(knex: Knex) {
  await knex.migrate.forceFreeMigrationsLock()
  console.info(
    pico.green(`Successfully unlocked the migrations lock table`)
  )
  return true
}
