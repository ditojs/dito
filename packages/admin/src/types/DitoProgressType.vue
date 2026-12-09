<template lang="pug">
DitoProgress(
  :id="componentPath"
  ref="element"
  :value="progressValue"
  :min="settings.minimum"
  :max="settings.maximum"
  v-bind="attributes"
)
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { fieldProps, useField } from '../composables/useField.ts'
import { useNumber } from '../composables/useNumber.ts'
import { DitoProgress } from '@ditojs/ui/src'

const props = defineProps(fieldProps)
const field = useField(props)
const { componentPath, attributes } = field
const { settings } = useNumber(props, field)

const progressValue = computed(() => {
  const { minimum = 0, step } = settings.value
  // Show empty values as an empty bar, not as an indeterminate one:
  const value = field.value.value ?? minimum
  // Round to the steps from the start of the range:
  return step
    ? minimum + Math.round((value - minimum) / step) * step
    : value
})
</script>
