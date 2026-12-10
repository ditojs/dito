/**
 * Maps an async callback over an iterable sequentially, waiting for each
 * promise to resolve before processing the next element.
 *
 * @param input An iterable or a promise or thenable that resolves to one.
 * @param callback Async function called for each element.
 */
export async function mapSequentially<T, R>(
  input: PromiseLike<Iterable<T>> | Iterable<T>,
  callback: (value: T, index: number) => Promise<R> | R
): Promise<R[]> {
  const iterable = await input
  const results: R[] = []
  let index = 0
  for (const item of iterable) {
    results.push(await callback(item, index++))
  }
  return results
}
