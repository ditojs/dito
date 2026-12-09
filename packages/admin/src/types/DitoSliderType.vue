<template lang="pug">
.dito-slider(
  :class=`{
    'dito-slider--has-errors': !!errorsElementId,
    'dito-slider--disabled': disabled
  }`
)
  input.dito-range(
    :id="componentPath"
    ref="element"
    v-model="inputValue"
    type="range"
    v-bind="attributes"
    :min="settings.minimum"
    :max="settings.maximum"
    :step="stepValue"
  )
  //- The range input holds the name and label, don't submit the number twice:
  DitoInput.dito-number(
    v-if="input"
    v-model="inputValue"
    type="number"
    v-bind="attributes"
    :name="undefined"
    :aria-label="`${labelText || labelize(schema.name)} Value`"
    :min="settings.minimum"
    :max="settings.maximum"
    :step="stepValue"
  )
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { labelize } from '@ditojs/utils'
import { fieldProps, useField } from '../composables/useField.ts'
import { useNumber } from '../composables/useNumber.ts'
import { DitoInput } from '@ditojs/ui/src'

const props = defineProps(fieldProps)
const field = useField(props, { nativeField: true })
const { componentPath, disabled, labelText, attributes, getSchemaValue } = field
const { settings, stepValue, inputValue } = useNumber(props, field)
const input = computed(() =>
  getSchemaValue('input', { type: Boolean, default: true })
)
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-slider {
  @extend %input;

  display: flex;

  &--has-errors {
    @extend %input--has-errors;
  }

  &--disabled {
    @extend %field--disabled;
  }

  .dito-range {
    flex: auto;
    height: calc(1em * var(--line-height));
  }

  .dito-number {
    border: 0;
    padding: 0;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
}
</style>
