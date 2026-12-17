### Behaviour changes

- **objection:** Lists of model controllers answer at most 1000 rows: longer
  lists respond with 400 unless the request has a `range` or `limit` within
  it, or both. The new `maxRows` setting of controllers and relations raises the limit,
  and `Infinity` lifts it.
