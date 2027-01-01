import { vi, type MockInstance } from 'vitest'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { Application } from './Application.ts'
import { Service } from '../services/index.ts'
import { Storage } from '../storage/index.ts'
import { DiskStorage } from '../storage/DiskStorage.ts'
import { ResponseError } from '../errors/index.ts'
import type { PlainObject } from '../types.ts'

type ApplicationOptions = NonNullable<
  ConstructorParameters<typeof Application>[0]
>

function createApp({ config, ...options }: ApplicationOptions = {}) {
  return new Application({
    ...options,
    config: {
      log: { silent: true },
      logger: { prettyPrint: false, level: 'silent' },
      ...config
    }
  })
}

function getMessages(log: MockInstance) {
  return log.mock.calls.map(([error]) => error.message)
}

describe('Application', () => {
  describe('configuration', () => {
    it('logs requests without their query string', () => {
      const { serializers } = createApp().config.logger
      const request = {
        method: 'GET',
        url: '/dishes?token=secret',
        headers: {}
      }
      expect(serializers!.req(request)).toMatchObject({
        method: 'GET',
        url: '/dishes'
      })
    })

    it('keeps `config.app.keys` out of the exposed config', () => {
      const app = createApp({
        config: { app: { keys: ['secret'] } }
      })
      expect(app.keys).toEqual(['secret'])
      expect(app.config.app).toEqual({})
    })

    it('rejects empty strings in `config.app.keys`', () => {
      for (const keys of [[''], ['secret', '']]) {
        expect(() => createApp({ config: { app: { keys } } })).toThrow(
          'Invalid configuration (app.keys): Keys must not be empty strings.'
        )
      }
      for (const keys of [undefined, [], ['secret']]) {
        expect(createApp({ config: { app: { keys } } }).keys).toEqual(keys)
      }
    })

    it('merges the logger options with the defaults', () => {
      const app = createApp()
      expect(app.config.logger).toMatchObject({
        level: 'silent',
        prettyPrint: false,
        base: null
      })
    })

    it('keeps the defaults of other applications untouched', () => {
      createApp({ config: { logger: { base: { app: 'other' } } } })
      expect(createApp().config.logger.base).toBe(null)
    })

    it('silences all logging with `log: false`', () => {
      const app = createApp({ config: { log: false } })
      expect(app.config.log).toEqual({ silent: true })
    })
  })

  describe('services', () => {
    class MailerService extends Service {
      events: string[] = []

      async initialize() {
        this.events.push(`initialize ${this.config!.from}`)
      }

      async start() {
        this.events.push('start')
      }

      async stop() {
        this.events.push('stop')
      }
    }

    it('stops the started services when another one fails to start', async () => {
      class BrokenService extends Service {
        async start() {
          throw new Error('No ink')
        }
      }
      const app = createApp({
        services: { MailerService, BrokenService },
        config: { services: { mailer: { from: 'desk' }, broken: {} } }
      })
      await expect(app.start()).rejects.toThrow('No ink')
      expect((app.getService('mailer') as MailerService).events).toEqual([
        'initialize desk',
        'start',
        'stop'
      ])
    })

    it('instantiates and names service classes', () => {
      const app = createApp({ services: { MailerService } })
      const mailer = app.getService('mailer')!
      expect(mailer).toBeInstanceOf(MailerService)
      expect(app.findService(service => service === mailer)).toBe(mailer)
      expect(app.getService('unknown')).toBeNull()
      expect(app.findService(() => false)).toBeNull()
    })

    it('rejects values that are not services', () => {
      const app = createApp()
      // @ts-expect-error Invalid on purpose.
      expect(() => app.addService({}, 'broken')).toThrow(
        'Invalid service: [object Object]'
      )
    })

    it('requires a configuration for each service', async () => {
      const app = createApp({ services: { MailerService }, config: {} })
      app.config.services = {}
      await expect(app.setupServices()).rejects.toThrow(
        `Configuration missing for service 'mailer'`
      )
    })

    it('removes services that are configured as `false`', async () => {
      const app = createApp({
        services: { MailerService },
        config: { services: { mailer: false } }
      })
      await app.setupServices()
      expect(app.getService('mailer')).toBeNull()
    })

    it('sets up, starts and stops services with the application', async () => {
      const app = createApp({
        services: { MailerService },
        config: { services: { mailer: { from: 'chef@example.com' } } }
      })
      const mailer = app.getService('mailer') as MailerService
      await app.start()
      expect(mailer.events).toEqual(['initialize chef@example.com', 'start'])
      expect(mailer.config).toEqual({ from: 'chef@example.com' })
      expect(mailer.isInitialized).toBe(true)
      await app.stop()
      expect(mailer.events.at(-1)).toBe('stop')
    })
  })

  describe('storages', () => {
    let storagePath: string

    beforeAll(async () => {
      storagePath = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-app-'))
    })

    afterAll(async () => {
      await fs.rm(storagePath, { recursive: true, force: true })
    })

    it('creates storages from configurations', () => {
      const app = createApp({
        config: {
          storages: { photos: { type: 'disk', path: storagePath } }
        }
      })
      const storage = app.getStorage('photos')!
      expect(storage).toBeInstanceOf(DiskStorage)
      expect(storage.name).toBe('photos')
      expect(app.getStorage('unknown')).toBeNull()
    })

    it('accepts storage instances, and ignores other values', () => {
      const app = createApp()
      const storage = new DiskStorage(app, 'files', {
        type: 'disk',
        path: storagePath
      })
      expect(app.addStorage(storage, 'files')).toBe(storage)
      expect(app.getStorage('files')).toBe(storage)
      // @ts-expect-error Ignored on purpose.
      expect(app.addStorage('photos', 'photos')).toBeNull()
      expect(app.getStorage('photos')).toBeNull()
    })

    it('keeps the name of storage instances added without a name', () => {
      const app = createApp()
      const storage = new DiskStorage(app, 'covers', {
        type: 'disk',
        path: storagePath
      })
      app.addStorage(storage)
      expect(app.getStorage('covers')).toBe(storage)
    })

    it('rejects storages without a name', () => {
      const app = createApp()
      expect(() =>
        // @ts-expect-error Invalid on purpose.
        app.addStorage({ type: 'disk', path: storagePath })
      ).toThrow('Unable to add a storage without a name.')
    })

    it('sets up and initializes storages only once', async () => {
      const app = createApp()
      const storage = new DiskStorage(app, 'files', {
        type: 'disk',
        path: storagePath
      })
      const setup = vi.spyOn(storage, 'setup')
      const initialize = vi.spyOn(storage, 'initialize')
      app.addStorage(storage, 'files')
      await app.setupStorages()
      await app.setupStorages()
      expect(setup).toHaveBeenCalledTimes(1)
      expect(initialize).toHaveBeenCalledTimes(1)
      expect(storage.isInitialized).toBe(true)
    })

    it('sets up storages that override `initialize()`', async () => {
      class PhotoStorage extends DiskStorage {
        declare hasNestedFolders: boolean

        async initialize() {
          this.hasNestedFolders = this.nestedFolders
        }
      }
      const app = createApp()
      const storage = new PhotoStorage(app, 'photos', {
        type: 'disk',
        path: storagePath
      })
      app.addStorage(storage, 'photos')
      await app.setupStorages()
      expect(storage.hasNestedFolders).toBe(true)
      expect(storage.storage).not.toBeNull()
    })

    it('rejects storages with invalid configurations on setup', async () => {
      const app = createApp({
        // @ts-expect-error Invalid on purpose.
        config: { storages: { photos: { type: 'disk' } } }
      })
      await expect(app.setupStorages()).rejects.toThrow(
        'Missing configuration (path) for storage photos'
      )
    })

    it('registers storage types by their `type`', () => {
      expect(Storage.get('disk')).toBe(DiskStorage)
    })
  })

  describe('errors', () => {
    it('formats errors without CORS headers', () => {
      const error = Object.assign(new Error('Burnt'), {
        headers: { vary: 'Origin' },
        status: 500
      })
      const formatted = createApp().formatError(error) as PlainObject
      expect(formatted.headers).toBeUndefined()
      expect(formatted.status).toBe(500)
      expect(formatted.message).toBe('Burnt')
      // The original error is left untouched.
      expect(error.headers).toEqual({ vary: 'Origin' })
    })

    it('keeps the stack of formatted errors', () => {
      const error = new Error('Burnt')
      expect((createApp().formatError(error) as Error).stack).toBe(error.stack)
    })

    it('formats errors without stacks when disabled', () => {
      const app = createApp({
        config: { log: { errors: { stack: false } } }
      })
      const error = new Error('Burnt', { cause: new Error('Too hot') })
      const formatted = app.formatError(error) as Error
      expect(formatted.stack).toBeUndefined()
      expect(formatted.cause).toBeUndefined()
    })

    it('formats errors as strings when pretty-printing', () => {
      const app = createApp()
      app.config.logger.prettyPrint = { colorize: false }
      const error = Object.assign(new Error('Burnt'), { status: 500 })
      const formatted = app.formatError(error)
      expect(formatted).toMatch(/^\[?Error: Burnt/)
      expect(formatted).toMatch(/status: 500/)
    })

    it('logs errors at levels that depend on their status', () => {
      const app = createApp()
      const info = vi.spyOn(app.logger, 'info')
      const error = vi.spyOn(app.logger, 'error')
      app.logError(new ResponseError('Not here', { status: 404 }))
      app.logError(Object.assign(new Error('Bad'), { status: 400 }))
      app.logError(new ResponseError('Broken', { status: 500 }))
      app.logError(new Error('Burnt'))
      expect(getMessages(info)).toEqual(['Not here', 'Bad'])
      expect(getMessages(error)).toEqual(['Broken', 'Burnt'])
    })

    it('logs errors with the logger of the request', () => {
      const app = createApp()
      const logger = app.logger.child({})
      const error = vi.spyOn(logger, 'error')
      app.requestStorage.run({ logger }, () => app.logError(new Error('Burnt')))
      expect(getMessages(error)).toEqual(['Burnt'])
    })

    it('logs exposed errors at levels that depend on their status', () => {
      const app = createApp()
      const info = vi.spyOn(app.logger, 'info')
      const error = vi.spyOn(app.logger, 'error')
      app.logError(
        Object.assign(new Error('Not here'), { status: 404, expose: true })
      )
      app.logError(
        new ResponseError({ message: 'Broken', status: 500, expose: true })
      )
      expect(getMessages(info)).toEqual(['Not here'])
      expect(getMessages(error)).toEqual(['Broken'])
    })

    it('reports errors that cannot be logged to the console', () => {
      const app = createApp()
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {})
      try {
        vi.spyOn(app.logger, 'error').mockImplementation(() => {
          throw new Error('Logger broke')
        })
        app.logError(new Error('Burnt'))
        expect(consoleError).toHaveBeenCalledWith(
          'Could not log error',
          expect.objectContaining({ message: 'Logger broke' })
        )
      } finally {
        consoleError.mockRestore()
      }
    })
  })

  describe('lifecycle', () => {
    it('emits events around starting and stopping', async () => {
      const events: string[] = []
      const app = createApp({
        events: {
          'before:start'(this: Application) {
            events.push(`before:start ${this.isRunning}`)
          },
          'after:start'(this: Application) {
            events.push(`after:start ${this.isRunning}`)
          },
          'before:stop'(this: Application) {
            events.push(`before:stop ${this.isRunning}`)
          },
          'after:stop'(this: Application) {
            events.push(`after:stop ${this.isRunning}`)
          }
        }
      })
      await app.start()
      await app.stop()
      expect(events).toEqual([
        'before:start false',
        'after:start true',
        'before:stop true',
        'after:stop false'
      ])
    })

    it('throws when stopping an application that is not running', async () => {
      await expect(createApp().stop()).rejects.toThrow(
        'Dito.js application is not running'
      )
    })

    it('rejects when stopping takes longer than the timeout', async () => {
      let release!: () => void
      const app = createApp({
        events: {
          'before:stop': () => new Promise<void>(resolve => (release = resolve))
        }
      })
      await app.start()
      await expect(app.stop(20)).rejects.toThrow(
        'Timeout reached while stopping Dito.js application (20ms)'
      )
      release()
    })

    it('logs errors emitted on the app', async () => {
      const app = createApp()
      const logError = vi.spyOn(app, 'logError').mockImplementation(() => {})
      const error = new Error('Burnt')
      await app.emit('error', error)
      expect(logError).toHaveBeenCalledExactlyOnceWith(error)
    })

    it('does not log errors with `log.errors: false`', async () => {
      const app = createApp({ config: { log: { errors: false } } })
      const logError = vi.spyOn(app, 'logError')
      // Emitting errors without other listeners doesn't reject:
      await app.emit('error', new Error('Burnt'))
      expect(logError).not.toHaveBeenCalled()
    })

    it('exits the process when `execute()` fails to start', async () => {
      const app = createApp()
      const error = new Error('No kitchen')
      vi.spyOn(app, 'start').mockRejectedValue(error)
      const logError = vi.spyOn(app, 'logError').mockImplementation(() => {})
      const exit = vi
        .spyOn(process, 'exit')
        .mockImplementation(() => undefined as never)
      try {
        await app.execute()
        expect(logError).toHaveBeenCalledWith(error)
        expect(exit).toHaveBeenCalledWith(-1)
      } finally {
        exit.mockRestore()
      }
    })
  })
})
