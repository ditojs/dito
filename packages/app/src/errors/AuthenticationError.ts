import { ResponseError } from './ResponseError.ts'

export class AuthenticationError extends ResponseError {
  constructor(error?: unknown) {
    super(error, { message: 'Authentication error', status: 401 })
  }
}
