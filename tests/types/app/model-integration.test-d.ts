import {
  assertType,
  expectTypeOf,
  describe,
  it
} from 'vitest'
import type {
  Application,
  ApplicationConfig,
  AssetFileObject,
  Storage
} from '@ditojs/app'
import type {
  ModelAssets,
  ModelProperties,
  ModelProperty,
  ModelRelations,
  ModelRelation,
  ObjectionAdapter,
  ObjectionAdapterOptions
} from '@ditojs/objection'
import type { Schema } from '@ditojs/schema'
import { Service } from '@ditojs/app'
import { Model, UserModel } from '@ditojs/objection'
import type { RelationMapping } from 'objection'
import { z } from 'zod'
import type * as ModelsType from '../../app/models'
import { Task, Tag } from '../../app/models'

interface MailConfig {
  smtp: { host: string; port: number }
  from: string
}

class MailService extends Service<MailConfig> {
  send(_to: string, _body: string): boolean {
    return true
  }
}

declare module '@ditojs/app' {
  interface ApplicationServices {
    mail: MailService
  }
  interface ApplicationConfig {
    externalUrls?: {
      frontend: string
      backend: string
    }
  }
  interface ApplicationStorages {
    s3: Storage
  }
}

describe('ModelProperties<T> — typed property keys', () => {
  it('accepts valid properties with type arg', () => {
    class _Good extends Model {
      declare name: string

      static override properties: ModelProperties<_Good> = {
        name: { type: 'string' }
      }
    }
  })

  it('rejects unknown property keys', () => {
    class _Bad extends Model {
      declare name: string

      static override properties: ModelProperties<_Bad> = {
        name: { type: 'string' },
        // @ts-expect-error - 'unknown' is not a declared property
        unknown: { type: 'string' }
      }
    }
  })

  it('allows subclass to add properties', () => {
    class _Base extends Model {
      declare name: string

      static override properties: ModelProperties<_Base> = {
        name: { type: 'string' }
      }
    }

    class _Sub extends _Base {
      declare extra: number

      static override properties: ModelProperties<_Sub> = {
        name: { type: 'string' },
        extra: { type: 'integer' }
      }
    }
  })

  it('rejects string type for number field', () => {
    class _Bad extends Model {
      declare a: number

      static override properties: ModelProperties<_Bad> = {
        // @ts-expect-error - a is number, not string
        a: { type: 'string' }
      }
    }
  })

  it('rejects mismatched schema type for string', () => {
    class _Bad extends Model {
      declare name: string

      static override properties: ModelProperties<_Bad> = {
        // @ts-expect-error - name is string, not boolean
        name: { type: 'boolean' }
      }
    }
  })

  it('rejects mismatched schema type for boolean', () => {
    class _Bad extends Model {
      declare done: boolean

      static override properties: ModelProperties<_Bad> = {
        // @ts-expect-error - done is boolean, not string
        done: { type: 'string' }
      }
    }
  })

  it('rejects mismatched schema type for number', () => {
    class _Bad extends Model {
      declare count: number

      static override properties: ModelProperties<_Bad> = {
        // @ts-expect-error - count is number, not string
        count: { type: 'string' }
      }
    }
  })

  it('accepts integer for number field', () => {
    class _Good extends Model {
      declare count: number

      static override properties: ModelProperties<_Good> = {
        count: { type: 'integer' }
      }
    }
  })

  it('accepts text for string field', () => {
    class _Good extends Model {
      declare bio: string

      static override properties: ModelProperties<_Good> = {
        bio: { type: 'text' }
      }
    }
  })

  it('accepts tuple for tuple fields', () => {
    class _Good extends Model {
      declare version: [number, number]

      static override properties: ModelProperties<_Good> = {
        version: {
          type: 'array',
          tuple: [{ type: 'integer' }, { type: 'integer' }]
        }
      }
    }
  })

  it('accepts tuple for list fields', () => {
    class _Good extends Model {
      declare range: number[]

      static override properties: ModelProperties<_Good> = {
        range: { tuple: [{ type: 'integer' }, { minimum: 0 }] }
      }
    }
  })

  it('rejects tuples of lists that can not be converted', () => {
    class _Bad extends Model {
      declare range: number[]
      declare scores: number[]

      static override properties: ModelProperties<_Bad> = {
        // @ts-expect-error - the tuple already sets how many items there are
        range: { tuple: [{ type: 'integer' }], minItems: 1 },
        // @ts-expect-error - the tuple already sets how many items there are
        scores: { tuple: [{ type: 'integer' }], maxItems: 1 }
      }
    }
  })

  it('accepts computed tuples for lists', () => {
    const minimums = [0, 10]
    class _Good extends Model {
      declare sizes: number[]

      static override properties: ModelProperties<_Good> = {
        sizes: {
          tuple: minimums.map(minimum => ({ type: 'integer', minimum }))
        }
      }
    }
  })

  it('accepts variants, maps and unions for their fields', () => {
    class _Good extends Model {
      declare axes: Record<string, number>
      declare height: number | 'auto'

      static override properties: ModelProperties<_Good> = {
        axes: { keys: '^\\w{4}$', values: { type: 'number' } },
        height: { union: [{ type: 'number' }, { enum: ['auto'] }] }
      }
    }
  })

  it('accepts optional fields without nullable', () => {
    class _Good extends Model {
      declare name?: string
      declare nickname: string | null

      static override properties: ModelProperties<_Good> = {
        name: { type: 'string' },
        nickname: { type: 'string', nullable: true }
      }
    }
    class _Bad extends Model {
      declare nickname: string | null

      static override properties: ModelProperties<_Bad> = {
        // @ts-expect-error - null values need `nullable: true`
        nickname: { type: 'string' }
      }
    }
  })

  it('accepts functions that return the schemas of fields', () => {
    class _Good extends Model {
      declare name: string

      static override properties: ModelProperties<_Good> = {
        name: () => ({ type: 'string', required: true })
      }
    }
    class _Bad extends Model {
      declare name: string

      static override properties: ModelProperties<_Bad> = {
        // @ts-expect-error - name is a string, not a number
        name: () => ({ type: 'number' })
      }
    }
  })

  it('allows partial properties (not all keys required)', () => {
    class _Partial extends Model {
      declare name: string
      declare done: boolean

      static override properties: ModelProperties<_Partial> = {
        name: { type: 'string' }
      }
    }
  })
})

describe('Model properties — override without annotation', () => {
  it('override rejects invalid property values', () => {
    // @ts-expect-error - type must be a string
    class _Bad extends Model {
      static override properties = {
        bad: { type: 123 }
      }
    }
  })

  it('definition.properties holds the merged properties', () => {
    expectTypeOf(Task.definition.properties)
      .not.toBeAny()
    expectTypeOf(Task.definition.properties)
      .toEqualTypeOf<Record<string, any>>()
  })

  it('inferred relations are assignable to ModelRelations', () => {
    assertType<ModelRelations>(Tag.relations)
  })

  it('definition.relations holds the merged relations', () => {
    expectTypeOf(Tag.definition.relations)
      .not.toBeAny()
    expectTypeOf(Tag.definition.relations)
      .toEqualTypeOf<Record<string, any>>()
  })
})

describe('Model properties — shared', () => {
  it('accepts property with database modifiers', () => {
    assertType<ModelProperties>({
      id: {
        type: 'integer',
        primary: true,
        unsigned: true
      },
      userId: {
        type: 'integer',
        foreign: true,
        index: true,
        nullable: true
      },
      email: {
        type: 'string',
        unique: true
      }
    })
  })

  it('accepts grouped unique constraint', () => {
    assertType<ModelProperties>({
      first: { type: 'string', unique: 'name' },
      last: { type: 'string', unique: 'name' }
    })
  })

  it('rejects property with invalid type value', () => {
    assertType<ModelProperties>({
      // @ts-expect-error - type must be a string
      bad: { type: 123 }
    })
  })

  it('accepts nested object and tuple properties', () => {
    assertType<ModelProperties>({
      address: {
        type: 'object',
        properties: {
          street: { type: 'string' },
          zip: { type: 'string', nullable: true }
        }
      },
      point: {
        type: 'array',
        tuple: [{ type: 'number' }, { type: 'number' }]
      }
    })
  })

  it('accepts nested properties declared as const', () => {
    class _Good extends Model {
      static override properties = {
        role: { type: 'string', enum: ['admin', 'user'] },
        address: {
          type: 'object',
          properties: { street: { type: 'string' } }
        }
      } as const
    }
  })

  it('accepts variants, maps, unions and functions', () => {
    const section = { type: 'object', properties: {} }
    assertType<ModelProperties>({
      blocks: {
        type: 'array',
        items: {
          type: 'object',
          discriminator: 'kind',
          properties: { id: { type: 'string' } },
          variants: {
            text: () => ({ properties: { text: { type: 'string' } } }),
            image: { properties: { url: { type: 'string' } }, values: true }
          }
        }
      },
      axes: { type: 'object', keys: '^\\w{4}$', values: { type: 'number' } },
      codes: {
        type: 'object',
        keys: /^[a-z]{2}$/i,
        values: { type: 'string', pattern: /^\d+$/ }
      },
      height: { union: [{ type: 'number' }, { enum: ['auto'] }] },
      sections: { type: 'array', items: () => section },
      scan: { type: 'buffer' }
    })
  })

  it('rejects the keywords of JSON Schema', () => {
    assertType<ModelProperties>({
      // @ts-expect-error - `$ref` is not a keyword
      address: { $ref: '#Address' },
      // @ts-expect-error - `anyOf` is not a keyword
      either: { anyOf: [{ type: 'string' }, { type: 'number' }] },
      // @ts-expect-error - `discriminator` names the tag property
      cover: { variants: {}, discriminator: { propertyName: 'kind' } }
    })
  })

  it('accepts assets and model names as types', () => {
    assertType<ModelProperties>({
      cover: { type: 'asset', nullable: true },
      images: { type: 'array', items: { type: 'asset' } },
      author: { type: 'Author' }
    })
  })

  it('accepts the extensions of assets as a list or a string', () => {
    assertType<ModelAssets>({
      cover: { storage: 'covers', extensions: ['jpg', 'png'] },
      scan: { storage: 'scans', extensions: 'pdf, tiff' },
      // @ts-expect-error - patterns only work in the admin
      video: { storage: 'videos', extensions: /\.mp4$/ }
    })
  })

  it('accepts assets for the fields of files', () => {
    class _Good extends Model {
      declare cover: AssetFileObject | null
      declare images: AssetFileObject[]

      static override properties: ModelProperties<_Good> = {
        cover: { type: 'asset', nullable: true },
        images: { items: { type: 'asset' } }
      }
    }
  })

  it('accepts assets for objects of any content', () => {
    class _Good extends Model {
      declare data: Record<string, any>

      static override properties: ModelProperties<_Good> = {
        data: { type: 'asset' }
      }
    }
  })

  it('rejects assets for other fields', () => {
    class _Bad extends Model {
      declare title: string
      declare address: { street: string }

      static override properties: ModelProperties<_Bad> = {
        // @ts-expect-error - strings are not files
        title: { type: 'asset' },
        // @ts-expect-error - files have a key and a name
        address: { type: 'asset' }
      }
    }
  })
})

describe('ModelRelations<T> — typed relation keys', () => {
  it('accepts valid relation with type arg', () => {
    class _Good extends Model {
      declare items: Task[]

      static override relations: ModelRelations<_Good> = {
        items: {
          relation: 'hasMany',
          from: '_Good.id',
          to: 'Task.goodId'
        }
      }
    }
  })

  it('rejects unknown relation keys', () => {
    class _Bad extends Model {
      declare items: Task[]

      static override relations: ModelRelations<_Bad> = {
        items: {
          relation: 'hasMany',
          from: '_Bad.id',
          to: 'Task.badId'
        },
        // @ts-expect-error - 'nope' is not a declared property
        nope: {
          relation: 'hasMany',
          from: '_Bad.id',
          to: 'Task.badId'
        }
      }
    }
  })

  it('rejects non-relation properties as keys', () => {
    class _Bad extends Model {
      declare name: string
      declare items: Task[]

      static override relations: ModelRelations<_Bad> = {
        // @ts-expect-error - name is string, not a relation
        name: {
          relation: 'hasMany',
          from: '_Bad.id',
          to: 'Task.badId'
        }
      }
    }
  })

  it('allows partial relations', () => {
    class _Partial extends Model {
      declare items: Task[]
      declare tags: Tag[]

      static override relations: ModelRelations<_Partial> = {
        items: {
          relation: 'hasMany',
          from: '_Partial.id',
          to: 'Task.partialId'
        }
      }
    }
  })

  it('accepts hasOne relation for single model', () => {
    class _Good extends Model {
      declare profile: Task

      static override relations: ModelRelations<_Good> = {
        profile: {
          relation: 'hasOne',
          from: '_Good.id',
          to: 'Task.goodId'
        }
      }
    }
  })
})

describe('ModelRelations<T> — relation type narrowing', () => {
  it('accepts hasMany for array property', () => {
    class _Good extends Model {
      declare items: Task[]

      static override relations: ModelRelations<_Good> = {
        items: {
          relation: 'hasMany',
          from: '_Good.id',
          to: 'Task.goodId'
        }
      }
    }
  })

  it('accepts manyToMany for array property', () => {
    class _Good extends Model {
      declare items: Task[]

      static override relations: ModelRelations<_Good> = {
        items: {
          relation: 'manyToMany',
          from: '_Good.id',
          to: 'Task.id'
        }
      }
    }
  })

  it('rejects hasOne for array property', () => {
    class _Bad extends Model {
      declare items: Task[]

      static override relations: ModelRelations<_Bad> = {
        items: {
          // @ts-expect-error - array property can't be hasOne
          relation: 'hasOne',
          from: '_Bad.id',
          to: 'Task.badId'
        }
      }
    }
  })

  it('rejects belongsTo for array property', () => {
    class _Bad extends Model {
      declare items: Task[]

      static override relations: ModelRelations<_Bad> = {
        items: {
          // @ts-expect-error - array property can't be belongsTo
          relation: 'belongsTo',
          from: '_Bad.id',
          to: 'Task.badId'
        }
      }
    }
  })

  it('accepts belongsTo for single model', () => {
    class _Good extends Model {
      declare task: Task

      static override relations: ModelRelations<_Good> = {
        task: {
          relation: 'belongsTo',
          from: '_Good.id',
          to: 'Task.id'
        }
      }
    }
  })

  it('rejects hasMany for single model', () => {
    class _Bad extends Model {
      declare task: Task

      static override relations: ModelRelations<_Bad> = {
        task: {
          // @ts-expect-error - single model can't be hasMany
          relation: 'hasMany',
          from: '_Bad.id',
          to: 'Task.badId'
        }
      }
    }
  })

  it('rejects manyToMany for single model', () => {
    class _Bad extends Model {
      declare task: Task

      static override relations: ModelRelations<_Bad> = {
        task: {
          // @ts-expect-error - single model can't be manyToMany
          relation: 'manyToMany',
          from: '_Bad.id',
          to: 'Task.id'
        }
      }
    }
  })
})

// Models map for typed from/to tests
type TestModels = {
  Task: typeof Task
  Tag: typeof Tag
}

describe('ModelRelations<T, Models> — typed from/to', () => {
  it('accepts valid from/to strings', () => {
    class _Good extends Model {
      declare id: number
      declare tasks: Task[]

      static override relations: ModelRelations<
        _Good,
        TestModels & {
          _Good: typeof _Good
        }
      > = {
        tasks: {
          relation: 'hasMany',
          from: '_Good.id',
          to: 'Task.id'
        }
      }
    }
  })

  it('rejects invalid from model name', () => {
    class _Bad extends Model {
      declare id: number
      declare tasks: Task[]

      static override relations: ModelRelations<
        _Bad,
        TestModels & {
          _Bad: typeof _Bad
        }
      > = {
        tasks: {
          relation: 'hasMany',
          // @ts-expect-error - 'Wrong' is not a model name
          from: 'Wrong.id',
          to: 'Task.id'
        }
      }
    }
  })

  it('rejects invalid to model name', () => {
    class _Bad extends Model {
      declare id: number
      declare tasks: Task[]

      static override relations: ModelRelations<
        _Bad,
        TestModels & {
          _Bad: typeof _Bad
        }
      > = {
        tasks: {
          relation: 'hasMany',
          from: '_Bad.id',
          // @ts-expect-error - 'Wrong' is not a model name
          to: 'Wrong.id'
        }
      }
    }
  })

  it('rejects invalid property name in from', () => {
    class _Bad extends Model {
      declare id: number
      declare tasks: Task[]

      static override relations: ModelRelations<
        _Bad,
        TestModels & {
          _Bad: typeof _Bad
        }
      > = {
        tasks: {
          relation: 'hasMany',
          // @ts-expect-error - 'nope' is not a property of _Bad
          from: '_Bad.nope',
          to: 'Task.id'
        }
      }
    }
  })

  it('rejects invalid property name in to', () => {
    class _Bad extends Model {
      declare id: number
      declare tasks: Task[]

      static override relations: ModelRelations<
        _Bad,
        TestModels & {
          _Bad: typeof _Bad
        }
      > = {
        tasks: {
          relation: 'hasMany',
          from: '_Bad.id',
          // @ts-expect-error - 'nope' is not a property of Task
          to: 'Task.nope'
        }
      }
    }
  })

  it('to references related model properties', () => {
    class _Good extends Model {
      declare id: number
      declare tasks: Task[]

      static override relations: ModelRelations<
        _Good,
        TestModels & {
          _Good: typeof _Good
        }
      > = {
        tasks: {
          relation: 'hasMany',
          from: '_Good.id',
          to: 'Task.name'
        }
      }
    }
  })
})

describe('ModelRelations<T, Models> — typed through', () => {
  it('accepts valid through with known model', () => {
    class TagTask extends Model {
      declare tagId: number
      declare taskId: number
    }

    class _Good extends Model {
      declare id: number
      declare tasks: Task[]

      static override relations: ModelRelations<
        _Good,
        TestModels & {
          _Good: typeof _Good
          TagTask: typeof TagTask
        }
      > = {
        tasks: {
          relation: 'manyToMany',
          from: '_Good.id',
          to: 'Task.id',
          through: {
            from: 'TagTask.tagId',
            to: 'TagTask.taskId'
          }
        }
      }
    }
  })

  it('accepts through with unknown table name', () => {
    class _Good extends Model {
      declare id: number
      declare tasks: Task[]

      static override relations: ModelRelations<
        _Good,
        TestModels & {
          _Good: typeof _Good
        }
      > = {
        tasks: {
          relation: 'manyToMany',
          from: '_Good.id',
          to: 'Task.id',
          through: {
            from: 'goodTask.goodId',
            to: 'goodTask.taskId'
          }
        }
      }
    }
  })

  it('rejects through without dot separator', () => {
    class _Bad extends Model {
      declare id: number
      declare tasks: Task[]

      static override relations: ModelRelations<
        _Bad,
        TestModels & {
          _Bad: typeof _Bad
        }
      > = {
        tasks: {
          relation: 'manyToMany',
          from: '_Bad.id',
          to: 'Task.id',
          through: {
            // @ts-expect-error - must be 'Table.column' format
            from: 'noDot',
            to: 'goodTask.taskId'
          }
        }
      }
    }
  })

  it('rejects through: true, as joins are built without through', () => {
    class _Good extends Model {
      declare id: number
      declare tasks: Task[]

      static override relations: ModelRelations<
        _Good,
        TestModels & {
          _Good: typeof _Good
        }
      > = {
        tasks: {
          relation: 'manyToMany',
          from: '_Good.id',
          to: 'Task.id',
          // @ts-expect-error - leave out `through` for auto-generated joins
          through: true
        }
      }
    }
  })
})

describe('ModelRelations<T, Models> — import() as Models', () => {
  it('accepts import type * as ModelsType', () => {
    class _Good extends Model {
      declare id: number
      declare tasks: Task[]

      static override relations: ModelRelations<
        _Good,
        typeof ModelsType & {
          _Good: typeof _Good
        }
      > = {
        tasks: {
          relation: 'hasMany',
          from: '_Good.id',
          to: 'Task.id'
        }
      }
    }
  })

  it('rejects invalid from with import type *', () => {
    class _Bad extends Model {
      declare id: number
      declare tasks: Task[]

      static override relations: ModelRelations<
        _Bad,
        typeof ModelsType & {
          _Bad: typeof _Bad
        }
      > = {
        tasks: {
          relation: 'hasMany',
          // @ts-expect-error - 'Wrong' is not a model name
          from: 'Wrong.id',
          to: 'Task.id'
        }
      }
    }
  })

  it('accepts typeof import() (Promise-wrapped)', () => {
    class _Good extends Model {
      declare id: number
      declare tasks: Task[]

      static override relations: ModelRelations<
        _Good,
        typeof import('../../app/models.ts') & {
          _Good: typeof _Good
        }
      > = {
        tasks: {
          relation: 'hasMany',
          from: '_Good.id',
          to: 'Task.id'
        }
      }
    }
  })

  it('rejects invalid from with typeof import()', () => {
    class _Bad extends Model {
      declare id: number
      declare tasks: Task[]

      static override relations: ModelRelations<
        _Bad,
        typeof import('../../app/models.ts') & {
          _Bad: typeof _Bad
        }
      > = {
        tasks: {
          relation: 'hasMany',
          // @ts-expect-error - 'Wrong' is not a model name
          from: 'Wrong.id',
          to: 'Task.id'
        }
      }
    }
  })
})

describe('Model relations — shared', () => {
  it('relation indexer returns ModelRelation or objection mappings', () => {
    const relations = {} as ModelRelations
    expectTypeOf(relations.tasks).not.toBeAny()
    expectTypeOf(relations.tasks).toEqualTypeOf<
      ModelRelation | RelationMapping<Model>
    >()
  })

  it('rejects relation missing required fields', () => {
    // @ts-expect-error - from and to are required
    assertType<ModelRelation>({
      relation: 'manyToMany'
    })
  })
})

describe('ModelRelations — static get relations()', () => {
  it('supports getter with dynamic from/to', () => {
    class _Revisioned extends Model {
      declare previous: Model
      declare next: Model

      static override get relations(): ModelRelations<_Revisioned> {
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
    }
  })

  it('this.name is typed as string in static getter', () => {
    class _Check extends Model {
      declare previous: Model

      static override get relations(): ModelRelations<_Check> {
        expectTypeOf(this).not.toBeAny()
        expectTypeOf(this.name).not.toBeAny()
        expectTypeOf(this.name).toBeString()
        return {
          previous: {
            relation: 'belongsTo',
            from: `${this.name}.id`,
            to: `${this.name}.id`
          }
        }
      }
    }
  })

  it('rejects unknown relation keys in getter', () => {
    class _Bad extends Model {
      declare previous: Model

      static override get relations(): ModelRelations<_Bad> {
        return {
          // @ts-expect-error - 'nope' is not a declared property
          nope: {
            relation: 'belongsTo',
            from: `${this.name}.id`,
            to: `${this.name}.id`
          }
        }
      }
    }
  })
})

describe('Schema<$Value>.validate — typed data param', () => {
  it('data is typed via ModelProperty<T>', () => {
    const prop: ModelProperty<string> = {
      type: 'string',
      validate({ data }) {
        expectTypeOf(data).not.toBeAny()
        expectTypeOf(data).toBeString()
        return true
      }
    }
    assertType<ModelProperty<string>>(prop)
  })

  it('passes the app and the adapter', () => {
    const prop: ModelProperty<string> = {
      type: 'string',
      validate({ app, adapter }) {
        expectTypeOf(app).toEqualTypeOf<Application>()
        expectTypeOf(adapter).toEqualTypeOf<ObjectionAdapter>()
        return true
      }
    }
    assertType<ModelProperty<string>>(prop)
  })

  it('data flows through ModelProperties<T>', () => {
    class _Good extends Model {
      declare name: string

      static override properties: ModelProperties<_Good> = {
        name: {
          type: 'string',
          validate({ data }) {
            expectTypeOf(data).not.toBeAny()
            expectTypeOf(data).toBeString()
            return true
          }
        }
      }
    }
  })

  it('data is number for number property', () => {
    class _Good extends Model {
      declare count: number

      static override properties: ModelProperties<_Good> = {
        count: {
          type: 'integer',
          validate({ data }) {
            expectTypeOf(data).not.toBeAny()
            expectTypeOf(data).toBeNumber()
            return true
          }
        }
      }
    }
  })
})

describe('Schema<$Value> — values of all kinds', () => {
  const name: Schema<string> = { type: 'string', minLength: 1 }

  it('accepts shared schemas for optional and nullable values', () => {
    assertType<Schema<{ nick?: string; alias: string | null }>>({
      properties: { nick: name, alias: { ...name, nullable: true } }
    })
    assertType<Schema<{ alias: string | null }>>({
      // @ts-expect-error - alias can be null
      properties: { alias: name }
    })
  })

  it('passes no missing values to validate()', () => {
    assertType<Schema<string | null | undefined>>({
      nullable: true,
      validate({ data }) {
        expectTypeOf(data).toEqualTypeOf<string>()
      }
    })
  })

  it('accepts `now()` as the default of dates', () => {
    assertType<Schema<Date>>({ type: 'timestamp', default: 'now()' })
    assertType<Schema<Date | null>>({ nullable: true, default: 'now()' })
    // @ts-expect-error - other strings are not dates
    assertType<Schema<Date>>({ type: 'timestamp', default: 'today' })
    // @ts-expect-error - numbers are not dates
    assertType<Schema<number>>({ type: 'number', default: 'now()' })
  })

  it('accepts all schemas for unknown values', () => {
    assertType<Schema<unknown>>({ type: 'string', minLength: 1 })
    assertType<Schema<Record<string, unknown>>>({
      properties: { note: { type: 'string' } },
      values: true
    })
    // @ts-expect-error - no such keyword
    assertType<Schema<unknown>>({ minLenght: 1 })
  })

  it('accepts some of the keys next to `values`', () => {
    type Meta = { title: string; subtitle?: string }
    assertType<Schema<Meta>>({
      values: true,
      properties: { title: { minLength: 1 } }
    })
    assertType<Schema<Meta>>({
      values: { type: 'string' },
      properties: { title: { minLength: 1 } }
    })
    assertType<Schema<Meta & { [key: string]: unknown }>>({
      values: true,
      properties: { title: { minLength: 1 }, other: { type: 'number' } }
    })
    assertType<Schema<Meta & { [key: string]: unknown }>>({
      values: true,
      // @ts-expect-error - not a keyword of strings
      properties: { title: { minimum: 1 } }
    })
    // @ts-expect-error - other keys are refused without `values`
    assertType<Schema<Meta>>({ properties: { title: { minLength: 1 } } })
    assertType<Schema<Meta>>({
      values: true,
      // @ts-expect-error - no key of the type
      properties: { name: { type: 'string' } }
    })
  })

  it('accepts the further items of open tuples', () => {
    assertType<Schema<[string, ...number[]]>>({
      tuple: [{ type: 'string' }],
      items: { type: 'number' }
    })
    assertType<Schema<[string, number]>>({
      tuple: [{ type: 'string' }, { type: 'number' }],
      // @ts-expect-error - the tuple has no further items
      items: { type: 'number' }
    })
  })
})

describe('Model.validate', () => {
  it('receives the data, the app, the adapter and the options', () => {
    class _Good extends Model {
      static override validate({
        data,
        app,
        adapter,
        options
      }: Parameters<NonNullable<typeof Model.validate>>[0]) {
        expectTypeOf(app).toEqualTypeOf<Application>()
        expectTypeOf(adapter).toEqualTypeOf<ObjectionAdapter>()
        expectTypeOf(options).toEqualTypeOf<{
          patch: boolean
          async: boolean
          graph: boolean
        }>()
        return !data.isAvailable || data.stock > 0
      }
    }
  })

  it('may be async and return lists of errors', () => {
    class _Good extends Model {
      static override async validate() {
        return ['is invalid', { message: 'is too long', path: ['title'] }]
      }
    }
  })

  it('rejects validate in the static schema', () => {
    // @ts-expect-error - checks across properties go in `static validate()`
    class _Bad extends Model {
      static override schema = {
        validate: () => true
      }
    }
  })
})

// Kanel generates interfaces from Postgres tables:
//   type FilmId = number & { __flavor?: 'FilmId' }
//   interface Film {
//     film_id: FilmId
//     title: string
//     description: string | null
//   }
// These can be merged onto Dito Model classes via interface merging,
// so ModelProperties<T> validates schema types against DB-derived types.
describe('DB-driven model definition (Kanel pattern)', () => {
  // Simulates Kanel output from DB schema
  interface TaskRow {
    id: number
    name: string
    done: boolean
  }

  interface _DBTask extends TaskRow {}
  class _DBTask extends Model {
    static override properties: ModelProperties<_DBTask> = {
      name: { type: 'string', required: true },
      done: { type: 'boolean' }
    }
  }

  it('instance has typed properties from interface', () => {
    const task = {} as _DBTask
    expectTypeOf(task.id).not.toBeAny()
    expectTypeOf(task.id).toBeNumber()
    expectTypeOf(task.name).not.toBeAny()
    expectTypeOf(task.name).toBeString()
    expectTypeOf(task.done).not.toBeAny()
    expectTypeOf(task.done).toBeBoolean()
  })

  it('rejects schema type mismatch with DB type', () => {
    interface BadData {
      name: string
    }

    interface _BadDB extends BadData {}
    class _BadDB extends Model {
      static override properties: ModelProperties<_BadDB> = {
        // @ts-expect-error - name is string, not boolean
        name: { type: 'boolean' }
      }
    }
  })

  it('rejects unknown property not in DB type', () => {
    interface SmallData {
      name: string
    }

    interface _SmallDB extends SmallData {}
    class _SmallDB extends Model {
      static override properties: ModelProperties<_SmallDB> = {
        name: { type: 'string' },
        // @ts-expect-error - 'extra' not in SmallData
        extra: { type: 'string' }
      }
    }
  })
})

describe('Model instantiation', () => {
  it('constructor accepts record', () => {
    const task = new Task({ name: 'test', done: false })
    expectTypeOf(task).not.toBeAny()
    expectTypeOf(task).toMatchTypeOf<Model>()
  })

  it('declared properties are typed on instance', () => {
    const task = {} as Task
    expectTypeOf(task.name).toBeString()
    expectTypeOf(task.done).toBeBoolean()
  })

  it('relation property is typed as array', () => {
    const tag = {} as Tag
    expectTypeOf(tag.tasks).not.toBeAny()
    expectTypeOf(tag.tasks).toEqualTypeOf<Task[]>()
  })
})

describe('ApplicationConfig — extensible via augmentation', () => {
  it('custom config keys are typed', () => {
    const app = {} as Application
    expectTypeOf(app.config.externalUrls).not.toBeAny()
    const urls = app.config.externalUrls!
    expectTypeOf(urls.frontend).toBeString()
  })

  it('built-in config keys still work', () => {
    const app = {} as Application
    expectTypeOf(app.config.storages).not.toBeAny()
  })

  it('turns off logging or logs the schemas of named models', () => {
    assertType<ApplicationConfig>({ log: false })
    assertType<ObjectionAdapterOptions>({
      log: { schema: ['Task'], relations: true }
    })
    assertType<ApplicationConfig>({
      // @ts-expect-error - the adapter logs the schemas
      log: { schema: ['Task'] }
    })
  })

  it('leaves the session model to createUsers()', () => {
    // @ts-expect-error - `session.model` of `createUsers()` names it
    assertType<ObjectionAdapterOptions>({ session: { modelClass: Task } })
  })

  it('has no config that the application ignores', () => {
    // @ts-expect-error - `api` is read from the admin config
    assertType<ApplicationConfig>({ api: {} })
    // @ts-expect-error - `logger` is a top-level setting
    assertType<ApplicationConfig>({ app: { logger: {} } })
  })
})

describe('ApplicationServices — typed service registry', () => {
  it('app.services returns typed service', () => {
    const app = {} as Application
    expectTypeOf(app.services.mail).not.toBeAny()
    expectTypeOf(app.services.mail)
      .toEqualTypeOf<MailService>()
  })

  it('service methods are typed', () => {
    const app = {} as Application
    expectTypeOf(app.services.mail.send)
      .toBeFunction()
  })

  it('getService returns typed service', () => {
    const app = {} as Application
    const mail = app.getService('mail')
    expectTypeOf(mail).not.toBeAny()
    expectTypeOf(mail).toEqualTypeOf<MailService>()
  })
})

describe('Service<Config> — typed config', () => {
  it('config reflects the generic parameter', () => {
    const mail = {} as MailService
    expectTypeOf(mail.config).not.toBeAny()
    const config = mail.config!
    expectTypeOf(config.smtp.host).toBeString()
    expectTypeOf(config.smtp.port).toBeNumber()
    expectTypeOf(config.from).toBeString()
  })

  it('configure accepts the typed config', () => {
    const mail = {} as MailService
    mail.configure({
      smtp: { host: 'localhost', port: 587 },
      from: 'noreply@example.com'
    })
  })

  it('configure rejects wrong config shape', () => {
    const mail = {} as MailService
    // @ts-expect-error - missing required keys
    mail.configure({ wrong: true })
  })

  it('unparameterized Service has generic config', () => {
    const svc = {} as Service
    expectTypeOf(svc.config).toEqualTypeOf<Record<
      string,
      unknown
    > | null>()
  })
})

describe('ApplicationStorages — typed storage registry', () => {
  it('app.storages returns typed storage', () => {
    const app = {} as Application
    expectTypeOf(app.storages.s3).not.toBeAny()
    expectTypeOf(app.storages.s3)
      .toEqualTypeOf<Storage>()
  })

  it('getStorage returns typed storage', () => {
    const app = {} as Application
    const s3 = app.getStorage('s3')
    expectTypeOf(s3).not.toBeAny()
    expectTypeOf(s3).toEqualTypeOf<Storage>()
  })
})

describe('Model validation — formats and keywords', () => {
  it('accepts Zod schemas as the formats of the adapter', () => {
    const options: ObjectionAdapterOptions = {
      formats: { slug: z.string().regex(/^[a-z0-9-]+$/, 'must be a slug') }
    }
    assertType<ObjectionAdapterOptions>(options)
    // @ts-expect-error - formats are Zod schemas
    assertType<ObjectionAdapterOptions>({ formats: { slug: /^[a-z]+$/ } })
  })

  it(`Schema allows Dito.js' keywords`, () => {
    const schema: Schema<number> = {
      type: 'integer',
      range: [0, 100]
    }
    assertType<Schema<number>>(schema)
  })

  it(`ModelProperty allows Dito.js' keywords`, () => {
    const prop: ModelProperty<number> = {
      type: 'integer',
      range: [0, 100],
      primary: false
    }
    assertType<ModelProperty<number>>(prop)
  })

  it(`ModelProperties allows Dito.js' keywords on fields`, () => {
    class _Good extends Model {
      declare score: number

      static override properties: ModelProperties<_Good> = {
        score: {
          type: 'integer',
          range: [0, 100]
        }
      }
    }
  })
})
