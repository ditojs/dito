import { HttpError, type HandlerContext } from '@ditojs/server'
import type { Model } from './models/index.ts'
import { isDate, isNumber } from '@ditojs/utils'
import type { Context } from 'hono'
import type { ModelVariables } from './defineModelController.ts'

// Models mark one property with `version: true`. Responses with a record send
// its version in this header, and saves that send it back fail with 412 if the
// record changed since. The version is opaque to clients.
export const versionHeader = 'Dito-Record-Version'

type Version = number | Date | null

// The versions that saves checked, by their request, as each callback has its
// own context:
const checkedVersions = new WeakMap<Request, Version>()

// Lock the record until the transaction ends, so that of two saves with the
// same version only one passes:
export async function checkVersion(
  model: typeof Model,
  { database, id, req }: HandlerContext<any, any, ModelVariables>
) {
  const version = await readVersion(model, database, id, { lock: true })
  if (req.header(versionHeader) !== formatVersion(version)) {
    throw new HttpError(
      412,
      'The record changed since it was loaded. Copy your unsaved changes, ' +
      'then reload it.'
    )
  }
  checkedVersions.set(req.raw, version)
}

// Checked saves write the next version also when they only change relations.
// For others, the model writes it when the record changes:
export function getNextVersion(c: Context, model: typeof Model) {
  const name = model.versionProperty
  const version = checkedVersions.get(c.req.raw)
  return name && version !== undefined
    ? {
        [name]:
          model.definition.properties[name].type === 'integer'
            ? Number(version ?? 0) + 1
            : new Date()
      }
    : {}
}

// Prefer the version that the record holds, as it belongs to the data that goes
// out. Read it when a shape leaves it out, or when the record holds the
// expression of an update instead of its value:
export async function getRecordVersion(
  model: typeof Model,
  database: HandlerContext['database'],
  record: Record<string, any>
) {
  const name = model.versionProperty!
  const value = record[name]
  if (value === null || isNumber(value) || isDate(value)) {
    return formatVersion(value)
  } else {
    const version = await readVersion(model, database, record.$id())
    if (name in record) {
      record[name] = version
    }
    return formatVersion(version)
  }
}

export async function readVersion(
  model: typeof Model,
  database: HandlerContext['database'],
  id: any,
  { lock = false } = {}
): Promise<Version> {
  const name = model.versionProperty!
  const query = model
    .query(database)
    .findById(id)
    .select(name)
    .throwIfNotFound()
  if (lock && database.isTransaction) {
    query.forUpdate()
  }
  const record: Record<string, any> = await query
  return record[name]
}

export function formatVersion(version: Version) {
  return JSON.stringify(version)
}
