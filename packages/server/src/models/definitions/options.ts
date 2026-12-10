import { mergeReversed } from '../../utils/object.ts'
import type { Schema } from '../../types.ts'

export default function options(values: Schema[]) {
  return mergeReversed(values)
}
