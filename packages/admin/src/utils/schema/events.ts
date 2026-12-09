import { hyphenate } from '@ditojs/utils'
import type { Schema } from '../types.ts'

export function getSchemaEventEntries(
  schema: Schema
): { key: string; event: string; callback: unknown }[] {
  const entries = []
  for (const [key, callback] of Object.entries(schema)) {
    if (/^on[A-Z]/.test(key)) {
      entries.push({ key, event: hyphenate(key.slice(2)), callback })
    }
  }
  return entries
}
