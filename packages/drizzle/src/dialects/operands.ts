import type { Column } from 'drizzle-orm'
import { HttpError } from '@ditojs/server'

const booleans: Record<string, boolean> = {
  true: true,
  false: false,
  1: true,
  0: false
}

// Converts the texts of booleans, such as those of queries, which MySQL and
// SQLite don't know:
export function convertBoolean(column: Column, value: unknown) {
  if (typeof value === 'string') {
    const key = value.toLowerCase()
    if (!Object.hasOwn(booleans, key)) {
      throw createOperandError(column, value)
    }
    return booleans[key]
  } else {
    return value
  }
}

// Refuses a value with the status and type of Postgres' error:
export function createOperandError(column: Column, value: unknown) {
  return new HttpError(400, {
    type: 'DataError',
    message: `Invalid value to compare '${column.name}' with: '${value}'.`
  })
}
