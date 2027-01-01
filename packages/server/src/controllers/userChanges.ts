import { asArray, equals, isEmpty, isObject } from '@ditojs/utils'
import { HttpError } from '../errors.ts'
import { getRelatedPaths, type GraphSetting } from './graph.ts'

export interface UserRelation<Model> {
  name: string
  model: Model
  owned: boolean
  getId: (record: Record<string, any>) => unknown
}

export interface UserChangesConfig<Model> {
  isLoginModel: (model: Model) => boolean
  getModel: (model: Model) => {
    // Only for models of users:
    userSettings?: { username: string; propertyChanges: string[] }
    properties: Record<string, unknown>
    relations: Iterable<UserRelation<Model>>
  }
  readProperties: (
    model: Model,
    id: unknown,
    properties: string[]
  ) => Promise<Record<string, unknown> | null | undefined>
}

// Changes of the passwords, usernames and roles of existing users, and of the
// properties in `propertyChanges`, need confirmed access, and so do new users
// with roles, also in the graphs of other models, as far as these are saved.
// Records without an id are new.
export async function checkUserChanges<Model>(
  model: Model,
  id: unknown,
  data: Record<string, any>,
  session: { checkConfirmedAccess(): Promise<void> } | undefined,
  config: UserChangesConfig<Model>,
  graph?: GraphSetting,
  path: string[] = []
) {
  const { isLoginModel, getModel, readProperties } = config
  const { userSettings, properties, relations } = getModel(model)
  if (userSettings && isLoginModel(model)) {
    const { username, propertyChanges } = userSettings
    const hasChanges = async () => {
      const names = [username, 'roles', ...propertyChanges].filter(
        name => name in properties && data[name] !== undefined
      )
      if (names.length > 0) {
        const stored = await readProperties(model, id, names)
        return names.some(name => isChanged(data[name], stored?.[name]))
      } else {
        return false
      }
    }
    if (
      id != null
        ? data.password !== undefined || (await hasChanges())
        : 'roles' in properties && !isEmpty(data.roles)
    ) {
      if (!session) throw new HttpError(401)
      await session.checkConfirmedAccess()
    }
  }
  if (graph) {
    const relatedPaths = getRelatedPaths(graph)
    for (const { name, model: related, owned, getId } of relations) {
      const names = [...path, name]
      if (
        Object.hasOwn(data, name) &&
        (owned || relatedPaths.includes(names.join('.')))
      ) {
        for (const item of asArray(data[name]).filter(isObject)) {
          await checkUserChanges(
            related,
            getId(item),
            item,
            session,
            config,
            graph,
            names
          )
        }
      }
    }
  }
}

function isChanged(value: unknown, stored: unknown) {
  // Forms send dates back as strings:
  const toJson = (value: unknown) => JSON.parse(JSON.stringify(value))
  return !(
    isEmpty(value) && isEmpty(stored) ||
    stored !== undefined && equals(toJson(value), toJson(stored))
  )
}
