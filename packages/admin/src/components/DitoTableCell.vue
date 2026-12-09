<template lang="pug">
td(
  :class="cell.class"
  :style="cell.style"
)
  component(
    v-if="cell.component"
    :is="cell.component"
    :schema="cell"
    :context="cellContext"
    :modelValue="data[cell.name]"
  )
  span(
    v-else
    v-html="cellHtml"
  )
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { escapeHtml } from '@ditojs/utils'
import {
  useServices,
  useSchemaContext
} from '../composables/useSchemaContext.ts'
import { appendDataPath } from '../utils/data.ts'
import { getHtml } from '../utils/html.ts'
import { getItemDisplayValue } from '../utils/schema/data.ts'
import type { Data, Schema } from '../utils/types.ts'

const props = withDefaults(
  defineProps<{
    // A column or tree property, whose `name` is the key of its value:
    cell: Schema
    // The list or tree that holds the item:
    schema: Schema
    dataPath: string
    data: Data
    store: Record<string, any>
    nested?: boolean
    disabled?: boolean
  }>(),
  {
    nested: true
  }
)

const services = useServices()
const { createContext } = useSchemaContext(props, { services })
const cellContext = computed(() => {
  const { name } = props.cell
  return createContext({
    name,
    value: props.data[name],
    dataPath: appendDataPath(props.dataPath, name),
    nested: true
  })
})

const cellHtml = computed(() => {
  const { name, render } = props.cell
  return render
    ? getHtml(render(cellContext.value))
    : escapeHtml(
        getItemDisplayValue(props.schema, props.data, name, {
          services,
          dataPath: props.dataPath,
          context: cellContext.value
        })
      )
})
</script>
