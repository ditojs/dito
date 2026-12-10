import { ResponseError } from './ResponseError.ts'

export class ValidationError extends ResponseError {
  constructor(error?: unknown) {
    super(error, { message: 'Validation error', status: 400 })
  }
}
