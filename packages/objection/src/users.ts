import type {
  AuthUser,
  Credential,
  Credentials,
  SessionStore,
  UserSource,
  UsersAdapter
} from '@ditojs/auth'
import type { ObjectionAdapter } from './ObjectionAdapter.ts'
import type {
  CredentialModel,
  Model,
  SessionModel,
  UserModel
} from './models/index.ts'
import type { UserModelClass } from './mixins/UserMixin.ts'
import { CredentialMixin } from './mixins/CredentialMixin.ts'
import { hasMixin } from '@ditojs/utils'
import type { QueryBuilder } from './query/index.ts'
import type { Knex } from 'knex'
import { getRecordId } from './getRecordId.ts'
import {
  applyShape,
  getCheckShape,
  resolveShape,
  type Shape
} from './shapes.ts'

type UserRecord = InstanceType<typeof UserModel> & AuthUser

// The properties of the usernames of the users that `createUsers()` creates,
// for the checks of their changes:
const usernameProperties = new WeakMap<typeof Model, string>()

export function getUsernameProperty(model: typeof Model): string {
  return (
    usernameProperties.get(model) ??
    model.definition.options.usernameProperty
  )
}
// The minimum password lengths of each user model, per adapter:
const minPasswordLengths = new WeakMap<
  ObjectionAdapter,
  WeakMap<typeof Model, number>
>()

export function getMinPasswordLength(
  adapter: ObjectionAdapter | undefined,
  model: typeof Model
): number | undefined {
  return adapter && minPasswordLengths.get(adapter)?.get(model)
}

// The credential models of each user model, per adapter:
const credentialModels = new WeakMap<
  ObjectionAdapter,
  WeakMap<typeof Model, typeof Model>
>()

export function getCredentialClass(
  adapter: ObjectionAdapter | undefined,
  userClass: UserModelClass
): typeof Model | null {
  if (!adapter) return null
  const configured = credentialModels.get(adapter)?.get(userClass)
  if (configured) return configured
  const fallback = adapter.getModel('Credential')
  return fallback && hasMixin(fallback, CredentialMixin) ? fallback : null
}

type CredentialRecord = InstanceType<typeof CredentialModel> & Credential

// Store sessions with a model that uses `SessionMixin`:
export function createSessionStore(
  adapter: ObjectionAdapter,
  model?: typeof SessionModel
): SessionStore {
  const sessionModel = (model ?? adapter.getModel('Session')) as
    | typeof SessionModel
    | null
  if (!sessionModel) {
    throw new Error(
      "No model 'Session': add one, or set `session.model` in `createUsers()`."
    )
  }
  return {
    async find(id) {
      const session = await sessionModel
        .query()
        .findById(id)
        .where('expiresAt', '>', new Date())
      return session?.value ?? null
    },

    async insert(id, value, expiresAt) {
      await sessionModel.query().insert({ id, value, expiresAt })
    },

    async update(id, value, expiresAt) {
      const count = await sessionModel
        .query()
        .findById(id)
        .patch({ value, expiresAt })
      return count > 0
    },

    async delete(id) {
      await sessionModel.query().deleteById(id)
    }
  }
}

export function createUserSource(
  adapter: ObjectionAdapter,
  model: typeof UserModel,
  find: Shape | string = {},
  {
    usernameColumn,
    hashColumn,
    lastLoginColumn,
    minPasswordLength
  }: Parameters<UsersAdapter['createUserSource']>[2] = {}
): UserSource<UserRecord> {
  // `UserMixin` stores the hash and the last login under these names:
  if (
    hashColumn && hashColumn !== 'hash' ||
    lastLoginColumn && lastLoginColumn !== 'lastLogin'
  ) {
    throw new Error(
      `The users of '${model.name}' store their hash in 'hash' and their ` +
      `last login in 'lastLogin'.`
    )
  }
  const { usernameProperty: defaultProperty, passwordProperty } =
    model.definition.options
  const usernameProperty = usernameColumn ?? defaultProperty
  usernameProperties.set(model, usernameProperty)
  if (minPasswordLength !== undefined) {
    const lengthsByModel = minPasswordLengths.get(adapter) ?? new WeakMap()
    minPasswordLengths.set(adapter, lengthsByModel)
    lengthsByModel.set(model, minPasswordLength)
  } else {
    minPasswordLengths.get(adapter)?.delete(model)
  }
  // Logins and sessions read these of each user, also where `find` leaves
  // them out:
  const getShape = (): Shape => {
    const shape = resolveShape(model, find)
    return shape.properties
      ? {
          ...shape,
          properties: {
            ...shape.properties,
            ...getCheckShape(model).properties,
            [usernameProperty]: true,
            hash: true,
            lastLogin: true
          }
        }
      : shape
  }
  // Actions can change users along with other records:
  const getTransaction = () => adapter.app.requestLocals.transaction
  const createQuery = () =>
    applyShape(
      model.query(getTransaction()) as QueryBuilder<UserRecord>,
      getShape()
    )

  return {
    name: model.name,

    async findById(id) {
      const recordId = parseRecordId(model, id)
      const user =
        recordId !== null
          ? await createQuery().findById(recordId)
          : null
      return user ?? null
    },

    async findByUsername(username) {
      const user = await createQuery().findOne(usernameProperty, username)
      return user ?? null
    },

    getUsername: user => user[usernameProperty as keyof UserRecord] as string,

    getHash: user => user.hash,

    getLastLogin: user => user.lastLogin,

    verifyPassword: (user, password) =>
      user.$verifyPassword(password as string),

    // The password property validates the password and sets its hash:
    async setPassword(user, password) {
      await user
        .$query(getTransaction())
        .patch({ [passwordProperty]: password })
    },

    async setLastLogin(user, lastLogin) {
      await user.$query(getTransaction()).patch({ lastLogin })
    }
  }
}

// Store credentials with the credential model of the user model:
export function createCredentials(
  adapter: ObjectionAdapter,
  userClass: UserModelClass,
  model?: typeof Model
): Credentials {
  const { name: userModel } = userClass
  const credentialModel = model ?? adapter.getModel('Credential')
  if (!credentialModel) {
    throw new Error(
      "No model 'Credential': add one, or set `credentials.model` in " +
      '`createUsers()`.'
    )
  }
  if (!hasMixin(credentialModel, CredentialMixin)) {
    throw new Error(
      `Unable to store the credentials of '${userModel}' without a model ` +
      'with `CredentialMixin`.'
    )
  }
  // Deleted users delete their credentials through this per-adapter mapping:
  const modelsByUserClass = credentialModels.get(adapter) ?? new WeakMap()
  credentialModels.set(adapter, modelsByUserClass)
  modelsByUserClass.set(userClass, credentialModel)
  const createQuery = (transaction?: Knex.Transaction) =>
    credentialModel.query(transaction) as QueryBuilder<CredentialRecord>
  const findByUser = (
    { id }: AuthUser,
    type: string,
    transaction?: Knex.Transaction
  ) =>
    createQuery(transaction)
      .where({ type, userModel, userId: `${id}` })
      .orderBy('id')

  return {
    list: async (user, type) => findByUser(user, type),

    async findFirst(user, type) {
      const credential = await findByUser(user, type).first()
      return credential ?? null
    },

    async findByKey(type, key) {
      const credential = await createQuery().findOne({ type, userModel, key })
      return credential ?? null
    },

    insert: async ({ id }, type, values) =>
      createQuery().insertAndFetch({
        type,
        userModel,
        userId: `${id}`,
        ...values
      }),

    async update(id, values) {
      await createQuery().findById(id).patch(values)
    },

    lockFirst: (user, type, callback) =>
      adapter.knex.transaction(async transaction => {
        const credential = await findByUser(user, type, transaction)
          .first()
          .forUpdate()
        return callback(credential ?? null, async values => {
          await credential!.$query(transaction).patch(values)
        })
      }),

    async delete({ id: userId }, type, id) {
      const recordId =
        id === undefined ? undefined : parseRecordId(credentialModel, id)
      return recordId === null
        ? 0
        : createQuery()
            .where({ type, userModel, userId: `${userId}` })
            .where(recordId === undefined ? {} : { id: recordId })
            .delete()
    }
  }
}

// The ids of tampered tokens may not even fit the type of the model's id:
function parseRecordId(model: typeof Model, id: string) {
  try {
    return getRecordId(model, id)
  } catch {
    return null
  }
}
