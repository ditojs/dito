import bcrypt from 'bcryptjs'
import { mixin, asArray, isString } from '@ditojs/utils'
import { AuthenticationError, ValidationError } from '../errors/index.ts'
import {
  getPasswordFingerprint,
  getUserIdentifier
} from '../utils/authentication.ts'
import type * as objection from 'objection'
import type { Knex } from 'knex'
import type { Model, ModelClass, ModelOptions } from '../models/Model.ts'
import type { QueryBuilder } from '../query/QueryBuilder.ts'
import type { UserModel } from '../models/UserModel.ts'
import type { Context, PlainObject } from '../types.ts'

// The statics that `UserMixin` adds, for the code that handles the users of
// any user model class, as `mixin()` returns the type of the class it receives:
export type UserModelClass = ModelClass & {
  credentialClass: ModelClass | null
  authenticate(ctx: Context): Promise<UserModel>
  sessionQuery(trx?: Knex.Transaction): QueryBuilder
  credentialQuery(trx?: Knex.Transaction): QueryBuilder
}

export const UserMixin = mixin<ModelClass>(
  Model =>
    class extends Model {
      static options: PlainObject = {
        usernameProperty: 'username',
        passwordProperty: 'password',
        // This option can be used to specify (eager) scopes to be applied when
        // the user is deserialized from the session.
        sessionScope: undefined
      }

      // The model class of `app.authentication.credentials`, set up in
      // `setup()`:
      static credentialClass: ModelClass | null = null

      // The hash that the password property set, so that only updates that set
      // the password refresh the session, with the hash they wrote:
      #passwordHash: string | null = null

      static get properties() {
        const {
          usernameProperty,
          passwordProperty
        } = this.definition.options
        return {
          [usernameProperty]: {
            type: 'string',
            required: true
          },

          // `password` isn't stored, but this is required for validation:
          [passwordProperty]: {
            type: 'string',
            computed: true,
            minLength: 1
          },

          hash: {
            type: 'string',
            hidden: true
          },

          lastLogin: {
            type: 'timestamp',
            nullable: true
          }
        }
      }

      static hooks: PlainObject = {
        // Credentials refer to their users without foreign keys, so we delete
        // them along with their users:
        async 'before:delete'(
          this: UserModelClass,
          {
            asFindQuery,
            transaction
          }: { asFindQuery(): QueryBuilder; transaction: Knex.Transaction }
        ) {
          if (this.credentialClass) {
            const users = await asFindQuery().select(
              this.getIdPropertyArray()
            )
            const userIds = users.map((user: Model) => `${user.$id()}`)
            await this.credentialQuery(transaction)
              .whereIn('userId', userIds)
              .delete()
          }
        }
      }

      async $verifyPassword(password: unknown) {
        return verifyPassword(password, this.hash)
      }

      $hasRole(...roles: string[]) {
        // Support an optional `roles` array on the model that can contain roles
        return this.roles?.find((role: string) => roles.includes(role)) || false
      }

      $hasOwner(owner: Model) {
        return this.$is(owner)
      }

      $isLoggedIn(ctx: Context) {
        return this.$is(ctx.state.user)
      }

      // @override
      async $afterUpdate(
        opt: ModelOptions & { old?: Model },
        queryContext: objection.QueryContext
      ) {
        await super.$afterUpdate(opt, queryContext)
        // When users change their own password, we keep the session of the
        // request while their other sessions end. Instance queries patch with
        // separate models, so the user is the instance in `opt.old`:
        const hash = this.#passwordHash
        if (hash) {
          this.#passwordHash = null
          const { passport } = this.constructor.app.requestLocals.session ?? {}
          if (passport?.user === getUserIdentifier(opt.old ?? this)) {
            passport.passwordFingerprint = getPasswordFingerprint(hash)
          }
        }
      }

      // @override
      $parseJson(json: PlainObject, options: ModelOptions = {}) {
        const { trusted = false } = options
        // Hashes are only set through the password property, or come from the
        // database:
        if (!trusted && json.hash !== undefined) {
          const { passwordProperty } = this.constructor.definition.options
          throw new ValidationError({
            type: 'BodyValidation',
            message: `Unable to change 'hash', change '${
              passwordProperty
            }' instead.`
          })
        }
        return super.$parseJson(json, options)
      }

      // @override
      $clone(options?: objection.CloneOptions) {
        const clone = super.$clone(options)
        // Graph saves write clones of the models that received the password:
        clone.#passwordHash = this.#passwordHash
        return clone
      }

      static setup() {
        super.setup()
        const { passwordProperty } = this.definition.options
        Object.defineProperty(this.prototype, passwordProperty, {
          get() {
            // Nice try ;)
            return undefined
          },

          // The anonymous mixin class can't be named for the type of `this`:
          set(this: any, password: string) {
            this.hash = this.#passwordHash = bcrypt.hashSync(
              password,
              hashRounds
            )
          },

          configurable: true
        })
        const { modelClass } = (
          this.app.config.app.authentication?.credentials ?? {}
        )
        if (modelClass) {
          // `isString()` also accepts `String` objects, which the lookup
          // converts:
          this.credentialClass = isString(modelClass)
            ? this.app.models[modelClass as string]
            : modelClass
          if (!this.credentialClass) {
            throw new Error(
              `Unable to find credential model class: '${modelClass}'.`
            )
          }
        }
      }

      static async authenticate(ctx: Context) {
        const {
          usernameProperty,
          passwordProperty
        }: Record<string, string> = this.definition.options
        // koa-bodyparser types the parsed body as unknown:
        const {
          [usernameProperty]: username,
          [passwordProperty]: password
        } = ctx.request.body as PlainObject
        if (username && password) {
          // Usernames that aren't strings are compared like unknown ones:
          const user = isString(username)
            ? await this.sessionQuery(ctx.transaction).findOne(
                usernameProperty,
                username
              )
            : null
          const isValid = user
            ? await user.$verifyPassword(password)
            : await verifyPassword(password, null)
          if (isValid) {
            return user
          } else {
            throw new AuthenticationError('Password or username is incorrect')
          }
        } else {
          throw new AuthenticationError({
            message: 'Missing credentials',
            status: 400
          })
        }
      }

      static sessionQuery(trx?: Knex.Transaction) {
        return this.query(trx).withScope(
          ...asArray(this.definition.options.sessionScope)
        )
      }

      static credentialQuery(trx?: Knex.Transaction) {
        return this.credentialClass!.query(trx).where('userModel', this.name)
      }
    }
)

// The cost of the password hashes, also of the dummy one:
const hashRounds = 10
let dummyHash: string | null = null

// Compare against a dummy hash for unknown users and users without a password,
// e.g. invited ones, so that the time of the answer doesn't tell which
// usernames exist. Passwords that aren't strings are just wrong:
async function verifyPassword(password: unknown, hash?: string | null) {
  dummyHash ??= await bcrypt.hash('', hashRounds)
  return (
    isString(password) &&
    // `isString()` also accepts `String` objects, which bcrypt converts:
    (await bcrypt.compare(password as string, hash || dummyHash)) &&
    !!hash
  )
}
