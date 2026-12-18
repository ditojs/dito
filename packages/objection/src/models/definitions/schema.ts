import { mergeReversed } from '../../utils/object.ts'
import type { SchemaObject } from '../../types.ts'

export default function schema(values: SchemaObject[]) {
  return mergeReversed(values)
}
