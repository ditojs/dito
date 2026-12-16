import { DBError, wrapError } from 'objection'
import type { UsersAdapter } from '@ditojs/auth'
import { HttpError, type Adapter } from '@ditojs/next'
import {
  ResponseError,
  type Application,
  type KoaSession
} from '@ditojs/server'
import {
  createCredentials,
  createSessionStore,
  createUserSource
} from './users.ts'

// The `adapter` of `createApi()` and `createUsers()` for the models of `app`.
// `em` is the app's knex, or the transaction in transacted actions, for
// `Model.query(em)`.
export function createObjectionAdapter(app: Application) {
  return {
    connect: () => app.knex,

    async transact(c, fn) {
      const { em } = c.var
      try {
        return await app.knex.transaction(transaction => {
          c.set('em', transaction)
          // Models and services read `app.requestLocals.transaction`:
          return app.requestStorage.run(
            {
              transaction,
              logger: app.logger,
              // User models keep the session of users who change their own
              // password, and only read its value:
              session: (c.var.session?.value ?? null) as KoaSession | null
            },
            fn
          )
        })
      } finally {
        c.set('em', em)
      }
    },

    toHttpError({ error }) {
      // Models convert the errors of their queries, but errors of knex and of
      // failed commits come straight from the database driver:
      const databaseError = error instanceof Error && wrapError(error)
      const responseError =
        databaseError instanceof DBError
          ? app.createDatabaseError(databaseError)
          : error
      if (responseError instanceof ResponseError) {
        const { status = 500, message, expose = true, data } = responseError
        return new HttpError(status, {
          ...(expose && { ...data, message }),
          cause: error
        })
      }
    },

    createSessionStore: () => createSessionStore(app),
    createUserSource: model => createUserSource(app, model),
    createCredentials: model => createCredentials(app, model)
  } satisfies Adapter & UsersAdapter
}
