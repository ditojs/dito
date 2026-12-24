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
    await model.dialect.clearTables(transaction, model)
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
      await seededModel.dialect.syncSequence(transaction, seededModel)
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
