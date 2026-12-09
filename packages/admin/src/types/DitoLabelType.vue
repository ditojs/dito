<template lang="pug">
DitoLabel.dito-label-component(
  ref="element"
  :label="value"
  :context="context"
)
</template>

<script setup lang="ts">
import { fieldProps, useField } from '../composables/useField.ts'

const props = defineProps(fieldProps)
const { value, context } = useField(props)
</script>

<style lang="scss">
.dito-label-component {
  display: flex;
  height: 2em;
}
</style>
