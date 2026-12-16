import { vi, type MockInstance } from 'vitest'
import fs from 'fs/promises'
import http from 'http'
import { Socket, type AddressInfo } from 'net'
import os from 'os'
import path from 'path'
import type { ErrorObject } from 'ajv'
import type { DBError } from 'objection'
import { Application } from './Application.ts'
import { Controller } from '../controllers/index.ts'
import { Model } from '../models/index.ts'
import { Service } from '../services/index.ts'
import { Storage } from '../storage/index.ts'
import { DiskStorage } from '../storage/DiskStorage.ts'
import * as bundledModels from './__fixtures__/bundledModels.ts'
import { ResponseError } from '../errors/index.ts'
import {
  createTestKnex,
  isSQLiteTest
} from '../../../../tests/utils/test-knex.ts'
import type { Context, PlainObject, SchemaObject } from '../types.ts'

type ApplicationOptions = NonNullable<
  ConstructorParameters<typeof Application>[0]
>

function createApp({ config, ...options }: ApplicationOptions = {}) {
  return new Application({
    ...options,
    config: {
      log: { silent: true },
      logger: { prettyPrint: false, level: 'silent' },
      server: { host: '127.0.0.1', port: 0 },
      ...config
    }
  })
}

// Creates the context of a request, with its own logger:
function createContext(app: Application) {
  const request = new http.IncomingMessage(new Socket())
  const response = new http.ServerResponse(request)
  const context = app.createContext(request, response) as Context
  context.logger = app.logger.child({})
  return context
}

function getMessages(log: MockInstance) {
  return log.mock.calls.map(([error]) => error.message)
}

async function withServer(
  app: Application,
  callback: (url: string) => Promise<unknown>
) {
  await app.start()
  try {
    const { port } = app.server!.address() as AddressInfo
    return await callback(`http://127.0.0.1:${port}`)
  } finally {
    await app.stop()
  }
}

class Recipe extends Model {
  static properties = {
    title: {
      type: 'string'
    },
    photo: {
      type: 'object',
      nullable: true
    },
    steps: {
      type: 'array'
    }
  }

  static assets = {
    'photo': { storage: 'photos' },
    'steps.*.image': { storage: 'photos' }
  }
}

class Ingredient extends Model {
  static properties = {
    name: {
      type: 'string'
    }
  }
}

class Cookbook extends Model {
  static properties = {
    title: {
      type: 'string'
    },
    ingredientId: {
      type: 'integer'
    }
  }

  static relations = {
    ingredient: {
      relation: 'belongsTo',
      from: 'Cookbook.ingredientId',
      to: 'Ingredient.id'
    }
  }
}

class Kitchen extends Controller {
  actions = {
    'get menu'(ctx: Context) {
      return {
        dishes: ['soup', 'stew'],
        logger: ctx.app.logger === ctx.logger,
        found: ctx.state.routeFound
      }
    },

    'get login'(ctx: Context) {
      // `handleUser()` adds `ctx.login()`:
      return { hasLogin: !!ctx.login }
    },

    'get large'() {
      return 'soup '.repeat(1000)
    },

    'post meal'() {
      return 'served'
    },

    'get fail'() {
      throw new ResponseError('Out of salt', { status: 503, code: 'SALT' })
    },

    'get crash'() {
      throw new Error('Burnt')
    }
  }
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
      expect(serializers.req(request)).toMatchObject({
        method: 'GET',
        url: '/dishes'
      })
    })

    it('keeps `config.app.keys` out of the exposed config', () => {
      const app = createApp({
        config: { app: { keys: ['secret'], proxy: true } }
      })
      expect(app.keys).toEqual(['secret'])
      expect(app.config.app).toEqual({ proxy: true })
      expect(app.proxy).toBe(true)
    })

    it('takes the client address behind a proxy from the closest proxy', async () => {
      const app = createApp({ config: { app: { proxy: true } } })
      app.use(ctx => {
        ctx.body = ctx.ip
      })
      await withServer(app, async url => {
        const response = await fetch(url, {
          headers: { 'X-Forwarded-For': '10.0.0.1, 192.0.2.7' }
        })
        expect(await response.text()).toBe('192.0.2.7')
      })
    })

    it('merges the asset and logger options with the defaults', () => {
      const app = createApp({
        config: { assets: { deleteUnusedAfter: 0 } }
      })
      expect(app.config.assets).toEqual({
        deleteUnusedAfter: 0,
        deleteUnsavedAfter: '24h'
      })
      expect(app.config.logger).toMatchObject({
        level: 'silent',
        prettyPrint: false,
        base: null
      })
    })

    it('keeps the defaults of other applications untouched', () => {
      createApp({
        config: {
          assets: { deleteUnusedAfter: 0 },
          logger: { base: { app: 'other' } }
        }
      })
      const app = createApp()
      expect(app.config.assets.deleteUnusedAfter).toBe('24h')
      expect(app.config.logger.base).toBe(null)
    })

    it('rejects unknown asset options', () => {
      expect(() =>
        createApp({ config: { assets: { cleanupTimeThreshold: '100y' } } })
      ).toThrow(`Unknown asset option: 'assets.cleanupTimeThreshold'.`)
    })

    it('accepts `false` and durations for the asset options', () => {
      for (const assets of [
        { deleteUnusedAfter: '0s', deleteUnsavedAfter: false },
        { deleteUnusedAfter: false, deleteUnsavedAfter: '1ms' }
      ]) {
        expect(createApp({ config: { assets } }).config.assets).toEqual(assets)
      }
    })

    it.each([
      ['deleteUnusedAfter', null, 'null'],
      ['deleteUnusedAfter', '', `''`],
      ['deleteUnusedAfter', 'soon', `'soon'`],
      ['deleteUnusedAfter', -1, '-1'],
      ['deleteUnusedAfter', true, 'true'],
      ['deleteUnsavedAfter', 0, '0'],
      ['deleteUnsavedAfter', '0s', `'0s'`]
    ])('rejects %s: %o', (key, value, formatted) => {
      expect(() => createApp({ config: { assets: { [key]: value } } })).toThrow(
        `Invalid duration for 'assets.${key}': ${formatted}. Use a duration${
          key === 'deleteUnsavedAfter' ? ' above 0' : ''
        }, or \`false\` to keep the assets.`
      )
    })

    it.each([
      [0, '0'],
      [null, 'null'],
      ['soon', `'soon'`],
      ['25d', `'25d'`],
      ['30d', `'30d'`],
      [Infinity, 'Infinity']
    ])('rejects deleteExpiredRecordsEvery: %o', (value, formatted) => {
      expect(() =>
        createApp({ config: { app: { deleteExpiredRecordsEvery: value } } })
      ).toThrow(
        `Invalid duration for 'app.deleteExpiredRecordsEvery': ${formatted}. ` +
        'Use a duration up to 24 days, or `false` to turn it off.'
      )
    })

    it('accepts deleteExpiredRecordsEvery up to 24 days', () => {
      const deleteExpiredRecordsEvery = '24d'
      expect(() =>
        createApp({ config: { app: { deleteExpiredRecordsEvery } } })
      ).not.toThrow()
    })

    it('silences all logging with `log: false`', () => {
      const app = createApp({ config: { log: false } })
      expect(app.config.log).toEqual({})
    })

    it('normalizes paths only with `normalizePaths`', () => {
      expect(createApp().normalizePath('sideDishes')).toBe('sideDishes')
      const app = createApp({ config: { app: { normalizePaths: true } } })
      expect(app.normalizePath('sideDishes')).toBe('side-dishes')
    })
  })

  describe('models', () => {
    it('resolves models by name, with or without the `Model` suffix', () => {
      class DishModel extends Model {}
      const app = createApp({ models: { Recipe, DishModel } })
      expect(app.getModel('Recipe')).toBe(Recipe)
      expect(app.getModel('Dish')).toBe(DishModel)
      expect(app.getModel('DishModel')).toBe(DishModel)
      expect(app.getModel('RecipeModel')).toBeNull()
      expect(app.findModel(model => model.name === 'Recipe')).toBe(Recipe)
      expect(app.findModel(() => false)).toBeNull()
    })

    it('rejects values that are not model classes', () => {
      const app = createApp()
      // @ts-expect-error Invalid on purpose.
      expect(() => app.addModels({ Recipe: {} })).toThrow(
        'Invalid model class: [object Object]'
      )
    })

    it('fixes class names mangled by bundlers', () => {
      const app = createApp()
      const Mangled = class _Ingredient2 extends Model {}
      app.addModels({ Ingredient: Mangled })
      expect(Mangled.name).toBe('Ingredient')
      expect(app.getModel('Ingredient')).toBe(Mangled)
    })

    it('logs schemas and relations of selected models', () => {
      const info = vi.spyOn(console, 'info').mockImplementation(() => {})
      try {
        const app = createApp({
          config: { log: { schema: ['Recipe'], relations: true } }
        })
        app.addModels({ Recipe, Ingredient })
        const logged = info.mock.calls.map(args => args.join(' '))
        expect(logged).toHaveLength(2)
        expect(logged[0]).toMatch(/Recipe:[\s\S]*schema:[\s\S]*relations:/)
        expect(logged[1]).toMatch(/Ingredient:[\s\S]*relations:/)
        expect(logged[1]).not.toMatch(/schema:/)
      } finally {
        info.mockRestore()
      }
    })

    it('restores the names of classes in module namespaces', () => {
      const app = createApp()
      app.addModels(bundledModels)
      expect(app.getModel('Admin')?.name).toBe('Admin')
    })

    it('adds single models', () => {
      const app = createApp()
      app.addModel(Ingredient)
      expect(app.getModel('Ingredient')).toBe(Ingredient)
      expect(app.validator.schemas).toContainEqual(
        expect.objectContaining({ $id: 'Ingredient' })
      )
    })

    it('logs model classes in relations by their names', () => {
      const info = vi.spyOn(console, 'info').mockImplementation(() => {})
      try {
        const app = createApp({
          config: { log: { relations: ['Cookbook'] } }
        })
        app.addModels({ Cookbook, Ingredient })
        expect(info).toHaveBeenCalledTimes(1)
        const [[title, data]] = info.mock.calls
        expect(title).toMatch(/Cookbook:/)
        expect(data).toMatch(/\[Model: Ingredient\]/)
      } finally {
        info.mockRestore()
      }
    })

    it('initializes models only once', async () => {
      const initialize = vi.fn()
      class Pantry extends Model {
        static initialize = initialize
      }
      const app = createApp({ models: { Pantry } })
      await app.setupModels()
      await app.setupModels()
      expect(initialize).toHaveBeenCalledTimes(1)
      expect(Pantry.isInitialized).toBe(true)
    })

    it('rejects invalid model schemas on setup', async () => {
      class Pantry extends Model {
        static properties = {
          shelves: { type: 'array', item: { type: 'string' } }
        }
      }
      const app = createApp({ models: { Pantry } })
      await expect(app.setupModels()).rejects.toThrow(
        'strict mode: unknown keyword: "item"'
      )
    })

    it('adds the foreign keys of relations regardless of model order', () => {
      class Review extends Model {}
      class Book extends Model {
        static relations = {
          reviews: { relation: 'hasMany', from: 'Book.id', to: 'Review.bookId' }
        }
      }
      const app = createApp({ models: { Review, Book } })
      const schema = app.validator.schemas.find(({ $id }) => $id === 'Review')
      expect(schema!.properties.bookId).toMatchObject({ type: 'integer' })
      expect(Review.definition.properties.bookId).toMatchObject({
        foreign: true
      })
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

    it('stops the services and rejects when the port is taken', async () => {
      const taken = http.createServer()
      await new Promise<void>(resolve => taken.listen(0, '127.0.0.1', resolve))
      const app = createApp({
        services: { MailerService },
        config: {
          server: {
            host: '127.0.0.1',
            port: (taken.address() as AddressInfo).port
          },
          services: { mailer: { from: 'desk' } }
        }
      })
      try {
        await expect(app.start()).rejects.toThrow(/EADDRINUSE/)
        expect((app.getService('mailer') as MailerService).events).toEqual([
          'initialize desk',
          'start',
          'stop'
        ])
        expect(app.isRunning).toBeFalsy()
      } finally {
        await new Promise(resolve => taken.close(resolve))
      }
    })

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
      const mailer = app.getService('mailer')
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
      await withServer(app, async () => {
        expect(mailer.events).toEqual([
          'initialize chef@example.com',
          'start'
        ])
        expect(mailer.config).toEqual({ from: 'chef@example.com' })
        expect(mailer.isInitialized).toBe(true)
      })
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
      const storage = app.getStorage('photos')
      expect(storage).toBeInstanceOf(DiskStorage)
      expect(storage.name).toBe('photos')
      expect(app.getStorage('unknown')).toBeNull()
    })

    it('accepts storage instances, and ignores other values', () => {
      const app = createApp()
      const storage = new DiskStorage(app, 'files', { path: storagePath })
      expect(app.addStorage(storage, 'files')).toBe(storage)
      expect(app.getStorage('files')).toBe(storage)
      // @ts-expect-error Ignored on purpose.
      expect(app.addStorage('photos', 'photos')).toBeNull()
      expect(app.getStorage('photos')).toBeNull()
    })

    it('keeps the name of storage instances added without a name', () => {
      const app = createApp()
      const storage = new DiskStorage(app, 'covers', { path: storagePath })
      app.addStorage(storage)
      expect(app.getStorage('covers')).toBe(storage)
    })

    it('rejects storages without a name', () => {
      const app = createApp()
      expect(() => app.addStorage({ type: 'disk', path: storagePath })).toThrow(
        'Unable to add a storage without a name.'
      )
    })

    it('sets up and initializes storages only once', async () => {
      const app = createApp()
      const storage = new DiskStorage(app, 'files', { path: storagePath })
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
      const storage = new PhotoStorage(app, 'photos', { path: storagePath })
      app.addStorage(storage, 'photos')
      await app.setupStorages()
      expect(storage.hasNestedFolders).toBe(true)
      expect(storage.storage).not.toBeNull()
      expect(storage.getUploadHandler({})).toBeInstanceOf(Function)
    })

    it('rejects storages with invalid configurations on setup', async () => {
      const app = createApp({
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

  describe('controllers', () => {
    it('maps nested controller objects to namespaces', () => {
      const app = createApp({
        controllers: { api: { v1: { Kitchen } } }
      })
      expect(app.getController('/api/v1/Kitchen')).toBeInstanceOf(Kitchen)
    })

    it('rejects routes with unsupported HTTP methods', () => {
      const app = createApp()
      expect(() => app.addRoute('fetch', '/menu', false, () => {})).toThrow(
        `Unsupported HTTP method 'fetch' in route '/menu'`
      )
    })

    it('returns no admin controller or vite config without an admin', async () => {
      const app = createApp()
      expect(app.getAdminController()).toBeNull()
      expect(await app.defineAdminViteConfig({})).toBeNull()
    })

    it('loads the admin vite config from the base path', async () => {
      const basePath = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-vite-'))
      try {
        await fs.writeFile(
          path.join(basePath, 'admin.vite.config.mjs'),
          'export default { logLevel: "silent" }'
        )
        const app = createApp({ basePath })
        expect(await app.loadAdminViteConfig()).toEqual({ logLevel: 'silent' })
      } finally {
        await fs.rm(basePath, { recursive: true, force: true })
      }
    })

    it('rethrows errors of admin vite configs that fail to load', async () => {
      const basePath = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-vite-'))
      try {
        await fs.writeFile(
          path.join(basePath, 'admin.vite.config.js'),
          'throw new Error("Broken vite config")'
        )
        const app = createApp({ basePath })
        await expect(app.loadAdminViteConfig()).rejects.toThrow(
          'Broken vite config'
        )
      } finally {
        await fs.rm(basePath, { recursive: true, force: true })
      }
    })

    it('loads no admin vite config without a config file', async () => {
      const app = createApp()
      app.basePath = os.tmpdir()
      expect(await app.loadAdminViteConfig()).toBeNull()
    })
  })

  describe('schema validators', () => {
    it('compiles plain JSON schemas with open objects', () => {
      const app = createApp()
      const validate = app.compileJsonSchema(
        {
          type: 'object',
          properties: { title: { $ref: '#/$defs/title' } },
          required: ['title'],
          $defs: { title: { type: 'string' } }
        },
        { throw: false }
      )!
      expect(validate({ title: 'Soup', servings: 2 })).toBe(true)
      expect(validate({ title: 2 })).toBe(false)
      expect(validate({})).toBe(false)
    })

    it(`compiles Dito.js' schema format`, () => {
      const app = createApp()
      const compile = (schema: SchemaObject) =>
        app.compileDitoSchema(schema, { throw: false })!
      const validateEmail = compile({
        type: 'string',
        format: 'email',
        required: true
      })
      expect(validateEmail('')).toBe(false)
      expect(validateEmail('ada@example.com')).toBe(true)
      const validateDate = compile({ type: 'date' })
      expect(validateDate('2026-10-20T12:00:00Z')).toBe(true)
      expect(validateDate(new Date())).toBe(true)
      expect(validateDate('tomorrow')).toBe(false)
      const validateServings = compile({ type: 'integer', range: [1, 10] })
      expect(validateServings(4)).toBe(true)
      expect(validateServings(12)).toBe(false)
    })
  })

  describe('parameter validators', () => {
    it('rejects invalid parameter definitions', () => {
      const app = createApp()
      // @ts-expect-error Invalid on purpose.
      expect(() => app.compileParametersValidator('title')).toThrow(
        'Invalid parameters definition: title'
      )
    })

    it('returns no validator without parameters', () => {
      const app = createApp()
      const { list, schema, validate, asObject } =
        app.compileParametersValidator(null)
      expect({ list, schema, validate, asObject }).toEqual({
        list: [],
        schema: null,
        validate: null,
        asObject: false
      })
    })

    it('skips empty entries in parameter objects', () => {
      const app = createApp()
      const { list, asObject } = app.compileParametersValidator({
        title: { type: 'string' },
        skipped: null
      })
      expect(asObject).toBe(true)
      expect(list).toEqual([{ name: 'title', type: 'string' }])
    })

    it('excludes member parameters from the validated schema', () => {
      const app = createApp({ models: { Recipe } })
      const { list, schema } = app.compileParametersValidator([
        { name: 'recipe', from: 'member' },
        { name: 'servings', type: 'integer' }
      ])
      expect(list.map(({ name }) => name)).toEqual(['recipe', 'servings'])
      expect(Object.keys(schema.properties)).toEqual(['servings'])
    })

    it('validates parameters borrowed from other request objects', () => {
      const app = createApp()
      const { list, schema, validate } = app.compileParametersValidator({
        page: { type: 'integer', from: 'query' }
      })
      expect(list).toEqual([{ name: 'page', type: 'integer', from: 'query' }])
      expect(schema.properties.page).toEqual({ type: 'integer' })
      expect(() => validate!({ page: 'first' })).toThrow()
    })

    it('detects references to model schemas', () => {
      const app = createApp({ models: { Recipe } })
      expect(
        app.compileParametersValidator({ recipe: { type: 'Recipe' } })
          .hasModelRefs
      ).toBe(true)
      expect(
        app.compileParametersValidator({ title: { type: 'string' } })
          .hasModelRefs
      ).toBe(false)
    })
  })

  describe('errors', () => {
    it('only includes the json data in validation errors when enabled', () => {
      const errors = [
        { instancePath: '/title', keyword: 'type', message: 'is wrong' }
      ] as ErrorObject[]
      const create = (log: PlainObject) =>
        createApp({ config: { log } }).createValidationError({
          type: 'ParameterValidation',
          message: 'Invalid',
          errors,
          json: { title: 1 }
        })
      const withJson = create({ errors: { json: true } })
      expect(withJson.status).toBe(400)
      expect(withJson.toJSON()).toEqual({
        message: 'Invalid',
        type: 'ParameterValidation',
        errors: {
          title: [{ message: 'is wrong', keyword: 'type' }]
        },
        json: { title: 1 }
      })
      expect(create({}).data.json).toBeUndefined()
    })

    it('separates the SQL query from database error messages', () => {
      const error = new Error(
        'select * from "Recipe" - relation is missing'
      ) as DBError
      const app = createApp({ config: { log: { errors: { sql: true } } } })
      const databaseError = app.createDatabaseError(error)
      expect(databaseError.message).toBe('relation is missing')
      expect(databaseError.data.sql).toBe('select * from "Recipe"')
      const hidden = createApp().createDatabaseError(error)
      expect(hidden.message).toBe('relation is missing')
      expect(hidden.data.sql).toBeUndefined()
    })

    it('keeps database error messages without SQL queries', () => {
      const app = createApp()
      const error = app.createDatabaseError(
        new Error('Connection lost') as DBError
      )
      expect(error.message).toBe('Connection lost')
    })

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
      const ctx = createContext(app)
      const info = vi.spyOn(ctx.logger!, 'info')
      const error = vi.spyOn(ctx.logger!, 'error')
      app.logError(new ResponseError('Not here', { status: 404 }), ctx)
      app.logError(Object.assign(new Error('Bad'), { status: 400 }), ctx)
      app.logError(new ResponseError('Broken', { status: 500 }), ctx)
      app.logError(new Error('Burnt'), ctx)
      expect(getMessages(info)).toEqual(['Not here', 'Bad'])
      expect(getMessages(error)).toEqual(['Broken', 'Burnt'])
    })

    it('logs errors with the app logger without a context', () => {
      const app = createApp()
      const error = vi.spyOn(app.logger, 'error').mockImplementation(() => {})
      app.logError(new Error('Burnt'))
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Burnt' })
      )
    })

    it('logs exposed errors at levels that depend on their status', () => {
      const app = createApp()
      const ctx = createContext(app)
      const info = vi.spyOn(ctx.logger!, 'info')
      const error = vi.spyOn(ctx.logger!, 'error')
      app.logError(
        Object.assign(new Error('Not here'), { status: 404, expose: true }),
        ctx
      )
      app.logError(
        new ResponseError({ message: 'Broken', status: 500, expose: true }),
        ctx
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
        const ctx = createContext(app)
        vi.spyOn(ctx.logger!, 'error').mockImplementation(() => {
          throw new Error('Logger broke')
        })
        app.logError(new Error('Burnt'), ctx)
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
    it('emits events around starting and stopping the server', async () => {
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
      expect(app.server!.listening).toBe(true)
      await app.stop()
      expect(app.server).toBeNull()
      expect(events).toEqual([
        'before:start false',
        'after:start true',
        'before:stop true',
        'after:stop false'
      ])
    })

    it('starts and stops without a server with `server: false`', async () => {
      const events: string[] = []
      const app = createApp({
        config: { server: false },
        events: {
          'before:start': () => events.push('before:start'),
          'after:start': () => events.push('after:start'),
          'before:stop': () => events.push('before:stop'),
          'after:stop': () => events.push('after:stop')
        }
      })
      await app.start()
      expect(app.server).toBeNull()
      expect(app.isRunning).toBe(true)
      await app.stop()
      expect(app.isRunning).toBe(false)
      expect(events).toEqual([
        'before:start',
        'after:start',
        'before:stop',
        'after:stop'
      ])
      await expect(app.stop()).rejects.toThrow('Dito.js server is not running')
    })

    it('logs the server address unless logging is silenced', async () => {
      const info = vi.spyOn(console, 'info').mockImplementation(() => {})
      try {
        const app = createApp({ config: { log: { requests: false } } })
        await app.start()
        await app.stop()
        expect(info).toHaveBeenCalledWith(
          expect.stringMatching(/^Dito\.js server started at http:\/\//)
        )
      } finally {
        info.mockRestore()
      }
    })

    it('throws when stopping a server that is not running', async () => {
      await expect(createApp().stop()).rejects.toThrow(
        'Dito.js server is not running'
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
        'Timeout reached while stopping Dito.js server (20ms)'
      )
      release()
      await vi.waitFor(() => expect(app.server).toBeNull())
    })

    it('logs errors emitted on the app', async () => {
      const app = createApp()
      const logError = vi.spyOn(app, 'logError').mockImplementation(() => {})
      const error = new Error('Burnt')
      await app.emit('error', error)
      expect(logError).toHaveBeenCalledExactlyOnceWith(error, undefined)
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

  describe('expired records', () => {
    const hour = 60 * 60 * 1000

    function createModels(deleted: string[]) {
      class Pantry extends Model {
        static async deleteExpiredRecords() {
          deleted.push('Pantry')
          throw new Error('Pantry is locked')
        }
      }

      class Fridge extends Model {
        static async deleteExpiredRecords() {
          deleted.push('Fridge')
        }
      }

      return { Pantry, Fridge }
    }

    async function getDeletedWhileRunning(
      config: PlainObject,
      duration: number
    ) {
      const deleted: string[] = []
      const app = createApp({
        config: { app: config, log: { errors: false } },
        models: createModels(deleted)
      })
      const advanceTime = async (ms: number) => {
        await vi.advanceTimersByTimeAsync(ms)
        return deleted.length
      }
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      try {
        await app.start()
        const deletedBefore = await advanceTime(duration - 1)
        const deletedAfter = await advanceTime(1)
        await app.stop()
        const deletedAfterStop = await advanceTime(duration)
        return [deletedBefore, deletedAfter, deletedAfterStop]
      } finally {
        vi.useRealTimers()
      }
    }

    it('deletes the expired records of each model on its own', async () => {
      const deleted: string[] = []
      const app = createApp({ models: createModels(deleted) })
      const onError = vi.fn()
      app.on('error', onError)
      await expect(app.deleteExpiredRecords()).rejects.toMatchObject({
        message: 'Unable to delete all expired records.',
        errors: [new Error('Pantry is locked')]
      })
      expect(deleted).toEqual(['Pantry', 'Fridge'])
      expect(onError).not.toHaveBeenCalled()
    })

    it('emits the errors of the deletions while running', async () => {
      const app = createApp({ models: createModels([]) })
      const onError = vi.fn()
      app.on('error', onError)
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      try {
        await app.start()
        await vi.advanceTimersByTimeAsync(hour)
        await app.stop()
      } finally {
        vi.useRealTimers()
      }
      expect(onError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ errors: [new Error('Pantry is locked')] })
      )
    })

    it('deletes expired records every hour while running', async () => {
      expect(await getDeletedWhileRunning({}, hour)).toEqual([0, 2, 2])
    })

    it('deletes expired records every `deleteExpiredRecordsEvery`', async () => {
      const config = { deleteExpiredRecordsEvery: '10m' }
      expect(await getDeletedWhileRunning(config, hour / 6)).toEqual([0, 2, 2])
    })

    it('never deletes expired records with `deleteExpiredRecordsEvery: false`', async () => {
      const config = { deleteExpiredRecordsEvery: false }
      expect(await getDeletedWhileRunning(config, hour)).toEqual([0, 0, 0])
    })
  })

  describe('middleware', () => {
    const createKitchenApp = (config?: PlainObject) =>
      createApp({
        config: { app: { normalizePaths: true, ...config } },
        controllers: { Kitchen },
        async middleware(ctx, next) {
          // Application middleware runs after the route was found.
          ctx.state.routeFound = !!ctx.route.controller
          await next()
        }
      })

    it('handles routes with the default middleware', async () => {
      const app = createKitchenApp()
      await withServer(app, async url => {
        const response = await fetch(`${url}/kitchen/menu`, {
          headers: { origin: 'https://example.com' }
        })
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
          dishes: ['soup', 'stew'],
          logger: true,
          found: true
        })
        expect(response.headers.get('x-response-time')).toMatch(/ms$/)
        expect(response.headers.get('x-content-type-options')).toBe('nosniff')
        expect(response.headers.get('access-control-allow-origin')).toBe('*')
        expect(response.headers.get('etag')).toBeTruthy()
      })
    })

    it('responds with 304 for matching etags', async () => {
      // Use `http.get()`, as `fetch()` adds `Cache-Control: no-cache` to
      // conditional requests.
      const get = (url: string, headers?: http.OutgoingHttpHeaders) =>
        new Promise<http.IncomingMessage>((resolve, reject) => {
          http
            .get(url, { headers }, response => {
              response.resume()
              resolve(response)
            })
            .on('error', reject)
        })
      const app = createKitchenApp()
      await withServer(app, async url => {
        const { headers } = await get(`${url}/kitchen/menu`)
        const response = await get(`${url}/kitchen/menu`, {
          'if-none-match': headers.etag
        })
        expect(response.statusCode).toBe(304)
      })
    })

    it('compresses large responses', async () => {
      const app = createKitchenApp()
      await withServer(app, async url => {
        const response = await fetch(`${url}/kitchen/large`, {
          headers: { 'accept-encoding': 'gzip' }
        })
        expect(response.headers.get('content-encoding')).toBe('gzip')
        expect(await response.text()).toHaveLength(5000)
      })
    })

    it('disables the optional middleware through the config', async () => {
      const app = createKitchenApp({
        responseTime: false,
        helmet: false,
        cors: false,
        compress: false,
        etag: false
      })
      await withServer(app, async url => {
        const response = await fetch(`${url}/kitchen/large`, {
          headers: {
            'origin': 'https://example.com',
            'accept-encoding': 'gzip'
          }
        })
        expect(response.status).toBe(200)
        for (const header of [
          'x-response-time',
          'x-content-type-options',
          'access-control-allow-origin',
          'content-encoding',
          'etag'
        ]) {
          expect(response.headers.get(header)).toBeNull()
        }
      })
    })

    it('handles users, also without sessions', async () => {
      const app = createKitchenApp()
      await withServer(app, async url => {
        const response = await fetch(`${url}/kitchen/login`)
        expect(await response.json()).toEqual({ hasLogin: true })
      })
    })

    it('responds with 404 for unknown routes', async () => {
      const app = createKitchenApp()
      await withServer(app, async url => {
        const response = await fetch(`${url}/pantry`)
        expect(response.status).toBe(404)
        expect(response.headers.get('allow')).toBeNull()
      })
    })

    it('responds with 405 and the allowed methods', async () => {
      const app = createKitchenApp()
      await withServer(app, async url => {
        const response = await fetch(`${url}/kitchen/menu`, {
          method: 'POST'
        })
        expect(response.status).toBe(405)
        expect(response.headers.get('allow')).toBe('GET, HEAD')
      })
    })

    it('responds to HEAD requests through GET routes', async () => {
      const app = createKitchenApp()
      await withServer(app, async url => {
        const response = await fetch(`${url}/kitchen/menu`, {
          method: 'HEAD'
        })
        expect(response.status).toBe(200)
        expect(await response.text()).toBe('')
      })
    })

    it('responds with 501 for methods without any routes', async () => {
      const app = createKitchenApp()
      await withServer(app, async url => {
        const response = await fetch(`${url}/kitchen/menu`, {
          method: 'DELETE'
        })
        expect(response.status).toBe(501)
      })
    })

    it('responds with JSON errors and emits them', async () => {
      const app = createKitchenApp()
      const errors: string[][] = []
      app.on('error', (error: Error, ctx: Context) =>
        errors.push([error.message, ctx.path])
      )
      await withServer(app, async url => {
        const failed = await fetch(`${url}/kitchen/fail`, {
          headers: { accept: 'application/json' }
        })
        expect(failed.status).toBe(503)
        expect(await failed.json()).toEqual({
          message: 'Out of salt',
          code: 'SALT'
        })
        const crashed = await fetch(`${url}/kitchen/crash`)
        expect(crashed.status).toBe(500)
        expect(await crashed.json()).toEqual({
          message: 'An error has occurred.'
        })
      })
      expect(errors).toEqual([
        ['Out of salt', '/kitchen/fail'],
        ['Burnt', '/kitchen/crash']
      ])
    })

    it('responds with the message of invalid JSON bodies', async () => {
      const app = createKitchenApp()
      await withServer(app, async url => {
        const response = await fetch(`${url}/kitchen/meal`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{bad'
        })
        expect(response.status).toBe(400)
        expect((await response.json()).message).toMatch(/JSON/)
      })
    })

    it('responds with the messages of all errors in development', async () => {
      const app = createApp({
        config: { app: { normalizePaths: true }, env: 'development' },
        controllers: { Kitchen }
      })
      await withServer(app, async url => {
        const crashed = await fetch(`${url}/kitchen/crash`)
        expect(crashed.status).toBe(500)
        expect(await crashed.json()).toEqual({ message: 'Burnt' })
      })
    })

    it('responds without a JSON body when JSON is not accepted', async () => {
      const app = createKitchenApp()
      await withServer(app, async url => {
        const response = await fetch(`${url}/kitchen/fail`, {
          headers: { accept: 'text/html' }
        })
        expect(response.status).toBe(503)
        expect(response.headers.get('content-type')).not.toMatch(/json/)
      })
    })

    it('logs requests when `log.requests` is enabled', async () => {
      const info = vi.spyOn(console, 'info').mockImplementation(() => {})
      try {
        const app = createApp({
          config: { log: { requests: true } },
          controllers: { Kitchen }
        })
        await withServer(app, async url => {
          expect((await fetch(`${url}/Kitchen/menu`)).status).toBe(200)
        })
      } finally {
        info.mockRestore()
      }
    })
  })

  // Booting PGlite can exceed the default timeout under full-suite load.
  describe('knex', { timeout: 30_000 }, () => {
    const createKnexApp = ({ knex, ...config }: PlainObject = {}) =>
      createApp({
        config: {
          knex: { ...createTestKnex(), ...knex },
          ...config
        },
        models: { Recipe }
      })

    it('normalizes database identifiers with `normalizeDbNames`', async () => {
      const app = createKnexApp({ knex: { normalizeDbNames: true } })
      try {
        expect(app.normalizeIdentifier('mainIngredient')).toBe(
          'main_ingredient'
        )
        expect(app.denormalizeIdentifier('main_ingredient')).toBe(
          'mainIngredient'
        )
      } finally {
        await app.knex.destroy()
      }
    })

    it('converts the model assets to the asset configuration', async () => {
      const app = createKnexApp({ knex: { normalizeDbNames: true } })
      try {
        expect(app.getAssetConfig()).toEqual({
          recipe: {
            photo: { photo: { storage: 'photos' } },
            steps: { 'steps/*/image': { storage: 'photos' } }
          }
        })
        expect(app.getAssetConfig({ normalizeDbNames: false })).toEqual({
          Recipe: {
            photo: { photo: { storage: 'photos' } },
            steps: { 'steps/*/image': { storage: 'photos' } }
          }
        })
      } finally {
        await app.knex.destroy()
      }
    })

    it('skips models without assets in the asset configuration', async () => {
      const app = createKnexApp()
      app.addModels({ Ingredient })
      try {
        expect(Object.keys(app.getAssetConfig())).toEqual(['Recipe'])
      } finally {
        await app.knex.destroy()
      }
    })

    it('ignores asset data paths without a property', async () => {
      class Shelf extends Model {
        static properties = { label: { type: 'string' } }
        static assets = { missing: { storage: 'photos' } }
      }
      const app = createKnexApp()
      app.addModels({ Shelf })
      try {
        expect(app.getAssetConfig({ models: ['Shelf'] })).toEqual({
          Shelf: {}
        })
      } finally {
        await app.knex.destroy()
      }
    })

    it('rejects assets on nested relations', async () => {
      class Cover extends Model {
        static properties = {
          image: { type: 'object' },
          cookbookId: { type: 'integer' }
        }
      }
      class IllustratedCookbook extends Model {
        static properties = { title: { type: 'string' } }
        static relations = {
          cover: {
            relation: 'hasOne',
            from: 'IllustratedCookbook.id',
            to: 'Cover.cookbookId'
          }
        }

        static assets = { 'cover.image': { storage: 'photos' } }
      }
      const app = createKnexApp()
      app.addModels({ Cover, IllustratedCookbook })
      try {
        expect(() =>
          app.getAssetConfig({ models: ['IllustratedCookbook'] })
        ).toThrow('Assets on nested relations are not supported')
      } finally {
        await app.knex.destroy()
      }
    })

    it('binds dates as ISO strings on better-sqlite3', async () => {
      const app = createApp({
        config: {
          knex: {
            client: 'better-sqlite3',
            connection: { filename: ':memory:' },
            useNullAsDefault: true
          }
        }
      })
      try {
        // Pin the knex method that dito's client subclass overrides:
        const { prototype } = Object.getPrototypeOf(
          app.knex.client.constructor
        )
        expect(prototype._formatBindings).toBeTypeOf('function')
        expect(app.knex.client._formatBindings).not.toBe(
          prototype._formatBindings
        )
        const date = new Date('2026-05-14T09:30:00Z')
        expect(await app.knex.raw('select ? as value', [date])).toEqual([
          { value: '2026-05-14T09:30:00.000Z' }
        ])
      } finally {
        await app.knex.destroy()
      }
    })

    it('rolls back what a failed commit leaves open on better-sqlite3', async () => {
      const app = createApp({
        config: {
          knex: {
            client: 'better-sqlite3',
            connection: { filename: ':memory:' },
            useNullAsDefault: true
          }
        }
      })
      const { knex } = app
      try {
        await knex.raw('PRAGMA foreign_keys = ON')
        await knex.raw('CREATE TABLE parent (id integer PRIMARY KEY)')
        await knex.raw(`
          CREATE TABLE child (
            id integer PRIMARY KEY,
            parent_id integer REFERENCES parent (id)
              DEFERRABLE INITIALLY DEFERRED
          )
        `)
        await expect(
          knex.transaction(trx => trx('child').insert({ parent_id: 1234 }))
        ).rejects.toThrow(/FOREIGN KEY constraint failed/)
        await knex.transaction(trx => trx('parent').insert({ id: 1 }))
        expect(await knex('parent').select('id')).toEqual([{ id: 1 }])
      } finally {
        await knex.destroy()
      }
    })

    it('logs SQL queries with `log.sql`', async () => {
      const app = createKnexApp({ log: { sql: true } })
      const logger = { info: vi.fn() }
      vi.spyOn(app.logger, 'child').mockReturnValue(logger)
      // Set up the logging again, now with the mocked logger.
      app.setupKnexLogging()
      try {
        await app.knex.raw('select 1 as one')
        await expect(app.knex.raw('select * from missing')).rejects.toThrow()
        const [[success, sql], [failure]] = logger.info.mock.calls
        expect(sql).toBe('select 1 as one')
        expect(success.duration).toBeGreaterThanOrEqual(0)
        // PostgreSQL responds with results, SQLite with the rows:
        expect(
          isSQLiteTest ? success.response : success.response.rows
        ).toEqual([{ one: 1 }])
        expect(success.error).toBeUndefined()
        expect(failure.response).toBeNull()
        expect(failure.error).toBeInstanceOf(Error)
      } finally {
        await app.knex.destroy()
      }
    })
  })

  describe('postgresql type parsers', () => {
    const NUMERIC = 1700
    const NUMERIC_ARRAY = 1231
    const INT8 = 20
    const INT8_ARRAY = 1016
    const typeIds = [NUMERIC, NUMERIC_ARRAY, INT8, INT8_ARRAY]

    // `pg` keeps its type parsers globally, so restore them after each test.
    async function withPostgresApp(
      typeParsers: Record<number, (value: string) => unknown> | undefined,
      // `pg` comes without types, and its type parsers are tested loosely:
      callback: (types: any) => void
    ) {
      // @ts-expect-error `pg` comes without types.
      const { types } = (await import('pg')).default
      const originalParsers = typeIds.map((id: number) =>
        types.getTypeParser(id)
      )
      const app = createApp({
        config: {
          knex: { client: 'postgresql', connection: {}, typeParsers }
        }
      })
      expect(app.knex.client.driver.types).toBe(types)
      try {
        await callback(types)
      } finally {
        typeIds.forEach((id, index) =>
          types.setTypeParser(id, originalParsers[index])
        )
        await app.knex.destroy()
      }
    }

    it('installs the type parsers and derives their array parsers', async () => {
      await withPostgresApp(
        { [NUMERIC]: Number.parseFloat, [INT8]: Number.parseInt },
        types => {
          expect(types.getTypeParser(NUMERIC)('1.5')).toBe(1.5)
          expect(types.getTypeParser(NUMERIC_ARRAY)('{1.5,NULL,2}')).toEqual(
            [1.5, null, 2]
          )
          expect(types.getTypeParser(INT8_ARRAY)('{7,8}')).toEqual([7, 8])
        }
      )
    })

    it('keeps array parsers that are defined explicitly', async () => {
      const parseArray = () => 'custom'
      await withPostgresApp(
        { [NUMERIC]: Number.parseFloat, [NUMERIC_ARRAY]: parseArray },
        types => {
          expect(types.getTypeParser(NUMERIC_ARRAY)).toBe(parseArray)
          // Without an int8 parser, the int8 array parser isn't replaced.
          expect(types.getTypeParser(INT8_ARRAY)('{7,8}')).toEqual([
            '7',
            '8'
          ])
        }
      )
    })

    it('installs no type parsers without `typeParsers`', async () => {
      await withPostgresApp(undefined, types => {
        expect(types.getTypeParser(NUMERIC)('1.5')).toBe('1.5')
      })
    })
  })
})
