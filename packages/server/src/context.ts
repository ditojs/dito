import type { Context } from 'hono'
import { isString } from '@ditojs/utils'
import type { RequestContext } from './types.ts'

// The objects that hold the fields of the contexts, with Hono's context as
// their prototype. They are untyped, as `Object.create()` returns them:
const targets = new WeakMap<object, any>()

// What callbacks get for each request: Hono's context, with the variables of
// the request and the fields of the call as its members. The fields come
// first, then Hono's own members, then the variables.
export function createRequestContext<Fields extends object = {}>(
  c: Context,
  fields?: Fields
): RequestContext & Fields {
  // Hono's members read its private fields, so they need its context, while
  // debuggers show the target of a proxy, and with it the fields:
  const target = Object.assign(
    Object.create(c),
    { params: c.req.param() },
    fields
  )
  const getVariable = (key: string | symbol) =>
    isString(key) ? c.get(key) : undefined
  const context = new Proxy(target, {
    get: (target, key) =>
      key in target ? Reflect.get(target, key, c) : getVariable(key),

    // What a callback sets stays with its context, except for Hono's members:
    set: (target, key, value) =>
      key in c && !Object.hasOwn(target, key)
        ? Reflect.set(c, key, value, c)
        : Reflect.set(target, key, value, target),

    has: (target, key) => key in target || getVariable(key) !== undefined,

    // List the fields and the variables, so that spreading a context copies
    // them:
    ownKeys: target => [
      ...new Set([...Reflect.ownKeys(target), ...Object.keys(c.var)])
    ],

    getOwnPropertyDescriptor(target, key) {
      const value = getVariable(key)
      return (
        Reflect.getOwnPropertyDescriptor(target, key) ?? (
          value !== undefined
            ? { value, writable: true, enumerable: true, configurable: true }
            : undefined
        )
      )
    }
  })
  targets.set(context, target)
  return context
}

// The context with more fields, on the same context of Hono:
export function extendContext<C extends RequestContext, Fields extends object>(
  context: C,
  fields: Fields
): C & Fields {
  const target = targets.get(context)
  return createRequestContext(Object.getPrototypeOf(target), {
    ...target,
    ...fields
  })
}
