import { vi } from 'vitest'
import * as objection from 'objection'
import type { Knex } from 'knex'
import { Application, NotFoundError, ResponseError } from '@ditojs/app'
import { HttpError } from '@ditojs/server'
import { createObjectionAdapter } from '../ObjectionAdapter.ts'
import { GraphError, ModelError, RelationError } from '../errors/index.ts'
import {
  AssetModel,
  CredentialModel,
  Model,
  SessionModel,
  TimestampedModel,
  UserModel,
  type ModelClass,
  type ModelRelations
} from './index.ts'
import { CredentialMixin, type UserModelClass } from '../mixins/index.ts'
import type { Schema } from '../schema/index.ts'
import RelationAccessor from './RelationAccessor.ts'
import type { QueryBuilder } from '../query/QueryBuilder.ts'
import type { PlainObject, SchemaObject } from '../types.ts'

// Uses the PostgreSQL dialect without a connection, to compile queries to SQL.
function createAdapter(
  models: Record<string, ModelClass>,
  knex: Knex.Config = { client: 'pg' }
) {
  return createObjectionAdapter(
    new Application({ config: { log: { silent: true } } }),
    { knex, models }
  )
}

function toSQL(query: QueryBuilder) {
  return query.toKnexQuery().toSQL().toNative().sql
}

describe('Model.getProperty: type inference for $ref/discriminator schemas', () => {
  function getProperty({
    name,
    properties,
    definitions = {}
  }: {
    name: string
    properties: SchemaObject
    definitions?: SchemaObject
  }) {
    return Model.getProperty.call(
      { definition: { properties }, jsonSchema: { definitions } },
      name
    )
  }

  it('returns the property unchanged when it has an explicit type', () => {
    expect(
      getProperty({
        name: 'name',
        properties: { name: { type: 'string' } }
      })
    ).toEqual({ type: 'string' })
  })

  it('infers type: object from a discriminator on a $ref schema', () => {
    const property = getProperty({
      name: 'content',
      properties: { content: { $ref: '#SectionContent' } },
      definitions: {
        '#SectionContent': {
          discriminator: { propertyName: 'type' },
          oneOf: [
            { type: 'object', properties: { type: { const: 'a' } } },
            { type: 'object', properties: { type: { const: 'b' } } }
          ]
        }
      }
    })
    expect(property!.type).toBe('object')
    expect(property!.discriminator).toEqual({ propertyName: 'type' })
  })

  it('infers a shared type from a homogeneous oneOf', () => {
    const property = getProperty({
      name: 'content',
      properties: {
        content: { oneOf: [{ type: 'object' }, { type: 'object' }] }
      }
    })
    expect(property!.type).toBe('object')
  })

  it('infers a shared type from a homogeneous anyOf', () => {
    const property = getProperty({
      name: 'content',
      properties: {
        content: { anyOf: [{ type: 'array' }, { type: 'array' }] }
      }
    })
    expect(property!.type).toBe('array')
  })

  it('leaves type undefined when oneOf branches disagree', () => {
    const property = getProperty({
      name: 'content',
      properties: {
        content: { oneOf: [{ type: 'object' }, { type: 'string' }] }
      }
    })
    expect(property!.type).toBeUndefined()
  })

  it('keeps $ref properties with unknown definitions unchanged', () => {
    expect(
      getProperty({
        name: 'content',
        properties: { content: { $ref: '#Missing', nullable: true } }
      })
    ).toEqual({ $ref: '#Missing', nullable: true })
  })

  it('returns null for an unknown property', () => {
    expect(getProperty({ name: 'missing', properties: {} })).toBeNull()
  })
})

describe('Model.getPropertyOrRelationAtDataPath: traversal through inferred types', () => {
  function lookup({
    dataPath,
    properties,
    definitions = {}
  }: {
    dataPath: string
    properties: SchemaObject
    definitions?: SchemaObject
  }) {
    const host = {
      definition: { properties },
      jsonSchema: { definitions },
      getRelations: () => ({}),
      getProperty(name: string) {
        return Model.getProperty.call(this, name)
      }
    }
    return Model.getPropertyOrRelationAtDataPath.call(host, dataPath)
  }

  it('exposes object type for a discriminator-rooted nested wildcard path', () => {
    // Reproduces the original loadDataPath() crash on
    // `content.gallery.images[**].file`: before the fix, `content` had
    // no resolved `type`, so loadDataPath rejected the nested path.
    const result = lookup({
      dataPath: 'content.gallery.images[**].file',
      properties: { content: { $ref: '#SectionContent' } },
      definitions: {
        '#SectionContent': {
          discriminator: { propertyName: 'type' },
          oneOf: [{ type: 'object' }]
        }
      }
    })
    expect(result.property!.type).toBe('object')
    expect(result.nestedDataPath).toBe('gallery/images/**/file')
    expect(result.dataPath).toBe('content')
  })

  it('returns no nestedDataPath for a leaf property lookup', () => {
    const result = lookup({
      dataPath: 'name',
      properties: { name: { type: 'string' } }
    })
    expect(result.property).toEqual({ type: 'string' })
    expect(result.nestedDataPath).toBe('')
  })
})

describe('Model#$is()', () => {
  class Entry extends Model {
    static properties = {
      code: {
        type: 'string',
        primary: true
      }
    }
  }

  class Membership extends Model {
    static properties = {
      groupId: {
        type: 'integer',
        primary: true
      },
      memberId: {
        type: 'integer',
        primary: true
      }
    }
  }

  const adapter = createObjectionAdapter(
    new Application({ config: { log: { silent: true } } }),
    { models: { Entry, Membership } }
  )

  beforeAll(() => adapter.setupModels())

  it('compares instances by a custom id column', () => {
    const entry = Entry.fromJson({ code: 'a' })
    expect(entry.$is(Entry.fromJson({ code: 'a' }))).toBe(true)
    expect(entry.$is(Entry.fromJson({ code: 'b' }))).toBe(false)
  })

  it('compares instances by a composite id', () => {
    const membership = Membership.fromJson({ groupId: 1, memberId: 2 })
    expect(
      membership.$is(
        Membership.fromJson({ groupId: 1, memberId: 2 })
      )
    ).toBe(true)
    expect(
      membership.$is(
        Membership.fromJson({ groupId: 1, memberId: 3 })
      )
    ).toBe(false)
  })

  it('never matches instances of other model classes', () => {
    class OtherEntry extends Entry {}
    const entry = Entry.fromJson({ code: 'a' })
    expect(entry.$is(Object.assign(new OtherEntry(), { code: 'a' }))).toBe(
      false
    )
    expect(entry.$is(null)).toBe(false)
  })
})

describe('Model.tableName', () => {
  it('uses the class name without a trailing Model suffix', () => {
    class Library extends Model {}
    class LibraryModel extends Model {}
    class ModelKit extends Model {}
    expect(Library.tableName).toBe('Library')
    expect(LibraryModel.tableName).toBe('Library')
    expect(ModelKit.tableName).toBe('ModelKit')
  })
})

describe('Model.idColumn', () => {
  it('falls back to id without primary properties', () => {
    class Shelf extends Model {
      static properties = { label: { type: 'string' } }
    }
    expect(Shelf.idColumn).toBe('id')
  })

  it('uses a single primary property', () => {
    class Shelf extends Model {
      static properties = { code: { type: 'string', primary: true } }
    }
    expect(Shelf.idColumn).toBe('code')
  })
})

describe('Model.getReference() and Model.isReference()', () => {
  class Member extends Model {
    static properties = {
      name: { type: 'string' },
      email: { type: 'string' }
    }
  }

  class Seat extends Model {
    static properties = {
      row: { type: 'string', primary: true },
      number: { type: 'integer', primary: true },
      label: { type: 'string' }
    }
  }

  createAdapter({ Member, Seat })

  it('creates references from ids', () => {
    const reference = Member.getReference(3)
    expect(reference).toBeInstanceOf(Member)
    expect({ ...reference }).toEqual({ id: 3 })
  })

  it('creates references from composite ids', () => {
    expect({ ...Seat.getReference(['B', 12]) }).toEqual({
      row: 'B',
      number: 12
    })
  })

  it('throws when the amount of ids does not match the id properties', () => {
    expect(() => Seat.getReference(12)).toThrow(ModelError)
    expect(() => Seat.getReference(12)).toThrow(
      `Model 'Seat': Invalid amount of id values provided for reference: ` +
      `Unable to map 12 to ["row","number"].`
    )
  })

  it('creates references from models, omitting other properties', () => {
    const member = Member.fromJson({ id: 1, name: 'Ada', email: 'a@b.c' })
    expect({ ...Member.getReference(member) }).toEqual({ id: 1 })
    expect({ ...Member.getReference(member, ['name', 'phone']) }).toEqual({
      id: 1,
      name: 'Ada'
    })
  })

  it('creates references from #ref objects', () => {
    expect({ ...Member.getReference({ '#ref': 'ada' }) }).toEqual({
      '#ref': 'ada'
    })
  })

  it('recognizes objects holding only ids or #ref values as references', () => {
    expect(Member.isReference({ id: 1 })).toBe(true)
    expect(Member.isReference({ '#ref': 'ada' })).toBe(true)
    expect(Seat.isReference({ row: 'B', number: 12 })).toBe(true)
    expect(Member.isReference({ id: 1, name: 'Ada' })).toBe(false)
    expect(Member.isReference({ id: 'one' })).toBe(false)
    expect(Member.isReference({ 'id': 1, '#ref': 'ada' })).toBe(false)
    expect(Member.isReference(null)).toBe(false)
  })
})

describe('Model.versionProperty', () => {
  it('is null for models without a version', () => {
    class Book extends Model {
      static properties = { title: { type: 'string' } }
    }
    createAdapter({ Book })
    expect(Book.versionProperty).toBeNull()
  })

  it('finds integer versions', () => {
    class Book extends Model {
      static properties = { revision: { type: 'integer', version: true } }
    }
    createAdapter({ Book })
    expect(Book.versionProperty).toBe('revision')
  })

  it('finds timestamp versions', () => {
    class Book extends Model {
      static properties = { updatedAt: { type: 'timestamp', version: true } }
    }
    createAdapter({ Book })
    expect(Book.versionProperty).toBe('updatedAt')
  })

  it('rejects several version properties', () => {
    class Book extends Model {
      static properties = {
        revision: { type: 'integer', version: true },
        edition: { type: 'integer', version: true }
      }
    }
    createAdapter({ Book })
    expect(() => Book.versionProperty).toThrow(
      'Invalid version properties: revision, edition. Only one property can be the version.'
    )
  })

  it('rejects versions that are neither integers nor timestamps', () => {
    class Book extends Model {
      static properties = { revision: { type: 'string', version: true } }
    }
    createAdapter({ Book })
    expect(() => Book.versionProperty).toThrow(
      `Invalid version property 'revision' of type 'string'. Versions are of type 'timestamp' or 'integer'.`
    )
  })
})

describe('Model#$formatDatabaseJson()', () => {
  class Event extends Model {
    static properties = { day: { type: 'date' } }
  }

  createAdapter({ Event })

  it('stores dates as their plain date', () => {
    expect(
      new Event().$formatDatabaseJson({ day: new Date('2026-12-18T10:00:00Z') })
    ).toEqual({ day: '2026-12-18' })
  })

  it('keeps dates that are not Date objects', () => {
    expect(new Event().$formatDatabaseJson({ day: '2026-12-18' })).toEqual({
      day: '2026-12-18'
    })
  })
})

describe('Model attribute lists', () => {
  class Event extends Model {
    static properties = {
      title: { type: 'string' },
      tags: { type: 'array' },
      details: { type: 'object' },
      location: { type: 'object', specificType: 'point' },
      isPublic: { type: 'boolean' },
      day: { type: 'date' },
      startsAt: { type: 'datetime' },
      updatedAt: { type: 'timestamp' },
      secret: { type: 'string', hidden: true },
      isFull: { type: 'boolean', computed: true },
      summary: { type: 'object', computed: true },
      venue: { $ref: '#venue' }
    }

    static schema: Partial<Schema> = {
      definitions: {
        '#venue': {
          type: 'object',
          properties: { name: { type: 'string' } }
        }
      }
    }
  }

  createAdapter({ Event })

  it('lists JSON attributes, excluding computed and specific types', () => {
    expect(Event.jsonAttributes).toEqual(['tags', 'details', 'venue'])
  })

  it('lists boolean attributes, excluding computed ones', () => {
    expect(Event.booleanAttributes).toEqual(['isPublic'])
  })

  it('lists date and datetime attributes', () => {
    expect(Event.dateAttributes).toEqual(['day'])
    expect(Event.datetimeAttributes).toEqual(['startsAt', 'updatedAt'])
  })

  it('lists computed attributes, also as virtual attributes', () => {
    expect(Event.computedAttributes).toEqual(['isFull', 'summary'])
    expect(Event.virtualAttributes).toEqual(['isFull', 'summary'])
  })

  it('lists hidden attributes', () => {
    expect(Event.hiddenAttributes).toEqual(['secret'])
  })

  it('resolves properties that reference nested definitions', () => {
    // Root-level schema additions are merged in without conversion.
    expect(Event.getProperty('venue')).toEqual({
      type: 'object',
      properties: { name: { type: 'string' } }
    })
  })
})

describe('Model.jsonSchema', () => {
  class Author extends Model {
    static properties = {
      name: { type: 'string', required: true }
    }

    static relations: ModelRelations = {
      books: {
        relation: 'hasMany',
        from: 'Author.id',
        to: 'Book.authorId'
      }
    }

    // Root-level schema additions are merged in deeply:
    static schema = {
      properties: {
        name: { maxLength: 40 }
      }
    }
  }

  class Book extends Model {
    static properties = {
      title: { type: 'string' }
    }
  }

  createAdapter({ Author, Book })

  it('uses the model name as $id', () => {
    expect(Author.jsonSchema.$id).toBe('Author')
  })

  it('includes the properties and the merged root-level schema', () => {
    expect(Author.jsonSchema.properties.name).toEqual({
      type: 'string',
      required: true,
      maxLength: 40
    })
  })

  it('validates with the merged root-level schema', () => {
    expect(() => Author.fromJson({ name: 'a'.repeat(41) })).toThrow(HttpError)
  })

  it('leaves out relations', () => {
    expect(Author.jsonSchema.properties).not.toHaveProperty('books')
  })

  it('caches the schema', () => {
    expect(Author.jsonSchema).toBe(Author.jsonSchema)
  })
})

describe('Model JSON conversion', () => {
  class Event extends Model {
    static properties = {
      title: { type: 'string' },
      day: { type: 'date', nullable: true },
      startsAt: { type: 'datetime', nullable: true },
      isPublic: { type: 'boolean' },
      secret: { type: 'string', hidden: true },
      isFull: { type: 'boolean', computed: true }
    }
  }

  createAdapter({ Event })

  it('parses date and datetime strings to dates', () => {
    const event = Event.fromJson({
      day: '2026-05-14',
      startsAt: '2026-05-14T10:30:00.000Z'
    })
    expect(event.day).toEqual(new Date(2026, 4, 14))
    expect(event.startsAt).toEqual(new Date('2026-05-14T10:30:00.000Z'))
  })

  it('keeps null dates when formatting', () => {
    expect(Event.fromJson({ day: null }).toJSON()).toEqual({
      day: null
    })
  })

  it('keeps date objects and null values when parsing', () => {
    const startsAt = new Date()
    const event = Event.fromJson({ startsAt, day: null })
    expect(event.startsAt).toBe(startsAt)
    expect(event.day).toBe(null)
  })

  it('removes hidden attributes and formats plain dates', () => {
    const event = Event.fromJson({
      title: 'Reading',
      day: '2026-05-14',
      startsAt: '2026-05-14T10:30:00.000Z',
      secret: 'shh'
    })
    const json = event.toJSON()
    expect(json).not.toHaveProperty('secret')
    expect(json.day).toBe('2026-05-14')
    expect(json.startsAt).toEqual(new Date('2026-05-14T10:30:00.000Z'))
    // The model itself keeps hidden attributes and dates.
    expect(event.secret).toBe('shh')
    expect(event.day).toBeInstanceOf(Date)
  })

  it('formats dates for the database and removes computed attributes', () => {
    const event = Event.fromJson({
      day: '2026-05-14',
      startsAt: '2026-05-14T10:30:00.000Z',
      isPublic: true
    })
    event.isFull = false
    expect(event.$toDatabaseJson()).toEqual({
      day: '2026-05-14',
      startsAt: '2026-05-14T10:30:00.000Z',
      isPublic: true
    })
  })

  it('parses database JSON like regular JSON', () => {
    const event = Event.fromDatabaseJson({
      day: '2026-05-14',
      startsAt: '2026-05-14T10:30:00.000Z'
    })
    expect(event.day).toEqual(new Date(2026, 4, 14))
    expect(event.startsAt).toEqual(new Date('2026-05-14T10:30:00.000Z'))
  })

  it('converts booleans to and from integers for SQLite', () => {
    class Task extends Model {
      static properties = {
        done: { type: 'boolean' },
        title: { type: 'string' }
      }
    }
    createAdapter({ Task }, { client: 'sqlite3', useNullAsDefault: true })
    expect(Task.isSQLite()).toBe(true)
    expect(Task.fromJson({ done: true }).$toDatabaseJson()).toEqual({
      done: 1
    })
    expect(Task.fromJson({ done: false }).$toDatabaseJson()).toEqual({
      done: 0
    })
    expect(Task.fromJson({ title: 'x' }).$toDatabaseJson()).toEqual({
      title: 'x'
    })
    expect(Task.fromDatabaseJson({ done: 1 }).done).toBe(true)
    expect(Task.fromDatabaseJson({ done: 0 }).done).toBe(false)
    expect(Task.fromDatabaseJson({ title: 'x' })).not.toHaveProperty('done')
  })
})

describe('Model#$setJson() with $initialize()', () => {
  const initialized: string[] = []

  class Edition extends Model {
    static properties = {
      seriesKey: { type: 'string', required: true },
      title: { type: 'string' }
    }

    static relations: ModelRelations = {
      previous: {
        relation: 'belongsTo',
        from: 'Edition.previousId',
        to: 'Edition.id'
      }
    }

    $initialize() {
      initialized.push(this.title)
      // Take over the series key from the previous edition.
      this.seriesKey ??= this.previous?.seriesKey
    }
  }

  createAdapter({ Edition })

  beforeEach(() => {
    initialized.length = 0
  })

  it('calls $initialize() before validating required properties', () => {
    const edition = Edition.fromJson(
      {
        title: 'Second',
        previous: { id: 1, seriesKey: 'abc', title: 'First' }
      },
      { graph: true }
    )
    expect(edition.seriesKey).toBe('abc')
    expect(initialized).toContain('Second')
  })

  it('calls $initialize() on related models', () => {
    Edition.fromJson(
      {
        title: 'Second',
        previous: { id: 1, seriesKey: 'abc', title: 'First' }
      },
      { graph: true }
    )
    expect(initialized).toEqual(['First', 'Second'])
  })

  it('still validates after calling $initialize()', () => {
    expect(() => Edition.fromJson({ title: 'Orphan' })).toThrow(
      HttpError
    )
    expect(initialized).toEqual(['Orphan'])
  })

  it('calls $initialize() when skipping validation', () => {
    const edition = Edition.fromJson(
      { title: 'Draft' },
      { skipValidation: true }
    )
    expect(edition.seriesKey).toBeUndefined()
    expect(initialized).toEqual(['Draft'])
  })

  it('creates instances without validation in the constructor', () => {
    const edition = new Edition({ title: 'Draft' })
    expect(edition.title).toBe('Draft')
  })

  it('leaves relations unparsed with the skipParseRelations option', () => {
    const edition = Edition.fromJson(
      {
        title: 'Second',
        previous: { id: 1, seriesKey: 'abc', title: 'First' }
      },
      { skipParseRelations: true }
    )
    expect(edition.previous).not.toBeInstanceOf(Edition)
    expect(edition.seriesKey).toBe('abc')
    expect(initialized).toEqual(['Second'])
  })

  it('does not call $initialize() for patches and references', () => {
    Edition.fromJson({ title: 'Patch' }, { patch: true })
    const reference = Edition.fromJson({ id: 1 }, { skipValidation: true })
    expect(reference.id).toBe(1)
    expect(initialized).toEqual([])
  })
})

describe('Model#$validate()', () => {
  class Recipe extends Model {
    static properties = {
      title: { type: 'string', required: true },
      servings: { type: 'integer', default: 2 }
    }

    static relations: ModelRelations = {
      ingredients: {
        relation: 'hasMany',
        from: 'Recipe.id',
        to: 'Ingredient.recipeId'
      }
    }
  }

  class Ingredient extends Model {
    static properties = {
      name: { type: 'string', required: true }
    }
  }

  createAdapter({ Recipe, Ingredient })

  it('returns the json unvalidated when skipping validation', () => {
    const json = { servings: 'many' }
    expect(new Recipe().$validate(json, { skipValidation: true })).toBe(json)
  })

  it('applies default values to the passed json', () => {
    const json = { title: 'Soup' }
    const result = new Recipe().$validate(json)
    expect(result).toBe(json)
    expect(json).toEqual({ title: 'Soup', servings: 2 })
  })

  it('ignores invalid relations in shallow validation', () => {
    const json = { title: 'Soup', ingredients: [{ name: 3 }] }
    expect(() => new Recipe().$validate(json)).not.toThrow()
    expect(json.ingredients).toEqual([{ name: 3 }])
  })

  it('validates relations in graph validation', async () => {
    const recipe = Recipe.fromJson(
      { title: 'Soup', ingredients: [{ name: 3 }] },
      { skipValidation: true }
    )
    await expect(recipe.$validateGraph()).rejects.toThrow(HttpError)
  })

  it('resolves to the model when graph validation passes', async () => {
    const recipe = new Recipe({ title: 'Soup', ingredients: [] })
    await expect(recipe.$validateGraph()).resolves.toBe(recipe)
  })

  it('validates asynchronously with the async option', async () => {
    const promise = Recipe.fromJson({ title: 'Soup' }, { async: true })
    expect(promise).toBeInstanceOf(Promise)
    const recipe = await promise
    expect(recipe).toBeInstanceOf(Recipe)
    expect(recipe.servings).toBe(2)
    await expect(
      Recipe.fromJson({ title: '' }, { async: true })
    ).rejects.toThrow(HttpError)
  })
  it('lets `$beforeValidate()` change the json, but not the schema', () => {
    class Stew extends Model {
      static properties = {
        title: { type: 'string' }
      }

      $beforeValidate(schema: SchemaObject, json: PlainObject) {
        expect(schema).toBe(Stew.jsonSchema)
        delete json.draft
        return { type: 'object' }
      }
    }
    createAdapter({ Stew })
    // The keys that it removes aren't validated:
    expect(() => Stew.fromJson({ title: 'Stew', draft: true })).not.toThrow()
    expect(() => Stew.fromJson({ title: 1 })).toThrow(HttpError)
  })

  it(`doesn't call the default \`$beforeValidate()\` of objection`, () => {
    const $beforeValidate = vi.spyOn(
      objection.Model.prototype,
      '$beforeValidate'
    )
    Recipe.fromJson({ title: 'Soup' })
    expect($beforeValidate).not.toHaveBeenCalled()
    $beforeValidate.mockRestore()
  })

  it('applies copies of the defaults to each record', () => {
    class Menu extends Model {
      declare courses: string[][]

      static properties = {
        // Zod copies the default and the arrays it validates, not their items:
        courses: { type: 'array', default: [['soup']] }
      }
    }
    createAdapter({ Menu })
    expect(Menu.fromJson({}).courses[0]).not.toBe(Menu.fromJson({}).courses[0])
  })

  it('applies defaults of alternatives without changing the json', () => {
    class Menu extends Model {
      static properties = {
        options: {
          anyOf: [
            {
              type: 'object',
              properties: { size: { type: 'integer', default: 1 } }
            },
            { type: 'null' }
          ]
        }
      }
    }
    createAdapter({ Menu })
    const json = { options: {} }
    expect(new Menu().$validate(json, { graph: true })).toEqual({
      options: { size: 1 }
    })
    expect(json).toEqual({ options: {} })
  })

  it('applies nested defaults without changing the json of graphs', () => {
    class Menu extends Model {
      static properties = {
        options: {
          type: 'object',
          properties: { size: { type: 'integer', default: 1 } }
        }
      }
    }
    createAdapter({ Menu })
    const json = { options: {} }
    expect(new Menu().$validate(json, { graph: true })).toEqual({
      options: { size: 1 }
    })
    expect(json).toEqual({ options: {} })
  })

  it('applies defaults of related models without changing the json of graphs', () => {
    class Course extends Model {
      static properties = {
        name: { type: 'string' },
        vegetarian: { type: 'boolean', default: false }
      }

      static relations: ModelRelations = {
        menu: {
          relation: 'belongsTo',
          from: 'Course.menuId',
          to: 'Menu.id'
        }
      }
    }
    class Menu extends Model {
      static properties = {
        title: { type: 'string' }
      }

      static relations: ModelRelations = {
        courses: {
          relation: 'hasMany',
          from: 'Menu.id',
          to: 'Course.menuId',
          owner: true
        }
      }
    }
    createAdapter({ Menu, Course })
    const json = { title: 'Lunch', courses: [{ name: 'Soup' }] }
    expect(new Menu().$validate(json, { graph: true })).toEqual({
      title: 'Lunch',
      courses: [{ name: 'Soup', vegetarian: false }]
    })
    expect(json).toEqual({ title: 'Lunch', courses: [{ name: 'Soup' }] })
  })

  it('applies defaults from static schema without changing the json of graphs', () => {
    class Menu extends Model {
      static properties = {
        title: { type: 'string' }
      }

      static schema = {
        properties: {
          title: { default: 'Daily' }
        }
      }
    }
    createAdapter({ Menu })
    const json = {}
    expect(new Menu().$validate(json, { graph: true })).toEqual({
      title: 'Daily'
    })
    expect(json).toEqual({})
  })

  describe('with computed properties', () => {
    class Guest extends Model {
      declare firstName: string | null

      static properties = {
        firstName: { type: 'string', nullable: true },
        fullName: { type: 'string', computed: true }
      }

      static relations: ModelRelations = {
        friends: {
          relation: 'hasMany',
          from: 'Guest.id',
          to: 'Guest.guestId'
        }
      }

      get fullName() {
        return this.firstName || null
      }
    }

    createAdapter({ Guest })

    it(`validates what models hold, not what their getters compute`, () => {
      const guest = Guest.fromJson({ firstName: null })
      expect(() => guest.$validate()).not.toThrow()
    })

    it('also in the related models of graphs', async () => {
      const guest = Guest.fromJson({ friends: [{ firstName: null }] })
      await expect(guest.$validateGraph()).resolves.toBe(guest)
    })

    it('still validates their values in the json', () => {
      expect(() => Guest.fromJson({ fullName: 1 })).toThrow(HttpError)
    })
  })
})

describe('Model validation of relations and nullable references', () => {
  class Author extends Model {
    static properties = {
      name: { type: 'string', required: true },
      awards: { type: 'array', default: [] }
    }
  }

  class Book extends Model {
    static properties = {
      authorId: { type: 'integer' },
      editor: { type: 'Author', nullable: true },
      tint: { type: 'color', nullable: true, default: '#ffffff' },
      cover: {
        $ref: '#Cover',
        nullable: true,
        definitions: {
          '#Cover': {
            type: 'object',
            properties: {
              color: { type: 'string' },
              size: { type: 'integer', default: 1 }
            }
          }
        }
      }
    }

    static relations: ModelRelations = {
      author: { relation: 'belongsTo', from: 'Book.authorId', to: 'Author.id' }
    }
  }

  createAdapter({ Author, Book })

  async function getGraphErrors(json: PlainObject) {
    const book = Book.fromJson(json, { skipValidation: true })
    const error = await book.$validateGraph().catch(error => error)
    expect(error).toBeInstanceOf(HttpError)
    return error.errors
  }

  it('accepts null and references for relations', async () => {
    for (const author of [null, { id: 1 }]) {
      const book = Book.fromJson({ author }, { skipValidation: true })
      await expect(book.$validateGraph()).resolves.toBe(book)
    }
  })

  it('reports only the errors of the related model', async () => {
    expect(await getGraphErrors({ author: { name: 5 } })).toEqual({
      'author/name': [
        {
          message: 'must be a string',
          keyword: 'invalid_type'
        }
      ]
    })
    expect(await getGraphErrors({ author: 'Ursula' })).toEqual({
      author: [
        {
          message: 'must be an object',
          keyword: 'invalid_type'
        }
      ]
    })
  })

  it('accepts null for nullable references', () => {
    const book = Book.fromJson({ editor: null, cover: null })
    expect(book).toMatchObject({ editor: null, cover: null })
  })

  it('applies the defaults of nullable references', () => {
    const book = Book.fromJson({
      editor: { name: 'Ursula' },
      cover: { color: 'red' }
    })
    expect(book.editor).toEqual({ name: 'Ursula', awards: [] })
    expect(book.cover).toEqual({ color: 'red', size: 1 })
  })

  it('applies the defaults of nullable reference properties', () => {
    expect(Book.fromJson({}).tint).toBe('#ffffff')
    expect(Book.fromJson({ tint: null }).tint).toBeNull()
  })
})

describe('Model#$has(), Model#$app and Model.adapter', () => {
  class Note extends Model {
    static properties = {
      text: { type: 'string' }
    }
  }

  const adapter = createAdapter({ Note })

  it('checks for the presence of all passed properties', () => {
    const note = new Note({ id: 1, text: undefined })
    expect(note.$has('id')).toBe(true)
    expect(note.$has('id', 'text')).toBe(true)
    expect(note.$has('id', 'title')).toBe(false)
  })

  it('exposes the app and the adapter on models', () => {
    expect(new Note().$app).toBe(adapter.app)
    expect(Note.adapter).toBe(adapter)
  })
})

describe('Model.getPropertyOrRelationAtDataPath(): relations', () => {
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
      title: { type: 'string' }
    }

    static relations: ModelRelations = {
      author: {
        relation: 'belongsTo',
        from: 'Book.authorId',
        to: 'Author.id'
      }
    }
  }

  createAdapter({ Author, Book })

  it('finds properties of related models', () => {
    const result = Book.getPropertyOrRelationAtDataPath('author.name')
    expect(result).toMatchObject({
      property: { type: 'string' },
      wildcard: null,
      name: 'name',
      dataPath: 'author/name',
      nestedDataPath: ''
    })
    expect(result.relation).toBe(Book.getRelation('author'))
  })

  it('finds properties through wildcards on to-many relations', () => {
    expect(
      Author.getPropertyOrRelationAtDataPath('books/*/title')
    ).toMatchObject({
      name: 'title',
      dataPath: 'books/*/title',
      expression: 'books(@title)'
    })
    expect(
      Author.getPropertyOrRelationAtDataPath('books.*.author').expression
    ).toBe('books.author')
  })

  it('loads only the relations named in data paths with wildcards', () => {
    const { books } = Author.query()
      .loadDataPath('books.*.title')
      .graphExpressionObject()!
    expect(books).toMatchObject({
      $modify: ['@title'],
      $allRecursive: false,
      $childNames: []
    })
  })

  it('finds relations at the end of the data path', () => {
    const result = Book.getPropertyOrRelationAtDataPath('author.books')
    expect(result.relation).toBe(Author.getRelation('books'))
    expect(result.property).toBe(null)
    expect(result.expression).toBe('author.books')
  })

  it('finds relations directly on the model', () => {
    const result = Book.getPropertyOrRelationAtDataPath('author')
    expect(result.relation).toBe(Book.getRelation('author'))
    expect(result.expression).toBe('author')
  })

  it('finds top-level wildcards', () => {
    expect(Book.getPropertyOrRelationAtDataPath('*')).toMatchObject({
      wildcard: '*',
      name: '*',
      dataPath: '*'
    })
    expect(
      Book.getPropertyOrRelationAtDataPath('**').wildcard
    ).toBe('**')
  })

  it('does not support wildcards on one-to-one relations', () => {
    expect(
      Book.getPropertyOrRelationAtDataPath('author.*.name')
    ).toMatchObject({
      property: null,
      relation: null,
      dataPath: null,
      expression: null
    })
  })

  it('throws for deep wildcards on relations', () => {
    expect(() =>
      Author.getPropertyOrRelationAtDataPath('books.**.title')
    ).toThrow(`Model 'Author': Deep wildcards on relations are unsupported.`)
  })

  it('returns empty results for unknown properties and relations', () => {
    for (const dataPath of ['publisher', 'author.publisher.name']) {
      expect(Book.getPropertyOrRelationAtDataPath(dataPath)).toMatchObject({
        property: null,
        relation: null,
        wildcard: null
      })
    }
  })
})

describe('Model error factories', () => {
  class Book extends Model {}

  createAdapter({ Book })

  it('creates not-found errors with and without ids', () => {
    const withId = Book.query().findById(7).context()
    const withoutId = Book.query().context()
    const byId = Book.createNotFoundError(withId)
    expect(byId).toBeInstanceOf(NotFoundError)
    expect(byId.message).toBe(`'Book' model with id 7 not found`)
    expect(Book.createNotFoundError(withoutId).message).toBe(
      `'Book' model not found`
    )
    expect(Book.createNotFoundError(withoutId, 'Gone').message).toBe('Gone')
    expect(
      Book.createNotFoundError(withId, { message: 'Gone' }).message
    ).toBe('Gone')
    expect(
      Book.createNotFoundError(withId, new Error('Gone')).message
    ).toBe('Gone')
    expect(Book.createNotFoundError(withId, {}).message).toBe(
      `'Book' model with id 7 not found`
    )
  })

  it('creates model validation errors with a default message', () => {
    const error = Book.createValidationError({
      type: 'ModelValidation',
      issues: [{ path: ['title'], code: 'invalid_type', message: 'Invalid' }]
    })
    expect(error).toBeInstanceOf(HttpError)
    expect(error.toJSON()).toEqual({
      type: 'ModelValidation',
      message: 'The provided data for the Book model is not valid',
      status: 400,
      errors: { title: [{ keyword: 'invalid_type', message: 'Invalid' }] }
    })
  })

  it('prefixes the paths of issues with the data path of nested models', () => {
    const error = Book.createValidationError({
      type: 'ModelValidation',
      issues: [{ path: ['title'], message: 'Invalid' }],
      options: { dataPath: '[1].chapters[2]' }
    })
    expect(error.toJSON().errors).toEqual({
      '1/chapters/2/title': [{ message: 'Invalid' }]
    })
  })

  it('prefixes the data path without issue paths', () => {
    const error = Book.createValidationError({
      type: 'ModelValidation',
      issues: [{ message: 'Invalid' }],
      options: { dataPath: '[1].chapters[2]' }
    })
    expect(error.toJSON().errors).toEqual({
      '1/chapters/2': [{ message: 'Invalid' }]
    })
  })

  it('creates relation, graph and generic errors by type', () => {
    const create = (type: string) =>
      Book.createValidationError({ type, message: type, errors: [] })
    expect(create('RelationExpression')).toBeInstanceOf(RelationError)
    expect(create('UnallowedRelation')).toBeInstanceOf(RelationError)
    expect(create('InvalidGraph')).toBeInstanceOf(GraphError)
    const generic = create('Other')
    expect(generic).toBeInstanceOf(ResponseError)
    expect(generic.message).toBe('Other')
  })
})

describe('Model.transaction()', () => {
  class Book extends Model {}

  createAdapter({ Book })

  it('runs handlers with a passed transaction', async () => {
    const trx = {} as objection.Transaction
    const handler = vi.fn(async () => 'done')
    expect(await Book.transaction(trx, handler)).toBe('done')
    expect(handler).toHaveBeenCalledWith(trx)
    const book = new Book()
    expect(await book.$transaction(trx, handler)).toBe('done')
  })

  it('limits concurrency to one inside transactions', () => {
    expect(Book.getConcurrency({ isTransaction: true } as Knex)).toBe(1)
    expect(Book.getConcurrency(Book.knex())).toBeGreaterThan(1)
  })
})

describe('Model relation accessors', () => {
  class Team extends Model {
    declare static $members: RelationAccessor
    declare static $captain: RelationAccessor

    static properties = {
      name: { type: 'string' }
    }

    static relations: ModelRelations = {
      members: {
        relation: 'manyToMany',
        from: 'Team.id',
        to: 'Member.id'
      },
      captain: {
        relation: 'belongsTo',
        from: 'Team.captainId',
        to: 'Member.id'
      }
    }
  }

  class Member extends Model {
    static properties = {
      name: { type: 'string' }
    }
  }

  createAdapter({ Team, Member })

  it('exposes cached relation accessors on the class', () => {
    const accessor = Team.$members
    expect(accessor).toBeInstanceOf(RelationAccessor)
    expect(accessor.name).toBe('members')
    expect(accessor.relation).toBe(Team.getRelation('members'))
    expect(accessor.modelClass).toBe(Team)
    expect(accessor.model).toBe(null)
    expect(Team.$members).toBe(accessor)
  })

  it('exposes cached relation accessors on instances', () => {
    const team = new Team({ id: 1 })
    const accessor = team.$captain
    expect(accessor.model).toBe(team)
    expect(accessor.modelClass).toBe(null)
    expect(team.$captain).toBe(accessor)
    expect(new Team({ id: 2 }).$captain).not.toBe(accessor)
    expect(Object.keys(team)).not.toContain('$captain')
  })

  it('creates related queries for instances', () => {
    const query = new Team({ id: 1, captainId: 5 }).$captain.query()
    expect(toSQL(query)).toBe(
      'select "Member".* from "Member" where "Member"."id" in ($1)'
    )
  })

  it('creates related queries for the class', () => {
    const query = Team.$members.query().for(1)
    expect(toSQL(query)).toMatch(
      /^select "members"\.\* from "Member" as "members" inner join "TeamMember"/
    )
  })

  it('exposes query builder methods on accessors', () => {
    const team = new Team({ id: 1, captainId: 5 })
    expect(toSQL(team.$captain.where('name', 'Ada'))).toBe(
      'select "Member".* from "Member" ' +
      'where "Member"."id" in ($1) and "Member"."name" = $2'
    )
  })

  it('exposes join model classes with query builder methods', () => {
    const { joinModelClass } = Team.$members
    expect(joinModelClass!.tableName).toBe('TeamMember')
    // The query builder methods are mixed into model classes untyped:
    expect(typeof (joinModelClass as PlainObject).where).toBe('function')
    expect(Team.$members.joinModelClass).toBe(joinModelClass)
    expect(Team.$captain.joinModelClass).toBe(null)
  })

  it('throws when relation accessors clash with existing properties', () => {
    class Club extends Model {
      static relations: ModelRelations = {
        members: {
          relation: 'hasMany',
          from: 'Club.id',
          to: 'Person.clubId'
        }
      }

      get $members() {
        return []
      }
    }

    class Person extends Model {}

    let error!: RelationError
    try {
      createAdapter({ Club, Person })
    } catch (err) {
      error = err as RelationError
    }
    expect(error).toBeInstanceOf(RelationError)
    expect(error.message).toBe(
      `Model 'Club' already defines a property with name '$members' that ` +
      `clashes with the relation accessor.`
    )
  })

  it('wraps errors of relations to plain Objection.js models', () => {
    class Member extends objection.Model {
      static tableName = 'Member'
    }
    class Club extends Model {
      static relations: ModelRelations = {
        members: {
          relation: objection.Model.HasManyRelation,
          modelClass: Member,
          join: { from: 'Club.id', to: 'Member.clubId' }
        }
      }
    }

    let error!: RelationError
    try {
      createAdapter({ Club })
    } catch (err) {
      error = err as RelationError
    }
    expect(error).toBeInstanceOf(RelationError)
    expect(error.message).toMatch(/getRelatedRelations is not a function/)
  })

  it('wraps relation configuration errors in relation errors', () => {
    class Club extends Model {
      static relations: ModelRelations = {
        members: {
          relation: 'hasMany',
          from: 'Club.id',
          to: 'Person.clubId'
        }
      }
    }

    let error!: RelationError
    try {
      createAdapter({ Club })
    } catch (err) {
      error = err as RelationError
    }
    expect(error).toBeInstanceOf(RelationError)
    expect(error.message).toBe(
      'Club.relations.members: Unknown model reference: Person.clubId'
    )
  })
})

describe('Model.query()', () => {
  class Book extends Model {}

  createAdapter({ Book })

  it('creates Dito.js query builders', () => {
    expect(Book.query().constructor).toBe(Book.QueryBuilder)
    expect(Book.useLimitInFirst).toBe(true)
    expect(objection.Model.isPrototypeOf(Book)).toBe(true)
  })

  it('selects the columns of modifiers that start with @', () => {
    expect(toSQL(Book.query().modify('@title'))).toBe(
      'select "title" from "Book"'
    )
  })

  it('rejects unknown modifiers', () => {
    expect(() => Book.query().modify('missing')).toThrow(
      'Unable to determine modify function from provided value: "missing".'
    )
  })
})

describe('bundled models', () => {
  it('have class names and table names', () => {
    expect(AssetModel.name).toBe('AssetModel')
    expect(AssetModel.tableName).toBe('Asset')
    expect(CredentialModel.name).toBe('CredentialModel')
    expect(CredentialModel.tableName).toBe('Credential')
    expect(SessionModel.name).toBe('SessionModel')
    expect(SessionModel.tableName).toBe('Session')
    expect(TimestampedModel.name).toBe('TimestampedModel')
    expect(TimestampedModel.tableName).toBe('Timestamped')
    expect(UserModel.name).toBe('UserModel')
    expect(UserModel.tableName).toBe('User')
  })

  describe('credential model of user models', () => {
    const setupModels = async (models: (typeof Model)[]) => {
      const adapter = createObjectionAdapter(
        new Application({ config: { log: { silent: true } } }),
        { knex: { client: 'pg' }, models }
      )
      await adapter.setupModels()
    }

    it('finds the model with `CredentialMixin`', async () => {
      class Member extends UserModel {}
      class Credential extends CredentialMixin(Model) {}
      await setupModels([Member, Credential])
      expect((Member as unknown as UserModelClass).credentialClass).toBe(
        Credential
      )
    })

    it('throws with more than one', async () => {
      class Member extends UserModel {}
      class Credential extends CredentialModel {}
      class OtherCredential extends CredentialModel {}
      await expect(
        setupModels([Member, Credential, OtherCredential])
      ).rejects.toThrow(
        `Unable to find the credential model of 'Member' among 'Credential', 'OtherCredential'.`
      )
    })
  })
})
