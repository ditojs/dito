<template lang="pug">
textarea.dito-textarea.dito-input(
  :id="componentPath"
  ref="element"
  v-model="value"
  v-bind="attributes"
  :rows="lines"
  :class=`{
    'dito-input--has-errors': !!errorsElementId,
    'dito-textarea--resizable': resizable
  }`
)
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { fieldProps, useField } from '../composables/useField.ts'

const props = defineProps(fieldProps)
const { componentPath, value, attributes, getSchemaValue } = useField(props, {
  nativeField: true,
  textField: true
})
const resizable = computed(() =>
  getSchemaValue('resizable', { type: Boolean, default: false })
)
const lines = computed(() =>
  getSchemaValue('lines', { type: Number, default: 4 })
)
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-textarea {
  display: block;
  resize: none;
  min-height: calc(1em * var(--line-height) + #{2 * $input-padding-ver});

  &--resizable {
    resize: vertical;
  }
}
</style>
