import { builtinEnvironments, type Environment } from 'vitest/runtime'

// The browser environment of the tests that also serve their app: Hono's Node
// server builds its requests and responses from Node's classes, while the
// admin only calls `fetch()`, which stays the one of happy-dom.
const happyDom = builtinEnvironments['happy-dom']
const nodeClasses = [
  'Request',
  'Response',
  'Headers',
  'AbortController',
  'AbortSignal'
]

export default {
  ...happyDom,
  name: 'happy-dom-with-server',
  async setup(global, options) {
    const descriptors = nodeClasses.map(
      name => Object.getOwnPropertyDescriptor(global, name)!
    )
    const environment = await happyDom.setup(global, options)
    // Define them, as setting them would also change the window's classes:
    for (const [index, name] of nodeClasses.entries()) {
      Object.defineProperty(global, name, descriptors[index])
    }
    return environment
  }
} satisfies Environment
