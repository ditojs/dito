import { toPromiseCallback } from './toPromiseCallback.ts'

// Adjusted version of @types/node's promisify (which includes support for
// overloaded node function types), excluding the custom promisified function
// functionality, which toAsync does not support:
// https://github.com/DefinitelyTyped/DefinitelyTyped/blob/fa723dee727e433add7e700420523f0f90e87a01/types/node/util.d.ts#L86
interface CustomPromisifyLegacy<TCustom extends Function> extends Function {
  __promisify__: TCustom
}

type CustomToAsync<TCustom extends Function> = CustomPromisifyLegacy<TCustom>

/**
 * Takes a function following the common error-first callback style, i.e.
 * taking an (err, value) => ... callback as the last argument, and returns a
 * version that returns promises.
 *
 * @param fn function following the error-first callback style
 */
export function toAsync<TCustom extends Function>(
  fn: CustomToAsync<TCustom>
): TCustom
export function toAsync<R>(
  fn: (callback: (err: any, result: R) => void) => void
): () => Promise<R>
export function toAsync(
  fn: (callback: (err?: any) => void) => void
): () => Promise<void>
export function toAsync<T1, R>(
  fn: (arg1: T1, callback: (err: any, result: R) => void) => void
): (arg1: T1) => Promise<R>
export function toAsync<T1>(
  fn: (arg1: T1, callback: (err?: any) => void) => void
): (arg1: T1) => Promise<void>
export function toAsync<T1, T2, R>(
  fn: (arg1: T1, arg2: T2, callback: (err: any, result: R) => void) => void
): (arg1: T1, arg2: T2) => Promise<R>
export function toAsync<T1, T2>(
  fn: (arg1: T1, arg2: T2, callback: (err?: any) => void) => void
): (arg1: T1, arg2: T2) => Promise<void>
export function toAsync<T1, T2, T3, R>(
  fn: (
    arg1: T1,
    arg2: T2,
    arg3: T3,
    callback: (err: any, result: R) => void
  ) => void
): (arg1: T1, arg2: T2, arg3: T3) => Promise<R>
export function toAsync<T1, T2, T3>(
  fn: (arg1: T1, arg2: T2, arg3: T3, callback: (err?: any) => void) => void
): (arg1: T1, arg2: T2, arg3: T3) => Promise<void>
export function toAsync<T1, T2, T3, T4, R>(
  fn: (
    arg1: T1,
    arg2: T2,
    arg3: T3,
    arg4: T4,
    callback: (err: any, result: R) => void
  ) => void
): (arg1: T1, arg2: T2, arg3: T3, arg4: T4) => Promise<R>
export function toAsync<T1, T2, T3, T4>(
  fn: (
    arg1: T1,
    arg2: T2,
    arg3: T3,
    arg4: T4,
    callback: (err?: any) => void
  ) => void
): (arg1: T1, arg2: T2, arg3: T3, arg4: T4) => Promise<void>
export function toAsync<T1, T2, T3, T4, T5, R>(
  fn: (
    arg1: T1,
    arg2: T2,
    arg3: T3,
    arg4: T4,
    arg5: T5,
    callback: (err: any, result: R) => void
  ) => void
): (arg1: T1, arg2: T2, arg3: T3, arg4: T4, arg5: T5) => Promise<R>
export function toAsync<T1, T2, T3, T4, T5>(
  fn: (
    arg1: T1,
    arg2: T2,
    arg3: T3,
    arg4: T4,
    arg5: T5,
    callback: (err?: any) => void
  ) => void
): (arg1: T1, arg2: T2, arg3: T3, arg4: T4, arg5: T5) => Promise<void>
export function toAsync(
  callbackFunction: Function
): (...args: any[]) => Promise<unknown> {
  return (...args) => {
    return new Promise((resolve, reject) => {
      callbackFunction(...args, toPromiseCallback(resolve, reject))
    })
  }
}
