import { ResponseError } from '@ditojs/app'

export class QueryBuilderError extends ResponseError {
  constructor(error?: unknown) {
    super(error, { message: 'Query-builder error', status: 400 })
  }
}
