<template lang="pug">
//- Edit the option in the view of `schema.view`. It's never disabled, even if
//- the options component is.
DitoEditButtons.dito-options-edit-buttons(
  :schema="schema"
  :dataPath="dataPath"
  :data="data"
  nested
  :store="store"
  :disabled="false"
  editable
  :editPath="editPath"
)
</template>

<script setup lang="ts">
import { computed, inject } from 'vue'
import DitoEditButtons from './DitoEditButtons.vue'
import { adminContextKey } from '../utils/keys.ts'
import type { Data, Schema } from '../utils/types.ts'

const {
  schema,
  data = null,
  optionValue = null
} = defineProps<{
  schema: Schema
  dataPath: string
  data?: Data | null
  store: Record<string, any>
  optionValue?: any
}>()

const adminContext = inject(adminContextKey)!
const editPath = computed(() =>
  optionValue != null
    ? (adminContext.routeTree?.getViewItemPath(
        schema.view,
        String(optionValue)
      ) ?? null)
    : null
)
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-options-edit-buttons {
  margin-left: $form-spacing-half;
}
</style>
