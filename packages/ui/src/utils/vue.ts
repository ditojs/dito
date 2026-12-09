import {
  markRaw,
  onMounted,
  shallowReactive,
  useSlots,
  Comment,
  type Raw,
  type Slot,
  type VNode
} from 'vue'
import { isString, asArray } from '@ditojs/utils'
import { getScrollContainer } from './element.ts'

export function hasVNodeContent(
  vnode: VNode | VNode[] | null | undefined
): boolean | null | undefined {
  return vnode && asArray(vnode).some(vnode => vnode.type !== Comment)
}

export function hasSlotContent(
  slot: string | Slot | undefined,
  props: Record<string, any> = {}
): boolean | null | undefined {
  slot = isString(slot) ? useSlots()[slot] : slot
  return hasVNodeContent(slot?.(props))
}

export function raw<T>(value: T): Raw<{ value: T }> {
  return markRaw({ value })
}

// The props of reka-ui's popup contents that place them: fixed, so that
// scrolling panels don't clip them, and inside the closest container that
// scrolls around the element that `getElement()` returns once mounted:
export function usePopupPlacement(getElement: () => Element) {
  const placement = shallowReactive({
    positionStrategy: 'fixed' as const,
    collisionBoundary: null as HTMLElement | null
  })
  onMounted(() => {
    placement.collisionBoundary = getScrollContainer(getElement())
  })
  return placement
}
