import { ResponseError } from './ResponseError.ts'

export class QueryBuilderError extends ResponseError {
  constructor(error?: unknown) {
    super(error, { message: 'Query-builder error', status: 400 })
  }
}
