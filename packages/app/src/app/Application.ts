import util from 'util'
import pino from 'pino'
import {
  asArray,
  isObject,
  isPlainObject,
  isModule,
  clone,
  assignDeeply
} from '@ditojs/utils'
import type { AppAdapter } from '../adapters.ts'
import { EventEmitter } from '../lib/index.ts'
import { Service, type Services } from '../services/index.ts'
import { Storage } from '../storage/index.ts'
import type { StorageConfig, StorageConfigs } from '../storage/Storage.ts'
import { AsyncLocalStorage } from 'async_hooks'
import type { Class } from 'type-fest'
import type { IncomingMessage } from 'http'
import type { Logger, LoggerOptions } from 'pino'
import type { PrettyOptions } from 'pino-pretty'
import type { EventCallbacks } from '../lib/EventEmitter.ts'
import type { LiteralUnion, PlainObject } from '../types.ts'

/**
 * Registry of application service instances by name.
 *
 * Extend via module augmentation for typed `app.services` access:
 *
 * ```ts
 * declare module '@ditojs/app' {
 *   interface ApplicationServices {
 *     mail: MailService
 *     jobs: JobService
 *   }
 * }
 * ```
 */
export interface ApplicationServices {}

/**
 * Registry of application storage instances by name.
 *
 * Extend via module augmentation for typed `app.storages` access:
 *
 * ```ts
 * declare module '@ditojs/app' {
 *   interface ApplicationStorages {
 *     s3: Storage
 *     local: Storage
 *   }
 * }
 * ```
 */
export interface ApplicationStorages {}

/**
 * Registry of application adapter instances by name.
 *
 * Extend via module augmentation for typed `app.adapters` access:
 *
 * ```ts
 * declare module '@ditojs/app' {
 *   interface ApplicationAdapters {
 *     main: DrizzleAdapter
 *     legacy: ObjectionAdapter
 *   }
 * }
 * ```
 */
export interface ApplicationAdapters {}

/**
 * Application configuration passed to the Application constructor.
 *
 * Extend via module augmentation for project-specific config:
 *
 * ```ts
 * declare module '@ditojs/app' {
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
  /** Logging options, or `false` to clear them. */
  log?:
    | false
    | {
        /** Whether to clear the logging options, like `log: false`. */
        silent?: boolean
        errors?:
          | boolean
          | {
              /** Whether to log the error stack */
              stack?: boolean
            }
      }
  app?: {
    /** The secrets that sign the uploads of the storages. */
    keys?: string[]
  }
  /**
   * Service configurations keyed by service name. Pass `true` to use the
   * defaults of a service, and `false` to disable it.
   */
  services?: Record<string, Record<string, unknown> | boolean>
  storages?: StorageConfigs
  /** Logger configuration at the application level. */
  logger?: {
    prettyPrint?: PrettyOptions | false
  } & LoggerOptions
}

// The values of a request, which `requestStorage` keeps while it is handled.
// Adapters add theirs by module augmentation, such as the transaction.
export interface RequestLocals {
  logger: Logger
}

// The configuration as the application keeps it, with its options resolved:
type ResolvedConfig = Omit<ApplicationConfig, 'app' | 'log' | 'logger'> & {
  app: Omit<NonNullable<ApplicationConfig['app']>, 'keys'>
  log: Exclude<NonNullable<ApplicationConfig['log']>, false>
  logger: NonNullable<ApplicationConfig['logger']>
}

type ResolvedServices = keyof ApplicationServices extends never
  ? Record<string, Service>
  : ApplicationServices

type ResolvedStorages = keyof ApplicationStorages extends never
  ? Record<string, Storage>
  : ApplicationStorages

type ResolvedAdapters = keyof ApplicationAdapters extends never
  ? Record<string, AppAdapter>
  : ApplicationAdapters

export class Application extends EventEmitter {
  #logger!: Logger
  #initializedAdapters = new WeakSet<AppAdapter>()

  declare basePath: string
  // The configuration, which apps extend with their own keys:
  declare config: ResolvedConfig
  // The secrets that sign the uploads of the storages:
  declare keys: string[] | undefined
  declare storages: ResolvedStorages
  declare services: ResolvedServices
  declare adapters: ResolvedAdapters
  declare isRunning: boolean
  declare requestStorage: AsyncLocalStorage<Partial<RequestLocals>>

  constructor({
    basePath = process.cwd(),
    config = {},
    events,
    services,
    adapters
  }: {
    basePath?: string
    config?: ApplicationConfig
    events?: EventCallbacks
    services?: Services
    adapters?: Record<string, AppAdapter>
  } = {}) {
    super()
    this.basePath = basePath
    this._configureEmitter(events)
    const {
      // Pluck keys out of `config.app` to keep them secret
      app: { keys, ...app } = {},
      log,
      logger,
      ...rest
    } = config
    if (asArray(keys ?? []).includes('')) {
      throw new Error(
        'Invalid configuration (app.keys): Keys must not be empty strings.'
      )
    }
    this.config = {
      app,
      log:
        log === false || log?.silent || process.env.DITO_SILENT
          ? { silent: true }
          : getOptions(log),
      logger: assignDeeply({}, defaultLoggerOptions, getOptions(logger)),
      ...rest
    }
    // Always listen to errors, as emitting them without listeners rejects:
    this.on('error', error => {
      if (this.config.log.errors !== false) {
        this.logError(error)
      }
    })
    this.keys = keys
    this.storages = Object.create(null)
    this.services = Object.create(null)
    const adapterMap: Record<string, AppAdapter> = Object.create(null)
    this.adapters = adapterMap as ResolvedAdapters
    this.isRunning = false
    this.requestStorage = new AsyncLocalStorage()

    this.setupLogger()

    if (config.storages) {
      this.addStorages(config.storages)
    }
    if (services) {
      this.addServices(services)
    }
    if (adapters) {
      const seen = new Set<AppAdapter>()
      for (const [name, adapter] of Object.entries(adapters)) {
        if (seen.has(adapter)) {
          throw new Error(
            `Unable to register the same adapter twice (as '${name}').`
          )
        }
        seen.add(adapter)
        adapterMap[name] = adapter
        adapter.attach?.(this)
      }
    }
    hasMultipleApps = !!appInstance
    appInstance = this
  }

  async setup() {
    await this.setupStorages()
    await this.setupServices()
    await this.#setupAdapters()
    await this.emit('after:setup')
  }

  async #setupAdapters() {
    await Promise.all(
      Object.values<AppAdapter>(this.adapters)
        .filter(adapter => !this.#initializedAdapters.has(adapter))
        .map(async adapter => {
          await adapter.setup?.()
          const { start, stop } = adapter
          if (start) {
            this.on('after:start', () => start.call(adapter))
          }
          if (stop) {
            this.on('before:stop', () => stop.call(adapter))
          }
          this.#initializedAdapters.add(adapter)
        })
    )
  }

  fixModuleClassNames(modules: object) {
    // Naming fix for a weird vite 6 bug where the model classes are sometimes
    // prefixed with `_`, sometimes suffixed with numbers, but only when
    // imported through `vite.config.js`.
    // NOTE: This only happens when `Application` is imported into
    // `admin.vite.config.js`.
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

  getStorage<K extends keyof ApplicationStorages>(
    name: K
  ): ApplicationStorages[K]

  getStorage(name: string): Storage | null
  getStorage(name: string) {
    return this.storages[name] || null
  }

  addStorage(config: StorageConfig | Storage, name: string): Storage
  addStorage(storage: Storage, name?: string): Storage
  addStorage(config: StorageConfig | Storage, name?: string) {
    let storage: Storage | null = null
    if (config instanceof Storage) {
      storage = config
      if (name) {
        storage.name = name
      }
    } else if (isPlainObject(config)) {
      const storageClass = Storage.get(config.type)
      if (!storageClass) {
        throw new Error(`Unsupported storage: '${config.type}'`)
      }
      // The name is checked below:
      // eslint-disable-next-line new-cap
      storage = new storageClass(this, name!, config)
    }
    if (storage) {
      if (!storage.name) {
        throw new Error('Unable to add a storage without a name.')
      }
      this.storages[storage.name] = storage
    }
    return storage
  }

  addStorages(storages: Record<string, StorageConfig | Storage>) {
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

  getService<K extends keyof ApplicationServices>(
    name: K
  ): ApplicationServices[K]

  getService(name: string): Service | null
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

  addService(service: Service | Class<Service>, name?: string) {
    // Auto-instantiate controller classes:
    if (Service.isPrototypeOf(service)) {
      // `isPrototypeOf()` doesn't narrow the type:
      service = new (service as Class<Service>)(this, name)
    }
    if (!(service instanceof Service)) {
      throw new Error(`Invalid service: ${service}`)
    }
    this.services[service.name] = service
  }

  addServices(services: Services) {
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
          const config = this.config.services?.[name]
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

  formatError(error: Error & { headers?: unknown }) {
    // Shallow-clone the error to be able to delete hidden properties.
    const copy = clone(error, { shallow: true, enumerable: false })
    // Remove headers added by the CORS middleware.
    delete copy.headers
    if (getOptions(this.config.log.errors).stack === false) {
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

  logError(error: Error & { status?: number }) {
    try {
      const level = error.status! < 500 ? 'info' : 'error'
      this.logger[level](this.formatError(error))
    } catch (e) {
      console.error('Could not log error', e)
    }
  }

  async start() {
    // It's ok to call this multiple times, because only the entries in the
    // registers (storages, services) that weren't initialized yet will be
    // initialized.
    await this.setup()
    try {
      await this.emit('before:start')
    } catch (error) {
      // Stop the services that started, as `stop()` can't before the
      // application runs:
      await this.emit('after:stop')
      throw error
    }
    this.isRunning = true
    await this.emit('after:start')
  }

  async stop(timeout = 0) {
    if (!this.isRunning) {
      throw new Error('Dito.js application is not running')
    }
    const promise = (async () => {
      await this.emit('before:stop')
      this.isRunning = false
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
              `Timeout reached while stopping Dito.js application (${
                timeout
              }ms)`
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
      // Starting the application fails with errors:
      this.logError(err as Error)
      process.exit(-1)
    }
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
    user: (user: { id: unknown }) => ({ id: user.id })
  },
  prettyPrint: {
    colorize: true,
    // List of keys to ignore in pretty mode.
    ignore: 'req,res,method,path,status,durationMs,user,requestId',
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
