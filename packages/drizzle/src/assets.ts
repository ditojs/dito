import { getTableName, or, sql, type Column } from 'drizzle-orm'
import {
  clone,
  getValueAtDataPath,
  isPlainObject,
  isString,
  mapConcurrently,
  normalizeDataPath,
  parseDataPath,
  setValueAtDataPath
} from '@ditojs/utils'
import type { AssetFile, Storage } from '@ditojs/app'
import {
  escapeLike,
  formatDatabaseFile,
  getAssetFiles
} from '@ditojs/app/internal'
import type { DrizzleAdapter } from './adapter.ts'
import type { AssetFieldConfig, DrizzleDb, Model, Row } from './types.ts'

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
  const database = transaction ?? adapter.getCurrentDatabase()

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
      const fields: Record<string, Column> = {
        [model.idColumn]: model.getColumn(model.idColumn)
      }
      for (const columnName of columnNames) {
        fields[columnName] = model.getColumn(columnName)
      }
      let query = database.select(fields).from(model.table)
      if (keys) {
        // Find the records that contain the keys in their JSON text, and match
        // the files exactly below:
        const conditions = columnNames.map(columnName => {
          const column = model.getColumn(columnName)
          // SQLite limits how deep conditions are, so group them by column:
          return or(
            ...keys.map(key => {
              const pattern = `%${
                escapeLike(JSON.stringify(key).slice(1, -1))
              }%`
              return sql`${model.dialect.castToText(column)} LIKE ${
                pattern
              } ESCAPE '!'`
            })
          )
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
          const targetStorage = adapter.app.getStorage(config.storage)
          if (targetStorage) {
            setFileUrl(targetStorage, file)
          }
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

// Only objects with a key are files, not the empty ones of forms:
export function isAssetFile(value: unknown): value is AssetFile {
  return isPlainObject(value) && isString(value.key)
}

export function setFileUrl(storage: Storage, file: unknown) {
  if (isAssetFile(file)) {
    const url = storage.getFileUrl(file)
    if (url) {
      file.url = url
    } else {
      delete file.url
    }
  }
}

export function setAssetRowUrls(adapter: DrizzleAdapter, rows: Row[]) {
  for (const row of rows) {
    if (typeof row.storage === 'string' && row.file != null) {
      const storage = adapter.app.getStorage(row.storage)
      if (storage) {
        setFileUrl(storage, row.file)
      }
    }
  }
}

// Set the current storage `url` on the asset files of loaded or returned rows,
// replacing or removing any stale stored `url` while keeping files plain:
export function setAssetUrls(model: Model, rows: Row[]) {
  const { adapter } = model
  if (adapter && rows.length > 0) {
    if (adapter.assetModel === model) {
      setAssetRowUrls(adapter, rows)
    }
    const dataPaths = Object.keys(model.assets)
    if (dataPaths.length > 0) {
      for (const row of rows) {
        for (const { file, dataPath } of getAssetFiles(row, dataPaths)) {
          const storage = adapter.app.getStorage(model.assets[dataPath].storage)
          if (storage) {
            setFileUrl(storage, file)
          }
        }
      }
    }
  }
}

// Strip `url` and `signature` from asset files before writing, cloning only
// the columns that hold files so caller and hook data stay untouched:
export function formatDatabaseRow(model: Model, values: Row): Row {
  const dataPaths = Object.keys(model.assets)
  const entries = [
    ...(
      model.adapter?.assetModel === model && values.file != null
        ? [{ file: values.file, path: 'file' }]
        : []
    ),
    ...(dataPaths.length > 0 ? getAssetFiles(values, dataPaths) : [])
  ].filter(({ file }) => isString(file?.key))
  if (entries.length > 0) {
    const result: Row = { ...values }
    const cloned = new Set<string>()
    for (const { path } of entries) {
      const [column] = parseDataPath(path)
      if (!cloned.has(column)) {
        cloned.add(column)
        result[column] = clone(values[column])
      }
      setValueAtDataPath(
        result,
        path,
        formatDatabaseFile(getValueAtDataPath(result, path))
      )
    }
    return result
  }
  return values
}
