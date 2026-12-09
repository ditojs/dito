<template lang="pug">
//- Firefox doesn't start dragging from a <button>, so the handle is an <a>,
//- focusable through `tabindex` for the moves by keyboard.
DitoButton(
  ref="handle"
  as="a"
  role="button"
  :verb="verbs.drag"
  :disabled="disabled"
  :tabindex="disabled ? -1 : 0"
  aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
  @keydown.alt.up.prevent="move(-1)"
  @keydown.alt.down.prevent="move(1)"
)
</template>

<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from 'vue'
import { DitoButton } from '@ditojs/ui/src'
import { useServices } from '../composables/useSchemaContext.ts'
import { getVerbs } from '../utils/services.ts'

const { disabled = false } = defineProps<{
  disabled?: boolean
}>()

const emit = defineEmits<{
  move: [delta: number]
}>()

const services = useServices()
const handle = useTemplateRef<InstanceType<typeof DitoButton>>('handle')
const verbs = computed(() => getVerbs(services))

async function move(delta: number) {
  if (!disabled) {
    emit('move', delta)
    // Moving the item in the DOM loses the focus of the handle:
    await nextTick()
    handle.value!.$el.focus()
  }
}
</script>
