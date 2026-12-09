### Behaviour changes

- **admin, ui:** Refs to the components only expose their documented methods,
  e.g. `focus()` and `blur()` of `DitoInput`; their other internals are no
  longer reachable.
