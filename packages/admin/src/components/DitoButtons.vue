<template lang="pug">
.dito-buttons(
  v-if="hasButtons || hasSlotContent($slots.default)"
)
  DitoContainer.dito-buttons__container(
    v-for="(buttonSchema, buttonDataPath) in buttonSchemas"
    :key="buttonDataPath"
    :schema="buttonSchema"
    :dataPath="buttonDataPath"
    :data="data"
    :itemDataPath="itemDataPath"
    :nested="nested"
    :store="getChildStore(buttonSchema.name)"
    :disabled="disabled"
  )
  //- The buttons of the slot take no containers, as they hold no fields:
  slot
</template>

<script setup lang="ts">
import { computed, provide } from 'vue'
import { hasSlotContent } from '@ditojs/ui/src'
import SchemaContext from '../SchemaContext.ts'
import { useServices } from '../composables/useSchemaContext.ts'
import { useStore } from '../composables/useStore.ts'
import {
  continueComponentNode,
  useComponentPath
} from '../composables/useComponentPath.ts'
import { appendDataPath } from '../utils/data.ts'
import { shouldRenderSchema } from '../utils/schema/value.ts'
import { getRootData } from '../utils/services.ts'
import { panelTabKey } from '../utils/keys.ts'
import type { Data, Schema } from '../utils/types.ts'

const props = withDefaults(
  defineProps<{
    buttons?: Record<string, Schema> | null
    dataPath?: string
    data?: Data | null
    // The data path of `data`, e.g. of the item that holds the list of list
    // buttons:
    itemDataPath?: string
    store?: Record<string, any>
    nested?: boolean
    disabled?: boolean
    buttonsName?: string
  }>(),
  {
    buttons: null,
    dataPath: '',
    data: null,
    itemDataPath: props => props.dataPath!,
    store: () => ({}),
    nested: true,
    buttonsName: 'buttons'
  }
)

// Buttons don't belong to the tab of a pane:
provide(panelTabKey, null)
// Add the group name, so buttons don't share their component paths with
// components of the same name, like a `publish` button and field:
useComponentPath(
  () => props.dataPath,
  parent =>
    continueComponentNode(parent, props.dataPath).getNode(
      `$${props.buttonsName}`
    )
)
const services = useServices()

// Evaluate the `if` of each button with its own context, as rendered:
const shouldRenderButton = (schema: Schema, dataPath: string) =>
  shouldRenderSchema(
    schema,
    SchemaContext.createForSchema(services, {
      schema,
      name: schema.name,
      nested: props.nested,
      data: props.data,
      dataPath,
      itemDataPath: props.itemDataPath,
      rootData: getRootData(services)
    })
  )

// The rendered buttons by their data paths:
const buttonSchemas = computed(() =>
  Object.fromEntries(
    Object.values(props.buttons ?? {})
      .map((button): [string, Schema] => [
        appendDataPath(props.dataPath, button.name),
        button
      ])
      .filter(([dataPath, button]) => shouldRenderButton(button, dataPath))
  )
)

const { getChildStore } = useStore(props)
// Without buttons to show, the buttons take no space, e.g. in dialogs:
const hasButtons = computed(() => Object.keys(buttonSchemas.value).length > 0)
</script>

<style lang="scss">
.dito-buttons {
  // The containers of the buttons don't add padding around them.
  --container-padding: 0px;
  --container-padding-top: initial;
}
</style>
