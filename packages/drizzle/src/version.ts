import { eq, sql } from 'drizzle-orm'
import type { HandlerContext } from '@ditojs/server'
import {
  createVersionConflictError,
  nextTimestampVersion,
  versionHeader,
  type Version,
  type VersionInfo
} from '@ditojs/server/internal'
import { createNotFoundError } from './model.ts'
import type { Model } from './types.ts'

export { createVersionConflictError, versionHeader, type Version }

export function getVersionInfo(model: Model): VersionInfo | null {
  const property = model.versionProperty
  if (!property) return null
  const { dataType } = model.getColumn(property)
  return {
    property,
    // Drizzle names the kind of number too, as in 'number int32':
    isInteger: /^(?:number|bigint) u?int/.test(dataType),
    isString: dataType === 'string'
  }
}

// The version of a record that changes without a checked one. Integer
// versions count up in the database, from 0 if they are null:
export function getChangedVersion(model: Model, previous?: Version) {
  const info = getVersionInfo(model)!
  return info.isInteger
    ? sql`coalesce(${model.getColumn(info.property)}, 0) + 1`
    : nextTimestampVersion(previous, info.isString)
}

// The version of a new record, where the database has no default for it:
export function getInitialVersion(model: Model) {
  const info = getVersionInfo(model)!
  return info.isInteger ? 1 : nextTimestampVersion(undefined, info.isString)
}

// Without a transaction, the lock ends with the statement.
export async function readVersion(
  model: Model,
  database: HandlerContext['database'],
  id: unknown,
  { lock = false } = {}
): Promise<Version> {
  const name = model.versionProperty!
  const query = model.dialect
    .getCurrentDatabase(database)
    .select({ [name]: model.getColumn(name) })
    .from(model.table)
    .where(eq(model.getColumn(model.idColumn), id))
  const [record] = await (lock ? model.dialect.lock(query) : query)
  if (!record) throw createNotFoundError(model, id)
  return record[name]
}
