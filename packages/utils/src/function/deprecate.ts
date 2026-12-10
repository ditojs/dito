const loggedDeprecations = new Set<string>()

/**
 * Logs a deprecation warning message to the console. Each unique message
 * is only logged once.
 *
 * @param message The deprecation message to log.
 */
export function deprecate(message: string): void {
  // Only log deprecation messages once.
  if (!loggedDeprecations.has(message)) {
    loggedDeprecations.add(message)
    console.warn(message)
  }
}
