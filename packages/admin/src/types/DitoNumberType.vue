<template lang="pug">
DitoInput.dito-number(
  :id="componentPath"
  ref="element"
  v-model="inputValue"
  type="number"
  v-bind="attributes"
  :min="settings.minimum"
  :max="settings.maximum"
  :step="stepValue"
)
  template(#prefix)
    DitoInputAffixes(
      v-if="inputAffixesProps.hasPrefix"
      position="prefix"
      v-bind="inputAffixesProps.prefix"
    )
  template(#suffix)
    DitoInputAffixes(
      v-if="inputAffixesProps.hasSuffix"
      position="suffix"
      v-bind="inputAffixesProps.suffix"
      @clear="clear"
    )
</template>

<script setup lang="ts">
import { fieldProps, useField } from '../composables/useField.ts'
import { useNumber } from '../composables/useNumber.ts'
import DitoInputAffixes from '../components/DitoInputAffixes.vue'
import { DitoInput } from '@ditojs/ui/src'

const props = defineProps(fieldProps)
const field = useField(props, { nativeField: true, textField: true })
const { componentPath, attributes, inputAffixesProps, clear } = field
const { settings, stepValue, inputValue } = useNumber(props, field)
</script>

<style lang="scss">
// Only show spin buttons if the number component defines a step size.
.dito-number input[type='number']:not([step]) {
  &::-webkit-inner-spin-button,
  &::-webkit-outer-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }
}
</style>
