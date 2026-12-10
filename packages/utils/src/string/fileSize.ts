// Unit prefixes in order of their exponent:
const prefixes = ['', 'k', 'M', 'G', 'T', 'P', 'E', 'Z', 'Y']

/**
 * Formats a file size in bytes with the largest unit that keeps it at 1 or
 * more, e.g. `'1.23 kB'`, in units of 1000 bytes, or with `base: 2` in IEC
 * units of 1024 bytes, e.g. `'1.5 KiB'`.
 */
export function formatFileSize(
  size: number,
  { base = 10 }: { base?: 10 | 2 } = {}
): string {
  const multiplier = getMultiplier(base)
  const absolute = Math.abs(size)
  let exponent = Math.min(
    absolute >= 1 ? Math.floor(Math.log(absolute) / Math.log(multiplier)) : 0,
    prefixes.length - 1
  )
  let amount = roundFileSize(absolute, multiplier, exponent)
  // Rounding can reach the next unit, e.g. 999999 bytes to 1000 kB = 1 MB.
  if (amount >= multiplier && exponent < prefixes.length - 1) {
    amount = roundFileSize(absolute, multiplier, ++exponent)
  }
  const prefix = prefixes[exponent]
  const unit = !prefix
    ? 'B'
    : base === 10
      ? `${prefix}B`
      : `${prefix.toUpperCase()}iB`
  return `${size < 0 ? '-' : ''}${amount} ${unit}`
}

/**
 * Parses a file size in bytes or with a unit, e.g. `'10MB'`, `'1 MiB'` or
 * `'100kb'`, into bytes. IEC units always use base 2. Throws for anything
 * else.
 */
// Bit units are case-sensitive (`Kb` = kilobit), the byte units aren't. The
// amount takes one decimal mark, a dot or a comma, and no thousands separators.
export function parseFileSize(
  input: string | number,
  { base = 10 }: { base?: 10 | 2 } = {}
): number {
  const [, amountString, unit] = String(input)
    .trim()
    .match(/^(\d*[.,]?\d*)\s*(\D*)$/) || []
  const amount = parseFloat(amountString?.replace(',', '.'))
  if (!isFinite(amount)) {
    throw new Error(`Can't interpret file size: ${input}`)
  }
  const multiplier = getMultiplier(/^[kmgtpezy]ib?$/i.test(unit) ? 2 : base)
  const bitMatch = unit.replace(/^bits?$/, 'b').match(/^([KMGTPEZY]?)b$/)
  if (bitMatch) {
    const exponent = prefixes.indexOf(bitMatch[1].replace('K', 'k'))
    return Math.round(amount * multiplier ** exponent / 8)
  }
  const exponent = prefixes.findIndex(
    prefix => (
      prefix.toLowerCase() ===
      unit
        .toLowerCase()
        .replace(/^(bytes?|b)$/, '')
        .replace(/^(\w)(i?b|i)$/, '$1')
    )
  )
  if (exponent >= 0) {
    return Math.round(amount * multiplier ** exponent)
  }
  throw new Error(`Invalid file size unit: ${unit}`)
}

function getMultiplier(base: number) {
  return base === 10 ? 1000 : 1024
}

// Round bytes to integers, larger units to two decimals:
function roundFileSize(
  size: number,
  multiplier: number,
  exponent: number
) {
  const factor = exponent > 0 ? 100 : 1
  return Math.round(size / multiplier ** exponent * factor) / factor
}
