import type { Format } from '../types.ts'

export const empty: Format = {
  validate: value => !value,
  message: 'must be empty'
}
