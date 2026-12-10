import { toAsync } from './toAsync.ts'

describe('toAsync()', () => {
  it('should convert callback functions to async', async () => {
    expect.assertions(1)
    const asyncFunc = toAsync(function (
      toResolve: number,
      callback: (err: any, result: number) => void
    ) {
      process.nextTick(() => {
        callback(null, toResolve)
      })
    })
    const expected = 10
    const actual = await asyncFunc(expected)
    expect(actual).toBe(expected)
  })

  it('should convert callback errors to exceptions', async () => {
    expect.assertions(1)
    const error = new Error('This error is intentional')
    const throwError = toAsync(function (
      toReject: Error,
      callback: (err?: any) => void
    ) {
      process.nextTick(() => {
        callback(toReject)
      })
    })

    try {
      await throwError(error)
    } catch (err) {
      expect(err).toBe(error)
    }
  })
})
