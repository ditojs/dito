import { expectTypeOf } from 'vitest'
import { z } from 'zod'
import {
  defineAction,
  defineController,
  defineMixin,
  type Authorize,
  type MixinDefinition,
  type RequestContext,
  type User
} from '@ditojs/server'
import type { Users } from '@ditojs/auth'
import { defineModelController } from '@ditojs/drizzle'
import { Book } from './models.ts'

interface Editor extends User {
  id: number
  email: string
}

interface Admin extends Editor {
  level: number
}

// Apps name the type of their users once, for all controllers:
declare module '@ditojs/server' {
  interface DitoVariables {
    user: Editor | null
  }
}

type UserContext = Pick<RequestContext, 'user'>

const isEditor = ({ user }: UserContext) => !!user
const isSignedIn = (context: UserContext): context is { user: Editor } =>
  !!context.user
const isAdmin = (context: UserContext): context is { user: Admin } => (
  !!context.user && 'level' in context.user
)
const hasParams = (
  context: RequestContext
): context is RequestContext & { params: { token: string } } => (
  'token' in context.params
)

const data = z.object({ title: z.string() })

// The `authorize` of the controller types the user of its actions:
defineController({
  path: 'drafts',
  authorize: ['editor', 'admin'],
  middleware: async (c, next) => {
    expectTypeOf(c.var.user).toEqualTypeOf<Editor | null>()
    await next()
  },
  actions: {
    'get': ({ user }) => {
      expectTypeOf(user).toEqualTypeOf<Editor>()
    },
    async 'get list'({ user, req }) {
      expectTypeOf(user).toEqualTypeOf<Editor>()
      expectTypeOf(req.url).toEqualTypeOf<string>()
    },
    'post': {
      data,
      handler: ({ user }) => {
        expectTypeOf(user).toEqualTypeOf<Editor>()
      }
    },
    'get next': true,
    // The `authorize` of an action replaces the one of the controller:
    'get public': {
      authorize: true,
      handler: ({ user }) => {
        expectTypeOf(user).toEqualTypeOf<Editor | null>()
      }
    },
    'get admin': {
      authorize: isAdmin,
      handler: ({ user }) => {
        expectTypeOf(user).toEqualTypeOf<Admin>()
      }
    }
  }
})

// Type guards type the user, other functions leave the `null`:
defineController({
  path: 'profile',
  authorize: isSignedIn,
  actions: {
    get: ({ user }) => {
      expectTypeOf(user).toEqualTypeOf<Editor>()
    }
  }
})

defineController({
  path: 'profile',
  authorize: ({ user }) => {
    expectTypeOf(user).toEqualTypeOf<Editor | null>()
    return !!user
  },
  actions: {
    get: ({ user }) => {
      expectTypeOf(user).toEqualTypeOf<Editor | null>()
    }
  }
})

declare const authorize: Authorize

defineController({
  path: 'books',
  authorize: true,
  actions: {
    'get': ({ user }) => {
      expectTypeOf(user).toEqualTypeOf<Editor | null>()
    },
    'get role': {
      authorize: 'editor',
      handler: ({ user }) => {
        expectTypeOf(user).toEqualTypeOf<Editor>()
      }
    },
    'get guards': {
      authorize: ['editor', isAdmin],
      handler: ({ user }) => {
        expectTypeOf(user).toEqualTypeOf<Editor | Admin>()
      }
    },
    'get list': {
      authorize: ['editor', isEditor],
      handler: ({ user }) => {
        expectTypeOf(user).toEqualTypeOf<Editor | null>()
      }
    },
    'get async': {
      authorize: async ({ user }) => !!user,
      handler: ({ user }) => {
        expectTypeOf(user).toEqualTypeOf<Editor | null>()
      }
    },
    // Guards of other members don't tell about the user:
    'get token': {
      authorize: hasParams,
      handler: ({ user }) => {
        expectTypeOf(user).toEqualTypeOf<Editor | null>()
      }
    },
    'get any': {
      authorize,
      handler: ({ user }) => {
        expectTypeOf(user).toEqualTypeOf<Editor | null>()
      }
    }
  }
})

// `defineAction()` only sees its own `authorize`, not that of the controller:
defineController({
  path: 'books',
  authorize: 'editor',
  actions: {
    'post': defineAction({
      authorize: 'editor',
      data,
      handler: ({ user, data }) => {
        expectTypeOf(user).toEqualTypeOf<Editor>()
        expectTypeOf(data).toEqualTypeOf<{ title: string }>()
      }
    }),
    'post draft': defineAction({
      data,
      handler: ({ user }) => {
        expectTypeOf(user).toEqualTypeOf<Editor | null>()
      }
    })
  }
})

// Mixins only type the user of `defineAction()`:
defineMixin({
  authorize: 'editor',
  actions: {
    'get': {
      authorize: 'editor',
      handler: ({ user }) => {
        expectTypeOf(user).toEqualTypeOf<Editor | null>()
      }
    },
    'get drafts': defineAction({
      authorize: 'editor',
      handler: ({ user }) => {
        expectTypeOf(user).toEqualTypeOf<Editor>()
      }
    })
  }
})

// Actions of mixins can have an `authorize` that lets anyone in, so only that
// of the action itself counts:
const mixin = defineMixin({
  actions: { get: { authorize: true, handler: () => [] } }
})

defineController({
  path: 'books',
  authorize: 'editor',
  mixins: [mixin],
  actions: {
    'get': ({ user }) => {
      expectTypeOf(user).toEqualTypeOf<Editor | null>()
    },
    'get drafts': {
      authorize: 'editor',
      handler: ({ user }) => {
        expectTypeOf(user).toEqualTypeOf<Editor>()
      }
    }
  }
})

defineController({
  path: 'books',
  authorize: 'editor',
  mixins: [
    {
      actions: {
        get: ({ user }) => {
          expectTypeOf(user).toEqualTypeOf<Editor | null>()
        }
      }
    }
  ],
  actions: {
    get: ({ user }) => {
      expectTypeOf(user).toEqualTypeOf<Editor | null>()
    }
  }
})

declare const mixins: MixinDefinition[]

defineController({
  path: 'books',
  authorize: 'editor',
  mixins,
  actions: {
    get: ({ user }) => {
      expectTypeOf(user).toEqualTypeOf<Editor | null>()
    }
  }
})

// Model controllers do the same, and keep their own variables:
defineModelController({
  path: 'books',
  model: Book,
  authorize: ['editor'],
  find: { properties: { id: true } },
  actions: {
    'get': true,
    'get :id': async ({ user, id, next }) => {
      expectTypeOf(user).toEqualTypeOf<Editor>()
      expectTypeOf(id).toEqualTypeOf<number>()
      expectTypeOf(await next()).toEqualTypeOf<{ id: number }>()
    },
    'patch :id': {
      authorize: isAdmin,
      handler: async ({ user, next, fetchRecord }) => {
        expectTypeOf(user).toEqualTypeOf<Admin>()
        expectTypeOf(await next()).toEqualTypeOf<{ id: number }>()
        expectTypeOf(await fetchRecord()).toEqualTypeOf<{ id: number }>()
      }
    },
    'delete :id': {
      authorize: true,
      handler: async ({ user, next }) => {
        expectTypeOf(user).toEqualTypeOf<Editor | null>()
        expectTypeOf(await next()).toEqualTypeOf<{ count: number }>()
      }
    },
    'post :id/publish': defineAction({
      authorize: 'admin',
      data,
      handler: ({ user, model }) => {
        expectTypeOf(user).toEqualTypeOf<Editor>()
        expectTypeOf(model.name).toEqualTypeOf<string>()
      }
    }),
    'post :id/copy': defineAction({
      data,
      handler: ({ user }) => {
        expectTypeOf(user).toEqualTypeOf<Editor | null>()
      }
    })
  }
})

defineModelController({
  path: 'books',
  model: Book,
  authorize: 'editor',
  mixins: [
    {
      actions: {
        'get :id': ({ model }) => {
          expectTypeOf(model.name).toEqualTypeOf<string>()
        }
      }
    }
  ],
  actions: {
    'get :id': ({ user }) => {
      expectTypeOf(user).toEqualTypeOf<Editor | null>()
    }
  }
})

// The same as in mixins goes for relations:
defineModelController({
  path: 'books',
  model: Book,
  authorize: 'editor',
  relations: {
    editions: {
      actions: {
        'get': ({ user }) => {
          expectTypeOf(user).toEqualTypeOf<Editor | null>()
        },
        'get :id': defineAction({
          authorize: 'editor',
          handler: ({ user }) => {
            expectTypeOf(user).toEqualTypeOf<Editor>()
          }
        })
      }
    }
  }
})

declare const users: Users<Editor>

defineModelController({
  path: 'books',
  model: Book,
  authorize: ['admin', users.isSelf],
  actions: {
    'get :id': ({ user }) => {
      expectTypeOf(user).toEqualTypeOf<Editor>()
    }
  }
})

// Wrong settings are still reported:
const handler = () => []
// @ts-expect-error Unknown method.
defineController({ path: 'books', actions: { gett: handler } })
defineController({
  path: 'books',
  // @ts-expect-error Unknown setting.
  actions: { get: { transactd: true, handler } }
})
defineController({
  path: 'books',
  // @ts-expect-error Unknown setting, next to a known `authorize`.
  actions: { get: { authorize: 'editor', transactd: true, handler } }
})
// @ts-expect-error Invalid `authorize`.
defineController({ path: 'books', actions: { get: { authorize: 1, handler } } })
// @ts-expect-error Invalid `authorize`.
defineController({ path: 'books', authorize: 1 })
defineModelController({
  path: 'books',
  model: Book,
  // @ts-expect-error Unknown method.
  actions: { gett: handler }
})
defineController({
  path: 'books',
  // @ts-expect-error Unknown setting of a mixin.
  mixins: [{ transactd: true, actions: { get: handler } }]
})
defineModelController({
  path: 'books',
  model: Book,
  // @ts-expect-error Unknown setting of a mixin.
  mixins: [{ transactd: true, actions: { get: handler } }]
})
