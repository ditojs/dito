<template lang="pug">
input.dito-text.dito-input(
  :id="componentPath"
  ref="element"
  :name="schema.name"
  type="text"
  :value="value"
  :disabled="disabled"
  :readonly="true"
  :class="{ 'dito-input--has-errors': !!errorsElementId }"
)
</template>

<script setup lang="ts">
import { fieldProps, useField } from '../composables/useField.ts'

const props = defineProps(fieldProps)
const { componentPath, value, disabled } = useField(props)
</script>
