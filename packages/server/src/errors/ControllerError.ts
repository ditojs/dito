import { isFunction } from '@ditojs/utils'
import { ResponseError } from './ResponseError.ts'
import type { Controller } from '../controllers/Controller.ts'

export class ControllerError extends ResponseError {
  constructor(controller: typeof Controller | Controller, error: unknown) {
    const { name } = isFunction(controller)
      ? controller
      : controller.constructor
    super(`Controller ${name}: ${error}`, {
      message: `Controller ${name}: Controller error`,
      status: 400
    })
  }
}
