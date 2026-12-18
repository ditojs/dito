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
