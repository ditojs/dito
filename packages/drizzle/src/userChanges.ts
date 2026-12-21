import type { Session } from '@ditojs/auth'
import { HttpError, type HandlerContext } from '@ditojs/server'
import { asArray, isObject } from '@ditojs/utils'
import type { DrizzleAdapter } from './adapter.ts'
import { findKeysById } from './loader.ts'
import { getRecordModel } from './serialize.ts'
import type { Model, Row } from './types.ts'
import { getUserSettings } from './users.ts'

interface UserChange {
  model: Model
  id: unknown
  data: Row
}

// Changes of the passwords and usernames of existing users need confirmed
// access, also in the graphs of other models. Records without an id are new.
export async function checkUserChanges(
  adapter: DrizzleAdapter,
  model: Model,
  id: unknown,
  {
    database,
    user,
    data,
    session
  }: Pick<HandlerContext, 'database' | 'user' | 'data'> & { session?: Session }
) {
  // Admins change the users of other models, such as customers, as any other
  // record. Without a login, and with one whose model the loader didn't
  // tell, all users need confirmed access:
  const loginModel = user && getRecordModel(user)
  const changes = getUserChanges(adapter, model, id, data).filter(
    ({ model }) => !loginModel || model === loginModel
  )
  for (const { model, id, data } of changes) {
    const { username: usernameProperty } = getUserSettings(adapter, model)!
    const username = data[usernameProperty]
    const hasUsername = async () => {
      const stored = await findKeysById(database, model, id, [usernameProperty])
      return stored?.[usernameProperty] === username
    }
    if (
      data.password !== undefined ||
      (username !== undefined && !(await hasUsername()))
    ) {
      if (!session) throw new HttpError(401)
      await session.checkConfirmedAccess()
    }
  }
}

function getUserChanges(
  adapter: DrizzleAdapter,
  model: Model,
  id: unknown,
  data: Row
): UserChange[] {
  const isUser = !!getUserSettings(adapter, model)
  return [
    ...(isUser && id != null ? [{ model, id, data }] : []),
    ...Object.values(model.relations).flatMap(({ name, model: related }) =>
      Object.hasOwn(data, name)
        ? asArray(data[name])
            .filter(isObject)
            .flatMap((row: Row) =>
              getUserChanges(adapter, related, row[related.idColumn], row)
            )
        : []
    )
  ]
}
