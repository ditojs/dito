// Shares module-level state across duplicate instances of `@ditojs/drizzle`
// (for example, when pnpm resolves different peer-dependency sets):
export function sharedState<T>(key: string, create: () => T): T {
  const store = globalThis as Record<symbol, unknown>
  const symbol = Symbol.for(`@ditojs/drizzle/${key}`)
  return (store[symbol] ??= create()) as T
}
