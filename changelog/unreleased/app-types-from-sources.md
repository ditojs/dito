### Behaviour changes

- **app:** The published types are generated from the sources instead of
  written by hand, so they state what the code does. Where the two disagreed,
  the types changed:
  - `Model.definition` holds the merged definitions: `hooks` are arrays of
    handlers, `assets` is `null` without assets, and `properties` and
    `relations` are plain objects. `getRelations()` and `getRelation()` return
    dito's relations, `static schema` takes a partial schema, and
    `getReference()` also takes id arrays and objects.
  - `Storage` takes the type of its config as `Storage<$Config>`, its file
    methods need only `{ key }`, `convertAssetFile()` takes partial file
    objects, `AssetFileObject.url` is optional, and `_readFile()`,
    `_listKeys()` and `_listFiles()` can resolve to `undefined`.
  - The options of `new Application()` are optional, and `app.config` has the
    type of the resolved config.
  - The helper types that the types file exposed without exporting them, like
    `OrArrayOf`, `ModelDataProperties` or `JSONSchemaType`, are gone.

### New

- **app:** The types `ModelDefinition`, `Relation` and `UserModelClass` are
  exported.
