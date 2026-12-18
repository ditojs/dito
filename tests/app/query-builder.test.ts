import type { ModelProperties } from '@ditojs/objection'
import { Model, QueryBuilder, TimestampedModel } from '@ditojs/objection'
import { knex, type Knex } from 'knex'
import {
  createTestApp,
  createTestDatabase,
  destroyTestApp
} from './setup.js'
import { createTestKnex, isSQLiteTest } from '../utils/test-knex.js'

class Cook extends Model {
  declare id: number
  declare name: string
  declare active: boolean
  declare recipes: Recipe[]

  static override properties: ModelProperties = {
    name: { type: 'string', required: true },
    active: { type: 'boolean', default: true }
  }

  static override relations = {
    recipes: {
      relation: 'hasMany',
      from: 'Cook.id',
      to: 'Recipe.cookId'
    }
  } as any
}

class Step extends Model {
  declare id: number
  declare text: string
  declare position: number
  declare draft: boolean
  declare recipeId: number

  static override properties: ModelProperties = {
    text: { type: 'string', required: true },
    position: { type: 'integer' },
    draft: { type: 'boolean', default: false },
    recipeId: { type: 'integer', foreign: true, nullable: true }
  }
}

class Recipe extends Model {
  declare id: number
  declare name: string
  declare description: string | null
  declare servings: number | null
  declare published: boolean
  declare archived: boolean
  declare createdAt: Date | null
  declare details: object | null
  declare cookId: number | null
  declare cook: Cook | null
  declare steps: Step[]

  static override properties: ModelProperties = {
    name: { type: 'string', required: true },
    description: { type: 'string', nullable: true },
    servings: { type: 'integer', nullable: true },
    published: { type: 'boolean', default: false },
    archived: { type: 'boolean', default: false },
    createdAt: { type: 'datetime', nullable: true },
    details: { type: 'object', nullable: true }
  }

  static override relations = {
    cook: {
      relation: 'belongsTo',
      from: 'Recipe.cookId',
      to: 'Cook.id',
      nullable: true
    },
    steps: {
      relation: 'hasMany',
      from: 'Recipe.id',
      to: 'Step.recipeId',
      owner: true
    }
  } as any
}

// The write hooks that ran on notes, in their order:
const noteHooks: string[] = []

class Note extends TimestampedModel {
  declare id: number
  declare title: string
  declare pinned: boolean
  declare createdAt: Date
  declare updatedAt: Date

  static override properties: ModelProperties = {
    title: { type: 'string', required: true },
    pinned: { type: 'boolean', default: false }
  }

  static override hooks = {
    'before:insert'() {
      noteHooks.push('insert')
    },

    'before:update'() {
      noteHooks.push('update')
    },

    'after:insert'({ inputItems }: any) {
      throwForFailingNotes(inputItems)
    },

    'after:update'({ inputItems }: any) {
      throwForFailingNotes(inputItems)
    }
  } as any
}

function throwForFailingNotes(notes: Note[]) {
  if (notes.some(note => note.title === 'Fail')) {
    throw new Error('Unable to save failing note.')
  }
}

describe('QueryBuilder', () => {
  const app = createTestApp({ models: { Cook, Step, Recipe, Note } })

  beforeAll(async () => {
    await createTestDatabase(app)
    await app.setup()
  })

  afterAll(async () => {
    await destroyTestApp(app)
  })

  afterEach(async () => {
    for (const table of ['Step', 'Recipe', 'Cook', 'Note']) {
      await app.adapter.knex(table).del()
    }
    noteHooks.length = 0
  })

  function getNames(models: { name: string }[]) {
    return models.map(model => model.name).sort()
  }

  // Quotes identifiers like PostgreSQL, as SQLite quotes them with backticks.
  function quoteIdentifiers(sql: string) {
    return sql.replaceAll('`', '"')
  }

  async function insertRecipes() {
    return Recipe.query().insert([
      { name: 'Apple pie', servings: 8, published: true },
      { name: 'Banana bread', servings: 2, published: true },
      { name: 'Cherry tart', servings: 6, published: false },
      { name: 'Date loaf', servings: 4, published: true, archived: true }
    ])
  }

  describe('graph loading', () => {
    it('rejects unsupported graph algorithms', () => {
      expect(() =>
        // @ts-expect-error -- Unsupported algorithms are the point here.
        Recipe.query().withGraph('steps', { algorithm: 'magic' })
      ).toThrow(`Graph algorithm 'magic' is unsupported.`)
    })

    it('keeps the last used algorithm for merged expressions', async () => {
      const recipe = await Recipe.query().insertGraph({
        name: 'Apple pie',
        cook: { name: 'Ada' },
        steps: [{ text: 'Bake' }]
      } as any)
      const createQuery = () =>
        Recipe.query()
          .findById(recipe.id)
          .withGraphJoined('cook')
          .withGraph('steps')
      const result = await createQuery()
      expect(result!.cook!.name).toBe('Ada')
      expect(result!.steps).toHaveLength(1)
      // The table metadata for `toKnexQuery()` is only there after execution:
      expect(
        quoteIdentifiers(createQuery().toKnexQuery().toQuery())
      ).toMatch(/left join "Step"/)
    })

    describe('mixing joined and fetched relations', () => {
      async function insertRecipeWithCookAndSteps() {
        return Recipe.query().insertGraph({
          name: 'Apple pie',
          cook: { name: 'Ada' },
          steps: [{ text: 'Bake' }, { text: 'Taste', draft: true }]
        } as any)
      }

      it('loads joined and then fetched relations', async () => {
        const recipe = await insertRecipeWithCookAndSteps()
        const result = await Recipe.query()
          .findById(recipe.id)
          .withGraphJoined('cook')
          .withGraphFetched('steps')
        expect(result!.cook!.name).toBe('Ada')
        expect(result!.steps).toHaveLength(2)
      })

      it('loads fetched and then joined relations', async () => {
        const recipe = await insertRecipeWithCookAndSteps()
        const result = await Recipe.query()
          .findById(recipe.id)
          .withGraphFetched('steps')
          .withGraphJoined('cook')
        expect(result!.cook!.name).toBe('Ada')
        expect(result!.steps).toHaveLength(2)
      })

      it('keeps the algorithms of relations merged without one', async () => {
        await insertRecipeWithCookAndSteps()
        const createQuery = () =>
          Recipe.query()
            .withGraphJoined('steps')
            .withGraphFetched('cook')
            // Merges `steps` without specifying an algorithm.
            .withGraph('[steps, cook.recipes]')
        const [result] = await createQuery()
        expect(result.steps).toHaveLength(2)
        expect(result.cook!.recipes).toHaveLength(1)
        const sql = quoteIdentifiers(createQuery().toKnexQuery().toQuery())
        expect(sql).toMatch(/left join "Step"/)
        expect(sql).not.toMatch(/join "Cook"/)
      })

      it('keeps the algorithms of relations in clones', async () => {
        const recipe = await insertRecipeWithCookAndSteps()
        const query = Recipe.query()
          .findById(recipe.id)
          .withGraphJoined('cook')
          .withGraphFetched('steps')
        const result = await query.clone()
        expect(result!.cook!.name).toBe('Ada')
        expect(result!.steps).toHaveLength(2)
      })

      it('forgets the algorithms of cleared relations', async () => {
        const recipe = await insertRecipeWithCookAndSteps()
        const createQuery = () =>
          Recipe.query()
            .findById(recipe.id)
            .withGraphJoined('cook')
            .clearWithGraph()
            .withGraphFetched('steps')
            .withGraph('cook')
        const result = await createQuery()
        expect(result!.cook!.name).toBe('Ada')
        expect(result!.steps).toHaveLength(2)
        expect(createQuery().toKnexQuery().toQuery()).not.toMatch(/join/)
      })
    })

    it('loads root properties by data path', async () => {
      await insertRecipes()
      const recipes = await Recipe.query().loadDataPath('name').orderBy('name')
      expect(recipes[0].toJSON()).toEqual({ name: 'Apple pie' })
    })

    it('loads relations by data path', async () => {
      await Recipe.query().insertGraph({
        name: 'Apple pie',
        steps: [{ text: 'Bake' }]
      } as any)
      const [recipe] = await Recipe.query().loadDataPath('steps/*/text')
      expect(recipe.steps.map(step => step.text)).toEqual(['Bake'])
    })

    it('loads JSON properties along with nested data paths', async () => {
      await Recipe.query().insert({
        name: 'Apple pie',
        details: { oven: { temperature: 180 } }
      })
      const [recipe] = await Recipe.query().loadDataPath(
        'details/oven/temperature'
      )
      expect(recipe.details).toEqual({ oven: { temperature: 180 } })
    })

    it('rejects data paths that cannot be loaded fully', () => {
      expect(() => Recipe.query().loadDataPath('name/first')).toThrow(
        `Unable to load full data-path 'name/first' (Unmatched: 'first').`
      )
    })
  })

  describe('result handling', () => {
    it('omits properties from the JSON of the results', async () => {
      await insertRecipes()
      const recipe = await Recipe.query()
        .omit('servings', 'published')
        .findOne('name', 'Apple pie')
      expect(recipe!.servings).toBe(8)
      expect(recipe!.toJSON()).not.toHaveProperty('servings')
      expect(recipe!.toJSON()).not.toHaveProperty('published')
      expect(recipe!.toJSON()).toHaveProperty('name')
    })

    it('plucks values from arrays and single results', async () => {
      await insertRecipes()
      const names = await Recipe.query().orderBy('name').pluck('name')
      expect(names).toEqual([
        'Apple pie',
        'Banana bread',
        'Cherry tart',
        'Date loaf'
      ])
      const name = await Recipe.query().orderBy('name').first().pluck('name')
      expect(name).toBe('Apple pie')
      const missing = await Recipe.query()
        .findOne('name', 'Nothing')
        .pluck('name')
      expect(missing).toBeUndefined()
    })

    it('expands model properties to unambiguous column references', () => {
      const { sql } = Recipe.query()
        .select('name AS title', 'unknown')
        .where({ servings: 2 })
        .orderBy('name')
        .toSQL()
      expect(quoteIdentifiers(sql)).toBe(
        'select "Recipe"."name" as "title", "unknown" from "Recipe" ' +
        'where "Recipe"."servings" = ? order by "Recipe"."name" asc'
      )
    })

    it('selects with raw expressions', async () => {
      await insertRecipes()
      const recipe = await Recipe.query()
        .selectRaw('?? * 2 as double', ['servings'])
        .findOne('name', 'Banana bread')
      expect((recipe as any).double).toBe(4)
    })

    it('detects normal and special selects', () => {
      expect(Recipe.query().select('name').hasNormalSelects()).toBe(true)
      expect(Recipe.query().count().hasSpecialSelects()).toBe(true)
      expect(Recipe.query().select('name').hasSpecialSelects()).toBe(false)
    })
  })

  describe('write operations', () => {
    it('rejects pagination in deletes and unrelates', async () => {
      await insertRecipes()
      const cook = await Cook.query().insert({ name: 'Ada' })
      await Recipe.query().patch({ cookId: cook.id })
      const message = (name: string) =>
        `Unsupported '${name}' in deletes and unrelates.`
      await expect(Recipe.query().delete().offset(1)).rejects.toThrow(
        message('offset')
      )
      await expect(Recipe.query().delete().range(0, 1)).rejects.toThrow(
        message('range')
      )
      await expect(
        cook.$relatedQuery('recipes').unrelate().limit(1)
      ).rejects.toThrow(message('limit'))
      expect(await Recipe.query().where('cookId', cook.id)).toHaveLength(4)
    })

    it('restarts identities when truncating', async () => {
      await insertRecipes()
      await Recipe.query().truncate()
      const recipe = await Recipe.query().insert({ name: 'Fresh' })
      expect(recipe.id).toBe(1)
    })

    it('keeps identities when truncating without restart', async context => {
      context.skip(isSQLiteTest, 'SQLite always restarts identities')
      await Recipe.query().insert({ name: 'Old' })
      await Recipe.query().truncate({ restart: false, cascade: true })
      const recipe = await Recipe.query().insert({ name: 'Fresh' })
      expect(recipe.id).toBeGreaterThan(1)
    })

    async function insertNote() {
      const note = await Note.query().insert({
        title: 'Shopping',
        pinned: true
      })
      noteHooks.length = 0
      return note
    }

    it('patches existing rows by id with upsert()', async () => {
      const note = await insertNote()
      const result = await Note.query().upsert({
        id: note.id,
        title: 'Groceries'
      })
      expect(result).toBeInstanceOf(Note)
      expect(result.title).toBe('Groceries')
      const notes = await Note.query()
      expect(notes).toHaveLength(1)
      expect(notes[0].title).toBe('Groceries')
      expect(notes[0].pinned).toBe(true)
      expect(notes[0].createdAt).toEqual(note.createdAt)
      expect(noteHooks).toEqual(['update'])
    })

    it('inserts models without ids with upsert()', async () => {
      const note = await insertNote()
      await Note.query().upsert([
        { id: note.id, title: 'Groceries' },
        { title: 'Books' }
      ])
      const notes = await Note.query().orderBy('id')
      expect(notes.map(({ title }) => title)).toEqual(['Groceries', 'Books'])
      expect(noteHooks).toEqual(['insert', 'update'])
    })

    it('rolls back upsert() when saving fails', async () => {
      const note = await insertNote()
      await expect(
        Note.query().upsert([
          { id: note.id, title: 'Groceries' },
          { title: 'Fail' }
        ])
      ).rejects.toThrow('Unable to save failing note.')
      const notes = await Note.query()
      expect(notes.map(({ title }) => title)).toEqual(['Shopping'])
    })

    it('runs transacted queries on the knex passed to query()', async () => {
      // A separate database, with only the table that the query needs:
      const other = knex(createTestKnex() as Knex.Config)
      try {
        await other.schema.createTable('Note', table => {
          table.increments('id').primary()
          table.text('title')
          table.boolean('pinned')
          table.timestamp('createdAt')
          table.timestamp('updatedAt')
        })
        await Note.query(other).upsert([
          { title: 'Groceries' },
          { title: 'Books' }
        ])
        const titles = await other('Note').orderBy('id').pluck('title')
        expect(titles).toEqual(['Groceries', 'Books'])
        expect(await Note.query()).toHaveLength(0)
      } finally {
        await other.destroy()
      }
    })

    it('patches existing rows and fetches them with upsertAndFetch()', async () => {
      const note = await insertNote()
      const result = await Note.query().upsertAndFetch({
        id: note.id,
        title: 'Groceries'
      })
      expect(result).toBeInstanceOf(Note)
      expect(result.title).toBe('Groceries')
      expect(result.pinned).toBe(true)
      expect(result.createdAt).toEqual(note.createdAt)
      expect(noteHooks).toEqual(['update'])
      expect(await Note.query()).toHaveLength(1)
    })

    it('rolls back upsertAndFetch() when saving fails', async () => {
      const note = await insertNote()
      await expect(
        Note.query().upsertAndFetch([
          { id: note.id, title: 'Groceries' },
          { title: 'Fail' }
        ])
      ).rejects.toThrow('Unable to save failing note.')
      const notes = await Note.query()
      expect(notes.map(({ title }) => title)).toEqual(['Shopping'])
    })

    it('patches and updates by id', async () => {
      const recipe = await Recipe.query().insert({ name: 'Apple pie' })
      await Recipe.query().patchById(recipe.id, { servings: 2 })
      expect((await Recipe.query().findById(recipe.id))!.servings).toBe(2)
      await expect(
        Recipe.query().updateById(recipe.id, { servings: 3 })
      ).rejects.toThrow(/not valid/)
      await Recipe.query().updateById(recipe.id, { name: 'Apple tart' })
      const updated = await Recipe.query().findById(recipe.id)
      expect(updated!.name).toBe('Apple tart')
    })

    it('reports the id when patching or updating by id finds nothing', async () => {
      // Objection's `patchById()` / `updateById()` go through dito's
      // `findById()`, which remembers the id for the not found error:
      await expect(
        Recipe.query().patchById(999, { servings: 2 }).throwIfNotFound()
      ).rejects.toThrow(`'Recipe' model with id 999 not found`)
      await expect(
        Recipe.query().updateById(999, { name: 'Apple tart' }).throwIfNotFound()
      ).rejects.toThrow(`'Recipe' model with id 999 not found`)
    })

    it('rejects undefined ids when patching or updating by id', async () => {
      await Recipe.query().insert({ name: 'Apple pie' })
      await expect(
        Recipe.query().patchById(undefined as any, { servings: 2 })
      ).rejects.toThrow('undefined was passed to patchById')
      await expect(
        Recipe.query().updateById(undefined as any, { name: 'Apple tart' })
      ).rejects.toThrow('undefined was passed to updateById')
      expect((await Recipe.query().first())!.servings).toBeNull()
    })

    it('patches and updates by id and fetches the result', async () => {
      const recipe = await Recipe.query().insert({ name: 'Apple pie' })
      const patched = await Recipe.query().patchAndFetchById(recipe.id, {
        servings: 2
      })
      expect(patched.servings).toBe(2)
      const updated = await Recipe.query().updateAndFetchById(recipe.id, {
        name: 'Apple tart'
      })
      expect(updated.name).toBe('Apple tart')
    })

    it('deletes by id', async () => {
      const [apple] = await insertRecipes()
      expect(await Recipe.query().deleteById(apple.id)).toBe(1)
      expect(await Recipe.query().findById(apple.id)).toBeUndefined()
    })

    it('reports models that are not found', async () => {
      await expect(
        Recipe.query().findOne({ id: 1234 }).throwIfNotFound()
      ).rejects.toThrow(`'Recipe' model not found`)
    })

    it('reports the id of models that are not found', async () => {
      await expect(
        Recipe.query().findById(1234).throwIfNotFound()
      ).rejects.toThrow(`'Recipe' model with id 1234 not found`)
      await expect(
        Recipe.query().deleteById(1234).throwIfNotFound()
      ).rejects.toThrow(`'Recipe' model with id 1234 not found`)
    })

    async function insertCooks() {
      return Cook.query().insert([{ name: 'Ada' }, { name: 'Grace' }])
    }

    it('patches and updates arrays of models', async () => {
      const [ada, grace] = await insertCooks()
      const patched = await Cook.query().patchAndFetch([
        { id: ada.id, active: false },
        { id: grace.id, name: 'Grace H.' }
      ])
      expect(patched.map((cook: Cook) => [cook.name, cook.active])).toEqual([
        ['Ada', false],
        ['Grace H.', true]
      ])
      const updated = await Cook.query().updateAndFetch([
        { id: ada.id, name: 'Ada L.' }
      ])
      expect(updated[0].name).toBe('Ada L.')
    })

    it('rejects models without ids in array patchAndFetch() and updateAndFetch()', async () => {
      const [ada] = await insertCooks()
      const data = [{ id: ada.id, active: false }, { name: 'Edsger' }]
      expect(() => Cook.query().patchAndFetch(data)).toThrow(
        'Unable to patch models without ids.'
      )
      expect(() => Cook.query().updateAndFetch(data)).toThrow(
        'Unable to update models without ids.'
      )
      const cooks = await Cook.query()
      expect(cooks).toHaveLength(2)
      expect(cooks.every(cook => cook.active)).toBe(true)
    })

    it('saves arrays of models in one transaction', async context => {
      context.skip(isSQLiteTest, 'SQLite has no integer range to exceed')
      const [apple, banana] = await insertRecipes()
      // The second value is out of the range of the column:
      await expect(
        Recipe.query().patchAndFetch([
          { id: apple.id, servings: 1 },
          { id: banana.id, servings: 2 ** 40 }
        ])
      ).rejects.toThrow()
      expect((await Recipe.query().findById(apple.id))!.servings).toBe(8)
    })

    it('leaves relations alone in array insert() and insertAndFetch()', async () => {
      // Client data, which the model types don't describe.
      const data: any[] = [
        { name: 'Ada', recipes: [{ name: 'Apple pie' }] },
        { name: 'Grace', recipes: [{ name: 'Banana bread' }] }
      ]
      await Cook.query().insert(data)
      const cooks = await Cook.query().insertAndFetch(data)
      expect(cooks.map(cook => cook.name)).toEqual(['Ada', 'Grace'])
      expect(await Cook.query()).toHaveLength(4)
      expect(await Recipe.query()).toHaveLength(0)
    })

    it('runs queries that wrap themselves in transactions more than once', async () => {
      const [ada, grace] = await insertCooks()
      const patch = Cook.query().patchAndFetch([
        { id: ada.id, active: false },
        { id: grace.id, active: false }
      ])
      expect(await patch).toHaveLength(2)
      expect(await patch).toHaveLength(2)
      const upsert = Cook.query().upsert({ id: ada.id, name: 'Ada' })
      await upsert
      await Cook.query().deleteById(ada.id)
      // The same query now inserts the missing row:
      await upsert
      const cooks = await Cook.query().where('name', 'Ada')
      expect(cooks.map(cook => cook.id)).toEqual([ada.id])
    })

    it('leaves relations alone in array patchAndFetch() and updateAndFetch()', async () => {
      const [ada] = await insertCooks()
      const apple = await Recipe.query().insert({
        name: 'Apple pie',
        cookId: ada.id
      })
      // Client data, which the model types don't describe.
      const data: any = [
        {
          id: ada.id,
          name: 'Ada L.',
          recipes: [
            {
              id: apple.id,
              name: 'Apple tart',
              steps: [{ text: 'Peel apples' }]
            }
          ]
        }
      ]
      await Cook.query().patchAndFetch(data)
      await Cook.query().updateAndFetch(data)
      const cooks = await Cook.query().orderBy('id')
      expect(cooks.map((cook: Cook) => cook.name)).toEqual(['Ada L.', 'Grace'])
      expect((await Recipe.query()).map(recipe => recipe.name)).toEqual([
        'Apple pie'
      ])
      expect(await Step.query()).toHaveLength(0)
    })

    it('patches single models with patchAndFetch()', async () => {
      const [apple] = await insertRecipes()
      const patched = await apple.$query().patchAndFetch({ servings: 1 })
      expect(patched.servings).toBe(1)
      const updated = await apple
        .$query()
        .updateAndFetch({ name: 'Apple tart' })
      expect(updated.name).toBe('Apple tart')
    })

    it('inserts and updates roots but no relations in upsertAndFetch()', async () => {
      const [ada] = await insertCooks()
      // Client data, which the model types don't describe.
      const data: any = [
        { id: ada.id, name: 'Ada', active: false },
        { name: 'Edsger', recipes: [{ name: 'Apple pie' }] }
      ]
      const result = await Cook.query().upsertAndFetch(data)
      expect(result.map((cook: Cook) => [cook.name, cook.active])).toEqual([
        ['Ada', false],
        ['Edsger', true]
      ])
      expect(await Cook.query()).toHaveLength(3)
      expect(await Recipe.query()).toHaveLength(0)
    })
  })

  describe('mixin()', () => {
    it('exposes query methods on the target', async () => {
      await insertRecipes()
      const recipes = await Recipe.find({ where: { servings: { gte: 4 } } })
      expect(getNames(recipes)).toEqual([
        'Apple pie',
        'Cherry tart',
        'Date loaf'
      ])
    })

    it('warns about methods that already exist on the target', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const target = { find() {} }
      try {
        QueryBuilder.mixin(target)
        expect(warn).toHaveBeenCalledWith(
          `There is already a property named 'find' on '[object Object]'`
        )
        expect(Object.keys(target)).toEqual(['find'])
      } finally {
        warn.mockRestore()
      }
    })
  })
})
