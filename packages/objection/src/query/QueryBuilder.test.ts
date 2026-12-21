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
      name: { type: 'string' },
      secret: { type: 'string' }
    }
  }

  new Application({
    config: { log: { silent: true } },
    adapters: {
      main: createObjectionAdapter({
        knex: { client: 'sqlite3', useNullAsDefault: true },
        models: { Ingredient }
      })
    }
  })

  it('preserves omits across clone() and omits range() results', async () => {
    const query = Ingredient.query().omit('secret')
    const single = await query
      .clone()
      .first()
      .resolve(
        Ingredient.fromJson(
          { name: 'a', secret: 'x' },
          { skipValidation: true }
        )
      )
    expect(single!.toJSON()).toEqual({ name: 'a' })

    const page = (await query.clone().resolve({
      results: [
        Ingredient.fromJson(
          { name: 'b', secret: 'y' },
          { skipValidation: true }
        )
      ],
      total: 1
    })) as unknown as { results: Ingredient[]; total: number }
    expect(page.total).toBe(1)
    expect(page.results[0].toJSON()).toEqual({ name: 'b' })

    expect(await query.clone().first().resolve(undefined)).toBeUndefined()
    expect(await query.clone().delete().resolve(3)).toBe(3)
  })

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
