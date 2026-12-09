<template lang="pug">
PopoverRoot(
  v-model:open="open"
)
  //- Hovering opens the popup too, after a delay:
  PopoverTrigger.dito-info(
    ref="trigger"
    :aria-label="label ? `Info: ${label}` : 'Info'"
    @pointerenter="onPointerEnter"
    @pointerleave="onPointerLeave"
  )
  //- In the pane, outside of the buttons and labels around the info:
  PopoverPortal(
    :to="pane"
    :disabled="!pane"
  )
    PopoverContent.dito-info__popup(
      v-bind="placement"
      side="top"
      :sideOffset="2"
      :collisionPadding="8"
      @open-auto-focus="onOpenAutoFocus"
      @close-auto-focus="onCloseAutoFocus"
      @pointerenter="onPointerEnter"
      @pointerleave="onPointerLeave"
    )
      .dito-info__content(
        v-html="html"
      )
      PopoverArrow.dito-info__arrow(
        :width="16"
        :height="8"
      )
</template>

<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, useTemplateRef } from 'vue'
import {
  PopoverArrow,
  PopoverContent,
  PopoverPortal,
  PopoverRoot,
  PopoverTrigger
} from 'reka-ui'
import { usePopupPlacement } from '@ditojs/ui/src'
import { getHtml } from '../utils/html.ts'

// An info button that shows `info` in a popup.
const { info } = defineProps<{
  // Text or `html`:
  info: string | Record<string, any>
  // The text of the label that the info is about, to name the button:
  label?: string | null
}>()

const trigger = useTemplateRef<InstanceType<typeof PopoverTrigger>>('trigger')
const pane = shallowRef<HTMLElement>()
const placement = usePopupPlacement(() => trigger.value!.$el)
onMounted(() => {
  pane.value = trigger.value!.$el.closest('.dito-pane')
})

const open = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
// Whether hovering opened the popup, so that it leaves the focus alone:
let hovered = false
// Open and close after a delay, so that the pointer can pass over the info
// and move from it to the popup:
const setOpenLater = (value: boolean) => {
  clearTimeout(timer)
  timer = setTimeout(() => {
    if (value && !open.value) {
      hovered = true
    }
    open.value = value
  }, 250)
}

const html = computed(() => getHtml(info))

// A mouse that passes over the info doesn't take the focus away from the
// field that the user types in:
function onOpenAutoFocus(event: Event) {
  if (hovered) {
    event.preventDefault()
  }
}

function onCloseAutoFocus(event: Event) {
  if (hovered) {
    event.preventDefault()
    hovered = false
  }
}

// Only mice hover. Touches and keys toggle the popup with clicks:
function onPointerEnter(event: PointerEvent) {
  if (event.pointerType === 'mouse') {
    setOpenLater(true)
  }
}

function onPointerLeave(event: PointerEvent) {
  if (event.pointerType === 'mouse') {
    setOpenLater(false)
  }
}
</script>
