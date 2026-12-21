import util from 'util'
import fs from 'fs/promises'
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
  assignDeeply,
  parseDataPath,
  normalizeDataPath,
  groupBy,
  mapConcurrently,
  parseFileSize,
  formatFileSize
} from '@ditojs/utils'
import type { UsersAdapter } from '@ditojs/auth'
import { HttpError, type Adapter } from '@ditojs/server'
import {
  AssetError,
  type Application,
  type AssetFile,
  type Storage
} from '@ditojs/app'
import {
  checkDuration,
  findAppOrphanedFiles,
  getAllAssetKeys,
  getAllAssetReferences,
  getDuration,
  isUnverifiedImport,
  resolveFileUrl,
  subtractDuration,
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
  implements Adapter, UsersAdapter<Shape | string>, AppAdapter
{
  #app?: Application
  #deleteExpiredRecordsInterval?: NodeJS.Timeout
  #expiryInterval: number | false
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
    this.#assetModel = assetModel
    this.#hasAssetsOption = assets !== undefined
    this.#logOption = log
    this.config = {
      knex,
      formats,
      log,
      assets: assignDeeply({}, defaultAssetOptions, assetConfig)
    }
    // Fail loudly on unknown or invalid asset options, as falling back to the
    // defaults would delete files that apps mean to keep:
    for (const [key, value] of Object.entries<number | string | false>(
      this.config.assets
    )) {
      if (!(key in defaultAssetOptions)) {
        throw new Error(`Unknown asset option: 'assets.${key}'.`)
      }
      // Unsaved uploads need time for their form to be saved:
      const isUnsaved = key === 'deleteUnsavedAfter'
      checkDuration(`assets.${key}`, value, {
        min: isUnsaved ? 1 : 0,
        allowFalse: true,
        usage: `Use a duration${
          isUnsaved ? ' above 0' : ''
        }, or \`false\` to keep the assets.`
      })
    }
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

  get app(): Application {
    if (!this.#app) {
      throw new Error(
        'Unable to use the adapter before it is passed to an Application.'
      )
    }
    return this.#app
  }

  /** @internal */
  attach(app: Application) {
    if (this.#app) {
      throw new Error(
        'Unable to attach an adapter to more than one Application.'
      )
    }
    this.#app = app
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
  start() {
    clearInterval(this.#deleteExpiredRecordsInterval)
    this.#deleteExpiredRecordsInterval = undefined
    if (this.#expiryInterval !== false) {
      // Nobody awaits the timer, so we emit its errors:
      this.#deleteExpiredRecordsInterval = setInterval(
        () =>
          this.deleteExpiredRecords().catch(error =>
            this.app.emit('error', error)
          ),
        this.#expiryInterval
      ).unref()
    }
  }

  /** @internal */
  stop() {
    clearInterval(this.#deleteExpiredRecordsInterval)
    this.#deleteExpiredRecordsInterval = undefined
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

  connect: Adapter['connect'] = () => this.knex

  transact: Adapter['transact'] = async (c, fn) => {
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

  toHttpError: Adapter['toHttpError'] = ({ error }) => {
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
      const transaction = this.#app?.requestLocals.transaction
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
    if (this.#app) {
      this.#app.fixModuleClassNames(models)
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
    if (this.#app) {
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

  async deleteExpiredRecords() {
    // Delete the records of each model on its own, so that one failing doesn't
    // stop the others, and throw their errors together:
    const errors: unknown[] = []
    const assetModel = this.#getAssetModel()
    let releasedAssets = false
    for (const modelClass of Object.values(this.models)) {
      if (modelClass === assetModel) releasedAssets = true
      try {
        await modelClass.deleteExpiredRecords()
      } catch (error) {
        errors.push(error)
      }
    }
    if (assetModel && !releasedAssets) {
      try {
        await this.releaseUnusedAssets()
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, 'Unable to delete all expired records.')
    }
  }

  // Assets handling

  #getAssetModel(): ModelClass | null {
    const model = this.#assetModel ?? this.getModel('Asset')
    if (!model && this.#hasAssetsOption) {
      throw missingAssetModelError()
    }
    return model
  }

  async createAssets(
    storage: Storage,
    files: Pick<AssetFile, 'key'>[],
    count = 0,
    transaction: Knex.Knex.Transaction | null = null
  ): Promise<DitoModel[]> {
    const AssetModel = this.#getAssetModel()
    if (AssetModel) {
      // Shallow-clone file objects to avoid mutating the originals, since
      // $parseJson() → convertAssetFile() deletes the signature.
      // The originals may still be needed (e.g. sent as upload response).
      // Shallow clone is sufficient as file objects are flat (scalar values).
      const assets = files.map(file => ({
        key: file.key,
        file: { ...file },
        storage: storage.name,
        count
      }))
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

  async addForeignAssets(
    storage: Storage,
    files: AssetFile[],
    transaction: Knex.Knex.Transaction | null = null,
    config: Partial<ModelAsset> = {}
  ) {
    const { maxSize } = config
    const importedFiles: AssetFile[] = []
    const AssetModel = this.#getAssetModel()
    if (AssetModel) {
      const maxBytes = maxSize ? parseFileSize(maxSize) : Infinity
      // Find missing assets (copied from another system), and add them.
      const filesByKey = groupBy(files, file => file.key)
      await mapConcurrently(
        Object.entries(filesByKey),
        async ([key, files]) => {
          const asset = await AssetModel.query(transaction).findOne('key', key)
          const hasUnverifiedImport = files.some(file =>
            isUnverifiedImport(file)
          )
          const reuseAsset = (assetFile: AssetFile) => {
            for (const file of files) {
              Object.assign(file, assetFile)
              if (!assetFile.url) delete file.url
            }
          }
          if (asset?.storage !== storage.name || hasUnverifiedImport) {
            const [file] = files // Pick the first file
            let importedFile: AssetFile
            if (asset && asset.storage !== storage.name) {
              if (hasUnverifiedImport) {
                throw new AssetError(
                  `Invalid asset signature for file '${file.name ?? file.key}'`
                )
              }
              // Copy assets of other storages, under a new key since keys are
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
              const data = await this.app.getStorage(asset.storage)!.readFile(
                asset.file
              )
              importedFile = await storage.addFile(
                { ...asset.file, key: storage.getUniqueKey(asset.file.name) },
                data,
                config
              )
            } else if (file.data || file.url) {
              let { data } = file
              if (!data) {
                // Files without data have a url here:
                const url = file.url!
                if (!storage.isImportSourceAllowed(url)) {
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
              }
              if (asset) {
                // Reuse the existing asset when the fetched bytes match:
                const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data)
                if (buffer.equals(await storage.readFile(asset.file))) {
                  reuseAsset(asset.file)
                  return
                }
              }
              const targetFile = asset
                ? { ...file, key: storage.getUniqueKey(file.name) }
                : file
              importedFile = await storage.addFile(targetFile, data, config)
            } else {
              throw new AssetError(
                `Unable to import asset from foreign source: '${
                  file.name
                }' ('${
                  file.key
                }')`
              )
            }
            // Sign the imported foreign file so it passes verification when
            // createAssets() triggers $parseJson() → convertAssetFile().
            storage.signAssetFile(importedFile)
            await this.createAssets(storage, [importedFile], 0, transaction)
            importedFiles.push(importedFile)
            // Merge back the changed file properties into the actual file
            // objects, so that the data from the static model hook can be
            // used directly for the actual running query.
            for (const file of files) {
              Object.assign(file, importedFile)
              // Files of private storages have no `url`.
              if (!importedFile.url) delete file.url
            }
          } else {
            // Asset is from a foreign source, but was already imported and can
            // be reused. See above for an explanation of this merge.
            reuseAsset(asset.file)
            // NOTE: No need to add `file` to `importedFiles`, since it's
            // already been imported to the storage before.
          }
        },
        { concurrency: storage.concurrency }
      )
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

  async recountAssets({
    dryRun = false,
    transaction = null
  }: {
    dryRun?: boolean
    transaction?: Knex.Knex.Transaction | null
  } = {}) {
    const changed: { asset: Asset; count: number }[] = []
    const missing: { key: string; references: AssetReference[] }[] = []
    const lost: { key: string; references: AssetReference[] }[] = []
    const AssetModel = this.#getAssetModel()
    if (AssetModel) {
      await AssetModel.transaction(transaction, async trx => {
        // Lock the assets before counting, so that concurrent writes either
        // are counted or change the counts after the recount:
        const query = AssetModel.query(trx) as QueryBuilder<Asset>
        const assets = await (dryRun ? query : query.forUpdate())
        const referencesByKey = groupBy(
          (await getAllAssetReferences(this.app, {
            transaction: trx,
            adapter: this
          })) as AssetReference[],
          'key'
        )
        for (const asset of assets) {
          const count = referencesByKey[asset.key]?.length ?? 0
          if (count !== asset.count) {
            changed.push({ asset, count })
            if (!dryRun) {
              await AssetModel.query(trx).findById(asset.id).patch({ count })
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
                const file = { ...references[0].file }
                storage.signAssetFile(file)
                await this.createAssets(
                  storage,
                  [file],
                  references.length,
                  trx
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
    transaction?: Knex.Knex.Transaction | null
    concurrency?: number
  } = {}) {
    const AssetModel = this.#getAssetModel()
    const { assets } = this.config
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
    const unusedDate = getDate(olderThan ?? assets.deleteUnusedAfter)
    const unsavedDate = getDate(olderThan ?? assets.deleteUnsavedAfter)
    if (AssetModel && (unusedDate || unsavedDate)) {
      return AssetModel.transaction(transaction, async trx => {
        const orphanedAssets = await AssetModel.query(trx)
          .where('count', 0)
          .andWhere((query: QueryBuilder) => {
            // Assets that lost their last reference:
            if (unusedDate) {
              query.orWhere((query: QueryBuilder) =>
                query
                  .where('updatedAt', '!=', ref('createdAt'))
                  .andWhere('updatedAt', '<=', unusedDate)
              )
            }
            // Assets that were uploaded but never saved, protected from being
            // deleted right away when `deleteUnusedAfter` is 0:
            if (unsavedDate) {
              query.orWhere((query: QueryBuilder) =>
                query
                  .where('updatedAt', '=', ref('createdAt'))
                  .andWhere('updatedAt', '<=', unsavedDate)
              )
            }
          })
          // Make concurrent writes that reference these assets wait:
          .forUpdate()
        const unusedAssets: DitoModel[] = []
        if (orphanedAssets.length > 0) {
          // Counts can be too low, e.g. after writes that skip the model hooks,
          // so only release the assets that no data references anymore, and
          // correct the counts of the others:
          const referencesByKey = groupBy(
            (await getAllAssetReferences(this.app, {
              keys: orphanedAssets.map((asset: DitoModel) => asset.key),
              transaction: trx,
              adapter: this
            })) as AssetReference[],
            'key'
          )
          for (const asset of orphanedAssets) {
            const count = referencesByKey[asset.key]?.length
            if (count) {
              this.app.logger.warn(
                `Asset ${
                  pico.green(`'${asset.file.name}'`)
                } has ${count} references but a count of 0, correcting it.`
              )
              await AssetModel.query(trx).findById(asset.id).patch({ count })
            } else {
              unusedAssets.push(asset)
            }
          }
        }
        if (unusedAssets.length > 0) {
          const unusedKeys = await mapConcurrently(
            unusedAssets,
            async (asset: DitoModel) => {
              try {
                await this.app.getStorage(asset.storage)!.removeFile(asset.file)
              } catch (error) {
                this.app.emit('error', error)
                asset.error = error
              }
              return asset.key
            },
            { concurrency }
          )
          await AssetModel.query(trx).delete().whereIn('key', unusedKeys)
        }
        return unusedAssets
      })
    }
    return []
  }

  async findOrphanedFiles({
    storages = Object.keys(this.app.storages),
    olderThan = '24h',
    remove = false,
    concurrency = 8
  }: {
    storages?: string[]
    olderThan?: number | string
    remove?: boolean
    concurrency?: number
  } = {}) {
    // Fail on invalid durations, as some would count as 0:
    checkDuration('olderThan', olderThan, {
      min: 0,
      usage: 'Use a duration.'
    })
    if (!this.#getAssetModel()) {
      return []
    }
    return findAppOrphanedFiles(this.app, {
      storages,
      olderThan,
      remove,
      concurrency
    })
  }
}

const seedGraphOptions = { relations: { '*': { added: 'insert' } } } as const

const defaultAssetOptions = {
  // Only delete unused assets that haven't seen changes for this long, or
  // `false` to keep them:
  deleteUnusedAfter: '24h',
  // Unsaved assets got uploaded but never stored in a model, e.g. when the
  // admin uploads a file but doesn't save the form. This must not be `0`, or
  // uploads would be deleted before their form is saved:
  deleteUnsavedAfter: '24h'
}

function missingAssetModelError() {
  return new Error(
    "No model 'Asset': add one, or set `assets.model` in " +
    '`createObjectionAdapter()`.'
  )
}

// Escape the wildcards of `like` patterns, with `!` as the escape character:
function escapeLike(string: string) {
  return string.replace(/[!%_]/g, '!$&')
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
    throw new AssetError(`${message}: status ${response.status}`)
  }
  const length = response.headers.get('content-length')
  if (length) {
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
