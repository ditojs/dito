import { eq, sql } from 'drizzle-orm'
import { HttpError, type HandlerContext } from '@ditojs/server'
import { isDate, isNumber, isString } from '@ditojs/utils'
import { createNotFoundError } from './model.ts'
import { sharedState } from './shared.ts'
import type { Model, Row } from './types.ts'

// Models name one column as their `version`. Responses with a record send its
// version in this header, and saves that send it back fail with 412 if the
// record changed since. The version is opaque to clients.
export const versionHeader = 'Dito-Record-Version'

export type Version = number | Date | string | null

// The versions that saves checked, by their request, as each callback has its
// own context:
const checkedVersions = sharedState(
  'version/checkedVersions',
  () => new WeakMap<Request, Version>()
)

export function createVersionConflictError() {
  return new HttpError(
    412,
    'The record changed since it was loaded. Copy your unsaved changes, ' +
    'then reload it.'
  )
}

// Lock the record until the transaction ends, so that of two saves with the
// same version only one passes:
export async function checkVersion(
  model: Model,
  id: unknown,
  { database, req }: HandlerContext
) {
  const version = await readVersion(model, database, id, { lock: true })
  if (req.header(versionHeader) !== formatVersion(version)) {
    throw createVersionConflictError()
  }
  checkedVersions.set(req.raw, version)
}

export function getCheckedVersion({
  req
}: HandlerContext): Version | undefined {
  return checkedVersions.get(req.raw)
}

// Checked saves write the next version also when they only change relations.
// For others, the save writes it when the record changes:
export function getNextVersion({ req }: HandlerContext, model: Model): Row {
  const name = model.versionProperty
  const version = checkedVersions.get(req.raw)
  return name && version !== undefined
    ? {
        [name]: hasIntegerVersion(model)
          ? Number(version ?? 0) + 1
          : nextTimestampVersion(model, version)
      }
    : {}
}

// The version of a record that changes without a checked one. Integer
// versions count up in the database, from 0 if they are null:
export function getChangedVersion(model: Model, previous?: Version) {
  return hasIntegerVersion(model)
    ? sql`coalesce(${model.getColumn(model.versionProperty!)}, 0) + 1`
    : nextTimestampVersion(model, previous)
}

// The version of a new record, where the database has no default for it:
export function getInitialVersion(model: Model) {
  return hasIntegerVersion(model) ? 1 : nextTimestampVersion(model)
}

// Prefer the version that the record holds, as it belongs to the data that goes
// out. Read it when a shape leaves it out:
export async function getRecordVersion(
  model: Model,
  database: HandlerContext['database'],
  record: Row
) {
  const value = record[model.versionProperty!]
  return formatVersion(
    value === null || isNumber(value) || isDate(value) || isString(value)
      ? value
      : await readVersion(model, database, record[model.idColumn])
  )
}

// Without a transaction, the lock ends with the statement.
export async function readVersion(
  model: Model,
  database: HandlerContext['database'],
  id: unknown,
  { lock = false } = {}
): Promise<Version> {
  const name = model.versionProperty!
  const query = database
    .select({ [name]: model.getColumn(name) })
    .from(model.table)
    .where(eq(model.getColumn(model.idColumn), id))
  const [record] = await (lock ? query.for('update') : query)
  if (!record) throw createNotFoundError(model, id)
  return record[name]
}

export function formatVersion(version: Version) {
  return JSON.stringify(version)
}

// Drizzle names the kind of number too, as in 'number int32':
function hasIntegerVersion(model: Model) {
  return /^(?:number|bigint) int/.test(
    model.getColumn(model.versionProperty!).dataType
  )
}

function nextTimestampVersion(
  model: Model,
  previous?: Version
): Date | string {
  const prevMs = isDate(previous)
    ? previous.getTime()
    : isString(previous)
      ? Date.parse(previous)
      : NaN
  const now = Date.now()
  const next = new Date(
    Number.isFinite(prevMs) && now <= prevMs ? prevMs + 1 : now
  )
  return model.getColumn(model.versionProperty!).dataType === 'string'
    ? next.toISOString()
    : next
}
