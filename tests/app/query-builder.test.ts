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

  static override scopes = {
    active: (query: any) => query.where('active', true)
  }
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

  static override scopes = {
    final: (query: any) => query.where('draft', false)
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

  static override scopes = {
    default: (query: any) => query.where('archived', false),
    final: (query: any) => query.where('published', true),
    hearty: (query: any) => query.where('servings', '>=', 4),
    // A scope that requests further scopes:
    finalHearty: (query: any) => query.withScope('final', 'hearty'),
    withSteps: (query: any) => query.withGraph('steps')
  }

  static override filters = {
    name: { filter: 'text' },
    search: { filter: 'text', properties: ['name', 'description'] },
    created: { filter: 'date-range', properties: ['createdAt'] },
    hearty: (query: any) => query.where('servings', '>=', 4)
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

  describe('scopes', () => {
    it('applies the default scope to normal find queries', async () => {
      await insertRecipes()
      expect(getNames(await Recipe.query())).toEqual([
        'Apple pie',
        'Banana bread',
        'Cherry tart'
      ])
    })

    it('skips the default scope for special selects', async () => {
      await insertRecipes()
      const { count } = (await Recipe.query()
        .count('* as count')
        .first()) as any
      expect(Number(count)).toBe(4)
    })

    it('ignores single scopes with ignoreScope()', async () => {
      await insertRecipes()
      const recipes = await Recipe.query()
        .withScope('final')
        .ignoreScope('default')
      expect(getNames(recipes)).toEqual([
        'Apple pie',
        'Banana bread',
        'Date loaf'
      ])
    })

    it('ignores all scopes with ignoreScope() without arguments', async () => {
      await insertRecipes()
      const recipes = await Recipe.query()
        .withScope('final')
        .ignoreScope()
        // Further scopes to ignore are irrelevant once all are ignored:
        .ignoreScope('hearty')
      expect(recipes).toHaveLength(4)
    })

    it('combines multiple scopes', async () => {
      await insertRecipes()
      const recipes = await Recipe.query().withScope('final', 'hearty')
      expect(getNames(recipes)).toEqual(['Apple pie'])
    })

    it('applies scopes requested by other scopes', async () => {
      await insertRecipes()
      const recipes = await Recipe.query()
        .allowScope('finalHearty')
        .withScope('finalHearty')
      expect(getNames(recipes)).toEqual(['Apple pie'])
    })

    it('rejects scopes that are not allowed', () => {
      expect(() =>
        Recipe.query().allowScope('final').withScope('hearty')
      ).toThrow(`Query scope 'hearty' is not allowed.`)
    })

    it('always allows the default scope and graph scope variants', () => {
      expect(() =>
        Recipe.query()
          .allowScope('^final', null)
          .withScope('default', '^final', null)
      ).not.toThrow()
    })

    it('skips the allowed scopes check when passing `false`', async () => {
      await insertRecipes()
      const recipes = await Recipe.query()
        .allowScope('final')
        .withScope('hearty', false)
      expect(getNames(recipes)).toEqual(['Apple pie', 'Cherry tart'])
    })

    it('clears the allowed scopes with clearAllowScope()', () => {
      expect(() =>
        Recipe.query().allowScope('final').clearAllowScope().withScope('hearty')
      ).not.toThrow()
    })

    it('checks allowed scopes in applyScope()', () => {
      expect(() =>
        Recipe.query().allowScope('final').applyScope('hearty')
      ).toThrow(`Query scope 'hearty' is not allowed.`)
    })

    it('applies scopes immediately with applyScope()', async () => {
      await insertRecipes()
      const query = Recipe.query().applyScope('hearty', null)
      expect(quoteIdentifiers(query.toKnexQuery().toQuery())).toMatch(
        /"servings" >= 4/
      )
      expect(getNames(await query)).toEqual(['Apple pie', 'Cherry tart'])
    })

    it('clears scopes from withScope() but keeps the default one', async () => {
      await insertRecipes()
      const recipes = await Recipe.query().withScope('hearty').clearWithScope()
      expect(recipes).toHaveLength(3)
    })

    it('keeps allowed filters and graph scopes when cloning', async () => {
      await insertRecipes()
      const query = Recipe.query().withScope('^final').allowFilter('name')
      const recipes = await query.clone()
      expect(getNames(recipes)).toEqual(['Apple pie', 'Banana bread'])
      expect(() => query.clone().applyFilter('search', 'pie')).toThrow(
        `Query filter 'search' is not allowed.`
      )
    })

    it('keeps non-graph scopes when cloning queries', async () => {
      await insertRecipes()
      const query = Recipe.query().withScope('hearty')
      expect(getNames(await query.clone())).toEqual([
        'Apple pie',
        'Cherry tart'
      ])
    })

    it('counts the total of ranges with non-graph scopes', async () => {
      await insertRecipes()
      const result = (await Recipe.query().find({
        scope: 'hearty',
        range: '0,0'
      })) as any
      expect(result.total).toBe(2)
    })

    it('ignores scopes that the model does not define', async () => {
      await insertRecipes()
      expect(await Recipe.query().withScope('unknown')).toHaveLength(3)
    })

    it('applies scopes that add graph expressions', async () => {
      const recipe = await Recipe.query().insertGraph({
        name: 'Apple pie',
        steps: [{ text: 'Bake' }]
      } as any)
      const result = await Recipe.query()
        .findById(recipe.id)
        .withScope('withSteps')
      expect(result!.steps.map(step => step.text)).toEqual(['Bake'])
    })
  })

  describe('graph scopes', () => {
    async function insertGraph() {
      await Recipe.query().insertGraph([
        {
          name: 'Apple pie',
          published: true,
          steps: [
            { text: 'Peel', position: 1 },
            { text: 'Taste', position: 2, draft: true }
          ]
        },
        {
          name: 'Cherry tart',
          published: false,
          steps: [{ text: 'Pit', position: 1 }]
        }
      ] as any)
    }

    function getSteps(recipes: Recipe[]) {
      return Object.fromEntries(
        recipes.map(recipe => [
          recipe.name,
          recipe.steps.map(step => step.text).sort()
        ])
      )
    }

    it('applies non-graph scopes to the root query only', async () => {
      await insertGraph()
      const recipes = await Recipe.query().withGraph('steps').withScope('final')
      expect(getSteps(recipes)).toEqual({ 'Apple pie': ['Peel', 'Taste'] })
    })

    it('applies graph scopes to all levels that define them', async () => {
      await insertGraph()
      const recipes = await Recipe.query()
        .withScope('^final')
        .withGraph('steps')
      expect(getSteps(recipes)).toEqual({ 'Apple pie': ['Peel'] })
    })

    it('applies graph scopes with the join algorithm', async () => {
      await insertGraph()
      const recipes = await Recipe.query()
        .withGraphJoined('steps')
        .withScope('^final')
      expect(getSteps(recipes)).toEqual({ 'Apple pie': ['Peel'] })
    })

    it('applies graph scopes through relation modifiers', async () => {
      await insertGraph()
      const recipes = await Recipe.query()
        .withGraph('steps(^final)')
        .withScope('final')
      expect(getSteps(recipes)).toEqual({ 'Apple pie': ['Peel'] })
    })

    it('applies scopes but no graphs to write queries', async () => {
      await insertGraph()
      const count = await Recipe.query()
        .withScope('^final')
        .withGraph('steps')
        .patch({ servings: 3 })
      expect(count).toBe(1)
    })

    it('rejects graph expressions with unknown relations', async () => {
      await expect(
        Recipe.query().withGraph('ingredients').withScope('^final')
      ).rejects.toThrow(`Invalid child expression: 'ingredients'`)
    })
  })

  describe('filters', () => {
    beforeEach(async () => {
      await Recipe.query().insert([
        {
          name: 'Apple pie',
          description: 'Sweet',
          servings: 8,
          createdAt: new Date('2026-01-10T00:00:00Z')
        },
        {
          name: 'Pineapple cake',
          description: 'Fruity apple-free cake',
          servings: 2,
          createdAt: new Date('2026-02-10T00:00:00Z')
        },
        {
          name: 'Plum crumble',
          description: null,
          servings: 4,
          createdAt: new Date('2026-03-10T00:00:00Z')
        }
      ])
    })

    it.each([
      [['apple'], ['Apple pie', 'Pineapple cake']],
      [['contains', 'APPLE'], ['Apple pie', 'Pineapple cake']],
      [[null, 'apple'], ['Apple pie', 'Pineapple cake']],
      [['', 'apple'], ['Apple pie', 'Pineapple cake']],
      [['starts-with', 'apple'], ['Apple pie']],
      [['ends-with', 'CAKE'], ['Pineapple cake']],
      [['equals', 'plum crumble'], ['Plum crumble']],
      [['unknown', 'apple'], ['Apple pie', 'Pineapple cake', 'Plum crumble']],
      [['contains', ''], ['Apple pie', 'Pineapple cake', 'Plum crumble']],
      // Without wildcards of its own:
      [['contains', '%'], []],
      [['contains', 'p_e'], []],
      [['starts-with', 'a%'], []]
    ])('applies text filter arguments %j', async (args, expected) => {
      const recipes = await Recipe.query().applyFilter('name', ...args)
      expect(getNames(recipes)).toEqual(expected)
    })

    it('matches any of multiple filter properties', async () => {
      const recipes = await Recipe.query().applyFilter('search', 'fruity')
      expect(getNames(recipes)).toEqual(['Pineapple cake'])
      const sweet = await Recipe.query().applyFilter('search', 'sweet')
      expect(getNames(sweet)).toEqual(['Apple pie'])
    })

    it.each([
      [
        ['2026-02-01T00:00:00Z', '2026-04-01T00:00:00Z'],
        ['Pineapple cake', 'Plum crumble']
      ],
      [['2026-02-01T00:00:00Z', null], ['Pineapple cake', 'Plum crumble']],
      [[null, '2026-02-01T00:00:00Z'], ['Apple pie']],
      [[null, null], ['Apple pie', 'Pineapple cake', 'Plum crumble']]
    ])('applies date-range filter arguments %j', async (args, expected) => {
      const recipes = await Recipe.query().applyFilter('created', ...args)
      expect(getNames(recipes)).toEqual(expected)
    })

    it('compares datetimes with dates in queries', async () => {
      const recipes = await Recipe.query().where(
        'createdAt',
        '>',
        new Date('2026-02-01T00:00:00Z')
      )
      expect(getNames(recipes)).toEqual(['Pineapple cake', 'Plum crumble'])
    })

    it('applies multiple filters with an object', async () => {
      const recipes = await Recipe.query().applyFilter({
        name: ['apple'],
        hearty: []
      })
      expect(getNames(recipes)).toEqual(['Apple pie'])
    })

    it('combines filters with other conditions using AND', async () => {
      const recipes = await Recipe.query()
        .where('servings', '<', 3)
        .applyFilter('search', 'apple')
      expect(getNames(recipes)).toEqual(['Pineapple cake'])
    })

    it('rejects filters that are not allowed', () => {
      expect(() =>
        Recipe.query().allowFilter('name').applyFilter('hearty')
      ).toThrow(`Query filter 'hearty' is not allowed.`)
    })

    it('rejects filters that are not defined', () => {
      expect(() => Recipe.query().applyFilter('spicy')).toThrow(
        `Query filter 'spicy' is not defined.`
      )
    })
  })

  describe('find()', () => {
    it('returns the query unchanged without parameters', () => {
      const query = Recipe.query()
      expect(query.find(null)).toBe(query)
    })

    it('applies scope parameters', async () => {
      await insertRecipes()
      const recipes = await Recipe.query().find({ scope: ['final', 'hearty'] })
      expect(getNames(recipes)).toEqual(['Apple pie'])
    })

    it('applies filter parameters with JSON arguments', async () => {
      await insertRecipes()
      const recipes = await Recipe.query().find({
        filter: 'name:"starts-with","b"'
      })
      expect(getNames(recipes)).toEqual(['Banana bread'])
    })

    it('applies multiple filter parameters in array notation', async () => {
      await insertRecipes()
      const recipes = await Recipe.query().find({
        'filter[]': ['name:"a"', 'hearty:']
      })
      expect(getNames(recipes)).toEqual(['Apple pie', 'Cherry tart'])
    })

    it('applies date-range filter parameters with null arguments', async () => {
      await Recipe.query().insert([
        { name: 'Apple pie', createdAt: new Date('2026-01-10T00:00:00Z') },
        { name: 'Plum crumble', createdAt: new Date('2026-03-10T00:00:00Z') }
      ])
      const recipes = await Recipe.query().find({
        filter: 'created:"2026-02-01T00:00:00Z",null'
      })
      expect(getNames(recipes)).toEqual(['Plum crumble'])
    })

    it('rejects malformed filter parameters', () => {
      expect(() => Recipe.query().find({ filter: 'name:"broken' })).toThrow(
        /^Invalid Query filter parameters: /
      )
      expect(() => Recipe.query().find({ filter: 'name' })).toThrow(
        /^Invalid Query filter parameters: /
      )
    })

    it('rejects filter parameters that are not defined or allowed', () => {
      expect(() => Recipe.query().find({ filter: 'spicy:' })).toThrow(
        `Query filter 'spicy' is not defined.`
      )
      expect(() =>
        Recipe.query().allowFilter('name').find({ filter: 'hearty:' })
      ).toThrow(`Query filter 'hearty' is not allowed.`)
    })

    it('rejects scope parameters that are not allowed', () => {
      expect(() =>
        Recipe.query().allowScope('final').find({ scope: 'hearty' })
      ).toThrow(`Query scope 'hearty' is not allowed.`)
    })

    it('rejects invalid date filter arguments as invalid', async () => {
      await expect(
        Recipe.query().find({ filter: 'created:"no date"' })
      ).rejects.toThrow(
        `The provided data for query filter 'created' is not valid`
      )
    })

    it('applies order parameters', async () => {
      await insertRecipes()
      const descending = await Recipe.query().find({ order: 'servings desc' })
      expect(descending.map(recipe => recipe.name)).toEqual([
        'Apple pie',
        'Cherry tart',
        'Banana bread'
      ])
      const ascending = await Recipe.query().find({ order: ['servings'] })
      expect(ascending.map(recipe => recipe.name)).toEqual([
        'Banana bread',
        'Cherry tart',
        'Apple pie'
      ])
    })

    it('orders null values as requested', async () => {
      await Recipe.query().insert([
        { name: 'Unknown', servings: null },
        { name: 'Small', servings: 1 }
      ])
      const first = await Recipe.query().find({
        order: 'servings asc first'
      })
      expect(first.map(recipe => recipe.name)).toEqual(['Unknown', 'Small'])
      const last = await Recipe.query().find({ order: 'servings asc last' })
      expect(last.map(recipe => recipe.name)).toEqual(['Small', 'Unknown'])
    })

    it('rejects invalid order directions', () => {
      expect(() => Recipe.query().find({ order: 'name up' })).toThrow(
        `Invalid order direction: 'up'.`
      )
    })

    it('rejects invalid nulls orders', () => {
      expect(() => Recipe.query().find({ order: 'name asc never' })).toThrow(
        `Invalid nulls order: 'never'.`
      )
    })

    it('ignores empty order and range parameters', async () => {
      await insertRecipes()
      expect(await Recipe.query().find({ order: '', range: '' })).toHaveLength(
        3
      )
    })

    it('paginates with range parameters', async () => {
      await insertRecipes()
      const result = (await Recipe.query().find({
        order: 'name',
        range: '1,2'
      })) as any
      expect(result.total).toBe(3)
      expect(result.results.map((recipe: Recipe) => recipe.name)).toEqual([
        'Banana bread',
        'Cherry tart'
      ])
    })

    it('accepts range parameters as arrays', async () => {
      await insertRecipes()
      const result = (await Recipe.query().find({ range: ['0', '0'] })) as any
      expect(result.results).toHaveLength(1)
    })

    it('rejects ranges that end before they start', () => {
      expect(() => Recipe.query().find({ range: '5,2' })).toThrow(
        'Invalid range: [5, 2].'
      )
    })

    it('rejects ranges that are not numbers', () => {
      expect(() => Recipe.query().find({ range: 'first,last' })).toThrow(
        /^Invalid range: /
      )
      expect(() => Recipe.query().find({ range: '5' })).toThrow(
        /^Invalid range: /
      )
    })

    it('applies limit and offset parameters', async () => {
      await insertRecipes()
      const recipes = await Recipe.query().find({
        order: 'name',
        limit: 1,
        offset: 1
      })
      expect(recipes.map(recipe => recipe.name)).toEqual(['Banana bread'])
    })

    it('rejects parameters that are not allowed', () => {
      expect(() =>
        Recipe.query().find({ limit: 1, order: 'name' }, ['limit'])
      ).toThrow(`Query parameter 'order' is not allowed.`)
      expect(() =>
        Recipe.query().find({ 'order[]': ['name'] }, { limit: true })
      ).toThrow(`Query parameter 'order[]' is not allowed.`)
    })

    it('rejects allowed parameters without a handler', () => {
      expect(() => Recipe.query().find({ spicy: 'yes' }, ['spicy'])).toThrow(
        `Invalid query parameter 'spicy' in 'spicy=yes'.`
      )
    })
  })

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
          // Published, as `^final` also applies to the root query.
          published: true,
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

      it('applies graph scopes to both', async () => {
        const recipe = await insertRecipeWithCookAndSteps()
        for (const createQuery of [
          () =>
            Recipe.query()
              .findById(recipe.id)
              .withGraphJoined('cook')
              .withGraphFetched('steps'),
          () =>
            Recipe.query()
              .findById(recipe.id)
              .withGraphFetched('steps')
              .withGraphJoined('cook')
        ]) {
          const result = await createQuery().withScope('^final')
          expect(result!.cook!.name).toBe('Ada')
          expect(result!.steps.map(step => step.text)).toEqual(['Bake'])
        }
      })

      it('applies graph scopes to joined relations', async () => {
        await insertRecipeWithCookAndSteps()
        // The fetched relation comes last, so the joined relation's child
        // queries need to be detected as such for the scope to apply.
        // NOTE: `findById()` would limit the joined rows to one.
        const [result] = await Recipe.query()
          .withGraphJoined('steps')
          .withGraphFetched('cook')
          .withScope('^final')
        expect(result.cook!.name).toBe('Ada')
        expect(result.steps.map(step => step.text)).toEqual(['Bake'])
      })

      it('applies graph scopes to nested relations', async () => {
        const recipe = await insertRecipeWithCookAndSteps()
        await Recipe.query().insertGraph({
          name: 'Banana bread',
          published: true,
          cookId: recipe.cookId,
          steps: [{ text: 'Mash' }, { text: 'Slice', draft: true }]
        } as any)
        const [result] = await Recipe.query()
          .where('Recipe.id', recipe.id)
          .withGraphJoined('steps')
          .withGraphFetched('cook.recipes(orderById).steps')
          .withScope('^final')
          .modifiers({ orderById: (query: any) => query.orderBy('id') })
        expect(result.steps.map(step => step.text)).toEqual(['Bake'])
        expect(
          result.cook!.recipes.map(recipe =>
            recipe.steps.map(step => step.text)
          )
        ).toEqual([['Bake'], ['Mash']])
      })

      it('keeps the algorithms of relations merged without one', async () => {
        await insertRecipeWithCookAndSteps()
        const createQuery = () =>
          Recipe.query()
            .withGraphJoined('steps')
            .withGraphFetched('cook')
            // `withSteps` merges `steps` without specifying an algorithm.
            .withScope('withSteps')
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
        const result = await query.clone().withScope('^final')
        expect(result!.cook!.name).toBe('Ada')
        expect(result!.steps.map(step => step.text)).toEqual(['Bake'])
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
      expect(names).toEqual(['Apple pie', 'Banana bread', 'Cherry tart'])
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
      expect(await Recipe.query().where('cookId', cook.id)).toHaveLength(3)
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

    it('fetches saved rows regardless of the default scope', async () => {
      const [recipe] = await Recipe.query().insertAndFetch([
        { name: 'Apple pie', archived: true }
      ])
      const { id } = recipe
      const getServings = (models: Recipe | Recipe[]) =>
        [models].flat().map(({ servings }) => servings)
      expect(
        getServings(await Recipe.query().upsertAndFetch({ id, servings: 1 }))
      ).toEqual([1])
      expect(
        getServings(await Recipe.query().patchAndFetch([{ id, servings: 2 }]))
      ).toEqual([2])
      expect(
        getServings(
          await Recipe.query().updateAndFetch([
            { id, name: 'Apple tart', servings: 3, archived: true }
          ])
        )
      ).toEqual([3])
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

    it('upserts graphs of models with a default scope', async () => {
      const [apple] = await insertRecipes()
      const patched = await Recipe.query().patchAndFetch([
        { id: apple.id, servings: 1 }
      ])
      expect(patched.map((recipe: Recipe) => recipe.servings)).toEqual([1])
    })

    it('refetches upserted graphs with the default scope', async () => {
      const [ada] = await insertCooks()
      const recipes = await insertRecipes()
      // `recipes` isn't an owner relation, so its models are related:
      const upserted = await Cook.query().upsertGraphAndFetch({
        id: ada.id,
        recipes: recipes.map(({ id }) => ({ id }))
      })
      // The archived recipe is related, but filtered out by the default scope:
      expect(getNames(upserted.recipes)).toEqual([
        'Apple pie',
        'Banana bread',
        'Cherry tart'
      ])
    })
  })

  describe('mixin()', () => {
    it('exposes query methods on the target', async () => {
      await insertRecipes()
      const recipes = await Recipe.withScope('hearty')
      expect(getNames(recipes)).toEqual(['Apple pie', 'Cherry tart'])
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
