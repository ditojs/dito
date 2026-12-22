import { isDate, isNumber, isString } from '@ditojs/utils'
import { HttpError } from '../errors.ts'
import type { HandlerContext } from '../types.ts'

export const versionHeader = 'Dito-Record-Version'

export type Version = number | Date | string | null

export interface VersionInfo {
  property: string
  isInteger: boolean
  isString?: boolean
}

const checkedVersions = new WeakMap<Request, Version>()

export function createVersionConflictError() {
  return new HttpError(
    412,
    'The record changed since it was loaded. ' +
    'Copy your unsaved changes, then reload it.'
  )
}

export function formatVersion(version: Version): string {
  return JSON.stringify(version)
}

export function getCheckedVersion({
  req
}: Pick<HandlerContext, 'req'>): Version | undefined {
  return checkedVersions.get(req.raw)
}

// Check the header against the record's version while locking its row, so
// concurrent writes wait for the transaction and see the next version:
export async function checkVersion(
  { req }: Pick<HandlerContext, 'req'>,
  readVersion: () => Promise<Version>
) {
  const version = await readVersion()
  if (req.header(versionHeader) !== formatVersion(version)) {
    throw createVersionConflictError()
  }
  checkedVersions.set(req.raw, version)
}

// Return the next version to store when this request checked the version
// header; without a header check, the ORM's own hooks or defaults advance it.
export function getNextVersion(
  { req }: Pick<HandlerContext, 'req'>,
  info: VersionInfo | null
): Record<string, number | Date | string> {
  if (info) {
    const version = checkedVersions.get(req.raw)
    if (version !== undefined) {
      return {
        [info.property]: info.isInteger
          ? Number(version ?? 0) + 1
          : nextTimestampVersion(version, info.isString)
      }
    }
  }
  return {}
}

export async function getRecordVersion(
  record: Record<string, any>,
  info: VersionInfo,
  readVersion: () => Promise<Version>
): Promise<string> {
  const value = record[info.property]
  if (value === null || isNumber(value) || isDate(value) || isString(value)) {
    return formatVersion(value)
  }
  // Shapes can omit the version column, or an ORM patch can leave a raw SQL
  // expression on the record, so read the stored version back:
  const version = await readVersion()
  if (info.property in record) {
    record[info.property] = version
  }
  return formatVersion(version)
}

export function nextTimestampVersion(
  previous?: Version,
  asString = false
): Date | string {
  const previousMs =
    previous instanceof Date
      ? previous.getTime()
      : isString(previous)
        ? Date.parse(previous)
        : null
  const now = Date.now()
  // Advance past the previous millisecond so rapid saves within the same
  // millisecond always produce a distinct version:
  const ms =
    previousMs !== null && !Number.isNaN(previousMs) && now <= previousMs
      ? previousMs + 1
      : now
  const next = new Date(ms)
  return asString ? next.toISOString() : next
}
