<template lang="pug">
//- The suffix also holds the clear button of clearable components, and their
//- info when they have no label to show it.
DitoAffixes(
  :items="items"
  :position="position"
  mode="input"
  :absolute="absolute"
  :clearable="clearable"
  :hasValue="hasValue"
  :disabled="disabled"
  :inlineInfo="inlineInfo"
  :parentContext="parentContext"
  @clear="$emit('clear')"
)
  template(
    v-if="$slots.append"
    #append
  )
    slot(name="append")
</template>

<script setup lang="ts">
import DitoAffixes from './DitoAffixes.vue'
import type { Context } from '../utils/schema/types.ts'

type Item = Record<string, any>

defineProps<{
  position: 'prefix' | 'suffix'
  items?: string | Item | (string | Item)[] | null
  absolute?: boolean
  disabled?: boolean
  clearable?: boolean
  hasValue?: boolean
  inlineInfo?: string | Item | null
  // For the callbacks of the items:
  parentContext: Context
}>()

defineEmits<{
  clear: []
}>()
</script>
