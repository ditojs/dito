import { ResponseError } from './ResponseError.ts'

export class AuthorizationError extends ResponseError {
  constructor(error?: unknown) {
    super(error, { message: 'Unauthorized Access', status: 401 })
  }
}
