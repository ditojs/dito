import type { ValidatorContext } from 'objection'

// This keyword is used to validate reference-only data in relations: { id: 1 }
// See ../schema/relation.js for more details
export const relate = {
  silent: true,

  metaSchema: {
    type: 'string'
  },

  validate(this: ValidatorContext, schema: string, data: unknown) {
    return this.adapter?.models[schema]?.isReference(data) || false
  }
}
