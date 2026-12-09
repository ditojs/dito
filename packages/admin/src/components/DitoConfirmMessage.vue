<template lang="pug">
p.dito-confirm-message(
  v-html="modelValue"
)
</template>

<script setup lang="ts">
import type { Context } from '../utils/schema/types.ts'
import type { Schema } from '../utils/types.ts'

// The HTML message of `confirm()`, `prompt()` and `alert()` dialogs, as a
// `{ type: 'component' }` schema.
defineProps<{
  schema: Schema
  context: Context
  modelValue: string
}>()

defineEmits<{
  'update:modelValue': [value: string]
  'change': [value: string]
}>()
</script>

<style lang="scss">
.dito-confirm-message {
  margin: 0;
  // Keep the line breaks of plain text, like the browser's native dialogs:
  white-space: pre-line;
}
</style>
