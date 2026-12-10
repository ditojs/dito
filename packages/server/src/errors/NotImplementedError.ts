import { ResponseError } from './ResponseError.ts'

export class NotImplementedError extends ResponseError {
  constructor(error?: unknown) {
    super(error, { message: 'Method not implemented', status: 501 })
  }
}
