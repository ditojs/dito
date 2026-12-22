import type { z } from 'zod'
import {
  and,
  eq,
  getColumns,
  getTableName,
  inArray,
  lt,
  lte,
  ne,
  or,
  sql
} from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import { groupBy } from '@ditojs/utils'
import { tryGetContext } from 'hono/context-storage'
import { HttpError, type ApiAdapter, type DitoEnv } from '@ditojs/server'
import {
  AssetError,
  type AssetFile,
  type AssetFileObject,
  type Storage
} from '@ditojs/app'
import {
  Adapter,
  formatDatabaseFile,
  type AssetOptions
} from '@ditojs/app/internal'
import type { UsersAdapter } from '@ditojs/auth'
import {
  getAssetConfig,
  getAssetReferences,
  setAssetRowUrls,
  type AssetReference
} from './assets.ts'
import { setupModels, type ModelsRelations } from './relations.ts'
import { seedModel } from './seed.ts'
import type {
  AnyModel,
  AssetRow,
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

// Creates a `@ditojs/server`-compatible `ApiAdapter` backed by Drizzle (pg or
// PGlite).
export function createDrizzleAdapter<
  TModels extends Record<string, AnyModel>,
  TDb extends { transaction: DrizzleDb }
>(options: DrizzleAdapterOptions<TModels, TDb>): DrizzleAdapter<TDb> {
  return new DrizzleAdapter(options)
}

export class DrizzleAdapter<TDb extends { transaction: DrizzleDb } = DrizzleDb>
  extends Adapter<DrizzleDb, AssetRow, AssetReference>
  implements ApiAdapter, UsersAdapter<Shape | string>
{
  #assetsTable?: PgTable
  #assetColumns: Record<string, PgColumn> | null = null
  #databases: WeakSet<object>
  // The models of the sessions of all users, whose expired ones are deleted:
  #sessionModels = new Set<AnyModel>()

  db: TDb
  declare models: Record<string, AnyModel>
  formats: Record<string, z.ZodType>
  assets: AssetsStore | null
  /** @internal */
  assetModel: AnyModel | null

  constructor({
    models,
    database,
    assets: assetsOptions,
    deleteExpiredRecordsEvery = '1h',
    formats = {}
  }: DrizzleAdapterOptions<any, TDb>) {
    const { model: explicitAssetModel, ...assetConfig } = assetsOptions ?? {}
    super({ assets: assetConfig, deleteExpiredRecordsEvery })
    const assetModel = explicitAssetModel ?? models.Asset ?? null
    if (assetsOptions && !assetModel) {
      throw new Error(
        "No model 'Asset': add one, or set `assets.model` in " +
        '`createDrizzleAdapter()`.'
      )
    }
    this.assetModel = assetModel
    this.#assetsTable = assetModel?.table
    this.#assetColumns = this.#assetsTable
      ? (getColumns(this.#assetsTable) as Record<string, PgColumn>)
      : null
    this.models = models
    this.formats = formats
    this.db = database(setupModels(models))
    this.#databases = new WeakSet<object>([this.db])
    this.assets = this.#assetsTable
      ? createAssetsStore(this, this.#assetsTable)
      : null
    // Attach the adapter and compile rules so models work before `app.setup()`:
    for (const model of Object.values(this.models)) {
      model.adapter = this
      getValidators(this, model, { patch: false, graph: false })
    }
  }

  /** @internal */
  setup() {
    const { app } = this
    for (const model of Object.values(this.models)) {
      for (const [path, { storage }] of Object.entries(model.assets)) {
        if (!app.getStorage(storage)) {
          throw new Error(
            `Unknown storage of the assets '${path}' of the model ` +
            `'${model.name}': '${storage}'.`
          )
        }
      }
    }
  }

  /** @internal */
  getTableName(modelName: string) {
    return Object.hasOwn(this.models, modelName)
      ? getTableName(this.models[modelName].table)
      : modelName
  }

  /** @internal */
  async getAssetKeys() {
    if (!this.#assetsTable || !this.#assetColumns) return null
    const rows: { key: string }[] = await (this.db as DrizzleDb)
      .select({ key: this.#assetColumns.key })
      .from(this.#assetsTable)
    return rows.map(row => row.key)
  }

  /** @internal */
  seedModel(modelName: string, data: unknown) {
    return seedModel(this, modelName, data)
  }

  /** @internal */
  getConsoleContext() {
    return {
      globals: { db: this.db },
      examples: [
        ' db.select().from(User.table)',
        ' db.query.users.findMany()'
      ]
    }
  }

  /** @internal */
  getRequestDatabase(): DrizzleDb {
    const current = tryGetContext<DitoEnv>()?.var.database
    return current && this.#databases.has(current) ? current : this.db
  }

  getAssetConfig(options?: Parameters<typeof getAssetConfig>[1]) {
    return getAssetConfig(this, options)
  }

  getAssetReferences(options?: Parameters<typeof getAssetReferences>[1]) {
    return getAssetReferences(this, options)
  }

  // @override
  override async createAssets(
    storage: Storage,
    files: (AssetFile | AssetFileObject)[],
    count = 0,
    transaction: DrizzleDb | null = null
  ) {
    if (this.assets) {
      await this.assets.createAssets(
        transaction ?? this.db,
        storage.name,
        files,
        count
      )
    }
  }

  // @override
  protected override _hasAssets() {
    return !!this.assets
  }

  // @override
  protected override _findAssetByKey(
    transaction: DrizzleDb | null,
    key: string
  ) {
    return this.assets!.findByKey(transaction ?? this.db, key)
  }

  // @override
  protected override async _listAssets(
    transaction: DrizzleDb,
    { forUpdate }: { forUpdate: boolean }
  ): Promise<AssetRow[]> {
    const query = transaction.select().from(this.#assetsTable!)
    const rows: AssetRow[] = await (forUpdate ? query.for('update') : query)
    setAssetRowUrls(this, rows)
    return rows
  }

  // @override
  protected override async _updateAssetCount(
    transaction: DrizzleDb,
    asset: AssetRow,
    count: number
  ) {
    await transaction
      .update(this.#assetsTable!)
      .set({ count, updatedAt: new Date() })
      .where(eq(this.#assetColumns!.key, asset.key))
  }

  // @override
  protected override async _findUnusedAssets(
    transaction: DrizzleDb,
    {
      unusedBefore,
      unsavedBefore
    }: { unusedBefore: Date | null; unsavedBefore: Date | null }
  ): Promise<AssetRow[]> {
    const columns = this.#assetColumns!
    const ageCondition = or(
      // Assets that lost their last reference:
      unusedBefore
        ? and(
            ne(columns.updatedAt, columns.createdAt),
            lte(columns.updatedAt, unusedBefore)
          )
        : undefined,
      // Assets that were uploaded but never saved, protected from being
      // deleted right away when `deleteUnusedAfter` is 0:
      unsavedBefore
        ? and(
            eq(columns.updatedAt, columns.createdAt),
            lte(columns.updatedAt, unsavedBefore)
          )
        : undefined
    )
    // Make concurrent writes that reference these assets wait:
    const rows: AssetRow[] = await transaction
      .select()
      .from(this.#assetsTable!)
      .where(and(eq(columns.count, 0), ageCondition))
      .for('update')
    setAssetRowUrls(this, rows)
    return rows
  }

  // @override
  protected override async _deleteAssetsByKeys(
    transaction: DrizzleDb,
    keys: string[]
  ) {
    await transaction
      .delete(this.#assetsTable!)
      .where(inArray(this.#assetColumns!.key, keys))
  }

  // @override
  protected override _withAssetTransaction<T>(
    transaction: DrizzleDb | null,
    callback: (transaction: DrizzleDb) => Promise<T>
  ): Promise<T> {
    return transaction ? callback(transaction) : this.db.transaction(callback)
  }

  // @override
  protected override _getExpiredRecordCleanups() {
    const cleanups: (() => Promise<unknown>)[] = [...this.#sessionModels].map(
      sessionModel => () =>
        (this.db as DrizzleDb)
          .delete(sessionModel.table)
          .where(lt(sessionModel.getColumn('expiresAt'), new Date()))
    )
    if (this._hasAssets()) {
      cleanups.push(() => this.releaseUnusedAssets())
    }
    return cleanups
  }

  createSessionStore: UsersAdapter['createSessionStore'] = model => {
    const sessionModel = model ?? this.models.Session
    if (!sessionModel) {
      throw new Error(
        "No model 'Session': add one, or set `session.model` in " +
        '`createUsers()`.'
      )
    }
    const store = createSessionStore(this, sessionModel)
    this.#sessionModels.add(sessionModel)
    return store
  }

  createUserSource: UsersAdapter<Shape | string>['createUserSource'] = (
    model,
    find,
    options
  ) => createUserSource(this, model, find, options)

  createCredentials: UsersAdapter['createCredentials'] = (
    model,
    credentialModel
  ) => createCredentials(this, model, credentialModel)

  connect: ApiAdapter['connect'] = () => this.db

  transact: ApiAdapter['transact'] = async (c, fn) => {
    const previous = c.var.database
    const active =
      previous && this.#databases.has(previous) ? previous : this.db
    try {
      return await active.transaction(async (tx: DrizzleDb) => {
        this.#databases.add(tx)
        c.set('database', tx)
        return fn()
      })
    } finally {
      c.set('database', previous)
    }
  }

  // The server answers all other errors, such as the `ResponseError`s of
  // `@ditojs/app`, by their status:
  toHttpError: ApiAdapter['toHttpError'] = ({ error }) => {
    if (!error) return undefined
    // Drizzle wraps the errors of the driver, which hold their code:
    const { code, message } = ((error as any)?.cause ?? error) as {
      code?: string
      message?: string
    }
    const [status, type] =
      code && Object.hasOwn(databaseErrors, code) ? databaseErrors[code] : []
    // Postgres' message, as Objection sends it, names the constraint but not
    // the stored values of the conflict, unlike its `detail`:
    return status
      ? new HttpError(status, { type, message, cause: error })
      : undefined
  }
}

function createAssetsStore(
  adapter: DrizzleAdapter,
  table: PgTable
): AssetsStore {
  const columns = getColumns(table) as Record<string, PgColumn>
  return {
    async findByKey(tx, key) {
      const [row] = await tx
        .select()
        .from(table)
        .where(eq(columns.key, key))
      if (row) {
        setAssetRowUrls(adapter, [row])
      }
      return row ?? null
    },

    async createAssets(tx, storage, files, count = 0) {
      if (files.length === 0) return
      const now = new Date()
      await tx.insert(table).values(
        files.map((file: AssetFile | AssetFileObject) => ({
          key: file.key,
          storage,
          file: formatDatabaseFile(file),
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
