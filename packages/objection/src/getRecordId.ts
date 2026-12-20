import {
  HttpError,
  type RequestContext,
  type ValidationIssue
} from '@ditojs/server'
import { extendContext, getLayers } from '@ditojs/server/internal'
import type { Id, Model } from './models/index.ts'
import type { ModelControllerDefinition } from './defineModelController.ts'

// Convert an id, such as the one of the path, to the type of the model's id,
// and validate it:
export function getRecordId(model: typeof Model, id: Id) {
  const reference = model.getReference(id)
  const missing: ValidationIssue[] = []
  for (const name of model.getIdPropertyArray()) {
    const value = reference[name]
    const type = model.getProperty(name)?.type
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
    throw model.createValidationError({
      type: 'ModelValidation',
      issues: missing,
      json: reference
    })
  }
  // eslint-disable-next-line new-cap
  new model().$validate(reference, { patch: true })
  return reference.$id()
}

// Resolve an id of the path with the `resolveId` of the controller's last layer
// that has one. Aliases such as `self` stand for no record without a login:
export async function resolveRecordId(
  definition: ModelControllerDefinition<any>,
  context: RequestContext,
  id: string
) {
  const { model } = definition
  const resolveId = getLayers(definition).findLast(
    layer => layer.resolveId
  )?.resolveId
  const resolvedId = resolveId
    ? await resolveId(extendContext(context, { id, model }))
    : id
  if (resolvedId == null) {
    throw new HttpError(context.user ? 404 : 401)
  }
  return getRecordId(model, resolvedId as Id)
}
