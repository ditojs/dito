import type { Id, Model } from '@ditojs/server'

// Validate an id, such as the one of the path, and convert it to the type of
// the model's id:
export function getRecordId(model: typeof Model, id: Id) {
  const reference = model.getReference(id)
  // eslint-disable-next-line new-cap
  new model().$validate(reference, { coerceTypes: true, patch: true })
  return reference.$id()
}
