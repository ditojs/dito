<template lang="pug">
.dito-checkbox
  input(
    :id="componentPath"
    ref="element"
    v-model="value"
    type="checkbox"
    v-bind="attributes"
  )
</template>

<script setup lang="ts">
import { fieldProps, useField } from '../composables/useField.ts'

const props = defineProps(fieldProps)
const { componentPath, value, attributes } = useField(props, {
  nativeField: true
})
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-checkbox {
  @extend %input--borderless;
}
</style>
