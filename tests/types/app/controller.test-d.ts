import { assertType, describe, expectTypeOf, it } from 'vitest'
import type { MiddlewareHandler } from 'hono'
import { z } from 'zod'
import {
  createApi,
  defineAction,
  defineController,
  defineMixin,
  type DitoEnv,
  type ControllerDefinition,
  type Middleware,
  type MixinDefinition
} from '@ditojs/server'
import {
  defineListAction,
  defineModelController,
  type Model,
  type ModelVariables,
  type RelationVariables
} from '@ditojs/objection'

declare const Item: typeof Model

describe('Controller variables', () => {
  it('types inline middleware of plain mixins', () => {
    defineMixin({
      middleware: async (c, next) => {
        expectTypeOf(c.var.action).toEqualTypeOf<string>()
        await next()
      }
    })
  })

  it('gives the actions and middleware of model controllers their model', () => {
    defineModelController({
      model: Item,
      path: 'items',
      authorize: ({ model }) => {
        expectTypeOf(model).toEqualTypeOf<typeof Model>()
        return true
      },
      middleware: async (c, next) => {
        expectTypeOf(c.var.model).toEqualTypeOf<typeof Model>()
        c.set('model', Item)
        // @ts-expect-error Models only.
        c.set('model', 'item')
        // @ts-expect-error Unknown variable.
        c.set('unknown', 1)
        await next()
      },
      resolveId: ({ id }) => {
        expectTypeOf(id).toEqualTypeOf<string>()
        return id
      },
      actions: {
        'get': defineListAction(),
        'get :id': ({ id, fetchRecord }) => {
          expectTypeOf(id).toBeAny()
          return fetchRecord()
        },
        'post': defineAction({
          query: z.object({ draft: z.boolean() }),
          data: z.object({ name: z.string() }),
          handler: ({ query, data, model }) => {
            expectTypeOf(query.draft).toEqualTypeOf<boolean>()
            expectTypeOf(data.name).toEqualTypeOf<string>()
            expectTypeOf(model).toEqualTypeOf<typeof Model>()
          }
        })
      },
      relations: {
        children: {
          actions: {
            get: ({ parentId, fetchRecords }) => {
              expectTypeOf(parentId).toBeAny()
              return fetchRecords()
            }
          }
        }
      }
    })
  })

  it('accepts plain mixins and middleware in model controllers', () => {
    const honoMiddleware: MiddlewareHandler<DitoEnv> = async (_c, next) => {
      await next()
    }
    const plainMiddleware: Middleware = async (_c, next) => {
      await next()
    }
    const untypedMiddleware: MiddlewareHandler = async (_c, next) => {
      await next()
    }
    defineModelController({
      model: Item,
      path: 'items',
      middleware: [honoMiddleware, plainMiddleware, untypedMiddleware],
      mixins: [defineMixin({ authorize: true })]
    })
  })

  it('keeps the variables of model controllers next to middleware', () => {
    const cache = {} as Middleware
    defineModelController({
      model: Item,
      path: 'items',
      actions: {
        'get cached': defineAction({
          middleware: [cache],
          handler: ({ model }) => {
            expectTypeOf(model).toEqualTypeOf<typeof Model>()
          }
        })
      }
    })
  })

  it('keeps the variables of model controllers out of other controllers', () => {
    const modelMixin: MixinDefinition<ModelVariables> = {
      authorize: ({ model }) => !!model
    }
    // @ts-expect-error Plain controllers have no model.
    assertType(defineController({ path: 'items', mixins: [modelMixin] }))
    // @ts-expect-error Plain controllers have no `fetchRecords()`.
    defineController({ path: 'items', actions: { get: defineListAction() } })
  })

  it('types mixins of relations', () => {
    const relationMixin: MixinDefinition<RelationVariables> = {
      authorize: ({ model, parentId }) => !!model && parentId !== undefined
    }
    defineModelController({
      model: Item,
      path: 'items',
      relations: { children: { mixins: [relationMixin] } }
    })
    defineModelController({
      model: Item,
      path: 'items',
      // @ts-expect-error Only relations have `parentId`.
      mixins: [relationMixin]
    })
  })

  it('accepts spread plain controllers in the API', () => {
    const controller: ControllerDefinition = {
      path: 'items',
      resolveId: ({ user, id }) => (user ? id : null)
    }
    assertType(createApi({ controllers: [{ ...controller, path: 'v2' }] }))
  })

  it('keeps the variables of other adapters apart', () => {
    interface OtherVariables {
      model: string
    }
    const modelMixin: MixinDefinition<ModelVariables> = {
      authorize: ({ model }) => !!model.tableName
    }
    const other: ControllerDefinition<OtherVariables> = {
      path: 'others',
      authorize: ({ model }) => model === 'other'
    }
    assertType(other)
    assertType<ControllerDefinition<OtherVariables>>({
      path: 'others',
      // @ts-expect-error The model of the other adapter is a string.
      mixins: [modelMixin]
    })
  })
})
