import { and, asc, eq, gt, inArray } from 'drizzle-orm'
import type {
  AuthUser,
  Credential,
  Credentials,
  SessionStore,
  UserSource,
  UsersAdapter
} from '@ditojs/auth'
import { hashPassword, verifyPassword } from '@ditojs/auth/internal'
import { convertSchema, getIssueMessage } from '@ditojs/schema'
import { createValidationError } from '@ditojs/server'
import type { DrizzleAdapter } from './adapter.ts'
import { parseId } from './controller.ts'
import { findMany } from './loader.ts'
import { resolveShape } from './shapes.ts'
import type { AnyModel, DrizzleDb, Row, Shape } from './types.ts'

export function createPasswordSchema(minLength: number) {
  return { type: 'string', minLength } as const
}

const passwordValidators = new Map<
  number,
  ReturnType<typeof convertSchema>
>()

function getPasswordValidator(minLength: number) {
  let validator = passwordValidators.get(minLength)
  if (!validator) {
    validator = convertSchema(
      {
        type: 'object',
        properties: {
          password: { ...createPasswordSchema(minLength), required: true }
        }
      },
      { async: true }
    )
    passwordValidators.set(minLength, validator)
  }
  return validator
}

async function validatePassword(
  model: AnyModel,
  password: unknown,
  minLength: number
) {
  const result = await getPasswordValidator(minLength).safeParseAsync(
    { password },
    { error: getIssueMessage }
  )
  if (!result.success) {
    throw createValidationError(
      result.error.issues.map(({ message, code, path }) => ({
        message,
        code,
        path
      })),
      {
        type: 'ModelValidation',
        message: `The provided data for the ${model.name} model is not valid`
      }
    )
  }
}

// The properties of the models that are users, as the sources of each adapter
// name them:
const userSettings = new WeakMap<
  DrizzleAdapter,
  WeakMap<
    AnyModel,
    {
      username: string
      hash: string
      minPasswordLength: number
      propertyChanges: string[]
    }
  >
>()

export function getUserSettings(adapter: DrizzleAdapter, model: AnyModel) {
  return userSettings.get(adapter)?.get(model)
}

// Store sessions outside of the request's transaction, since sessions load
// before and commit after actions (including failed ones):
export function createSessionStore(
  adapter: DrizzleAdapter,
  sessionModel?: AnyModel
): SessionStore {
  const resolvedModel = sessionModel ?? adapter.models.Session
  if (!resolvedModel) {
    throw new Error(
      "No model 'Session': add one, or set `session.model` in `createUsers()`."
    )
  }
  const { table, dialect } = resolvedModel
  const idCol = resolvedModel.getColumn(resolvedModel.idColumn)
  const valueCol = resolvedModel.getColumn('value')
  const expiresAtCol = resolvedModel.getColumn('expiresAt')

  return {
    async find(id) {
      const [row] = await adapter
        .getCurrentDatabase()
        .select({ value: valueCol })
        .from(table)
        .where(and(eq(idCol, id), gt(expiresAtCol, new Date())))
        .limit(1)
      return (row?.value as Awaited<ReturnType<SessionStore['find']>>) ?? null
    },

    async insert(id, value, expiresAt) {
      await dialect.write(adapter.db, database =>
        database.insert(table).values({
          [resolvedModel.idColumn]: id,
          value,
          expiresAt
        })
      )
    },

    async update(id, value, expiresAt) {
      const count = await dialect.write(adapter.db, database =>
        dialect.updateRows(
          database,
          table,
          { value, expiresAt },
          eq(idCol, id),
          idCol
        )
      )
      return count > 0
    },

    async delete(id) {
      await dialect.write(adapter.db, database =>
        database.delete(table).where(eq(idCol, id))
      )
    }
  }
}

export function createUserSource<U extends AuthUser = AuthUser>(
  adapter: DrizzleAdapter,
  userModel: AnyModel,
  find: Shape | string = {},
  {
    properties: {
      username = 'username',
      hash = 'hash',
      lastLogin = 'lastLogin'
    } = {},
    minPasswordLength = 8,
    confirmedAccess: { propertyChanges = [] } = {}
  }: Parameters<UsersAdapter['createUserSource']>[2] = {}
): UserSource<U> {
  for (const property of [
    username,
    hash,
    lastLogin,
    ...propertyChanges
  ]) {
    if (!Object.hasOwn(userModel.columns, property)) {
      throw new Error(
        `Unknown property '${property}' on user model '${userModel.name}'.`
      )
    }
  }
  if (!userModel.hidden.includes(hash)) {
    throw new Error(
      `Unable to use '${hash}' of '${userModel.name}' without \`hidden\`.`
    )
  }
  const settingsByModel = userSettings.get(adapter) ?? new WeakMap()
  userSettings.set(adapter, settingsByModel)
  settingsByModel.set(userModel, {
    username,
    hash,
    minPasswordLength,
    propertyChanges
  })

  // The shape adds the columns that authentication reads, as `hash`, which is
  // hidden and so not loaded by default:
  const resolveUserShape = (): { shape: Shape; addedKeys: string[] } => {
    const resolved = resolveShape(userModel, find)
    const properties = (
      resolved.properties ??
      Object.fromEntries(
        Object.keys(userModel.columns)
          .filter(key => !userModel.hidden.includes(key))
          .map(key => [key, true] as const)
      )
    )
    const authKeys = [userModel.idColumn, username, hash, lastLogin]
    const addedKeys = authKeys.filter(key => !(key in properties))
    return {
      shape: {
        ...resolved,
        properties: {
          ...properties,
          ...Object.fromEntries(addedKeys.map(key => [key, true] as const))
        }
      },
      addedKeys
    }
  }

  // `markRecords()` already attaches a non-enumerable `toJSON()` that strips
  // `hidden` (including `hash`), formats dates, and signs assets without
  // mutating the live user. Wrap it to also drop auth columns added beyond
  // `find.properties` (`userModel` always has `hidden` `hash`, so `toJSON`
  // is always present):
  const wrapUser = (row: Row | undefined, addedKeys: string[]): U | null => {
    if (!row) return null
    const baseToJson = row.toJSON as () => Row
    Object.defineProperty(row, 'toJSON', {
      enumerable: false,
      configurable: true,
      value() {
        const serialized = baseToJson.call(this)
        for (const key of addedKeys) {
          delete serialized[key]
        }
        return serialized
      }
    })
    return row as U
  }

  const findOneWhere = async (where: Shape['where']): Promise<U | null> => {
    const { shape, addedKeys } = resolveUserShape()
    const combinedWhere = shape.where ? { AND: [shape.where, where!] } : where
    const [row] = (await findMany(adapter.getRequestDatabase(), userModel, {
      shape: { ...shape, where: combinedWhere },
      limit: 1
    })) as Row[]
    return wrapUser(row, addedKeys)
  }

  const idCol = userModel.getColumn(userModel.idColumn)

  return {
    name: userModel.name,

    async findById(id) {
      const parsedId = parseId(userModel, id)
      if (parsedId === null) return null
      return findOneWhere({ [userModel.idColumn]: parsedId })
    },

    async findByUsername(value) {
      if (typeof value !== 'string') return null
      return findOneWhere({ [username]: { eq: value } })
    },

    getUsername: user => String((user as Row)[username] ?? ''),

    getHash: user => (user as Row)[hash] as string | null | undefined,

    getLastLogin: user =>
      (user as Row)[lastLogin] as Date | string | null | undefined,

    verifyPassword: (user, password) =>
      verifyPassword(password, (user as Row)[hash]),

    async setPassword(user, password) {
      await validatePassword(userModel, password, minPasswordLength)
      const hashed = await hashPassword(password)
      const values: Row = { [hash]: hashed }
      if (userModel.timestamps) {
        values.updatedAt = new Date()
      }
      await userModel.dialect.write(adapter.getRequestDatabase(), database =>
        database
          .update(userModel.table)
          .set(values)
          .where(eq(idCol, user.id))
      )
      ;(user as Row)[hash] = hashed
    },

    async setLastLogin(user, value) {
      await userModel.dialect.write(adapter.getRequestDatabase(), database =>
        database
          .update(userModel.table)
          .set({ [lastLogin]: value })
          .where(eq(idCol, user.id))
      )
      ;(user as Row)[lastLogin] = value
    },

    async setHash(user, value) {
      const { dialect, table } = userModel
      const count = await dialect.write(
        adapter.getRequestDatabase(),
        database =>
          dialect.updateRows(
            database,
            table,
            { [hash]: value },
            and(
              eq(idCol, user.id),
              eq(userModel.getColumn(hash), (user as Row)[hash])
            ),
            idCol
          )
      )
      if (count > 0) {
        ;(user as Row)[hash] = value
      }
      return count > 0
    }
  }
}

// The models that store the credentials of each model of users, by adapter:
const credentialModels = new WeakMap<
  DrizzleAdapter,
  WeakMap<AnyModel, AnyModel>
>()

// Credentials refer to their users without foreign keys, so they are deleted
// along with their users. Records of other models have none to delete.
export async function deleteCredentials(
  adapter: DrizzleAdapter,
  tx: DrizzleDb,
  userModel: AnyModel,
  userIds: unknown[]
) {
  const credentialModel = credentialModels.get(adapter)?.get(userModel)
  if (credentialModel) {
    await tx.delete(credentialModel.table).where(
      and(
        eq(credentialModel.getColumn('userModel'), userModel.name),
        inArray(
          credentialModel.getColumn('userId'),
          userIds.map(id => `${id}`)
        )
      )
    )
  }
}

// Store credentials outside of the request's transaction so TOTP failure
// counters stay persisted even when the request fails:
export function createCredentials(
  adapter: DrizzleAdapter,
  userModel: AnyModel,
  credentialModel?: AnyModel
): Credentials {
  const resolvedModel = credentialModel ?? adapter.models.Credential
  if (!resolvedModel) {
    throw new Error(
      "No model 'Credential': add one, or set `credentials.model` in " +
      '`createUsers()`.'
    )
  }
  const { name, columns, table, dialect } = resolvedModel
  // Deleted users delete their credentials by these columns:
  if (!('userModel' in columns && 'userId' in columns)) {
    throw new Error(
      `The credential model '${name}' needs the columns ` +
      `'userModel' and 'userId'.`
    )
  }
  const modelsByUserModel = credentialModels.get(adapter) ?? new WeakMap()
  credentialModels.set(adapter, modelsByUserModel)
  modelsByUserModel.set(userModel, resolvedModel)
  const userModelName = userModel.name
  const idCol = resolvedModel.getColumn(resolvedModel.idColumn)
  const typeCol = resolvedModel.getColumn('type')
  const userModelCol = resolvedModel.getColumn('userModel')
  const userIdCol = resolvedModel.getColumn('userId')
  const keyCol = resolvedModel.getColumn('key')

  const byUserWhere = (user: AuthUser, type: string) =>
    and(
      eq(typeCol, type),
      eq(userModelCol, userModelName),
      eq(userIdCol, `${user.id}`)
    )

  return {
    async list(user, type) {
      return adapter
        .getCurrentDatabase()
        .select()
        .from(table)
        .where(byUserWhere(user, type))
        .orderBy(asc(idCol))
    },

    async findFirst(user, type) {
      const [row] = await adapter
        .getCurrentDatabase()
        .select()
        .from(table)
        .where(byUserWhere(user, type))
        .orderBy(asc(idCol))
        .limit(1)
      return (row as Credential | undefined) ?? null
    },

    async findByKey(type, key) {
      const [row] = await adapter
        .getCurrentDatabase()
        .select()
        .from(table)
        .where(
          and(
            eq(typeCol, type),
            eq(userModelCol, userModelName),
            eq(keyCol, key)
          )
        )
        .limit(1)
      return (row as Credential | undefined) ?? null
    },

    async insert(user, type, values) {
      const inserted = await dialect.write(adapter.db, database =>
        dialect.insert(database, resolvedModel, {
          type,
          userModel: userModelName,
          userId: `${user.id}`,
          key: values.key ?? null,
          name: values.name ?? null,
          data: values.data,
          createdAt: new Date(),
          lastUsedAt: null
        })
      )
      return inserted as Credential
    },

    async update(id, values) {
      await dialect.write(adapter.db, database =>
        database.update(table).set(values).where(eq(idCol, id))
      )
    },

    async lockFirst(user, type, callback) {
      // Only happens on databases where no other transaction can run inside:
      if (adapter.getCurrentDatabase() !== adapter.db) {
        throw new Error(
          'Unable to check a credential inside a transaction on SQLite: ' +
          'failed attempts would be rolled back with it. Set ' +
          '`transacted: false` on the action.'
        )
      }
      return adapter.db.transaction(async (tx: DrizzleDb) => {
        const [credential] = await dialect.lock(
          tx
            .select()
            .from(table)
            .where(byUserWhere(user, type))
            .orderBy(asc(idCol))
            .limit(1)
        )
        return callback(
          (credential as Credential | undefined) ?? null,
          async values => {
            if (!credential) {
              throw new Error('Unable to update missing credential.')
            }
            await tx
              .update(table)
              .set(values)
              .where(eq(idCol, credential[resolvedModel.idColumn]))
          }
        )
      })
    },

    async delete(user, type, id) {
      const parsedId = id === undefined ? id : parseId(resolvedModel, id)
      if (parsedId === null) return 0
      return dialect.write(adapter.db, database =>
        dialect.deleteRows(
          database,
          table,
          and(
            byUserWhere(user, type),
            parsedId === undefined ? undefined : eq(idCol, parsedId)
          ),
          idCol
        )
      )
    }
  }
}
