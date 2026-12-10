import { isString } from '../base/index.ts'

type Callback = (value: any, ...args: any[]) => any

export function asCallback(callback: string | Callback): Callback {
  if (isString(callback)) {
    const key = callback
    return value => value[key]
  }
  return callback
}
