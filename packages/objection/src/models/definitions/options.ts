import { mergeReversed } from '../../utils/object.ts'
import type { PlainObject } from '../../types.ts'

export default function options(values: PlainObject[]) {
  return mergeReversed(values)
}
