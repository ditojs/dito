import type { AsyncLocalStorage } from 'async_hooks'
import type { Context, Next } from '../types.ts'

export function setupRequestStorage(requestStorage: AsyncLocalStorage<object>) {
  return (ctx: Context, next: Next) =>
    requestStorage.run(
      {
        get transaction() {
          return ctx.transaction
        },
        get logger() {
          return ctx.logger
        },
        get session() {
          return ctx.session
        }
      },
      next
    )
}
