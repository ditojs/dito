import type { ObjectionAdapter } from '../index.ts'

// Collect the queries that `run()` reads records with:
export async function collectSelects(
  { knex }: ObjectionAdapter,
  run: () => Promise<unknown>
) {
  const selects: string[] = []
  const collectSelect = ({ sql }: { sql: string }) => {
    if (sql.startsWith('select')) {
      selects.push(sql)
    }
  }
  knex.on('query', collectSelect)
  try {
    await run()
  } finally {
    knex.off('query', collectSelect)
  }
  return selects
}
