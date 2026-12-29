### Fixes

- **schema:** The types accept `properties` with only some of the keys next to
  `values`, e.g. `{ values: true, properties: { title: { minLength: 1 } } }`.
