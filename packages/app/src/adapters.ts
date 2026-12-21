import { mapConcurrently } from '@ditojs/utils'
import type { Application } from './app/Application.ts'
import { AssetError } from './errors/AssetError.ts'
import type { AssetFile } from './storage/AssetFile.ts'
import { generatedKeyRegExp } from './storage/Storage.ts'
import { checkDuration, subtractDuration } from './utils/duration.ts'

export interface AppAssetReference {
  key: string
  file: AssetFile
  model: string
  id: unknown
  dataPath: string
  storage: string
  config: Record<string, any>
}

export interface AppRecountResult {
  changed: { asset: any; count: number }[]
  missing: { key: string; references: AppAssetReference[] }[]
  lost: { key: string; references: AppAssetReference[] }[]
}

export interface AppOrphanedFile {
  storage: string
  key: string
  lastModified: Date
  error?: Error
}

export interface AppAdapter {
  name: string
  // The public adapter instance exposed to console and function seeds:
  adapter?: unknown
  models: Record<string, any>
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

const adaptersKey = Symbol.for('@ditojs/app/adapters')
const adaptersByApp: WeakMap<Application, Map<string, AppAdapter>> = ((
  globalThis as Record<symbol, any>
)[adaptersKey] ??= new WeakMap())

export function registerAdapter(app: Application, adapter: AppAdapter) {
  let adapters = adaptersByApp.get(app)
  if (!adapters) {
    adapters = new Map()
    adaptersByApp.set(app, adapters)
  }
  if (adapters.has(adapter.name)) {
    throw new Error(
      `An adapter named '${adapter.name}' is already registered on this ` +
      'application.'
    )
  }
  adapters.set(adapter.name, adapter)
}

export function getAdapters(app: Application): AppAdapter[] {
  return [...(adaptersByApp.get(app)?.values() ?? [])]
}

export function getAdapter(app: Application, name: string): AppAdapter | null {
  return adaptersByApp.get(app)?.get(name) ?? null
}

// Unions `getAssetReferences()` across all adapters registered on `app`,
// deduplicating references to the same database table, row, dataPath, and key
// when two adapters map the same table during an incremental migration.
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
  const registered = getAdapters(app)
  const adapters = registered.length > 0 ? registered : adapter ? [adapter] : []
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
  for (const current of getAdapters(app)) {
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
  const adapters = getAdapters(app)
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
