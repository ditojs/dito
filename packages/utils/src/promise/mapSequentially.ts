/**
 * Maps an async callback over an array sequentially, waiting for each
 * promise to resolve before processing the next element.
 *
 * @param input An array or a promise that resolves to an array.
 * @param callback Async function called for each element.
 */
export async function mapSequentially<T, R>(
  input: Promise<T[]> | T[],
  callback: (value: T, index: number) => Promise<R> | R
): Promise<R[]> {
  const array = await input
  const results: R[] = []
  let index = 0
  for (const item of array) {
    results.push(await callback(item, index++))
  }
  return results
}
