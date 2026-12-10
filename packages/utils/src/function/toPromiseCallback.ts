/**
 * Creates a Node.js-style error-first callback that resolves or rejects
 * a promise. If the error argument is truthy, rejects the promise;
 * otherwise resolves with the result.
 *
 * @param resolve Promise resolve function.
 * @param reject Promise reject function.
 * @returns Callback with signature `(err, res) => void`.
 */
export function toPromiseCallback<T, R>(
  resolve: (value: T) => void,
  reject: (reason: R) => void
): (err: R, res: T) => void {
  return (err, res) => {
    if (err) {
      reject(err)
    } else {
      resolve(res)
    }
  }
}
