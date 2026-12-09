<template lang="pug">
DitoButton.dito-create-button(
  v-if="creatableForm"
  :type="isInlinedSource ? 'button' : 'submit'"
  :verb="verb"
  :subject="formLabel"
  :text="text"
  :disabled="disabled || isDisabled(creatableForm)"
  @click="createItem(creatableForm)"
)
DitoMenuButton.dito-create-button(
  v-else-if="hasCreatableForms"
  :items="menuItems"
  align="end"
  cover
  :disabled="disabled"
  :verb="verb"
  :text="text"
  @select="onSelectMenuItem"
)
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { DitoButton, DitoMenuButton } from '@ditojs/ui/src'
import { useSchemaContext } from '../composables/useSchemaContext.ts'
import { useSchemaValue } from '../composables/useSchemaValue.ts'
import { isInlined } from '../utils/schema/structure.ts'
import { getCreatableForms } from '../utils/schema/data.ts'
import type { Data, Schema } from '../utils/types.ts'

const props = withDefaults(
  defineProps<{
    // The source that creates the item, also when inserting at `insertIndex`:
    schema: Schema
    // The next five props are there for the `context` of the callbacks:
    dataPath: string
    data?: Data | null
    itemDataPath?: string | null
    store: Record<string, any>
    nested?: boolean
    path?: string | null
    verb: string
    text?: string | null
    disabled: boolean
    insertIndex?: number | null
  }>(),
  {
    data: null,
    itemDataPath: null,
    path: null,
    text: null,
    insertIndex: null
  }
)

const router = useRouter()
const { context, services } = useSchemaContext(props)
const { getSchemaValue, getLabelText } = useSchemaValue(context)
const creatableForms = computed(() => getCreatableForms(props.schema, context))
const creatableForm = computed(() => {
  const forms = creatableForms.value
  return (Object.keys(forms).length === 1 && forms.default) || null
})
const isInlinedSource = computed(() => isInlined(props.schema))

const isDisabled = (form: Schema) =>
  getSchemaValue('disabled', {
    schema: form,
    type: Boolean,
    default: false
  })

const createItem = (form: Schema, type: string | null = null) => {
  if (isDisabled(form)) {
    throw new Error('Not allowed to create item for given form')
  } else if (isInlinedSource.value) {
    services.sourceContext!.createItem(form, type, props.insertIndex)
  } else {
    const creatable = getSchemaValue('creatable')
    const query = {
      ...(type && { type }),
      ...creatable?.query?.(context)
    }
    router.push({ path: props.path!, query })
  }
}

const hasCreatableForms = computed(
  () => Object.keys(creatableForms.value).length > 0
)

const menuItems = computed(() =>
  Object.entries(creatableForms.value).map(([type, form]) => ({
    value: type,
    label: getLabelText(form),
    disabled: isDisabled(form)
  }))
)

// Only use labels declared on the form, not ones derived from its name.
const formLabel = computed(() => {
  const form = creatableForm.value
  return form?.label ? getLabelText(form) : null
})

function onSelectMenuItem({ value: type }: { value: string }) {
  createItem(creatableForms.value[type], type)
}
</script>
