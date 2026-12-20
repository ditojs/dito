import fs from 'node:fs/promises'
import path from 'node:path'
import repl, { type REPLServer, type ReplOptions } from 'node:repl'
import type { Context } from 'node:vm'
import pico from 'picocolors'
import { deindent, isFunction } from '@ditojs/utils'
import type { Application } from '../app/Application.ts'
import type { AppAdapter } from '../adapters.ts'
import { extractAdapterArg, selectAdapters } from './utils.ts'

export type ConsoleConfig = ReplOptions & {
  quiet?: boolean
  historySize?: number
  adapter?: string
}

// The REPL keeps the history of its readline interface, missing in its types:
/** @internal */
declare module 'node:repl' {
  interface REPLServer {
    history: string[]
  }
}

let started = false
let server: REPLServer = null! // Set on start

interface ConsoleBindings {
  context: Record<string, unknown>
  globalNames: string[]
  collidingModels: string[]
  examples: string[]
}

export default async function startConsole(
  app: Application,
  configOrArg?: ConsoleConfig | string,
  ...restArgs: string[]
) {
  let config: ConsoleConfig
  if (typeof configOrArg === 'string') {
    const { adapterName } = extractAdapterArg([configOrArg, ...restArgs])
    config = { adapter: adapterName }
  } else {
    config = { ...configOrArg }
  }
  config = {
    quiet: false,
    prompt: 'dito > ',
    useColors: true,
    ignoreUndefined: true,
    ...config
  }

  if (started) {
    return server
  }
  const adapters = selectAdapters(app, config.adapter)
  const bindings = buildConsoleBindings(app, adapters)

  started = true
  try {
    server = repl.start({ ...config, prompt: '' })
    server.pause()
    Object.assign(server.context, bindings.context)
    // Replace the REPL's eval, which its types declare as read-only:
    ;(server as { eval: unknown }).eval = wrapEval(server)

    server.defineCommand('usage', {
      help: 'Detailed Dito.js Console usage information',
      action() {
        displayUsage(adapters, bindings, config, true)
        this.displayPrompt()
      }
    })

    server.defineCommand('models', {
      help: 'Display available Dito.js models',
      action() {
        if (adapters.length === 1) {
          console.info(Object.keys(adapters[0].models).join(', '))
        } else {
          for (const adapter of adapters) {
            console.info(
              `${adapter.name}: ${Object.keys(adapter.models).join(', ')}`
            )
          }
        }
        this.displayPrompt()
      }
    })

    // Set up history file
    const historyFile = path.join(process.cwd(), '.console_history')
    try {
      await fs.stat(historyFile)
      const lines = await fs.readFile(historyFile)
      lines
        .toString()
        .split('\n')
        .reverse()
        .slice(0, config.historySize)
        .filter(line => line.trim())
        .map(line => server.history.push(line))
    } catch {
      console.info(deindent`
        Unable to read REPL history file at ${historyFile}.
        A history file will be created on shutdown
      `)
    }

    await app.start()
    if (!config.quiet) {
      displayUsage(adapters, bindings, config)
    }
    server.setPrompt(config.prompt!)
    server.resume()
    server.write('', { name: 'return' })
    return new Promise(resolve => {
      server.once('exit', async () => {
        started = false
        const activeServer = server
        server = null!
        try {
          await app.stop()
        } catch (err) {
          logError(err)
        }
        try {
          const lines = (activeServer.history || [])
            .reverse()
            .filter(line => line.trim())
            .join('\n')
          await fs.writeFile(historyFile, lines)
        } catch (err) {
          logError(err)
        }
        resolve(true)
      })
    })
  } catch (err) {
    started = false
    server?.close()
    server = null!
    throw err
  }
}

function buildConsoleBindings(
  app: Application,
  adapters: AppAdapter[]
): ConsoleBindings {
  const context: Record<string, unknown> = { app }
  const globalNames: string[] = []
  const collidingModels: string[] = []
  const examples: string[] = []

  if (adapters.length === 1) {
    const [adapter] = adapters
    context.adapter = adapter.adapter ?? adapter
    const extra = adapter.getConsoleContext?.()
    if (extra?.globals) {
      for (const [key, value] of Object.entries(extra.globals)) {
        context[key] = value
        globalNames.push(key)
      }
    }
    if (extra?.examples) {
      examples.push(...extra.examples)
    }
    Object.assign(context, adapter.models)
  } else if (adapters.length > 1) {
    context.adapters = Object.fromEntries(
      adapters.map(adapter => [adapter.name, adapter.adapter ?? adapter])
    )
    const globalCounts = new Map<string, number>()
    const globalValues = new Map<string, unknown>()
    const modelCounts = new Map<string, number>()
    const modelValues = new Map<string, unknown>()

    for (const adapter of adapters) {
      const extra = adapter.getConsoleContext?.()
      if (extra?.globals) {
        for (const [key, value] of Object.entries(extra.globals)) {
          globalCounts.set(key, (globalCounts.get(key) ?? 0) + 1)
          globalValues.set(key, value)
        }
      }
      if (extra?.examples) {
        examples.push(...extra.examples)
      }
      for (const [name, model] of Object.entries(adapter.models)) {
        modelCounts.set(name, (modelCounts.get(name) ?? 0) + 1)
        modelValues.set(name, model)
      }
    }
    for (const [key, count] of globalCounts) {
      if (count === 1 && !(key in context)) {
        context[key] = globalValues.get(key)
        globalNames.push(key)
      }
    }
    for (const [name, count] of modelCounts) {
      if (count === 1 && !(name in context)) {
        context[name] = modelValues.get(name)
      } else if (count > 1) {
        collidingModels.push(name)
      }
    }
  }

  return { context, globalNames, collidingModels, examples }
}

function displayUsage(
  adapters: AppAdapter[],
  { globalNames, collidingModels, examples }: ConsoleBindings,
  config: ConsoleConfig,
  details?: boolean
) {
  const lines = [
    '',
    '------------------------------------------------------------',
    'Dito.js Console',
    '',
    'Available references:',
    ` - Dito.js app: ${pico.cyan('app')}`
  ]
  if (adapters.length === 1) {
    lines.push(
      ` - Adapter: ${pico.cyan('adapter')} (${pico.cyan(adapters[0].name)})`
    )
  } else if (adapters.length > 1) {
    lines.push(
      ` - Adapters: ${pico.cyan('adapters')} (${
        adapters
          .map(adapter => pico.cyan(adapter.name))
          .join(', ')
      })`
    )
  }
  for (const name of globalNames) {
    lines.push(` - ${pico.cyan(name)}`)
  }
  if (adapters.length === 1) {
    const modelNames = Object.keys(adapters[0].models)
    if (modelNames.length > 0) {
      lines.push(
        ` - Dito.js models: ${modelNames.map(m => pico.cyan(m)).join(', ')}`
      )
    }
  } else {
    for (const adapter of adapters) {
      const modelNames = Object.keys(adapter.models)
      if (modelNames.length > 0) {
        lines.push(
          ` - ${adapter.name} models: ${
            modelNames
              .map(m => pico.cyan(m))
              .join(', ')
          }`
        )
      }
    }
  }
  if (collidingModels.length > 0) {
    lines.push(
      ` - Omitted colliding models (use adapters.<name>.models.<Model>): ${
        collidingModels.join(', ')
      }`
    )
  }
  console.info(lines.join('\n'))
  if (details && examples.length > 0) {
    console.info(
      [
        'Examples:',
        '',
        ...examples.map(example => `${config.prompt}${example.trimStart()}`)
      ].join('\n')
    )
  }
  console.info('------------------------------------------------------------')
}

// Wraps the default eval with a handler that resolves promises
function wrapEval({ eval: defaultEval }: REPLServer) {
  return async function (
    this: REPLServer,
    code: string,
    context: Context,
    file: string,
    cb: (err?: Error | null, result?: unknown) => void
  ) {
    return defaultEval.call(this, code, context, file, async (err, result) => {
      if (err || !(result && isFunction(result.then))) {
        return cb(err, result)
      }
      try {
        const resolved = await result
        // Replace any promises in the REPL context with the resolved promise.
        for (const key in context) {
          if (context[key] === result) {
            context[key] = resolved
          }
        }
        cb(null, resolved)
      } catch (error) {
        logError(error)
        cb() // Application errors are not REPL errors
      }
    })
  }
}

function logError(error: unknown) {
  console.info(`\x1b[31m${error}\x1b[0m`)
}
