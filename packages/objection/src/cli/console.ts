import repl from 'node:repl'
import path from 'path'
import fs from 'fs/promises'
import pico from 'picocolors'
import * as objection from 'objection'
import { isFunction, deindent } from '@ditojs/utils'
import type { REPLServer, ReplOptions } from 'node:repl'
import type { Context } from 'vm'
import type { ObjectionAdapter } from '../ObjectionAdapter.ts'

type ConsoleConfig = ReplOptions & { quiet?: boolean; historySize?: number }

// The REPL keeps the history of its readline interface, missing in its types:
/** @internal */
declare module 'node:repl' {
  interface REPLServer {
    history: string[]
  }
}

let started = false
let server: REPLServer = null! // Set on start

export default async function startConsole(
  adapter: ObjectionAdapter,
  config?: ConsoleConfig
) {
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
  started = true

  server = repl.start({ ...config, prompt: '' })
  server.pause()
  Object.assign(server.context, {
    app: adapter.app,
    adapter,
    objection,
    ...adapter.models
  })
  // Replace the REPL's eval, which its types declare as read-only:
  ;(server as { eval: unknown }).eval = wrapEval(server)

  server.defineCommand('usage', {
    help: 'Detailed Dito.js Console usage information',
    action() {
      displayUsage(adapter, config, true)
      this.displayPrompt()
    }
  })

  server.defineCommand('models', {
    help: 'Display available Dito.js models',
    action() {
      console.info(Object.keys(adapter.models).join(', '))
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
      Unable to REPL history file at ${historyFile}.
      A history file will be created on shutdown
    `)
  }

  await adapter.app.start()
  if (!config.quiet) {
    displayUsage(adapter, config)
  }
  server.setPrompt(config.prompt!)
  server.resume()
  server.write('', { name: 'return' })
  return new Promise(resolve => {
    server.once('exit', async () => {
      try {
        await adapter.app.stop()
      } catch (err) {
        logError(err)
      }
      try {
        const lines = (server.history || [])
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
}

function displayUsage(
  adapter: ObjectionAdapter,
  config: ConsoleConfig,
  details?: boolean
) {
  const modelHandleNames = Object.keys(adapter.models)
  console.info(deindent`

    ------------------------------------------------------------
    Dito.js Console

    Available references:
     - Dito.js app: ${pico.cyan('app')}
    ${
      modelHandleNames.length > 0
        ? ` - Dito.js models: ${
            modelHandleNames.map(m => pico.cyan(m)).join(', ')
          }`
        : ''
    }
  `)
  if (details) {
    console.info(deindent`
      Examples:

      ${config.prompt} user = User.where({ lastName: 'Doe' }).first()
      ${config.prompt} user.$patch({ firstName: 'Joe' })
      ${config.prompt} user.$comments.insert({ ... })
    `)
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
