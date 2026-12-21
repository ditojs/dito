import util from 'node:util'
import { isNumber, isString } from '@ditojs/utils'
import parseDuration from 'parse-duration'

export function getDuration(duration: number | string) {
  return isNumber(duration)
    ? duration
    : isString(duration)
      ? parseDuration(duration)
      : undefined
}

export interface DurationOptions {
  min: number
  max?: number
  allowFalse?: boolean
  usage: string
}

// Durations are from `min` to `max` ms, or `false` to turn something off where
// `allowFalse` is set:
export function checkDuration(
  name: string,
  value: number | string | false,
  options: DurationOptions & { allowFalse: true }
): number | false
export function checkDuration(
  name: string,
  value: number | string | false,
  options: DurationOptions & { allowFalse?: false }
): number
export function checkDuration(
  name: string,
  value: number | string | false,
  { min, max = Infinity, allowFalse = false, usage }: DurationOptions
) {
  const duration = value === false ? value : getDuration(value)
  if (
    (duration === false && allowFalse) || (
      isNumber(duration) &&
      Number.isFinite(duration) &&
      duration >= min &&
      duration <= max
    )
  ) {
    return duration
  } else {
    throw new Error(
      `Invalid duration for '${name}': ${util.inspect(value)}. ${usage}`
    )
  }
}

export function addDuration(date: Date, duration: number | string) {
  // Add to the time itself, as local times are ambiguous when clocks go back.
  // Durations are checked when they're configured, see `checkDuration()`:
  date.setTime(date.getTime() + getDuration(duration)!)
  return date
}

export function subtractDuration(date: Date, duration: number | string) {
  return addDuration(date, -getDuration(duration)!)
}
