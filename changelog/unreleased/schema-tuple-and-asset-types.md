### Fixes

- **schema:** The types refuse `tuple` rules of lists that can't be converted:
  empty ones, and those next to `minItems` or `maxItems`.
- **schema:** The types accept `type: 'asset'` only for objects that can have a
  `key` and a `name`, as files do, instead of for all objects.
