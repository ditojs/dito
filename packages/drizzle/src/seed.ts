import { sql } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { asArray, isPlainObject } from '@ditojs/utils'
import type { DrizzleAdapter } from './adapter.ts'
import { insertRecord } from './save.ts'
import type { AnyModel, DrizzleDb, Row } from './types.ts'

export async function seedModel(
  adapter: DrizzleAdapter,
  modelName: string,
  data: unknown
): Promise<unknown[]> {
  if (!Object.hasOwn(adapter.models, modelName)) {
    throw new Error(`Unknown model: '${modelName}'.`)
  }
  const model = adapter.models[modelName]
  // Truncate and seed inserts share one transaction so a failed seed leaves
  // the existing data intact instead of an empty table.
  return adapter.db.transaction(async (transaction: DrizzleDb) => {
    await transaction.execute(
      sql`TRUNCATE TABLE ${model.table} RESTART IDENTITY CASCADE`
    )
    const items = asArray(data) as Row[]
    const ids: unknown[] = []
    for (const item of items) {
      ids.push(
        await insertRecord(adapter, transaction, model, item, {
          graph: true,
          fromClient: false,
          insertRelated: true
        })
      )
    }
    const seededModels = new Set<AnyModel>()
    collectSeededModels(model, items, seededModels)
    for (const seededModel of seededModels) {
      await syncSequence(transaction, seededModel)
    }
    return ids
  })
}

function collectSeededModels(
  model: AnyModel,
  items: Row[],
  seededModels: Set<AnyModel>
) {
  seededModels.add(model)
  for (const item of items) {
    if (!isPlainObject(item)) continue
    for (const [name, relation] of Object.entries(model.relations)) {
      const value = item[name]
      if (value != null) {
        collectSeededModels(relation.model, asArray(value), seededModels)
      }
    }
  }
}

// Advance PostgreSQL serial/identity sequences past explicitly seeded ids so
// subsequent auto-generated inserts do not collide:
async function syncSequence(transaction: DrizzleDb, model: AnyModel) {
  const idColumn = model.getColumn(model.idColumn)
  if (!/^(?:number|bigint) int/.test(idColumn.dataType)) return
  const { name, schema } = getTableConfig(model.table)
  const quote = (ident: string) => `"${ident.replaceAll('"', '""')}"`
  const qualifiedTable = schema
    ? `${quote(schema)}.${quote(name)}`
    : quote(name)
  await transaction.execute(sql`
    SELECT setval(
      pg_get_serial_sequence(${qualifiedTable}, ${idColumn.name}),
      GREATEST(COALESCE((SELECT MAX(${idColumn}) FROM ${model.table}), 1), 1),
      COALESCE((SELECT MAX(${idColumn}) >= 1 FROM ${model.table}), false)
    )
    WHERE pg_get_serial_sequence(${qualifiedTable}, ${
      idColumn.name
    }) IS NOT NULL
  `)
}
