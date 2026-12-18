import { keywords } from './definitions.ts'
import type { Validator } from '../utils/schema/validation.ts'

export const minItems: Validator<number> = {
  ...keywords.minItems,
  // Required fields that hold arrays need one item, see `getValidations()`:
  message: (minItems, { required }) =>
    minItems === 1 && required
      ? 'is required'
      : keywords.minItems.message(minItems)
}
