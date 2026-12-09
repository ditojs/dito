import type { Validator } from '../utils/schema/validation.ts'

export const validate: Validator<
  (value: unknown) => string | false | undefined
> = {
  // The setting calls the schema's `validate()`, which returns `false` or a
  // message to fail:
  validate: (value, validate) => validate(value) ?? true,
  message: 'is invalid'
}
