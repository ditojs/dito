import path from 'path'
import util from 'util'
import zlib from 'zlib'
import fs from 'fs/promises'
import Koa from 'koa'
import Knex from 'knex'
import pico from 'picocolors'
import pino from 'pino'
import bodyParser from 'koa-bodyparser'
import cors from '@koa/cors'
import etag from '@koa/etag'
import compose from 'koa-compose'
import compress from 'koa-compress'
import conditional from 'koa-conditional-get'
import mount from 'koa-mount'
import helmet from 'koa-helmet'
import responseTime from 'koa-response-time'
import { Model, knexSnakeCaseMappers, ref } from 'objection'
import type { DBError } from 'objection'
import Router from '@ditojs/router'
import {
  isArray,
  isObject,
  asArray,
  isPlainObject,
  isModule,
  hyphenate,
  clone,
  assignDeeply,
  parseDataPath,
  normalizeDataPath,
  groupBy,
  mapConcurrently,
  toPromiseCallback,
  parseFileSize,
  formatFileSize
} from '@ditojs/utils'
import { Validator } from './Validator.ts'
import { EventEmitter } from '../lib/index.ts'
import { Controller, AdminController } from '../controllers/index.ts'
import { Service } from '../services/index.ts'
import { Storage } from '../storage/index.ts'
import { generatedKeyRegExp } from '../storage/Storage.ts'
import { drivers } from '../drivers/index.ts'
import { convertSchema } from '../schema/index.ts'
import { isHttpMethod } from '../utils/http.ts'
import {
  checkDuration,
  getDuration,
  subtractDuration
} from '../utils/duration.ts'
import { resolveFileUrl } from '../utils/asset.ts'
import { versionHeader } from '../controllers/version.ts'
import { recordGraphHeader } from '../graph/records.ts'
import { ValidationError, DatabaseError, AssetError } from '../errors/index.ts'
import {
  attachLogger,
  createTransaction,
  findRoute,
  extendContext,
  handleError,
  handleRoute,
  handleSession,
  handleUser,
  logRequests,
  setupRequestStorage
} from '../middleware/index.ts'
import { AsyncLocalStorage } from 'async_hooks'
import type { Server, IncomingMessage } from 'http'
import type { AddressInfo } from 'net'
import type { Logger } from 'pino'
import type { EventCallbacks } from '../lib/EventEmitter.ts'
import type { Model as DitoModel, ModelClass } from '../models/Model.ts'
import type { Middleware } from '../controllers/Controller.ts'
import type { QueryBuilder } from '../query/index.ts'
import type { Context, PlainObject, SchemaObject, OrArrayOf } from '../types.ts'

type Models = Record<string, ModelClass> | ModelClass[]

interface Controllers {
  [key: string]: Controller | typeof Controller | Controllers
}

type ValidatorOptions = Parameters<Validator['compile']>[1]

// File objects as stored in the JSON data of models:
type AssetFile = Record<string, any>

type AssetReference = {
  key: string
  file: AssetFile
  model: string
  id: unknown
  dataPath: string
  storage: string
  config: PlainObject
}

// The emitter method that `EventEmitter.mixin()` adds to Koa's own:
export interface Application
  extends Pick<EventEmitter, '_configureEmitter'> {}

export class Application extends Koa {
  static {
    // Override Koa's events with our own EventEmitter that adds support for
    // asynchronous events.
    EventEmitter.mixin(this.prototype)
  }

  #logger!: Logger
  #deleteExpiredRecordsEvery: number | false
  #deleteExpiredRecordsInterval?: NodeJS.Timeout

  declare basePath: string
  // The configuration, which apps extend with their own keys:
  declare config: PlainObject
  declare validator: Validator
  declare router: Router<PlainObject>
  declare storages: Record<string, Storage>
  declare services: Record<string, Service>
  declare models: Record<string, ModelClass>
  declare controllers: Record<string, Controller>
  declare server: Server | null
  declare isRunning: boolean
  declare requestStorage: AsyncLocalStorage<PlainObject>
  declare knex: Knex.Knex

  constructor({
    basePath = process.cwd(),
    config = {},
    validator,
    router,
    events,
    middleware,
    services,
    models,
    controllers
  }: {
    basePath?: string
    config?: PlainObject
    validator?: Validator
    router?: Router<PlainObject>
    events?: EventCallbacks
    middleware?: Koa.Middleware
    services?: Record<string, Service | typeof Service>
    models?: Models
    controllers?: Controllers
  } = {}) {
    super()
    this.basePath = basePath
    this._configureEmitter(events)
    const {
      // Pluck keys out of `config.app` to keep them secret
      app: { keys, ...app } = {},
      log,
      assets,
      logger,
      ...rest
    } = config
    this.config = {
      app,
      log:
        log === false || log?.silent || process.env.DITO_SILENT
          ? {}
          : getOptions(log),
      assets: assignDeeply({}, defaultAssetOptions, getOptions(assets)),
      logger: assignDeeply({}, defaultLoggerOptions, getOptions(logger)),
      ...rest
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
    const { deleteExpiredRecordsEvery = '1h' } = app
    this.#deleteExpiredRecordsEvery = checkDuration(
      'app.deleteExpiredRecordsEvery',
      deleteExpiredRecordsEvery,
      {
        min: 1,
        // Node fires intervals above about 24.8 days every millisecond:
        max: getDuration('24d')!,
        allowFalse: true,
        usage: 'Use a duration up to 24 days, or `false` to turn it off.'
      }
    )
    // Always listen to errors, as emitting them without listeners rejects:
    this.on('error', (error, ctx) => {
      if (this.config.log.errors !== false) {
        this.logError(error, ctx)
      }
    })
    this.keys = keys
    this.proxy = !!app.proxy
    // Clients can forge the `X-Forwarded-For` entries before the one that the
    // closest proxy adds, so only trust that one for `ctx.ip`:
    this.maxIpsCount = 1
    this.validator = validator || new Validator()
    this.router = router || new Router()
    this.validator.app = this
    this.storages = Object.create(null)
    this.services = Object.create(null)
    this.models = Object.create(null)
    this.controllers = Object.create(null)
    this.server = null
    this.isRunning = false
    this.requestStorage = new AsyncLocalStorage()

    this.setupLogger()
    this.setupKnex()
    this.setupMiddleware(middleware)

    if (config.storages) {
      this.addStorages(config.storages)
    }
    if (services) {
      this.addServices(services)
    }
    if (models) {
      this.addModels(models)
    }
    if (controllers) {
      this.addControllers(controllers)
    }
    hasMultipleApps = !!appInstance
    appInstance = this
  }

  async setup() {
    await this.setupStorages()
    await this.setupServices()
    await this.setupModels()
    await this.setupControllers()
  }

  addRoute(
    method: string,
    path: string,
    transacted: boolean,
    middlewares: OrArrayOf<Middleware>,
    controller: Controller | null = null,
    action: unknown = null
  ) {
    middlewares = asArray(middlewares)
    const middleware =
      middlewares.length > 1
        ? compose(middlewares)
        : middlewares[0]
    // Instead of directly passing `handler`, pass a `route` object that also
    // will be exposed through `ctx.route`, see `routerHandler()`:
    const route = {
      method,
      path,
      transacted,
      middleware,
      controller,
      action
    }
    if (!isHttpMethod(method)) {
      throw new Error(
        `Unsupported HTTP method '${method}' in route '${path}'`
      )
    }
    this.router.add(method.toUpperCase(), path, route)
  }

  fixModuleClassNames(modules: object) {
    // Naming fix for a weird vite 6 bug where the model classes are sometimes
    // prefixed with `_`, sometimes suffixed with numbers, but only when
    // imported through `vite.config.js`.
    // NOTE: This only happens when `Application` is imported into
    // `admin.vite.config.js` in order to call `app.defineAdminViteConfig()`
    // Also in module namespaces, e.g. of `import * as models`:
    if (isPlainObject(modules) || isModule(modules)) {
      for (const [key, module] of Object.entries(modules)) {
        if (
          module &&
          module.name !== key &&
          module.name?.replace(/^_|\$?\d+$/g, '') === key
        ) {
          Object.defineProperty(module, 'name', {
            value: key,
            writable: false,
            enumerable: false,
            configurable: true
          })
        }
      }
    }
  }

  getStorage(name: string) {
    return this.storages[name] || null
  }

  addStorage(config: PlainObject | Storage, name?: string) {
    let storage: Storage | null = null
    if (isPlainObject(config)) {
      // `isPlainObject()` narrows to values of unknown type:
      const storageClass = Storage.get(config.type as string)
      if (!storageClass) {
        throw new Error(`Unsupported storage: '${config.type}'`)
      }
      // The name is checked below:
      // eslint-disable-next-line new-cap
      storage = new storageClass(this, name!, config)
    } else if (config instanceof Storage) {
      storage = config
      if (name) {
        storage.name = name
      }
    }
    if (storage) {
      if (!storage.name) {
        throw new Error('Unable to add a storage without a name.')
      }
      this.storages[storage.name] = storage
    }
    return storage
  }

  addStorages(storages: Record<string, PlainObject | Storage>) {
    this.fixModuleClassNames(storages)
    for (const [key, config] of Object.entries(storages)) {
      this.addStorage(config, key)
    }
  }

  async setupStorages() {
    await Promise.all(
      Object.values(this.storages)
        .filter(storage => !storage.isInitialized)
        .map(async storage => {
          await storage.setup()
          await storage.initialize()
          storage.isInitialized = true
        })
    )
  }

  getService(name: string) {
    return this.services[name] || null
  }

  findService<T extends Service>(
    callback: (service: Service) => service is T
  ): T | null

  findService(callback: (service: Service) => unknown): Service | null

  findService(callback: (service: Service) => unknown): Service | null
  findService(callback: (service: Service) => unknown) {
    return Object.values(this.services).find(callback) || null
  }

  addService(service: Service | typeof Service, name?: string) {
    // Auto-instantiate controller classes:
    if (Service.isPrototypeOf(service)) {
      // `isPrototypeOf()` doesn't narrow the type:
      service = new (service as typeof Service)(this, name)
    }
    if (!(service instanceof Service)) {
      throw new Error(`Invalid service: ${service}`)
    }
    this.services[service.name] = service
  }

  addServices(services: Record<string, Service | typeof Service>) {
    this.fixModuleClassNames(services)
    for (const [key, service] of Object.entries(services)) {
      this.addService(service, key)
    }
  }

  async setupServices() {
    await Promise.all(
      Object.values(this.services)
        .filter(service => !service.isInitialized)
        .map(async service => {
          const { name } = service
          const config = this.config.services[name]
          if (config === undefined) {
            throw new Error(`Configuration missing for service '${name}'`)
          }
          // As a convention, the configuration of a service can be set to
          // `false` in order to entirely deactivate the service, and to `true`
          // to use its defaults.
          if (config === false) {
            delete this.services[name]
          } else {
            service.configure(config === true ? {} : config)
            this.on('before:start', () => service.start())
            this.on('after:stop', () => service.stop())
            await service.initialize()
            service.isInitialized = true
          }
        })
    )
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

  addModels(models: Models) {
    this.fixModuleClassNames(models)
    models = Object.values(models)
    // First, add all models to the application, so that they can be referenced
    // by other models, e.g. in `jsonSchema` and  `relationMappings`:
    for (const modelClass of models) {
      if (Model.isPrototypeOf(modelClass)) {
        this.models[modelClass.name] = modelClass
      } else {
        throw new Error(`Invalid model class: ${modelClass}`)
      }
    }
    // Then, configure all models, which registers their relations with the
    // related models, before their schemas with the foreign keys are added:
    for (const modelClass of models) {
      modelClass.configure(this)
    }
    for (const modelClass of models) {
      this.validator.addSchema(modelClass.getJsonSchema())
    }
    this.logModels(models)
  }

  async setupModels() {
    await Promise.all(
      Object.values(this.models)
        .filter(modelClass => !modelClass.isInitialized)
        .map(async modelClass => {
          // Compile the schema on setup, to throw on invalid schemas early:
          this.validator.getAjv().getSchema(modelClass.getJsonSchema().$id)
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

  getController(url: string) {
    return this.controllers[url] || null
  }

  findController(callback: (controller: Controller) => unknown) {
    return Object.values(this.controllers).find(callback) || null
  }

  addController(
    controller: Controller | typeof Controller,
    namespace?: string
  ) {
    // Auto-instantiate controller classes:
    if (Controller.isPrototypeOf(controller)) {
      // `isPrototypeOf()` doesn't narrow the type:
      controller = new (controller as typeof Controller)(this, namespace)
    }
    if (!(controller instanceof Controller)) {
      throw new Error(`Invalid controller: ${controller}`)
    }
    // Inheritance of action methods cannot happen in the constructor itself,
    // so call separate `configure()` method after in order to take care of it.
    controller.configure()
    this.controllers[controller.url] = controller
  }

  addControllers(controllers: Controllers, namespace?: string) {
    this.fixModuleClassNames(controllers)
    for (const [key, value] of Object.entries(controllers)) {
      // `isModule()` and `isPlainObject()` don't narrow to controller types:
      if (isModule(value) || isPlainObject(value)) {
        this.addControllers(
          value as Controllers,
          namespace ? `${namespace}/${key}` : key
        )
      } else {
        this.addController(value as Controller | typeof Controller, namespace)
      }
    }
  }

  async setupControllers() {
    await Promise.all(
      Object.values(this.controllers)
        .filter(controller => !controller.isInitialized)
        .map(async controller => {
          controller.setup()
          await controller.initialize()
          // Each controller can also compose their own middleware (or app),
          // e.g.  as used in `AdminController`:
          const composed = controller.compose()
          if (composed) {
            this.use(mount(controller.url, composed))
          }
          controller.isInitialized = true
        })
    )
  }

  getAdminController() {
    return this.findController(
      controller => controller instanceof AdminController
    )
  }

  async defineAdminViteConfig(config?: PlainObject) {
    return (await this.getAdminController()?.defineViteConfig(config)) || null
  }

  async loadAdminViteConfig() {
    for (const extension of ['js', 'mjs', 'cjs', 'ts']) {
      const file = path.join(this.basePath, `admin.vite.config.${extension}`)
      try {
        await fs.access(file)
        return (await import(file)).default
      } catch (error: any) {
        // Errors of the file system carry their `code`:
        if (error.code !== 'ENOENT') {
          throw error
        }
      }
    }
    return null
  }

  getAssetConfig({
    models = Object.keys(this.models),
    normalizeDbNames = this.config.knex.normalizeDbNames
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

  compileJsonSchema(
    jsonSchema: SchemaObject | null,
    options?: ValidatorOptions
  ) {
    return jsonSchema
      ? this.validator.compile(jsonSchema, options)
      : null
  }

  compileDitoSchema(schema: SchemaObject, options?: ValidatorOptions) {
    return this.compileJsonSchema(convertSchema(schema, options), options)
  }

  compileParametersValidator(
    parameters:
      SchemaObject[] | Record<string, SchemaObject | null> | null | undefined,
    options: ValidatorOptions & { dataName?: string } = {}
  ) {
    const list: (SchemaObject & { name: string | null })[] = []
    const { dataName = 'data' } = options

    let properties: SchemaObject | null = null
    const addParameter = (name: string | null, parameter: SchemaObject) => {
      list.push({
        name: name ?? null,
        ...parameter
      })
      // `from` is a parameter option, not a schema keyword:
      const { from, ...schema } = parameter
      if (from !== 'member') {
        properties ||= {}
        properties[name || dataName] = schema
      }
    }

    // Support two formats of parameters definitions:
    // - An array of parameter schemas, named by their `name` key.
    // - An object of parameter schemas, named by the key under which each
    //   schema is stored in the root object.
    // If an array is passed, then the controller actions receives the
    // parameters as separate arguments. If an object is passed, then the
    // actions receives one parameter object where under the same keys the
    // specified parameter values are stored.
    let asObject = false
    if (isArray(parameters)) {
      for (const { name, ...schema } of parameters) {
        addParameter(name, schema)
      }
    } else if (isObject(parameters)) {
      asObject = true
      for (const [name, schema] of Object.entries(parameters)) {
        if (schema) {
          addParameter(name, schema)
        }
      }
    } else if (parameters) {
      throw new Error(`Invalid parameters definition: ${parameters}`)
    }
    const schema = properties
      ? convertSchema({ type: 'object', properties }, options)
      : null

    // Method to recursively check the compiled JSON schema and its sub-schemas
    // to see if it has any `$ref` references to model schemas:
    const hasModelRefs = (schema: SchemaObject | null): boolean => (
      !!this.models[schema?.$ref] ||
      (isArray(schema) || isPlainObject(schema)) &&
      Object.values(schema).some(hasModelRefs)
    )

    const validate = this.compileJsonSchema(schema, {
      // For parameters, always coerce types, including arrays.
      coerceTypes: 'array',
      ...options
    })
    const ctx = {
      app: this,
      validator: this.validator,
      options
    }
    return {
      list,
      schema,
      asObject,
      dataName,
      validate: validate
        ? // Use `call()` to pass ctx as context to Ajv, see passContext:
          (data: unknown) => validate.call(ctx, data)
        : null,
      get hasModelRefs() {
        return hasModelRefs(schema)
      }
    }
  }

  createValidationError({
    type,
    message,
    errors,
    options,
    json
  }: {
    type: string
    message?: string
    errors: Parameters<Validator['parseErrors']>[0]
    options?: { dataPath?: string }
    json?: unknown
  }) {
    return new ValidationError({
      type,
      message,
      errors: this.validator.parseErrors(errors, options),
      // Only include the JSON data in the error if `log.errors.json`is set.
      json: this.config.log.errors?.json ? json : undefined
    })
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

  setupMiddleware(middleware?: Koa.Middleware) {
    const { app, log } = this.config

    // Setup global middleware

    this.use(attachLogger(this.#logger))
    if (app.responseTime !== false) {
      this.use(responseTime(getOptions(app.responseTime)))
    }
    if (log.requests) {
      this.use(
        logRequests({
          ignoreUrlPattern: /(\.js$|\.scss$|\.vue$|\/@vite\/|\/@fs\/|\/@id\/)/
        })
      )
    }
    // This needs to be positioned after the request logger to log the correct
    // response status.
    this.use(
      handleError({ exposeMessages: this.config.env === 'development' })
    )
    this.use(extendContext())
    if (app.helmet !== false) {
      this.use(helmet(getOptions(app.helmet)))
    }
    if (app.cors !== false) {
      const options = getOptions(app.cors)
      // Admins on other origins read the versions and graphs of records, and
      // send the versions back. Without a list of allowed headers, all
      // requested headers are allowed:
      this.use(
        cors({
          ...options,
          exposeHeaders: [
            versionHeader,
            recordGraphHeader,
            ...asArray(options.exposeHeaders ?? [])
          ],
          ...(options.allowHeaders && {
            allowHeaders: [versionHeader, ...asArray(options.allowHeaders)]
          })
        })
      )
    }
    if (app.compress !== false) {
      this.use(
        compress(
          assignDeeply(
            {
              // Use a reasonable default for Brotli compression.
              // See https://github.com/koajs/compress/issues/126
              br: {
                params: {
                  [zlib.constants.BROTLI_PARAM_QUALITY]: 4
                }
              }
            },
            getOptions(app.compress)
          )
        )
      )
    }
    if (app.etag !== false) {
      this.use(conditional())
      this.use(etag())
    }
    this.use(setupRequestStorage(this.requestStorage))

    // Controller-specific middleware

    // 1. Find route from routes installed by controllers.
    this.use(findRoute(this.router))
    // 2. Additional, user-space application-level middleware.
    if (middleware) {
      this.use(middleware)
    }
    // 3. body parser
    this.use(bodyParser(getOptions(app.bodyParser)))
    // 4. respect transacted settings, create and handle transactions.
    this.use(createTransaction())
    // 5. session
    if (app.session) {
      this.use(handleSession(this, getOptions(app.session)))
    }
    // 6. users
    this.use(handleUser())
    // 7. finally handle the found route, or set status / allow accordingly.
    this.use(handleRoute())
  }

  setupLogger() {
    const { prettyPrint, ...options } = this.config.logger
    const transport = prettyPrint
      ? pino.transport({
          target: 'pino-pretty',
          options: prettyPrint
        })
      : null
    // pino takes `null` for its default destination, unlike its types:
    this.#logger = pino(
      options,
      transport as pino.DestinationStream | undefined
    ).child({ name: 'app' })
  }

  setupKnex() {
    let { knex, log } = this.config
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
      if (log.sql) {
        this.setupKnexLogging()
      }
    }
  }

  setupKnexLogging() {
    const startTimes: Record<string, [number, number]> = {}
    const logger = this.logger.child({ name: 'sql' })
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

  normalizePath(path: string) {
    return this.config.app.normalizePaths ? hyphenate(path) : path
  }

  formatError(error: Error & { headers?: unknown }) {
    // Shallow-clone the error to be able to delete hidden properties.
    const copy = clone(error, { shallow: true, enumerable: false })
    // Remove headers added by the CORS middleware.
    delete copy.headers
    if (this.config.log.errors?.stack === false) {
      delete copy.stack
      delete copy.cause
    } else {
      // Copy the stack trace as an own data property: The clone receives the
      // original's native `stack` accessor, which only works on the original.
      Object.defineProperty(copy, 'stack', {
        value: error.stack,
        writable: true,
        configurable: true,
        enumerable: false
      })
    }
    // Use `util.inspect()` instead of Pino's internal error logging for better
    // stack traces and logging of error data.
    return this.config.logger.prettyPrint
      ? util.inspect(copy, {
          colors: !!this.config.logger.prettyPrint.colorize,
          compact: false,
          depth: null,
          maxArrayLength: null
        })
      : copy
  }

  logError(error: Error & { status?: number }, ctx?: Context) {
    if (!this.silent) {
      try {
        const logger = ctx?.logger || this.logger
        const level = error.status! < 500 ? 'info' : 'error'
        logger[level](this.formatError(error))
      } catch (e) {
        console.error('Could not log error', e)
      }
    }
  }

  async start() {
    // It's ok to call this multiple times, because only the entries in the
    // registers (storages, services, models, controllers) that weren't
    // initialized yet will be initialized.
    await this.setup()
    try {
      await this.emit('before:start')
      // Apps that serve their requests otherwise start without a server:
      if (this.config.server !== false) {
        this.server = await new Promise<Server>((resolve, reject) => {
          const server = this.listen(this.config.server, () => {
            // Servers that listen on a port have an address:
            const { address, port } = server.address() as AddressInfo
            if (Object.keys(this.config.log).length > 0) {
              console.info(
                `Dito.js server started at http://${address}:${port}`
              )
            }
            resolve(server)
          })
          // Errors like `EADDRINUSE` come as events, not exceptions:
          server.once('error', reject)
        })
      }
    } catch (error) {
      // Stop the services that started, as `stop()` can't without a server:
      await this.emit('after:stop')
      throw error
    }
    this.isRunning = true
    if (this.#deleteExpiredRecordsEvery !== false) {
      // Nobody awaits the timer, so we emit its errors:
      this.#deleteExpiredRecordsInterval = setInterval(
        () =>
          this.deleteExpiredRecords().catch(error => this.emit('error', error)),
        this.#deleteExpiredRecordsEvery
      ).unref()
    }
    await this.emit('after:start')
  }

  async stop(timeout = 0) {
    if (!this.server && !this.isRunning) {
      throw new Error('Dito.js server is not running')
    }
    clearInterval(this.#deleteExpiredRecordsInterval)

    const promise = (async () => {
      await this.emit('before:stop')
      this.isRunning = false
      const { server } = this
      if (server) {
        await new Promise<void>((resolve, reject) => {
          server.close(toPromiseCallback(resolve, reject))
        })
        // Hack to make sure that the server is closed, even if sockets are
        // still open after `server.close()`, see:
        // https://stackoverflow.com/a/36830072
        server.emit('close')
        this.server = null
      }
      await this.emit('after:stop')
    })()

    if (timeout > 0) {
      await Promise.race([
        promise,
        new Promise((resolve, reject) =>
          setTimeout(
            reject,
            timeout,
            new Error(
              `Timeout reached while stopping Dito.js server (${timeout}ms)`
            )
          )
        )
      ])
    } else {
      await promise
    }
  }

  async execute() {
    try {
      await this.start()
    } catch (err) {
      // Starting the server fails with errors:
      this.logError(err as Error)
      process.exit(-1)
    }
  }

  // @overridable
  async deleteExpiredRecords() {
    // Delete the records of each model on its own, so that one failing doesn't
    // stop the others, and throw their errors together:
    const errors: unknown[] = []
    for (const modelClass of Object.values(this.models)) {
      try {
        await modelClass.deleteExpiredRecords()
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, 'Unable to delete all expired records.')
    }
  }

  // Assets handling

  async createAssets(
    storage: Storage,
    files: AssetFile[],
    count = 0,
    transaction: Knex.Knex.Transaction | null = null
  ) {
    const AssetModel = this.getModel('Asset')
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
      return AssetModel.query(transaction).insert(assets)
    }
    return []
  }

  async handleAddedAndRemovedAssets(
    storage: Storage,
    addedFiles: AssetFile[],
    removedFiles: AssetFile[],
    changedFiles: AssetFile[],
    transaction: Knex.Knex.Transaction | null = null,
    { maxSize }: { maxSize?: number | string } = {}
  ) {
    let importedFiles: AssetFile[] = []
    const AssetModel = this.getModel('Asset')
    if (AssetModel) {
      importedFiles = await this.addForeignAssets(
        storage,
        [...addedFiles, ...changedFiles],
        transaction,
        { maxSize }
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
    { maxSize }: { maxSize?: number | string } = {}
  ) {
    const importedFiles: AssetFile[] = []
    const AssetModel = this.getModel('Asset')
    if (AssetModel) {
      const maxBytes = maxSize ? parseFileSize(maxSize) : Infinity
      // Find missing assets (copied from another system), and add them.
      const filesByKey = groupBy(files, file => file.key)
      await mapConcurrently(
        Object.entries(filesByKey),
        async ([key, files]) => {
          const asset = await AssetModel.query(transaction).findOne('key', key)
          if (asset?.storage !== storage.name) {
            const [file] = files // Pick the first file
            let importedFile: AssetFile
            if (asset) {
              // Copy assets of other storages, under a new key since keys are
              // unique across all storages:
              this.logger.info(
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
              const data = await this.getStorage(asset.storage)!.readFile(
                asset.file
              )
              // The storage classes implement `_readFile()`:
              importedFile = await storage.addFile(
                { ...asset.file, key: storage.getUniqueKey(asset.file.name) },
                data!
              )
            } else if (file.data || file.url) {
              let { data } = file
              if (!data) {
                const { url } = file
                if (!storage.isImportSourceAllowed(url)) {
                  throw new AssetError(
                    `Unable to import asset from foreign source: '${
                      file.name
                    }' ('${
                      url
                    }'): The source needs to be explicitly allowed.`
                  )
                }
                this.logger.info(
                  `Asset ${
                    pico.green(`'${file.name}'`)
                  } is from a foreign source, fetching from ${
                    pico.green(`'${url}'`)
                  } and adding to storage ${
                    pico.green(`'${storage.name}'`)
                  }...`
                )
                if (url.startsWith('file://')) {
                  data = await fs.readFile(new URL(resolveFileUrl(url)))
                  checkImportSize(
                    `Unable to import asset from '${url}'`,
                    data.length,
                    maxBytes
                  )
                } else {
                  data = await fetchImport(url, maxBytes)
                }
              }
              importedFile = await storage.addFile(file, data)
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
            for (const file of files) {
              Object.assign(file, asset.file)
              if (!asset.file.url) delete file.url
            }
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
    transaction: Knex.Knex.Transaction | null = null
  ) {
    const modifiedFiles: AssetFile[] = []
    const AssetModel = this.getModel('Asset')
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
              const changedFile = await storage.addFile(file, file.data)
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
        // Default scopes may hide records that still store files:
        const query = modelClass.query(transaction).ignoreScope()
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
    const changed: { asset: DitoModel; count: number }[] = []
    const missing: { key: string; references: AssetReference[] }[] = []
    const lost: { key: string; references: AssetReference[] }[] = []
    const AssetModel = this.getModel('Asset')
    if (AssetModel) {
      await AssetModel.transaction(transaction, async trx => {
        // Lock the assets before counting, so that concurrent writes either
        // are counted or change the counts after the recount:
        const query = AssetModel.query(trx)
        const assets: DitoModel[] = await (dryRun ? query : query.forUpdate())
        const referencesByKey = groupBy(
          await this.getAssetReferences({ transaction: trx }),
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
        // as files without assets can't be stored in other places:
        const assetKeys = new Set(assets.map(asset => asset.key))
        const storedKeysByStorage: Record<string, Set<string>> = {}
        for (const [key, references] of Object.entries(referencesByKey)) {
          if (!assetKeys.has(key)) {
            const storage = this.getStorage(references[0].storage)!
            const storedKeys = (storedKeysByStorage[storage.name] ||=
              await getStoredKeys(storage))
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
    const AssetModel = this.getModel('Asset')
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
            await this.getAssetReferences({
              keys: orphanedAssets.map((asset: DitoModel) => asset.key),
              transaction: trx
            }),
            'key'
          )
          for (const asset of orphanedAssets) {
            const count = referencesByKey[asset.key]?.length
            if (count) {
              this.logger.warn(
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
                await this.getStorage(asset.storage)!.removeFile(asset.file)
              } catch (error) {
                this.emit('error', error)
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
    storages = Object.keys(this.storages),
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
    const duration = checkDuration('olderThan', olderThan, {
      min: 0,
      usage: 'Use a duration.'
    })
    const orphaned: {
      storage: string
      key: string
      lastModified: Date
      error?: Error
    }[] = []
    const AssetModel = this.getModel('Asset')
    if (AssetModel) {
      // Without `allowFalse`, durations are numbers:
      const modifiedBefore = subtractDuration(new Date(), duration as number)
      // List the files before reading the assets and references, so that the
      // files of writes that commit in between aren't counted as orphaned:
      const filesByStorage: Record<
        string,
        { key: string; lastModified: Date }[]
      > = {}
      for (const name of storages) {
        const storage = this.getStorage(name)
        if (!storage) {
          throw new AssetError(`Unknown storage: '${name}'.`)
        }
        const files = await storage.listFiles()
        if (!files) {
          throw new AssetError(`Unable to list the files of storage '${name}'.`)
        }
        filesByStorage[name] = files
      }
      const assets = await AssetModel.query().ignoreScope().select('key')
      const assetKeys = new Set(assets.map((asset: DitoModel) => asset.key))
      const references = await this.getAssetReferences()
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
              await this.getStorage(file.storage)!.removeFile({ key: file.key })
            } catch (error) {
              this.emit('error', error)
              // Storages throw errors:
              file.error = error as Error
            }
          },
          { concurrency }
        )
      }
    }
    return orphaned
  }

  get requestLocals() {
    return this.requestStorage.getStore() ?? {}
  }

  get logger() {
    return this.requestLocals.logger ?? this.#logger
  }
}

// The application of the process, for code that isn't part of a model,
// controller or service, and so has no `app` of its own:
let appInstance: Application | null = null
let hasMultipleApps = false

export function useApp() {
  if (!appInstance) {
    throw new Error('Unable to use the application: none was created yet.')
  }
  if (hasMultipleApps) {
    throw new Error('Unable to use the application: multiple were created.')
  }
  return appInstance
}

function getOptions(options: unknown): PlainObject {
  return isObject(options) ? options : {}
}

const defaultAssetOptions = {
  // Only delete unused assets that haven't seen changes for this long, or
  // `false` to keep them:
  deleteUnusedAfter: '24h',
  // Unsaved assets got uploaded but never stored in a model, e.g. when the
  // admin uploads a file but doesn't save the form. This must not be `0`, or
  // uploads would be deleted before their form is saved:
  deleteUnsavedAfter: '24h'
}

const { err, req, res } = pino.stdSerializers
const defaultLoggerOptions = {
  level: 'info',
  serializers: {
    err,
    // Leave out the query string, as it may hold tokens:
    req: (request: IncomingMessage) => {
      const serialized = req(request)
      return { ...serialized, url: serialized.url?.split('?')[0] }
    },
    res,
    // Only include `id` from the user, to not inadvertently log PII.
    user: (user: DitoModel) => ({ id: user.id })
  },
  prettyPrint: {
    colorize: true,
    // List of keys to ignore in pretty mode.
    ignore: 'req,res,durationMs,user,requestId',
    // SYS to use system time and not UTC.
    translateTime: 'SYS:HH:MM:ss.l'
  },
  // Redact common sensitive headers.
  redact: [
    '*.headers["cookie"]',
    '*.headers["set-cookie"]',
    '*.headers["authorization"]'
  ],
  base: null // no pid,hostname,name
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

async function getStoredKeys(storage: Storage) {
  const keys = await storage.listKeys()
  if (!keys) {
    throw new AssetError(
      `Unable to list the keys of storage '${storage.name}'.`
    )
  }
  return new Set(keys)
}
