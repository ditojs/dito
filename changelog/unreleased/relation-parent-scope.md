### Fixes

- **objection:** Relation controllers check the parent's `find` before
  `fetchRecord()` runs inside a child action's `authorize`.
