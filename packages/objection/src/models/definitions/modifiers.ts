import { mergeReversed } from '../../utils/object.ts'
import type { PlainObject } from '../../types.ts'

export default function modifiers(values: PlainObject[]) {
  return mergeReversed(values)
}
