/// <reference types="node" />

// Type definitions for Dito.js server
// Project: <https://github.com/ditojs/dito/>

// Export the entire Dito.js namespace.

import { DateFormat, NumberFormat, TimeFormat } from '@ditojs/utils'
import * as Ajv from 'ajv/dist/2020.js'
import { AsyncLocalStorage } from 'async_hooks'
import * as EventEmitter2 from 'eventemitter2'
import { Knex } from 'knex'
import multer from 'multer'
import * as objection from 'objection'
import { Logger as PinoLogger, LoggerOptions as PinoLoggerOptions } from 'pino'
import { PrettyOptions } from 'pino-pretty'
import {
  Class,
  ConditionalKeys,
  Constructor,
  SetOptional,
  SetReturnType,
  Simplify
} from 'type-fest'
export type Page<$Model extends Model = Model> = {
  total: number
  results: $Model[]
}

/** Result of compiling action parameter definitions. */
export type CompiledParametersValidator = {
  list: Array<{ name: string | null } & Schema>
  schema: Schema | null
  asObject: boolean
  dataName: string
  validate: ((data: unknown) => boolean | PromiseLike<boolean>) | null
  hasModelRefs: boolean
}

/**
 * Application configuration passed to the Application constructor.
 *
 * Extend via module augmentation for project-specific config:
 *
 * ```ts
 * declare module '@ditojs/server' {
 *   interface ApplicationConfig {
 *     externalUrls?: {
 *       frontend: string
 *       backend: string
 *     }
 *   }
 * }
 * ```
 */
export interface ApplicationConfig {
  /** @defaultValue `production` */
  env?: LiteralUnion<'production' | 'development'>
  /** Logging options, or `false` to turn off all logging. */
  log?:
    | false
    | {
        /**
         * Whether to log relation mappings, of all models or of the models with
         * the given names
         *
         * @defaultValue `false`
         */
        relations?: boolean | OrArrayOf<string>
        /**
         * Whether to log the json schema generated out of the model property
         * definitions, of all models or of the models with the given names
         *
         * @defaultValue `false`
         */
        schema?: boolean | OrArrayOf<string>
        /**
         * Whether to log sql queries
         *
         * @defaultValue `false`
         */
        sql?: boolean
        /** Whether to turn off all logging */
        silent?: boolean
        errors?:
          | boolean
          | {
              /** Whether to log sql errors */
              sql?: boolean
              /** Whether to log the error stack */
              stack?: boolean
              json?: boolean
            }
      }
  app?: {
    /**
     * Whether to normalize paths from camel case to kebab case.
     *
     * @defaultValue `false`
     * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/controllers.md#paths|Paths}
     */
    normalizePaths?: boolean
    /**
     * How often `app.deleteExpiredRecords()` runs while the application is
     * started, at most 24 days, or `false` to never run it.
     *
     * @defaultValue `'1h'`
     * @see https://www.npmjs.com/package/parse-duration
     */
    deleteExpiredRecordsEvery?: string | number | false
    session?: {
      /**
       * The model class to store sessions with, or the name it was
       * registered with, e.g. `SessionModel`.
       */
      modelClass?: string | Class<Model>
    }
    authentication?: {
      /**
       * The model that stores the credentials of all user models, e.g. their
       * passkeys.
       */
      credentials?: {
        /**
         * The model class, or the name it was registered with, e.g.
         * `Credential`. Its model uses `CredentialMixin`.
         */
        modelClass: string | Class<Model>
      }
    }
    /** The secrets that sign the uploads of the storages. */
    keys?: string[]
  }
  knex?: Omit<Knex.Config<any>, 'connection'> & {
    /** Knex connection config, or a custom adapter object (e.g. PGlite). */
    connection?: Knex.Config<any>['connection'] | Record<string, unknown>
    /** @defaultValue `false` */
    normalizeDbNames?:
      | boolean
      | Parameters<objection.KnexSnakeCaseMappersFactory>
    // See https://github.com/brianc/node-pg-types/blob/master/index.d.ts#L67
    typeParsers?: Record<number, <I extends string | Buffer>(value: I) => any>
  }
  /**
   * Service configurations keyed by service name. Pass `true` to use the
   * defaults of a service, and `false` to disable it.
   */
  services?: Record<string, Record<string, unknown> | boolean>
  storages?: StorageConfigs
  /** Logger configuration at the application level. */
  logger?: {
    prettyPrint?: PrettyOptions
  } & PinoLoggerOptions
  assets?: {
    /**
     * The minimum age after which unused assets without changes are deleted,
     * at the next run of `app.deleteExpiredRecords()`, or `false` to keep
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
}

export type StorageConfigs = { [key: string]: StorageConfig }

interface CommonStorageConfig {
  /**
   * The concurrency at which assets are added to storage.
   *
   * @defaultValue `8`
   */
  concurrency?: number
  /**
   * The base URL at which assets are accessible.
   */
  url?: string
  /**
   * Whether the files are public, with a `url` resolved against `url` each
   * time they are read.
   *
   * @defaultValue `true` with `url`, else `false`
   */
  public?: boolean
  allowedImports?: string[]
}

export interface S3StorageConfig extends CommonStorageConfig {
  type: 's3'
  bucket: string
  /** The configuration of the aws-lite S3 client. */
  s3: {
    /**
     * The URL of the S3 service.
     *
     * @defaultValue `https://s3.${region}.amazonaws.com`
     */
    endpoint?: string
    region: string
    credentials: {
      accessKeyId: string
      secretAccessKey: string
      sessionToken?: string
    }
  }
  /** The canned ACL of stored objects, e.g. `'public-read'`. */
  acl?: string
  cacheControl?: string
  contentDisposition?: string
  contentEncoding?: string
  storageClass?: string
  serverSideEncryption?: string
  sseKmsKeyId?: string
}

export interface DiskStorageConfig extends CommonStorageConfig {
  type: 'disk'
  /**
   * The path to the directory where assets are stored on.
   */
  path: string
  /**
   * Whether to store files in a two-level nested folder structure using the
   * first two characters of the file key.
   *
   * @defaultValue `true`
   */
  nestedFolders?: boolean
}

export type StorageConfig = S3StorageConfig | DiskStorageConfig

export type Models = Record<string, Class<Model>>

interface AsyncRequestLocals {
  transaction: objection.Transaction
  logger: PinoLogger
  session: Record<string, any> | null
}

export class Application<$Models extends Models = Models> {
  constructor(options: {
    basePath?: string
    config?: ApplicationConfig
    validator?: Validator
    /**
     * Subscribe to application events. Event names: `'before:start'`,
     * `'after:start'`, `'before:stop'`, `'after:stop'`, `'error'`
     */
    events?: Record<
      string,
      OrArrayOf<(this: Application<$Models>, ...args: any[]) => void>
    >
    models?: $Models
    /** Service classes or instances to register. */
    services?: Services
  })

  /** The base path for resolving relative paths. */
  basePath: string
  /** The merged application configuration. */
  config: ApplicationConfig
  /** The Knex instance for database access. */
  knex: Knex
  /** Whether the application is currently running. */
  isRunning: boolean
  /** The schema validator instance. */
  validator: Validator
  /** Registered storage instances by name. */
  storages: ResolvedStorages
  /** Registered service instances by name. */
  services: ResolvedServices
  /** The secrets of `config.app.keys`. */
  keys?: string[]
  models: $Models

  setup(): Promise<void>
  /** Calls `start()` and exits the process on failure. */
  execute(): Promise<void>
  start(): Promise<void>
  stop(timeout?: number): Promise<void>
  /**
   * Calls `deleteExpiredRecords()` on every model, and throws their errors in
   * an `AggregateError`.
   * @overridable
   */
  deleteExpiredRecords(): Promise<void>

  /** Configures the pino logger instance. */
  setupLogger(): void
  /** Configures the Knex database connection. */
  setupKnex(): void
  /** Adds a storage from its configuration under `name`. */
  addStorage(config: StorageConfig, name: string): Storage
  /** Adds a storage instance under `name`, or under its own name. */
  addStorage(storage: Storage, name?: string): Storage

  addStorages(storages: StorageConfigs): void
  setupStorages(): Promise<void>
  /** Returns a storage by name, or `null` if not found. */
  getStorage<K extends string>(
    name: K
  ): K extends keyof ResolvedStorages
    ? ResolvedStorages[K]
    : Storage | null

  addService(
    service: Service | Class<Service>,
    name?: string
  ): void

  addServices(services: Services): void
  setupServices(): Promise<void>
  /** Returns a service by name. */
  getService<K extends string>(
    name: K
  ): K extends keyof ResolvedServices
    ? ResolvedServices[K]
    : Service | null

  /** Finds a service matching the given predicate. */
  findService(
    callback: (service: Service) => boolean
  ): Service | null

  addModel(model: Class<Model>): void
  addModels(models: Models | Class<Model>[]): void
  setupModels(): Promise<void>
  /**
   * Returns a model class by name. Also looks up
   * `${name}Model` if the name doesn't already end in
   * 'Model'.
   */
  getModel(name: string): Class<Model> | null
  /** Finds a model class matching the given predicate. */
  findModel(
    callback: (model: Class<Model>) => boolean
  ): Class<Model> | null

  /** Compiles a plain JSON schema into a validation function. */
  compileJsonSchema(
    jsonSchema: Schema,
    options?: Record<string, any>
  ): Ajv.ValidateFunction | null

  /**
   * Compiles a schema in Dito.js' format, as used by model properties, into a
   * validation function.
   */
  compileDitoSchema(
    schema: Schema,
    options?: Record<string, any>
  ): Ajv.ValidateFunction | null

  /**
   * Compiles action parameter definitions into a
   * validation function and metadata.
   */
  compileParametersValidator(
    parameters:
      | Record<string, Schema>
      | Array<{ name?: string } & Schema>,
    options?: Record<string, any>
  ): CompiledParametersValidator

  /** Creates a ValidationError from raw error data. */
  createValidationError(error: {
    type: string
    message?: string
    errors: Ajv.ErrorObject[]
    options?: Record<string, any>
    json?: any
  }): ValidationError

  /** Creates a DatabaseError from a native DB error. */
  createDatabaseError(error: objection.DBError): DatabaseError

  /**
   * Wraps a database identifier through Knex's
   * `wrapIdentifier` (e.g. camelCase to snake_case).
   */
  normalizeIdentifier(identifier: string): string
  /**
   * Reverses a database identifier through Knex's
   * `postProcessResponse` (e.g. snake_case to camelCase).
   */
  denormalizeIdentifier(identifier: string): string
  /** Normalizes a URL path. */
  normalizePath(path: string): string

  /** Formats an error for logging/response. */
  formatError(error: Error | ResponseError): unknown

  /** Logs an error to the application logger. */
  logError(error: Error | ResponseError): void
  /**
   * Finds every place in the data that stores an asset file, one reference
   * for each occurrence.
   */
  getAssetReferences(options?: {
    models?: string[]
    storage?: string | null
    keys?: string[] | null
    transaction?: objection.Transaction | null
  }): Promise<AssetReference[]>

  /**
   * Sets the counts of all assets to the number of their references, and
   * creates the missing assets of referenced files. With `dryRun`, it only
   * returns what it would change.
   */
  recountAssets(options?: {
    dryRun?: boolean
    transaction?: objection.Transaction | null
  }): Promise<{
    changed: { asset: InstanceType<typeof AssetModel>; count: number }[]
    missing: { key: string; references: AssetReference[] }[]
    lost: { key: string; references: AssetReference[] }[]
  }>

  /**
   * Releases unused and unsaved assets past `deleteUnusedAfter` and
   * `deleteUnsavedAfter`, or past `olderThan` for both.
   */
  releaseUnusedAssets(options?: {
    olderThan?: string | number | false | null
    transaction?: objection.Transaction | null
    concurrency?: number
  }): Promise<Model[]>

  /**
   * Lists the files of the storages without asset and reference that haven't
   * changed for `olderThan`, and removes them with `remove`.
   */
  findOrphanedFiles(options?: {
    storages?: string[]
    olderThan?: string | number
    remove?: boolean
    concurrency?: number
  }): Promise<
    (ListedFile & { storage: string; error?: unknown })[]
  >

  /**
   * Creates Asset model records for the given files.
   * Returns the inserted assets, or an empty array if no
   * AssetModel is registered.
   */
  createAssets(
    storage: Storage,
    files: AssetFile[],
    count?: number,
    transaction?: objection.Transaction | null
  ): Promise<Model[]>

  /**
   * Handles added, removed, and changed asset files.
   * Imports foreign assets and updates counts. Returns
   * the imported files, or an empty array if no
   * AssetModel is registered.
   */
  handleAddedAndRemovedAssets(
    storage: Storage,
    addedFiles: AssetFile[],
    removedFiles: AssetFile[],
    changedFiles: AssetFile[],
    transaction?: objection.Transaction | null,
    options?: { maxSize?: string | number }
  ): Promise<AssetFile[]>

  /**
   * Finds and imports missing assets from external
   * sources (data URIs, file:// URLs, or HTTP URLs).
   * Returns the list of imported files.
   */
  addForeignAssets(
    storage: Storage,
    files: AssetFile[],
    transaction?: objection.Transaction | null,
    options?: { maxSize?: string | number }
  ): Promise<AssetFile[]>

  /**
   * Handles modifications to existing asset files by
   * updating their stored data. Returns the list of
   * modified files.
   */
  handleModifiedAssets(
    storage: Storage,
    files: AssetFile[],
    transaction?: objection.Transaction | null
  ): Promise<AssetFile[]>

  getAssetConfig(options?: {
    models?: string[]
    normalizeDbNames?: boolean
  }): Record<string, Record<string, Record<string, any>>>

  logger: PinoLogger
  requestStorage: AsyncLocalStorage<AsyncRequestLocals>
  requestLocals: Partial<AsyncRequestLocals>
}

/**
 * The application of the process, for code that has no `app` of its own.
 * Throws if no application or multiple were created.
 */
export function useApp<$Models extends Models = Models>(): Application<$Models>

export interface AssetReference {
  key: string
  file: AssetFile
  /** The name of the model that stores the file. */
  model: string
  /** The id of the record that stores the file, an array for composite ids. */
  id: Id | Id[]
  /** The data path of the file inside the record, e.g. `'photos/1'`. */
  dataPath: string
  /** The name of the storage of the file. */
  storage: string
  /** The asset configuration of the model that the file was found through. */
  config: ModelAsset
}

export interface Application extends EventEmitter {}

export type SchemaType = LiteralUnion<
  | 'string'
  | 'text'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'object'
  | 'array'
  | 'null'
  | 'date'
  | 'datetime'
  | 'timestamp'
  | 'color'
>

type RelatedModel<T> = T extends (infer U)[]
  ? U extends Model
    ? U
    : never
  : T extends Model
    ? T
    : never

type ModelName<T extends Model, $Models, R = ResolveModels<$Models>> = {
  [K in keyof R]: R[K] extends Class<T> ? K : never
}[keyof R]

type ResolveModels<$Models> = $Models extends Promise<infer M> ? M : $Models

type OnlyModels<$Models, R = ResolveModels<$Models>> = {
  [K in keyof R as R[K] extends ModelClass ? K : never]: R[K]
}

type HasModels<$Models> = keyof OnlyModels<$Models> extends never ? false : true

type ModelRef<T extends Model, $Models> =
  HasModels<$Models> extends true
    ? `${ModelName<T, $Models> & string}.${keyof SerializedModel<T> & string}`
    : string

type AnyModelRef<$Models> =
  HasModels<$Models> extends true
    ? `${string}.${string}`
    : string

/**
 * The supported relation types for model associations.
 *
 * - `'belongsTo'` — single model, foreign key on this table
 * - `'hasOne'` — single model, foreign key on the other table
 * - `'hasMany'` — array of models, foreign key on the other table
 * - `'manyToMany'` — array of models, via a join table
 * - `'hasOneThrough'` — single model, via a join table
 *
 * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/relations.md#relation-types|Relation Types}
 */
export type RelationType =
  | 'belongsTo'
  | 'hasMany'
  | 'hasOne'
  | 'manyToMany'
  | 'hasOneThrough'

type RelationTypeForProperty<T> = T extends Model[]
  ? 'hasMany' | 'manyToMany'
  : T extends Model
    ? 'belongsTo' | 'hasOne' | 'hasOneThrough'
    : RelationType

/**
 * A model relation definition describing how two models are associated.
 *
 * When used with type arguments, provides type-safe `from`/`to` strings
 * and narrows `relation` based on the property type (array vs single
 * model).
 *
 * @example
 * ```ts
 * // Untyped — accepts any relation definition:
 * const rel: ModelRelation = {
 *   relation: 'hasMany',
 *   from: 'Tag.id',
 *   to: 'Task.tagId'
 * }
 * ```
 *
 * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/relations.md|Relations}
 */
export interface ModelRelation<
  $Owner extends Model = Model,
  $Related extends Model = Model,
  $Models = unknown,
  $PropertyType = unknown
> {
  /**
   * The type of relation
   *
   * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/relations.md#relation-types|Relation Types}
   */
  relation: unknown extends $PropertyType
    ? RelationType
    : RelationTypeForProperty<$PropertyType>
  /**
   * The model and property name from which the relation is to be built, as a
   * string with both identifiers separated by '.', e.g.:
   * 'FromModelClass.fromPropertyName'
   */
  from: ModelRef<$Owner, $Models>
  /**
   * The model and property name to which the relation is to be built, as a
   * string with both identifiers separated by '.', e.g.:
   * 'ToModelClass.toPropertyName'
   */
  to: ModelRef<$Related, $Models>
  /**
   * An existing join model class or join table for through relations. Without
   * it, the join model class and table are built automatically.
   *
   * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/relations.md#join-models-and-tables|Join Models and Tables}
   */
  through?: {
    /**
     * The model and property name or table and column name of an existing
     * join model class or join table from which the through relation is to
     * be built, as a string with both identifiers separated by '.', e.g.:
     * 'FromModelClass.fromPropertyName'
     */
    from: AnyModelRef<$Models>
    /**
     * The model and property name or table and column name of an existing
     * join model class or join table to which the through relation is to be
     * built, as a string with both identifiers separated by '.', e.g.:
     * 'toModelClass.toPropertyName'
     */
    to: AnyModelRef<$Models>
    /**
     * List additional columns to be added to the related model.
     *
     * When working with a join model class or table, extra columns from it
     * can be added to the related model, as if it was define on its own
     * table. They then appear as additional properties on the related
     * model.
     */
    extra?: string[]
  }
  /**
   * Controls whether the relation is the inverse of another relation.
   *
   * This information is only required when working with through relations.
   * Without it, Dito.js wouldn't be able to tell which side of the relation is
   * on the left-hand side, and which is on the right-hand side when
   * automatically creating the join model class and table.
   */
  inverse?: boolean
  /**
   * Optionally overrides the related model class derived from
   * the `to` property. Can be specified as the name the model
   * was registered with or the model class itself.
   */
  modelClass?: string | Class<$Related>
  /**
   * Optionally, one or more scopes can be defined to be applied when
   * loading the relation's models. The scopes need to be defined in the
   * related model class' scopes definitions.
   */
  scope?: OrArrayOf<string>
  /**
   * Optionally, a filter to apply when loading the relation's models.
   * Accepts a Dito.js filter name/object (resolved via the related model's
   * filters), or a callback/find-filter object as an alias for `modify`.
   */
  filter?:
    | string
    | { [name: string]: unknown[] }
    | ((query: QueryBuilder<Model>) => void)
    | Record<string, unknown>
  /**
   * Controls whether the auto-inserted foreign key property should be marked as
   * nullable. This only makes sense on a 'belongsTo' relation, where the model
   * class holds the foreign key, and only when the foreign key isn't already
   * explicitly defined in the Model Properties.
   */
  nullable?: boolean
  /**
   * Controls whether the relation owns the models that it holds, or whether it
   * is simply relating to them, and a relation elsewhere is considered to be
   * their owner.
   */
  owner?: boolean
  /**
   * An optional modify callback or find-filter object to scope the relation
   * query. This is the Objection.js-native way to modify relation queries.
   *
   * As a function: `modify: query => query.where('active', true)`
   * As an object: `modify: { active: true }` (converted to a find-filter)
   */
  modify?:
    | ((query: QueryBuilder<Model>) => void)
    | Record<string, unknown>
  /**
   * The settings of strict graphs for the models of this relation in the
   * graph methods, e.g. `{ removed: 'preserve' }`, which override
   * the ones that Dito.js generates.
   */
  graphOptions?: objection.GraphRelationSettings
}

export type ModelProperty<T = any> = Schema<T> & {
  /** Marks the column as the primary key in the database. */
  primary?: boolean
  /**
   * Defines if the property is a foreign key.
   *
   * Finds the information about the related model in the relations definition
   * and adds a reference to the related model table in migrations, by calling
   * the .references(columnName).inTable(tableName) method.
   */
  foreign?: boolean
  /**
   * Marks the property that holds the model's version, a `timestamp` or an
   * `integer`. Member actions send it in the `Dito-Record-Version` header, and
   * saves that send it back fail with status 412 if the record changed since.
   * Every update writes the next version.
   *
   * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/controllers.md#stale-saves Stale saves}
   */
  version?: boolean
  /**
   * Adds an index to the database column in the migrations, by calling the
   * .index() method.
   */
  index?: boolean
  /**
   * Marks the column as nullable in the migrations, by calling the .nullable()
   * method.
   */
  nullable?: boolean
  /**
   * Adds a unique constraint to the table for the given column in the
   * migrations, by calling the .unique() method. If a string is provided, all
   * columns with the same string value for unique are grouped together in one
   * unique constraint, by calling .unique([column1, column2, …]).
   */
  unique?: boolean | string
  /**
   * Marks the column for a property of type 'integer' to be
   * unsigned in the migrations, by calling the .unsigned()
   * method.
   */
  unsigned?: boolean
  /**
   * Marks the property as computed.
   *
   * Computed properties are not present as columns in the database itself. They
   * can be created either by an SQL statement (SELECT … AS), or by a getter
   * accessor defined on the model. Computed properties are set when converting
   * to JSON if not present already, and removed again before data is sent to
   * the database.
   */
  computed?: boolean
  /**
   * Marks the property as hidden, so that it does not show up in data
   * converted to JSON.
   *
   * This can be used for sensitive data.
   */
  hidden?: boolean
}

/**
 * A scope function that modifies a query builder in-place
 * to apply filtering or ordering logic. The return value
 * is ignored at runtime.
 *
 * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/queries.md#scopes|Scopes}
 */
// Scopes, filters and modifiers are declared through methods, to make their
// parameters bivariant, so that models can type them with their own query
// builders, e.g. `QueryBuilder<MyModel>` instead of `QueryBuilder<Model>`.
export type ModelScope<$Model extends Model = Model> = {
  bivarianceHack(
    query: QueryBuilder<$Model>,
    applyParentScope: (query: QueryBuilder<$Model>) => QueryBuilder<$Model>
  ): QueryBuilder<$Model, any> | void
}['bivarianceHack']

/**
 * Map of scope names to scope functions, or to find-filter objects that are
 * applied through `find()`. Scopes can be
 * applied via `withScope()` on queries or set as defaults
 * on controllers.
 *
 * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/queries.md#scopes|Scopes}
 */
export type ModelScopes<$Model extends Model = Model> = Record<
  string,
  ModelScope<$Model> | Record<string, unknown>
>

/**
 * A query modifier function that transforms a query builder.
 * Modifiers are reusable query fragments applied via
 * `.modify('name')` on queries.
 */
export type ModelModifier<$Model extends Model = Model> = {
  bivarianceHack(query: QueryBuilder<$Model>, ...args: any[]): void
}['bivarianceHack']

/**
 * Map of modifier names to modifier functions.
 */
export type ModelModifiers<$Model extends Model = Model> = Record<
  string,
  ModelModifier<$Model>
>

/**
 * A filter handler function that modifies a query builder
 * based on external parameters (e.g. from URL query strings).
 */
export type ModelFilterFunction<$Model extends Model = Model> = {
  bivarianceHack(queryBuilder: QueryBuilder<$Model>, ...args: any[]): void
}['bivarianceHack']

/**
 * Registry of known filter type names for use with
 * `{ filter: '...', properties: [...] }` in model filter definitions.
 *
 * Filter types are reusable query filters registered via
 * `QueryFilters.register()`. Dito.js ships with three built-in types:
 * - `'text'` — text search with operators (contains, equals, etc.)
 * - `'equals'` — comparison with one value, or with a list of values
 * - `'date-range'` — date range filtering with from/to parameters
 *
 * Register custom filter types at runtime with
 * `QueryFilters.register()`, then declare them for type safety
 * via module augmentation:
 *
 * ```ts
 * // Register at runtime:
 * QueryFilters.register({
 *   'country': {
 *     parameters: { code: { type: 'string' } },
 *     handler(query, property, { code }) {
 *       query.where(property, code)
 *     }
 *   }
 * })
 *
 * // Declare for type safety:
 * declare module '@ditojs/server' {
 *   interface QueryFilterTypes {
 *     'country': true
 *   }
 * }
 * ```
 *
 * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/queries.md#filters|Filters}
 */
export interface QueryFilterTypes {
  'text': true
  'equals': true
  'date-range': true
}

/**
 * A model filter definition. Can be one of:
 *
 * - A **built-in filter** reference (`{ filter: 'text' }` or
 *   `{ filter: 'date-range' }`) with optional `properties`.
 * - A **custom filter** with a `handler` function, optional
 *   `parameters` schema for validation, and optional
 *   `response` schema.
 * - A bare **handler function** as shorthand.
 *
 * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/queries.md#filters|Filters}
 */
export type ModelFilter<$Model extends Model = Model> =
  | {
      filter: keyof QueryFilterTypes
      properties?: string[]
    }
  | {
      handler: ModelFilterFunction<$Model>
      parameters?: { [key: string]: Schema }
      response?: Schema
      // TODO: validate type
      validate?: any
    }
  | ModelFilterFunction<$Model>

/**
 * Map of filter names to filter definitions.
 *
 * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/queries.md#filters|Filters}
 */
export type ModelFilters<$Model extends Model = Model> = Record<
  string,
  ModelFilter<$Model>
>

/**
 * Configuration for a model asset property, linking it to a
 * named storage backend.
 */
export interface ModelAsset {
  /** The name of the storage backend to use. */
  storage: string
  /**
   * Whether to read image dimensions (width/height) on
   * upload.
   */
  readDimensions?: boolean
  /**
   * Whether to read the color space of the ICC profile that
   * JPEG and PNG images embed on upload.
   */
  readColorProfile?: boolean
  /**
   * The maximum size of files that writes import from `allowedImports` URLs
   * or copy from other storages, in bytes or as a string like `'10MB'`.
   */
  maxSize?: string | number
}

/** Map of property names to their asset configurations. */
export type ModelAssets = Record<string, ModelAsset>

export interface ModelOptions extends objection.ModelOptions {
  graph?: boolean
  async?: boolean
  mutable?: boolean
}

type ModelHookFunction<$Model extends Model, $Result> = (
  args: objection.StaticHookArguments<$Model, $Result>
) => void

/**
 * Map of lifecycle hook names to handler functions. Hook
 * names follow the pattern `'before:operation'` or
 * `'after:operation'` where operation is `find`, `insert`,
 * `update`, or `delete`. Keys can list several hooks separated
 * by commas, and values can be arrays of handlers.
 *
 * @example
 * ```ts
 * static hooks: ModelHooks<MyModel> = {
 *   'before:insert': ({ items }) => {
 *     for (const item of items) {
 *       item.createdAt = new Date()
 *     }
 *   }
 * }
 * ```
 */
export type ModelHooks<$Model extends Model = Model> = {
  [K in ModelHookKey]?: OrArrayOf<
    ModelHookFunction<$Model, ModelHookResults<$Model>[K]>
  >
} & {
  // Several hooks, separated by commas:
  [key: `${ModelHookKey},${string}`]: OrArrayOf<
    ModelHookFunction<$Model, ModelHookResults<$Model>[ModelHookKey]>
  >
}

// The `result` of each hook, in the shape that the query returns:
type ModelHookResults<$Model extends Model = Model> = {
  'before:find': undefined
  'after:find': $Model | $Model[] | undefined
  'before:insert': undefined
  'after:insert': $Model | $Model[]
  'before:update': undefined
  'after:update': number | $Model | $Model[] | undefined
  'before:delete': undefined
  'after:delete': number | $Model | $Model[] | undefined
}

type ModelHookKey = keyof ModelHookResults

// objection's static side, minus the members that dito types with its own
// `Model` and `QueryBuilder`. objection's versions use its own types, which
// these can't be compatible with, e.g. modifiers receive objection's
// QueryBuilder, while they always receive dito's at runtime. Dito mixes the
// event emitter and the knex helpers into the static side of models.
interface ObjectionModelStatic
  extends Omit<
    typeof objection.Model,
    'modifiers' | 'query' | 'fromJson' | 'createNotFoundError'
  >,
    EventEmitter,
    KnexHelper {
  new (): objection.Model
}
declare const ObjectionModel: ObjectionModelStatic

export class Model extends ObjectionModel {
  static query<M extends Model>(
    this: Constructor<M>,
    trxOrKnex?: objection.TransactionOrKnex
  ): QueryBuilder<M, M[]>

  constructor(json?: Record<string, any>)

  /** @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/models.md#properties|Properties} */
  static properties: ModelProperties

  /** @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/relations.md|Relations} */
  static relations: ModelRelations

  /** @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/queries.md#scopes|Scopes} */
  static scopes: ModelScopes<Model>

  /** @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/queries.md#filters|Filters} */
  static filters: ModelFilters<Model>

  /**
   * Reusable named query fragments applied via
   * `.modify('name')` on query builders. Commonly used
   * to define shared select sets or filter conditions.
   *
   * @example
   * ```ts
   * // Define modifiers on a model:
   * static modifiers = {
   *   sharedSelects: query =>
   *     query.select('id', 'name', 'status'),
   *   whereActive: query =>
   *     query.where('active', true)
   * }
   *
   * // Use them on queries via QueryBuilder.modify():
   * query.modify('sharedSelects').modify('whereActive')
   * ```
   */
  static modifiers: ModelModifiers<Model>

  /**
   * Additional JSON Schema properties that are deep-merged
   * into the model's compiled schema (built from
   * {@link Model.properties}). Used for example to add
   * a custom `validate` function for cross-field validation.
   *
   * @example
   * ```ts
   * static schema: Schema = {
   *   validate({ data, options }) {
   *     if (!data.name) {
   *       throw new Error('Name is required')
   *     }
   *     return true
   *   }
   * }
   * ```
   */
  static schema: Schema

  static hooks: ModelHooks<Model>

  static assets: ModelAssets

  /**
   * Model options, merged from the class hierarchy into `definition.options`,
   * e.g. `usernameProperty` of {@link UserMixin}.
   */
  static options: Record<string, any>

  /** The merged definition object, assembled from the class hierarchy. */
  static get definition(): {
    properties: ModelProperties
    relations: ModelRelations
    scopes: Record<string, ModelScope>
    filters: ModelFilters
    hooks: ModelHooks
    assets: ModelAssets
    options: Record<string, any>
    modifiers: ModelModifiers
    schema: Schema
  }

  /** Derived from class name (removes 'Model' suffix). */
  static get tableName(): string
  /** Returns the primary key column(s). */
  static get idColumn(): string | string[]
  /**
   * Returns the cached converted relation mappings for
   * the model.
   */
  static get relationMappings(): Record<
    string,
    objection.RelationMapping<Model>
  >

  /** Returns the cached converted JSON schema. */
  static get jsonSchema(): Record<string, any>
  /** Aliases `computedAttributes`. */
  static get virtualAttributes(): string[]

  static get jsonAttributes(): string[]
  static get booleanAttributes(): string[]
  /** The `date` attributes, stored and returned as plain dates. */
  static get dateAttributes(): string[]
  /** The `datetime` and `timestamp` attributes. */
  static get datetimeAttributes(): string[]
  static get computedAttributes(): string[]
  static get hiddenAttributes(): string[]
  /** The property marked with `version: true`, or `null`. */
  static get versionProperty(): string | null

  /** The application instance this model is registered with. */
  static app: Application<Models>
  /** Whether the model has been initialized by the application. */
  static isInitialized: boolean
  /** Whether to deep-clone object attributes on read. */
  static cloneObjectAttributes: boolean
  /**
   * Only pick properties defined in jsonSchema
   * for database JSON.
   */
  static pickJsonSchemaProperties: boolean
  /** Whether to use LIMIT 1 in first() queries. */
  static useLimitInFirst: boolean

  /** Called by the application during model registration. */
  static configure(app: Application<Models>): void
  /**
   * Called by the application after all models are configured, before
   * `initialize()`. Overrides need to call `super.setup()`.
   * @overridable
   */
  static setup(): void
  /**
   * Async initialization hook. Override in subclasses for
   * setup that requires async operations.
   * @overridable
   */
  static initialize(): void | Promise<void>

  /**
   * Creates a model instance from JSON data. Dito's
   * override adds async validation support: returns a
   * Promise when `options.async` is true.
   * @override
   */
  static fromJson<M extends Model>(
    this: Constructor<M>,
    json: Record<string, any>,
    options: ModelOptions & { async: true }
  ): Promise<M>

  static fromJson<M extends Model>(
    this: Constructor<M>,
    json: Record<string, any>,
    options?: ModelOptions & { async?: false }
  ): M

  static fromJson<M extends Model>(
    this: Constructor<M>,
    json: Record<string, any>,
    options?: ModelOptions
  ): M | Promise<M>

  /** Returns the named scope function, if defined. */
  static getScope(name: string): ModelScope | undefined
  /** Returns whether the model has the named scope. */
  static hasScope(name: string): boolean
  /**
   * Creates a reference instance containing only the
   * identifier properties.
   */
  static getReference(
    modelOrId: Model | Id,
    includeProperties?: string[]
  ): Model

  /** Returns whether the given value is a model reference. */
  static isReference(obj: unknown): boolean
  /** Returns the named property definition, if found. */
  static getProperty(name: string): ModelProperty | null
  /** Returns the model's query modifiers. */
  static getModifiers(): ModelModifiers

  /**
   * Returns property names matching the given filter
   * function.
   */
  static getAttributes(
    filter: (property: ModelProperty) => boolean
  ): string[]

  /** Returns relations where this model is the related side. */
  static getRelatedRelations(): objection.Relation[]

  /**
   * Maps property names to column names (identity
   * function — naming is handled at Knex level).
   * @override
   */
  static propertyNameToColumnName(
    propertyName: string
  ): string

  /**
   * Maps column names to property names (identity
   * function — naming is handled at Knex level).
   * @override
   */
  static columnNameToPropertyName(
    columnName: string
  ): string

  /**
   * Handles modifiers not found directly on the model by
   * checking scopes and special prefixes.
   * @override
   */
  static modifierNotFound(
    query: QueryBuilder<Model>,
    modifier: string | Function
  ): void

  /**
   * Creates a NotFoundError with model context.
   * @override
   */
  static createNotFoundError(
    ctx: Record<string, any>,
    error?: Error
  ): NotFoundError

  /**
   * Returns the shared application validator.
   * @override
   */
  static createValidator(): Validator

  /**
   * Creates a typed validation or relation error from
   * raw error data.
   * @override
   */
  static createValidationError(error: {
    type: string
    message?: string
    errors: any[]
    options?: Record<string, any>
    json?: any
  }): ResponseError

  /** Starts a new transaction. */
  static transaction(): Promise<objection.Transaction>
  /**
   * Runs a handler within a new transaction, or within `trx` if given, and
   * resolves to its result.
   */
  static transaction<T>(
    handler: (trx: objection.Transaction) => Promise<T>
  ): Promise<T>

  static transaction<T>(
    trx: objection.Transaction | null | undefined,
    handler: (trx: objection.Transaction) => Promise<T>
  ): Promise<T>

  static getPropertyOrRelationAtDataPath(
    dataPath: OrArrayOf<string>
  ): {
    property?: ModelProperty | null
    relation?: objection.Relation | null
    wildcard?: string | null
    dataPath?: string | null
    nestedDataPath?: string | null
    name?: string
    expression?: string | null
  }

  /**
   * Creates a query builder for a relation. Unlike
   * Objection.js, Dito automatically aliases the query
   * to the relation name.
   * @override
   */
  static relatedQuery<M extends Model, K extends keyof M>(
    this: Constructor<M>,
    relationName: K,
    trx?: objection.Transaction
  ): QueryBuilder<RelatedModel<M[K]>>

  static relatedQuery<RM extends Model>(
    this: Constructor<Model>,
    relationName: string,
    trx?: objection.Transaction
  ): QueryBuilder<RM>

  /**
   * Hook called before find queries.
   * @overridable
   */
  static beforeFind(
    args: objection.StaticHookArguments<Model>
  ): Promise<void>

  /**
   * Hook called after find queries.
   * @overridable
   */
  static afterFind(
    args: objection.StaticHookArguments<Model, ModelHookResults['after:find']>
  ): Promise<void>

  /**
   * Hook called before insert queries.
   * @overridable
   */
  static beforeInsert(
    args: objection.StaticHookArguments<Model>
  ): Promise<void>

  /**
   * Hook called after insert queries.
   * @overridable
   */
  static afterInsert(
    args: objection.StaticHookArguments<Model, ModelHookResults['after:insert']>
  ): Promise<void>

  /**
   * Hook called before update queries.
   * @overridable
   */
  static beforeUpdate(
    args: objection.StaticHookArguments<Model>
  ): Promise<void>

  /**
   * Hook called after update queries.
   * @overridable
   */
  static afterUpdate(
    args: objection.StaticHookArguments<Model, ModelHookResults['after:update']>
  ): Promise<void>

  /**
   * Hook called before delete queries.
   * @overridable
   */
  static beforeDelete(
    args: objection.StaticHookArguments<Model>
  ): Promise<void>

  /**
   * Hook called after delete queries.
   * @overridable
   */
  static afterDelete(
    args: objection.StaticHookArguments<Model, ModelHookResults['after:delete']>
  ): Promise<void>

  /**
   * Deletes the model's expired records, called by
   * `app.deleteExpiredRecords()`.
   * @overridable
   */
  static deleteExpiredRecords(): Promise<void>

  static count: {
    (column?: objection.ColumnRef, options?: { as: string }): Promise<number>
    (aliasToColumnDict: Record<string, string | string[]>): Promise<number>
    (...columns: objection.ColumnRef[]): Promise<number>
  }

  /**
   * Filters a model graph using a relation expression,
   * removing any data not matching the expression.
   */
  static filterGraph<M extends Model>(
    this: Constructor<M>,
    modelGraph: M | PartialDitoModelGraph<M>,
    expr: string | objection.RelationExpression<M>
  ): M

  static filterGraph<M extends Model>(
    this: Constructor<M>,
    modelGraph: (M | PartialDitoModelGraph<M>)[],
    expr: string | objection.RelationExpression<M>
  ): M[]

  /**
   * Populates a model graph by loading relations defined
   * in the given expression.
   */
  static populateGraph<M extends Model>(
    this: Constructor<M>,
    modelGraph: M | PartialDitoModelGraph<M>,
    expr: string | objection.RelationExpression<M>,
    trx?: objection.Transaction
  ): Promise<M>

  static populateGraph<M extends Model>(
    this: Constructor<M>,
    modelGraph: (M | PartialDitoModelGraph<M> | null)[],
    expr: string | objection.RelationExpression<M>,
    trx?: objection.Transaction
  ): Promise<(M | null)[]>

  static populateGraph<M extends Model>(
    this: Constructor<M>,
    modelGraph: null,
    expr: string | objection.RelationExpression<M>,
    trx?: objection.Transaction
  ): Promise<null>

  QueryBuilderType: QueryBuilder<this, this[]>

  $app: Application<Models>
  /**
   * Called after model construction. Override in subclasses
   * for custom instance initialization.
   * @overridable
   */
  $initialize(): void
  $is(model: Model | null | undefined): boolean
  /** Returns `true` if all named properties are defined. */
  $has(...properties: string[]): boolean
  // NOTE: It starts a transaction like the static `transaction()`, but has to
  // stay compatible with objection's types, which declare `Knex`:
  $transaction(): Knex
  /**
   * Runs a handler within a new transaction, or within `trx` if given, and
   * resolves to its result.
   */
  $transaction<T>(
    handler: (trx: objection.Transaction) => Promise<T>
  ): Promise<T>

  $transaction<T>(
    trx: objection.Transaction | null | undefined,
    handler: (trx: objection.Transaction) => Promise<T>
  ): Promise<T>

  /** Emits an event on this model instance. */
  $emit(event: string, ...args: any[]): Promise<any[]>
  /**
   * Filters a model graph using a relation expression,
   * removing data not matching the expression.
   */
  $filterGraph(
    modelGraph: Model | Model[],
    expr: string | objection.RelationExpression<Model>
  ): Model | Model[]

  /**
   * Populates a model graph by loading relations defined
   * in the given expression.
   */
  $populateGraph(
    modelGraph: Model | Model[],
    expr: string | objection.RelationExpression<Model>,
    trx?: objection.Transaction
  ): Promise<Model | Model[]>

  $update(
    attributes: Partial<ModelDataProperties<this>>,
    trx?: objection.Transaction
  ): objection.SingleQueryBuilder<objection.QueryBuilderType<this>>

  $patch(
    attributes: Partial<ModelDataProperties<this>>,
    trx?: objection.Transaction
  ): objection.SingleQueryBuilder<objection.QueryBuilderType<this>>

  $validate<$JSON extends null | {}>(
    json?: $JSON,
    options?: ModelOptions & Record<string, any>
  ): ($JSON | this) | Promise<$JSON | this>

  $validateGraph(
    options?: ModelOptions & Record<string, any>
  ): Promise<this>

  /**
   * Sets JSON data on the model instance. Triggers
   * `$initialize()` when appropriate.
   * @override
   */
  $setJson(
    json: Record<string, any>,
    options?: ModelOptions
  ): this

  /**
   * Formats data for database storage. Converts dates to
   * ISO strings, handles boolean conversion for SQLite,
   * and removes computed properties.
   * @override @overridable
   */
  $formatDatabaseJson(
    json: Record<string, any>
  ): Record<string, any>

  /**
   * Parses data from the database. Converts SQLite
   * booleans back and delegates to `$parseJson()` for
   * date and AssetFile handling.
   * @override @overridable
   */
  $parseDatabaseJson(
    json: Record<string, any>,
    options?: objection.DatabaseJsonOptions
  ): Record<string, any>

  /**
   * Parses general JSON data. Converts date strings to
   * Date objects and handles asset file conversion.
   * `trusted` asset files skip the verification of their signature.
   * @override @overridable
   */
  $parseJson(
    json: Record<string, any>,
    options?: ModelOptions & { trusted?: boolean }
  ): Record<string, any>

  /**
   * Formats data for API output. Removes hidden
   * attributes from the JSON representation.
   * @override @overridable
   */
  $formatJson(
    json: Record<string, any>
  ): Record<string, any>

  /* -------------------- Start QueryBuilder.mixin(Model) ------------------- */
  static first: StaticQueryBuilderMethod<'first'>
  static find: StaticQueryBuilderMethod<'find'>
  static findOne: StaticQueryBuilderMethod<'findOne'>
  static findById: StaticQueryBuilderMethod<'findById'>

  static withGraph: StaticQueryBuilderMethod<'withGraph'>
  static withGraphFetched: StaticQueryBuilderMethod<'withGraphFetched'>
  static withGraphJoined: StaticQueryBuilderMethod<'withGraphJoined'>
  static clearWithGraph: StaticQueryBuilderMethod<'clearWithGraph'>

  static withScope: StaticQueryBuilderMethod<'withScope'>
  static applyScope: StaticQueryBuilderMethod<'applyScope'>
  static clearWithScope: StaticQueryBuilderMethod<'clearWithScope'>

  static clear: StaticQueryBuilderMethod<'clear'>
  static select: StaticQueryBuilderMethod<'select'>

  static insert: StaticQueryBuilderMethod<'insert'>
  static upsert: StaticQueryBuilderMethod<'upsert'>
  static update: StaticQueryBuilderMethod<'update'>
  static patch: StaticQueryBuilderMethod<'patch'>
  static delete: StaticQueryBuilderMethod<'delete'>

  static updateById: StaticQueryBuilderMethod<'updateById'>
  static patchById: StaticQueryBuilderMethod<'patchById'>
  static deleteById: StaticQueryBuilderMethod<'deleteById'>

  static truncate: StaticQueryBuilderMethod<'truncate'>

  static insertAndFetch: StaticQueryBuilderMethod<'insertAndFetch'>
  static upsertAndFetch: StaticQueryBuilderMethod<'upsertAndFetch'>
  static updateAndFetch: StaticQueryBuilderMethod<'updateAndFetch'>
  static patchAndFetch: StaticQueryBuilderMethod<'patchAndFetch'>
  static patchAndFetchById: StaticQueryBuilderMethod<'patchAndFetchById'>
  static updateAndFetchById: StaticQueryBuilderMethod<'updateAndFetchById'>

  static insertGraph: StaticQueryBuilderMethod<'insertGraph'>
  static upsertGraph: StaticQueryBuilderMethod<'upsertGraph'>
  static updateGraph: StaticQueryBuilderMethod<'updateGraph'>
  static patchGraph: StaticQueryBuilderMethod<'patchGraph'>

  static insertGraphAndFetch: StaticQueryBuilderMethod<'insertGraphAndFetch'>
  static upsertGraphAndFetch: StaticQueryBuilderMethod<'upsertGraphAndFetch'>
  static updateGraphAndFetch: StaticQueryBuilderMethod<'updateGraphAndFetch'>
  static patchGraphAndFetch: StaticQueryBuilderMethod<'patchGraphAndFetch'>
  static upsertGraphAndFetchById: StaticQueryBuilderMethod<'upsertGraphAndFetchById'>
  static updateGraphAndFetchById: StaticQueryBuilderMethod<'updateGraphAndFetchById'>
  static patchGraphAndFetchById: StaticQueryBuilderMethod<'patchGraphAndFetchById'>

  static where: StaticQueryBuilderMethod<'where'>
  static whereNot: StaticQueryBuilderMethod<'whereNot'>
  static whereRaw: StaticQueryBuilderMethod<'whereRaw'>
  static whereWrapped: StaticQueryBuilderMethod<'whereWrapped'>
  static whereExists: StaticQueryBuilderMethod<'whereExists'>
  static whereNotExists: StaticQueryBuilderMethod<'whereNotExists'>
  static whereIn: StaticQueryBuilderMethod<'whereIn'>
  static whereNotIn: StaticQueryBuilderMethod<'whereNotIn'>
  static whereNull: StaticQueryBuilderMethod<'whereNull'>
  static whereNotNull: StaticQueryBuilderMethod<'whereNotNull'>
  static whereBetween: StaticQueryBuilderMethod<'whereBetween'>
  static whereNotBetween: StaticQueryBuilderMethod<'whereNotBetween'>
  static whereColumn: StaticQueryBuilderMethod<'whereColumn'>
  static whereNotColumn: StaticQueryBuilderMethod<'whereNotColumn'>
  static whereComposite: StaticQueryBuilderMethod<'whereComposite'>
  static whereInComposite: StaticQueryBuilderMethod<'whereInComposite'>
  static whereNotInComposite: StaticQueryBuilderMethod<'whereNotInComposite'>
  static whereJsonHasAny: StaticQueryBuilderMethod<'whereJsonHasAny'>
  static whereJsonHasAll: StaticQueryBuilderMethod<'whereJsonHasAll'>
  static whereJsonIsArray: StaticQueryBuilderMethod<'whereJsonIsArray'>
  static whereJsonNotArray: StaticQueryBuilderMethod<'whereJsonNotArray'>
  static whereJsonIsObject: StaticQueryBuilderMethod<'whereJsonIsObject'>
  static whereJsonNotObject: StaticQueryBuilderMethod<'whereJsonNotObject'>
  static whereJsonSubsetOf: StaticQueryBuilderMethod<'whereJsonSubsetOf'>
  static whereJsonNotSubsetOf: StaticQueryBuilderMethod<'whereJsonNotSubsetOf'>
  static whereJsonSupersetOf: StaticQueryBuilderMethod<'whereJsonSupersetOf'>
  static whereJsonNotSupersetOf: StaticQueryBuilderMethod<'whereJsonNotSupersetOf'>

  static having: StaticQueryBuilderMethod<'having'>
  static havingIn: StaticQueryBuilderMethod<'havingIn'>
  static havingNotIn: StaticQueryBuilderMethod<'havingNotIn'>
  static havingNull: StaticQueryBuilderMethod<'havingNull'>
  static havingNotNull: StaticQueryBuilderMethod<'havingNotNull'>
  static havingExists: StaticQueryBuilderMethod<'havingExists'>
  static havingNotExists: StaticQueryBuilderMethod<'havingNotExists'>
  static havingBetween: StaticQueryBuilderMethod<'havingBetween'>
  static havingNotBetween: StaticQueryBuilderMethod<'havingNotBetween'>
  static havingRaw: StaticQueryBuilderMethod<'havingRaw'>
  static havingWrapped: StaticQueryBuilderMethod<'havingWrapped'>

  /* --------------------- End QueryBuilder.mixin(Model) -------------------- */
}

type StaticQueryBuilderMethod<
  K extends ConditionalKeys<QueryBuilder<Model>, (...a: any[]) => any>
> = <$Model extends Model>(
  this: Constructor<$Model>,
  ...args: Parameters<QueryBuilder<$Model>[K]>
) => ReturnType<QueryBuilder<$Model>[K]>

export type ModelClass = Class<Model>

type ModelRelationKey<T, K extends keyof T> = K extends
  | ModelTypeMember
  | `$${string}`
  ? never
  : T[K] extends (...args: any[]) => any
    ? never
    : T[K] extends Model | Model[] | undefined
      ? K
      : never

/**
 * A map of relation definitions for a model class.
 *
 * When used with a type argument, restricts keys to declared
 * `Model` or `Model[]` properties on the class.
 *
 * @example
 * ```ts
 * // Type-safe keys only:
 * class Tag extends Model {
 *   declare tasks: Task[]
 *
 *   static override relations: ModelRelations<Tag> = {
 *     tasks: {
 *       relation: 'manyToMany',
 *       from: 'Tag.id',
 *       to: 'Task.id'
 *     }
 *   }
 * }
 *
 * // With typed from/to via typeof import():
 * class Tag extends Model {
 *   declare tasks: Task[]
 *
 *   static override relations:
 *     ModelRelations<Tag, typeof import('./models')> = {
 *       tasks: {
 *         relation: 'manyToMany',
 *         from: 'Tag.id',    // validated against Tag props
 *         to: 'Task.id'      // validated against Task props
 *       }
 *     }
 * }
 * ```
 *
 * Objection.js-style relation mappings, with a relation class and `join`, are
 * passed on as they are.
 */
export type ModelRelations<$Model extends Model = Model, $Models = unknown> = [
  keyof SerializedModel<$Model>
] extends [never]
  ? Record<string, ModelRelation | objection.RelationMapping<Model>>
  : {
      [K in keyof $Model as ModelRelationKey<$Model, K>]?:
        | ModelRelation<$Model, RelatedModel<$Model[K]>, $Models, $Model[K]>
        | objection.RelationMapping<Model>
    }

export type ModelProperties<$Model extends Model = Model> = [
  keyof SerializedModel<$Model>
] extends [never]
  ? Record<string, ModelProperty>
  : {
      [K in keyof $Model as ModelDataKey<$Model, K>]?: ModelProperty<$Model[K]>
    }

/**
 * The instance type of a model, derived from its own `properties` and
 * `relations` declared `as const`. Inherited fields come from the base class.
 *
 * @example
 * ```ts
 * import type * as models from './index.js'
 *
 * export class Book extends Model {
 *   static override properties = {
 *     title: { type: 'string', required: true },
 *     authorId: { type: 'integer', foreign: true }
 *   } as const
 *
 *   static override relations = {
 *     author: { relation: 'belongsTo', from: 'Book.authorId', to: 'Author.id' }
 *   } as const
 * }
 *
 * export interface Book extends FromModel<typeof Book, typeof models> {}
 * ```
 *
 * Model names, in `type` and in relations, are looked up in `$Models`, the
 * exports of the models module. Without it, relations are left out.
 *
 * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/models.md#deriving-types|Deriving Types}
 */
export type FromModel<
  $ModelClass extends {
    properties: unknown
    relations: unknown
    idColumn: unknown
  },
  $Models = unknown
> = DerivedProperties<
  $ModelClass['properties'],
  $ModelClass['relations'],
  $ModelClass['idColumn'],
  $Models
> &
  DerivedRelations<$ModelClass['relations'], $Models>

// The general types inherited from `Model` have string keys and add nothing.
type DerivedProperties<$Properties, $Relations, $IdColumn, $Models> =
  string extends keyof $Properties
    ? {}
    : DerivedFields<
        PropertyFields<
          $Properties,
          $Models,
          PropertyDefinitions<$Properties>,
          true
        > &
          AddedProperties<$Properties, $Relations, $IdColumn>,
        KeysMatching<$Properties, { computed: true }>,
        KeysMatching<$Properties, { hidden: true }>
      >

// Dito.js adds the ids and the foreign keys of relations when they aren't
// defined, see `definitions/properties.js`:
type AddedProperties<
  $Properties,
  $Relations,
  $IdColumn,
  $Ids = [KeysMatching<$Properties, { primary: true }>] extends [never]
    ? string extends $IdColumn
      ? 'id'
      : $IdColumn extends readonly (infer K)[]
        ? K
        : $IdColumn
    : never
> = {
  -readonly [K in Exclude<$Ids | ForeignKeys<$Relations>, keyof $Properties> &
    string]?: K extends Exclude<
    ForeignKeys<$Relations, { nullable: true }>,
    $Ids
  >
    ? number | null
    : number
}

// The owner side of relations, the property in `from`, holds the keys.
type ForeignKeys<$Relations, $Match = unknown> = string extends keyof $Relations
  ? never
  : {
      [K in keyof $Relations]: $Relations[K] extends {
        from: `${string}.${infer P}`
      } & $Match
        ? P
        : never
    }[keyof $Relations]

type DerivedFields<$Fields, $Computed, $Hidden> = Simplify<
  Omit<$Fields, $Computed & keyof $Fields> &
    Readonly<Pick<$Fields, $Computed & keyof $Fields>> & {
      // Mark hidden properties for `SerializedModel`, with a key each, so that
      // subclasses add to them:
      readonly [K in $Hidden & string as `$hidden:${K}`]?: true
    }
>

type DerivedRelations<$Relations, $Models> = unknown extends $Models
  ? {}
  : string extends keyof $Relations
    ? {}
    : {
        -readonly [K in keyof $Relations as $Relations[K] extends {
          relation: RelationType
        }
          ? K
          : never]?: $Relations[K] extends {
          relation: 'hasMany' | 'manyToMany'
        }
          ? ModelTypeForRelation<$Relations[K], $Models>[]
          : ModelTypeForRelation<$Relations[K], $Models> | null
      }

type ModelTypeForRelation<$Relation, $Models> = $Relation extends {
  modelClass: infer C
}
  ? C extends string
    ? ModelTypeForName<C, $Models>
    : C extends abstract new (...args: any) => infer M
      ? M
      : unknown
  : $Relation extends { to: `${infer N}.${string}` }
    ? ModelTypeForName<N, $Models>
    : unknown

// The instance is inferred without checking it against `Model`, as that check
// would circle back through the types of models that refer to each other.
type ModelTypeForName<$Name, $Models> =
  ResolveModels<$Models> extends infer R
    ? $Name extends keyof R
      ? R[$Name] extends abstract new (...args: any) => infer M
        ? M
        : unknown
      : unknown
    : unknown

type KeysMatching<$Object, $Match> = {
  [K in keyof $Object]: $Object[K] extends $Match ? K : never
}[keyof $Object]

// Dito.js collects the `definitions` of all root properties for `$ref`.
type PropertyDefinitions<$Properties> = UnionToIntersection<
  $Properties[keyof $Properties] extends infer S
    ? S extends { definitions: infer D }
      ? D
      : never
    : never
>

type PropertyFields<
  $Properties,
  $Models,
  $Definitions,
  $IsRoot extends boolean,
  $Required extends keyof $Properties = KeysMatching<
    $Properties,
    { required: true }
  >
> = Simplify<
  {
    -readonly [K in $Required]: PropertyType<
      $Properties[K],
      $Models,
      $Definitions,
      $IsRoot
    >
  } & {
    -readonly [K in Exclude<keyof $Properties, $Required>]?: PropertyType<
      $Properties[K],
      $Models,
      $Definitions,
      $IsRoot
    >
  }
>

// Inferred, so that hovers show the type instead of the alias.
type PropertyType<
  $Schema,
  $Models,
  $Definitions,
  $IsRoot extends boolean
> = ValueTypeForSchema<$Schema, $Models, $Definitions, $IsRoot> &
  CombinedTypeForSchema<$Schema, $Models, $Definitions> extends infer T
  ? T | ($Schema extends { nullable: true } ? null : never)
  : never

type ValueTypeForSchema<$Schema, $Models, $Definitions, $IsRoot> =
  $Schema extends { const: infer C }
    ? C
    : $Schema extends { enum: readonly (infer E)[] }
      ? E
      : $Schema extends { $ref: infer N }
        ? N extends keyof $Definitions
          ? PropertyType<$Definitions[N], $Models, $Definitions, false>
          : unknown
        : $Schema extends { type: infer N }
          ? ValueTypeForSchemaType<N, $Schema, $Models, $Definitions, $IsRoot>
          : $Schema extends { properties: infer P }
            ? PropertyFields<P, $Models, $Definitions, false>
            : unknown

type CombinedTypeForSchema<$Schema, $Models, $Definitions> = $Schema extends {
  allOf: readonly (infer A)[]
}
  ? UnionToIntersection<
      A extends unknown ? PropertyType<A, $Models, $Definitions, false> : never
    >
  : $Schema extends
        { anyOf: readonly (infer A)[] } | { oneOf: readonly (infer A)[] }
    ? PropertyType<A, $Models, $Definitions, false>
    : unknown

type ValueTypeForSchemaType<$Name, $Schema, $Models, $Definitions, $IsRoot> =
  $Name extends 'string' | 'text' | 'color'
    ? string
    : $Name extends 'number' | 'integer'
      ? number
      : $Name extends 'boolean'
        ? boolean
        : $Name extends 'date' | 'datetime' | 'timestamp'
          ? // `$parseJson()` only converts the dates of root properties.
            $IsRoot extends true
            ? $Schema extends { computed: true }
              ? string
              : Date
            : string
          : $Name extends 'object'
            ? $Schema extends { properties: infer P }
              ? PropertyFields<P, $Models, $Definitions, false>
              : Record<string, unknown>
            : $Name extends 'array'
              ? ArrayTypeForSchema<$Schema, $Models, $Definitions>
              : ModelTypeForName<$Name, $Models>

type ArrayTypeForSchema<$Schema, $Models, $Definitions> = $Schema extends {
  prefixItems: infer I extends readonly unknown[]
}
  ? {
      -readonly [K in keyof I]: PropertyType<I[K], $Models, $Definitions, false>
    }
  : $Schema extends { items: infer I extends object }
    ? PropertyType<I, $Models, $Definitions, false>[]
    : unknown[]

// The type-only members of objection's models, which aren't data:
type ModelTypeMember = 'QueryBuilderType' | 'ColumnNameMapping'

type ModelDataKey<T, K extends keyof T> = K extends
  | ModelTypeMember
  | `$${string}`
  ? never
  : T[K] extends (...args: any[]) => any
    ? never
    : K

type ModelDataProperties<$Model extends Model = Model> = {
  [K in keyof $Model as ModelDataKey<$Model, K>]: $Model[K] extends Model
    ? ModelDataProperties<$Model[K]>
    : $Model[K]
}

/** The Ajv options of a validator. */
export type ValidatorOptions = {
  /** @defaultValue `false` */
  $data?: boolean
  /** @defaultValue `false` */
  $comment?: boolean
  /** @defaultValue `false` */
  coerceTypes?: boolean
  /** @defaultValue `true` */
  discriminator?: boolean
  multipleOfPrecision?: number
  /** @defaultValue `true` */
  ownProperties?: boolean
  /** @defaultValue `false` */
  removeAdditional?: boolean
  /** @defaultValue `true` */
  uniqueItems?: boolean
  /** @defaultValue `true` */
  useDefaults?: boolean
  /** @defaultValue `false` */
  verbose?: boolean
}

export class Validator extends objection.Validator {
  constructor(options?: {
    options?: ValidatorOptions
    keywords?: Record<string, Keyword>
    formats?: Record<string, Format>
    types?: Record<string, any>
  })

  /** The application that the validator belongs to. */
  app: Application
  /** The Ajv options, merged with the defaults. */
  options: ValidatorOptions & Record<string, any>
  /** The keywords, merged with dito's own. */
  keywords: Record<string, Keyword>
  /** The formats, merged with dito's own. */
  formats: Record<string, Format>
  /** The types, merged with dito's own. */
  types: Record<string, any>

  /**
   * Compiles a JSON schema into a validation function.
   * Supports sync, async, and throwing modes via options.
   */
  compile(
    jsonSchema: Schema,
    options?: ValidatorOptions & {
      /** @defaultValue `false` */
      async?: boolean
      /** Validate without `required` and defaults. @defaultValue `false` */
      patch?: boolean
      /** @defaultValue `true` */
      throw?: boolean
    }
  ): Ajv.ValidateFunction

  /** Adds a schema to all cached Ajv instances. */
  addSchema(jsonSchema: Schema): void

  /**
   * Returns a cached Ajv instance for the given options,
   * creating one if needed.
   */
  getAjv(options?: Record<string, any>): Ajv.default

  /** Creates a new Ajv instance with the given options. */
  createAjv(options?: Record<string, any>): Ajv.default

  /**
   * Converts Ajv validation errors into an Objection.js
   * style error hash.
   */
  parseErrors(
    errors: Ajv.ErrorObject[],
    options?: Record<string, any>
  ): Record<string, any[]>

  /**
   * Processes a JSON schema for patch or async validation
   * modes.
   */
  processSchema(
    jsonSchema: Schema,
    options?: Record<string, any>
  ): Schema

  /** Returns a registered keyword definition by name. */
  getKeyword(name: string): Keyword | undefined

  /** Returns a registered format definition by name. */
  getFormat(name: string): Format | undefined

  /** Prefixes error instance paths with a given prefix. */
  prefixInstancePaths(
    errors: Ajv.ErrorObject[],
    prefix: string
  ): Ajv.ErrorObject[]
}

// NOTE: Because EventEmitter overrides a number of EventEmitter2 methods with
// changed signatures, we are unable to extend it.
/**
 * The event emitter that dito mixes into applications, controllers and the
 * static side of models.
 */
export interface EventEmitter {
  emit(
    event: EventEmitter2.event | EventEmitter2.eventNS,
    ...values: any[]
  ): Promise<any[]>

  on(
    event: EventEmitter2.event | EventEmitter2.eventNS,
    listener: EventEmitter2.ListenerFn
  ): this

  on(
    event: string[],
    listener: EventEmitter2.ListenerFn
  ): this

  on(
    event: Record<string, EventEmitter2.ListenerFn>
  ): this

  off(
    event: EventEmitter2.event | EventEmitter2.eventNS,
    listener: EventEmitter2.ListenerFn
  ): this

  off(
    event: string[],
    listener: EventEmitter2.ListenerFn
  ): this

  off(
    event: Record<string, EventEmitter2.ListenerFn>
  ): this

  once(
    event: EventEmitter2.event | EventEmitter2.eventNS,
    listener: EventEmitter2.ListenerFn
  ): this

  once(
    event: string[],
    listener: EventEmitter2.ListenerFn
  ): this

  once(
    event: Record<string, EventEmitter2.ListenerFn>
  ): this

  // From EventEmitter2:
  emitAsync(
    event: EventEmitter2.event | EventEmitter2.eventNS,
    ...values: any[]
  ): Promise<any[]>

  addListener(
    event: EventEmitter2.event | EventEmitter2.eventNS,
    listener: EventEmitter2.ListenerFn
  ): this | EventEmitter2.Listener

  prependListener(
    event: EventEmitter2.event | EventEmitter2.eventNS,
    listener: EventEmitter2.ListenerFn,
    options?: boolean | EventEmitter2.OnOptions
  ): this | EventEmitter2.Listener

  prependOnceListener(
    event: EventEmitter2.event | EventEmitter2.eventNS,
    listener: EventEmitter2.ListenerFn,
    options?: boolean | EventEmitter2.OnOptions
  ): this | EventEmitter2.Listener

  many(
    event: EventEmitter2.event | EventEmitter2.eventNS,
    timesToListen: number,
    listener: EventEmitter2.ListenerFn,
    options?: boolean | EventEmitter2.OnOptions
  ): this | EventEmitter2.Listener

  prependMany(
    event: EventEmitter2.event | EventEmitter2.eventNS,
    timesToListen: number,
    listener: EventEmitter2.ListenerFn,
    options?: boolean | EventEmitter2.OnOptions
  ): this | EventEmitter2.Listener

  onAny(listener: EventEmitter2.EventAndListener): this
  prependAny(listener: EventEmitter2.EventAndListener): this
  offAny(listener: EventEmitter2.ListenerFn): this
  removeListener(
    event: EventEmitter2.event | EventEmitter2.eventNS,
    listener: EventEmitter2.ListenerFn
  ): this

  removeAllListeners(event?: EventEmitter2.event | EventEmitter2.eventNS): this
  setMaxListeners(n: number): void
  getMaxListeners(): number
  eventNames(
    nsAsArray?: boolean
  ): (EventEmitter2.event | EventEmitter2.eventNS)[]

  listenerCount(event?: EventEmitter2.event | EventEmitter2.eventNS): number
  listeners(
    event?: EventEmitter2.event | EventEmitter2.eventNS
  ): EventEmitter2.ListenerFn[]

  listenersAny(): EventEmitter2.ListenerFn[]
  waitFor(
    event: EventEmitter2.event | EventEmitter2.eventNS,
    timeout?: number
  ): EventEmitter2.CancelablePromise<any[]>

  waitFor(
    event: EventEmitter2.event | EventEmitter2.eventNS,
    filter?: EventEmitter2.WaitForFilter
  ): EventEmitter2.CancelablePromise<any[]>

  waitFor(
    event: EventEmitter2.event | EventEmitter2.eventNS,
    options?: EventEmitter2.WaitForOptions
  ): EventEmitter2.CancelablePromise<any[]>

  listenTo(
    target: EventEmitter2.GeneralEventEmitter,
    events: EventEmitter2.event | EventEmitter2.eventNS,
    options?: EventEmitter2.ListenToOptions
  ): this

  listenTo(
    target: EventEmitter2.GeneralEventEmitter,
    events: EventEmitter2.event[],
    options?: EventEmitter2.ListenToOptions
  ): this

  listenTo(
    target: EventEmitter2.GeneralEventEmitter,
    events: Object,
    options?: EventEmitter2.ListenToOptions
  ): this

  stopListeningTo(
    target?: EventEmitter2.GeneralEventEmitter,
    event?: EventEmitter2.event | EventEmitter2.eventNS
  ): boolean

  hasListeners(event?: string): boolean
}

/**
 * Options of the graph methods `upsertGraph()`, `patchGraph()` and
 * `updateGraph()`: Objection.js' options of strict `upsertGraph()` calls,
 * whose `root` and `relations` settings override the ones that Dito.js
 * generates.
 */
export type GraphWriteOptions = Omit<
  objection.StrictUpsertGraphOptions,
  'strict'
> & {
  /**
   * The graph holds a delta: its relations keep the rows that it leaves out,
   * and remove rows marked with `'#removed'` as their `removed` setting says.
   */
  delta?: boolean
}

export type QueryParameterOptions = {
  scope?: OrArrayOf<string>
  filter?: OrArrayOf<string>
  /**
   * A range between two numbers. When expressed as a string, the value is split
   * at the ',' character ignoring any spaces on either side. i.e. `'1,2'` and
   * `'1 , 2'`
   */
  range?: [number | string, number | string] | string
  limit?: number
  offset?: number
  order?: OrArrayOf<string>
}
export type QueryParameterOptionKey = keyof QueryParameterOptions

/**
 * Base class for application services.
 *
 * @typeParam $Config - The shape of the service's configuration
 *   object, accessed via `this.config` in service methods.
 *
 * ```ts
 * class MailService extends Service<{
 *   smtp: { host: string; port: number }
 *   from: string
 * }> {
 *   async send(to: string, body: string) {
 *     const { host, port } = this.config!.smtp
 *     // ...
 *   }
 * }
 * ```
 */
export class Service<$Config extends object = Record<string, unknown>> {
  constructor(app: Application<Models>, name?: string, config?: $Config)

  /** The application instance. */
  app: Application<Models>
  /** The camelized service name. */
  name: string
  /** The service configuration. */
  config: $Config | null
  /** Whether this service has been initialized. */
  isInitialized: boolean

  /**
   * Internal, called by the application with the service's configuration from
   * `config.services`, stored as `config`. Override `initialize()`, `start()`
   * or `stop()` instead, which need no `super` call.
   */
  configure(config: $Config): void

  /**
   * Override in sub-classes if the service needs async initialization, after
   * `config` is set.
   * @overridable
   */
  initialize(): Promise<void>

  /** @overridable */
  start(): Promise<void>

  /** @overridable */
  stop(): Promise<void>

  get logger(): PinoLogger
}
export type Services = Record<string, Class<Service> | Service>

/**
 * Registry of application service instances by name.
 *
 * Extend via module augmentation for typed `app.services` access:
 *
 * ```ts
 * declare module '@ditojs/server' {
 *   interface ApplicationServices {
 *     mail: MailService
 *     jobs: JobService
 *   }
 * }
 * ```
 */
export interface ApplicationServices {}

type ResolvedServices = keyof ApplicationServices extends never
  ? Record<string, Service>
  : ApplicationServices

/**
 * Registry of application storage instances by name.
 *
 * Extend via module augmentation for typed `app.storages` access:
 *
 * ```ts
 * declare module '@ditojs/server' {
 *   interface ApplicationStorages {
 *     s3: Storage
 *     local: Storage
 *   }
 * }
 * ```
 */
export interface ApplicationStorages {}

type ResolvedStorages = keyof ApplicationStorages extends never
  ? Record<string, Storage>
  : ApplicationStorages

/**
 * Scope names, where falsy values are skipped. A boolean as the last argument
 * controls whether the scopes are checked against the allowed scopes.
 */
type QueryScopeArguments =
  | (string | null | undefined)[]
  | [...(string | null | undefined)[], boolean]

export class QueryBuilder<
  M extends Model,
  R = M[],
  X = unknown
> extends objection.QueryBuilder<M, R, X> {
  /**
   * Exposes a selection of query builder methods on the target, redirecting
   * the calls to `this.query()[method](...)`.
   */
  static mixin(target: object): void

  /** Clones the query with scope/filter state. */
  clone(): this
  /**
   * Inherits scopes from a parent query.
   * @override
   */
  childQueryOf(
    query: QueryBuilder<Model>,
    options?: Record<string, any>
  ): this

  /**
   * Creates a find query with the filters of this query, without its
   * `runAfter` callbacks, resolved value and fetched graph.
   */
  toFindQuery(): QueryBuilder<M, M[]>

  /**
   * Returns true if the query defines normal selects: select(), column(),
   * columns()
   */
  hasNormalSelects(): boolean
  /**
   * Returns true if the query defines special selects:
   * distinct(), count(), countDistinct(), min(), max(),
   * sum(), sumDistinct(), avg(), avgDistinct()
   */
  hasSpecialSelects(): boolean
  withScope(...scopes: QueryScopeArguments): this
  /**
   * Clear all scopes defined with `withScope()` statements,
   * preserving the default scope.
   */
  clearWithScope(): this
  ignoreScope(...scopes: string[]): this
  applyScope(...scopes: QueryScopeArguments): this
  allowScope(...scopes: (string | null | undefined)[]): this
  clearAllowScope(): this
  applyFilter(name: string, ...args: unknown[]): this
  applyFilter(filters: { [name: string]: unknown[] }): this
  allowFilter(...filters: string[]): this
  /** Omits properties from the query result. */
  omit(...properties: string[]): this
  /**
   * Objection's `withGraph()`, which keeps the algorithms of the relations
   * that are already loaded, and uses the last used one for new ones. Scopes
   * applied to queries that aren't normal finds, e.g. with `count()`, don't
   * load graphs.
   * @override
   */
  withGraph<const E extends objection.RelationExpression<M>>(
    expr: E,
    options?: objection.WithGraphOptions
  ): objection.WithGraphQueryBuilder<this, E>

  toSQL(): { sql: string; bindings: unknown[] }
  raw: Knex.RawBuilder
  selectRaw: SetReturnType<Knex.RawBuilder, this>
  pluck(key: string): this
  loadDataPath(
    dataPath: string[] | string,
    options?: objection.WithGraphOptions
  ): this

  /**
   * Applies query parameters through the handlers registered in
   * {@link QueryParameters}, which may handle parameters beyond the built-in
   * ones. Array notation keys, e.g. `'filter[]'`, are supported as well.
   */
  find(
    query: (QueryParameterOptions & Record<string, unknown>) | null | undefined,
    allowParam?:
      | LiteralUnion<QueryParameterOptionKey>[]
      | {
          [key in LiteralUnion<QueryParameterOptionKey>]?: boolean
        }
  ): this

  /**
   * Also supports arrays of models, each patched by its id in one
   * transaction. Models without ids are rejected.
   */
  patchAndFetch(
    data: objection.PartialModelPatch<M>[]
  ): objection.ArrayQueryBuilder<this>

  patchAndFetch(
    data: objection.PartialModelPatch<M>
  ): objection.SingleQueryBuilder<this>

  /**
   * Also supports arrays of models, each updated by its id in one
   * transaction. Models without ids are rejected.
   */
  updateAndFetch(
    data: objection.PartialModelRow<M>[]
  ): objection.ArrayQueryBuilder<this>

  updateAndFetch(
    data: objection.PartialModelRow<M>
  ): objection.SingleQueryBuilder<this>

  /**
   * Patches the models by their ids and inserts the missing ones, in one
   * transaction. Their relations are left untouched.
   */
  upsert(
    data: objection.PartialModelRow<M>[]
  ): objection.ArrayQueryBuilder<this>

  upsert(
    data: objection.PartialModelRow<M>
  ): objection.SingleQueryBuilder<this>

  /**
   * Patches the models by their ids and inserts the missing ones, in one
   * transaction, and fetches them. Their relations are left untouched.
   */
  upsertAndFetch(
    data: objection.PartialModelRow<M>[]
  ): objection.ArrayQueryBuilder<this>

  upsertAndFetch(
    data: objection.PartialModelRow<M>
  ): objection.SingleQueryBuilder<this>

  // Objection.js' graph methods, also taking the strict settings without
  // `strict: true`, which Dito.js sets:
  insertGraph: objection.InsertGraphMethod<M> & {
    <QB extends objection.AnyQueryBuilder>(
      this: QB,
      data: PartialDitoModelGraph<M>[],
      options?: Omit<objection.StrictInsertGraphOptions, 'strict'>
    ): objection.ArrayQueryBuilder<QB>
    <QB extends objection.AnyQueryBuilder>(
      this: QB,
      data: PartialDitoModelGraph<M>,
      options?: Omit<objection.StrictInsertGraphOptions, 'strict'>
    ): objection.SingleQueryBuilder<QB>
  }

  insertGraphAndFetch: objection.InsertGraphMethod<M> & {
    <QB extends objection.AnyQueryBuilder>(
      this: QB,
      data: PartialDitoModelGraph<M>[],
      options?: Omit<objection.StrictInsertGraphOptions, 'strict'>
    ): objection.ArrayQueryBuilder<QB>
    <QB extends objection.AnyQueryBuilder>(
      this: QB,
      data: PartialDitoModelGraph<M>,
      options?: Omit<objection.StrictInsertGraphOptions, 'strict'>
    ): objection.SingleQueryBuilder<QB>
  }

  upsertGraph: objection.UpsertGraphMethod<M> & {
    <QB extends objection.AnyQueryBuilder>(
      this: QB,
      data: PartialDitoModelGraph<M>[],
      options?: Omit<objection.StrictUpsertGraphOptions, 'strict'>
    ): objection.ArrayQueryBuilder<QB>
    <QB extends objection.AnyQueryBuilder>(
      this: QB,
      data: PartialDitoModelGraph<M>,
      options?: Omit<objection.StrictUpsertGraphOptions, 'strict'>
    ): objection.SingleQueryBuilder<QB>
  }

  upsertGraphAndFetch: objection.UpsertGraphMethod<M> & {
    <QB extends objection.AnyQueryBuilder>(
      this: QB,
      data: PartialDitoModelGraph<M>[],
      options?: Omit<objection.StrictUpsertGraphOptions, 'strict'>
    ): objection.ArrayQueryBuilder<QB>
    <QB extends objection.AnyQueryBuilder>(
      this: QB,
      data: PartialDitoModelGraph<M>,
      options?: Omit<objection.StrictUpsertGraphOptions, 'strict'>
    ): objection.SingleQueryBuilder<QB>
  }

  upsertGraphAndFetchById(
    // Arrays for composite ids:
    id: OrArrayOf<Id>,
    data: PartialDitoModelGraph<M>,
    options?: GraphWriteOptions
  ): objection.SingleQueryBuilder<this>

  updateGraph(
    data: PartialDitoModelGraph<M>[],
    options?: GraphWriteOptions
  ): objection.ArrayQueryBuilder<this>

  updateGraph(
    data: PartialDitoModelGraph<M>,
    options?: GraphWriteOptions
  ): objection.SingleQueryBuilder<this>

  updateGraphAndFetch(
    data: PartialDitoModelGraph<M>[],
    options?: GraphWriteOptions
  ): objection.ArrayQueryBuilder<this>

  updateGraphAndFetch(
    data: PartialDitoModelGraph<M>,
    options?: GraphWriteOptions
  ): objection.SingleQueryBuilder<this>

  updateGraphAndFetchById(
    // Arrays for composite ids:
    id: OrArrayOf<Id>,
    data: PartialDitoModelGraph<M>,
    options?: GraphWriteOptions
  ): objection.SingleQueryBuilder<this>

  patchGraph(
    data: PartialDitoModelGraph<M>[],
    options?: GraphWriteOptions
  ): objection.ArrayQueryBuilder<this>

  patchGraph(
    data: PartialDitoModelGraph<M>,
    options?: GraphWriteOptions
  ): objection.SingleQueryBuilder<this>

  patchGraphAndFetch(
    data: PartialDitoModelGraph<M>[],
    options?: GraphWriteOptions
  ): objection.ArrayQueryBuilder<this>

  patchGraphAndFetch(
    data: PartialDitoModelGraph<M>,
    options?: GraphWriteOptions
  ): objection.SingleQueryBuilder<this>

  patchGraphAndFetchById(
    // Arrays for composite ids:
    id: OrArrayOf<Id>,
    data: PartialDitoModelGraph<M>,
    options?: GraphWriteOptions
  ): objection.SingleQueryBuilder<this>

  // Returns the query builder, which objection declares as `Promise<void>`.
  truncate(options?: {
    restart?: boolean
    cascade?: boolean
  }): this & Promise<void>

  RebindType: QueryBuilder<this['~M'], this['~R'], this['~X']>
}
export interface QueryBuilder<M extends Model, R = M[], X = unknown>
  extends KnexHelper {}

/**
 * Registry of built-in query parameter handlers (scope,
 * filter, range, limit, offset, order). Used by
 * `QueryBuilder.find()` to apply URL query parameters.
 */
type QueryParameterHandler = (
  query: QueryBuilder<Model>,
  key: string,
  value: unknown
) => void

export const QueryParameters: {
  register(name: string, handler: QueryParameterHandler): void
  register(
    handlers: Record<string, QueryParameterHandler>
  ): void
  get(name: string): QueryParameterHandler | undefined
  has(name: string): boolean
  getAllowed(): Record<string, boolean>
}

type QueryFilterHandler = (
  query: QueryBuilder<Model>,
  property: string,
  ...args: unknown[]
) => void

// A handler, which can hold its `parameters` as a property, or an object:
export type QueryFilterDefinition =
  | (QueryFilterHandler & { parameters?: Record<string, Schema> })
  | {
      parameters?: Record<string, Schema>
      handler: QueryFilterHandler
    }

/**
 * Registry of built-in query filters (text, equals, date-range).
 * Provides reusable filter implementations that can be
 * referenced by name in model filter definitions.
 */
export const QueryFilters: {
  register(name: string, definition: QueryFilterDefinition): void
  register(
    definitions: Record<string, QueryFilterDefinition>
  ): void
  get(name: string): QueryFilterDefinition | undefined
  has(name: string): boolean
  getAllowed(): Record<string, boolean>
}

export type PartialModelObject<T extends Model> = {
  [K in objection.NonFunctionPropertyNames<T>]?: objection.Defined<
    T[K]
  > extends Model
    ? T[K]
    : objection.Defined<T[K]> extends Array<infer I>
      ? I extends Model
        ? I[]
        : objection.Expression<T[K]>
      : objection.Expression<T[K]>
}

export type PartialDitoModelGraph<M extends Partial<Model>> = {
  [K in objection.NonFunctionPropertyNames<M>]?: PartialDitoModelGraphField<
    M[K]
  >
} & objection.GraphParameters & {
    /** Marks a row of a delta that its relation removes. */
    '#removed'?: true
  }

// Nullable relations, e.g. of `belongsTo`, accept graphs as well as `null`:
type PartialDitoModelGraphField<F> =
  NonNullable<F> extends infer D extends Model
    ? PartialDitoModelGraph<D> | Extract<F, null>
    : objection.Defined<F> extends Array<infer I>
      ? I extends Partial<Model>
        ? PartialDitoModelGraph<I>[]
        : F
      : F

/* ------------------------------ Start Errors ----------------------------- */
export class ResponseError extends Error {
  constructor()
  constructor(
    error:
      | {
          /** The http status code. */
          status?: number
          /** The error message. */
          message?: string
          /** Whether the message is meant for the client. */
          expose?: boolean
          /**
           * An optional code to be used to distinguish different error
           * instances, stored in `data.code` like any other additional data.
           */
          code?: string | number
          [key: string]: unknown
        }
      | Error
      | string,
    defaults?: { message?: string; status?: number },
    overrides?: Record<string, unknown>
  )

  status: number
  /**
   * Whether the message and data are meant for the client. With `false`, the
   * client receives a generic message, unless `config.env` is `'development'`.
   */
  expose?: boolean
  /** Additional error data, e.g. its `code`, sent along with the message. */
  data?: Record<string, unknown>
  toJSON(): Record<string, unknown>
}
export class AssetError extends ResponseError {}
export class AuthenticationError extends ResponseError {}
export class AuthorizationError extends ResponseError {}
export class DatabaseError extends ResponseError {
  constructor(
    error:
      | objection.CheckViolationError
      | objection.NotNullViolationError
      | objection.ConstraintViolationError
      | objection.DataError
      | objection.DBError,
    overrides?: Record<string, unknown>
  )
}
export class GraphError extends ResponseError {}
export class ModelError extends ResponseError {
  // The message, prefixed with the name of the model:
  constructor(model: Class<Model> | Model, error: string)
}
export class NotFoundError extends ResponseError {}
export class NotImplementedError extends ResponseError {}
export class QueryBuilderError extends ResponseError {}
export class RelationError extends ResponseError {}
export class ValidationError extends ResponseError {}
/* ----------------------------- Start Storage ----------------------------- */
/** A file as `Storage#listFiles()` lists it. */
export interface ListedFile {
  key: string
  lastModified: Date
}

/**
 * Base class for file storage backends. Subclasses handle
 * disk and S3 storage.
 */
export class Storage {
  /**
   * The application creates storages from their configuration in
   * `config.storages`, named by their key.
   */
  constructor(app: Application<Models>, name: string, config: StorageConfig)
  /** The application instance. */
  app: Application<Models>
  /** The storage configuration. */
  config: StorageConfig
  /** The storage name. */
  name: string
  /** The base URL for accessing stored files. */
  url?: string
  /** The file system path for disk storage. */
  path?: string
  /** Whether stored files have a `url`, see `config.public`. */
  isPublic: boolean
  /**
   * Upload concurrency limit.
   *
   * @defaultValue `8`
   */
  concurrency: number
  /** Whether this storage has been initialized. */
  isInitialized: boolean
  /** The multer storage engine that handles uploads, set by sub-classes. */
  storage: multer.StorageEngine | null

  /**
   * Internal, called by the application to set up the storage backend before
   * `initialize()`. Override `initialize()` instead, which needs no `super`
   * call.
   */
  setup(): Promise<void>
  /**
   * Override in sub-classes for async initialization, after the storage backend
   * is set up.
   * @overridable
   */
  initialize(): Promise<void>
  /**
   * Returns a multer-compatible storage object for handling
   * uploads, or null if no underlying storage is configured.
   */
  getUploadStorage(
    config: multer.Options
  ): multer.StorageEngine | null

  /**
   * Generates a unique storage key from a filename,
   * combining a UUID with the file extension.
   */
  getUniqueKey(name: string): string
  /**
   * Checks whether the given URL is allowed as an import
   * source based on `config.allowedImports`.
   */
  isImportSourceAllowed(url: string): boolean
  /** Adds a file to storage. */
  addFile(file: AssetFile, data: Buffer): Promise<AssetFile>
  /** Removes a file from storage. */
  removeFile(file: AssetFile): Promise<void>
  /** Reads a file's contents from storage. */
  readFile(file: AssetFile): Promise<Buffer>

  /**
   * Reads the attributes of a stored image or video that `config` asks for,
   * and sets them on the file: `width` and `height` with `readDimensions`,
   * `profile` with `readColorProfile`.
   */
  readFileAttributes(
    file: AssetFile,
    config: Pick<ModelAsset, 'readDimensions' | 'readColorProfile'>
  ): Promise<AssetFile>

  /** Lists all keys in the storage. */
  listKeys(): Promise<string[]>
  /**
   * Lists all files in the storage with the time of their last change, or
   * `undefined` if the storage doesn't implement `_listFiles()`.
   */
  listFiles(): Promise<ListedFile[] | undefined>
  /** Returns the file system path for a file, if any. */
  getFilePath(file: AssetFile): string | undefined
  /** Returns the URL of a file in a public storage. */
  getFileUrl(file: AssetFile): string | undefined

  /**
   * Converts a multer upload object to the internal file
   * format.
   */
  convertStorageFile(
    storageFile: StorageFile
  ): AssetFileObject

  /**
   * Converts an array of multer upload objects to the
   * internal file format.
   */
  convertStorageFiles(
    storageFiles: StorageFile[]
  ): AssetFileObject[]

  /**
   * Converts a plain file object into an AssetFile instance in-place on this
   * storage. Unless `trusted`, the file needs a valid signature or an allowed
   * import source.
   */
  convertAssetFile(
    file: AssetFileObject,
    options?: { trusted?: boolean }
  ): void

  /**
   * Signs an asset file by setting its `signature` property
   * to an HMAC derived from its storage key and metadata.
   */
  signAssetFile(file: AssetFile): void

  /**
   * Verifies that an asset file's signature matches its
   * storage key and metadata. Returns false if the signature is missing
   * or invalid.
   */
  verifyAssetFile(file: AssetFile): boolean

  /** @overridable */
  _addFile(file: AssetFile, data: Buffer): Promise<void>
  /** @overridable */
  _removeFile(file: AssetFile): Promise<void>
  /** @overridable */
  _readFile(file: AssetFile): Promise<Buffer>
  /** @overridable */
  _listKeys(): Promise<string[]>
  /** @overridable */
  _listFiles(): Promise<ListedFile[] | undefined>
  /** @overridable */
  _getFilePath(file: AssetFile): string | undefined
  /** @overridable */
  _getFileUrl(file: AssetFile | StorageFile): string | undefined

  /** Registers a storage subclass by type name. */
  static register(storageClass: Class<Storage>): void
  /** Retrieves a registered storage class by type name. */
  static get(type: string): Class<Storage> | null
}

/**
 * Represents a file asset with metadata. Created from
 * uploaded files or imported URLs.
 */
export class AssetFile {
  constructor(options: {
    name: string
    data: string | Buffer
    type?: string
    width?: number
    height?: number
    profile?: string
  })

  /** Unique storage key (UUID + extension). */
  key: string
  /** The original filename. */
  name: string
  /** The file's MIME type, set from options or detected from data. */
  type: string | undefined
  /** File size in bytes. */
  size: number
  /** Image width, if dimensions were read. */
  width?: number
  /** Image height, if dimensions were read. */
  height?: number
  /**
   * The color space of the image's embedded ICC profile, like
   * `'gray'`, `'rgb'` or `'cmyk'`, if it was read.
   */
  profile?: string
  /** The public URL for this file, set after storage upload. */
  url?: string
  /** The file data buffer. */
  get data(): Buffer | null
  /** Sets the data from a buffer, a string or a data URI. */
  set data(data: string | Buffer)
  /** The storage instance this file belongs to. */
  get storage(): Storage | null
  /** The file system path, if stored on disk. */
  get path(): string | undefined
  /** Reads the file's contents from storage. */
  read(): Promise<Buffer | null>

  /**
   * Converts a plain object into an AssetFile instance
   * in-place on the given storage.
   */
  static convert(
    object: Record<string, any>,
    storage: Storage
  ): void

  /** Creates a new AssetFile from the given options. */
  static create(options: {
    name: string
    data: string | Buffer
    type?: string
    width?: number
    height?: number
    profile?: string
  }): AssetFile

  /**
   * Generates a unique storage key for a filename,
   * combining a UUID with the file extension.
   */
  static getUniqueKey(name: string): string
}

export interface StorageFile extends Express.Multer.File {
  key: string
  width?: number
  height?: number
  profile?: string
}

export type AssetFileObject = {
  // The unique key within the storage (uuid/v4 + file extension)
  key: string
  // The original filename
  name: string
  // The file's mime-type
  type: string
  // The amount of bytes consumed by the file
  size: number
  // The public url of the file
  url: string
  // The width of the image, if its asset sets `readDimensions`
  width?: number
  // The height of the image, if its asset sets `readDimensions`
  height?: number
  // The color space of the image's embedded ICC profile, if its asset sets
  // `readColorProfile`
  profile?: string
  // HMAC signature of the key, present in upload responses, stripped before
  // persistence.
  signature?: string
}
/* ------------------------------ End Storage ------------------------------ */

/* ------------------------------ Start Mixins ----------------------------- */

export const AssetMixin: <T extends Constructor<{}>>(
  target: T
) => T &
  Constructor<{
    key: string
    file: AssetFileObject
    storage: string
    count: number
    createdAt: Date
    updatedAt: Date
    $parseJson(
      json: object,
      options?: ModelOptions & { trusted?: boolean }
    ): object
  }>

export const AssetModel: ReturnType<typeof AssetMixin<typeof Model>>

export const TimestampedMixin: <T extends Constructor<{}>>(
  target: T
) => T &
  Constructor<{
    createdAt: Date
    updatedAt: Date
  }>

export const TimestampedModel: ReturnType<typeof TimestampedMixin<typeof Model>>

export const SessionMixin: <T extends Constructor<{}>>(
  target: T
) => T &
  Constructor<{
    id: string
    value: Record<string, unknown>
    expiresAt: Date | null
  }>

export const SessionModel: ReturnType<typeof SessionMixin<typeof Model>>

export const CredentialMixin: <T extends Constructor<{}>>(
  target: T
) => T &
  Constructor<{
    /** `'passkey'` or `'totp'` */
    type: string
    /** The name of the user's model class. */
    userModel: string
    userId: string
    /** The credential id of passkeys. */
    key: string | null
    /** The label that the user gave the credential. */
    name: string | null
    data: Record<string, unknown>
    createdAt: Date
    lastUsedAt: Date | null
  }>

export const CredentialModel: ReturnType<
  typeof CredentialMixin<typeof Model>
>

export const UserMixin: <T extends Constructor<{}>>(
  target: T
) => T &
  Constructor<{
    username: string
    password: string
    hash: string
    lastLogin?: Date

    $verifyPassword(password: string): Promise<boolean>

    /**
     * Returns the first of the given roles that the user has, or `false`.
     * @overridable
     */
    $hasRole(...roles: string[]): string | false

    $hasOwner(owner: InstanceType<typeof UserModel>): boolean
  }> & {
    options?: {
      usernameProperty?: string
      passwordProperty?: string
      /**
       * Scopes applied when loading the user of a login or a session.
       */
      sessionScope?: OrArrayOf<string>
    }

    /** Defines the password property that sets the hash. */
    setup(): void

    /** @internal */
    sessionQuery(
      trx?: Knex.Transaction
    ): QueryBuilder<InstanceType<typeof UserModel>>
  }

export const UserModel: ReturnType<typeof UserMixin<typeof Model>>

/* ------------------------------ End Mixins ----------------------------- */

export interface KnexHelper {
  getDialect(): string | null

  isPostgreSQL(): boolean

  isMySQL(): boolean

  isSQLite(): boolean

  isMsSQL(): boolean
}

export function convertSchema(
  schema: Schema,
  options?: Record<string, any>,
  parentEntry?: Record<string, any> | null
): Record<string, any>

export function convertRelations(
  ownerModelClass: Class<Model>,
  relations: ModelRelations,
  models: Models
): Record<string, any>

export function convertRelation(
  schema: ModelRelation,
  models: Models
): Record<string, any>

export function getRelationClass(
  relation: string | objection.RelationType
): objection.RelationType | null

export function isThroughRelationClass(
  relationClass: objection.RelationType
): boolean

export function addRelationSchemas(
  modelClass: Class<Model>,
  properties: Record<string, ModelProperty>
): void

export type Keyword = (
  | SetOptional<Ajv.MacroKeywordDefinition, 'keyword'>
  | SetOptional<Ajv.CodeKeywordDefinition, 'keyword'>
  | SetOptional<Ajv.FuncKeywordDefinition, 'keyword'>
) & {
  /** Custom error message shown when validation fails. */
  message?: string
  /** When true, validation errors for this keyword are suppressed. */
  silent?: boolean
}
export type Format = (Ajv.ValidateFunction | Ajv.FormatDefinition<string>) & {
  /** Custom error message shown when validation fails. */
  message?: string
  /** When true, validation errors for this format are suppressed. */
  silent?: boolean
}

/** Built-in AJV keyword definitions. */
export const keywords: {
  specificType: Keyword
  primary: Keyword
  foreign: Keyword
  unique: Keyword
  index: Keyword
  computed: Keyword
  hidden: Keyword
  unsigned: Keyword
  _instanceof: Keyword
  validate: Keyword
  validateAsync: Keyword
  relate: Keyword
  range: Keyword
  decimals: Keyword
}

/** Built-in AJV format definitions. */
export const formats: {
  color: Format
  empty: Format
  required: Format
}

/** Built-in schema type definitions. */
export const types: {
  asset: Record<string, any>
  color: Record<string, any>
}
export type Id = string | number
type LiteralUnion<T extends U, U = string> = T | (U & Record<never, never>)

type OrArrayOf<T> = T[] | T

type OrReadOnly<T> = Readonly<T> | T

type OrPromiseOf<T> = Promise<T> | T

type SerializeModelPropertyValue<T> = T extends (infer U)[]
  ? SerializeModelPropertyValue<U>[]
  : T extends Model
    ? SerializedModel<T>
    : T extends Date
      ? string
      : T

/**
 * Extracts the JSON-serialized data properties from a Dito
 * Model, stripping methods, `$`-prefixed, internal and hidden keys.
 * Converts `Date` to `string` to reflect JSON serialization.
 */
export type SerializedModel<T extends Model> = {
  -readonly [K in keyof T as `$hidden:${K & string}` extends keyof T
    ? never
    : ModelDataKey<T, K>]: SerializeModelPropertyValue<T[K]>
}

/* ---------------------- Extended from Ajv JSON Schema --------------------- */

/**
 * Dito.js JSON Schema type, extending the AJV JSON Schema type with
 * Dito.js-specific validation keywords (`validate`, `validateAsync`,
 * `instanceof`).
 *
 * Used throughout the framework for model property definitions, action
 * parameters, and response schemas.
 *
 * @template $Value - The TypeScript type that this schema validates against.
 *
 * @example
 * ```ts
 * const schema: Schema<string> = {
 *   type: 'string',
 *   minLength: 1,
 *   validate: ({ data, app }) => typeof data === 'string'
 * }
 * ```
 */
export type Schema<$Value = any> = JSONSchemaType<$Value> & {
  // keywords/_validate.js
  validate?: (params: {
    data: $Value
    parentData: object | unknown[]
    rootData: object | unknown[]
    instancePath: string
    parentIndex?: number
    parentKey?: string
    ctx: objection.ValidatorContext
    app: Application<Models>
    validator: Validator
    options: unknown
  }) => boolean | void

  // keywords/_validate.js
  validateAsync?: (params: {
    data: $Value
    parentData: object | unknown[]
    rootData: object | unknown[]
    instancePath: string
    parentIndex?: number
    parentKey?: string
    ctx: objection.ValidatorContext
    app: Application<Models>
    validator: Validator
    options: unknown
  }) => Promise<boolean | void>

  // keywords/_instanceof.js
  /**
   * Validates whether the value is an instance of at least one of the passed
   * types.
   */
  instanceof?: OrArrayOf<
    | LiteralUnion<
        | 'Object'
        | 'Array'
        | 'Function'
        | 'String'
        | 'Number'
        | 'Boolean'
        | 'Date'
        | 'RegExp'
        | 'Buffer'
      >
    | Function
    | typeof Object
    | typeof Array
    | typeof Function
    | typeof String
    | typeof Number
    | typeof Boolean
    | typeof Date
    | typeof RegExp
    | typeof Buffer
  >
}

/**
 * The schema of an action parameter, with the source of its value.
 */
export type ParameterSchema<$Value = any> = Schema<$Value> & {
  /**
   * Where the value of the parameter comes from, instead of the parameters
   * of the request:
   * - `'root'`: The whole parameters, e.g. an array in the body.
   * - `'member'`: The member that a member action is called on.
   * - `'path'`, `'query'`, `'body'`: The path parameters, the query or the
   *   body of the request.
   */
  from?: 'root' | 'member' | 'path' | 'query' | 'body'
}

declare type StrictNullChecksWrapper<
  Name extends string,
  Type
> = undefined extends null
  ? `strictNullChecks must be true in tsconfig to use ${Name}`
  : Type
declare type UnionToIntersection<U> = (
  U extends any ? (_: U) => void : never
) extends (_: infer I) => void
  ? I
  : never
declare type SomeJSONSchema = UncheckedJSONSchemaType<Known, true>
declare type UncheckedPartialSchema<T> = Partial<
  UncheckedJSONSchemaType<T, true>
>
declare type PartialSchema<T> = StrictNullChecksWrapper<
  'PartialSchema',
  UncheckedPartialSchema<T>
>
declare type JSONType<
  T extends string,
  IsPartial extends boolean
> = IsPartial extends true ? T | undefined : T
interface NumberKeywords {
  minimum?: number
  maximum?: number
  exclusiveMinimum?: number
  exclusiveMaximum?: number
  multipleOf?: number
  format?: string
  range?: [number, number]
  decimals?: number | '*'
}
interface StringKeywords {
  minLength?: number
  maxLength?: number
  pattern?: string
  format?: LiteralUnion<
    | 'date'
    | 'time'
    | 'uri'
    | 'uri-reference'
    | 'uri-template'
    | 'email'
    | 'hostname'
    | 'ipv4'
    | 'ipv6'
    | 'uuid'
    | 'json-pointer'
    | 'relative-json-pointer'
    | 'datetime'
    | 'timestamp'
    | 'color'
  >
}

// The first two unions allow arbitrary unions of types
declare type UncheckedJSONSchemaType<T, IsPartial extends boolean> = (
  | {
      $ref: string
    }
  // Untyped values also take the types that Dito.js adds, e.g. `'asset'` and
  // model names:
  | (0 extends 1 & T ? { type: SchemaType } : never)
  | {
      anyOf: readonly UncheckedJSONSchemaType<T, IsPartial>[]
    }
  | {
      oneOf: readonly UncheckedJSONSchemaType<T, IsPartial>[]
    }
  | ({
      type: readonly (T extends number
        ? JSONType<'number' | 'integer', IsPartial>
        : T extends string
          ? JSONType<'string', IsPartial>
          : T extends boolean
            ? JSONType<'boolean', IsPartial>
            : never)[]
    } & UnionToIntersection<
      T extends number
        ? NumberKeywords
        : T extends string
          ? StringKeywords
          : T extends boolean
            ? {}
            : never
    >)
  | ((T extends number
      ? {
          type: JSONType<'number' | 'integer', IsPartial>
        } & NumberKeywords
      : T extends string
        ? {
            type: JSONType<
              'string' | 'text' | 'date' | 'datetime' | 'timestamp' | 'color',
              IsPartial
            >
          } & StringKeywords
        : T extends Date
          ? {
              type: JSONType<'date' | 'datetime' | 'timestamp', IsPartial>
            }
          : T extends boolean
            ? {
                type: JSONType<'boolean', IsPartial>
              }
            : T extends readonly [any, ...any[]]
              ? {
                  type: JSONType<'array', IsPartial>
                  prefixItems: {
                    readonly [K in keyof T]-?: UncheckedJSONSchemaType<
                      T[K],
                      false
                    > &
                      Nullable<T[K]>
                  } & {
                    length: T['length']
                  }
                  minItems: T['length']
                } & (
                  | {
                      maxItems: T['length']
                    }
                  | {
                      items: false
                    }
                )
              : T extends readonly any[]
                ? {
                    type: JSONType<'array', IsPartial>
                    prefixItems?: readonly UncheckedJSONSchemaType<
                      T[0],
                      false
                    >[]
                    items?: UncheckedJSONSchemaType<T[0], false> | false
                    contains?: UncheckedPartialSchema<T[0]>
                    minItems?: number
                    maxItems?: number
                    minContains?: number
                    maxContains?: number
                    uniqueItems?: true
                    additionalItems?: never
                  }
                : T extends Record<string, any>
                  ? {
                      type: JSONType<'object', IsPartial>
                      additionalProperties?:
                        | boolean
                        | UncheckedJSONSchemaType<T[string], false>
                      unevaluatedProperties?:
                        | boolean
                        | UncheckedJSONSchemaType<T[string], false>
                      properties?: IsPartial extends true
                        ? Partial<UncheckedPropertiesSchema<T>>
                        : UncheckedPropertiesSchema<T>
                      patternProperties?: Record<
                        string,
                        UncheckedJSONSchemaType<T[string], false>
                      >
                      propertyNames?: Omit<
                        UncheckedJSONSchemaType<string, false>,
                        'type'
                      > & {
                        type?: 'string'
                      }
                      dependencies?: {
                        [K in keyof T]?:
                          | Readonly<(keyof T)[]>
                          | UncheckedPartialSchema<T>
                      }
                      dependentRequired?: {
                        [K in keyof T]?: Readonly<(keyof T)[]>
                      }
                      dependentSchemas?: {
                        [K in keyof T]?: UncheckedPartialSchema<T>
                      }
                      minProperties?: number
                      maxProperties?: number
                    } & (IsPartial extends true
                      ? {
                          required: Readonly<(keyof T)[] | boolean>
                        }
                      : [UncheckedRequiredMembers<T>] extends [never]
                        ? {
                            required?:
                              | Readonly<UncheckedRequiredMembers<T>[]>
                              | boolean
                          }
                        : {
                            required:
                              | Readonly<UncheckedRequiredMembers<T>[]>
                              | boolean
                          })
                  : T extends null
                    ? {
                        type: JSONType<'null', IsPartial>
                        nullable: true
                      }
                    : never) & {
      allOf?: Readonly<UncheckedPartialSchema<T>[]>
      anyOf?: Readonly<UncheckedPartialSchema<T>[]>
      oneOf?: Readonly<UncheckedPartialSchema<T>[]>
      if?: UncheckedPartialSchema<T>
      then?: UncheckedPartialSchema<T>
      else?: UncheckedPartialSchema<T>
      not?: UncheckedPartialSchema<T>
    })
) & {
  [keyword: string]: any
  $id?: string
  $ref?: string
  $defs?: Record<string, UncheckedJSONSchemaType<any, false>>
  definitions?: Record<string, UncheckedJSONSchemaType<any, false>>
}

declare type JSONSchemaType<T> = StrictNullChecksWrapper<
  'JSONSchemaType',
  UncheckedJSONSchemaType<T, false>
>
declare type Known =
  | {
      [key: string]: Known
    }
  | [Known, ...Known[]]
  | Known[]
  | number
  | string
  | boolean
  | null
declare type UncheckedPropertiesSchema<T> = {
  [K in keyof T]-?:
    | (UncheckedJSONSchemaType<T[K], false> & Nullable<T[K]>)
    | {
        $ref: string
      }
}
declare type PropertiesSchema<T> = StrictNullChecksWrapper<
  'PropertiesSchema',
  UncheckedPropertiesSchema<T>
>
declare type UncheckedRequiredMembers<T> = {
  [K in keyof T]-?: undefined extends T[K] ? never : K
}[keyof T]
declare type RequiredMembers<T> = StrictNullChecksWrapper<
  'RequiredMembers',
  UncheckedRequiredMembers<T>
>
// Untyped values (`any`) can be nullable, but don't have to be:
declare type Nullable<T> = 0 extends 1 & T
  ? { nullable?: boolean }
  : undefined extends T
    ? {
        nullable: true
        const?: null
        enum?: Readonly<(T | null)[]>
        default?: T | null
      }
    : {
        const?: T
        enum?: Readonly<T[]>
        default?: T
      }
