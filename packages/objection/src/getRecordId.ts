import type { Id, Model } from './models/index.ts'

// Validate and coerce the id of a record, as sent in a request, by the schema
// of the model's id property (or properties, for composite ids):
export function getRecordId(ModelClass: typeof Model, id: Id) {
  const reference = ModelClass.getReference(id)
  const missing = []
  for (const name of ModelClass.getIdPropertyArray()) {
    const value = reference[name]
    const type = ModelClass.getProperty(name)?.type
    if (value === undefined) {
      missing.push({ path: [name], message: 'is required', code: 'custom' })
    } else if (
      (type === 'integer' || type === 'number') &&
      typeof value === 'string' &&
      /^-?\d+(\.\d+)?$/.test(value)
    ) {
      reference[name] = +value
    }
  }
  if (missing.length > 0) {
    throw ModelClass.createValidationError({
      type: 'ModelValidation',
      issues: missing,
      json: reference
    })
  }
  new ModelClass().$validate(reference, { patch: true })
  return reference.$id()
}
