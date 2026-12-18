# Dito.js Schema

Dito.js is a declarative and modern web framework with a focus on API driven
development, based on Hono, Objection.js and Vue.js

Released in 2018 under the MIT license, with support by https://lineto.com/

Dito.js Schema defines the validation of the admin: the formats and keywords
of Dito.js schemas as plain definitions,
`{ validate(value, setting), message }`, and the messages of the standard JSON
Schema keywords, without depending on a validator. Models validate with Zod
schemas instead, see the
[validation API docs](https://github.com/ditojs/dito/blob/main/docs/api/server/validation.md).
The admin doesn't apply formats and keywords to empty values, except those that
check emptiness themselves and set `validatesEmptyValues: true`, i.e. the
format `required` and the keyword `minLength`.
