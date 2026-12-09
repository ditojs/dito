<template lang="pug">
.dito-panels(
  v-if="panels.length > 0"
)
  DitoPanel(
    v-for=`{
      schema,
      dataPath,
      componentPath,
      tabName,
      isTabSelected
    } in panels`
    :key="getPanelKey(dataPath, tabName)"
    :schema="schema"
    :dataPath="dataPath"
    :panelComponentPath="componentPath"
    :data="data"
    :store="getChildStore(schema.name)"
    :disabled="schema.disabled ?? disabled"
    :isTabSelected="isTabSelected"
  )
</template>

<script setup lang="ts">
import { useStore } from '../composables/useStore.ts'
import type { PanelEntry } from '../utils/schema/lookup.ts'
import type { Data } from '../utils/types.ts'

const props = defineProps<{
  panels: PanelEntry[]
  data: Data
  store: Record<string, any>
  disabled: boolean
}>()

const { getChildStore } = useStore(props)

// Allow separate tabs to use panels of the same name, by prefixing their
// key with the tab name.
const getPanelKey = (dataPath: string, tabName?: string | null) =>
  tabName ? `${tabName}_${dataPath}` : dataPath
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-panels {
  margin: $content-padding;
  margin-left: $form-spacing;
}
</style>
