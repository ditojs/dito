import { mergeReversedOrNull } from '../../utils/object.ts'
import type { PlainObject } from '../../types.ts'

export default function assets(values: PlainObject[]) {
  return mergeReversedOrNull(values)
}
