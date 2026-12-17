import { ResponseError } from './ResponseError.ts'

export class GraphError extends ResponseError {
  constructor(error?: unknown) {
    super(error, { message: 'Graph error', status: 400 })
  }
}
