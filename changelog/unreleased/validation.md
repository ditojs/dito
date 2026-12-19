### Behaviour changes

- **objection:** Models validate with Zod schemas instead of Ajv, throwing
  `HttpError` (400) with Zod issue codes; `validate()` receives
  `{ data, app, adapter, options }` and may be async, app formats use Zod
  schemas in `createObjectionAdapter({ formats })`, unknown keywords, formats
  and types throw on setup, and `Validator`, `convertSchema()`,
  `compileJsonSchema()`, `compileDitoSchema()`, `keywords` and `formats` are
  removed. See [Validation](../../docs/upgrading-to-8.x.md#validation).
- **objection:** `patch: true` only makes top-level properties optional; nested
  JSON objects are replaced as whole values and must include their required
  properties.

### New

- **objection:** `validate()` can return a list of errors (`string` or
  `{ message, path }`) to report issues at nested paths.

### Fixes

- **objection:** Model validation reads only own stored properties instead of
  computed property getters.
