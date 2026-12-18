### Behaviour changes

- **objection:** Models validate with Zod schemas generated from their
  properties, instead of Ajv. Invalid data throws the `HttpError` of
  `createValidationError()` with Zod's issue codes as `keyword` and without
  `params`, and some messages change, see the
  [upgrade guide](docs/upgrading-to-8.x.md#validation).
- **objection:** `validate()` of schemas receives `{ data, app, adapter, options }`
  and may be async. `validateAsync`, `parentData`, `rootData`,
  `instancePath`, `parentKey`, `parentIndex` and `ctx` are removed.
- **objection:** Formats of apps are Zod schemas in the `formats` option of
  `createObjectionAdapter()`. App keywords and types, `Validator`,
  `adapter.validator`, `compileJsonSchema()`, `compileDitoSchema()`,
  `adapter.createValidationError()`, `createValidator()`, `getValidator()`,
  `convertSchema()`, `addRelationSchemas()` and the exports `keywords` and
  `formats` are removed.
- **objection:** Unknown keywords, formats and types throw when the models are
  set up.
