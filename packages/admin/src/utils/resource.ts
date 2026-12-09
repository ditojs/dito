import { isFunction, isObject, isString, pickBy } from '@ditojs/utils'
import type { Resource, Schema } from './types.ts'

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
