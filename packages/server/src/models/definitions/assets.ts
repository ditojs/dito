import { mergeReversedOrNull } from '../../utils/object.ts'
import type { Schema } from '../../types.ts'

export default function assets(values: Schema[]) {
  return mergeReversedOrNull(values)
}
