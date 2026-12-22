import { asArray, isObject } from '@ditojs/utils'
import { HttpError } from '../errors.ts'

export interface UserRelation<Model> {
  name: string
  model: Model
  getId: (record: Record<string, any>) => unknown
}

export interface UserChangesConfig<Model> {
  loginModel?: Model
  getModel: (model: Model) => {
    usernameProperty?: string
    relations: Iterable<UserRelation<Model>>
  }
  readUsername: (
    model: Model,
    id: unknown,
    property: string
  ) => Promise<unknown>
}

// Changes of the passwords and usernames of existing users need confirmed
// access, also in the graphs of other models. Records without an id are new.
export async function checkUserChanges<Model>(
  model: Model,
  id: unknown,
  data: Record<string, any>,
  session: { checkConfirmedAccess(): Promise<void> } | undefined,
  config: UserChangesConfig<Model>
) {
  const { loginModel, getModel, readUsername } = config
  const { usernameProperty, relations } = getModel(model)
  if (usernameProperty && id != null && (!loginModel || model === loginModel)) {
    const username = data[usernameProperty]
    if (
      data.password !== undefined || (
        username !== undefined &&
        (await readUsername(model, id, usernameProperty)) !== username
      )
    ) {
      if (!session) throw new HttpError(401)
      await session.checkConfirmedAccess()
    }
  }
  for (const { name, model: related, getId } of relations) {
    if (Object.hasOwn(data, name)) {
      for (const item of asArray(data[name]).filter(isObject)) {
        await checkUserChanges(related, getId(item), item, session, config)
      }
    }
  }
}
