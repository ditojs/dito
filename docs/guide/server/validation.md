# Validation

> The models on this page are those of `@ditojs/objection`. For apps on Drizzle,
> see [Defining Models](../../../packages/drizzle/README.md#defining-models).

Models validate their data with [Zod](https://zod.dev/) schemas that Dito.js
generates from their [properties](models.md#properties). Controllers validate
the query parameters and request bodies of their actions with Zod schemas of
their own, see [Controllers](controllers.md#parameters).

## What is validated

Models validate their data when it is inserted, updated or patched, and when a
model is created from data with `Model.fromJson()`. Patches only validate the
given properties: `required` and defaults don't apply to them.

Invalid data throws the error of
[`createValidationError()`](controllers.md#errors), which the server
sends to the client with status 400:

```json
{
  "message": "The provided data for the Order model is not valid",
  "type": "ModelValidation",
  "status": 400,
  "errors": {
    "number": [{ "message": "is required", "keyword": "custom" }],
    "lines/2/quantity": [
      { "message": "must be 1 or more", "keyword": "too_small" }
    ]
  }
}
```

`errors` holds the errors by the data path of the value, with Zod's issue code
as `keyword`. The admin shows them next to the fields of these paths, as
`The {field} field {message}.` [Model validation](../../api/server/validation.md#errors)
lists the messages.

## Schemas

Schemas are plain objects of Dito.js keywords, described in
[Models: properties](models.md#properties): `type` names the type of the
value, `required: true` rejects `null` and `''` too, `nullable: true` accepts
`null`, and objects with `properties` reject properties that aren't listed.
Shared pieces of schemas are plain constants, see
[Reusable schemas](models.md#reusable-schemas).
[Model validation](../../api/server/validation.md) lists the keywords, formats
and types.

## Variants

Data that comes in several shapes is described with `variants`, by the values
of a tag property, `type` unless `discriminator` names another one. A book's
`edition` is either a print edition with `pages` or an audio edition with
`minutes`, and both share the properties next to `variants`:

```js
const narration = {
  narrator: { type: 'string', required: true }
}

export class Book extends Model {
  static properties = {
    edition: {
      type: 'object',
      nullable: true,
      discriminator: 'format',
      properties: {
        publisher: { type: 'string' }
      },
      variants: {
        print: {
          properties: {
            pages: { type: 'integer', minimum: 1 }
          }
        },
        audio: {
          properties: {
            ...narration,
            minutes: { type: 'integer', minimum: 1 }
          }
        }
      }
    }
  }
}
```

- Each key of `variants` is a value of the tag. Variants that share their
  properties use the same constant under several keys.
- The tag is required, also in patches. A missing tag, or one that no variant
  has, fails.
- Each variant rejects unknown properties, and properties of the other
  variants: `{ format: 'print', minutes: 300 }` fails.

Values of several types that aren't objects with a tag are a `union`, which
accepts the values of any of its schemas, and fails with
`must be one of the allowed values`:

```js
height: { union: [{ type: 'number' }, { enum: ['auto'] }] }
```

## Custom validation

`validate` is a function that validates a value in code. It receives the value
as `data`, the application and the adapter as `app` and `adapter`, and the kind
of validation as `options`, with `patch`, `async` and `graph`:

```js
static properties = {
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

Returning `false` fails validation. Throwing fails it with the error's message,
which completes the sentence `The {field} field {message}.` in the admin.
Returning nothing or `true` passes.

`validate` only sees its own value. Rules that compare values go on the value
that contains them: the object of the properties, or the list of the items.
From there, a returned list reports the errors where they belong, each as a
message or with the `path` within the value:

```js
static properties = {
  chapters: {
    type: 'array',
    items: { type: 'object' },
    validate: ({ data }) =>
      data.flatMap(({ pages }, index) =>
        pages > 0
          ? []
          : [{ path: [index, 'pages'], message: 'must be positive' }]
      )
  }
}
```

An empty list passes.

### Validating a whole model

`static validate()` of the model receives the whole model's data, to check
properties against each other:

```js
export class Book extends Model {
  static validate({ data }) {
    if (data.isAvailable && !data.publishedAt) {
      throw new Error('needs a publication date when available')
    }
  }
}
```

### Asynchronous validation

`validate` functions may be async, e.g. to query the database:

```js
static properties = {
  email: {
    type: 'string',
    format: 'email',
    async validate({ data, adapter }) {
      const Customer = adapter.getModel('Customer')
      return !(await Customer.findOne({ email: data }))
    }
  }
}
```

Async functions only run in asynchronous validation, and are skipped
otherwise. Asynchronous validation is used by
`Model.fromJson(json, { async: true })` and by `model.$validateGraph()`.
Inserts, updates and patches validate synchronously, without them. To check
such properties when saving, validate first:

```js
const customer = await Customer.fromJson(data, { async: true })
await Customer.query().insert(customer)
```

## Formats

Apps add their own formats as Zod schemas, with the option `formats` of
`createObjectionAdapter()`. A property with the format is validated by its
schema, together with its other checks:

```js
import { z } from 'zod'

const adapter = createObjectionAdapter({
  models,
  formats: {
    isbn: z.string().regex(/^97[89]\d{10}$/, 'must be an ISBN-13')
  }
})
```

```js
static properties = {
  isbn: { type: 'string', format: 'isbn' }
}
```

Their messages are kept as they are, so word them to complete the sentence
`The {field} field {message}.`

## Validating in code

Models validate themselves when they are saved. To validate data without
saving it, create a model from it, or call `$validate()`:

```js
const book = Book.fromJson(data) // Throws the validation error
book.$validate() // Validates the instance again
```
