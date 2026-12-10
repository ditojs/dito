### Fixes

- **utils:** The types of `mapConcurrently()` accept thenables as input, not only promises.
- **utils:** The types of `mapSequentially()` accept any iterable as input, e.g. a `Set`, and thenables.
- **utils:** The types of `debounceAsync()` accept functions that aren't async, and the debounced function returns a promise.
- **utils:** The types of `escapeHtml()` and `stripHtml()` accept numbers and booleans.
- **utils:** The types of the key shorthand of `groupBy()`, `pickBy()` and `mapValues()` only accept string keys, as other keys don't work.
- **utils:** The types of `asArray()` return readonly arrays unchanged, instead of wrapping them in another array.
