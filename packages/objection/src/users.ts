import type {
  AuthUser,
  Credential,
  Credentials,
  SessionStore,
  UserSource
} from '@ditojs/auth'
import type { ObjectionAdapter } from './ObjectionAdapter.ts'
import type {
  CredentialModel,
  Model,
  SessionModel,
  UserModel
} from './models/index.ts'
import type { QueryBuilder } from './query/index.ts'
import { isObject } from '@ditojs/utils'
import type { Knex } from 'knex'
import { getRecordId } from './getRecordId.ts'
import {
  applyShape,
  getCheckShape,
  resolveShape,
  type Shape
} from './shapes.ts'

type UserRecord = InstanceType<typeof UserModel> & AuthUser
type CredentialRecord = InstanceType<typeof CredentialModel> & Credential
// The type of model classes in the application's configuration:
type ModelClass = NonNullable<ReturnType<ObjectionAdapter['getModel']>>

// Store sessions with the model class of the adapter's `session`:
export function createSessionStore(adapter: ObjectionAdapter): SessionStore {
  const { session } = adapter.config
  const model = getModelClass<typeof SessionModel>(
    adapter,
    'session',
    isObject(session) ? session.modelClass : undefined
  )

  return {
    async find(id) {
      const session = await model
        .query()
        .findById(id)
        .where('expiresAt', '>', new Date())
      return session?.value ?? null
    },

    async insert(id, value, expiresAt) {
      await model.query().insert({ id, value, expiresAt })
    },

    async update(id, value, expiresAt) {
      const count = await model.query().findById(id).patch({ value, expiresAt })
      return count > 0
    },

    async delete(id) {
      await model.query().deleteById(id)
    }
  }
}

export function createUserSource(
  adapter: ObjectionAdapter,
  model: typeof UserModel,
  find: Shape | string = {}
): UserSource<UserRecord> {
  const { usernameProperty, passwordProperty } = model.definition.options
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

// Store credentials with the model class of `authentication.credentials`:
export function createCredentials(
  adapter: ObjectionAdapter,
  { name: userModel }: typeof UserModel
): Credentials {
  const model = getModelClass(
    adapter,
    'authentication.credentials',
    adapter.config.authentication?.credentials?.modelClass
  )
  const createQuery = (transaction?: Knex.Transaction) =>
    model.query(transaction) as QueryBuilder<CredentialRecord>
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
      const recordId = id === undefined ? undefined : parseRecordId(model, id)
      return recordId === null
        ? 0
        : createQuery()
            .where({ type, userModel, userId: `${userId}` })
            .where(recordId === undefined ? {} : { id: recordId })
            .delete()
    }
  }
}

function getModelClass<T = typeof Model>(
  adapter: ObjectionAdapter,
  setting: string,
  modelClass: string | ModelClass | undefined
) {
  const model =
    typeof modelClass === 'string' ? adapter.getModel(modelClass) : modelClass
  if (!model) {
    throw new Error(`Unable to store users without a model in '${setting}'.`)
  }
  return model as T
}

// The ids of tampered tokens may not even fit the type of the model's id:
function parseRecordId(model: typeof Model, id: string) {
  try {
    return getRecordId(model, id)
  } catch {
    return null
  }
}
