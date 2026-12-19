# Model validation

Models validate their data with [Zod](https://zod.dev/) schemas that Dito.js
generates from their [properties](model.md#static-properties), when the adapter sets
up the models. Apps don't write the Zod schemas of models, only their
[formats](#formats). See [Validation](../../guide/server/validation.md) for how
to use it.

## Schemas

Model properties are schemas of `@ditojs/schema`, which converts them to Zod.
These keywords validate:

| Keyword                             | Validates                                                                                                                                        |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `type`                              | A JSON type, `text`, `date`, `datetime`, `timestamp`, a [built-in type](#built-in-types) or a model name. An array of types accepts any of them. |
| `required: true`                    | The value is neither `null`, `undefined` nor `''`. Also rejects `null` for `nullable` values.                                                    |
| `nullable: true`                    | Also accepts `null`.                                                                                                                             |
| `default`                           | The value of a missing key, in inserts. `'now()'` is a database default and is left out.                                                         |
| `enum`                              | One of the values. Objects and arrays are compared by their contents.                                                                            |
| `minimum`, `maximum`                | Numbers, as Zod's `min()` and `max()`.                                                                                                           |
| `range: [min, max]`                 | Numbers between `min` and `max`, both included.                                                                                                  |
| `decimals`                          | Numbers with at most that many decimal places.                                                                                                   |
| `minLength`, `maxLength`, `pattern` | Strings. Lengths count UTF-16 code units, as `string.length` does. Patterns are strings of Unicode regular expressions, or `RegExp` objects.     |
| `format`                            | Strings, see [Formats](#formats).                                                                                                                |
| `items`, `minItems`, `maxItems`     | Arrays, whose items all match `items`.                                                                                                           |
| `tuple`                             | Arrays with exactly these items, in this order, followed by any number of `items`.                                                               |
| `properties`, `values`, `keys`      | Objects, see [Objects](#objects).                                                                                                                |
| `variants`, `discriminator`         | Objects of several shapes, by the value of their tag, see [Variants](../../guide/server/validation.md#variants).                                 |
| `union`                             | Values that match any of the schemas.                                                                                                            |
| `validate`                          | A function, see [validate](#validate).                                                                                                           |

Wherever a keyword takes a schema, e.g. `items`, a value of `properties` or
`variants`, or a part of `union`, a function that returns the schema works
too. Dito.js calls it once, when it converts the schema, so schemas can
contain themselves: `items: () => section`.

`primary`, `foreign`, `unique`, `index`, `unsigned`, `specificType`,
`computed`, `hidden` and `version` don't validate: models and migrations read
them, see [`Model`](model.md).

Other keywords throw when the adapter sets up the models, among them the
keywords of JSON Schema that Dito.js doesn't use, see
[Upgrading to 8.x](../../upgrading-to-8.x.md#validation). So do unknown
formats and types, `required` with other values than booleans, `decimals`
with other values than numbers, and `RegExp` objects with the flags `g` or
`y`.

### Objects

| Schema                                            | Accepts                                                                             |
| ------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `{ type: 'object' }`                              | Any object.                                                                         |
| `{ properties }`                                  | The listed properties, and no others.                                               |
| `{ properties, values: true }`                    | The listed properties, and others of any value.                                     |
| `{ properties, values: schema }`                  | The listed properties, and others that match `values`.                              |
| `{ values: schema }`                              | Maps of any keys to values that match `values`.                                     |
| `{ keys: '^[a-z]+$', values }`                    | Maps of keys that match the pattern, also a `RegExp`.                               |
| `{ keys: ['small', 'large'], values }`            | Maps of the listed keys, each optional.                                             |
| `{ variants, discriminator, properties, values }` | Objects whose tag `discriminator`, `'type'` by default, names a variant, see below. |

`keys` can't be combined with `properties`.

Each variant of `variants` is a schema with `properties` and `values`, and
receives the `properties` and `values` next to `variants`. Its tag is
required, and its value names the variant.

### Inserts and patches

Inserts apply `required` and the defaults. Patches only validate the given
keys, without `required` and defaults. The tag of `variants` stays required
in patches.

### validate

```js
properties: {
  title: {
    type: 'string',
    validate({ data }) {
      if (data !== data.trim()) {
        throw new Error('must not have surrounding white-space')
      }
    }
  }
}
```

The function checks the value it is declared on, after the other checks of
the value passed. It receives one object:

| Property  | Description                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------ |
| `data`    | The value.                                                                                       |
| `app`     | The application.                                                                                 |
| `adapter` | The adapter.                                                                                     |
| `options` | The kind of validation: `patch`, `async` and `graph`, which is `true` for graphs with relations. |

Returning `false` fails with the message `is invalid`. Throwing fails with the
error's message. A returned list fails with its errors, each a message or
`{ message, path }`, where `path` is the list of keys from the value to what
the error is about. Returning nothing, `true` or an empty list passes. Async
functions only run in asynchronous validation, see
[Asynchronous validation](../../guide/server/validation.md#asynchronous-validation).

## Formats

| Format      | Validates                                              |
| ----------- | ------------------------------------------------------ |
| `date`      | Dates, `2026-10-21`.                                   |
| `time`      | Times without a zone, `14:30:00`.                      |
| `datetime`  | Dates and times with a zone, `2026-10-21T14:30:00Z`.   |
| `email`     | Email addresses.                                       |
| `uri`/`url` | URLs.                                                  |
| `uuid`      | UUIDs.                                                 |
| `hostname`  | Hostnames.                                             |
| `ipv4`      | IPv4 addresses.                                        |
| `ipv6`      | IPv6 addresses.                                        |
| `color`     | Hex colors: `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`. |

Apps add their own as Zod schemas, with the option `formats` of
`createObjectionAdapter()`. A property with `format: 'slug'` is validated by
it, together with its other checks:

```js
import { z } from 'zod'

createObjectionAdapter(app, {
  models,
  formats: {
    slug: z.string().regex(/^[a-z0-9-]+$/, 'must be a slug')
  }
})
```

## Built-in types

| Type       | Schema                                                                                                                                    |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `color`    | `{ type: 'string', format: 'color' }`: hex colors only, no color names. Colors in object formats (`rgb`, `hsl`, …) need `type: 'object'`. |
| `password` | Strings, stored as string columns. The admin leaves them out of the data until they change.                                               |
| `asset`    | An asset file object: `key`, `name`, `type`, `size` (required), `url`, `width`, `height`, `profile`.                                      |
| `buffer`   | Node.js `Buffer`s, stored as binary columns.                                                                                              |

## Errors

Invalid data throws the error of
[`createValidationError()`](controllers.md#createvalidationerror) with the
type `'ModelValidation'` and status 400. Its `errors` hold the issues by the
data path of the value, with Zod's issue code as `keyword`.

The messages complete the sentence in which the admin shows them,
`The {field} field {message}.`:

| Code                | Message                                                                                                         |
| ------------------- | --------------------------------------------------------------------------------------------------------------- |
| `invalid_type`      | `is required` for missing values, else `must be a string`, `must be a whole number`, `must be a list`, …        |
| `too_small`         | `must not be empty`, `must be at least 3 characters long`, `must contain at least 2 items`, `must be 1 or more` |
| `too_big`           | `must be at most 3 characters long`, `must contain at most 2 items`, `must be 10 or less`                       |
| `invalid_format`    | `must be a valid email address`, `must match pattern "^[a-z]+$"`, `must be a hex color`, …                      |
| `invalid_value`     | `must be one of the allowed values`, `must be "draft"` for an `enum` of one value                               |
| `invalid_key`       | `is not an allowed key`, for keys of maps that `keys` doesn't allow                                             |
| `unrecognized_keys` | `must not contain the key "draft"`, `must not contain the keys "a" and "b"`                                     |
| `invalid_union`     | `must be one of the allowed values` for `union` and the tag of `variants`, `is required` for missing tags       |
| `custom`            | `is required`, the messages of `decimals`, and those of `validate()`                                            |

The messages of the formats of apps and of `validate()` are kept as they are,
so word them to fit that sentence too.

## convertSchema()

`@ditojs/schema` converts schemas to Zod schemas on its own, also outside of
models, e.g. for the data that a controller action receives:

```js
import { convertSchema } from '@ditojs/schema'

const address = convertSchema({
  type: 'object',
  properties: {
    city: { type: 'string', required: true },
    country: { type: 'string', minLength: 2, maxLength: 2 }
  }
})
address.parse({ city: 'Zurich', country: 'CH' })
```

| Option    | Description                                                                                          |
| --------- | ---------------------------------------------------------------------------------------------------- |
| `patch`   | Make the top-level properties optional, without `required` and defaults. Default `false`.            |
| `async`   | Run async `validate` functions. The schema then needs `parseAsync()`. Default `false`.               |
| `formats` | Zod schemas of further formats by name, see [Formats](#formats).                                     |
| `types`   | Zod schemas of further types by name. Models pass their model classes here.                          |
| `context` | Values that `validate` functions receive next to `data`. Models pass `app`, `adapter` and `options`. |

`getIssueMessage(issue)` returns the [message](#errors) of a Zod issue. `getImpliedType(schema)`
returns the type that the keywords of a schema imply when it has no `type`,
e.g. `'object'` for `properties` or `variants`, or the type that all schemas
of a `union` share, else `null`. The
type `Schema<Value, Context>` checks schemas against the type of their value
and the `context` of their `validate` functions.
