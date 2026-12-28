### Behaviour changes

- **admin:** The types give callbacks the same `item` as at runtime, see
  [Which item a context describes](docs/api/admin/context.md#which-item-a-context-describes).
  Callbacks that relied on the wrong type show type errors:
  - In array properties, fields other than lists and trees receive the item
    that has the property, e.g. with `type: 'multiselect'`.
  - The options of lists, objects and trees about themselves, like `if`,
    `creatable` and `paginate`, and the fields in their `panels` receive the
    item that holds them. Name it as `ListSchema<Item, Parent>`, else it is
    `any`.
  - `render()`, `downloadUrl()` and `thumbnailUrl()` of uploads in array
    properties receive the array of files.
