import { mergeReversedOrNull } from '../../utils/object.ts'
import type { ModelAssets } from '../Model.ts'
import type { PlainObject } from '../../types.ts'

export default function assets(values: PlainObject[]): ModelAssets | null {
  return mergeReversedOrNull(values)
}
