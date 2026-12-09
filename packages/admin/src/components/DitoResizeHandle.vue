<template lang="pug">
//- Resize the height of an element by dragging, or with the arrow keys:
.dito-resize(
  tabindex="0"
  role="separator"
  aria-orientation="horizontal"
  aria-label="Resize"
  @pointerdown.stop.prevent="onPointerDown"
  @keydown="onKeyDown"
)
</template>

<script setup lang="ts">
import { startDragResize, resizeByArrowKey } from '../utils/dragResize.ts'

const { getElement } = defineProps<{
  // Measure the element at the start of each resize:
  getElement: () => Element
}>()

const emit = defineEmits<{
  resize: [height: number]
}>()

const getResizeOptions = () => ({
  element: getElement(),
  onResize: (height: number) => emit('resize', height)
})

function onPointerDown(event: PointerEvent) {
  startDragResize(event, getResizeOptions())
}

function onKeyDown(event: KeyboardEvent) {
  resizeByArrowKey(event, getResizeOptions())
}
</script>
