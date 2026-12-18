import Ajv from 'ajv/dist/2020.js'
import { isNumber, isArray } from '@ditojs/utils'
import type { ErrorObject } from 'ajv'
import type { DataValidationCxt } from 'ajv/dist/types/index.js'
import type { ValidatorContext } from 'objection'
import type { SchemaObject } from '../../types.ts'

type ValidateHandler = (params: ReturnType<typeof getParams>) => unknown

export const validate = {
  metaSchema: {
    instanceof: 'Function'
  },
  errors: 'full',

  validate: function validate(
    this: ValidatorContext,
    func: ValidateHandler,
    data: unknown,
    parentSchema: SchemaObject,
    dataCtx: DataValidationCxt
  ) {
    // The validator's `ctx` as passed to Ajv with passContext as `this`:
    const params = getParams(this, data, parentSchema, dataCtx)
    try {
      return func(params) ?? true
    } catch (error) {
      // In sync validation, we have to pass the errors back to Ajv through
      // `validate.errors`.
      ;(validate as { errors?: ErrorObject[] }).errors = getErrors(
        error,
        params
      )
      return false
    }
  }
}

// This is the async version of the above, to handle async `validate()`
// functions in schemas. See `Validator.processSchema()` for details.
export const validateAsync = {
  ...validate,
  async: true,

  async validate(
    this: ValidatorContext,
    func: ValidateHandler,
    data: unknown,
    parentSchema: SchemaObject,
    dataCtx: DataValidationCxt
  ) {
    // The validator's `ctx` as passed to Ajv with passContext as `this`:
    const params = getParams(this, data, parentSchema, dataCtx)
    try {
      return (await func(params)) ?? true
    } catch (error) {
      // Async validate methods need to throw their errors.
      throw new Ajv.ValidationError(getErrors(error, params))
    }
  }
}

function getParams(
  ctx: ValidatorContext,
  data: unknown,
  parentSchema: SchemaObject,
  dataCtx: DataValidationCxt
) {
  const { instancePath, parentData, parentDataProperty, rootData } = dataCtx
  return {
    data,
    parentData,
    rootData,
    instancePath,
    // NOTE: We rename parentDataProperty to parentKey / parentIndex:
    [isNumber(parentDataProperty) ? 'parentIndex' : 'parentKey']:
      parentDataProperty,
    ctx,
    app: ctx.app,
    adapter: ctx.adapter,
    validator: ctx.validator,
    options: ctx.options
  }
}

// Validation functions can throw anything:
function getErrors(
  error: any,
  { validator, instancePath }: ReturnType<typeof getParams>
): ErrorObject[] {
  const errors = isArray(error.errors)
    ? // Ajv errors array:
      error.errors
    : // Convert string error message to errors array:
      [
        {
          keyword: 'validate',
          message: error.message || error.toString(),
          params: {}
        }
      ]
  // Return errors prefixed with the current instancePath:
  return validator.prefixInstancePaths(errors, instancePath)
}
