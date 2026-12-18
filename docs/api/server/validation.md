# Model validation

Models validate their data with [Zod](https://zod.dev/) schemas that Dito.js
generates from their [properties](model.md#static-properties), when the adapter sets
up the models. Apps don't write the Zod schemas of models, only their
[formats](#formats). See [Validation](../../guide/server/validation.md) for how
to use it.

## Schemas

Model properties are JSON schemas with Dito.js' additions. These keywords
validate:

| Keyword                                         | Validates                                                                                                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `type`                                          | A JSON type, `text`, `date`, `datetime`, `timestamp`, a [built-in type](#built-in-types) or a model name. An array of types accepts any of them. |
| `required: true`                                | The value is neither `null`, `undefined` nor `''`. Also rejects `null` for `nullable` values.                                                    |
| `required: [...]`                               | The listed keys are present.                                                                                                                     |
| `nullable: true`                                | Also accepts `null`.                                                                                                                             |
| `default`                                       | The value of a missing key, in inserts. `'now()'` is a database default and is left out.                                                         |
| `const`, `enum`                                 | One of the values. Objects and arrays are compared by their contents.                                                                            |
| `minimum`, `maximum`, `multipleOf`              | Numbers, as Zod's `min()`, `max()` and `multipleOf()`.                                                                                           |
| `range: [min, max]`                             | Numbers between `min` and `max`, both included.                                                                                                  |
| `decimals`                                      | Numbers with at most that many decimal places, any with `'*'`.                                                                                   |
| `minLength`, `maxLength`, `pattern`             | Strings. Lengths count UTF-16 code units, as `string.length` does. Patterns are Unicode regular expressions.                                     |
| `format`                                        | Strings, see [Formats](#formats).                                                                                                                |
| `items`, `prefixItems`, `minItems`, `maxItems`  | Arrays. `prefixItems` validates tuples, whose items are optional beyond `minItems`, as in JSON Schema. `items: false` allows no more items.      |
| `properties`, `patternProperties`               | Objects, see [Objects](#objects).                                                                                                                |
| `additionalProperties`, `unevaluatedProperties` | `true` opens an object, a schema validates the keys that aren't listed.                                                                          |
| `allOf`, `anyOf`, `oneOf`                       | All parts, at least one, or exactly one of the alternatives.                                                                                     |
| `discriminator`                                 | With `oneOf`, picks the alternative by the value of its tag, see [Variants](../../guide/server/validation.md#variants).                          |
| `definitions`, `$ref`                           | Definitions with names starting with `#`, reachable by name from anywhere in the model's schema. They may reference themselves.                  |
| `instanceof`                                    | Instances of one of the types: names of JS constructors (`'Date'`, `'Buffer'`, …), model names, or constructors.                                 |
| `validate`                                      | A function, see [validate](#validate).                                                                                                           |

`primary`, `foreign`, `unique`, `index`, `unsigned`, `specificType`,
`computed`, `hidden`, `version`, `title`, `description`, `$comment` and
`examples` don't validate: models and migrations read them, see
[`Model`](model.md).

Other keywords throw when the adapter sets up the models, among them `not`,
`if`, `uniqueItems`, `exclusiveMinimum` and `exclusiveMaximum`. So do unknown
formats, types and definitions, and `$ref`s to URLs.

### Objects

Objects with `properties`, `patternProperties` or `additionalProperties` reject
unknown keys. Combined schemas are closed at the outer level, where they see
the keys of all their parts: those of `allOf` parts, of referenced
definitions, and of each alternative of `anyOf` and `oneOf` together with the
properties next to it. Object definitions without properties, such as
`{ type: 'object' }`, stay open wherever they're used.

### Inserts and patches

Inserts apply `required` and the defaults. Patches only validate the given
keys, without `required` and defaults. The tag of a `discriminator` stays
required in patches.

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
| `iso-time`  | Times with an optional zone, `14:30:00+02:00`.         |
| `date-time` | Dates and times with a zone, `2026-10-21T14:30:00Z`.   |
| `email`     | Email addresses.                                       |
| `uri`/`url` | URLs.                                                  |
| `uuid`      | UUIDs.                                                 |
| `hostname`  | Hostnames.                                             |
| `ipv4`      | IPv4 addresses.                                        |
| `ipv6`      | IPv6 addresses.                                        |
| `color`     | Hex colors: `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`. |
| `empty`     | The empty string.                                      |
| `password`  | Any string. Only a hint for the inputs of the admin.   |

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

| Type    | Schema                                                                                                                                    |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `color` | `{ type: 'string', format: 'color' }`: hex colors only, no color names. Colors in object formats (`rgb`, `hsl`, …) need `type: 'object'`. |
| `asset` | An asset file object: `key`, `name`, `type`, `size` (required), `url`, `width`, `height`, `profile`.                                      |

## Errors

Invalid data throws the error of
[`createValidationError()`](controllers.md#createvalidationerror) with the
type `'ModelValidation'` and status 400. Its `errors` hold the issues by the
data path of the value, with Zod's issue code as `keyword`.

The messages complete the sentence in which the admin shows them,
`The {field} field {message}.`:

| Code                | Message                                                                                                                                                         |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invalid_type`      | `is required` for missing values, else `must be a string`, `must be a whole number`, `must be a list`, …                                                        |
| `too_small`         | `must not be empty`, `must be at least 3 characters long`, `must contain at least 2 items`, `must be 1 or more`                                                 |
| `too_big`           | `must be at most 3 characters long`, `must contain at most 2 items`, `must be 10 or less`                                                                       |
| `invalid_format`    | `must be a valid email address`, `must match pattern "^[a-z]+$"`, `must be a hex color`, …                                                                      |
| `invalid_value`     | `must be one of the allowed values`, `must be equal to constant`                                                                                                |
| `not_multiple_of`   | `must be a multiple of 5`                                                                                                                                       |
| `unrecognized_keys` | `must NOT have unevaluated properties`                                                                                                                          |
| `invalid_union`     | `must match exactly one schema in oneOf`, `must match a schema in anyOf`, `must be one of the allowed values` or `is required` for the tag of a `discriminator` |
| `custom`            | `is required`, the messages of `decimals` and `instanceof`, and those of `validate()`                                                                           |

The messages of the formats of apps and of `validate()` are kept as they are,
so word them to fit that sentence too.
