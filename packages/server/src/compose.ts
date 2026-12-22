import type { z } from 'zod'
import { asArray, isFunction } from '@ditojs/utils'
import { extendContext } from './context.ts'
import type {
  ActionSettings,
  Actions,
  ApiAdapter,
  Authorize,
  ControllerDefinition,
  Handler,
  HandlerContext,
  Middleware,
  MixinDefinition,
  Verb
} from './types.ts'

// The object form of an action, into which a handler function is wrapped.
type ActionObject = Exclude<
  Actions[keyof Actions],
  true | Handler | undefined
>

// The handlers of an action, which take the context without `next`.
type ActionRun = (context: Omit<HandlerContext, 'next'>) => Promise<unknown>

export interface ResolvedAction {
  // The key in `actions`, such as `post :id/publish`, and its verb and path.
  key: string
  verb: Verb
  // '' for a key without a path.
  path: string
  query: z.ZodType | undefined
  data: z.ZodType | undefined
  // Undefined when no layer sets it, which `createApi()` rejects.
  authorize: Authorize | undefined
  transacted: boolean | undefined
  // Reads any setting, also those that other packages add.
  getSetting: <K extends keyof ActionSettings>(
    name: K
  ) => ActionSettings[K] | undefined
  middleware: Middleware[]
  run: ActionRun
}

const verbs: Verb[] = ['get', 'post', 'put', 'patch', 'delete']

export function resolveController(controller: ControllerDefinition<any>) {
  const { path } = controller
  if (!isValidPath(path)) {
    throw new Error(`Invalid path: '${path}'.`)
  }
  if (path.split('/').includes(':id')) {
    throw new Error(
      `Invalid path: '${path}'. \`:id\` belongs to the record actions.`
    )
  }
  return resolveActions(path, getLayers(controller))
}

// Collect the mixins depth-first, then the definition itself. A mixin listed
// twice is one layer, where it is first listed.
export function getLayers<Variables>(definition: MixinDefinition<Variables>) {
  const layers = new Set<MixinDefinition<Variables>>()
  const add = (layer: MixinDefinition<Variables>) => {
    if (!layers.has(layer)) {
      for (const mixin of layer.mixins ?? []) add(mixin)
      layers.add(layer)
    }
  }
  add(definition)
  return [...layers]
}

function resolveActions(
  controllerPath: string,
  layers: MixinDefinition<any>[]
) {
  const where = `'${controllerPath}'`
  const definitionsByKey = new Map<string, ActionObject[]>()
  for (const layer of layers) {
    for (const [key, value] of Object.entries(layer.actions ?? {})) {
      if (value !== undefined) {
        const definitions = definitionsByKey.get(key) ?? []
        definitionsByKey.set(key, definitions)
        if (value !== true) {
          definitions.push(isFunction(value) ? { handler: value } : value)
        }
      }
    }
  }

  const actions: ResolvedAction[] = []
  for (const [key, definitions] of definitionsByKey) {
    const [method, path = '', ...rest] = key.split(' ')
    const verb = verbs.find(verb => verb === method)
    if (!verb || rest.length || (key.includes(' ') && !isValidPath(path))) {
      throw new Error(`Invalid action: '${key}' in ${where}.`)
    }
    const handlers = definitions.flatMap(definition => definition.handler ?? [])
    if (!handlers.length) {
      throw new Error(`Invalid action without a handler: '${key}' in ${where}.`)
    }
    // A mixin with actions only counts as a layer for its own actions, so its
    // settings stay on them.
    const owners = layers.filter(
      layer => (
        layer === layers.at(-1) ||
        !layer.actions ||
        layer.actions[key as keyof Actions] !== undefined
      )
    )
    // Take a setting from the last action definition that has it, else from
    // the last layer:
    const getSetting = <K extends keyof ActionSettings>(name: K) => (
      findLast(definitions.map(definition => definition[name])) ??
      findLast(owners.map(layer => layer[name]))
    )
    actions.push({
      key,
      verb,
      path,
      query: findLast(definitions.map(definition => definition.query)),
      data: findLast(definitions.map(definition => definition.data)),
      authorize: getSetting('authorize'),
      transacted: getSetting('transacted'),
      getSetting,
      middleware: [
        ...layers.flatMap(layer => asArray(layer.middleware)),
        ...definitions.flatMap(definition => asArray(definition.middleware))
      ],
      run: chainHandlers(handlers)
    })
  }
  return actions
}

// Chain the handlers into one, the last handler outermost.
export function chainHandlers(handlers: Handler[]) {
  return handlers.reduce<ActionRun>(
    (beneath, handler) => async context => {
      // Each handler has its own `next`. The layer beneath starts from this
      // context, so that a handler can change `context.data` for it.
      const layerContext: HandlerContext = extendContext(context, {
        next: () => beneath(layerContext)
      })
      return handler(layerContext)
    },
    async () => undefined
  )
}

// Enumerable symbol so `{ ...controller }` spreads preserve the binding:
const CONTROLLER_ADAPTER: unique symbol = Symbol.for('@ditojs/server/adapter')

export function setControllerAdapter<T extends object>(
  target: T,
  getAdapter: () => ApiAdapter | undefined
): T {
  return Object.assign(target, { [CONTROLLER_ADAPTER]: getAdapter })
}

export function getControllerAdapter(target: object): ApiAdapter | undefined {
  return hasControllerAdapter(target) ? target[CONTROLLER_ADAPTER]() : undefined
}

function hasControllerAdapter(
  target: object
): target is { [CONTROLLER_ADAPTER]: () => ApiAdapter | undefined } {
  return CONTROLLER_ADAPTER in target
}

// Paths have no empty segments, so no leading, trailing or double slashes.
function isValidPath(path: string) {
  return path.split('/').every(segment => segment !== '')
}

function findLast<T>(values: (T | undefined)[]) {
  return values.findLast(value => value !== undefined)
}
