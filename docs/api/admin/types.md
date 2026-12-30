# Types

The TypeScript types that `@ditojs/admin` exports. Most schema types take the
type of the edited item as `$Item`, which types the `item` of the contexts
that callbacks receive. The types need `"moduleResolution": "bundler"` in the
app's `tsconfig.json`.

```ts
import type { FormSchema, SchemaContext } from '@ditojs/admin'

interface Book {
  id: number
  title: string
  price: number
}

export const bookForm: FormSchema<Book> = {
  type: 'form',
  fields: {
    title: { type: 'text', required: true },
    price: {
      type: 'number',
      decimals: 2,
      visible: ({ item }: SchemaContext<Book>) => item.title !== ''
    }
  }
}
```

## Defining schemas

`defineView()`, `defineForm()` and `defineField()` return the schema that they
receive as it is. They are optional, and let editors complete and check its
options. In JavaScript, mistakes are only reported with `checkJs`:

```ts
import { defineField, defineForm, defineView } from '@ditojs/admin'

// Shared by several forms:
const color = defineField({ type: 'color', label: 'Color' })

const bookForm = defineForm<Book>({
  type: 'form',
  label: ({ item }) => item.title,
  fields: { title: { type: 'text' }, color }
})

export const books = defineView<Book>({
  type: 'view',
  field: { type: 'list', resource: 'books', form: bookForm }
})
```

| Function               | Parameter           | Description                                                                            |
| ---------------------- | ------------------- | -------------------------------------------------------------------------------------- |
| `defineView<$Item>()`  | `View<$Item>`       | Defines a view, page or menu. `$Item` is the item of the list in views with a `field`. |
| `defineForm<$Item>()`  | `FormSchema<$Item>` | Defines a form.                                                                        |
| `defineField<$Item>()` | `Field<$Item>`      | Defines a field, e.g. to share it between forms.                                       |

`defineField()` returns the schema of the field's type, e.g. `ColorSchema`.
With `$Item`, TypeScript can't infer that type, and the result can be any field.
Forms accept it for texts, numbers and booleans. For other values and for panels,
name the type as well: `defineField<Book, 'date'>()`.

Without `$Item`, the `item` of callbacks isn't typed. JavaScript has no type
arguments, so it types the `item` with a `@type` comment instead, e.g.
`/** @type {import('@ditojs/admin').FormSchema<Book>} */`.

## Admin and configuration

| Type                       | Description                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------- |
| `DitoAdmin`                | The admin class, see [DitoAdmin](./admin.md).                                                     |
| `GlobalConfig`             | The global `dito` object: `base`, `api`, `settings`.                                              |
| `ApiConfig`                | The configuration of the admin's API layer.                                                       |
| `ApiResource`              | A resource of the server API, with `type`, `path`, `method`, `id`, `parent` and `query`.          |
| `Resource`                 | The `resource` option of schemas: a path, or an object with `path`, `method`, `data` and `query`. |
| `RequestMethod`            | The signature of `api.request()`.                                                                 |
| `RequestMethodResponse<T>` | A `Response` with the parsed `data`.                                                              |
| `HttpMethod`               | `'get'`, `'post'`, `'put'`, `'patch'`, `'delete'`, … in lower case.                               |

## Contexts

| Type                   | Description                                                                            |
| ---------------------- | -------------------------------------------------------------------------------------- |
| `AdminContext`         | `admin.context`, see [AdminContext](./admin.md#admincontext).                          |
| `SchemaContext<$Item>` | The context of schema callbacks and event handlers, see [SchemaContext](./context.md). |
| `AdminUser`            | The logged-in user, with `roles` and `hasRole()`.                                      |

## Schema values and events

| Type                                                | Description                                                                                   |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `SchemaValue<$Item, $Params, $ReturnValue>`         | A schema option that takes a value or a `SchemaValueCallback` returning it.                   |
| `SchemaValueCallback<$Item, $Params, $ReturnValue>` | A callback that receives the `SchemaContext`, merged with `$Params`.                          |
| `ItemEventHandler<$Item>`                           | An event handler that receives the `SchemaContext`.                                           |
| `ErrorEventHandler<$Item>`                          | An event handler whose context has the `error`.                                               |
| `ToggleEventHandler<$Item>`                         | The `onToggle` handler of sections, inlined forms and trees, with `collapsed` in its context. |
| `SchemaToggle<$Item>`                               | The `onToggle` option of collapsible schemas.                                                 |

See [Events](./events.md).

## Schemas

| Type                                | Description                                                                                                     |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `View<$Item>`                       | A top-level view: `ViewSchema`, `PageSchema` or `MenuSchema`.                                                   |
| `ViewSchema<$Item>`                 | `type: 'view'`.                                                                                                 |
| `PageSchema`                        | `type: 'page'`, see [`page`](./schemas.md#page).                                                                |
| `MenuSchema<$Item>`                 | `type: 'menu'`, a group of views in the navigation.                                                             |
| `FormSchema<$Item>`                 | `type: 'form'`.                                                                                                 |
| `ResolvableForm<$Item>`             | A form, a record of forms, or a promise or function returning them.                                             |
| `TabSchema<$Item>`                  | `type: 'tab'`, in the `tabs` of forms, views and sections.                                                      |
| `Field<$Item>`                      | The union of all field schemas.                                                                                 |
| `Fields<$Item>`                     | A record of field schemas, keyed by the names of their values.                                                  |
| `SourceField<$Item, $Parent>`       | The union of the schemas that hold items: lists, objects and trees.                                             |
| `SchemaByType<$Item, $Parent>`      | Maps each type name to its schema type. Apps add their own types, see [`defineType()`](#definetype).            |
| `ButtonSchema<$Item>`               | `type: 'button' \| 'submit'`.                                                                                   |
| `Buttons<$Item>`                    | A record of button schemas, whose `type` is optional, and of the types that apps add.                           |
| `CheckboxSchema<$Item>`             | `type: 'checkbox'`.                                                                                             |
| `CheckboxesSchema<$Item>`           | `type: 'checkboxes'`.                                                                                           |
| `CodeSchema<$Item>`                 | `type: 'code'`.                                                                                                 |
| `ColorSchema<$Item>`                | `type: 'color'`.                                                                                                |
| `ColorFormat`                       | The `colorFormat` option of colors: `'hex'`, `'rgb'`, `'hsl'`, …                                                |
| `ComponentSchema<$Item>`            | `type: 'component'`, with a custom Vue component.                                                               |
| `DateSchema<$Item>`                 | `type: 'date' \| 'datetime' \| 'time'`.                                                                         |
| `InputSchema<$Item>`                | The text inputs: `'text'`, `'email'`, `'url'`, `'password'`, `'tel'`, `'hostname'`, `'domain'`, `'creditcard'`. |
| `LabelSchema<$Item>`                | `type: 'label'`.                                                                                                |
| `ListSchema<$Item, $Parent>`        | `type: 'list'`.                                                                                                 |
| `ColumnSchema<$Item, $Value>`       | A column of a list.                                                                                             |
| `Columns<$Item>`                    | A record of column schemas.                                                                                     |
| `DisplaySchema<$Item, $Value>`      | How a value shows read-only, in columns and details, see [`DisplaySchema`](./schemas.md#displayschema).         |
| `Details<$Item>`                    | The `details` of tree items, a record of `DisplaySchema`s.                                                      |
| `MarkupSchema<$Item>`               | `type: 'markup'`.                                                                                               |
| `MultiselectSchema<$Item, $Option>` | `type: 'multiselect'`.                                                                                          |
| `NumberSchema<$Item>`               | `type: 'number' \| 'integer'`.                                                                                  |
| `ObjectSchema<$Item, $Parent>`      | `type: 'object'`.                                                                                               |
| `PanelSchema<$Item>`                | `type: 'panel'`.                                                                                                |
| `ProgressSchema<$Item>`             | `type: 'progress'`.                                                                                             |
| `RadioSchema<$Item>`                | `type: 'radio'`.                                                                                                |
| `SectionSchema<$Item>`              | `type: 'section'`.                                                                                              |
| `SelectSchema<$Item>`               | `type: 'select'`.                                                                                               |
| `SliderSchema<$Item>`               | `type: 'slider'`.                                                                                               |
| `SpacerSchema<$Item>`               | `type: 'spacer'`.                                                                                               |
| `SwitchSchema<$Item>`               | `type: 'switch'`.                                                                                               |
| `TextareaSchema<$Item>`             | `type: 'textarea'`.                                                                                             |
| `TreeListSchema<$Item, $Parent>`    | `type: 'tree-list'`.                                                                                            |
| `TreeObjectSchema<$Item, $Parent>`  | `type: 'tree-object'`.                                                                                          |
| `UploadSchema<$Item>`               | `type: 'upload'`.                                                                                               |
| `ValueSchema<$Item>`                | `type: 'value'`.                                                                                                |
| `ClipboardConfig`                   | The `clipboard` option of forms: `true`, or `copy()` and `paste()` callbacks.                                   |

See [Schemas](./schemas.md).

## Shared schema settings

| Type                                | Description                                                                        |
| ----------------------------------- | ---------------------------------------------------------------------------------- |
| `SchemaBase<$Item>`                 | The options of all schemas: `panels` and the `on…` lifecycle handlers.             |
| `FieldSchemaBase<$Item>`            | The options of all fields: `label`, `visible`, `default`, `validate`, …            |
| `RouteSchemaBase<$Item>`            | The options of views and forms, also of inlined forms and dialogs.                 |
| `SourceSettings<$Item, $Parent>`    | The options of lists, objects and trees: `form`, `columns`, `creatable`, …         |
| `SelectionSettings<$Item, $Option>` | The options of fields with options: `options`, `relate`, `search`.                 |
| `SchemaOptions<$Item, $Option>`     | The `options` option.                                                              |
| `SchemaOptionsOption<$Value>`       | One option: a value, or `{ label, value }`.                                        |
| `NumberSettings<$Item>`             | The options of numbers, sliders and progress bars: `minimum`, `maximum`, `step`, … |
| `TextSettings<$Item>`               | The `trim` option of text inputs and textareas.                                    |
| `SchemaLabel`                       | Text, `html` or `{ text, prefix, suffix }`: the `label` of fields and items.       |
| `TextOrHtml`                        | Text, `html` or `{ text }`, see [Text and HTML](./schemas.md#text-and-html).       |
| `AffixSettings<$Item>`              | The `prefix` and `suffix` options.                                                 |
| `SchemaAffix`                       | One prefix or suffix, see [Affixes](./schemas.md#affixes).                         |
| `DataSettings<$Item>`               | The `data` and `dataPath` options of `value`.                                      |

## Custom components and types

| Type                                  | Description                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------- |
| `CustomComponentProps<$Item, $Value>` | The props of custom components: `schema`, `context`, `modelValue`, `errorsElementId`. |
| `CustomComponentEmits<$Value>`        | The events of custom components: `update:modelValue`, `change`, `focus`, `blur`.      |
| `TypeDescriptor`                      | The descriptor of a field type, see [TypeDescriptor](#typedescriptor).                |

## Utility types

| Type                     | Description                                                              |
| ------------------------ | ------------------------------------------------------------------------ |
| `OrArrayOf<T>`           | `T \| T[]`                                                               |
| `OrPromiseOf<T>`         | `T \| Promise<T>`                                                        |
| `OrRecordOf<T>`          | `T \| Record<string, T>`                                                 |
| `OrFunctionReturning<T>` | `T \| (() => T)`                                                         |
| `Resolvable<T>`          | A value, record, promise or function, resolved to `T` or a record of it. |

The schemas in `views`, in `items` of menus, in `tabs` and `panels`, and in
`forms` of lists and objects can also be loaded, one by one or all at once: by a
promise or a function that returns one, e.g. `() => import('./book.js')`, of a
module that exports one schema, or all of them as its default export.

## TypeDescriptor

A type descriptor defines a type of fields: the Vue component that
renders it, and how the admin handles its schemas and values, also where they
aren't rendered, e.g. when items are created, serialized or validated. Its
flags are statements about the type; the defaults of schema options start with
`default`. Members marked _Hook_ are functions that the admin calls.

### defineType()

```ts
import { defineType } from '@ditojs/admin'

defineType(descriptor: TypeDescriptor): TypeDescriptor
```

Registers a type of fields under `descriptor.type`, replacing a
type of the same name. Call it before the admin resolves its views. It throws
for unknown members, naming the replacement of the options of 3.x, and for the
name of a built-in type without `override: true`.

The component receives the same props and emits the same events as the
components of [`type: 'component'`](./schemas.md#component). Schemas of
custom types can't use the [removed keys](./schemas.md#removed-keys), e.g.
`format`, `compute` or `data` (see `resolvesValue`); the admin throws for
them.

#### Parameters

| Name         | Type             | Description                            |
| ------------ | ---------------- | -------------------------------------- |
| `descriptor` | `TypeDescriptor` | The descriptor, see the members below. |

#### Return value

The registered descriptor, with the defaults filled in.

#### Example

```js
import { defineType } from '@ditojs/admin'
import RatingInput from './RatingInput.vue'

defineType({
  type: 'rating',
  component: RatingInput,
  defaultValue: 0,
  defaultWidth: 'auto',

  getValidations({ schema }) {
    return { range: [0, schema.maximum ?? 5] }
  },

  getDisplayValue({ value }) {
    return `${value ?? 0} stars`
  }
})
```

```js
// In a schema:
rating: { type: 'rating', maximum: 10, label: 'Rating' }
```

In TypeScript, add the schema of the type to `SchemaByType`, so that fields and
`buttons` accept it. This also works for types that functions in
[`api.defaults`](./admin.md#defaults) turn into other types:

```ts
import type { FieldSchemaBase } from '@ditojs/admin'

declare module '@ditojs/admin' {
  interface SchemaByType<$Item, $Parent> {
    rating: FieldSchemaBase<$Item> & { type: 'rating'; maximum?: number }
  }
}
```

The key has to be the same as `type`, and the type parameters have to be called
`$Item` and `$Parent`. The schemas of built-in types can't be declared again.

`$Item` is the item that has the property. Only for types whose schema has
`columns`, like those that extend `ListSchema<$Item, $Parent>`, it is an item in
the property, and `$Parent` the one that has the property.

### Members

#### type

```ts
type: string | string[]
```

The type, or the types that share the descriptor, e.g.
`['date', 'datetime', 'time']`.

#### component

```ts
component: VueComponent
```

The Vue component that renders the type.

#### override

```ts
override?: boolean
```

Replace the built-in type of the same name, e.g. `'color'`. Without it,
`defineType()` throws for the names of built-in types.

#### defaultValue

```ts
defaultValue?: any | ((context: SchemaContext) => any)
```

The default of `default`, the value that new items and missing values get.
Default `null`. A function is called with the context of the field and
returns the default. Objects are cloned for each use.

#### defaultNested

```ts
defaultNested?: boolean
```

The default of `nested`. Default `true`: fields of the type keep their
value under their own name in the item, and their contexts describe that
value. Types with `false`, like sections and panels, work on the item itself
unless a schema sets `nested: true`; only these types accept `nested` in
schemas, the others throw.

#### defaultVisible

```ts
defaultVisible?: boolean
```

The default of `visible`. Default `true`.

#### defaultMultiple

```ts
defaultMultiple?: boolean
```

The default of `multiple`, for types that hold one or several values. Default
`false`.

#### defaultWidth

```ts
defaultWidth?: string | number
```

The default of `width`, e.g. `'auto'` for buttons and switches.

#### defaultExclude

```ts
defaultExclude?: boolean | ((context: SchemaContext) => boolean)
```

The default of `exclude`: whether the value is left out of the data sent to
the server. `true` for buttons, labels and spacers.

#### ignoresMissingValue

```ts
ignoresMissingValue?: boolean | ((context: SchemaContext) => boolean)
```

Values that are missing don't get their defaults, e.g. passwords, which the
server doesn't return.

#### resolvesValue

```ts
resolvesValue?: boolean
```

The value resolves from `schema.data` or `schema.dataPath`, like the values of
`value` fields. Only these types (and panels) support the `data`
option.

#### generatesLabel

```ts
generatesLabel?: boolean
```

Fields without `label` get a label generated from their name. Default
`true`.

#### hasLabel

```ts
hasLabel?: boolean | ((context: SchemaContext) => boolean)
```

The container renders the label of the field. Default `true`. Types that
display the label themselves return `false`.

#### omitsSpacing

```ts
omitsSpacing?: boolean
```

The container leaves out the spacing around the field.

#### rendersLabel

```ts
rendersLabel?: boolean
```

The component renders as the label of its container, when it has one, like
`type: 'label'`.

#### alignsBelowLabels

```ts
alignsBelowLabels?: boolean
```

Fields without a label align below the labels of the other fields in their
row. Default `true`. Dito's sections, lists and objects set it to
`false`: their boxes start at the top of the row.

#### submitsData

```ts
submitsData?: boolean
```

Forms and sources count buttons of the type like `submit` buttons, for their
dirty state and whether they can save. Submitting the data is up to the
component.

#### hasEmbeddedForms

```ts
hasEmbeddedForms?: boolean
```

For types that hold items: the forms of the items render inside the form or
view of their source, instead of in routes of their own, as in trees.

#### getOptionsDataSchema()

```ts
getOptionsDataSchema?(schema: object): any
```

_Hook._ Returns the data schema of the options that the admin loads for the
field, e.g. `schema => schema.options`. Only types with it load options.

#### getDisplayValue()

```ts
getDisplayValue?(context: SchemaContext): string
```

_Hook._ Returns the text that list cells without `render()` and item labels
show for the value, e.g. formatted dates. Without it, they show the value.

##### Example

```js
getDisplayValue({ value }) {
  return value != null ? `${Math.round(value * 100)} %` : ''
}
```

#### getValidations()

```ts
getValidations?(context: SchemaContext): Record<string, any>
```

_Hook._ Returns the validations of the value, keyed by validator name, e.g.
`{ email: true }` or `{ range: [0, 10] }`. `required`, the limits of strings
and arrays and `validate()` are added to them.

#### getProperty()

```ts
getProperty?(schema: object, context: SchemaContext): object | null
```

_Hook._ Returns the data type of the values in the format of the server's
`properties`, or `null` for types without a value. It decides their empty
value, e.g. `''` for strings with `nullable: false`, and whether a loaded
`null` counts as missing: values of a type that aren't `nullable` get their
default instead. Values of types without it have no empty value: they stay
missing unless they have a `default`, and keep `null`.

##### Example

```js
getProperty: () => ({ type: 'number' })
```

#### setupSchema()

```ts
setupSchema?(options: {
  schema: object
  api: ApiConfig
  name: string
}): Promise<any> | void
```

_Hook._ Sets up each schema of the type when the views are resolved (for
each login), after `api.defaults` are applied, e.g. resolves schemas or
modules that it contains. The admin awaits it.

##### Example

```js
async setupSchema({ schema }) {
  // Accept `presets` as a function that loads them, e.g. a dynamic import:
  if (typeof schema.presets === 'function') {
    schema.presets = await schema.presets()
  }
}
```

#### deserializeValue()

```ts
deserializeValue?(context: SchemaContext): any
```

_Hook._ Converts a loaded value to the value that the component edits, e.g.
date strings to `Date` objects. Runs before the schema's own
`deserializeValue()`, which receives its result.

#### serializeValue()

```ts
serializeValue?(context: SchemaContext): any
```

_Hook._ Converts the edited value for storage, before the schema's own
`serializeValue()`, which receives its result. When the final result is
`undefined`, the key is left out of the serialized data.

##### Example

```js
deserializeValue({ value }) {
  return value != null ? new Set(value) : value
},

serializeValue({ value }) {
  return value instanceof Set ? [...value] : value
}
```
