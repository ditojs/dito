# Dito.js Server

Dito.js is a declarative web framework with a focus on API driven development,
built on web standards, Objection.js and Vue.js.

Released in 2018 under the MIT license, with support by https://lineto.com/

`@ditojs/server` is the core of the Dito.js server, built on
[Hono](https://hono.dev).

- `createApi()` turns a list of controllers into a Hono app. The app routes it
  in the app of `createHono()`.
- Handlers get one object, their context: Hono's context, with
  `{ query, data, params, user, database, action, next }` as its members.
  `next()` runs the handler beneath, and returns its result.
- Middleware is Hono middleware.
- `@ditojs/objection` and `@ditojs/drizzle` provide database adapters, passed
  in `new Application({ adapters })` and derived automatically by
  [`createApi()`](https://github.com/ditojs/dito/blob/main/docs/api/server/controllers.md#createapi).

```js
import {
  createApi,
  createHono,
  defineAction,
  defineController
} from '@ditojs/server'
import { serve } from '@ditojs/server/node'
import { z } from 'zod'

const greetings = defineController({
  path: 'greetings',
  authorize: true,
  actions: {
    'get': () => ({ hello: 'world' }),
    'post': defineAction({
      data: z.object({ name: z.string() }),
      handler: ({ data: { name } }) => ({ hello: name })
    })
  }
})

const app = createHono()
app.route('/api', createApi({ controllers: [greetings] }))
await serve(app, { port: 8080 })
```

- `@ditojs/server`: `createApi()`, `defineController()`, `defineMixin()`,
  `defineAction()`, `isAuthorized()`, `afterCommit()`, `sendFile()`,
  `createHono()`, `HttpError` and `createValidationError()`.
- `@ditojs/server/node`: `serve()`, `startServices()` and
  `getClientAddress()`. Needs
  `@hono/node-server`, an optional peer.
