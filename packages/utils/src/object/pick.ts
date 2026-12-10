/**
 * Returns the first argument which is not undefined.
 */
export function pick<ArgA, ArgB>(a: ArgA, b: ArgB): ArgA | ArgB
export function pick<ArgA, ArgB, ArgC>(
  a: ArgA,
  b: ArgB,
  c: ArgC
): ArgA | ArgB | ArgC
export function pick<ArgA, ArgB, ArgC, ArgD>(
  a: ArgA,
  b: ArgB,
  c: ArgC,
  d: ArgD
): ArgA | ArgB | ArgC | ArgD
export function pick<ArgA, ArgB, ArgC, ArgD, ArgE>(
  a: ArgA,
  b: ArgB,
  c: ArgC,
  d: ArgD,
  e: ArgE
): ArgA | ArgB | ArgC | ArgD | ArgE
export function pick(...args: any[]): any
export function pick(...args: any[]): any {
  // Optimize for the most common case of two arguments:
  if (args.length === 2) {
    return args[0] !== undefined ? args[0] : args[1]
  }
  for (const arg of args) {
    if (arg !== undefined) {
      return arg
    }
  }
}
