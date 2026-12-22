### Fixes

- **drizzle:** `validateRecord()` trusts stored assets regardless of their
  stored `url`, while client saves and foreign URLs in saves keep their checks.
