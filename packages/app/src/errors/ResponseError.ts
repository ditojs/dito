import { isPlainObject, isString } from '@ditojs/utils'
import type { PlainObject } from '../types.ts'

export class ResponseError extends Error {
  declare status: number
  /**
   * Whether the message and data are meant for the client. With `false`, the
   * client receives a generic message, unless `config.env` is `'development'`.
   */
  declare expose?: boolean
  /** Additional error data, e.g. its `code`, sent along with the message. */
  declare data?: Record<string, unknown>

  /**
   * @param error an error, a message, or an object with `message`, `status`,
   *   `expose` and additional data, e.g. a `code`
   */

  constructor(
    error?: unknown,
    defaults: PlainObject = { message: 'Response error', status: 500 },
    overrides?: PlainObject | null
  ) {
    const object: PlainObject = isPlainObject(error)
      ? error
      : error instanceof Error
        ? getErrorObject(error)
        : isString(error)
          ? { message: error }
          : error || {}
    const {
      message,
      status,
      expose,
      stack,
      // Wrapped errors become the cause, unless one is provided explicitly,
      // e.g. the native error in `DatabaseError`.
      cause = error instanceof Error ? error : undefined,
      ...data
    } = {
      ...defaults,
      ...object,
      ...overrides
    }
    super(message, cause ? { cause } : {})
    this.status = status
    // Koa's flag for errors whose message is meant for the client, or not:
    if (expose != null) {
      this.expose = expose
    }
    if (Object.keys(data).length > 0) {
      this.data = data
    }
    // Allow `stack` overrides, e.g. for `RelationError`.
    if (stack != null) {
      this.stack = stack
    }
  }

  toJSON(): PlainObject {
    return {
      // Include the message in the JSON data sent back.
      message: this.message,
      ...this.data
    }
  }
}

// Errors of other libraries carry these properties, e.g. Koa's and Node's:
function getErrorObject(error: Error & PlainObject) {
  const object: PlainObject = {
    // For generic errors, explicitly copy message.
    message: error.message,
    ...error.toJSON?.()
  }
  // Additionally copy status and code if present.
  if (error.status != null) {
    object.status = error.status
  }
  if (error.code != null) {
    object.code = error.code
  }
  return object
}
