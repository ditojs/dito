import type { z } from 'zod'
import { eq, sql } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import { getColumns, getTableName } from 'drizzle-orm'
import { groupBy } from '@ditojs/utils'
import { tryGetContext } from 'hono/context-storage'
import { HttpError, type Adapter, type DitoEnv } from '@ditojs/server'
import {
  AssetError,
  type Application,
  type AssetFile
} from '@ditojs/app'
import type { UsersAdapter } from '@ditojs/auth'
import {
  createAssetMaintenance,
  validateAssetOptions,
  type AssetMaintenance,
  type AssetOptions
} from './assets.ts'
import {
  createExpiredRecordsCleanup,
  validateExpiryOption,
  type ExpiredRecordsCleanup
} from './expiry.ts'
import { setupModels, type ModelsRelations } from './relations.ts'
import { seedModel } from './seed.ts'
import type {
  AnyModel,
  AssetsStore,
  DrizzleDb,
  Shape
} from './types.ts'
import {
  createCredentials,
  createSessionStore,
  createUserSource
} from './users.ts'
import { getValidators } from './validation.ts'

export interface DrizzleAdapterOptions<
  TModels extends Record<string, AnyModel>,
  TDb extends { transaction: DrizzleDb }
> {
  models: TModels
  // Creates the database with the relations of the models, so that
  // `db.query` knows them:
  database: (relations: ModelsRelations<TModels>) => TDb
  // The model that stores the assets (by default the model named `Asset`), and
  // when to delete unused ones:
  assets?: AssetOptions & { model?: AnyModel }
  deleteExpiredRecordsEvery?: string | number | false
  // The formats that the rules of columns can name, next to the built-in ones,
  // as Zod schemas of strings:
  formats?: Record<string, z.ZodType>
}

export interface DrizzleAdapter<
  TDb extends { transaction: DrizzleDb } = DrizzleDb
>
  extends Adapter,
    UsersAdapter<Shape | string>,
    AssetMaintenance,
    ExpiredRecordsCleanup {
  app: Application
  db: TDb
  models: Record<string, AnyModel>
  formats: Record<string, z.ZodType>
  assets: AssetsStore | null
  /** @internal */
  attach(app: Application): void
  /** @internal */
  setup(): void
  /** @internal */
  start(): void
  /** @internal */
  stop(): Promise<void>
  /** @internal */
  getTableName(modelName: string): string
  /** @internal */
  getAssetKeys(): Promise<string[] | null>
  /** @internal */
  seedModel(modelName: string, data: unknown): Promise<unknown[]>
  /** @internal */
  getConsoleContext(): {
    globals?: Record<string, unknown>
    examples?: string[]
  }
  /** @internal */
  getRequestDatabase(): DrizzleDb
}

// Creates a `@ditojs/server`-compatible `Adapter` backed by Drizzle (pg or
// PGlite).
export function createDrizzleAdapter<
  TModels extends Record<string, AnyModel>,
  TDb extends { transaction: DrizzleDb }
>({
  models,
  database,
  assets: assetsOptions,
  deleteExpiredRecordsEvery = '1h',
  formats = {}
}: DrizzleAdapterOptions<TModels, TDb>): DrizzleAdapter<TDb> {
  const { model: explicitAssetModel, ...assetConfig } = assetsOptions ?? {}
  const assetOptions = validateAssetOptions(assetConfig)
  const assetModel = explicitAssetModel ?? models.Asset ?? null
  if (assetsOptions && !assetModel) {
    throw new Error(
      "No model 'Asset': add one, or set `assets.model` in " +
      '`createDrizzleAdapter()`.'
    )
  }
  const assetsTable = assetModel?.table
  const expiryInterval = validateExpiryOption(deleteExpiredRecordsEvery)
  const db = database(setupModels(models))
  const databases = new WeakSet<object>([db])
  const assets: AssetsStore | null = assetsTable
    ? createAssetsStore(assetsTable)
    : null
  // The models of the sessions of all users, whose expired ones are deleted:
  const sessionModels = new Set<AnyModel>()
  let app: Application | undefined
  const { deleteExpiredRecords, start, stop } = createExpiredRecordsCleanup(
    () => adapter,
    {
      sessionModels,
      assetsTable,
      interval: expiryInterval
    }
  )

  const adapter: DrizzleAdapter<TDb> = {
    get app(): Application {
      if (!app) {
        throw new Error(
          'Unable to use the adapter before it is passed to an Application.'
        )
      }
      return app
    },
    db,
    models,
    formats,
    assets,
    ...createAssetMaintenance(() => adapter, {
      assetsTable,
      assetOptions
    }),
    deleteExpiredRecords,

    attach(application) {
      if (app) {
        throw new Error(
          'Unable to attach an adapter to more than one Application.'
        )
      }
      app = application
    },

    setup() {
      const target = adapter.app
      for (const model of Object.values(models)) {
        for (const [path, { storage }] of Object.entries(model.assets)) {
          if (!target.getStorage(storage)) {
            throw new Error(
              `Unknown storage of the assets '${path}' of the model ` +
              `'${model.name}': '${storage}'.`
            )
          }
        }
      }
    },

    start,
    stop,

    getTableName: modelName =>
      Object.hasOwn(models, modelName)
        ? getTableName(models[modelName].table)
        : modelName,

    async getAssetKeys() {
      if (!assetsTable) return null
      const keyCol = (getColumns(assetsTable) as Record<string, PgColumn>).key
      const rows: { key: string }[] = await (db as DrizzleDb)
        .select({ key: keyCol })
        .from(assetsTable)
      return rows.map(row => row.key)
    },

    seedModel: (modelName, data) => seedModel(adapter, modelName, data),

    getConsoleContext: () => ({
      globals: { db },
      examples: [
        ' db.select().from(User.table)',
        ' db.query.users.findMany()'
      ]
    }),

    getRequestDatabase() {
      const current = tryGetContext<DitoEnv>()?.var.database
      return current && databases.has(current) ? current : db
    },

    createSessionStore: model => {
      const sessionModel = model ?? models.Session
      if (!sessionModel) {
        throw new Error(
          "No model 'Session': add one, or set `session.model` in " +
          '`createUsers()`.'
        )
      }
      const store = createSessionStore(adapter, sessionModel)
      sessionModels.add(sessionModel)
      return store
    },
    createUserSource: (model, find, columns) =>
      createUserSource(adapter, model, find, columns),
    createCredentials: (model, credentialModel) =>
      createCredentials(adapter, model, credentialModel),

    connect: () => db,

    transact: async (c, fn) => {
      const previous = c.var.database
      const active = previous && databases.has(previous) ? previous : db
      try {
        return await active.transaction(async (tx: DrizzleDb) => {
          databases.add(tx)
          c.set('database', tx)
          return fn()
        })
      } finally {
        c.set('database', previous)
      }
    },

    // The server answers all other errors, such as the `ResponseError`s of
    // `@ditojs/app`, by their status:
    toHttpError: ({ error }) => {
      if (!error) return undefined
      // Drizzle wraps the errors of the driver, which hold their code:
      const { code, message } = ((error as any)?.cause ?? error) as {
        code?: string
        message?: string
      }
      const [status, type] =
        code && Object.hasOwn(databaseErrors, code) ? databaseErrors[code] : []
      // Postgres' message, as Objection sends it, names the constraint but
      // not the stored values of the conflict, unlike its `detail`:
      return status
        ? new HttpError(status, { type, message, cause: error })
        : undefined
    }
  }
  // Attach the adapter and compile rules so models work before `app.setup()`:
  for (const model of Object.values(models)) {
    model.adapter = adapter
    getValidators(adapter, model, { patch: false, graph: false })
  }
  return adapter
}

function createAssetsStore(table: PgTable): AssetsStore {
  const columns = getColumns(table) as Record<string, PgColumn>
  return {
    async findByKey(tx, key) {
      const [row] = await tx
        .select()
        .from(table)
        .where(eq(columns.key, key))
      return row ?? null
    },

    async createAssets(tx, storage, files, count = 0) {
      if (files.length === 0) return
      const now = new Date()
      await tx.insert(table).values(
        files.map(({ signature: _signature, ...file }: AssetFile) => ({
          key: file.key,
          storage,
          file,
          count,
          createdAt: now,
          updatedAt: now
        }))
      )
    },

    async incrementCounts(tx, files) {
      const now = new Date()
      const entriesByKey = Object.entries(groupBy(files, 'key')).sort(
        ([a], [b]) => (a < b ? -1 : 1)
      )
      for (const [key, entries] of entriesByKey) {
        const updated: { key: string }[] = await tx
          .update(table)
          .set({
            count: sql`${columns.count} + ${entries.length}`,
            updatedAt: now
          })
          .where(eq(columns.key, key))
          .returning({ key: columns.key })
        if (updated.length === 0) {
          throw new AssetError(
            `Unable to reference released asset: '${entries[0].name}' ('${
              key
            }')`
          )
        }
      }
    },

    async decrementCounts(tx, keys) {
      const now = new Date()
      const entriesByKey = Object.entries(groupBy(keys, key => key)).sort(
        ([a], [b]) => (a < b ? -1 : 1)
      )
      for (const [key, entries] of entriesByKey) {
        await tx
          .update(table)
          .set({
            count: sql`greatest(${columns.count} - ${entries.length}, 0)`,
            updatedAt: now
          })
          .where(eq(columns.key, key))
      }
    },

    async getCount(tx, key) {
      const [row] = await tx
        .select({ count: columns.count })
        .from(table)
        .where(eq(columns.key, key))
      return row ? Number(row.count) : null
    }
  }
}

// The statuses and types of Objection's database errors, by Postgres' codes:
const databaseErrors: Record<string, [number, string]> = {
  '23505': [409, 'UniqueViolationError'],
  '23503': [409, 'ForeignKeyViolationError'],
  '23502': [400, 'NotNullViolationError'],
  '23514': [400, 'CheckViolationError'],
  '22P02': [400, 'DataError'],
  '22001': [400, 'DataError'],
  '22003': [400, 'DataError'],
  '22007': [400, 'DataError'],
  '22008': [400, 'DataError']
}
