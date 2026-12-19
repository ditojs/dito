# Dito.js Schema

Dito.js is a declarative and modern web framework with a focus on API driven
development, based on Hono, Objection.js and Vue.js

Released in 2018 under the MIT license, with support by https://lineto.com/

Dito.js Schema defines the keywords of the schemas of model properties, and
converts them to Zod schemas, see the
[schema API docs](https://github.com/ditojs/dito/blob/main/docs/api/server/validation.md).

It runs on the server only, on Node.js 24 or newer, as it validates `Buffer`s.
In 7.x, this package held the admin's schemas, which are part of
`@ditojs/admin` since 8.x.
