import { ResponseError } from './ResponseError.ts'

export class AssetError extends ResponseError {
  constructor(error?: unknown) {
    super(error, { message: 'Asset error', status: 400 })
  }
}
