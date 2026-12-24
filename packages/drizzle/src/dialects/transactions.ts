import { AsyncLocalStorage } from 'node:async_hooks'
import type { DrizzleDb } from '../types.ts'

// A transaction, for the code that runs in it:
interface Scope {
  database: DrizzleDb
  parent: Scope | null
  open: boolean
}

const storages = new WeakMap<object, AsyncLocalStorage<Scope>>()

// Runs the transactions of the database one after another, for databases with
// a single writer. Those within another transaction nest in it as savepoints,
// also one after another, since Drizzle names savepoints by their depth.
export function queueTransactions(
  database: DrizzleDb,
  { config, timeout = 30_000 }: { config?: object; timeout?: number } = {}
) {
  if (storages.has(database)) return
  const storage = new AsyncLocalStorage<Scope>()
  storages.set(database, storage)

  const setup = (database: DrizzleDb, scope: Scope | null) => {
    const transact = database.transaction.bind(database)
    const enqueue = createQueue(timeout)
    database.transaction = (
      callback: (tx: DrizzleDb) => Promise<unknown>,
      options?: object
    ) => {
      const current = getOpenScope(storage)
      // Continue in the transaction that already runs, instead of waiting for
      // it to end:
      return current && current !== scope
        ? current.database.transaction(callback, options)
        : enqueue(() =>
            transact(
              async (tx: DrizzleDb) => {
                const inner = { database: tx, parent: scope, open: true }
                setup(tx, inner)
                try {
                  return await storage.run(inner, () => callback(tx))
                } finally {
                  inner.open = false
                }
              },
              scope ? options : { ...config, ...options }
            )
          )
    }
  }

  setup(database, null)
}

// The innermost open transaction that the running code is in, or the database
// itself:
export function getCurrentDatabase(database: DrizzleDb): DrizzleDb {
  const storage = storages.get(database)
  return (storage && getOpenScope(storage)?.database) ?? database
}

// Runs the callback in the current transaction, or in a new one:
export function runInTransaction<T>(
  database: DrizzleDb,
  callback: (database: DrizzleDb) => Promise<T>
): Promise<T> {
  const current = getCurrentDatabase(database)
  return storages.has(current)
    ? current.transaction(callback)
    : callback(current)
}

function getOpenScope(storage: AsyncLocalStorage<Scope>) {
  let scope = storage.getStore() ?? null
  // Work that nobody awaits can outlive its transaction:
  while (scope && !scope.open) {
    scope = scope.parent
  }
  return scope
}

function createQueue(timeout: number) {
  let last: Promise<unknown> = Promise.resolve()
  return <T>(callback: () => Promise<T>): Promise<T> => {
    const { promise: started, resolve, reject } = Promise.withResolvers<void>()
    const timer = setTimeout(() => {
      const message = (
        `Unable to start a transaction within ${timeout} ms: another one is ` +
        'still running, or waits for this one.'
      )
      reject(Object.assign(new Error(message), { code: 'SQLITE_BUSY' }))
    }, timeout)
    const previous = last
    previous.then(() => {
      clearTimeout(timer)
      resolve()
    })
    const run = started.then(callback)
    // What was given up still waits for those before it. Drop the results, as
    // each would hold those before it in memory:
    last = Promise.allSettled([previous, run]).then(() => {})
    return run
  }
}
