### Behaviour changes

- **admin:** The types of the components, e.g. `DitoSection` and the widgets,
  come from the sources. Widgets declare a typed `change` event, so the return
  type of their `onChange` handlers is `any`.

### New

- **admin:** `DitoPane`'s `names` accepts `null`, and the slots of
  `DitoSchemaField` and `DitoSchemaForm` are typed.
