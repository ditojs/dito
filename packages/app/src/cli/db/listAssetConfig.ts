import type { Application } from '../../app/Application.ts'
import type { AppAdapter } from '../../adapters.ts'
import { extractAdapterArg, selectAdapters } from '../utils.ts'

export async function listAssetConfig(app: Application, ...args: string[]) {
  const { adapterName, rest: modelNames } = extractAdapterArg(args)
  const adapters = selectAdapters(app, adapterName)
  const merged: Record<string, Record<string, Record<string, any>>> = {}

  if (modelNames.length === 0) {
    for (const [, adapter] of adapters) {
      if (!adapter.getAssetConfig) continue
      const config = adapter.getAssetConfig({
        models: Object.keys(adapter.models),
        normalizeDbNames: true
      })
      for (const [table, columns] of Object.entries(config)) {
        merged[table] ??= {}
        for (const [column, paths] of Object.entries(columns)) {
          merged[table][column] = { ...merged[table][column], ...paths }
        }
      }
    }
  } else {
    const modelsByAdapter = new Map<AppAdapter, string[]>()
    for (const modelName of modelNames) {
      const owners = adapters.filter(
        ([, adapter]) => (
          adapter.getAssetConfig && Object.hasOwn(adapter.models, modelName)
        )
      )
      if (owners.length === 0) {
        throw new Error(`Unknown model: '${modelName}'.`)
      }
      if (owners.length > 1) {
        throw new Error(
          `Model '${modelName}' exists in multiple adapters (${
            owners
              .map(([name]) => name)
              .join(', ')
          }): pass --adapter=<name>.`
        )
      }
      const [[, owner]] = owners
      const list = modelsByAdapter.get(owner) ?? []
      list.push(modelName)
      modelsByAdapter.set(owner, list)
    }
    for (const [adapter, models] of modelsByAdapter) {
      const config = adapter.getAssetConfig!({
        models,
        normalizeDbNames: true
      })
      for (const [table, columns] of Object.entries(config)) {
        merged[table] ??= {}
        for (const [column, paths] of Object.entries(columns)) {
          merged[table][column] = { ...merged[table][column], ...paths }
        }
      }
    }
  }

  console.info(JSON.stringify(merged, null, 2))
  return true
}
