### Behaviour changes

- **objection:** Model controllers check that a record or the parent of a
  relation is one that `find` finds by reading its id within `where` of
  `find`, instead of loading it with all that `find` selects and loads.
  Conditions that `query` of `find` adds no longer make custom record actions
  and requests on relations respond with 404: they belong in `where`.

### Fixes

- **objection:** Reading a record loads it and its relations once instead of
  twice, and saves once instead of three times. Controllers without `where`
  in `find` skip the checks.
