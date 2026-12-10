import { nanoid } from 'nanoid'
import type { Logger } from 'pino'
import type { Context, Next } from '../types.ts'

export function attachLogger(logger: Logger) {
  return (ctx: Context, next: Next) => {
    ctx.logger = logger.child({ requestId: nanoid(6) })
    return next()
  }
}
