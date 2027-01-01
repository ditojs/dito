import fs from 'node:fs/promises'
import pico from 'picocolors'
import { groupBy, mapConcurrently, parseFileSize } from '@ditojs/utils'
import type { Application } from './app/Application.ts'
import {
  checkFileExtension,
  checkImportSize,
  fetchImport,
  mergeAssetFile,
  validateAssetOptions,
  type AssetOptions,
  type AssetRecord
} from './assets.ts'
import { AssetError } from './errors/AssetError.ts'
import {
  isUnverifiedImport,
  type AssetFile,
  type AssetFileObject
} from './storage/AssetFile.ts'
import { generatedKeyRegExp, type Storage } from './storage/Storage.ts'
import type { PlainObject } from './types.ts'
import { resolveFileUrl } from './utils/asset.ts'
import {
  checkDuration,
  getDuration,
  subtractDuration
} from './utils/duration.ts'

export interface AppAssetReference {
  key: string
  file: AssetFile
  model: string
  id: unknown
  dataPath: string
  storage: string
  config: Record<string, any>
}

export interface AppRecountResult<
  Asset = any,
  Reference extends AppAssetReference = AppAssetReference
> {
  changed: { asset: Asset; count: number }[]
  missing: { key: string; references: Reference[] }[]
  lost: { key: string; references: Reference[] }[]
}

export interface AppOrphanedFile {
  storage: string
  key: string
  lastModified: Date
  error?: Error
}

export interface AppAdapter {
  models: Record<string, any>
  attach?(app: Application): void
  setup?(): void | Promise<void>
  start?(): void
  stop?(): void | Promise<void>
  // Returns the database table name of `modelName`, used to deduplicate asset
  // references when multiple adapters map the same table:
  getTableName?(modelName: string): string
  getAssetConfig?(options?: {
    models?: string[]
    normalizeDbNames?: boolean
  }): Record<string, Record<string, Record<string, any>>>
  getAssetReferences?(options?: {
    models?: string[]
    storage?: string | null
    keys?: string[] | null
    transaction?: any
  }): Promise<AppAssetReference[]>
  recountAssets?(options?: {
    dryRun?: boolean
    transaction?: any
  }): Promise<AppRecountResult>
  deleteExpiredRecords?(): Promise<void>
  // Returns the asset keys stored by this adapter, or `null` if it has no
  // asset model configured:
  getAssetKeys?(): Promise<string[] | null>
  seedModel?(modelName: string, data: unknown): Promise<unknown[]>
  getConsoleContext?(): {
    globals?: Record<string, unknown>
    examples?: string[]
  }
  commands?: Record<
    string,
    (app: Application, ...args: string[]) => Promise<boolean>
  >
}

export interface AdapterOptions {
  assets?: AssetOptions
  deleteExpiredRecordsEvery?: string | number | false
}

export abstract class Adapter<
  Tx = any,
  Asset extends AssetRecord = AssetRecord,
  Reference extends AppAssetReference = AppAssetReference
> implements AppAdapter {
  #expiryInterval: number | false
  #expiryTimer?: NodeJS.Timeout
  #expiryRunning?: Promise<void>

  protected _app?: Application
  protected _assetOptions: Required<AssetOptions>
  declare models: Record<string, any>

  constructor({
    assets,
    deleteExpiredRecordsEvery = '1h'
  }: AdapterOptions = {}) {
    this._assetOptions = validateAssetOptions(assets)
    this.#expiryInterval = checkDuration(
      'deleteExpiredRecordsEvery',
      deleteExpiredRecordsEvery,
      {
        min: 1,
        // Node fires intervals above about 24.8 days every millisecond:
        max: getDuration('24d')!,
        allowFalse: true,
        usage: 'Use a duration up to 24 days, or `false` to turn it off.'
      }
    )
  }

  get app(): Application {
    if (!this._app) {
      throw new Error(
        'Unable to use the adapter before it is passed to an Application.'
      )
    }
    return this._app
  }

  // @overridable
  attach(app: Application) {
    if (this._app) {
      throw new Error(
        'Unable to attach an adapter to more than one Application.'
      )
    }
    this._app = app
  }

  start() {
    clearInterval(this.#expiryTimer)
    this.#expiryTimer = undefined
    if (this.#expiryInterval !== false) {
      // Nobody awaits the timer, so we emit its errors and skip ticks while a
      // previous run is still in progress:
      this.#expiryTimer = setInterval(() => {
        if (this.#expiryRunning) return
        this.#expiryRunning = this.deleteExpiredRecords()
          .catch(error => this.app.emit('error', error))
          .finally(() => {
            this.#expiryRunning = undefined
          })
      }, this.#expiryInterval).unref()
    }
  }

  async stop() {
    clearInterval(this.#expiryTimer)
    this.#expiryTimer = undefined
    await this.#expiryRunning
  }

  async deleteExpiredRecords() {
    // Delete the records of each source on its own, so that one failing doesn't
    // stop the others, and throw their errors together:
    const errors: unknown[] = []
    for (const cleanup of this._getExpiredRecordCleanups()) {
      try {
        await cleanup()
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, 'Unable to delete all expired records.')
    }
  }

  abstract createAssets(
    storage: Storage,
    files: (AssetFile | AssetFileObject)[],
    count?: number,
    transaction?: Tx | null
  ): Promise<unknown>

  async addForeignAssets(
    storage: Storage,
    files: AssetFile[],
    transaction: Tx | null = null,
    config: PlainObject = {},
    onImported?: (file: AssetFile) => void
  ): Promise<AssetFile[]> {
    const importedFiles: AssetFile[] = []
    if (this._hasAssets() && files.length > 0) {
      const maxBytes = config.maxSize ? parseFileSize(config.maxSize) : Infinity
      const entries = await mapConcurrently(
        Object.entries(groupBy(files, file => file.key)),
        async ([key, group]) => ({
          asset: await this._findAssetByKey(transaction, key),
          group,
          hasUnverifiedImport: group.some(file => isUnverifiedImport(file))
        }),
        { concurrency: storage.concurrency }
      )
      // Check the assets of other storages before any file is read or stored:
      for (const { asset, group, hasUnverifiedImport } of entries) {
        if (asset && asset.storage !== storage.name) {
          const [file] = group
          if (hasUnverifiedImport) {
            throw new AssetError(
              `Invalid asset signature for file '${file.name ?? file.key}'`
            )
          }
          const sourceStorage = this.app.getStorage(asset.storage)
          if (!sourceStorage) {
            throw new AssetError(`Unknown storage: '${asset.storage}'.`)
          }
          // Signatures don't tell who may read a file, so private files stay
          // in their storage:
          if (!sourceStorage.isPublic) {
            throw new AssetError(
              `Unable to copy private file '${
                file.name ?? file.key
              }' to storage '${
                storage.name
              }'`
            )
          }
        }
      }
      await mapConcurrently(
        entries,
        async ({ asset, group, hasUnverifiedImport }) => {
          const mergeFiles = (source: AssetFile | AssetFileObject) => {
            for (const entry of group) {
              mergeAssetFile(entry, source)
            }
          }
          if (asset?.storage !== storage.name || hasUnverifiedImport) {
            const [file] = group
            let importedFile: AssetFile
            if (asset && asset.storage !== storage.name) {
              // Copy assets of other storages under a new key since keys are
              // unique across all storages:
              this.app.logger.info(
                `Asset ${
                  pico.green(`'${file.name}'`)
                } is from storage ${
                  pico.green(`'${asset.storage}'`)
                }, copying to storage ${
                  pico.green(`'${storage.name}'`)
                }...`
              )
              checkImportSize(
                `Unable to copy asset '${file.name}' to storage '${
                  storage.name
                }'`,
                asset.file.size,
                maxBytes
              )
              const data = await this.app
                .getStorage(asset.storage)!
                .readFile(asset.file)
              importedFile = await storage.addFile(
                { ...asset.file, key: storage.getUniqueKey(asset.file.name) },
                data,
                config
              )
            } else if (file.data || file.url) {
              let { data } = file
              if (!data) {
                const url = file.url!
                if (!storage.isImportSourceAllowed(url)) {
                  // Files pointing at this storage's own URL were released;
                  // let the count step report the released-asset error.
                  if (url === storage.getFileUrl(file)) return
                  throw new AssetError(
                    `Unable to import asset from foreign source: '${
                      file.name
                    }' ('${
                      url
                    }'): The source needs to be explicitly allowed.`
                  )
                }
                this.app.logger.info(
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
              if (asset) {
                // Reuse the existing asset when the fetched bytes match:
                const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data)
                if (buffer.equals(await storage.readFile(asset.file))) {
                  mergeFiles(asset.file)
                  return
                }
              }
              // When an unsigned client import collides with an existing key
              // in this storage with different bytes, import under a fresh key
              // instead of overwriting the existing asset:
              const targetFile = asset
                ? { ...file, key: storage.getUniqueKey(file.name) }
                : { ...file }
              checkFileExtension(targetFile, config.extensions)
              importedFile = await storage.addFile(targetFile, data, config)
            } else {
              // Files without data or URL are previously uploaded assets whose
              // row was released; let the count step report that error.
              return
            }
            await this.createAssets(storage, [importedFile], 0, transaction)
            importedFiles.push(importedFile)
            onImported?.(importedFile)
            // Merge the imported file properties back into the file objects so
            // the upcoming DB write and reference counts use the stored asset:
            mergeFiles(importedFile)
          } else {
            // Asset is already stored in this storage and can be reused:
            mergeFiles(asset.file)
          }
        },
        { concurrency: storage.concurrency }
      )
    }
    return importedFiles
  }

  async recountAssets({
    dryRun = false,
    transaction = null
  }: {
    dryRun?: boolean
    transaction?: Tx | null
  } = {}): Promise<AppRecountResult<Asset, Reference>> {
    const changed: { asset: Asset; count: number }[] = []
    const missing: { key: string; references: Reference[] }[] = []
    const lost: { key: string; references: Reference[] }[] = []
    if (this._hasAssets()) {
      await this._withAssetTransaction(transaction, async activeTransaction => {
        // Lock the assets before counting, so that concurrent writes either
        // are counted or change the counts after the recount:
        const assets = await this._listAssets(activeTransaction, {
          forUpdate: !dryRun
        })
        const referencesByKey = groupBy(
          (await getAllAssetReferences(this.app, {
            transaction: activeTransaction,
            adapter: this
          })) as Reference[],
          reference => reference.key
        )
        for (const asset of assets) {
          const count = referencesByKey[asset.key]?.length ?? 0
          if (count !== Number(asset.count)) {
            changed.push({ asset, count })
            if (!dryRun) {
              await this._updateAssetCount(activeTransaction, asset, count)
            }
          }
        }
        // Create the missing assets of referenced files that are still stored,
        // skipping keys already tracked by another adapter's asset table:
        const assetKeys = new Set(assets.map(asset => asset.key))
        const otherAssetKeys = await getAllAssetKeys(this.app, {
          exclude: this
        })
        const storedKeysByStorage: Record<string, Set<string>> = {}
        for (const [key, references] of Object.entries(referencesByKey)) {
          if (!assetKeys.has(key) && !otherAssetKeys.has(key)) {
            const storage = this.app.getStorage(references[0].storage)!
            const storedKeys = (storedKeysByStorage[storage.name] ||= new Set(
              await storage.listKeys()
            ))
            if (storedKeys.has(key)) {
              missing.push({ key, references })
              if (!dryRun) {
                await this.createAssets(
                  storage,
                  [{ ...references[0].file } as AssetFileObject],
                  references.length,
                  activeTransaction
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

  async releaseUnusedAssets({
    olderThan = null,
    transaction = null,
    concurrency = 8
  }: {
    olderThan?: number | string | false | null
    transaction?: Tx | null
    concurrency?: number
  } = {}): Promise<Asset[]> {
    // Fail on invalid durations like the asset options, as they would delete
    // all unused assets:
    if (olderThan !== null) {
      checkDuration('olderThan', olderThan, {
        min: 0,
        allowFalse: true,
        usage: 'Use a duration, or `false` to keep the assets.'
      })
    }
    // Calculate the date math in JS instead of SQL, as there is no easy
    // cross-SQL way to do `now() - interval X hours`:
    const getDate = (duration: number | string | false) =>
      duration === false ? null : subtractDuration(new Date(), duration)
    const unusedBefore = getDate(
      olderThan ?? this._assetOptions.deleteUnusedAfter
    )
    const unsavedBefore = getDate(
      olderThan ?? this._assetOptions.deleteUnsavedAfter
    )
    if (this._hasAssets() && (unusedBefore || unsavedBefore)) {
      return this._withAssetTransaction(
        transaction,
        async activeTransaction => {
          const orphanedAssets = await this._findUnusedAssets(
            activeTransaction,
            { unusedBefore, unsavedBefore }
          )
          const unusedAssets: Asset[] = []
          // Databases limit how many keys a query can look for:
          for (const assets of getBatches(orphanedAssets)) {
            // Counts can be too low, e.g. after writes that skip the model
            // hooks, so only release the assets that no data references
            // anymore, and correct the counts of the others:
            const referencesByKey = groupBy(
              await getAllAssetReferences(this.app, {
                keys: assets.map(asset => asset.key),
                transaction: activeTransaction,
                adapter: this
              }),
              'key'
            )
            for (const asset of assets) {
              const count = referencesByKey[asset.key]?.length
              if (count) {
                this.app.logger.warn(
                  `Asset ${
                    pico.green(`'${asset.file.name}'`)
                  } has ${count} references but a count of 0, correcting it.`
                )
                await this._updateAssetCount(activeTransaction, asset, count)
              } else {
                unusedAssets.push(asset)
              }
            }
          }
          // Files can't be rolled back, so remove them once all is checked:
          const unusedKeys = await mapConcurrently(
            unusedAssets,
            async asset => {
              try {
                await this.app
                  .getStorage(asset.storage)!
                  .removeFile(asset.file)
              } catch (error) {
                this.app.emit('error', error)
                asset.error = error
              }
              return asset.key
            },
            { concurrency }
          )
          for (const keys of getBatches(unusedKeys)) {
            await this._deleteAssetsByKeys(activeTransaction, keys)
          }
          return unusedAssets
        }
      )
    }
    return []
  }

  async findOrphanedFiles(
    options?: Parameters<typeof findAppOrphanedFiles>[1]
  ): Promise<AppOrphanedFile[]> {
    return this._hasAssets() ? findAppOrphanedFiles(this.app, options) : []
  }

  protected abstract _hasAssets(): boolean

  protected abstract _findAssetByKey(
    transaction: Tx | null,
    key: string
  ): Promise<Asset | null>

  protected abstract _listAssets(
    transaction: Tx,
    options: { forUpdate: boolean }
  ): Promise<Asset[]>

  protected abstract _updateAssetCount(
    transaction: Tx,
    asset: Asset,
    count: number
  ): Promise<void>

  protected abstract _findUnusedAssets(
    transaction: Tx,
    options: { unusedBefore: Date | null; unsavedBefore: Date | null }
  ): Promise<Asset[]>

  protected abstract _deleteAssetsByKeys(
    transaction: Tx,
    keys: string[]
  ): Promise<void>

  protected abstract _withAssetTransaction<T>(
    transaction: Tx | null,
    callback: (transaction: Tx) => Promise<T>
  ): Promise<T>

  protected abstract _getExpiredRecordCleanups(): (() => Promise<unknown>)[]
}

function getBatches<T>(items: T[], size = 100): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size)
  )
}

// Unions `getAssetReferences()` across all adapters on `app`, deduplicating
// references to the same database table, row, dataPath, and key when two
// adapters map the same table during an incremental migration.
export async function getAllAssetReferences(
  app: Application,
  {
    storage = null,
    keys = null,
    transaction = null,
    adapter
  }: {
    storage?: string | null
    keys?: string[] | null
    transaction?: any
    adapter?: AppAdapter
  } = {}
): Promise<AppAssetReference[]> {
  const adapters = Object.values<AppAdapter>(app.adapters)
  if (adapters.length === 0) return []
  if (adapters.length === 1) {
    return (
      (await adapters[0].getAssetReferences?.({
        storage,
        keys,
        transaction: adapters[0] === adapter ? transaction : null
      })) ?? []
    )
  }
  const seen = new Set<string>()
  const references: AppAssetReference[] = []
  for (const current of adapters) {
    if (!current.getAssetReferences) continue
    const refs = await current.getAssetReferences({
      storage,
      keys,
      transaction: current === adapter ? transaction : null
    })
    const tableByModel = new Map<string, string>()
    for (const ref of refs) {
      let table = tableByModel.get(ref.model)
      if (table === undefined) {
        const mapped = current.getTableName?.(ref.model)
        if (mapped) {
          table = mapped
        } else {
          const config = current.getAssetConfig?.({
            models: [ref.model],
            normalizeDbNames: true
          })
          table = (config && Object.keys(config)[0]) || ref.model
        }
        tableByModel.set(ref.model, table)
      }
      const dedupeKey = `${table}\0${normalizeRefId(ref.id)}\0${
        ref.dataPath
      }\0${ref.key}`
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey)
        references.push(ref)
      }
    }
  }
  return references
}

function normalizeRefId(id: unknown): string {
  return Array.isArray(id)
    ? id.map(part => String(part)).join('\x1f')
    : String(id)
}

// Unions `getAssetKeys()` across registered adapters (optionally excluding the
// calling adapter, which already queried its own asset table inside its trx):
export async function getAllAssetKeys(
  app: Application,
  { exclude }: { exclude?: AppAdapter } = {}
): Promise<Set<string>> {
  const keys = new Set<string>()
  for (const current of Object.values<AppAdapter>(app.adapters)) {
    if (current === exclude || !current.getAssetKeys) continue
    const adapterKeys = await current.getAssetKeys()
    if (adapterKeys) {
      for (const key of adapterKeys) {
        keys.add(key)
      }
    }
  }
  return keys
}

export async function findAppOrphanedFiles(
  app: Application,
  {
    storages = Object.keys(app.storages),
    olderThan = '24h',
    remove = false,
    concurrency = 8
  }: {
    storages?: string[]
    olderThan?: number | string
    remove?: boolean
    concurrency?: number
  } = {}
): Promise<AppOrphanedFile[]> {
  // Fail on invalid durations, as some would count as 0:
  const duration = checkDuration('olderThan', olderThan, {
    min: 0,
    usage: 'Use a duration.'
  })
  const orphaned: AppOrphanedFile[] = []
  const adapters = Object.values<AppAdapter>(app.adapters)
  const modifiedBefore = subtractDuration(new Date(), duration)
  // List the files before reading the assets and references, so that the
  // files of writes that commit in between aren't counted as orphaned:
  const filesByStorage: Record<string, { key: string; lastModified: Date }[]> =
    {}
  for (const name of storages) {
    const storage = app.getStorage(name)
    if (!storage) {
      throw new AssetError(`Unknown storage: '${name}'.`)
    }
    filesByStorage[name] = await storage.listFiles()
  }
  const assetKeys = new Set<string>()
  let hasAssetModel = false
  for (const adapter of adapters) {
    const keys = await adapter.getAssetKeys?.()
    if (keys !== null && keys !== undefined) {
      hasAssetModel = true
      for (const key of keys) {
        assetKeys.add(key)
      }
    }
  }
  if (!hasAssetModel) {
    return orphaned
  }
  const references = await getAllAssetReferences(app)
  const referencedKeys = new Set(references.map(reference => reference.key))
  for (const [storage, files] of Object.entries(filesByStorage)) {
    for (const { key, lastModified } of files) {
      // Only count keys in the format that Dito generates, to skip the
      // other files of folders and buckets, e.g. under S3 prefixes:
      if (
        generatedKeyRegExp.test(key) &&
        !assetKeys.has(key) &&
        !referencedKeys.has(key) &&
        lastModified <= modifiedBefore
      ) {
        orphaned.push({ storage, key, lastModified })
      }
    }
  }
  if (remove) {
    await mapConcurrently(
      orphaned,
      async file => {
        try {
          await app.getStorage(file.storage)!.removeFile({ key: file.key })
        } catch (error) {
          app.emit('error', error)
          file.error = error as Error
        }
      },
      { concurrency }
    )
  }
  return orphaned
}
