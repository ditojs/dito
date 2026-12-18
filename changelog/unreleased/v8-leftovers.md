### Behaviour changes

- **objection:** The undocumented `Model.getNextVersion()` is removed.

### New

- **objection:** The types `Where`, `ListOptions`, `RecordOptions` and
  `ValidateResult` are exported.

### Fixes

- **objection:** A list with items fails `items: false` with `must be empty`
  at the list, instead of `must be an object` at its first item.
