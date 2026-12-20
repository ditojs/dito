import pico from 'picocolors'
import type { Knex } from 'knex'

export async function migrate(knex: Knex) {
  const [batch, log] = await knex.migrate.latest()
  console.info(
    log.length === 0
      ? pico.cyan('Already up to date')
      : pico.green(`Batch ${batch} run: ${log.length} migrations\n`) +
        pico.cyan(log.join('\n'))
  )
  return true
}
