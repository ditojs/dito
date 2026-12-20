import type {} from '@ditojs/auth'
import { HttpError, type HandlerContext } from '@ditojs/server'
import type { Model } from './models/index.ts'
import { asArray, isObject } from '@ditojs/utils'
import { getUsernameProperty } from './users.ts'

interface UserChange {
  model: typeof Model
  id: unknown
  data: Record<string, any>
}

// Changes of the passwords and usernames of existing users need confirmed
// access, also in the graphs of other models. Records without an id are new.
export async function checkUserChanges(
  model: typeof Model,
  id: unknown,
  { database, user, data, session }: HandlerContext
) {
  // Admins change the users of other models, such as customers, as any other
  // record. Without a login, all users need confirmed access:
  const loginModel = user?.constructor
  const changes = getUserChanges(model, id, data).filter(
    ({ model }) => !loginModel || model === loginModel
  )
  for (const { model, id, data } of changes) {
    const { passwordProperty } = model.definition.options
    const usernameProperty = getUsernameProperty(model)
    const username = data[usernameProperty]
    const hasUsername = async () => {
      const stored = await model.query(database).findById(id as any)
      return (stored as any)?.[usernameProperty] === username
    }
    if (
      data[passwordProperty] !== undefined ||
      username !== undefined && !(await hasUsername())
    ) {
      if (!session) throw new HttpError(401)
      await session.checkConfirmedAccess()
    }
  }
}

function getUserChanges(
  model: typeof Model,
  id: unknown,
  data: any
): UserChange[] {
  const isUser = !!model.definition.options.passwordProperty
  return [
    ...(isUser && id != null ? [{ model, id, data }] : []),
    // Objection types the relations, with its own model classes:
    ...Object.values<any>(model.getRelations()).flatMap(
      ({ name, relatedModelClass }) =>
        asArray(data[name])
          .filter(isObject)
          .flatMap((related: Record<string, any>) => {
            const ids = relatedModelClass
              .getIdPropertyArray()
              .map((property: string) => related[property])
            const isNew = ids.some((id: unknown) => id == null)
            return getUserChanges(
              relatedModelClass,
              isNew ? null : ids,
              related
            )
          })
    )
  ]
}
