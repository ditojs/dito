### Fixes

- **drizzle:** Graph patches only validate the rows that change, and only write
  their changed columns. Defaults no longer end up in columns that the save
  doesn't touch.
