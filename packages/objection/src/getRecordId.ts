import { HttpError, type RequestContext } from '@ditojs/server'
import { extendContext } from '@ditojs/server/internal'
import type { Id, Model } from './models/index.ts'
import type { ModelControllerDefinition } from './defineModelController.ts'

// Validate an id, such as the one of the path, and convert it to the type of
// the model's id:
export function getRecordId(model: typeof Model, id: Id) {
  const reference = model.getReference(id)
  // eslint-disable-next-line new-cap
  new model().$validate(reference, { coerceTypes: true, patch: true })
  return reference.$id()
}

// Resolve an id of the path with the controller's `resolveId`. Aliases such as
// `self` stand for no record without a login:
export async function resolveRecordId(
  { model, resolveId = ({ id }) => id }: ModelControllerDefinition,
  context: RequestContext,
  id: string
) {
  const resolvedId = await resolveId(extendContext(context, { id }))
  if (resolvedId == null) {
    throw new HttpError(context.user ? 404 : 401)
  }
  return getRecordId(model, resolvedId as Id)
}
