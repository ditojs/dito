import bcrypt from 'bcryptjs'
import { and, asc, eq, gt, inArray } from 'drizzle-orm'
import { tryGetContext } from 'hono/context-storage'
import type {
  AuthUser,
  Credential,
  Credentials,
  SessionStore,
  UserSource,
  UsersAdapter
} from '@ditojs/auth'
import { clone } from '@ditojs/utils'
import { convertSchema, getIssueMessage } from '@ditojs/schema'
import { createValidationError, type DitoEnv } from '@ditojs/server'
import type { DrizzleAdapter } from './adapter.ts'
import { parseId } from './controller.ts'
import { findMany } from './loader.ts'
import { serializeRow } from './serialize.ts'
import { resolveShape } from './shapes.ts'
import type { AnyModel, DrizzleDb, Row, Shape } from './types.ts'

// Cost of password hashes and the constant-time dummy hash:
const hashRounds = 10
let dummyHash: Promise<string> | null = null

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

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, hashRounds)
}

// Compare against a dummy hash for users without a password (e.g. invited
// users) and non-string passwords so response timing does not distinguish them:
export async function verifyPassword(
  password: unknown,
  hash?: string | null
): Promise<boolean> {
  dummyHash ??= bcrypt.hash('', hashRounds)
  if (typeof password !== 'string') {
    await bcrypt.compare('', await dummyHash)
    return false
  }
  const matched = await bcrypt.compare(password, hash || (await dummyHash))
  return matched && !!hash
}

// The columns of the models that are users, as the sources of each adapter
// name them:
const userColumns = new WeakMap<
  DrizzleAdapter,
  WeakMap<
    AnyModel,
    {
      usernameColumn: string
      hashColumn: string
      minPasswordLength: number
    }
  >
>()

export function getUserColumns(adapter: DrizzleAdapter, model: AnyModel) {
  return userColumns.get(adapter)?.get(model)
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
  const { table } = resolvedModel
  const idCol = resolvedModel.getColumn(resolvedModel.idColumn)
  const valueCol = resolvedModel.getColumn('value')
  const expiresAtCol = resolvedModel.getColumn('expiresAt')

  return {
    async find(id) {
      const [row] = await adapter.db
        .select({ value: valueCol })
        .from(table)
        .where(and(eq(idCol, id), gt(expiresAtCol, new Date())))
        .limit(1)
      return (row?.value as Awaited<ReturnType<SessionStore['find']>>) ?? null
    },

    async insert(id, value, expiresAt) {
      await adapter.db.insert(table).values({
        [resolvedModel.idColumn]: id,
        value,
        expiresAt
      })
    },

    async update(id, value, expiresAt) {
      const updated = await adapter.db
        .update(table)
        .set({ value, expiresAt })
        .where(eq(idCol, id))
        .returning({ id: idCol })
      return updated.length > 0
    },

    async delete(id) {
      await adapter.db.delete(table).where(eq(idCol, id))
    }
  }
}

export function createUserSource<U extends AuthUser = AuthUser>(
  adapter: DrizzleAdapter,
  userModel: AnyModel,
  find: Shape | string = {},
  {
    usernameColumn = 'username',
    hashColumn = 'hash',
    lastLoginColumn = 'lastLogin',
    minPasswordLength = 8
  }: Parameters<UsersAdapter['createUserSource']>[2] = {}
): UserSource<U> {
  for (const column of [usernameColumn, hashColumn, lastLoginColumn]) {
    if (!Object.hasOwn(userModel.columns, column)) {
      throw new Error(
        `Unknown column '${column}' on user model '${userModel.name}'.`
      )
    }
  }
  if (!userModel.hidden.includes(hashColumn)) {
    throw new Error(
      `Unable to use '${hashColumn}' of '${userModel.name}' without \`hidden\`.`
    )
  }
  const columnsByModel = userColumns.get(adapter) ?? new WeakMap()
  userColumns.set(adapter, columnsByModel)
  columnsByModel.set(userModel, {
    usernameColumn,
    hashColumn,
    minPasswordLength
  })

  // Actions can change users inside the request's transaction:
  const getDb = (): DrizzleDb => (
    tryGetContext<DitoEnv>()?.var.database ?? adapter.db
  )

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
    const authKeys = [
      userModel.idColumn,
      usernameColumn,
      hashColumn,
      lastLoginColumn
    ]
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

  // Attach a non-enumerable `toJSON()` so returning `{ user }` from
  // `@ditojs/auth` actions strips `hidden` (including `hash`), formats dates,
  // signs assets, and drops keys added only for auth, while `@ditojs/auth`
  // can still read `user.hash` and `user.lastLogin` in JS:
  const wrapUser = (row: Row | undefined, addedKeys: string[]): U | null => {
    if (!row) return null
    Object.defineProperty(row, 'toJSON', {
      enumerable: false,
      configurable: true,
      value() {
        // `serializeRow()` formats in place, so clone deeply to keep `hash`,
        // `lastLogin`, nested dates, and assets intact on the live user object
        // for `@ditojs/auth`:
        const serialized = serializeRow(adapter.app, userModel, clone(this))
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
    const [row] = (await findMany(getDb(), userModel, {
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

    async findByUsername(username) {
      if (typeof username !== 'string') return null
      return findOneWhere({ [usernameColumn]: { eq: username } })
    },

    getUsername: user => String((user as Row)[usernameColumn] ?? ''),

    getHash: user => (user as Row)[hashColumn] as string | null | undefined,

    getLastLogin: user =>
      (user as Row)[lastLoginColumn] as Date | string | null | undefined,

    verifyPassword: (user, password) =>
      verifyPassword(password, (user as Row)[hashColumn]),

    async setPassword(user, password) {
      await validatePassword(userModel, password, minPasswordLength)
      const hash = await hashPassword(password)
      const values: Row = { [hashColumn]: hash }
      if (userModel.timestamps) {
        values.updatedAt = new Date()
      }
      await getDb()
        .update(userModel.table)
        .set(values)
        .where(eq(idCol, user.id))
      ;(user as Row)[hashColumn] = hash
    },

    async setLastLogin(user, lastLogin) {
      await getDb()
        .update(userModel.table)
        .set({ [lastLoginColumn]: lastLogin })
        .where(eq(idCol, user.id))
      ;(user as Row)[lastLoginColumn] = lastLogin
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
  const { name, columns, table } = resolvedModel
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
      return adapter.db
        .select()
        .from(table)
        .where(byUserWhere(user, type))
        .orderBy(asc(idCol))
    },

    async findFirst(user, type) {
      const [row] = await adapter.db
        .select()
        .from(table)
        .where(byUserWhere(user, type))
        .orderBy(asc(idCol))
        .limit(1)
      return (row as Credential | undefined) ?? null
    },

    async findByKey(type, key) {
      const [row] = await adapter.db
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
      const [inserted] = await adapter.db
        .insert(table)
        .values({
          type,
          userModel: userModelName,
          userId: `${user.id}`,
          key: values.key ?? null,
          name: values.name ?? null,
          data: values.data,
          createdAt: new Date(),
          lastUsedAt: null
        })
        .returning()
      return inserted as Credential
    },

    async update(id, values) {
      await adapter.db.update(table).set(values).where(eq(idCol, id))
    },

    async lockFirst(user, type, callback) {
      return adapter.db.transaction(async (tx: DrizzleDb) => {
        const [credential] = await tx
          .select()
          .from(table)
          .where(byUserWhere(user, type))
          .orderBy(asc(idCol))
          .limit(1)
          .for('update')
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
      if (id !== undefined) {
        const parsedId = parseId(resolvedModel, id)
        if (parsedId === null) return 0
        const deleted = await adapter.db
          .delete(table)
          .where(and(byUserWhere(user, type), eq(idCol, parsedId)))
          .returning({ id: idCol })
        return deleted.length
      }
      const deleted = await adapter.db
        .delete(table)
        .where(byUserWhere(user, type))
        .returning({ id: idCol })
      return deleted.length
    }
  }
}
