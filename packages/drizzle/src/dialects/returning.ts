import { and, eq, sql } from 'drizzle-orm'
import type { Dialect } from './index.ts'

// What databases share that return the rows they write and sort null values
// first or last:
export const returningDialect = {
  getIdAdvice() {
    return null
  },

  isGeneratedId(column) {
    return column.hasDefault
  },

  orderNulls(order, column, position) {
    return position === 'first'
      ? sql`${order} nulls first`
      : sql`${order} nulls last`
  },

  async insert(database, { table }, values) {
    const [row] = await database.insert(table).values(values).returning()
    return row
  },

  async update(database, model, id, values, condition) {
    const [row] = await database
      .update(model.table)
      .set(values)
      .where(and(eq(model.getColumn(model.idColumn), id), condition))
      .returning()
    return row
  },

  async updateRows(database, table, values, where, column) {
    const rows = await database
      .update(table)
      .set(values)
      .where(where)
      .returning({ value: column })
    return rows.length
  },

  async deleteRows(database, table, where, column) {
    const rows = await database
      .delete(table)
      .where(where)
      .returning({ value: column })
    return rows.length
  }
} satisfies Partial<Dialect>
