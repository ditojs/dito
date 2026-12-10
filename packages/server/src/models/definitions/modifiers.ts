import { mergeReversed } from '../../utils/object.ts'
import type { Schema } from '../../types.ts'

export default function modifiers(values: Schema[]) {
  return mergeReversed(values)
}
