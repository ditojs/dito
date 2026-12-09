<template lang="pug">
DitoInput.dito-text(
  :id="componentPath"
  ref="element"
  v-model="inputValue"
  :type="inputTypes[schema.type] ?? schema.type"
  v-bind="attributes"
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
import { computed } from 'vue'
import { fieldProps, useField } from '../composables/useField.ts'
import DitoInputAffixes from '../components/DitoInputAffixes.vue'
import { DitoInput } from '@ditojs/ui/src'

const maskedPassword = '****************'

// The input types of the types that browsers don't know:
const inputTypes: Record<string, string> = {
  creditcard: 'text',
  hostname: 'text',
  domain: 'text'
}

const props = defineProps(fieldProps)
const {
  componentPath,
  value,
  focused,
  attributes,
  inputAffixesProps,
  clear
} = useField(props, { nativeField: true, textField: true })

const inputValue = computed({
  get() {
    return (
      props.schema.type === 'password' &&
      value.value === undefined &&
      !focused.value
    )
      ? maskedPassword
      : value.value
  },

  set(inputValue) {
    value.value = inputValue
  }
})
</script>
