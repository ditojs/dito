### New

- **objection:** Model controllers declare the filters of requests in
  `filters`, with a Zod schema for the value and a `where` that gets the
  context of the request. `defineFilter()`, `defineTextFilter()` and
  `defineDateRangeFilter()` define them.

### Behaviour changes

- **objection:** Requests only use the filters that a controller declares in
  `filters`, where all filters of the model were allowed. Others answer 400.
  `allowFilter` is removed.
- **objection:** Models have no `filters`. `applyFilter()`, `allowFilter()`,
  `QueryFilters`, the `filter` parameter of `find()`, the names of filters in
  the `filter` of relations and `compileParametersValidator()` are removed.
  Code and relations use `modifiers` instead.
