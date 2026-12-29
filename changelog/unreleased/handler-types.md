### Behaviour changes

- **drizzle:** In `defineModelController()`, the types give actions written as
  objects, such as `{ authorize, handler }`, the types of the `model` and `find`,
  as functions already have. `database` has the type that the app registers. Both
  were `any` or the type of any model, so mistakes in them show type errors.

### Fixes

- **server:** In `defineAction()`, the types keep the variables of model
  controllers, such as `model`, next to middleware that is defined elsewhere.
- **utils:** `isString()` narrows to `string` instead of `string | String`.
