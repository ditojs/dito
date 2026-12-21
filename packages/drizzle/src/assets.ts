import fs from 'node:fs/promises'
import {
  and,
  eq,
  getColumns,
  getTableName,
  inArray,
  lte,
  ne,
  or,
  sql
} from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import pico from 'picocolors'
import {
  asArray,
  formatFileSize,
  getEntriesAtDataPath,
  groupBy,
  isArray,
  isPlainObject,
  isString,
  mapConcurrently,
  normalizeDataPath,
  parseDataPath,
  parseFileSize
} from '@ditojs/utils'
import {
  AssetError,
  AssetFile,
  type Storage
} from '@ditojs/app'
import {
  checkDuration,
  findAppOrphanedFiles,
  getAllAssetKeys,
  getAllAssetReferences,
  isUnverifiedImport,
  resolveFileUrl,
  subtractDuration
} from '@ditojs/app/internal'
import type { DrizzleAdapter } from './adapter.ts'
import type { AnyModel, AssetFieldConfig, DrizzleDb, Row } from './types.ts'

export interface AssetOptions {
  deleteUnusedAfter?: string | number | false
  deleteUnsavedAfter?: string | number | false
}

export interface AssetReference {
  key: string
  file: AssetFile
  model: string
  id: unknown
  dataPath: string
  storage: string
  config: AssetFieldConfig
}

export interface OrphanedFile {
  storage: string
  key: string
  lastModified: Date
  error?: Error
}

export interface AssetMaintenance {
  getAssetConfig(options?: {
    models?: string[]
    normalizeDbNames?: boolean
  }): Record<string, Record<string, Record<string, AssetFieldConfig>>>
  getAssetReferences(options?: {
    models?: string[]
    storage?: string | null
    keys?: string[] | null
    transaction?: DrizzleDb | null
  }): Promise<AssetReference[]>
  recountAssets(options?: {
    dryRun?: boolean
    transaction?: DrizzleDb | null
  }): Promise<{
    changed: { asset: Row; count: number }[]
    missing: { key: string; references: AssetReference[] }[]
    lost: { key: string; references: AssetReference[] }[]
  }>
  releaseUnusedAssets(options?: {
    olderThan?: number | string | false | null
    transaction?: DrizzleDb | null
    concurrency?: number
  }): Promise<Row[]>
  findOrphanedFiles(options?: {
    storages?: string[]
    olderThan?: number | string
    remove?: boolean
    concurrency?: number
  }): Promise<OrphanedFile[]>
}

const defaultAssetOptions: Required<AssetOptions> = {
  // Only delete unused assets that haven't seen changes for this long, or
  // `false` to keep them:
  deleteUnusedAfter: '24h',
  // Unsaved assets got uploaded but never stored in a model, e.g. when the
  // admin uploads a file but doesn't save the form. This must not be `0`, or
  // uploads would be deleted before their form is saved:
  deleteUnsavedAfter: '24h'
}

const ignoreMissing = () => undefined

export function validateAssetOptions(
  assets?: AssetOptions
): Required<AssetOptions> {
  const assetOptions: Required<AssetOptions> = {
    ...defaultAssetOptions,
    ...assets
  }
  // Fail loudly on unknown or invalid asset options, as falling back to the
  // defaults would delete files that apps mean to keep:
  for (const [key, value] of Object.entries<number | string | false>(
    assetOptions as Record<string, number | string | false>
  )) {
    if (!(key in defaultAssetOptions)) {
      throw new Error(`Unknown asset option: 'assets.${key}'.`)
    }
    const isUnsaved = key === 'deleteUnsavedAfter'
    checkDuration(`assets.${key}`, value, {
      min: isUnsaved ? 1 : 0,
      allowFalse: true,
      usage: `Use a duration${
        isUnsaved ? ' above 0' : ''
      }, or \`false\` to keep the assets.`
    })
  }
  return assetOptions
}

export function createAssetMaintenance(
  getAdapter: () => DrizzleAdapter,
  {
    assetsTable,
    assetOptions
  }: {
    assetsTable?: PgTable
    assetOptions: Required<AssetOptions>
  }
): AssetMaintenance {
  const columns = assetsTable
    ? (getColumns(assetsTable) as Record<string, PgColumn>)
    : null

  const withTransaction = <T>(
    transaction: DrizzleDb | null | undefined,
    callback: (transaction: DrizzleDb) => Promise<T>
  ): Promise<T> =>
    transaction ? callback(transaction) : getAdapter().db.transaction(callback)

  async function getAssetReferences({
    models,
    storage = null,
    keys = null,
    transaction = null
  }: Parameters<AssetMaintenance['getAssetReferences']>[0] = {}) {
    const adapter = getAdapter()
    const modelNames = models ?? Object.keys(adapter.models)
    const references: AssetReference[] = []
    const keySet = keys && new Set(keys)
    const database = transaction ?? adapter.db

    await mapConcurrently(modelNames, async modelName => {
      const model = adapter.models[modelName]
      if (!model) {
        throw new Error(`Unknown model: '${modelName}'.`)
      }
      const dataPaths = Object.keys(model.assets).filter(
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
          // Find the records that contain the keys in their JSON text, and
          // match the files exactly below:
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
        // Find the files through all data paths, as each location belongs
        // to the first one, also when `storage` filters that one out:
        for (const { file, path, dataPath } of getAssetFiles(model, row)) {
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

  async function recountAssets({
    dryRun = false,
    transaction = null
  }: Parameters<AssetMaintenance['recountAssets']>[0] = {}) {
    const adapter = getAdapter()
    const changed: { asset: Row; count: number }[] = []
    const missing: { key: string; references: AssetReference[] }[] = []
    const lost: { key: string; references: AssetReference[] }[] = []
    if (assetsTable && columns && adapter.assets) {
      const assetsStore = adapter.assets
      const { app } = adapter
      await withTransaction(transaction, async activeTransaction => {
        // Lock the assets before counting, so that concurrent writes either
        // are counted or change the counts after the recount:
        const query = activeTransaction.select().from(assetsTable)
        const assets: Row[] = await (dryRun ? query : query.for('update'))
        const referencesByKey = groupBy(
          (await getAllAssetReferences(app, {
            transaction: activeTransaction,
            adapter
          })) as AssetReference[],
          'key'
        )
        for (const asset of assets) {
          const count = referencesByKey[asset.key]?.length ?? 0
          if (count !== Number(asset.count)) {
            changed.push({ asset, count })
            if (!dryRun) {
              await activeTransaction
                .update(assetsTable)
                .set({ count, updatedAt: new Date() })
                .where(eq(columns.key, asset.key))
            }
          }
        }
        // Create the missing assets of referenced files that are still stored,
        // skipping keys already tracked by another adapter's asset table:
        const assetKeys = new Set(assets.map(asset => asset.key))
        const otherAssetKeys = await getAllAssetKeys(app, {
          exclude: adapter
        })
        const storedKeysByStorage: Record<string, Set<string>> = {}
        for (const [key, references] of Object.entries(referencesByKey)) {
          if (!assetKeys.has(key) && !otherAssetKeys.has(key)) {
            const storage = app.getStorage(references[0].storage)!
            const storedKeys = (storedKeysByStorage[storage.name] ||= new Set(
              await storage.listKeys()
            ))
            if (storedKeys.has(key)) {
              missing.push({ key, references })
              if (!dryRun) {
                await assetsStore.createAssets(
                  activeTransaction,
                  storage.name,
                  [references[0].file],
                  references.length
                )
              }
            } else {
              lost.push({ key, references })
            }
          }
        }
      })
    }
    return { changed, missing, lost }
  }

  async function releaseUnusedAssets({
    olderThan = null,
    transaction = null,
    concurrency = 8
  }: Parameters<AssetMaintenance['releaseUnusedAssets']>[0] = {}) {
    // Fail on invalid durations like the asset options, as they would delete
    // all unused assets:
    if (olderThan !== null) {
      checkDuration('olderThan', olderThan, {
        min: 0,
        allowFalse: true,
        usage: 'Use a duration, or `false` to keep the assets.'
      })
    }
    const getDate = (duration: number | string | false) =>
      duration === false ? null : subtractDuration(new Date(), duration)
    const unusedDate = getDate(olderThan ?? assetOptions.deleteUnusedAfter)
    const unsavedDate = getDate(olderThan ?? assetOptions.deleteUnsavedAfter)
    if (!assetsTable || !columns || (!unusedDate && !unsavedDate)) {
      return []
    }
    return withTransaction(transaction, async activeTransaction => {
      const ageCondition = or(
        // Assets that lost their last reference:
        unusedDate
          ? and(
              ne(columns.updatedAt, columns.createdAt),
              lte(columns.updatedAt, unusedDate)
            )
          : undefined,
        // Assets that were uploaded but never saved, protected from being
        // deleted right away when `deleteUnusedAfter` is 0:
        unsavedDate
          ? and(
              eq(columns.updatedAt, columns.createdAt),
              lte(columns.updatedAt, unsavedDate)
            )
          : undefined
      )
      // Make concurrent writes that reference these assets wait:
      const orphanedAssets: Row[] = await activeTransaction
        .select()
        .from(assetsTable)
        .where(and(eq(columns.count, 0), ageCondition))
        .for('update')
      const unusedAssets: Row[] = []
      if (orphanedAssets.length > 0) {
        // Counts can be too low, e.g. after writes that skip the model hooks,
        // so only release the assets that no data references anymore, and
        // correct the counts of the others:
        const adapter = getAdapter()
        const { app } = adapter
        const referencesByKey = groupBy(
          (await getAllAssetReferences(app, {
            keys: orphanedAssets.map(asset => asset.key),
            transaction: activeTransaction,
            adapter
          })) as AssetReference[],
          'key'
        )
        for (const asset of orphanedAssets) {
          const count = referencesByKey[asset.key]?.length
          if (count) {
            app.logger.warn(
              `Asset ${
                pico.green(`'${asset.file.name}'`)
              } has ${count} references but a count of 0, correcting it.`
            )
            await activeTransaction
              .update(assetsTable)
              .set({ count, updatedAt: new Date() })
              .where(eq(columns.key, asset.key))
          } else {
            unusedAssets.push(asset)
          }
        }
      }
      if (unusedAssets.length > 0) {
        const { app } = getAdapter()
        const unusedKeys = await mapConcurrently(
          unusedAssets,
          async asset => {
            try {
              await app.getStorage(asset.storage)!.removeFile(asset.file)
            } catch (error) {
              app.emit('error', error)
              asset.error = error
            }
            return asset.key as string
          },
          { concurrency }
        )
        await activeTransaction
          .delete(assetsTable)
          .where(inArray(columns.key, unusedKeys))
      }
      return unusedAssets
    })
  }

  async function findOrphanedFiles({
    storages,
    olderThan = '24h',
    remove = false,
    concurrency = 8
  }: Parameters<AssetMaintenance['findOrphanedFiles']>[0] = {}) {
    // Fail on invalid durations, as some would count as 0:
    checkDuration('olderThan', olderThan, {
      min: 0,
      usage: 'Use a duration.'
    })
    if (!assetsTable || !columns) {
      return []
    }
    const { app } = getAdapter()
    return findAppOrphanedFiles(app, {
      storages: storages ?? Object.keys(app.storages),
      olderThan,
      remove,
      concurrency
    })
  }

  function getAssetConfig({
    models,
    normalizeDbNames = false
  }: Parameters<AssetMaintenance['getAssetConfig']>[0] = {}) {
    const adapter = getAdapter()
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

  return {
    getAssetConfig,
    getAssetReferences,
    recountAssets,
    releaseUnusedAssets,
    findOrphanedFiles
  }
}

export async function addForeignAssets(
  adapter: DrizzleAdapter,
  storage: Storage,
  files: AssetFile[],
  tx: DrizzleDb,
  config: Partial<AssetFieldConfig> = {},
  onImported?: (file: AssetFile) => void
): Promise<AssetFile[]> {
  const { assets, app } = adapter
  const importedFiles: AssetFile[] = []
  if (!assets || files.length === 0) return importedFiles

  const maxBytes = config.maxSize ? parseFileSize(config.maxSize) : Infinity
  const filesByKey = groupBy(files, file => file.key)
  await mapConcurrently(
    Object.entries(filesByKey),
    async ([key, group]) => {
      const asset = await assets.findByKey(tx, key)
      const hasUnverifiedImport = group.some(file => isUnverifiedImport(file))
      if (asset?.storage !== storage.name || hasUnverifiedImport) {
        const [file] = group
        let importedFile: AssetFile
        if (asset && asset.storage !== storage.name) {
          if (hasUnverifiedImport) {
            throw new AssetError(
              `Invalid asset signature for file '${file.name ?? file.key}'`
            )
          }
          // Copy assets of other storages under a new key since keys are
          // unique across all storages:
          app.logger.info(
            `Asset ${
              pico.green(`'${file.name}'`)
            } is from storage ${
              pico.green(`'${asset.storage}'`)
            }, copying to storage ${
              pico.green(`'${storage.name}'`)
            }...`
          )
          checkImportSize(
            `Unable to copy asset '${file.name}' to storage '${storage.name}'`,
            asset.file.size,
            maxBytes
          )
          const sourceStorage = app.getStorage(asset.storage)
          if (!sourceStorage) {
            throw new AssetError(`Unknown storage: '${asset.storage}'.`)
          }
          const data = await sourceStorage.readFile(asset.file)
          importedFile = await storage.addFile(
            { ...asset.file, key: storage.getUniqueKey(asset.file.name) },
            data,
            config
          )
        } else if (file.data || file.url) {
          let data: Buffer | string | null = file.data
          if (!data) {
            const url = file.url!
            if (!storage.isImportSourceAllowed(url)) {
              // Files pointing at this storage's own URL were released; let
              // `incrementCounts()` report the released-asset error.
              if (url === storage.getFileUrl(file)) return
              throw new AssetError(
                `Unable to import asset from foreign source: '${
                  file.name
                }' ('${
                  url
                }'): The source needs to be explicitly allowed.`
              )
            }
            app.logger.info(
              `Asset ${
                pico.green(`'${file.name}'`)
              } is from a foreign source, fetching from ${
                pico.green(`'${url}'`)
              } and adding to storage ${
                pico.green(`'${storage.name}'`)
              }...`
            )
            if (url.startsWith('file://')) {
              const fileUrl = new URL(resolveFileUrl(url))
              const { size } = await fs.stat(fileUrl)
              checkImportSize(
                `Unable to import asset from '${url}'`,
                size,
                maxBytes
              )
              data = await fs.readFile(fileUrl)
              checkImportSize(
                `Unable to import asset from '${url}'`,
                data.length,
                maxBytes
              )
            } else {
              data = await fetchImport(url, maxBytes)
            }
          } else {
            checkImportSize(
              `Unable to import asset '${file.name}'`,
              Buffer.byteLength(data),
              maxBytes
            )
          }
          // When an unsigned client import collides with an existing key in
          // this storage, import under a fresh key instead of overwriting or
          // reusing the existing asset:
          const targetFile = asset
            ? { ...file, key: storage.getUniqueKey(file.name) }
            : { ...file }
          importedFile = await storage.addFile(targetFile, data, config)
        } else {
          // Files without data or URL are previously uploaded assets whose row
          // was released; let `incrementCounts()` report that error.
          return
        }
        await assets.createAssets(tx, storage.name, [importedFile], 0)
        importedFiles.push(importedFile)
        onImported?.(importedFile)
        // Merge the imported file properties back into the row's file objects
        // so the upcoming DB write and reference counts use the stored asset:
        for (const entry of group) {
          mergeAssetFile(entry, importedFile)
        }
      } else {
        // Asset is already stored in this storage and can be reused:
        for (const entry of group) {
          mergeAssetFile(entry, asset.file)
        }
      }
    },
    { concurrency: storage.concurrency }
  )
  return importedFiles
}

function mergeAssetFile(target: Row, source: AssetFile) {
  for (const [key, value] of Object.entries(source)) {
    if (key !== 'signature' && value !== undefined) {
      target[key] = value
    }
  }
  // Files of private storages have no `url`.
  if (!source.url) delete target.url
}

// Imports follow no redirects, which could leave the allowed sources, store no
// error pages, and give up on slow sources, which hold the transaction open:
async function fetchImport(url: string, maxBytes: number) {
  const response = await fetch(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000)
  })
  const message = `Unable to import asset from '${url}'`
  if (!response.ok) {
    await response.body?.cancel()
    throw new AssetError(`${message}: status ${response.status}`)
  }
  const length = response.headers.get('content-length')
  if (length && +length > maxBytes) {
    await response.body?.cancel()
    checkImportSize(message, +length, maxBytes)
  }
  // Without or with a wrong `Content-Length`, stop reading at the limit:
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body ?? []) {
    size += chunk.length
    checkImportSize(message, size, maxBytes)
    chunks.push(chunk)
  }
  // `fs.writeFile()` expects a Buffer, not a Uint8Array.
  return Buffer.concat(chunks)
}

function checkImportSize(message: string, size: number, maxBytes: number) {
  if (size > maxBytes) {
    throw new AssetError(`${message}: larger than ${formatFileSize(maxBytes)}`)
  }
}

export function getAssetFiles(model: AnyModel, row: Row) {
  const files: { file: AssetFile; path: string; dataPath: string }[] = []
  // Overlapping data paths can reach the same location: it belongs to the
  // first data path that reaches it.
  const filePaths = new Set<string>()
  for (const dataPath of Object.keys(model.assets)) {
    const entries = getEntriesAtDataPath(row, dataPath, ignoreMissing)
    for (const [path, value] of Object.entries(entries)) {
      for (const [index, file] of asArray(value).entries()) {
        const filePath = isArray(value) ? `${path}/${index}` : path
        if (
          (isPlainObject(file) || file instanceof AssetFile) &&
          isString(file.key) &&
          !filePaths.has(filePath)
        ) {
          filePaths.add(filePath)
          files.push({
            file: file as unknown as AssetFile,
            path: filePath,
            dataPath
          })
        }
      }
    }
  }
  return files
}

// Escape the wildcards of `like` patterns, with `!` as the escape character:
function escapeLike(string: string) {
  return string.replace(/[!%_]/g, '!$&')
}
