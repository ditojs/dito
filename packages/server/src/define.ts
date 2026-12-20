import type { z } from 'zod'
import type {
  ActionDefinition,
  ControllerDefinition,
  MixinDefinition
} from './types.ts'

// Only give the controller its types.
export function defineController(definition: ControllerDefinition) {
  return definition
}

// Only give the mixin its types.
export function defineMixin<Variables = {}>(
  definition: MixinDefinition<Variables>
) {
  return definition
}

// Infer the types of `query` and `data` of the handler's context, and of
// `req.valid()`, from the schemas. `NoInfer` keeps the type that the result
// is assigned to from changing the schemas, while the variables come from it,
// such as those of model controllers.
export function defineAction<
  Q extends z.ZodType | undefined = undefined,
  D extends z.ZodType | undefined = undefined,
  Variables = {}
>(
  definition: ActionDefinition<Q, D, Variables>
): ActionDefinition<NoInfer<Q>, NoInfer<D>, Variables> {
  return definition
}
