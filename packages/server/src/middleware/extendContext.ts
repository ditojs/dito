import type { Context, Next } from '../types.ts'

export function extendContext() {
  return (ctx: Context, next: Next) => {
    ctx.extend = function (this: Context, object: object) {
      // Create a copy of this context that inherits from the real one, but
      // overrides some properties with the ones from the passed `object`.
      return Object.setPrototypeOf(object, this)
    }
    return next()
  }
}
