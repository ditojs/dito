import { Application, ValidationError } from '@ditojs/app'
import { createObjectionAdapter } from '../../ObjectionAdapter.ts'
import { ModelError } from '../../errors/index.ts'
import {
  Model,
  type ModelClass,
  type ModelHooks,
  type ModelRelations,
  type ModelScopes
} from '../Model.ts'
import type { QueryBuilder } from '../../query/QueryBuilder.ts'
import type { PlainObject, SchemaObject } from '../../types.ts'

// Uses the PostgreSQL dialect without a connection, to compile queries to SQL.
function createAdapter(models: Record<string, ModelClass>) {
  return createObjectionAdapter(
    new Application({ config: { log: { silent: true } } }),
    { knex: { client: 'pg' }, models }
  )
}

function toSQL(query: QueryBuilder) {
  const { sql, bindings } = query.toKnexQuery().toSQL().toNative()
  return { sql, bindings }
}

describe('definition.scopes', () => {
  class Item extends Model {
    static properties = {
      title: { type: 'string' },
      year: { type: 'integer' },
      archived: { type: 'boolean' }
    }

    static scopes: PlainObject = {
      default: (query: QueryBuilder) => query.where('archived', false),
      recent: (query: QueryBuilder) => query.where('year', '>', 2000),
      // Object scopes are applied as find-filters:
      ordered: { order: 'title desc' }
    }
  }

  class Book extends Item {
    static scopes: ModelScopes = {
      // Extend the inherited scope by applying it first.
      default: (
        query: QueryBuilder,
        applyParentScope: (query: QueryBuilder) => QueryBuilder
      ) => applyParentScope(query).whereNotNull('title'),
      // Override the inherited scope without applying it.
      recent: (query: QueryBuilder) => query.where('year', '>', 2020)
    }
  }

  class Pamphlet extends Model {
    static properties = {
      title: { type: 'string' }
    }

    static scopes: ModelScopes = {
      default: (
        query: QueryBuilder,
        applyParentScope: (query: QueryBuilder) => QueryBuilder
      ) => applyParentScope(query)
    }
  }

  createAdapter({ Item, Book, Pamphlet })

  it('applies function scopes', () => {
    expect(toSQL(Item.query().applyScope('recent'))).toEqual({
      sql: 'select "Item".* from "Item" where "Item"."year" > $1',
      bindings: [2000]
    })
  })

  it('applies object scopes as find-filters', () => {
    expect(toSQL(Item.query().applyScope('ordered')).sql).toBe(
      'select "Item".* from "Item" order by "Item"."title" desc'
    )
  })

  it('inherits scopes from parent classes', () => {
    expect(Book.hasScope('ordered')).toBe(true)
    expect(Book.getScope('ordered')).not.toBe(Item.getScope('ordered'))
    expect(toSQL(Book.query().applyScope('ordered')).sql).toBe(
      'select "Book".* from "Book" order by "Book"."title" desc'
    )
  })

  it('lets scopes apply the parent scope of the same name', () => {
    expect(toSQL(Book.query().applyScope('default'))).toEqual({
      sql: (
        'select "Book".* from "Book" ' +
        'where "Book"."archived" = $1 and "Book"."title" is not null'
      ),
      bindings: [false]
    })
  })

  it('lets scopes override parent scopes of the same name', () => {
    expect(toSQL(Book.query().applyScope('recent')).bindings).toEqual([2020])
  })

  it('throws when applying an undefined parent scope', () => {
    expect(() => Pamphlet.query().applyScope('default')).toThrow(ModelError)
    expect(() => Pamphlet.query().applyScope('default')).toThrow(
      `Model 'Pamphlet': Undefined parent scope: 'default'`
    )
  })

  it('reports whether scopes are defined', () => {
    expect(Item.hasScope('recent')).toBe(true)
    expect(Item.hasScope('popular')).toBe(false)
    expect(Item.getScope('popular')).toBeUndefined()
  })

  it('throws for scopes that are neither functions nor objects', () => {
    class Shelf extends Model {
      static scopes: PlainObject = {
        broken: 'title'
      }
    }
    createAdapter({ Shelf })
    expect(() => Shelf.definition.scopes).toThrow(
      `Model 'Shelf': Invalid scope 'broken': title.`
    )
  })
})

describe('definition.properties', () => {
  class Author extends Model {
    static properties = {
      name: { type: 'string' }
    }

    static relations: ModelRelations = {
      books: {
        relation: 'hasMany',
        from: 'Author.id',
        to: 'Book.authorId'
      }
    }
  }

  class Book extends Model {
    static properties = {
      title: { type: 'string' },
      // Explicit definitions of foreign keys are kept as they are:
      editorId: { type: 'string', foreign: true }
    }

    static relations: ModelRelations = {
      publisher: {
        relation: 'belongsTo',
        from: 'Book.publisherId',
        to: 'Publisher.code',
        nullable: true
      },
      editor: {
        relation: 'belongsTo',
        from: 'Book.editorId',
        to: 'Author.id'
      }
    }
  }

  class Publisher extends Model {
    static properties = {
      code: { type: 'string', primary: true },
      name: { type: 'string' }
    }
  }

  class Membership extends Model {
    static properties = {
      role: { type: 'string' },
      teamId: { type: 'integer', primary: true },
      memberId: { type: 'integer', primary: true }
    }
  }

  createAdapter({ Author, Book, Publisher, Membership })

  it('adds a primary id property', () => {
    expect(Author.definition.properties.id).toEqual({
      type: 'integer',
      primary: true
    })
  })

  it('adds foreign key properties for owned relations', () => {
    expect(Book.definition.properties.publisherId).toEqual({
      type: 'integer',
      unsigned: true,
      foreign: true,
      index: true,
      nullable: true
    })
  })

  it('adds foreign key properties for relations of other models', () => {
    // `Author.books` stores `authorId` in `Book`:
    expect(Book.definition.properties.authorId).toEqual({
      type: 'integer',
      unsigned: true,
      foreign: true,
      index: true
    })
  })

  it('keeps explicitly defined id properties', () => {
    expect(Book.definition.properties.editorId).toEqual({
      type: 'string',
      foreign: true
    })
    expect(Publisher.definition.properties.code).toEqual({
      type: 'string',
      primary: true
    })
    expect(Publisher.definition.properties).not.toHaveProperty('id')
  })

  it('adds string properties for #id and #ref references', () => {
    expect(Author.definition.properties['#id']).toEqual({ type: 'string' })
    expect(Author.definition.properties['#ref']).toEqual({ type: 'string' })
  })

  it('sorts primary ids first, then foreign ids, then the rest', () => {
    expect(Object.keys(Book.definition.properties)).toEqual([
      'id',
      'editorId',
      'publisherId',
      'authorId',
      'title',
      '#id',
      '#ref'
    ])
  })

  it('keeps the order of composite primary ids', () => {
    expect(Object.keys(Membership.definition.properties)).toEqual([
      'memberId',
      'teamId',
      'role',
      '#id',
      '#ref'
    ])
    expect(Membership.idColumn).toEqual(['teamId', 'memberId'])
  })
})

describe('definition inheritance', () => {
  // An abstract base class providing relations through a getter, so that they
  // can be defined in terms of the concrete sub-class.
  class Versioned extends Model {
    static get relations(): ModelRelations {
      return {
        previous: {
          relation: 'belongsTo',
          from: `${this.name}.previousId`,
          to: `${this.name}.id`
        },
        next: {
          relation: 'hasOne',
          from: `${this.name}.id`,
          to: `${this.name}.previousId`
        }
      }
    }

    static properties: SchemaObject = {
      seriesKey: { type: 'string' }
    }

    static modifiers: PlainObject = {
      latestFirst: (query: QueryBuilder) => query.orderBy('id', 'desc')
    }

    static options: PlainObject = {
      versioned: true,
      label: 'Version'
    }
  }

  class Manual extends Versioned {
    static properties = {
      title: { type: 'string' }
    }

    static modifiers = {
      titled: (query: QueryBuilder) => query.whereNotNull('title')
    }

    static options = {
      label: 'Manual'
    }
  }

  createAdapter({ Manual })

  it('creates relations for the sub-class through getters', () => {
    const relations = Manual.definition.relations
    expect(relations.previous).toEqual({
      relation: 'belongsTo',
      from: 'Manual.previousId',
      to: 'Manual.id'
    })
    expect(Manual.getRelation('next').relatedModelClass).toBe(Manual)
  })

  it('merges properties from base class to sub-class', () => {
    expect(Object.keys(Manual.definition.properties)).toEqual([
      'id',
      'previousId',
      'seriesKey',
      'title',
      '#id',
      '#ref'
    ])
  })

  it('merges modifiers and exposes them through getModifiers()', () => {
    expect(Object.keys(Manual.getModifiers())).toEqual([
      'latestFirst',
      'titled'
    ])
    expect(
      toSQL(Manual.query().modify('titled').modify('latestFirst')).sql
    ).toBe(
      'select "Manual".* from "Manual" ' +
      'where "Manual"."title" is not null order by "Manual"."id" desc'
    )
  })

  it('merges options with sub-class values taking precedence', () => {
    expect(Manual.definition.options).toEqual({
      versioned: true,
      label: 'Manual'
    })
  })

  it('keeps inherited definitions that sub-classes set to null', () => {
    class Note extends Model {
      static properties = {
        text: { type: 'string' }
      }
    }

    // @ts-expect-error Null on purpose.
    class Memo extends Note {
      static properties = null
    }

    // @ts-expect-error Null on purpose.
    createAdapter({ Memo })
    expect(Memo.definition.properties.text).toEqual({ type: 'string' })
  })

  it('returns the same definition object on repeated access', () => {
    expect(Manual.definition).toBe(Manual.definition)
    expect(Manual.definition.properties).toBe(Manual.definition.properties)
  })
})

describe('definition.hooks', () => {
  const calls: unknown[][] = []

  class Entry extends Model {
    static properties = {
      title: { type: 'string' }
    }

    static hooks: PlainObject = {
      'before:insert'({ inputItems }: { inputItems: PlainObject[] }) {
        calls.push(['Entry', this.name, inputItems.length])
      },
      // Multiple events can be handled by the same hook.
      'before:update, before:delete'({ type }: { type: string }) {
        calls.push(['Entry', type])
      }
    }
  }

  class Article extends Entry {
    static hooks: PlainObject = {
      'before:insert'() {
        calls.push(['Article'])
      },
      async 'after:find'({ result }: { result: PlainObject[] }) {
        await Promise.resolve()
        return result.filter(item => item.title)
      }
    }
  }

  class Note extends Model {
    static hooks: PlainObject = {
      'after:find'({ result }: { result: PlainObject[] }) {
        return result.map(item => ({ ...item, seen: true }))
      },
      'after:insert'() {
        // Returning nothing keeps the result unchanged.
      }
    }
  }

  createAdapter({ Entry, Article, Note })

  beforeEach(() => {
    calls.length = 0
  })

  it('runs inherited hooks before the sub-class hooks', async () => {
    // @ts-expect-error Only the hook arguments that the hooks read.
    await Article.beforeInsert({ inputItems: [{}, {}], result: [] })
    expect(calls).toEqual([['Entry', 'Article', 2], ['Article']])
  })

  it('registers hooks for comma-separated event names', async () => {
    // @ts-expect-error Only the hook arguments that the hooks read.
    await Entry.beforeUpdate({ result: [] })
    // @ts-expect-error Only the hook arguments that the hooks read.
    await Entry.beforeDelete({ result: [] })
    expect(calls).toEqual([
      ['Entry', 'before:update'],
      ['Entry', 'before:delete']
    ])
  })

  it('registers arrays of hooks', async () => {
    class Log extends Entry {
      static hooks: ModelHooks = {
        'before:insert': [
          () => calls.push(['Log', 1]),
          () => calls.push(['Log', 2])
        ]
      }
    }
    createAdapter({ Log })
    // @ts-expect-error Only the hook arguments that the hooks read.
    await Log.beforeInsert({ inputItems: [], result: [] })
    expect(calls).toEqual([['Entry', 'Log', 0], ['Log', 1], ['Log', 2]])
  })

  it('returns results that hooks have replaced', async () => {
    const result = [{ title: 'A' }, { title: null }]
    // @ts-expect-error Only the hook arguments that the hooks read.
    expect(await Article.afterFind({ result })).toEqual([{ title: 'A' }])
  })

  it('passes replaced results on to subsequent hooks', async () => {
    class Digest extends Note {
      static hooks: PlainObject = {
        'after:find'({ result }: { result: PlainObject[] }) {
          return result.filter(item => item.seen && item.title)
        }
      }
    }
    createAdapter({ Digest })
    expect(
      // @ts-expect-error Only the hook arguments that the hooks read.
      await Digest.afterFind({ result: [{ title: 'A' }, { title: '' }] })
    ).toEqual([{ title: 'A', seen: true }])
  })

  it('returns the result unchanged when hooks return nothing', async () => {
    const result = {}
    // @ts-expect-error Only the hook arguments that the hooks read.
    expect(await Note.afterInsert({ result })).toBe(result)
  })
})
