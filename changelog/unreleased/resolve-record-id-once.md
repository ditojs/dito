### Fixes

- **objection:** A controller's `resolveId` runs once per request, also for
  record actions with an `authorize` function, which called it twice.
