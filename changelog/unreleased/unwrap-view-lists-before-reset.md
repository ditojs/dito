### Behaviour changes

- **admin:** Only the response of a list's own `resource` can hold the list as
  `{ results, total }`, also as part of the whole data of its view. Lists in the
  data of forms and further lists of views have to be arrays.

### Fixes

- **admin:** In views that load their whole data through the resource of a
  paginated list, `computeValue()` no longer sees the list as
  `{ results, total }` before it is unwrapped.
