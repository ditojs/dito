import { getTableName, or, sql } from 'drizzle-orm'
import type { PgColumn } from 'drizzle-orm/pg-core'
import {
  mapConcurrently,
  normalizeDataPath,
  parseDataPath
} from '@ditojs/utils'
import type { AssetFile } from '@ditojs/app'
import { escapeLike, getAssetFiles } from '@ditojs/app/internal'
import type { DrizzleAdapter } from './adapter.ts'
import type { AssetFieldConfig, DrizzleDb, Row } from './types.ts'

export interface AssetReference {
  key: string
  file: AssetFile
  model: string
  id: unknown
  dataPath: string
  storage: string
  config: AssetFieldConfig
}

export async function getAssetReferences(
  adapter: DrizzleAdapter,
  {
    models,
    storage = null,
    keys = null,
    transaction = null
  }: {
    models?: string[]
    storage?: string | null
    keys?: string[] | null
    transaction?: DrizzleDb | null
  } = {}
): Promise<AssetReference[]> {
  const modelNames = models ?? Object.keys(adapter.models)
  const references: AssetReference[] = []
  const keySet = keys && new Set(keys)
  const database = transaction ?? adapter.db

  await mapConcurrently(modelNames, async modelName => {
    const model = adapter.models[modelName]
    if (!model) {
      throw new Error(`Unknown model: '${modelName}'.`)
    }
    const allDataPaths = Object.keys(model.assets)
    const dataPaths = allDataPaths.filter(
      dataPath => !storage || model.assets[dataPath].storage === storage
    )
    if (dataPaths.length === 0) return

    if (keys && keys.length === 0) return
    const columnNames = [
      ...new Set(dataPaths.map(dataPath => parseDataPath(dataPath)[0]))
    ]
    const hasRootWildcard = columnNames.some(column => column.startsWith('*'))
    let rows: Row[]
    if (hasRootWildcard) {
      rows = await database.select().from(model.table)
    } else {
      const fields: Record<string, PgColumn> = {
        [model.idColumn]: model.getColumn(model.idColumn)
      }
      for (const columnName of columnNames) {
        fields[columnName] = model.getColumn(columnName)
      }
      let query = database.select(fields).from(model.table)
      if (keys) {
        // Find the records that contain the keys in their JSON text, and match
        // the files exactly below:
        const conditions = columnNames.flatMap(columnName => {
          const column = model.getColumn(columnName)
          return keys.map(key => {
            const pattern = `%${
              escapeLike(JSON.stringify(key).slice(1, -1))
            }%`
            return sql`${column}::text LIKE ${pattern} ESCAPE '!'`
          })
        })
        query = query.where(or(...conditions))
      }
      rows = await query
    }

    for (const row of rows) {
      // Find the files through all data paths, as each location belongs to the
      // first one, also when `storage` filters that one out:
      for (const { file, path, dataPath } of getAssetFiles(row, allDataPaths)) {
        const config = model.assets[dataPath]
        if (
          (!storage || config.storage === storage) &&
          (!keySet || keySet.has(file.key))
        ) {
          references.push({
            key: file.key,
            file,
            model: modelName,
            id: row[model.idColumn],
            dataPath: path,
            storage: config.storage,
            config
          })
        }
      }
    }
  })

  return references
}

export function getAssetConfig(
  adapter: DrizzleAdapter,
  {
    models,
    normalizeDbNames = false
  }: {
    models?: string[]
    normalizeDbNames?: boolean
  } = {}
): Record<string, Record<string, Record<string, AssetFieldConfig>>> {
  const modelNames = models ?? Object.keys(adapter.models)
  const assetConfig: Record<
    string,
    Record<string, Record<string, AssetFieldConfig>>
  > = {}
  for (const modelName of modelNames) {
    const model = adapter.models[modelName]
    if (!model) {
      throw new Error(`Unknown model: '${modelName}'.`)
    }
    if (Object.keys(model.assets).length > 0) {
      const normalizedModelName = normalizeDbNames
        ? getTableName(model.table)
        : modelName
      const convertedAssets: Record<
        string,
        Record<string, AssetFieldConfig>
      > = {}
      for (const [assetDataPath, config] of Object.entries(model.assets)) {
        const [head, ...rest] = parseDataPath(assetDataPath)
        if (head in model.relations) {
          throw new Error('Assets on nested relations are not supported')
        } else if (head.startsWith('*')) {
          const dataPath = normalizeDataPath([head, ...rest])
          const assetConfigs = (convertedAssets[head] ||= {})
          assetConfigs[dataPath] = config
        } else if (head in model.columns) {
          const normalizedName = normalizeDbNames
            ? model.columns[head].name
            : head
          const dataPath = normalizeDataPath([normalizedName, ...rest])
          const assetConfigs = (convertedAssets[normalizedName] ||= {})
          assetConfigs[dataPath] = config
        }
      }
      assetConfig[normalizedModelName] = convertedAssets
    }
  }
  return assetConfig
}
