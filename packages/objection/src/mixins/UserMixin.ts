import bcrypt from 'bcryptjs'
import { mixin, hasMixin, isString } from '@ditojs/utils'
import { AuthenticationError, ValidationError } from '@ditojs/app'
import type * as objection from 'objection'
import type { Knex } from 'knex'
import type { Constructor } from 'type-fest'
import type { Model, ModelClass, ModelOptions } from '../models/Model.ts'
import { CredentialMixin } from './CredentialMixin.ts'
import type { QueryBuilder } from '../query/QueryBuilder.ts'
import type { UserModel } from '../models/UserModel.ts'
import type { PlainObject } from '../types.ts'

// The statics that `UserMixin` adds, for the code that handles the users of
// any user model class, as `mixin()` returns the type of the class it receives:
export type UserModelClass = ModelClass & {
  credentialClass: ModelClass | null
  credentialQuery(trx?: Knex.Transaction): QueryBuilder
}

export const UserMixin = mixin<ModelClass>(
  Model =>
    class extends Model {
      static options: PlainObject = {
        usernameProperty: 'username',
        passwordProperty: 'password'
      }

      // The model with `CredentialMixin` among those of the adapter, set up in
      // `setup()`:
      static credentialClass: ModelClass | null = null

      // The plain password and its hash set through the password property, so
      // graph writes can validate the password and only password updates
      // refresh the session:
      #password: unknown = undefined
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
            minLength: 8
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
          this.constructor.app.requestLocals.refreshSession?.(
            opt.old ?? this,
            hash
          )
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
      $beforeValidate(
        jsonSchema: objection.JSONSchema,
        json: PlainObject,
        options: ModelOptions
      ) {
        const { passwordProperty } = this.constructor.definition.options
        // Graph writes validate shallow clones of instances where the password
        // setter already ran without an own property on `json`:
        if (
          json !== this &&
          this.#password !== undefined &&
          !Object.hasOwn(json, passwordProperty)
        ) {
          Object.defineProperty(json, passwordProperty, {
            value: this.#password,
            enumerable: true,
            configurable: true,
            writable: true
          })
        }
        return super.$beforeValidate(jsonSchema, json, options)
      }

      // @override
      $clone(options?: objection.CloneOptions) {
        const clone = super.$clone(options)
        // Graph saves write clones of the models that received the password:
        clone.#password = this.#password
        clone.#passwordHash = this.#passwordHash
        return clone
      }

      static setup() {
        super.setup()
        const { passwordProperty } = this.definition.options
        // Models that define `hash` again replace the property:
        if (!this.definition.properties.hash.hidden) {
          throw new Error(
            `Unable to use 'hash' of '${this.name}' without \`hidden\`.`
          )
        }
        Object.defineProperty(this.prototype, passwordProperty, {
          get() {
            // Nice try ;)
            return undefined
          },

          // The anonymous mixin class can't be named for the type of `this`:
          set(this: any, password: string) {
            this.#password = password
            if (typeof password === 'string') {
              this.hash = this.#passwordHash = bcrypt.hashSync(
                password,
                hashRounds
              )
            }
          },

          configurable: true
        })
        // The credentials of all user models share the one credential model:
        const credentialClasses = Object.values(this.adapter.models).filter(
          model => hasMixin(model, CredentialMixin)
        )
        if (credentialClasses.length > 1) {
          const names = credentialClasses.map(({ name }) => `'${name}'`)
          throw new Error(
            `Unable to find the credential model of '${this.name}' among ` +
            `${names.join(', ')}.`
          )
        }
        this.credentialClass = credentialClasses[0] ?? null
      }

      static credentialQuery(trx?: Knex.Transaction) {
        return this.credentialClass!.query(trx).where('userModel', this.name)
      }
    }
) as <T extends Constructor<{}>>(
  target: T
) => T &
  Constructor<{
    username: string
    password: string
    hash: string
    lastLogin?: Date

    $verifyPassword(password: string): Promise<boolean>
  }> & {
    options?: {
      usernameProperty?: string
      passwordProperty?: string
    }

    /** Defines the password property that sets the hash. */
    setup(): void
  }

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
