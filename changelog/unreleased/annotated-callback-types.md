### Behaviour changes

- **admin:** Without an item type, `SchemaContext['item']` is `any` instead of
  an object with any keys. Types that use it as such an object need
  `Record<string, any>` instead.

### Fixes

- **admin:** Views and forms whose callbacks annotate their context, e.g. as
  `SchemaContext<Item>`, are accepted where schemas have no item type, such as
  the `views` of the admin.
- **admin:** The types of callbacks for `options` accept `null` and `undefined`,
  those of `class` in columns accept objects, and `resetItem()` and
  `mergeItem()` return the type of `item`.
