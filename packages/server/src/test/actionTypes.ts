// Type checks of `defineAction()` in `defineController()`, which `tsc` runs.
import { z } from 'zod'
import { defineAction, defineController } from '../index.ts'
defineController({
  path: 'x',
  actions: {
    'post a': defineAction({
      data: z.object({ t: z.string() }),
      handler: ({ data, query, req }) => {
        const t: string = data.t
        const q: Record<string, string> = query
        const valid: string = req.valid('json').t
        return t + q.x + valid
      }
    }),
    'get b': defineAction({
      query: z.object({ n: z.number() }),
      handler: ({ query: { n }, req }) => n.toFixed() + req.valid('query').n
    })
  }
})

// The variables of Hono's context reach handlers and `authorize`.
declare module 'hono' {
  interface ContextVariableMap {
    appValue: string
  }
}
defineController({
  path: 'y',
  authorize: ({ appValue, user, req }) => !!appValue && !!user && !!req.url,
  actions: {
    'get a': ({ appValue, user }) => appValue + user?.id
  }
})
