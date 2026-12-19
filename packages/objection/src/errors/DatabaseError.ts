import { ResponseError } from '@ditojs/app'
import {
  DBError,
  DataError,
  CheckViolationError,
  NotNullViolationError,
  ConstraintViolationError
} from 'objection'
import type { PlainObject } from '../types.ts'

export class DatabaseError extends ResponseError {
  constructor(error: DBError, overrides?: PlainObject) {
    super(
      error,
      {
        type: error.constructor.name,
        message: 'Database error',
        status: getStatus(error),
        cause: error.nativeError
      },
      overrides
    )
  }
}

function getStatus(error: DBError) {
  return error instanceof CheckViolationError
    ? 400
    : error instanceof NotNullViolationError
      ? 400
      : error instanceof ConstraintViolationError
        ? 409
        : error instanceof DataError
          ? 400
          : error instanceof DBError
            ? 500
            : 400
}
