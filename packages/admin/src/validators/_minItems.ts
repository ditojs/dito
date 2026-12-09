import { keywords } from '@ditojs/schema'
import type { Validator } from '../utils/schema/validation.ts'

export const minItems: Validator<number> = {
  ...keywords.minItems,
  // Required fields that hold arrays need one item, see `getValidations()`:
  message: (minItems, { required }) =>
    minItems === 1 && required
      ? 'is required'
      : // The schema's types don't tell that this message is a function:
        (keywords.minItems.message as (minItems: number) => string)(minItems)
}
