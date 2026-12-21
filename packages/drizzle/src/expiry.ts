import { lt } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import type { DrizzleAdapter } from './adapter.ts'
import { checkDuration, getDuration } from '@ditojs/app/internal'
import type { AnyModel } from './types.ts'

export interface ExpiredRecordsCleanup {
  deleteExpiredRecords(): Promise<void>
}

export function validateExpiryOption(
  deleteExpiredRecordsEvery: string | number | false = '1h'
): number | false {
  return checkDuration(
    'deleteExpiredRecordsEvery',
    deleteExpiredRecordsEvery,
    {
      min: 1,
      // Node fires intervals above about 24.8 days every millisecond:
      max: getDuration('24d')!,
      allowFalse: true,
      usage: 'Use a duration up to 24 days, or `false` to turn it off.'
    }
  )
}

export function createExpiredRecordsCleanup(
  getAdapter: () => DrizzleAdapter,
  {
    sessionModels,
    assetsTable,
    interval
  }: {
    sessionModels: Set<AnyModel>
    assetsTable?: PgTable
    interval: number | false
  }
): ExpiredRecordsCleanup & { start(): void; stop(): Promise<void> } {
  let timer: NodeJS.Timeout | undefined
  let running: Promise<void> | undefined

  function start() {
    clearInterval(timer)
    timer = undefined
    if (interval !== false) {
      // Nobody awaits the timer, so we emit its errors:
      timer = setInterval(() => {
        if (running) return
        const adapter = getAdapter()
        running = adapter
          .deleteExpiredRecords()
          .catch(error => adapter.app.emit('error', error))
          .finally(() => {
            running = undefined
          })
      }, interval).unref()
    }
  }

  async function stop() {
    clearInterval(timer)
    timer = undefined
    await running
  }

  async function deleteExpiredRecords() {
    // Delete the records of each source on its own, so that one failing
    // doesn't stop the others, and throw their errors together:
    const adapter = getAdapter()
    const errors: unknown[] = []
    for (const sessionModel of sessionModels) {
      try {
        await adapter.db
          .delete(sessionModel.table)
          .where(lt(sessionModel.getColumn('expiresAt'), new Date()))
      } catch (error) {
        errors.push(error)
      }
    }
    if (assetsTable) {
      try {
        await adapter.releaseUnusedAssets()
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, 'Unable to delete all expired records.')
    }
  }

  return { deleteExpiredRecords, start, stop }
}
