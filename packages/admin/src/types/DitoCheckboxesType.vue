<template lang="pug">
DitoOptionList.dito-checkboxes(
  :id="componentPath"
  role="group"
  :aria-label="labelText"
  :options="options"
  :isGrouped="isGrouped"
  :layout="schema.layout"
)
  template(#option="{ option, isFirstOption }")
    label
      .dito-checkbox
        input(
          :ref="isFirstOption ? 'element' : undefined"
          v-model="checkedValues"
          type="checkbox"
          :value="getValueForOption(option)"
          v-bind="attributes"
        )
        span {{ getLabelForOption(option) }}
    DitoOptionsEditButtons(
      v-if="editable"
      :schema="schema"
      :dataPath="dataPath"
      :data="data"
      :store="store"
      :optionValue="getValueForOption(option)"
    )
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { fieldProps, useField } from '../composables/useField.ts'
import { useOptions } from '../composables/useOptions.ts'
import DitoOptionList from '../components/DitoOptionList.vue'
import DitoOptionsEditButtons from '../components/DitoOptionsEditButtons.vue'

const props = defineProps(fieldProps)
const field = useField(props, { nativeField: true })
const { componentPath, labelText, attributes } = field
const {
  options,
  isGrouped,
  multiple,
  editable,
  selectedValue,
  getValueForOption,
  getLabelForOption
} = useOptions(props, field)

// An array for the `v-model` of checkboxes, also with `multiple: false`:
const checkedValues = computed({
  get() {
    const selected = selectedValue.value
    return multiple.value
      ? (selected || []).filter((value: unknown) => value != null)
      : selected != null
        ? [selected]
        : []
  },

  set(values) {
    // Uncheck the checked one, as the `v-model` appends checked values:
    selectedValue.value = multiple.value
      ? values
      : (values.at(-1) ?? null)
  }
})
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-checkboxes {
  label {
    @extend %input--borderless;
  }

  input {
    margin-right: $form-spacing;
  }
}
</style>
