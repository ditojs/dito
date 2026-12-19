import { createUsers } from '@ditojs/auth'
import { defineModelController } from '@ditojs/objection'
import { defineScenario } from '../../utils/fixture-app.js'
import { Credential } from './models/Credential.js'
import { Session } from './models/Session.js'
import { User } from './models/User.js'

export { expect } from '@playwright/test'

// Log in through the users' controller instead of the stubbed session:
export const test = defineScenario({
  dirname: import.meta.dirname,
  models: { Session, User, Credential },
  users: adapter =>
    createUsers(User, {
      adapter,
      secrets: ['account-secret'],
      session: { model: Session, expiresAfter: '24h' }
    }),
  controllers: ({ users }) => [
    // The account settings load and save the logged-in user as `users/self`,
    // and users may only read and patch themselves:
    defineModelController({
      model: User,
      path: 'users',
      mixins: [users!.defineActions()],
      actions: {
        'get :id': { authorize: users!.isSelf },
        'patch :id': { authorize: users!.isSelf }
      }
    })
  ],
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
