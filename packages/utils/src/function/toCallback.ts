/**
 * Takes an async function (or a function that returns a Promise) and returns
 * a function following the error-first callback style, i.e. taking an
 * (err, value) => ... callback as the last argument.
 */
export function toCallback(
  fn: () => Promise<void>
): (callback: (err: any) => void) => void
export function toCallback<R>(
  fn: () => Promise<R>
): (callback: (err: any, result: R) => void) => void
export function toCallback<T1>(
  fn: (arg1: T1) => Promise<void>
): (arg1: T1, callback: (err: any) => void) => void
export function toCallback<T1, R>(
  fn: (arg1: T1) => Promise<R>
): (arg1: T1, callback: (err: any, result: R) => void) => void
export function toCallback<T1, T2>(
  fn: (arg1: T1, arg2: T2) => Promise<void>
): (arg1: T1, arg2: T2, callback: (err: any) => void) => void
export function toCallback<T1, T2, R>(
  fn: (arg1: T1, arg2: T2) => Promise<R>
): (arg1: T1, arg2: T2, callback: (err: any, result: R) => void) => void
export function toCallback<T1, T2, T3>(
  fn: (arg1: T1, arg2: T2, arg3: T3) => Promise<void>
): (arg1: T1, arg2: T2, arg3: T3, callback: (err: any) => void) => void
export function toCallback<T1, T2, T3, R>(
  fn: (arg1: T1, arg2: T2, arg3: T3) => Promise<R>
): (
  arg1: T1,
  arg2: T2,
  arg3: T3,
  callback: (err: any, result: R) => void
) => void
export function toCallback<T1, T2, T3, T4>(
  fn: (arg1: T1, arg2: T2, arg3: T3, arg4: T4) => Promise<void>
): (
  arg1: T1,
  arg2: T2,
  arg3: T3,
  arg4: T4,
  callback: (err: any) => void
) => void
export function toCallback<T1, T2, T3, T4, R>(
  fn: (arg1: T1, arg2: T2, arg3: T3, arg4: T4) => Promise<R>
): (
  arg1: T1,
  arg2: T2,
  arg3: T3,
  arg4: T4,
  callback: (err: any, result: R) => void
) => void
export function toCallback<T1, T2, T3, T4, T5>(
  fn: (arg1: T1, arg2: T2, arg3: T3, arg4: T4, arg5: T5) => Promise<void>
): (
  arg1: T1,
  arg2: T2,
  arg3: T3,
  arg4: T4,
  arg5: T5,
  callback: (err: any) => void
) => void
export function toCallback<T1, T2, T3, T4, T5, R>(
  fn: (arg1: T1, arg2: T2, arg3: T3, arg4: T4, arg5: T5) => Promise<R>
): (
  arg1: T1,
  arg2: T2,
  arg3: T3,
  arg4: T4,
  arg5: T5,
  callback: (err: any, result: R) => void
) => void
export function toCallback<T1, T2, T3, T4, T5, T6>(
  fn: (
    arg1: T1,
    arg2: T2,
    arg3: T3,
    arg4: T4,
    arg5: T5,
    arg6: T6
  ) => Promise<void>
): (
  arg1: T1,
  arg2: T2,
  arg3: T3,
  arg4: T4,
  arg5: T5,
  arg6: T6,
  callback: (err: any) => void
) => void
export function toCallback<T1, T2, T3, T4, T5, T6, R>(
  fn: (arg1: T1, arg2: T2, arg3: T3, arg4: T4, arg5: T5, arg6: T6) => Promise<R>
): (
  arg1: T1,
  arg2: T2,
  arg3: T3,
  arg4: T4,
  arg5: T5,
  arg6: T6,
  callback: (err: any, result: R) => void
) => void
export function toCallback(
  asyncFunction: (...args: any[]) => Promise<unknown>
): (...args: any[]) => void {
  return async (...args) => {
    // The last argument is the callback function
    const done = args.pop()
    let result
    try {
      result = await asyncFunction(...args)
    } catch (err) {
      return done(err)
    }
    done(null, result)
  }
}
