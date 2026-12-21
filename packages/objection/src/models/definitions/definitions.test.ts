import { Application, ValidationError } from '@ditojs/app'
import { createObjectionAdapter } from '../../ObjectionAdapter.ts'
import {
  Model,
  type ModelClass,
  type ModelHooks,
  type ModelRelations
} from '../Model.ts'
import type { PlainObject, SchemaObject } from '../../types.ts'

// Uses the PostgreSQL dialect without a connection, to compile queries to SQL.
function createAdapter(models: Record<string, ModelClass>) {
  const adapter = createObjectionAdapter({ knex: { client: 'pg' }, models })
  new Application({
    config: { log: { silent: true } },
    adapters: { main: adapter }
  })
  return adapter
}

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

    static options: PlainObject = {
      versioned: true,
      label: 'Version'
    }
  }

  class Manual extends Versioned {
    static properties = {
      title: { type: 'string' }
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
