import { isString, isFunction, asArray } from '@ditojs/utils'
import type { ValidatorContext } from 'objection'
import type { OrArrayOf } from '../../types.ts'

// A type is either the name of a basic JS type or Dito.js model, or a
// constructor function, which has no JSON type:
const typeSchema = {
  not: { type: ['number', 'boolean', 'null', 'array', 'object'] }
}

export const _instanceof = {
  metaSchema: {
    anyOf: [
      typeSchema,
      {
        type: 'array',
        items: {
          anyOf: [
            typeSchema,
            { type: 'object' }
          ]
        }
      }
    ]
  },

  validate(
    this: ValidatorContext | undefined,
    schema: OrArrayOf<string | Function>,
    data: unknown
  ) {
    // Support instanceof for basic JS types and Dito.js models. If `this` is
    // the validator's ctx (see passContext), then we can access the models and
    // check.
    const models = this?.adapter?.models
    for (const type of asArray(schema)) {
      const ctor = isString(type)
        ? constructors[type] || models?.[type]
        : isFunction(type)
          ? type
          : null
      if (ctor && data instanceof ctor) {
        return true
      }
    }
    return false
  }
}

const constructors: Record<string, Function> = {
  Object,
  Array,
  Function,
  String,
  Number,
  Boolean,
  Date,
  RegExp,
  Buffer
}
