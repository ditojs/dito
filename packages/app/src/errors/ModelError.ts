import { isFunction } from '@ditojs/utils'
import { ResponseError } from './ResponseError.ts'
import type { Model, ModelClass } from '../models/Model.ts'

export class ModelError extends ResponseError {
  constructor(model: ModelClass | Model, error: unknown) {
    const { name } = isFunction(model) ? model : model.constructor
    super(`Model '${name}': ${error}`, {
      message: `Model '${name}': Model error`,
      status: 400
    })
  }
}
