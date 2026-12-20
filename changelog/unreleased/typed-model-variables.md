### Behaviour changes

- **server, objection:** The variables of model controllers, `model`,
  `createQuery()`, `fetchRecords()`, `id`, `fetchRecord()` and `parentId`, are
  typed only in the callbacks of model controllers and their relations, no
  longer in all contexts. Mixins that read them are typed as
  `MixinDefinition<ModelVariables>`, and plain controllers refuse them.
- **server:** `Middleware` is no longer Hono's `MiddlewareHandler`: its
  `c.set()` and `c.get()` also take the variables of the controller, such as
  `c.set('model', …)` in model controllers. Hono middleware still passes.

### New

- **server:** `defineMixin()`, `defineAction()` and the types of definitions
  and contexts, such as `MixinDefinition`, `RequestContext` and `Middleware`,
  take the variables of the controller as their last type argument.
- **objection:** `ModelVariables`, the variables of model controllers, and
  `RelationVariables`, those of relations, with `parentId`.
