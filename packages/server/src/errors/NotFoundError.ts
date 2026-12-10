import { ResponseError } from './ResponseError.ts'

export class NotFoundError extends ResponseError {
  constructor(error?: unknown) {
    super(error, { message: 'Not-found error', status: 404 })
  }
}
