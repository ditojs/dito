import { isNumber } from '../base/index.ts'

const millisecondsByUnit: Record<string, number> = {
  ms: 1,
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000
}

// The long forms of the units, also taken in the plural:
const unitsByName: Record<string, string> = {
  millisecond: 'ms',
  second: 's',
  minute: 'm',
  hour: 'h',
  day: 'd',
  week: 'w'
}

const partPattern = /(\d+(?:\.\d+)?|\.\d+)\s*([a-z]*)\s*/iy

/**
 * Parses a duration into milliseconds, e.g. `'24h'`, `'1h30m'` or `'2 days'`,
 * with the units `ms`, `s`, `m`, `h`, `d` and `w` or their long forms. Numbers
 * and strings without a unit are milliseconds. Throws for invalid durations.
 */
export function parseDuration(input: number | string): number {
  if (isNumber(input)) {
    if (isFinite(input) && input >= 0) return input
    throw new Error(`Invalid duration: '${input}'.`)
  }
  const string = String(input).trim()
  const parts: [string, string][] = []
  partPattern.lastIndex = 0
  while (partPattern.lastIndex < string.length) {
    const match = partPattern.exec(string)
    if (!match) throw new Error(`Invalid duration: '${input}'.`)
    parts.push([match[1], match[2]])
  }
  const duration = parts.reduce(
    (sum, [amount, unit]) => (
      sum + parseFloat(amount) * getMilliseconds(unit, parts.length === 1)
    ),
    0
  )
  if (parts.length > 0 && isFinite(duration)) {
    return Math.round(duration)
  }
  throw new Error(`Invalid duration: '${input}'.`)
}

// Only a single amount goes without a unit, so `'1h30'` stays invalid. Unknown
// units make the duration `NaN`.
function getMilliseconds(unit: string, isSingle: boolean) {
  const name = unit.toLowerCase()
  const key = unitsByName[name.replace(/s$/, '')] ?? name
  return name
    ? Object.hasOwn(millisecondsByUnit, key)
      ? millisecondsByUnit[key]
      : NaN
    : isSingle
      ? 1
      : NaN
}
