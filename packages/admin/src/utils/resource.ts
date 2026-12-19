import {
  isFunction,
  isObject,
  isString,
  pickBy,
  hyphenate
} from '@ditojs/utils'
import type { Api, Resource, Schema } from './types.ts'
import type { ApiResource } from '../schema/index.ts'

// Resource functions only resolve with their context, so check the declaration:
export function hasResource(schema: Schema): boolean {
  return !!schema.resource
}

export function getResource(
  resource: unknown,
  defaults: Resource = {}
): Resource | null {
  const { parent, ...defs } = defaults
  const value = isFunction(resource) ? resource(defaults) : resource
  const result: Resource | null = isObject(value)
    ? { ...defs, ...value }
    : isString(value)
      ? { ...defs, path: value }
      : null
  // Only set parent if path doesn't start with '/', so relative URLs are
  // dealt with correctly.
  if (
    result &&
    parent !== undefined &&
    result.parent === undefined &&
    !result.path?.startsWith('/')
  ) {
    result.parent = parent
    if (!result.path) {
      result.path = '.'
    }
  }
  return result
}

export function getMemberResource(
  id: string | number | null | undefined,
  resource: Resource | null | undefined
): Resource | null {
  return id != null && resource?.type === 'collection'
    ? {
        type: 'member',
        ...pickBy(
          resource,
          (value, key) => ['method', 'path', 'parent'].includes(key)
        ),
        id: `${id}`
      }
    : null
}

// The resources of the users controller at `api.users`, under the names of the
// actions of `users.defineActions()`, by which the server also detects its
// features:
export function getUserResources(
  api: Api
): Record<string, ApiResource & { path: string }> {
  const users: Resource = { type: 'collection', path: api.users }
  users.capabilities = getResource('capabilities', { parent: users })
  // The own user, that the account settings load and patch:
  users.self = getResource('self', { parent: users })
  const actions = [
    'login',
    'logout',
    'password',
    'passwordReset',
    'passwordResetConfirm',
    'passkeyLoginOptions',
    'passkeyLogin',
    'passkeyOptions',
    'loginCode',
    'totpConfirm',
    'confirmAccess'
  ]
  for (const name of actions) {
    users[name] = getResource(hyphenate(name), {
      method: 'post',
      parent: users
    })
  }
  // The passkeys and the TOTP of the own user, that the security dialog
  // manages:
  users.passkeys = getResource('passkeys', {
    type: 'collection',
    parent: users
  })
  users.totp = getResource('totp', { parent: users })
  return users
}
