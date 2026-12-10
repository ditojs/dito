/**
 * Maps an async callback over an array with controlled concurrency.
 * Executes all promises in parallel by default, or limits concurrent
 * execution when the `concurrency` option is set.
 *
 * @param input An array or a promise or thenable that resolves to an array.
 * @param callback Async function called for each element.
 * @param options.concurrency Max concurrent promises (0 = unlimited).
 */
export async function mapConcurrently<T, R>(
  input: PromiseLike<T[]> | T[],
  callback: (value: T, index: number, array: T[]) => Promise<R> | R,
  { concurrency = 0 }: { concurrency?: number } = {}
): Promise<R[]> {
  const array = await input
  if (!concurrency) {
    return Promise.all(array.map(callback))
  }

  const promises: Promise<unknown>[] = []
  const results: R[] = []
  let index = 0

  function next(): Promise<unknown> | null {
    if (index < array.length) {
      const i = index++
      return Promise.resolve(callback(array[i], i, array)).then(result => {
        results[i] = result
        return next()
      })
    }
    return null
  }

  while (concurrency-- > 0) {
    const promise = next()
    if (!promise) break
    promises.push(promise)
  }

  return Promise.all(promises).then(() => results)
}
