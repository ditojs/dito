import { expectTypeOf } from 'vitest'
import { defineController, type User } from '@ditojs/server'

interface Editor extends User {
  id: number
  email: string
}

// Apps name the type of their users once, for all controllers:
declare module '@ditojs/server' {
  interface DitoVariables {
    user: Editor | null
  }
}

defineController({
  path: 'profile',
  authorize: ({ user }) => {
    expectTypeOf(user).toEqualTypeOf<Editor | null>()
    return !!user
  },
  middleware: async (c, next) => {
    expectTypeOf(c.var.user).toEqualTypeOf<Editor | null>()
    await next()
  },
  actions: {
    'get': ({ user }) => {
      expectTypeOf(user).toEqualTypeOf<Editor | null>()
    },
    // Roles leave the `null`, as actions can replace the `authorize` of layers:
    'get drafts': {
      authorize: 'editor',
      handler: ({ user }) => {
        expectTypeOf(user).toEqualTypeOf<Editor | null>()
      }
    }
  }
})
