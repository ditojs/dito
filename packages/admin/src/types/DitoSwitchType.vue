<template lang="pug">
//- Pass the label as `aria-label`, as reka-ui reads its text only once:
DitoSwitch.dito-switch(
  :id="componentPath"
  ref="element"
  v-model="value"
  :labels="schema.labels"
  :aria-label="labelText"
  v-bind="attributes"
)
</template>

<script setup lang="ts">
import { fieldProps, useField } from '../composables/useField.ts'
import { DitoSwitch } from '@ditojs/ui/src'

const props = defineProps(fieldProps)
// reka-ui's switch emits no native change events:
const { componentPath, value, labelText, attributes } = useField(props, {
  getEvents: ({ onFocus, onBlur, onChange }) => ({
    onFocus,
    onBlur,
    'onUpdate:modelValue': onChange
  })
})
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-switch {
  &__label {
    font-size: $font-size-small;
  }
}
</style>
