import { describe, expectTypeOf, it } from 'vitest'
import { defineField, defineForm } from '@ditojs/admin'
import type {
  Field,
  FieldSchemaBase,
  ListSchema,
  SchemaByType,
  SchemaValue,
  SourceField
} from '@ditojs/admin'
import type {
  Address,
  Entry,
  Parent,
  ParentWithAddress,
  ParentWithMarkers
} from './fixtures.ts'

interface RatingSchema<$Item = any> extends FieldSchemaBase<$Item> {
  type: 'rating'
  maximum?: SchemaValue<$Item, {}, number>
}

type CardsSchema<$Item = any, $Parent = any> = Omit<
  ListSchema<$Item, $Parent>,
  'type'
> & {
  type: 'cards'
}

declare module '@ditojs/admin' {
  interface SchemaByType<$Item, $Parent> {
    rating: RatingSchema<$Item>
    cards: CardsSchema<$Item, $Parent>
  }
}

describe('Custom types', () => {
  it('adds the types of the app to the fields', () => {
    expectTypeOf<RatingSchema>().toExtend<Field>()
    expectTypeOf<SchemaByType<Entry>['rating']>().toEqualTypeOf<
      RatingSchema<Entry>
    >()
    expectTypeOf(defineField({ type: 'rating' })).toEqualTypeOf<RatingSchema>()
  })

  it('types the item of callbacks', () => {
    defineForm<Entry>({
      type: 'form',
      fields: {
        title: {
          type: 'rating',
          maximum({ item }) {
            expectTypeOf(item).toEqualTypeOf<Entry>()
            return item.title.length
          }
        }
      }
    })
  })

  it('types the item in fields that hold a related item', () => {
    defineForm<ParentWithAddress>({
      type: 'form',
      fields: {
        address: {
          type: 'rating',
          maximum({ item }) {
            expectTypeOf(item.address.city).toBeString()
            return item.title.length
          }
        }
      }
    })
  })

  it('types the item in fields that hold an array', () => {
    defineForm<Parent>({
      type: 'form',
      fields: {
        entries: {
          type: 'rating',
          maximum({ item }) {
            expectTypeOf(item).toEqualTypeOf<Parent>()
            return item.entries.length
          }
        }
      }
    })
  })

  it('types the item in own types that extend lists', () => {
    expectTypeOf<CardsSchema>().toExtend<SourceField>()
    defineForm<Parent>({
      type: 'form',
      fields: {
        entries: {
          type: 'cards',
          creatable({ item }) {
            expectTypeOf(item).toEqualTypeOf<Parent>()
            return !!item.title
          },
          itemLabel({ item }) {
            expectTypeOf(item).toEqualTypeOf<Entry>()
            return item.title
          }
        }
      }
    })
    defineForm<ParentWithAddress>({
      type: 'form',
      fields: {
        address: {
          type: 'cards',
          itemLabel({ item }) {
            expectTypeOf(item).toEqualTypeOf<Address>()
            return item.city
          }
        }
      }
    })
  })

  it('accepts the types in fields without data and in nested forms', () => {
    defineForm<ParentWithMarkers>({
      type: 'form',
      fields: {
        spacer: { type: 'rating' },
        entries: {
          type: 'list',
          form: { type: 'form', fields: { title: { type: 'rating' } } }
        }
      }
    })
  })

  it('accepts the types in buttons', () => {
    defineForm<Entry>({
      type: 'form',
      buttons: {
        rating: {
          type: 'rating',
          maximum({ item }) {
            expectTypeOf(item).toEqualTypeOf<Entry>()
            return item.title.length
          }
        },
        // Buttons without a `type` are still buttons:
        archive: {
          text: 'Archive',
          onClick({ item }) {
            expectTypeOf(item).toEqualTypeOf<Entry>()
          }
        },
        // @ts-expect-error It's `maximum`.
        stars: { type: 'rating', maximun: 5 }
      }
    })
  })

  it('rejects unknown options and types', () => {
    defineForm<Entry>({
      type: 'form',
      fields: {
        // @ts-expect-error It's `maximum`.
        title: { type: 'rating', maximun: 5 },
        // @ts-expect-error It isn't declared.
        id: { type: 'stars' }
      }
    })
  })
})
