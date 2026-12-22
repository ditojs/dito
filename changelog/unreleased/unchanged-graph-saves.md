### Fixes

- **drizzle:** Graph patches compare incoming values against stored rows before
  validating, skipping unchanged rows and writing only changed columns so nested
  JSON defaults do not dirty untouched columns.
