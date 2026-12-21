import type { Application } from '../../app/Application.ts'
import { extractAdapterArg, selectAdapters } from '../utils.ts'

export async function deleteExpiredRecords(
  app: Application,
  ...args: string[]
) {
  const { adapterName } = extractAdapterArg(args)
  const adapters = selectAdapters(app, adapterName)
  await app.setup()
  const errors: unknown[] = []
  for (const [, adapter] of adapters) {
    if (!adapter.deleteExpiredRecords) continue
    try {
      await adapter.deleteExpiredRecords()
    } catch (error) {
      if (error instanceof AggregateError) {
        errors.push(...error.errors)
      } else {
        errors.push(error)
      }
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, 'Unable to delete all expired records.')
  }
  return true
}
