### New

- **auth, objection:** `users.defineActions()` resolves `self` to the
  logged-in user in model controllers of the users' model, and
  `users.isSelf` authorizes users for their own record there, so these
  controllers need no `resolveId` and `authorize` function of their own. See
  [Users](../../docs/guide/server/users.md).
- **server, objection:** Mixins take `resolveId`, and model controllers pass
  their `model` to the functions of `authorize` and `resolveId` and to their
  actions.
