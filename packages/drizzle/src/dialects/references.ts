import { is, Table } from 'drizzle-orm'
import type { Dialect } from './index.ts'

// Finds all tables of the schema that refer to the table, directly or through
// others, before those they refer to, and the table itself:
export function getReferringTables(
  table: Table,
  schema: Record<string, unknown>,
  getTableConfig: Dialect['getTableConfig']
) {
  const tables = Object.values(schema).filter(value => is(value, Table))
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
