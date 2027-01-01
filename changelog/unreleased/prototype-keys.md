### Fixes

- **server:** `createValidationError()` handles field paths matching
  `Object.prototype` property names such as `toString` or `constructor`.
- **utils:** `clone()` copies own `__proto__` properties as own data properties
  without changing the clone's prototype.
