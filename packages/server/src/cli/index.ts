#!/usr/bin/env node

import path from 'path'
import fs from 'fs'
import pico from 'picocolors'
import Knex from 'knex'
import { isPlainObject, isFunction, camelize } from '@ditojs/utils'
import * as db from './db/index.ts'
import startConsole from './console.ts'

const commands = { db, console: startConsole }

// The commands nest the modules of commands, e.g. `db:migrate`:
function getCommand(
  commands: Record<string, any> | undefined,
  parts: string[]
): unknown {
  const part = parts.shift()
  return commands && part
    ? getCommand(commands[camelize(part)], parts)
    : commands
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

async function execute() {
  try {
    // Dynamically load app or config from the path provided package.json script
    const [, , command, importPath, ...args] = process.argv
    const execute = command && getCommand(commands, command.split(':'))
    if (!isFunction(execute)) {
      throw new Error(`Unknown command: ${command}`)
    }
    const silent = setSilent(true)
    let arg
    try {
      arg = (await import(path.resolve(importPath))).default
    } finally {
      setSilent(silent)
    }
    if (isFunction(arg)) {
      arg = await arg()
    }
    if (isPlainObject(arg) && arg.knex) {
      // A config object with a knex field was passed in, create a knex object
      // from it to pass on to the execute function.
      arg = Knex(arg.knex)
    }
    const res = await execute(arg, ...args)
    process.exit(res === true ? 0 : 1)
  } catch (err) {
    const report = (error: unknown) => {
      if (error instanceof Error) {
        // Errors of database drivers carry details:
        const { detail } = error as Error & { detail?: string }
        console.error(pico.red(`${detail ? `${detail}\n` : ''}${error.stack}`))
        // Report the errors of `app.deleteExpiredRecords()` and others too:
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

// Start the console if `node ./cli/index.js`

// See module was not imported but called directly
const path1 = fs.realpathSync(import.meta.url.replace(/^file:\/\//, ''))
const path2 = fs.realpathSync(process.argv[1])
if (path1 === path2) {
  execute()
}

export default execute
