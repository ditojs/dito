import { Application } from '@ditojs/app'
import { createObjectionAdapter } from '../ObjectionAdapter.ts'
import { Model } from '../models/Model.ts'
import type { QueryBuilder } from './QueryBuilder.ts'

class Item extends Model {}

describe('QueryBuilder: chainable configuration methods', () => {
  it('returns the query builder from omit()', () => {
    const query = Item.query()
    expect(query.omit('name')).toBe(query)
  })

  it('returns the query builder from allowScope()', () => {
    const query = Item.query()
    expect(query.allowScope('published')).toBe(query)
  })

  it('returns the query builder from clearAllowScope()', () => {
    const query = Item.query()
    expect(query.clearAllowScope()).toBe(query)
  })

  it('returns the query builder from allowFilter()', () => {
    const query = Item.query()
    expect(query.allowFilter('text')).toBe(query)
  })
})

describe('QueryBuilder: child queries', () => {
  class Recipe extends Model {
    static scopes = {
      quick: (query: QueryBuilder) => query.where('minutes', '<', 30)
    }
  }

  it('inherits the allowed scopes of a parent of the same model', () => {
    const parent = Recipe.query().allowScope('quick')
    const child = Recipe.query().childQueryOf(parent)
    expect(() => child.withScope('quick')).not.toThrow()
    expect(() => child.withScope('vegan')).toThrow(
      `Query scope 'vegan' is not allowed.`
    )
  })

  it('does not allow scopes with the names of object methods', () => {
    const query = Recipe.query().allowScope('quick')
    expect(() => query.withScope('toString')).toThrow(
      `Query scope 'toString' is not allowed.`
    )
  })

  it('does not share the allowed scopes with the parent', () => {
    const parent = Recipe.query().allowScope('quick')
    const child = Recipe.query().childQueryOf(parent).allowScope('vegan')
    expect(() => child.withScope('vegan')).not.toThrow()
    expect(() => parent.withScope('vegan')).toThrow(
      `Query scope 'vegan' is not allowed.`
    )
  })

  it('allows all scopes when the parent allows all', () => {
    const parent = Recipe.query()
    const child = Recipe.query().childQueryOf(parent)
    expect(() => child.withScope('vegan')).not.toThrow()
  })
})

describe('QueryBuilder: write queries in other databases', () => {
  class Ingredient extends Model {
    static properties = {
      name: { type: 'string' }
    }
  }

  createObjectionAdapter(
    new Application({ config: { log: { silent: true } } }),
    {
      knex: { client: 'sqlite3', useNullAsDefault: true },
      models: { Ingredient }
    }
  )

  it('truncates without PostgreSQL specific options', () => {
    // Outside of PostgreSQL, `truncate()` returns the query builder itself:
    const query = Ingredient.query().truncate({
      restart: true,
      cascade: true
    }) as QueryBuilder
    const { sql } = query.toKnexQuery().toSQL()
    expect(sql).toBe('delete from `Ingredient`')
  })

  it('inserts arrays of models with insert() and insertAndFetch()', () => {
    const data = [{ name: 'Flour' }, { name: 'Sugar' }]
    const insert = Ingredient.query().insert(data)
    const insertAndFetch = Ingredient.query().insertAndFetch(data)
    expect(insert.has('insert')).toBe(true)
    expect(insert.has('insertGraph')).toBe(false)
    expect(insertAndFetch.has('insertAndFetch')).toBe(true)
    expect(insertAndFetch.has('insertGraphAndFetch')).toBe(false)
  })
})
