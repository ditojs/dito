import { mergeReversed } from '../../utils/object.ts'
import type { SchemaObject } from '../../types.ts'

export default function schema(values: SchemaObject[]) {
  const schema = mergeReversed(values)
  if (schema.validate) {
    throw new Error(
      `Unsupported 'validate' in 'static schema': ` +
      `Use 'static validate()' instead.`
    )
  }
  return schema
}
