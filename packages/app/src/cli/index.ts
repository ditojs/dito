#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import pico from 'picocolors'
import { camelize, isFunction } from '@ditojs/utils'
import { Application } from '../app/Application.ts'
import type { AppAdapter } from '../adapters.ts'
import startConsole from './console.ts'
import * as db from './db/index.ts'
import { extractAdapterArg, selectAdapters } from './utils.ts'

const builtinCommands = { db, console: startConsole }

// Normalize command parts like `db:create_migration` / `db:create-migration`
// to `db:createMigration`:
function normalizeCommand(command: string) {
  return command
    .split(':')
    .map(part => camelize(part))
    .join(':')
}

// Look up nested built-in commands, e.g. `db:recount_assets`:
function getBuiltinCommand(
  commands: Record<string, any> | undefined,
  parts: string[]
): unknown {
  const part = parts.shift()
  if (!commands || !part) return commands
  const key = camelize(part)
  return Object.hasOwn(commands, key)
    ? getBuiltinCommand(commands[key], parts)
    : undefined
}

function setSilent(silent: string | boolean | undefined) {
  const wasSilent = process.env.DITO_SILENT
  // Assigning `undefined` to `process.env` would store the string 'undefined'.
  if (silent === undefined) {
    delete process.env.DITO_SILENT
  } else {
    // `process.env` converts the values to strings:
    process.env.DITO_SILENT = silent as string
  }
  return wasSilent
}

function findAdapterCommand(
  adapters: AppAdapter[],
  command: string
): ((app: Application, ...args: string[]) => Promise<boolean>) | null {
  const normalized = normalizeCommand(command)
  const matches: {
    adapter: AppAdapter
    handler: (app: Application, ...args: string[]) => Promise<boolean>
  }[] = []
  for (const adapter of adapters) {
    if (!adapter.commands) continue
    for (const [name, handler] of Object.entries(adapter.commands)) {
      if (normalizeCommand(name) === normalized) {
        matches.push({ adapter, handler })
      }
    }
  }
  if (matches.length > 1) {
    throw new Error(
      `Command '${command}' is provided by multiple adapters (${
        matches
          .map(m => m.adapter.name)
          .join(', ')
      }): pass --adapter=<name>.`
    )
  }
  return matches[0]?.handler ?? null
}

async function execute() {
  try {
    // Dynamically load app from the path provided in package.json script:
    const [, , command, importPath, ...args] = process.argv
    if (!command || command === 'db') {
      throw new Error(`Unknown command: ${command}`)
    }
    const builtin = getBuiltinCommand(builtinCommands, command.split(':'))
    if (!importPath) {
      throw new Error(
        isFunction(builtin)
          ? `Missing app module path for command: ${command}`
          : `Unknown command: ${command}`
      )
    }
    const silent = setSilent(true)
    let app: unknown
    try {
      const resolved = path.resolve(importPath)
      const specifier =
        process.platform === 'win32' || /[?#]/.test(resolved)
          ? pathToFileURL(resolved).href
          : resolved
      app = (await import(specifier)).default
      if (isFunction(app)) {
        app = await app()
      }
    } finally {
      setSilent(silent)
    }
    if (!(app instanceof Application)) {
      throw new Error(
        'The CLI module must export a Dito.js Application instance.'
      )
    }
    let result: unknown
    if (isFunction(builtin)) {
      result = await builtin(app, ...args)
    } else {
      const { adapterName, rest } = extractAdapterArg(args)
      const adapters = selectAdapters(app, adapterName)
      const adapterCommand = findAdapterCommand(adapters, command)
      if (!adapterCommand) {
        throw new Error(`Unknown command: ${command}`)
      }
      result = await adapterCommand(app, ...rest)
    }
    process.exit(result === true ? 0 : 1)
  } catch (err) {
    const report = (error: unknown) => {
      if (error instanceof Error) {
        // Errors of database drivers carry details:
        const { detail } = error as Error & { detail?: string }
        console.error(pico.red(`${detail ? `${detail}\n` : ''}${error.stack}`))
        // Report the errors of `deleteExpiredRecords()` and others too:
        if (error instanceof AggregateError) {
          error.errors.forEach(report)
        }
      } else {
        // picocolors converts anything to a string:
        console.error(pico.red(error as string))
      }
    }
    report(err)
    process.exit(1)
  }
}

// Start if run directly as `node ./cli/index.js`:
if (process.argv[1]) {
  const path1 = fs.realpathSync(fileURLToPath(import.meta.url))
  const path2 = fs.realpathSync(process.argv[1])
  if (path1 === path2) {
    execute()
  }
}

export default execute
