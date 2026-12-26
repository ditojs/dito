### Fixes

- **schema:** The types refuse `minItems` and `maxItems` next to the `tuple` of
  a list, which can't be converted.
- **schema:** The types accept `type: 'asset'` only for objects that can have a
  `key` and a `name`, as files do, instead of for all objects.
