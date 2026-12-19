### Behaviour changes

- **objection:** Model schemas use Dito.js' own keywords instead of JSON
  Schema: `variants`, `union`, `tuple`, `keys` and `values`, functions for
  schemas that contain themselves, and `type: 'buffer'` replace `$ref`,
  `definitions`, `allOf`, `anyOf`, `oneOf`, `discriminator` objects, `const`,
  `prefixItems`, `additionalProperties`, `patternProperties`, `required` lists
  and `instanceof`, which throw on setup. See
  [Keywords](../../docs/upgrading-to-8.x.md#keywords).
- **objection:** Unknown keys fail with `must not contain the key "x"`, and
  `enum`s of one value with `must be "x"`.
- **objection:** `Schema`, `SchemaType` and `ValidateResult` are exports of
  `@ditojs/schema`, and `description` no longer becomes a comment in
  migrations.

### New

- **schema:** `@ditojs/schema` holds the keywords of model schemas, their types
  and `convertSchema()`, which converts them to Zod schemas, also outside of
  models, see [`convertSchema()`](../../docs/api/server/validation.md#convertschema).
  `getImpliedType()` returns the type that the keywords of a schema imply.
