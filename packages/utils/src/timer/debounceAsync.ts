import { isNumber } from '../base/index.ts'

type Callbacks = {
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
}

/**
 * Creates a debounced function that delays invoking func until after wait
 * milliseconds have elapsed since the last time the debounced function was
 * invoked.
 *
 * Each time the debounced function is called, it returns a promise
 * which will resolve to the value that the debounced function returns or
 * resolves to. If the function throws an error, the last waiting promise
 * is rejected and all others are resolved with undefined. With `immediate`,
 * calls within the delay resolve to the result of the leading call.
 *
 * The debounced function comes with a cancel method to cancel
 * delayed invocations. Provide an options object to indicate that func
 * should be invoked on the leading edge of the wait timeout.
 *
 * @param func The function to debounce.
 * @param options The options object or the number of milliseconds to delay.
 * @param options.delay The number of milliseconds to delay.
 * @param options.immediate Specify invoking on the leading edge of the timeout.
 * @return Returns the new debounced function.
 */
export function debounceAsync<T extends (...args: any[]) => any>(
  func: T,
  options:
    | number
    | {
        delay: number
        immediate?: boolean
      }
): ((...args: Parameters<T>) => Promise<Awaited<ReturnType<T>>>) & {
  cancel: () => boolean
}
export function debounceAsync(
  func: (...args: any[]) => unknown,
  options: number | { delay: number; immediate?: boolean }
): ((...args: any[]) => Promise<unknown>) & { cancel: () => boolean } {
  const { delay, immediate } = isNumber(options) ? { delay: options } : options

  let timer: ReturnType<typeof setTimeout> | undefined
  let callbacks: Callbacks[] = []
  let leadingRun: Promise<unknown>

  const resolve = (entries: Callbacks[], result: unknown) => {
    for (const { resolve } of entries) {
      resolve(result)
    }
  }

  const execute = async (that: unknown, args: any[]) => {
    // Only settle the promises waiting when the run starts, calls made during
    // the run wait for their own run:
    const waiting = callbacks
    callbacks = []
    try {
      const result = await func.apply(that, args)
      resolve(waiting, result)
      return result
    } catch (err) {
      // Convention: reject the last waiting promise, while all the others are
      // resolved with undefined.
      const { reject } = waiting.pop()!
      resolve(waiting, undefined)
      reject(err)
    }
  }

  const debounced = function (this: unknown, ...args: any[]) {
    return new Promise((resolve, reject) => {
      const callNow = immediate && !timer
      clearTimeout(timer)
      timer = setTimeout(() => {
        timer = undefined
        if (!immediate) {
          execute(this, args)
        }
      }, delay)
      if (immediate && !callNow) {
        // Share the result of the leading call, once it settles:
        resolve(leadingRun)
      } else {
        callbacks.push({ resolve, reject })
        if (callNow) {
          leadingRun = execute(this, args)
        }
      }
    })
  }

  debounced.cancel = function () {
    const pending = timer !== undefined
    if (pending) {
      resolve(callbacks, undefined)
      callbacks = []
      clearTimeout(timer)
      timer = undefined
    }
    return pending
  }

  return debounced
}
