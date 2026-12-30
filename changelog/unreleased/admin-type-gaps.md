### Behaviour changes

- **admin:** The members of the type `CustomComponentEmits` are the arguments of
  the events, as Vue expects them, instead of functions, so types that read them,
  e.g. `CustomComponentEmits['change']`, change.

### Fixes

- **admin:** `defineEmits<CustomComponentEmits>()` types the events of custom
  components, instead of refusing all of them.
- **admin:** Forms with an `$Item` accept the result of `defineField<Item>()` for
  texts, numbers and booleans, without naming the type of the field.
- **admin:** The types accept more of what already works: `if` and `path` of
  menus, the widths `'>auto'` and `'calc(50% - 8px)'`, `heading: false` in `nodes`
  of markup fields, and `trim` in code fields.
