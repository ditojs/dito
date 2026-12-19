### Behaviour changes

- **objection:** `static validate()` of models checks the whole model's data,
  in place of the `validate()` function of `static schema`, which throws on
  setup. See [Validation](../../docs/upgrading-to-8.x.md#validation).
