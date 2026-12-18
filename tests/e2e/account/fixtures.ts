import { createUsers } from '@ditojs/auth'
import type { RequestContext } from '@ditojs/server'
import { defineModelController } from '@ditojs/objection'
import { defineScenario } from '../../utils/fixture-app.js'
import { Credential } from './models/Credential.js'
import { Session } from './models/Session.js'
import { User } from './models/User.js'

export { expect } from '@playwright/test'

// The account settings load and save the logged-in user as `users/self`:
const selfId = 'self'

// Users may only read and patch themselves:
const isSelf = ({ user, params: { id } }: RequestContext) => (
  !!user && (id === selfId || id === `${user.id}`)
)

// Log in through the users' controller instead of the stubbed session:
export const test = defineScenario({
  dirname: import.meta.dirname,
  models: { Session, User, Credential },
  users: adapter =>
    createUsers(User, {
      adapter,
      secrets: ['account-secret'],
      session: { expiresAfter: '24h' }
    }),
  controllers: ({ users }) => [
    defineModelController({
      model: User,
      path: 'users',
      resolveId: ({ user, id }) => (id === selfId ? user?.id : id),
      mixins: [users!.defineActions()],
      actions: {
        'get :id': { authorize: isSelf },
        'patch :id': { authorize: isSelf }
      }
    })
  ],
  api: { users: 'users' },
  config: { app: { normalizePaths: true } },
  adapter: {
    session: { modelClass: 'Session' },
    authentication: { credentials: { modelClass: 'Credential' } }
  },
  // The computed `password` property isn't stored in the database:
  setup: app =>
    app.adapter.knex.schema.alterTable('User', table =>
      table.dropColumn('password')
    ),
  beforeEach: async () => {
    await User.query().insert({
      username: 'ada',
      email: 'ada@example.com',
      password: 'open sesame'
    } as any)
  }
})
