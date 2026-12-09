import { isProxy } from 'vue'
import {
  isArray,
  isPlainObject,
  isInteger,
  parseDataPath,
  getValueAtDataPath,
  normalizeDataPath
} from '@ditojs/utils'
import type { Data } from './types.ts'

// Data paths as strings, e.g. `items/0/name`, or as lists of tokens:
type DataPath = string | string[]

// The data of the data model that the editable data of contexts wraps, see
// `DataModel.toEditable()`:
export const editableDataTargets = new WeakMap<object, unknown>()

// Replace the editable data in values that app code returns or writes with the
// data that it wraps, as the data model's own writes through it would count as
// edits, and the admin compares data by identity, e.g. options:
export function toModelData<T>(value: T, visited = new Set<unknown>()): T {
  // Primitives are no keys, and the editable data wraps the same type of data:
  const target = editableDataTargets.get(value as object) as T | undefined
  if (target) {
    return target
  }
  if (
    !isProxy(value) &&
    (isPlainObject(value) || isArray(value)) &&
    !visited.has(value)
  ) {
    visited.add(value)
    // Lists are objects too, with their indices as keys:
    const object = value as Record<string, unknown>
    for (const [key, entry] of Object.entries(object)) {
      const modelEntry = toModelData(entry, visited)
      if (modelEntry !== entry) {
        object[key] = modelEntry
      }
    }
  }
  return value
}

export function appendDataPath(
  dataPath: string | null | undefined,
  token: string | number | null
): string {
  // NOTE: Root tokens are returned as they are, even numbers, which the callers
  // treat as paths:
  return (dataPath ? `${dataPath}/${token}` : token) as string
}

// Return `null` if `dataPath` isn't inside `parentDataPath`:
export function getRelativeDataPath(
  dataPath: DataPath | null | undefined,
  parentDataPath: DataPath | null | undefined
): string | null {
  if (dataPath == null || parentDataPath == null) {
    return null
  }
  const path = normalizeDataPath(dataPath)
  const parentPath = normalizeDataPath(parentDataPath)
  return path === parentPath
    ? ''
    : !parentPath
      ? path
      : path.startsWith(`${parentPath}/`)
        ? path.slice(parentPath.length + 1)
        : null
}

function parseParentDataPath(dataPath: DataPath): string[] {
  const path = parseDataPath(dataPath)
  path?.pop()
  return path
}

export function getParentDataPath(dataPath: DataPath): string {
  return normalizeDataPath(parseParentDataPath(dataPath))
}

function parseItemDataPath(dataPath: DataPath, nested = false): string[] {
  return nested ? parseParentDataPath(dataPath) : parseDataPath(dataPath)
}

export function getItemDataPath(dataPath: DataPath, nested = false): string {
  return normalizeDataPath(parseItemDataPath(dataPath, nested))
}

function parseParentItemDataPath(
  dataPath: DataPath,
  nested = false
): string[] | null {
  const path = parseItemDataPath(dataPath, nested)
  if (path) {
    // Remove tokens until the parent, skipping the indices of arrays:
    let token
    do {
      token = path.pop()
    } while (token != null && isInteger(+token))
    if (token != null) {
      return path
    }
  }
  return null
}

// Returns `null` for items without a parent item, e.g. the root item.
export function getParentItemDataPath(
  dataPath: DataPath,
  nested = false
): string | null {
  const path = parseParentItemDataPath(dataPath, nested)
  return path ? normalizeDataPath(path) : null
}

// Returns `null` if there's no item at the data path, e.g. for removed items.
export function getItem(
  rootItem: Data | null,
  dataPath: DataPath,
  nested = false
): any {
  const path = parseItemDataPath(dataPath, nested)
  return path ? getValueAtDataPath(rootItem, path, () => null) : null
}

export function getParentItem(
  rootItem: Data | null,
  dataPath: DataPath,
  nested = false
): any {
  const path = parseParentItemDataPath(dataPath, nested)
  return path ? getValueAtDataPath(rootItem, path, () => null) : null
}

function getLastDataPathToken(
  dataPath: DataPath | null | undefined
): string | undefined {
  // `dataPath` is `null` for items without a parent:
  return dataPath != null ? parseDataPath(dataPath).at(-1) : undefined
}

export function getLastDataPathName(
  dataPath: DataPath | null | undefined
): string | null {
  const token = getLastDataPathToken(dataPath)
  return token == null || isInteger(+token) ? null : token
}

export function getLastDataPathIndex(
  dataPath: DataPath | null | undefined
): number | null {
  const token = getLastDataPathToken(dataPath)
  const index = token == null ? null : +token
  return isInteger(index) ? index : null
}

let temporaryId = 0
export function createTemporaryId(): string {
  return `@${++temporaryId}`
}

export function isTemporaryId(id: unknown): boolean {
  return /^@/.test(`${id}`)
}

export function isReference(
  data: Data | null | undefined,
  idKey = 'id'
): boolean {
  return data?.[idKey] != null && Object.keys(data).length === 1
}

// Send related objects as shallow copies with only their ids, also in lists:
export function createReference(data: any, idKey = 'id'): any {
  return isArray(data)
    ? data.map(item => createReference(item, idKey))
    : data
      ? { [idKey]: data[idKey] }
      : data
}
