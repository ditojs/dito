import type { Format } from '../types.ts'

export const required: Format = {
  validatesEmptyValues: true,
  validate: value => value != null && value !== '',
  message: 'is required'
}
