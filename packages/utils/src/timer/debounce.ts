import { isNumber } from '../base/index.ts'

/**
 * Creates a debounced function that delays invoking func until after wait
 * milliseconds have elapsed since the last time the debounced function was
 * invoked. The debounced function comes with a cancel method to cancel
 * delayed invocations. Provide an options object to indicate that func
 * should be invoked on the leading edge of the wait timeout. Subsequent
 * calls to the debounced function return the result of the last func
 * invocation.
 *
 * @param func The function to debounce.
 * @param options The options object or the number of milliseconds to delay.
 * @param options.delay The number of milliseconds to delay.
 * @param options.immediate Specify invoking on the leading edge of the timeout.
 * @return Returns the new debounced function.
 */
export function debounce<T extends (...args: any[]) => any>(
  func: T,
  options:
    | number
    | {
        delay: number
        immediate?: boolean
      }
): T & { cancel: () => boolean }
export function debounce(
  func: (...args: any[]) => unknown,
  options: number | { delay: number; immediate?: boolean }
): ((...args: any[]) => unknown) & { cancel: () => boolean } {
  const { delay, immediate } = isNumber(options) ? { delay: options } : options

  let timer: ReturnType<typeof setTimeout> | undefined
  let result: unknown

  const debounced = function (this: unknown, ...args: any[]) {
    const callNow = immediate && !timer
    clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      if (!immediate) {
        result = func.apply(this, args)
      }
    }, delay)
    if (callNow) {
      result = func.apply(this, args)
    }
    return result
  }

  debounced.cancel = function () {
    const pending = timer !== undefined
    if (pending) {
      clearTimeout(timer)
      timer = undefined
    }
    return pending
  }

  return debounced
}
