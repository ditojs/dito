### Behaviour changes

- **app:** `@ditojs/server` is renamed to `@ditojs/app`: install it under the
  new name and change the imports. `@ditojs/server` is the new server on Hono,
  so imports of `Application`, `Model` and the others that are left unchanged
  fail there as missing exports.
