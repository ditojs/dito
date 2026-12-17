import { mergeAsReversedArrays } from '../../utils/object.ts'
import type { ListenerFn } from 'eventemitter2'
import type { OrArrayOf } from '../../types.ts'

export default function hooks(values: Record<string, OrArrayOf<ListenerFn>>[]) {
  // Use `mergeAsReversedArrays()` so that for each event there is an array
  // of hooks in sequence from base class to sub class, so that the hooks
  // from the base class are run first by `_emitStaticHook()`.
  return mergeAsReversedArrays(values)
}
