import { vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import type { ReplOptions } from 'node:repl'
import { Application } from '../app/Application.ts'
import type { AppAdapter } from '../adapters.ts'

const { servers } = vi.hoisted(() => ({ servers: [] as any[] }))

vi.mock('node:repl', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    default: {
      start: vi.fn((options: ReplOptions) => {
        const server: any = new EventEmitter()
        Object.assign(server, {
          options,
          context: {},
          history: [],
          commands: {},
          prompt: null,
          writes: [],
          pause: vi.fn(),
          resume: vi.fn(),
          close: vi.fn(),
          displayPrompt: vi.fn(),
          setPrompt(prompt: string) {
            server.prompt = prompt
          },
          write(...args: unknown[]) {
            server.writes.push(args)
          },
          defineCommand(name: string, command: object) {
            server.commands[name] = command
          },
          eval(
            code: string,
            context: object,
            file: string,
            callback: (error: unknown, result?: unknown) => void
          ) {
            try {
              const result = new Function(
                ...Object.keys(context),
                `return (${code})`
              )(...Object.values(context))
              callback(null, result)
            } catch (err) {
              callback(err)
            }
          }
        })
        servers.push(server)
        return server
      })
    }
  }
})

let dir: string
let output: string[]
let app: Application

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-console-'))
  vi.spyOn(process, 'cwd').mockReturnValue(dir)
  output = []
  vi.spyOn(console, 'info').mockImplementation(message =>
    output.push(stripVTControlCharacters(String(message)))
  )
  servers.length = 0
  vi.resetModules()
})

afterEach(async () => {
  vi.restoreAllMocks()
  if (app?.isRunning) {
    await app.stop()
  }
  await fs.rm(dir, { recursive: true, force: true })
})

async function createApp(adapters: AppAdapter[]) {
  const { registerAdapter } = await import('../adapters.ts')
  app = new Application({
    config: {
      log: { silent: true },
      logger: { prettyPrint: false, level: 'silent' }
    }
  })
  for (const adapter of adapters) {
    registerAdapter(app, adapter)
  }
  vi.spyOn(app, 'start')
  vi.spyOn(app, 'stop')
  return app
}

async function startConsole(
  appInstance: Application,
  configOrArg?: Parameters<typeof import('./console.ts').default>[1],
  ...restArgs: string[]
) {
  const { default: start } = await import('./console.ts')
  const promise = start(appInstance, configOrArg, ...restArgs)
  await vi.waitFor(() => {
    expect(servers[0]?.resume).toHaveBeenCalled()
  })
  return { server: servers[0], promise, startConsole: start }
}

function evaluate(server: any, code: string) {
  return new Promise((resolve, reject) => {
    server.eval(
      code,
      server.context,
      'repl',
      (err: unknown, result: unknown) => (err ? reject(err) : resolve(result))
    )
  })
}

const Book = { kind: 'Book' }
const Author = { kind: 'Author' }
const DrizzleBook = { kind: 'DrizzleBook' }
const Order = { kind: 'Order' }

describe('startConsole()', () => {
  it('starts a single-adapter REPL with app, adapter, globals, and models', async () => {
    const fakeAdapter = { name: 'fake-objection' }
    const objectionLib = { Model: {} }
    const appInstance = await createApp([
      {
        name: 'objection',
        adapter: fakeAdapter,
        models: { Book, Author },
        getConsoleContext: () => ({
          globals: { objection: objectionLib },
          examples: [` user = User.where({ lastName: 'Doe' }).first()`]
        })
      }
    ])
    const { server } = await startConsole(appInstance)
    expect(server.context).toEqual({
      app: appInstance,
      adapter: fakeAdapter,
      objection: objectionLib,
      Book,
      Author
    })
    expect(server.prompt).toBe('dito > ')
    expect(appInstance.start).toHaveBeenCalledTimes(1)
    expect(output.join('\n')).toContain(' - Dito.js models: Book, Author')

    output.length = 0
    server.commands.models.action.call(server)
    expect(output).toEqual(['Book, Author'])

    output.length = 0
    server.commands.usage.action.call(server)
    expect(output.join('\n')).toContain(`dito > user = User.where(`)
  })

  it('starts a multi-adapter REPL with adapters global, omits colliding models, and supports --adapter', async () => {
    const objAdapter = { id: 'obj' }
    const drzAdapter = { id: 'drz' }
    const fakeDb = { isDb: true }
    const objectionLib = { isObj: true }
    const adapters: AppAdapter[] = [
      {
        name: 'objection',
        adapter: objAdapter,
        models: { Book, Author },
        getConsoleContext: () => ({
          globals: { objection: objectionLib },
          examples: [` Book.query()`]
        })
      },
      {
        name: 'drizzle',
        adapter: drzAdapter,
        models: { Book: DrizzleBook, Order },
        getConsoleContext: () => ({
          globals: { db: fakeDb },
          examples: [` db.select().from(Order.table)`]
        })
      }
    ]
    const appInstance = await createApp(adapters)
    const { server } = await startConsole(appInstance)
    expect(server.context).toEqual({
      app: appInstance,
      adapters: { objection: objAdapter, drizzle: drzAdapter },
      objection: objectionLib,
      db: fakeDb,
      Author,
      Order
    })
    expect('Book' in server.context).toBe(false)
    expect(output.join('\n')).toContain(
      'Adapters: adapters (objection, drizzle)'
    )
    expect(output.join('\n')).toContain('Omitted colliding models')
    expect(output.join('\n')).toContain('Book')

    output.length = 0
    server.commands.models.action.call(server)
    expect(output).toEqual(['objection: Book, Author', 'drizzle: Book, Order'])
  })

  it('scopes a multi-adapter REPL to one adapter with --adapter=<name>', async () => {
    const objAdapter = { id: 'obj' }
    const drzAdapter = { id: 'drz' }
    const fakeDb = { isDb: true }
    const appInstance = await createApp([
      {
        name: 'objection',
        adapter: objAdapter,
        models: { Book }
      },
      {
        name: 'drizzle',
        adapter: drzAdapter,
        models: { Book: DrizzleBook, Order },
        getConsoleContext: () => ({ globals: { db: fakeDb } })
      }
    ])
    const { server } = await startConsole(appInstance, '--adapter=drizzle')
    expect(server.context).toEqual({
      app: appInstance,
      adapter: drzAdapter,
      db: fakeDb,
      Book: DrizzleBook,
      Order
    })
  })

  it('only starts once and returns the existing server', async () => {
    const appInstance = await createApp([{ name: 'drizzle', models: { Book } }])
    const { server, startConsole: start } = await startConsole(appInstance)
    expect(await start(appInstance)).toBe(server)
    expect(servers).toHaveLength(1)
    expect(appInstance.start).toHaveBeenCalledTimes(1)
  })

  it('does not display usage when quiet and omits models section without models', async () => {
    const appInstance = await createApp([{ name: 'drizzle', models: {} }])
    const { server } = await startConsole(appInstance, {
      quiet: true,
      prompt: 'library > '
    })
    expect(output.join('\n')).not.toContain('Dito.js Console')
    expect(server.prompt).toBe('library > ')

    output.length = 0
    server.commands.usage.action.call(server)
    expect(output.join('\n')).not.toContain('Dito.js models')
  })

  describe('history and exit', () => {
    it('loads history in reverse order, respects historySize, saves on exit, and stops app', async () => {
      await fs.writeFile(
        path.join(dir, '.console_history'),
        'one\n\n  \ntwo\nthree'
      )
      const appInstance = await createApp([
        { name: 'drizzle', models: { Book } }
      ])
      const { server, promise } = await startConsole(appInstance, {
        quiet: true,
        historySize: 2
      })
      expect(server.history).toEqual(['three', 'two'])
      server.history.unshift('four', ' ')
      server.emit('exit')
      expect(await promise).toBe(true)
      expect(appInstance.stop).toHaveBeenCalledTimes(1)
      expect(
        await fs.readFile(path.join(dir, '.console_history'), 'utf8')
      ).toBe('two\nthree\nfour')
    })

    it('reports missing history file, saves empty history if missing, and logs exit errors', async () => {
      const appInstance = await createApp([{ name: 'drizzle', models: {} }])
      vi.mocked(appInstance.stop).mockRejectedValue(new Error('Cannot stop'))
      const { server, promise } = await startConsole(appInstance)
      expect(output[0]).toContain(
        `Unable to read REPL history file at ${
          path.join(dir, '.console_history')
        }`
      )
      delete server.history
      await fs.mkdir(path.join(dir, '.console_history'))
      server.emit('exit')
      expect(await promise).toBe(true)
      expect(output).toContain('Error: Cannot stop')
      expect(output.some(line => line.includes('EISDIR'))).toBe(true)
    })
  })

  describe('eval', () => {
    it('handles sync values, errors, resolved promises, context replacement, and rejections', async () => {
      const appInstance = await createApp([
        { name: 'drizzle', models: { Book } }
      ])
      const { server } = await startConsole(appInstance, { quiet: true })
      expect(await evaluate(server, '1 + 2')).toBe(3)
      await expect(evaluate(server, 'missing.value')).rejects.toThrow(
        ReferenceError
      )
      expect(await evaluate(server, 'Promise.resolve(42)')).toBe(42)

      const promise = Promise.resolve(['Dune'])
      server.context.books = promise
      expect(await evaluate(server, 'books')).toEqual(['Dune'])
      expect(server.context.books).toEqual(['Dune'])

      output.length = 0
      const rejected = await evaluate(
        server,
        'Promise.reject(new Error("Not found"))'
      )
      expect(rejected).toBeUndefined()
      expect(output).toContain('Error: Not found')
    })

    it('falls back to AppAdapter on colliding globals', async () => {
      const first: AppAdapter = {
        name: 'one',
        models: {},
        getConsoleContext: () => ({ globals: { shared: 1 } })
      }
      const second: AppAdapter = {
        name: 'two',
        models: {},
        getConsoleContext: () => ({ globals: { shared: 2 } })
      }
      const appInstance = await createApp([first, second])
      const { server } = await startConsole(appInstance, { quiet: true })
      expect(server.context).toEqual({
        app: appInstance,
        adapters: { one: first, two: second }
      })
      expect('shared' in server.context).toBe(false)
    })

    it('resets state when app.start() fails', async () => {
      const failingApp = await createApp([{ name: 'drizzle', models: {} }])
      vi.mocked(failingApp.start).mockRejectedValueOnce(
        new Error('Boot failed')
      )
      const { default: runConsole } = await import('./console.ts')
      await expect(runConsole(failingApp, { quiet: true })).rejects.toThrow(
        'Boot failed'
      )
    })
  })
})
