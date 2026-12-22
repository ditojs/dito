import util from 'util'
import path from 'path'
import Knex from 'knex'
import pico from 'picocolors'
import * as objection from 'objection'
import { DBError, Model, knexSnakeCaseMappers, ref, wrapError } from 'objection'
import {
  isArray,
  isObject,
  asArray,
  isPlainObject,
  clone,
  parseDataPath,
  normalizeDataPath,
  groupBy,
  mapConcurrently
} from '@ditojs/utils'
import type { UsersAdapter } from '@ditojs/auth'
import { HttpError, type ApiAdapter } from '@ditojs/server'
import {
  AssetError,
  type Application,
  type AssetFile,
  type Storage
} from '@ditojs/app'
import {
  Adapter,
  escapeLike,
  type AppAdapter
} from '@ditojs/app/internal'
import {
  createMigration,
  migrate,
  reset,
  rollback,
  unlock
} from './commands/index.ts'
import { drivers } from './drivers/index.ts'
import { DatabaseError } from './errors/index.ts'
import {
  createCredentials,
  createSessionStore,
  createUserSource,
  defaultUserSettings,
  type UserSettings
} from './users.ts'
import type {
  Id,
  Model as DitoModel,
  ModelAsset,
  ModelClass
} from './models/Model.ts'
import type { AssetModel } from './models/AssetModel.ts'
import type { QueryBuilder } from './query/index.ts'
import type { Shape } from './shapes.ts'
import type { z } from 'zod'
import type { OrArrayOf, PlainObject } from './types.ts'

// The values that the adapter keeps for the handling of a request:
declare module '@ditojs/app' {
  interface RequestLocals {
    transaction: Knex.Knex.Transaction
    // Keeps the session of the request after its user changed the password:
    refreshSession: ((user: DitoModel, hash: string) => void) | null
  }
}

declare module '@ditojs/server' {
  interface DitoVariables {
    logger: Application['logger'] | undefined
  }
}

export type Models = Record<string, ModelClass>

type Asset = InstanceType<typeof AssetModel>

export interface AssetReference {
  key: string
  file: AssetFile
  model: string
  id: Id | Id[]
  dataPath: string
  storage: string
  config: ModelAsset
}

export interface ObjectionAdapterOptions<$Models extends Models = Models> {
  knex?: Omit<Knex.Knex.Config<any>, 'connection'> & {
    /** Knex connection config, or a custom adapter object (e.g. PGlite). */
    connection?: Knex.Knex.Config<any>['connection'] | Record<string, unknown>
    /** @defaultValue `false` */
    normalizeDbNames?:
      | boolean
      | Parameters<typeof knexSnakeCaseMappers>
    // See https://github.com/brianc/node-pg-types/blob/master/index.d.ts#L67
    typeParsers?: Record<number, (value: any) => any>
  }
  models?: $Models | ModelClass[]
  /**
   * Zod schemas by format name, which validate the string properties with the
   * format of the same name, e.g.
   * `{ slug: z.string().regex(/^[a-z0-9-]+$/, 'must be a slug') }`.
   */
  formats?: Record<string, z.ZodType>
  /** Nothing is logged if the logging of the application is turned off. */
  log?: {
    /**
     * Whether to log the json schema generated out of the model property
     * definitions, of all models or of the models with the given names
     *
     * @defaultValue `false`
     */
    schema?: boolean | OrArrayOf<string>
    /**
     * Whether to log relation mappings, of all models or of the models with
     * the given names
     *
     * @defaultValue `false`
     */
    relations?: boolean | OrArrayOf<string>
    /**
     * Whether to log sql queries
     *
     * @defaultValue `false`
     */
    sql?: boolean
    errors?: {
      /** Whether database errors keep their sql query */
      sql?: boolean
      /** Whether validation errors keep the validated data */
      json?: boolean
    }
  }
  assets?: {
    /**
     * The model that stores the assets, by default the model named `Asset`.
     */
    model?: ModelClass
    /**
     * The minimum age after which unused assets without changes are deleted,
     * at the next run of `deleteExpiredRecords()`, or `false` to keep
     * them.
     *
     * @example '1 hr 20 mins'
     * @defaultValue `'24h'`
     * @see https://www.npmjs.com/package/parse-duration
     */
    deleteUnusedAfter?: string | number | false
    /**
     * The minimum age after which unsaved assets (uploaded but never stored in
     * a model) are deleted, or `false` to keep them. Must not be `0`, or
     * uploads would be deleted before their form is saved.
     *
     * @defaultValue `'24h'`
     * @see https://www.npmjs.com/package/parse-duration
     */
    deleteUnsavedAfter?: string | number | false
  }
  /**
   * How often `deleteExpiredRecords()` runs while the application is
   * started, at most 24 days, or `false` to never run it.
   *
   * @defaultValue `'1h'`
   * @see https://www.npmjs.com/package/parse-duration
   */
  deleteExpiredRecordsEvery?: string | number | false
}

// The Objection adapter for an application's models, with their knex, formats
// and asset records. `database` is its knex, or the transaction in transacted
// actions, for `Model.query(database)`.
export function createObjectionAdapter<$Models extends Models = Models>(
  options?: ObjectionAdapterOptions<$Models>
) {
  return new ObjectionAdapter<$Models>(options)
}

export class ObjectionAdapter<$Models extends Models = Models>
  extends Adapter<Knex.Knex.Transaction, Asset, AssetReference>
  implements ApiAdapter, UsersAdapter<Shape | string>
{
  #assetModel?: ModelClass
  #hasAssetsOption = false
  #logOption: NonNullable<ObjectionAdapterOptions['log']>
  #transactions = new WeakSet<object>()
  #userSettings = new WeakMap<ModelClass, UserSettings>()

  declare knex: Knex.Knex
  declare models: $Models
  // The options of the adapter, those of the assets with their defaults:
  declare config: Pick<ObjectionAdapterOptions, 'knex'> & {
    formats: NonNullable<ObjectionAdapterOptions['formats']>
    log: NonNullable<ObjectionAdapterOptions['log']>
    assets: Required<
      Omit<NonNullable<ObjectionAdapterOptions['assets']>, 'model'>
    >
  }

  constructor({
    knex,
    models,
    formats = {},
    log = {},
    assets,
    deleteExpiredRecordsEvery = '1h'
  }: ObjectionAdapterOptions<$Models> = {}) {
    const { model: assetModel, ...assetConfig } = assets ?? {}
    super({ assets: assetConfig, deleteExpiredRecordsEvery })
    this.#assetModel = assetModel
    this.#hasAssetsOption = assets !== undefined
    this.#logOption = log
    this.config = {
      knex,
      formats,
      log,
      assets: this._assetOptions
    }
    this.models = Object.create(null)
    this.setupKnex()
    if (models) {
      this.addModels(models)
      if (
        this.#hasAssetsOption &&
        !this.#assetModel &&
        !this.getModel('Asset')
      ) {
        throw missingAssetModelError()
      }
    }
  }

  /** @internal */
  // @override
  override attach(app: Application) {
    super.attach(app)
    this.config.log = app.config.log.silent ? {} : this.#logOption
    if (this.config.log.sql && Boolean(this.knex)) {
      this.setupKnexLogging()
    }
    app.fixModuleClassNames(this.models)
    this.logModels(Object.values(this.models))
  }

  /** @internal */
  setup() {
    return this.setupModels()
  }

  /** @internal */
  getTableName(modelName: string) {
    const tableName = this.models[modelName]?.tableName ?? modelName
    return this.config.knex?.normalizeDbNames
      ? this.normalizeIdentifier(tableName)
      : tableName
  }

  /** @internal */
  async getAssetKeys() {
    const AssetModel = this.#getAssetModel()
    if (!AssetModel) return null
    const assets = await AssetModel.query().select('key')
    return assets.map((asset: DitoModel) => asset.key)
  }

  /** @internal */
  async seedModel(modelName: string, data: unknown) {
    const modelClass = this.models[modelName]
    await modelClass.truncate({ cascade: true })
    return modelClass.insertGraph(data as any, seedGraphOptions)
  }

  /** @internal */
  getConsoleContext() {
    return {
      globals: { objection },
      examples: [
        ` user = User.where({ lastName: 'Doe' }).first()`,
        ` user.$patch({ firstName: 'Joe' })`,
        ` user.$comments.insert({ ... })`
      ]
    }
  }

  /** @internal */
  commands: AppAdapter['commands'] = {
    'db:migrate': () => migrate(this.knex),
    'db:rollback': () => rollback(this.knex),
    'db:reset': () => reset(this.knex),
    'db:unlock': () => unlock(this.knex),
    'db:create_migration': (_app, name, ...modelNames) =>
      createMigration(this, name, ...modelNames)
  }

  connect: ApiAdapter['connect'] = () => this.knex

  transact: ApiAdapter['transact'] = async (c, fn) => {
    const { app } = this
    const { database, session, logger } = c.var
    try {
      return await this.knex.transaction(transaction => {
        this.#transactions.add(transaction)
        c.set('database', transaction)
        // Models and services read `app.requestLocals.transaction`:
        return app.requestStorage.run(
          {
            transaction,
            logger: logger ?? app.logger,
            // User models keep the session of users who change their own
            // password:
            refreshSession: (
              session &&
              ((user: Model, hash: string) =>
                session.refreshFingerprint(user.constructor.name, {
                  id: user.$id(),
                  hash
                }))
            )
          },
          fn
        )
      })
    } finally {
      c.set('database', database)
    }
  }

  toHttpError: ApiAdapter['toHttpError'] = ({ error }) => {
    // Models convert the errors of their queries, but errors of knex and of
    // failed commits come straight from the database driver:
    const databaseError = error instanceof Error && wrapError(error)
    if (databaseError instanceof DBError) {
      const { status, message, expose, data } =
        this.createDatabaseError(databaseError)
      return new HttpError(status, {
        ...(expose && { ...data, message }),
        cause: error
      })
    }
  }

  createSessionStore: UsersAdapter['createSessionStore'] = model =>
    createSessionStore(this, model)

  createUserSource: UsersAdapter<Shape | string>['createUserSource'] = (
    model,
    find,
    columns
  ) =>
    createUserSource(this, model, find, columns, () => {
      const transaction = this._app?.requestLocals.transaction
      return transaction && this.#transactions.has(transaction)
        ? transaction
        : undefined
    })

  createCredentials: UsersAdapter['createCredentials'] = (
    model,
    credentialModel
  ) => createCredentials(this, model, credentialModel)

  /** @internal */
  getUserSettings(model: ModelClass): UserSettings {
    for (
      let current: ModelClass | null = model;
      current && current !== Model;
      current = Object.getPrototypeOf(current)
    ) {
      const settings = this.#userSettings.get(current)
      if (settings) return settings
    }
    return defaultUserSettings
  }

  /** @internal */
  setUserSettings(model: ModelClass, settings: Partial<UserSettings>) {
    if (this.#userSettings.has(model)) {
      throw new Error(`Unable to create users for '${model.name}' twice.`)
    }
    this.#userSettings.set(model, {
      ...defaultUserSettings,
      ...settings,
      properties: {
        ...defaultUserSettings.properties,
        ...settings.properties
      }
    })
  }

  /** @internal */
  setCredentialModel(model: ModelClass, credentialModel: ModelClass) {
    const current = this.#userSettings.get(model) ?? defaultUserSettings
    this.#userSettings.set(model, { ...current, credentialModel })
  }

  getModel(name: string) {
    return (
      this.models[name] ||
      !name.endsWith('Model') && this.models[`${name}Model`] ||
      null
    )
  }

  findModel(callback: (modelClass: ModelClass) => unknown) {
    return Object.values(this.models).find(callback) || null
  }

  addModel(modelClass: ModelClass) {
    this.addModels([modelClass])
  }

  addModels(models: Models | ModelClass[]) {
    if (this._app) {
      this._app.fixModuleClassNames(models)
    }
    models = Object.values(models)
    const registry: Models = this.models
    // First, add all models to the application, so that they can be referenced
    // by other models, e.g. in `jsonSchema` and  `relationMappings`:
    for (const modelClass of models) {
      if (Model.isPrototypeOf(modelClass)) {
        registry[modelClass.name] = modelClass
      } else {
        throw new Error(`Invalid model class: ${modelClass}`)
      }
    }
    // Then, configure all models, which registers their relations with the
    // related models and adds the foreign keys to their properties:
    for (const modelClass of models) {
      modelClass.configure(this)
    }
    if (this._app) {
      this.logModels(models)
    }
  }

  async setupModels() {
    if (this.#hasAssetsOption && !this.#assetModel && !this.getModel('Asset')) {
      throw missingAssetModelError()
    }
    await Promise.all(
      Object.values(this.models)
        .filter(modelClass => !modelClass.isInitialized)
        .map(async modelClass => {
          // Convert the schema on setup, to throw on invalid schemas early:
          modelClass._getValidationSchema({})
          // While `setup()` is used for internal dito things, `initialize()` is
          // called async and meant to be used by the user, without the need to
          // call `super.initialize()`.
          modelClass.setup()
          await modelClass.initialize()
          modelClass.isInitialized = true
        })
    )
  }

  logModels(models: ModelClass[]) {
    const { log } = this.config
    if (log.schema || log.relations) {
      for (const modelClass of models) {
        // Options are `true`, or the names of the models to log:
        const shouldLog = (option: unknown) => (
          option === true || asArray(option).includes(modelClass.name)
        )
        const data: PlainObject = {}
        if (shouldLog(log.schema)) {
          data.schema = modelClass.getJsonSchema()
        }
        if (shouldLog(log.relations)) {
          data.relations = clone<PlainObject | string>(
            modelClass.getRelationMappings(),
            {
              processValue: value =>
                // `isPrototypeOf()` doesn't narrow the type:
                Model.isPrototypeOf(value)
                  ? `[Model: ${(value as ModelClass).name}]`
                  : value
            }
          )
        }
        if (Object.keys(data).length > 0) {
          console.info(
            pico.yellow(pico.bold(`\n${modelClass.name}:\n`)),
            util.inspect(data, {
              colors: true,
              depth: null,
              maxArrayLength: null
            })
          )
        }
      }
    }
  }

  getAssetConfig({
    models = Object.keys(this.models),
    normalizeDbNames = !!this.config.knex?.normalizeDbNames
  }: { models?: string[]; normalizeDbNames?: boolean } = {}) {
    const assetConfig: PlainObject = {}
    for (const modelName of models) {
      const modelClass = this.models[modelName]
      const { assets } = modelClass.definition
      if (assets) {
        const normalizedModelName = normalizeDbNames
          ? this.normalizeIdentifier(modelName)
          : modelName
        const convertedAssets: PlainObject = {}
        for (const [assetDataPath, config] of Object.entries(assets)) {
          const {
            property,
            relation,
            wildcard,
            nestedDataPath,
            name
          } = modelClass.getPropertyOrRelationAtDataPath(assetDataPath)
          if (relation) {
            throw new Error('Assets on nested relations are not supported')
          } else if (property || wildcard) {
            const normalizedName = normalizeDbNames
              ? this.normalizeIdentifier(name)
              : name
            const dataPath = normalizeDataPath([
              wildcard || normalizedName,
              // Found properties have a nested data path:
              ...parseDataPath(nestedDataPath!)
            ])
            const assetConfigs = (convertedAssets[normalizedName] ||= {})
            assetConfigs[dataPath] = config
          }
        }
        assetConfig[normalizedModelName] = convertedAssets
      }
    }
    return assetConfig
  }

  createDatabaseError(error: DBError) {
    // Remove knex SQL query and move to separate `sql` property.
    // TODO: Fix this properly in Knex / Objection instead, see:
    // https://gitter.im/Vincit/objection.js?at=5a68728f5a9ebe4f75ca40b0
    const [, sql, message] = (
      error.message.match(/^([\s\S]*) - ([\s\S]*?)$/) ||
      [null, null, error.message]
    )
    return new DatabaseError(error, {
      message,
      // Only include the SQL query in the error if `log.errors.sql`is set.
      sql: this.config.log.errors?.sql ? sql : undefined
    })
  }

  setupKnex() {
    let { knex } = this.config
    if (knex?.client) {
      const snakeCaseOptions =
        knex.normalizeDbNames === true
          ? {}
          : knex.normalizeDbNames
      if (snakeCaseOptions) {
        knex = {
          ...knex,
          ...knexSnakeCaseMappers(snakeCaseOptions)
        }
      }
      this.knex = Knex({
        ...knex,
        // Clients without own drivers fall back to knex's:
        client: drivers[knex.client as keyof typeof drivers] ?? knex.client
      })
    }
  }

  setupKnexLogging() {
    const startTimes: Record<string, [number, number]> = {}
    const logger = this.app.logger.child({ name: 'sql' })
    // knex passes its query data and responses of any shape:
    function end(
      query: any,
      { response, error }: { response?: any; error?: Error }
    ) {
      const id = query.__knexQueryUid
      const diff = process.hrtime(startTimes[id])
      const duration = diff[0] * 1e3 + diff[1] / 1e6
      delete startTimes[id]
      const { sql, bindings } = query
      // Leave out the internals of PostgreSQL results, log other rows as is:
      response = isArray(response)
        ? response
        : response
          ? Object.fromEntries(
              Object.entries(response).filter(([key]) => !key.startsWith('_'))
            )
          : null
      logger.info({ duration, bindings, response, error }, sql)
    }

    // knex's events pass its internal query data:
    this.knex
      .on('query', (query: any) => {
        startTimes[query.__knexQueryUid] = process.hrtime()
      })
      .on('query-response', (response: any, query: any) => {
        end(query, { response })
      })
      .on('query-error', (error: Error, query: any) => {
        end(query, { error })
      })
  }

  normalizeIdentifier(identifier: string): string {
    return this.knex.client.wrapIdentifier(identifier).replace(/['`"]/g, '')
  }

  denormalizeIdentifier(identifier: string) {
    const obj = this.knex.client.postProcessResponse({ [identifier]: 1 })
    return Object.keys(obj)[0]
  }

  // @override
  protected override _getExpiredRecordCleanups() {
    const assetModel = this.#getAssetModel()
    const models = Object.values(this.models)
    const cleanups: (() => Promise<unknown>)[] = models.map(
      modelClass => () => modelClass.deleteExpiredRecords()
    )
    if (assetModel && !models.includes(assetModel)) {
      cleanups.push(() => this.releaseUnusedAssets())
    }
    return cleanups
  }

  // Assets handling

  #getAssetModel(): ModelClass | null {
    const model = this.#assetModel ?? this.getModel('Asset')
    if (!model && this.#hasAssetsOption) {
      throw missingAssetModelError()
    }
    return model
  }

  // @override
  protected override _hasAssets() {
    return !!this.#getAssetModel()
  }

  // @override
  protected override async _findAssetByKey(
    transaction: Knex.Knex.Transaction | null,
    key: string
  ) {
    return (
      ((await this.#getAssetModel()!.query(transaction).findOne('key', key)) as
        Asset | undefined) ?? null
    )
  }

  // @override
  protected override async _listAssets(
    transaction: Knex.Knex.Transaction,
    { forUpdate }: { forUpdate: boolean }
  ) {
    const query = this.#getAssetModel()!.query(
      transaction
    ) as QueryBuilder<Asset>
    return await (forUpdate ? query.forUpdate() : query)
  }

  // @override
  protected override async _updateAssetCount(
    transaction: Knex.Knex.Transaction,
    asset: Asset,
    count: number
  ) {
    await this.#getAssetModel()!
      .query(transaction)
      .findById(asset.id)
      .patch({ count })
  }

  // @override
  protected override async _findUnusedAssets(
    transaction: Knex.Knex.Transaction,
    {
      unusedBefore,
      unsavedBefore
    }: { unusedBefore: Date | null; unsavedBefore: Date | null }
  ) {
    return (
      (await this.#getAssetModel()!
        .query(transaction)
        .where('count', 0)
        .andWhere((query: QueryBuilder) => {
          // Assets that lost their last reference:
          if (unusedBefore) {
            query.orWhere((query: QueryBuilder) =>
              query
                .where('updatedAt', '!=', ref('createdAt'))
                .andWhere('updatedAt', '<=', unusedBefore)
            )
          }
          // Assets that were uploaded but never saved, protected from being
          // deleted right away when `deleteUnusedAfter` is 0:
          if (unsavedBefore) {
            query.orWhere((query: QueryBuilder) =>
              query
                .where('updatedAt', '=', ref('createdAt'))
                .andWhere('updatedAt', '<=', unsavedBefore)
            )
          }
        })
        // Make concurrent writes that reference these assets wait:
        .forUpdate()) as Asset[]
    )
  }

  // @override
  protected override async _deleteAssetsByKeys(
    transaction: Knex.Knex.Transaction,
    keys: string[]
  ) {
    await this.#getAssetModel()!
      .query(transaction)
      .delete()
      .whereIn('key', keys)
  }

  // @override
  protected override _withAssetTransaction<T>(
    transaction: Knex.Knex.Transaction | null,
    callback: (transaction: Knex.Knex.Transaction) => Promise<T>
  ) {
    return this.#getAssetModel()!.transaction(transaction, callback)
  }

  // @override
  override async createAssets(
    storage: Storage,
    files: Pick<AssetFile, 'key'>[],
    count = 0,
    transaction: Knex.Knex.Transaction | null = null
  ): Promise<DitoModel[]> {
    const AssetModel = this.#getAssetModel()
    if (AssetModel) {
      // Sign files so imported ones pass verification on insert, and
      // shallow-clone them so `$parseJson()` -> `convertAssetFile()` deletes
      // `signature` on the clone rather than on the caller's file object:
      const assets = files.map(file => {
        storage.signAssetFile(file)
        return {
          key: file.key,
          file: { ...file },
          storage: storage.name,
          count
        }
      })
      // NOTE: With the index signature that models have inside dito, the
      // types of `insert()` take the array for a single model:
      return AssetModel.query(transaction).insert(
        assets
      ) as unknown as Promise<DitoModel[]>
    }
    return []
  }

  async handleAddedAndRemovedAssets(
    storage: Storage,
    addedFiles: AssetFile[],
    removedFiles: AssetFile[],
    changedFiles: AssetFile[],
    transaction: Knex.Knex.Transaction | null = null,
    config: Partial<ModelAsset> = {}
  ) {
    let importedFiles: AssetFile[] = []
    const AssetModel = this.#getAssetModel()
    if (AssetModel) {
      importedFiles = await this.addForeignAssets(
        storage,
        [...addedFiles, ...changedFiles],
        transaction,
        config
      )
      if (addedFiles.length > 0 || removedFiles.length > 0) {
        // Files occur once for each reference that they gain or lose:
        const changeCount = (files: AssetFile[], increment: number) =>
          mapConcurrently(
            Object.entries(groupBy(files, 'key')),
            async ([key, files]) => {
              const changed = await AssetModel.query(transaction)
                .where('key', key)
                .increment('count', files.length * increment)
              // Don't store references to assets released in the meantime:
              if (!changed && increment > 0) {
                throw new AssetError(
                  `Unable to reference released asset: '${
                    files[0].name
                  }' ('${
                    key
                  }')`
                )
              }
            }
          )
        await Promise.all([
          changeCount(addedFiles, 1),
          changeCount(removedFiles, -1)
        ])
      }
    }
    return importedFiles
  }

  async handleModifiedAssets(
    storage: Storage,
    files: AssetFile[],
    transaction: Knex.Knex.Transaction | null = null,
    config: Partial<ModelAsset> = {}
  ) {
    const modifiedFiles: AssetFile[] = []
    const AssetModel = this.#getAssetModel()
    if (AssetModel) {
      await mapConcurrently(
        files,
        async file => {
          if (file.data) {
            const asset = await AssetModel.query(transaction).findOne(
              'key',
              file.key
            )
            if (asset) {
              const changedFile = await storage.addFile(
                file,
                file.data,
                config
              )
              // The asset holds a copy of the file, which reused files take
              // their size and attributes from:
              await AssetModel.query(transaction)
                .where('key', file.key)
                .patch({ file: { ...changedFile } })
              // Merge back the changed file properties into the actual files
              // object, so that the data from the static model hook can be used
              // directly for the actual running query.
              Object.assign(file, changedFile)
              modifiedFiles.push(changedFile)
            } else {
              throw new AssetError(
                `Unable to update modified asset from memory source: '${
                  file.name
                }' ('${
                  file.key
                }')`
              )
            }
          }
        },
        { concurrency: storage.concurrency }
      )
    }
    return modifiedFiles
  }

  async getAssetReferences({
    models = Object.keys(this.models),
    storage = null,
    keys = null,
    transaction = null
  }: {
    models?: string[]
    storage?: string | null
    keys?: string[] | null
    transaction?: Knex.Knex.Transaction | null
  } = {}) {
    const references: AssetReference[] = []
    const keySet = keys && new Set(keys)
    await mapConcurrently(models, async modelName => {
      const modelClass = this.models[modelName]
      if (!modelClass) {
        throw new Error(`Unknown model: '${modelName}'.`)
      }
      const { assets } = modelClass.definition
      const dataPaths = Object.keys(assets || {}).filter(
        // Without assets, there are no data paths:
        dataPath => !storage || assets![dataPath].storage === storage
      )
      if (dataPaths.length > 0) {
        const columns = [
          ...new Set(dataPaths.map(dataPath => parseDataPath(dataPath)[0]))
        ]
        const query = modelClass.query(transaction)
        // Wildcards at the root can match any column, so load all of them:
        if (!columns.some(column => column.startsWith('*'))) {
          query.select(...modelClass.getIdPropertyArray(), ...columns)
          if (keys) {
            // Find the records that contain the keys in their JSON text, and
            // match the files exactly below:
            const text = modelClass.isPostgreSQL()
              ? '??::text'
              : modelClass.isMySQL()
                ? 'cast(?? as char)'
                : '??'
            query.where((query: QueryBuilder) => {
              for (const column of columns) {
                for (const key of keys) {
                  query.orWhereRaw(`${text} like ? escape '!'`, [
                    column,
                    `%${escapeLike(JSON.stringify(key).slice(1, -1))}%`
                  ])
                }
              }
            })
          }
        }
        for (const item of await query) {
          // Find the files through all data paths, as each location belongs
          // to the first one, also when `storage` filters that one out:
          const files = modelClass._getAssetFiles(item)
          for (const { file, path, dataPath } of files) {
            // Files are only found through assets:
            const config = assets![dataPath]
            if (
              (!storage || config.storage === storage) &&
              (!keySet || keySet.has(file.key))
            ) {
              references.push({
                key: file.key,
                file,
                model: modelName,
                id: item.$id(),
                dataPath: path,
                storage: config.storage,
                config
              })
            }
          }
        }
      }
    })
    return references
  }
}

const seedGraphOptions = { relations: { '*': { added: 'insert' } } } as const

function missingAssetModelError() {
  return new Error(
    "No model 'Asset': add one, or set `assets.model` in " +
    '`createObjectionAdapter()`.'
  )
}
