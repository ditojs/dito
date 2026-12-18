import { expectTypeOf, assertType, describe, it } from 'vitest'
import { Model } from '@ditojs/objection'
import type {
  QueryBuilder,
  SerializedModel,
  ModelScopes,
  ModelModifiers,
  ModelModifier,
  ModelFilters,
  ModelHooks,
  ModelFilterFunction,
  ModelProperty,
  ModelRelation
} from '@ditojs/objection'
import type { View } from '@ditojs/admin'
import type { Transaction } from 'objection'
import type { Item } from './fixtures.ts'

describe('Model', () => {
  it('initialize returns void or Promise<void>', () => {
    expectTypeOf<typeof Model.initialize>()
      .returns.toEqualTypeOf<void | Promise<void>>()
  })

  it('getAttributes requires a filter function', () => {
    expectTypeOf<typeof Model.getAttributes>()
      .toBeCallableWith(
        (prop: ModelProperty) => true
      )
    expectTypeOf<typeof Model.getAttributes>()
      .parameter(0)
      .not.toBeUndefined()
  })

  it('$patch accepts Date for date fields', () => {
    interface TimestampedItem extends Model {
      title: string
      createdAt: Date
    }
    const item = {} as TimestampedItem
    item.$patch({ title: 'test' })
    item.$patch({ createdAt: new Date() })
  })

  it('$is accepts Model, null, or undefined', () => {
    const item = {} as Item
    expectTypeOf(item.$is)
      .parameter(0)
      .toEqualTypeOf<Model | null | undefined>()
    assertType<boolean>(item.$is(null))
    assertType<boolean>(item.$is(undefined))
    assertType<boolean>(item.$is({} as Item))
  })

  it('$transaction handler overload', () => {
    const item = {} as Item
    assertType<Promise<any>>(
      item.$transaction(async trx => {
        expectTypeOf(trx).not.toBeAny()
        expectTypeOf(trx).toMatchTypeOf<Transaction>()
      })
    )
  })

  it('$transaction trx + handler overload', () => {
    const item = {} as Item
    assertType<Promise<any>>(
      item.$transaction(
        {} as Transaction,
        async trx => {
          expectTypeOf(trx).not.toBeAny()
          expectTypeOf(trx)
            .toMatchTypeOf<Transaction>()
        }
      )
    )
  })

  it('static transaction overloads exist', () => {
    expectTypeOf<typeof Model.transaction>()
      .toBeCallableWith()
    expectTypeOf<typeof Model.transaction>()
      .toBeCallableWith(async (trx: any) => {})
  })

  it('scopes handler receives query and applyParentScope', () => {
    const scopes: ModelScopes<Model> = {
      active(query, applyParentScope) {
        expectTypeOf(query).not.toBeAny()
        expectTypeOf(query)
          .toMatchTypeOf<QueryBuilder<Model>>()
        expectTypeOf(applyParentScope)
          .not.toBeAny()
        expectTypeOf(applyParentScope).toEqualTypeOf<
          (
            query: QueryBuilder<Model>
          ) => QueryBuilder<Model>
        >()
        return applyParentScope(query)
      }
    }
    assertType<ModelScopes<Model>>(scopes)
  })

  it('accepts find-filter objects as scopes', () => {
    assertType<ModelScopes<Model>>({ published: { published: true } })
  })

  it('accepts hook arrays and comma-separated hook keys', () => {
    assertType<ModelHooks<Model>>({
      'before:insert': [() => {}, () => {}],
      'before:insert,before:update': () => {}
    })
  })

  it('mixes the event emitter and knex helpers into the static side', () => {
    expectTypeOf(Model.on).toBeFunction()
    expectTypeOf(Model.isPostgreSQL()).toBeBoolean()
    expectTypeOf<Model>().not.toHaveProperty('on')
    expectTypeOf<Model>().not.toHaveProperty('isPostgreSQL')
  })

  it('resolves transactions to the result of their handler', () => {
    expectTypeOf(Model.transaction(async () => 1)).toEqualTypeOf<
      Promise<number>
    >()
  })

  it('queries related models through the static relatedQuery()', () => {
    class Book extends Model {
      declare title: string
    }
    class Author extends Model {
      declare books: Book[]
    }
    const query = Author.relatedQuery('books')
    expectTypeOf(query).resolves.toEqualTypeOf<Book[]>()
    // @ts-expect-error - the query finds books, not authors
    expectTypeOf(query).resolves.toEqualTypeOf<Author[]>()
  })

  it('accepts graph options on relations', () => {
    assertType<ModelRelation>({
      relation: 'hasMany',
      from: 'Book.id',
      to: 'Chapter.bookId',
      graphOptions: { removed: 'preserve' }
    })
  })

  it('filters handler receives typed query builder', () => {
    const filter: ModelFilterFunction<Model> = (
      query,
      ...args
    ) => {
      expectTypeOf(query).not.toBeAny()
      expectTypeOf(query)
        .toMatchTypeOf<QueryBuilder<Model>>()
      return query
    }
    assertType<ModelFilterFunction<Model>>(filter)
  })

  it('hooks keys match lifecycle patterns', () => {
    const hooks: ModelHooks<Model> = {
      'before:insert'(args) {
        expectTypeOf(args).not.toBeAny()
      },
      'after:find'(args) {
        expectTypeOf(args).not.toBeAny()
      },
      'before:update'(args) {
        expectTypeOf(args).not.toBeAny()
      },
      'after:delete'(args) {
        expectTypeOf(args).not.toBeAny()
      }
    }
    assertType<ModelHooks<Model>>(hooks)
  })

  it('hooks receive the result in the shape that the query returns', () => {
    const hooks: ModelHooks<Item> = {
      'before:find'({ result }) {
        expectTypeOf(result).toEqualTypeOf<undefined>()
      },
      'after:find'({ result }) {
        expectTypeOf(result).toEqualTypeOf<Item | Item[] | undefined>()
      },
      'after:insert'({ result }) {
        expectTypeOf(result).toEqualTypeOf<Item | Item[]>()
      },
      'after:update,after:delete'({ result }) {
        expectTypeOf(result).toExtend<number | Item | Item[] | undefined>()
      }
    }
    assertType<ModelHooks<Item>>(hooks)
  })

  it('modifiers receive typed query builder', () => {
    const modifiers: ModelModifiers<Model> = {
      sharedSelects(query) {
        expectTypeOf(query).not.toBeAny()
        expectTypeOf(query).toMatchTypeOf<QueryBuilder<Model>>()
        return query.select('id', 'name')
      },
      ordered(query) {
        expectTypeOf(query).not.toBeAny()
        return query.orderBy('order')
      }
    }
    assertType<ModelModifiers<Model>>(modifiers)
  })

  it('modifier with extra args', () => {
    const modifier: ModelModifier<Model> = (query, limit) => {
      expectTypeOf(query).not.toBeAny()
      expectTypeOf(query).toMatchTypeOf<QueryBuilder<Model>>()
      query.limit(limit)
    }
    assertType<ModelModifier<Model>>(modifier)
  })

  it('static modifiers is typed', () => {
    expectTypeOf<typeof Model.modifiers>()
      .toMatchTypeOf<ModelModifiers<Model>>()
  })

  it('QueryBuilderType uses Dito QueryBuilder', () => {
    const model = {} as Model
    expectTypeOf(model.QueryBuilderType).toEqualTypeOf<
      QueryBuilder<Model, Model[]>
    >()
  })
})

describe('SerializedModel', () => {
  it('strips functions, $-prefixed, and internal keys', () => {
    interface TestModel extends Model {
      title: string
      $meta: string
    }
    type Result = SerializedModel<TestModel>
    expectTypeOf<keyof Result>()
      .toEqualTypeOf<'title'>()
  })

  it('converts Date properties to string (JSON serialization)', () => {
    interface TimestampedModel extends Model {
      createdAt: Date
      updatedAt?: Date
      timestamps: Date[]
    }
    type Result = SerializedModel<TimestampedModel>
    expectTypeOf<Result['createdAt']>()
      .toEqualTypeOf<string>()
    expectTypeOf<Result['updatedAt']>()
      .toEqualTypeOf<string | undefined>()
    expectTypeOf<Result['timestamps']>()
      .toEqualTypeOf<string[]>()
  })

  it('View<SerializedModel<T>> assignable to View<any> through Record', () => {
    interface StreamCheckModel extends Model {
      result: string
      functioning: boolean
      channelId: number
      createdAt: Date
      src: string
      logs?: Record<string, any>[]
    }
    type StreamCheck = SerializedModel<StreamCheckModel>
    const view: View<StreamCheck> = {
      type: 'view',
      fields: {
        result: { type: 'text' }
      },
      panels: {
        info: {
          type: 'panel',
          fields: {
            src: { type: 'text' }
          }
        }
      }
    }
    const views = { streamChecks: view }
    assertType<Record<string, View<any>>>(views)
  })
})
