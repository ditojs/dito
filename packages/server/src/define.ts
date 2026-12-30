import type { z } from 'zod'
import type {
  ActionAuths,
  ActionDefinition,
  Authorize,
  AuthorizedActions,
  ControllerDefinition,
  LayeredAuthorize,
  MixinDefinition,
  UserVariables
} from './types.ts'

// Only give the controller its types, and its handlers the `user` that
// `authorize` guarantees.
export function defineController<
  const Auth extends Authorize | undefined = Authorize | undefined,
  const Auths extends ActionAuths = {},
  Mixins = unknown
>(
  definition: Omit<ControllerDefinition, 'authorize' | 'mixins' | 'actions'> & {
    authorize?: Auth
    mixins?: Mixins & readonly MixinDefinition[]
    actions?: AuthorizedActions<
      Auths,
      LayeredAuthorize<Auth, Mixins>,
      {},
      Record<string, unknown>
    >
  }
): ControllerDefinition {
  return definition as ControllerDefinition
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
  Variables = {},
  const Auth extends Authorize | undefined = undefined
>(
  definition: Omit<
    ActionDefinition<Q, D, Variables>,
    'authorize' | 'handler'
  > & {
    authorize?: Auth
    handler: ActionDefinition<
      Q,
      D,
      Variables & UserVariables<Auth>
    >['handler']
  }
): ActionDefinition<NoInfer<Q>, NoInfer<D>, Variables> & { authorize?: any } {
  return definition as ActionDefinition<any, any, Variables>
}
