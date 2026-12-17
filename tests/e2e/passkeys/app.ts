import { createUsers } from '@ditojs/auth'
import { defineController } from '@ditojs/next'
import type { Application } from '@ditojs/server'
import type { Knex } from 'knex'
import type { ScenarioOptions } from '../../utils/fixture-app.js'
import { Credential } from './models/Credential.js'
import { Session } from './models/Session.js'
import { User } from './models/User.js'

// The links of the password reset emails, which the tests open:
export const sentPasswordResets: string[] = []

// The app of the scenario, which the admin's unit tests start too:
export const scenario = {
  models: { Session, User, Credential },
  // Passkeys and TOTP need the credentials of the users:
  users: adapter =>
    createUsers(User, {
      adapter,
      secrets: ['passkeys-secret'],
      session: { expiresAfter: '24h' }
    }),
  // The admin loads the user of the session through `get self`:
  controllers: ({ users }) => [
    defineController({
      path: 'users',
      mixins: [
        users!.defineActions({
          name: 'Example',
          // The passkeys belong to the domain of the requests, `localhost`:
          passkeys: true,
          totp: { secret: 'totp-secret' },
          passwordReset: {
            // The tests open the token of the links on the admin's own URL:
            confirmUrl: 'http://localhost/admin/#password-reset={token}',
            send({ url }) {
              sentPasswordResets.push(url)
            }
          }
        })
      ]
    })
  ],
  config: {
    app: {
      normalizePaths: true,
      session: { modelClass: 'Session' },
      authentication: { credentials: { modelClass: 'Credential' } }
    }
  },

  setup: async (app: Application & { knex: Knex }) => {
    // The computed `password` property isn't stored in the database:
    await app.knex.schema.alterTable('User', table =>
      table.dropColumn('password')
    )
  },

  beforeEach: async () => {
    sentPasswordResets.length = 0
    await User.query().insert({ username: 'ada', password: 'secret' } as any)
  }
} satisfies Omit<ScenarioOptions, 'dirname'>
