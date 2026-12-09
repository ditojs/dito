import type { Validator } from '../utils/schema/validation.ts'

export const password: Validator = {
  // Allow any value. For now this is only used as a marker, to allow the
  // required validation to handle unchanged passwords separately.
  validate: () => true
}
