import type { Keyword } from '../types.ts'

// Only the message, for the errors of the server:
export const _enum: Pick<Keyword<unknown[], string>, 'message'> = {
  message: 'must be one of the allowed values'
}
