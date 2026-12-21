import { vi } from 'vitest'
import { Hono } from 'hono'
import type { DBError } from 'objection'
import { z } from 'zod'
import { Application, AssetFile, type ApplicationConfig } from '@ditojs/app'
import {
  createApi,
  defineController,
  HttpError,
  type DitoEnv
} from '@ditojs/server'
import {
  createObjectionAdapter,
  type ObjectionAdapterOptions
} from './ObjectionAdapter.ts'
import { AssetModel, Model, type ModelRelations } from './models/index.ts'
import { getRecordId } from './getRecordId.ts'
import * as bundledModels from './test/bundledModels.ts'
import { createTestKnex, isSQLiteTest } from '../../../tests/utils/test-knex.ts'
import type { PlainObject, SchemaObject } from './types.ts'

type AdapterOptions = ObjectionAdapterOptions & { config?: ApplicationConfig }

function createAdapter({ config, ...options }: AdapterOptions = {}) {
  const adapter = createObjectionAdapter(options)
  new Application({
    config: {
      log: { silent: true },
      logger: { prettyPrint: false, level: 'silent' },
      ...config
    },
    adapters: { main: adapter }
  })
  return adapter
}

function getError(callback: () => unknown) {
  try {
    callback()
  } catch (error) {
    if (error instanceof HttpError) {
      return error
    }
    throw error
  }
  throw new Error('Expected an error')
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

  static relations: ModelRelations = {
    ingredient: {
      relation: 'belongsTo',
      from: 'Cookbook.ingredientId',
      to: 'Ingredient.id'
    }
  }
}

describe('ObjectionAdapter', () => {
  describe('options', () => {
    it('merges the asset options with the defaults', () => {
      const adapter = createAdapter({ assets: { deleteUnusedAfter: 0 } })
      expect(adapter.config.assets).toEqual({
        deleteUnusedAfter: 0,
        deleteUnsavedAfter: '24h'
      })
    })

    it('keeps the defaults of other adapters untouched', () => {
      createAdapter({ assets: { deleteUnusedAfter: 0 } })
      expect(createAdapter().config.assets.deleteUnusedAfter).toBe('24h')
    })

    it('rejects unknown asset options', () => {
      expect(() =>
        // @ts-expect-error Invalid on purpose.
        createAdapter({ assets: { cleanupTimeThreshold: '100y' } })
      ).toThrow(`Unknown asset option: 'assets.cleanupTimeThreshold'.`)
    })

    it('accepts `false` and durations for the asset options', () => {
      for (const assets of [
        { deleteUnusedAfter: '0s', deleteUnsavedAfter: false },
        { deleteUnusedAfter: false, deleteUnsavedAfter: '1ms' }
      ] satisfies ObjectionAdapterOptions['assets'][]) {
        expect(createAdapter({ assets }).config.assets).toEqual(assets)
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
      expect(() => createAdapter({ assets: { [key]: value } })).toThrow(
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
        // @ts-expect-error Invalid on purpose.
        createAdapter({ deleteExpiredRecordsEvery: value })
      ).toThrow(
        `Invalid duration for 'deleteExpiredRecordsEvery': ${formatted}. ` +
        'Use a duration up to 24 days, or `false` to turn it off.'
      )
    })

    it('accepts deleteExpiredRecordsEvery up to 24 days', () => {
      const deleteExpiredRecordsEvery = '24d'
      expect(() => createAdapter({ deleteExpiredRecordsEvery })).not.toThrow()
    })

    it('throws with a hint when `assets` is configured without an Asset model', async () => {
      expect(() =>
        createAdapter({
          models: { Recipe },
          assets: { deleteUnusedAfter: '1h' }
        })
      ).toThrow(
        "No model 'Asset': add one, or set `assets.model` in `createObjectionAdapter()`."
      )
      const deferred = createAdapter({ assets: { deleteUnusedAfter: '1h' } })
      deferred.addModels({ Recipe })
      await expect(deferred.setupModels()).rejects.toThrow(
        "No model 'Asset': add one, or set `assets.model` in `createObjectionAdapter()`."
      )
    })

    it('uses the default Asset model and lets explicit assets.model win', async () => {
      class Asset extends AssetModel {}
      class CustomAsset extends AssetModel {}
      const createAssetTables = async (
        adapter: ReturnType<typeof createAdapter>,
        names: string[]
      ) => {
        for (const name of names) {
          await adapter.knex.schema.createTable(name, table => {
            table.increments('id').primary()
            table.string('key').notNullable().unique()
            table.jsonb('file')
            table.string('storage').notNullable()
            table.integer('count').defaultTo(0)
            table.timestamp('createdAt')
            table.timestamp('updatedAt')
          })
        }
      }

      const defaultAdapter = createAdapter({
        knex: createTestKnex(),
        models: { Asset },
        assets: { deleteUnusedAfter: '1h' }
      })
      try {
        await createAssetTables(defaultAdapter, ['Asset'])
        const file = AssetFile.create({ name: 'a.txt', data: 'a' })
        await defaultAdapter.createAssets(
          { name: 'files' } as any,
          [file]
        )
        expect(await Asset.query().resultSize()).toBe(1)
      } finally {
        await defaultAdapter.knex.destroy()
      }

      const explicitAdapter = createAdapter({
        knex: createTestKnex(),
        models: { Asset, CustomAsset },
        assets: { model: CustomAsset, deleteUnusedAfter: '1h' }
      })
      try {
        await createAssetTables(explicitAdapter, ['Asset', 'CustomAsset'])
        const file = AssetFile.create({ name: 'b.txt', data: 'b' })
        await explicitAdapter.createAssets(
          { name: 'files' } as any,
          [file]
        )
        expect(await CustomAsset.query().resultSize()).toBe(1)
        expect(await Asset.query().resultSize()).toBe(0)
      } finally {
        await explicitAdapter.knex.destroy()
      }
    })
  })

  describe('models', () => {
    it('resolves models by name, with or without the `Model` suffix', () => {
      class DishModel extends Model {}
      const adapter = createAdapter({ models: { Recipe, DishModel } })
      expect(adapter.getModel('Recipe')).toBe(Recipe)
      expect(adapter.getModel('Dish')).toBe(DishModel)
      expect(adapter.getModel('DishModel')).toBe(DishModel)
      expect(adapter.getModel('RecipeModel')).toBeNull()
      expect(adapter.findModel(model => model.name === 'Recipe')).toBe(Recipe)
      expect(adapter.findModel(() => false)).toBeNull()
    })

    it('rejects values that are not model classes', () => {
      const adapter = createAdapter()
      // @ts-expect-error Invalid on purpose.
      expect(() => adapter.addModels({ Recipe: {} })).toThrow(
        'Invalid model class: [object Object]'
      )
    })

    it('fixes class names mangled by bundlers', () => {
      const adapter = createAdapter()
      const Mangled = class _Ingredient2 extends Model {}
      adapter.addModels({ Ingredient: Mangled })
      expect(Mangled.name).toBe('Ingredient')
      expect(adapter.getModel('Ingredient')).toBe(Mangled)
    })

    it('logs schemas and relations of selected models', () => {
      const info = vi.spyOn(console, 'info').mockImplementation(() => {})
      try {
        const adapter = createAdapter({
          config: { log: {} },
          log: { schema: ['Recipe'], relations: true }
        })
        adapter.addModels({ Recipe, Ingredient })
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
      const adapter = createAdapter()
      adapter.addModels(bundledModels)
      expect(adapter.getModel('Admin')?.name).toBe('Admin')
    })

    it('adds single models', () => {
      const adapter = createAdapter()
      adapter.addModel(Ingredient)
      expect(adapter.getModel('Ingredient')).toBe(Ingredient)
    })

    it('logs model classes in relations by their names', () => {
      const info = vi.spyOn(console, 'info').mockImplementation(() => {})
      try {
        const adapter = createAdapter({
          config: { log: {} },
          log: { relations: ['Cookbook'] }
        })
        adapter.addModels({ Cookbook, Ingredient })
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
      const adapter = createAdapter({ models: { Pantry } })
      await adapter.setupModels()
      await adapter.setupModels()
      expect(initialize).toHaveBeenCalledTimes(1)
      expect(Pantry.isInitialized).toBe(true)
    })

    it('rejects invalid model schemas on setup', async () => {
      class Pantry extends Model {
        static properties = {
          shelves: { type: 'array', item: { type: 'string' } }
        }
      }
      const adapter = createAdapter({ models: { Pantry } })
      await expect(adapter.setupModels()).rejects.toThrow(
        `Unknown keyword 'item' in schema.`
      )
    })

    it('adds the foreign keys of relations regardless of model order', () => {
      class Review extends Model {}
      class Book extends Model {
        static relations: ModelRelations = {
          reviews: { relation: 'hasMany', from: 'Book.id', to: 'Review.bookId' }
        }
      }
      createAdapter({ models: { Review, Book } })
      expect(Review.jsonSchema.properties.bookId).toMatchObject({
        type: 'integer'
      })
      expect(Review.definition.properties.bookId).toMatchObject({
        foreign: true
      })
    })
  })

  describe('formats', () => {
    class Page extends Model {
      static properties = {
        slug: { type: 'string', format: 'slug', maxLength: 8 }
      }
    }

    createAdapter({
      models: { Page },
      formats: {
        slug: z.string().regex(/^[a-z0-9-]+$/, 'must be a slug')
      }
    })

    it('validates properties with the formats of the app', () => {
      expect(Page.fromJson({ slug: 'about-us' }).slug).toBe('about-us')
      expect(() => Page.fromJson({ slug: 'About' })).toThrow(HttpError)
    })

    it('reports the messages of the formats of the app', () => {
      const error = getError(() => Page.fromJson({ slug: 'About us' }))
      expect(error.errors).toEqual({
        slug: [{ message: 'must be a slug', keyword: 'invalid_format' }]
      })
    })
  })

  describe('errors', () => {
    it('only includes the json data in validation errors when enabled', () => {
      class Note extends Model {
        static properties = {
          title: { type: 'string' }
        }
      }
      const create = (log: ObjectionAdapterOptions['log']) => {
        createAdapter({ config: { log: {} }, log, models: { Note } })
        return getError(() => Note.fromJson({ title: 1 }))
      }
      const withJson = create({ errors: { json: true } })
      expect(withJson.status).toBe(400)
      expect(withJson.toJSON()).toEqual({
        message: 'The provided data for the Note model is not valid',
        type: 'ModelValidation',
        status: 400,
        errors: {
          title: [
            {
              message: 'must be a string',
              keyword: 'invalid_type'
            }
          ]
        },
        json: { title: 1 }
      })
      expect(create({}).data.json).toBeUndefined()
    })

    it('separates the SQL query from database error messages', () => {
      const error = new Error(
        'select * from "Recipe" - relation is missing'
      ) as DBError
      const log = { errors: { sql: true } }
      const adapter = createAdapter({ config: { log: {} }, log })
      const databaseError = adapter.createDatabaseError(error)
      expect(databaseError.message).toBe('relation is missing')
      expect(databaseError.data?.sql).toBe('select * from "Recipe"')
      const hidden = createAdapter().createDatabaseError(error)
      expect(hidden.message).toBe('relation is missing')
      expect(hidden.data?.sql).toBeUndefined()
      // The adapter logs nothing either if the application is silent:
      const silent = createAdapter({ log }).createDatabaseError(error)
      expect(silent.data?.sql).toBeUndefined()
    })

    it('keeps database error messages without SQL queries', () => {
      const adapter = createAdapter()
      const error = adapter.createDatabaseError(
        new Error('Connection lost') as DBError
      )
      expect(error.message).toBe('Connection lost')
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
      options: AdapterOptions,
      duration: number
    ) {
      const deleted: string[] = []
      const adapter = createAdapter({
        ...options,
        config: { log: { errors: false } },
        models: createModels(deleted)
      })
      const advanceTime = async (ms: number) => {
        await vi.advanceTimersByTimeAsync(ms)
        return deleted.length
      }
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      try {
        await adapter.app.start()
        const deletedBefore = await advanceTime(duration - 1)
        const deletedAfter = await advanceTime(1)
        await adapter.app.stop()
        const deletedAfterStop = await advanceTime(duration)
        return [deletedBefore, deletedAfter, deletedAfterStop]
      } finally {
        vi.useRealTimers()
      }
    }

    it('deletes the expired records of each model on its own', async () => {
      const deleted: string[] = []
      const adapter = createAdapter({ models: createModels(deleted) })
      const onError = vi.fn()
      adapter.app.on('error', onError)
      await expect(adapter.deleteExpiredRecords()).rejects.toMatchObject({
        message: 'Unable to delete all expired records.',
        errors: [new Error('Pantry is locked')]
      })
      expect(deleted).toEqual(['Pantry', 'Fridge'])
      expect(onError).not.toHaveBeenCalled()
    })

    it('emits the errors of the deletions while running', async () => {
      const adapter = createAdapter({ models: createModels([]) })
      const onError = vi.fn()
      adapter.app.on('error', onError)
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      try {
        await adapter.app.start()
        await vi.advanceTimersByTimeAsync(hour)
        await adapter.app.stop()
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
      const options = { deleteExpiredRecordsEvery: '10m' }
      expect(await getDeletedWhileRunning(options, hour / 6)).toEqual([0, 2, 2])
    })

    it('never deletes expired records with `deleteExpiredRecordsEvery: false`', async () => {
      const options = { deleteExpiredRecordsEvery: false as const }
      expect(await getDeletedWhileRunning(options, hour)).toEqual([0, 0, 0])
    })
  })

  // Booting PGlite can exceed the default timeout under full-suite load.
  describe('knex', { timeout: 30_000 }, () => {
    const createKnexAdapter = ({ knex, ...options }: AdapterOptions = {}) =>
      createAdapter({
        ...options,
        knex: { ...createTestKnex(), ...knex },
        models: { Recipe }
      })

    it('normalizes database identifiers with `normalizeDbNames`', async () => {
      const adapter = createKnexAdapter({ knex: { normalizeDbNames: true } })
      try {
        expect(adapter.normalizeIdentifier('mainIngredient')).toBe(
          'main_ingredient'
        )
        expect(adapter.denormalizeIdentifier('main_ingredient')).toBe(
          'mainIngredient'
        )
      } finally {
        await adapter.knex.destroy()
      }
    })

    it('converts the model assets to the asset configuration', async () => {
      const adapter = createKnexAdapter({ knex: { normalizeDbNames: true } })
      try {
        expect(adapter.getAssetConfig()).toEqual({
          recipe: {
            photo: { photo: { storage: 'photos' } },
            steps: { 'steps/*/image': { storage: 'photos' } }
          }
        })
        expect(adapter.getAssetConfig({ normalizeDbNames: false })).toEqual({
          Recipe: {
            photo: { photo: { storage: 'photos' } },
            steps: { 'steps/*/image': { storage: 'photos' } }
          }
        })
      } finally {
        await adapter.knex.destroy()
      }
    })

    it('skips models without assets in the asset configuration', async () => {
      const adapter = createKnexAdapter()
      adapter.addModels({ Ingredient })
      try {
        expect(Object.keys(adapter.getAssetConfig())).toEqual(['Recipe'])
      } finally {
        await adapter.knex.destroy()
      }
    })

    it('ignores asset data paths without a property', async () => {
      class Shelf extends Model {
        static properties = { label: { type: 'string' } }
        static assets = { missing: { storage: 'photos' } }
      }
      const adapter = createKnexAdapter()
      adapter.addModels({ Shelf })
      try {
        expect(adapter.getAssetConfig({ models: ['Shelf'] })).toEqual({
          Shelf: {}
        })
      } finally {
        await adapter.knex.destroy()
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
        static relations: ModelRelations = {
          cover: {
            relation: 'hasOne',
            from: 'IllustratedCookbook.id',
            to: 'Cover.cookbookId'
          }
        }

        static assets = { 'cover.image': { storage: 'photos' } }
      }
      const adapter = createKnexAdapter()
      adapter.addModels({ Cover, IllustratedCookbook })
      try {
        expect(() =>
          adapter.getAssetConfig({ models: ['IllustratedCookbook'] })
        ).toThrow('Assets on nested relations are not supported')
      } finally {
        await adapter.knex.destroy()
      }
    })

    it('binds dates as ISO strings on better-sqlite3', async () => {
      const adapter = createAdapter({
        knex: {
          client: 'better-sqlite3',
          connection: { filename: ':memory:' },
          useNullAsDefault: true
        }
      })
      try {
        // Pin the knex method that dito's client subclass overrides:
        const { prototype } = Object.getPrototypeOf(
          adapter.knex.client.constructor
        )
        expect(prototype._formatBindings).toBeTypeOf('function')
        expect(adapter.knex.client._formatBindings).not.toBe(
          prototype._formatBindings
        )
        const date = new Date('2026-05-14T09:30:00Z')
        expect(await adapter.knex.raw('select ? as value', [date])).toEqual([
          { value: '2026-05-14T09:30:00.000Z' }
        ])
      } finally {
        await adapter.knex.destroy()
      }
    })

    it('rolls back what a failed commit leaves open on better-sqlite3', async () => {
      const adapter = createAdapter({
        knex: {
          client: 'better-sqlite3',
          connection: { filename: ':memory:' },
          useNullAsDefault: true
        }
      })
      const { knex } = adapter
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
      const adapter = createKnexAdapter({
        config: { log: {} },
        log: { sql: true }
      })
      const logger = adapter.app.logger.child<string>({})
      const info = vi.spyOn(logger, 'info')
      vi.spyOn(adapter.app.logger, 'child').mockReturnValue(logger)
      // Set up the logging again, now with the mocked logger.
      adapter.setupKnexLogging()
      try {
        await adapter.knex.raw('select 1 as one')
        await expect(
          adapter.knex.raw('select * from missing')
        ).rejects.toThrow()
        // The logged values are tested loosely:
        const [[success, sql], [failure]]: any[][] = info.mock.calls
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
        await adapter.knex.destroy()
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
    async function withPostgresAdapter(
      typeParsers: Record<number, (value: string) => unknown> | undefined,
      // `pg` comes without types, and its type parsers are tested loosely:
      callback: (types: any) => void
    ) {
      // @ts-expect-error `pg` comes without types.
      const { types } = (await import('pg')).default
      const originalParsers = typeIds.map((id: number) =>
        types.getTypeParser(id)
      )
      const adapter = createAdapter({
        knex: { client: 'postgresql', connection: {}, typeParsers }
      })
      expect(adapter.knex.client.driver.types).toBe(types)
      try {
        await callback(types)
      } finally {
        typeIds.forEach((id, index) =>
          types.setTypeParser(id, originalParsers[index])
        )
        await adapter.knex.destroy()
      }
    }

    it('installs the type parsers and derives their array parsers', async () => {
      await withPostgresAdapter(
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
      await withPostgresAdapter(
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
      await withPostgresAdapter(undefined, types => {
        expect(types.getTypeParser(NUMERIC)('1.5')).toBe('1.5')
      })
    })
  })

  describe('getRecordId()', () => {
    it('throws ModelValidation when id properties are missing', () => {
      createAdapter({ models: { Ingredient } })
      expect(() => getRecordId(Ingredient, {} as any)).toThrow(
        'The provided data for the Ingredient model is not valid'
      )
    })
  })

  describe('transact()', () => {
    it('preserves c.var.logger in app.logger inside transact()', async () => {
      const adapter = createAdapter({
        knex: createTestKnex(),
        models: { Ingredient }
      })
      const requestLogger = adapter.app.logger.child({ requestId: 'req-1' })
      let seenLogger: unknown
      const hono = new Hono<DitoEnv>()
      hono.use('*', async (c, next) => {
        c.set('logger', requestLogger)
        await next()
      })
      hono.route(
        '/',
        createApi({
          adapter,
          controllers: [
            defineController({
              path: 'items',
              authorize: true,
              actions: {
                post: {
                  transacted: true,
                  handler: () => {
                    seenLogger = adapter.app.logger
                    return { ok: true }
                  }
                }
              }
            })
          ]
        })
      )
      try {
        const response = await hono.request('/items', { method: 'POST' })
        expect(response.status).toBe(200)
        expect(seenLogger).toBe(requestLogger)
      } finally {
        await adapter.knex.destroy()
      }
    })
  })

  describe('application registration', () => {
    it('registers adapters on Application and initializes models via app.setup()', async () => {
      const initMain = vi.fn()
      const initLegacy = vi.fn()
      class MainItem extends Model {
        static initialize = initMain
      }
      class LegacyItem extends Model {
        static initialize = initLegacy
      }
      const main = createObjectionAdapter({ models: { MainItem } })
      const legacy = createObjectionAdapter({ models: { LegacyItem } })
      const app = new Application({
        config: { log: { silent: true } },
        adapters: { main, legacy }
      })
      expect(app.adapters.main).toBe(main)
      expect(app.adapters.legacy).toBe(legacy)
      expect(main.app).toBe(app)
      expect(legacy.app).toBe(app)
      expect(MainItem.app).toBe(app)
      expect(LegacyItem.app).toBe(app)
      await app.setup()
      expect(initMain).toHaveBeenCalledTimes(1)
      expect(initLegacy).toHaveBeenCalledTimes(1)
    })

    it('throws when used before registration or attached to two applications', () => {
      const adapter = createObjectionAdapter()
      expect(() => adapter.app).toThrow(
        'Unable to use the adapter before it is passed to an Application.'
      )
      new Application({
        config: { log: { silent: true } },
        adapters: { main: adapter }
      })
      expect(
        () =>
          new Application({
            config: { log: { silent: true } },
            adapters: { main: adapter }
          })
      ).toThrow('Unable to attach an adapter to more than one Application.')
    })
  })
})
