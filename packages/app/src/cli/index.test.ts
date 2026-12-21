import { vi, type MockInstance } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { stripVTControlCharacters } from 'node:util'
import { Application } from '../app/Application.ts'
import * as db from './db/index.ts'
import startConsole from './console.ts'
import execute from './index.ts'

vi.mock('./db/index.ts', () => ({
  seed: vi.fn(async () => false),
  deleteExpiredRecords: vi.fn(async () => true),
  recountAssets: vi.fn(async () => true),
  findOrphanedFiles: vi.fn(async () => true),
  listAssetConfig: vi.fn(async () => true)
}))

vi.mock('./console.ts', () => ({
  default: vi.fn(async () => true)
}))

const appModuleUrl = JSON.stringify('@ditojs/app')
const adaptersModuleUrl = JSON.stringify('@ditojs/app/internal')

let dir: string
let argv: string[]
let exit: MockInstance<typeof process.exit>
let errors: string[]

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-cli-'))
  argv = process.argv
  exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
  errors = []
  vi.spyOn(console, 'error').mockImplementation(message =>
    errors.push(stripVTControlCharacters(String(message)))
  )
})

afterEach(async () => {
  process.argv = argv
  vi.restoreAllMocks()
  vi.clearAllMocks()
  await fs.rm(dir, { recursive: true, force: true })
})

async function writeModule(filename: string, code: string) {
  const file = path.join(dir, filename)
  await fs.writeFile(file, code)
  return file
}

function writeAppModule(filename = 'app.mjs', body = '') {
  return writeModule(
    filename,
    `
      import { Application } from ${appModuleUrl}
      import { registerAdapter } from ${adaptersModuleUrl}
      const app = new Application({ config: { log: false } })
      ${body}
      export default app
    `
  )
}

function run(...args: string[]) {
  process.argv = ['node', 'dito', ...args]
  return execute()
}

describe('dito cli', () => {
  it('runs built-in commands with the exported Application instance', async () => {
    const file = await writeAppModule('app-list.mjs')
    await run('db:list_asset_config', file, 'Book', 'Author')
    expect(db.listAssetConfig).toHaveBeenCalledWith(
      expect.any(Application),
      'Book',
      'Author'
    )
    expect(exit).toHaveBeenCalledWith(0)
  })

  it('resolves the module path relative to the working directory', async () => {
    await writeAppModule('app-cwd.mjs')
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(dir)
    await run('db:seed', 'app-cwd.mjs')
    cwd.mockRestore()
    expect(db.seed).toHaveBeenCalledWith(expect.any(Application))
    expect(exit).toHaveBeenCalledWith(1)
  })

  it('calls exported async functions to obtain the Application', async () => {
    const file = await writeModule(
      'app-fn.mjs',
      `
        import { Application } from ${appModuleUrl}
        export default async () => new Application({ config: { log: false } })
      `
    )
    await run('db:recount_assets', file, '--dry-run')
    expect(db.recountAssets).toHaveBeenCalledWith(
      expect.any(Application),
      '--dry-run'
    )
    expect(exit).toHaveBeenCalledWith(0)
  })

  it('rejects modules that do not export an Application instance', async () => {
    const file = await writeModule('not-app.mjs', 'export default { nope: 1 }')
    await run('db:seed', file)
    expect(errors[0]).toMatch(
      /The CLI module must export a Dito\.js Application instance\./
    )
    expect(exit).toHaveBeenCalledWith(1)
  })

  it('starts the console', async () => {
    const file = await writeAppModule('app-console.mjs')
    await run('console', file, '--adapter=drizzle')
    expect(startConsole).toHaveBeenCalledWith(
      expect.any(Application),
      '--adapter=drizzle'
    )
    expect(exit).toHaveBeenCalledWith(0)
  })

  it('dispatches adapter-specific commands and requires --adapter on collisions', async () => {
    const calls: string[] = []
    ;(globalThis as any).__cliCalls = calls
    try {
      const file = await writeAppModule(
        'app-adapter-cmd.mjs',
        `
          registerAdapter(app, {
            name: 'objection',
            models: {},
            commands: {
              'db:migrate': async (_app, ...args) => {
                globalThis.__cliCalls.push('objection:' + args.join(','))
                return true
              },
              'db:custom_task': async () => {
                globalThis.__cliCalls.push('objection:custom')
                return true
              }
            }
          })
          registerAdapter(app, {
            name: 'drizzle',
            models: {},
            commands: {
              'db:custom_task': async () => {
                globalThis.__cliCalls.push('drizzle:custom')
                return true
              }
            }
          })
        `
      )
      // Unique adapter command works without --adapter:
      await run('db:migrate', file, 'arg1')
      expect(errors).toEqual([])
      expect(calls).toEqual(['objection:arg1'])
      expect(exit).toHaveBeenCalledWith(0)

      // Colliding adapter command fails without --adapter:
      errors.length = 0
      await run('db:custom-task', file)
      expect(errors[0]).toMatch(
        /Command 'db:custom-task' is provided by multiple adapters \(objection, drizzle\): pass --adapter=<name>\./
      )
      expect(exit).toHaveBeenCalledWith(1)

      // Scoping with --adapter picks the requested adapter:
      await run('db:custom_task', file, '--adapter=drizzle')
      expect(calls).toEqual(['objection:arg1', 'drizzle:custom'])
      expect(exit).toHaveBeenLastCalledWith(0)

      // Unknown adapter fails cleanly:
      errors.length = 0
      await run('db:migrate', file, '--adapter=unknown')
      expect(errors[0]).toMatch(/Unknown adapter: 'unknown'\./)
      expect(exit).toHaveBeenCalledWith(1)
    } finally {
      delete (globalThis as any).__cliCalls
    }
  })

  it('silences the app while importing it and restores DITO_SILENT', async () => {
    const file = await writeAppModule(
      'app-silent.mjs',
      `globalThis.__seenSilent = process.env.DITO_SILENT`
    )
    const silent = process.env.DITO_SILENT
    process.env.DITO_SILENT = 'false'
    try {
      await run('db:recount_assets', file)
      expect((globalThis as any).__seenSilent).toBe('true')
      expect(process.env.DITO_SILENT).toBe('false')
    } finally {
      delete (globalThis as any).__seenSilent
      if (silent === undefined) delete process.env.DITO_SILENT
      else process.env.DITO_SILENT = silent
    }
  })

  it('restores an unset DITO_SILENT after importing', async () => {
    const file = await writeAppModule('app-unset-silent.mjs')
    const silent = process.env.DITO_SILENT
    delete process.env.DITO_SILENT
    try {
      await run('db:recount_assets', file)
      expect(process.env.DITO_SILENT).toBeUndefined()
    } finally {
      if (silent === undefined) delete process.env.DITO_SILENT
      else process.env.DITO_SILENT = silent
    }
  })

  it('reports unknown, missing, and partial commands', async () => {
    const emptyFile = await writeAppModule('app-no-adapters.mjs')
    await run('db:migrate', emptyFile)
    expect(errors[0]).toMatch(
      /No adapters are registered.*--conditions=@ditojs\/source/
    )
    expect(exit).toHaveBeenCalledWith(1)

    errors.length = 0
    const file = await writeAppModule(
      'app-unknown.mjs',
      `registerAdapter(app, { name: 'objection', models: {} })`
    )
    await run('library:list', file)
    expect(errors[0]).toMatch(/^Error: Unknown command: library:list/)
    expect(exit).toHaveBeenCalledWith(1)

    errors.length = 0
    await run()
    expect(errors[0]).toMatch(/^Error: Unknown command: undefined/)

    errors.length = 0
    await run('db', file)
    expect(errors[0]).toMatch(/^Error: Unknown command: db/)

    errors.length = 0
    await run('db:seed')
    expect(errors[0]).toMatch(
      /^Error: Missing app module path for command: db:seed/
    )

    errors.length = 0
    await run('library:list')
    expect(errors[0]).toMatch(/^Error: Unknown command: library:list/)
  })

  it('reports errors with their details, AggregateError causes, non-Error throws, and import failures', async () => {
    const file = await writeAppModule('app-errors.mjs')
    vi.mocked(db.recountAssets).mockRejectedValueOnce(
      Object.assign(new Error('relation "book" does not exist'), {
        detail: 'Run the migrations first.'
      })
    )
    await run('db:recount_assets', file)
    expect(errors[0]).toMatch(
      /^Run the migrations first\.\nError: relation "book" does not exist/
    )
    expect(exit).toHaveBeenCalledWith(1)

    errors.length = 0
    vi.mocked(db.deleteExpiredRecords).mockRejectedValueOnce(
      new AggregateError(
        [new Error('Sessions failed'), 'Assets failed'],
        'Unable to delete all expired records.'
      )
    )
    await run('db:delete_expired_records', file)
    expect(errors).toHaveLength(3)
    expect(errors[0]).toMatch(/^AggregateError: Unable to delete all expired/)
    expect(errors[1]).toMatch(/^Error: Sessions failed/)
    expect(errors[2]).toBe('Assets failed')

    errors.length = 0
    vi.mocked(db.recountAssets).mockRejectedValueOnce('Database is locked')
    await run('db:recount_assets', file)
    expect(errors).toEqual(['Database is locked'])

    errors.length = 0
    await run('db:seed', path.join(dir, 'missing.js'))
    expect(errors[0]).toMatch(/Cannot find module|Failed to load/)
  })

  it('executes when run directly as a script', async () => {
    const file = await writeAppModule(
      'app-direct.mjs',
      `registerAdapter(app, { name: 'objection', models: {} })`
    )
    process.argv = [
      'node',
      path.join(import.meta.dirname, 'index.ts'),
      'library:list',
      file
    ]
    vi.resetModules()
    await import('./index.ts')
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1))
    expect(errors[0]).toMatch(/^Error: Unknown command: library:list/)
  })
})
