import { isObject, isFunction } from '@ditojs/utils'
import { ModelError } from '../../errors/index.ts'
import { mergeReversed } from '../../utils/object.ts'
import type { ModelClass } from '../Model.ts'
import type { QueryBuilder } from '../../query/QueryBuilder.ts'
import type { PlainObject } from '../../types.ts'

type Scope = (query: QueryBuilder) => QueryBuilder

export default function scopes(this: ModelClass, values: PlainObject[]) {
  const scopes: Record<string, Scope> = {}
  // Use mergeAsReversedArrays() to keep lists of filters to be inherited per
  // scope, so they can be called in sequence.
  for (const [name, scope] of Object.entries(mergeReversed(values))) {
    const func = isFunction(scope)
      ? scope
      : isObject(scope)
        ? (query: QueryBuilder) => query.find(scope)
        : null
    if (!func) {
      throw new Error(`Invalid scope '${name}': ${scope}.`)
    }

    const parentModelClass: ModelClass = Object.getPrototypeOf(this)

    const applyParentScope = (query: QueryBuilder) => {
      const parentScope = parentModelClass.getScope(name)
      if (!parentScope) {
        throw new ModelError(this, `Undefined parent scope: '${name}'`)
      }
      parentScope(query)
      return query
    }

    scopes[name] = (query: QueryBuilder) => {
      func(query, applyParentScope)
      return query
    }
  }
  return scopes
}
