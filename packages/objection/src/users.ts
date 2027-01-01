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
import type { ModelClass } from './models/Model.ts'
import type { UserModelClass } from './mixins/UserMixin.ts'
import { CredentialMixin } from './mixins/CredentialMixin.ts'
import { hasMixin } from '@ditojs/utils'
import type { QueryBuilder } from './query/index.ts'
import type { Knex } from 'knex'
import { getRecordId } from './getRecordId.ts'
import type { PlainObject } from './types.ts'
import {
  applyShape,
  getCheckShape,
  resolveShape,
  type Shape
} from './shapes.ts'

export interface UserSettings {
  properties: {
    username: string
    hash: string
    lastLogin: string
  }
  minPasswordLength: number
  propertyChanges: string[]
  credentialModel: ModelClass | null
}

export const defaultUserSettings: UserSettings = {
  properties: {
    username: 'username',
    hash: 'hash',
    lastLogin: 'lastLogin'
  },
  minPasswordLength: 8,
  propertyChanges: [],
  credentialModel: null
}

type UserRecord = InstanceType<typeof UserModel> & AuthUser & PlainObject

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
  options: Parameters<UsersAdapter['createUserSource']>[2] = {},
  getTransaction: () => Knex.Transaction | undefined = () => undefined
): UserSource<UserRecord> {
  const properties = {
    ...defaultUserSettings.properties,
    ...options.properties
  }
  const {
    minPasswordLength = defaultUserSettings.minPasswordLength,
    confirmedAccess: {
      propertyChanges = defaultUserSettings.propertyChanges
    } = {}
  } = options
  const { username, hash, lastLogin } = properties
  // `UserMixin` stores the hash and the last login under these names:
  if (
    hash !== defaultUserSettings.properties.hash ||
    lastLogin !== defaultUserSettings.properties.lastLogin
  ) {
    throw new Error(
      `The users of '${model.name}' store their hash in 'hash' and their ` +
      `last login in 'lastLogin'.`
    )
  }
  for (const property of [username, ...propertyChanges]) {
    if (!(property in model.definition.properties)) {
      throw new Error(
        `Unknown property '${property}' on user model '${model.name}'.`
      )
    }
  }
  adapter.setUserSettings(model, {
    properties,
    minPasswordLength,
    propertyChanges
  })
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
            [username]: true,
            [hash]: true,
            [lastLogin]: true
          }
        }
      : shape
  }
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

    async findByUsername(value) {
      const user = await createQuery().findOne(username, value)
      return user ?? null
    },

    getUsername: user => user[username],

    getHash: user => user[hash],

    getLastLogin: user => user[lastLogin],

    verifyPassword: (user, password) => user.$verifyPassword(password),

    // The password property validates the password and sets its hash:
    async setPassword(user, password) {
      await user.$query(getTransaction()).patch({ password })
    },

    async setLastLogin(user, value) {
      await user.$query(getTransaction()).patch({ [lastLogin]: value })
    },

    // Models only change hashes through the password, so write it directly:
    async setHash(user, value) {
      const knex = getTransaction() ?? model.knex()
      const count = await knex(model.tableName)
        .where({ [model.idColumn as string]: user.id, [hash]: user[hash] })
        .update({ [hash]: value })
      if (count > 0) {
        user[hash] = value
      }
      return count > 0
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
  adapter.setCredentialModel(userClass, credentialModel)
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
