import type { Keyword } from '../types.ts'

// Only the message, for the errors of the server:
export const multipleOf: Pick<
  Keyword<number, (multipleOf: number) => string>,
  'message'
> = {
  message: multipleOf => `must be a multiple of ${multipleOf}`
}
