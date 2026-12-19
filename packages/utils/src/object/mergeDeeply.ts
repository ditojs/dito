import { isArray, isPlainObject } from '../base/index.ts'
import { clone } from './clone.ts'

/**
 * Recursively merges multiple source objects into the target object. For
 * arrays, merges objects at the same indices and concatenates
 * non-mergeable values. Does not override root-level values with
 * nullish values.
 */
export function mergeDeeply<ArgA, ArgB>(a: ArgA, b: ArgB): ArgA & ArgB
export function mergeDeeply<ArgA, ArgB, ArgC>(
  a: ArgA,
  b: ArgB,
  c: ArgC
): ArgA & ArgB & ArgC
export function mergeDeeply<ArgA, ArgB, ArgC, ArgD>(
  a: ArgA,
  b: ArgB,
  c: ArgC,
  d: ArgD
): ArgA & ArgB & ArgC & ArgD
export function mergeDeeply<ArgA, ArgB, ArgC, ArgD, ArgE>(
  a: ArgA,
  b: ArgB,
  c: ArgC,
  d: ArgD,
  e: ArgE
): ArgA & ArgB & ArgC & ArgD & ArgE
export function mergeDeeply(...args: any[]): any
export function mergeDeeply(target: any, ...sources: any[]): any {
  for (const source of sources) {
    target = mergeValues(target, source, true, true)
  }
  return target
}

/**
 * Recursively assigns values from source objects into the target object.
 * Similar to `mergeDeeply` but without array concatenation — overwrites
 * array values at the same indices instead. Does not override
 * root-level values with nullish values.
 */
export function assignDeeply<ArgA, ArgB>(a: ArgA, b: ArgB): ArgA & ArgB
export function assignDeeply<ArgA, ArgB, ArgC>(
  a: ArgA,
  b: ArgB,
  c: ArgC
): ArgA & ArgB & ArgC
export function assignDeeply<ArgA, ArgB, ArgC, ArgD>(
  a: ArgA,
  b: ArgB,
  c: ArgC,
  d: ArgD
): ArgA & ArgB & ArgC & ArgD
export function assignDeeply<ArgA, ArgB, ArgC, ArgD, ArgE>(
  a: ArgA,
  b: ArgB,
  c: ArgC,
  d: ArgD,
  e: ArgE
): ArgA & ArgB & ArgC & ArgD & ArgE
export function assignDeeply(...args: any[]): any
export function assignDeeply(target: any, ...sources: any[]): any {
  for (const source of sources) {
    target = mergeValues(target, source, true, false)
  }
  return target
}

function mergeValues(target: any, source: any, root: boolean, concat: boolean) {
  if (target && source && target !== source) {
    if (isArray(target) && isArray(source)) {
      return mergeIteratively(target, source, root, concat, true)
    } else if (isPlainObject(target) && isPlainObject(source)) {
      return mergeIteratively(target, source, root, concat, false)
    }
  }
  return root // Don't override values with nullish at root level
    ? source ?? target
    : source
}

function mergeIteratively(
  target: any,
  source: any,
  root: boolean,
  concat: boolean,
  toArray: boolean
) {
  const result = root
    ? target
    : clone(target, { shallow: true })
  for (const key of Object.keys(source)) {
    if (key === '__proto__') continue
    const to = target[key]
    const from = source[key]
    const value = mergeValues(to, from, false, concat)
    if (value === from && toArray && concat) {
      // Append non-mergeable values to the end of results array.
      result.push(value)
    } else {
      result[key] = value
    }
  }
  return result
}
