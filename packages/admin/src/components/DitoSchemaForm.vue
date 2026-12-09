<template lang="pug">
//- Attributes of the component around it, e.g. its `schema`, don't reach
//- the form, only its class and style:
DitoSchema(
  :class="$attrs.class"
  :style="$attrs.style"
  :schema="form.dataContext.schema"
  :data="form.dataContext.data"
  :store="form.store"
  :padding="form.isPageForm ? 'root' : 'nested'"
  :scrollable="form.isPageForm"
  generateLabels
  @keydown.enter="onEnter"
)
  //- The layout of the component's fields:
  template(
    v-if="$slots.default"
    #default
  )
    slot
  template(#buttons)
    //- The buttons submit the form, not the `<form>` of dialogs around it:
    DitoButtons.dito-buttons--round.dito-buttons--large.dito-buttons--main(
      :class="{ 'dito-buttons--sticky': form.isPageForm }"
      :buttons="form.buttonSchemas.value"
      :data="form.dataContext.data"
      @click="preventSubmit"
    )
</template>

<script setup lang="ts">
import { inject } from 'vue'
import { schemaFormKey } from '../utils/keys.ts'

// Render the form of `useDitoForm()` in the component that set it up, with its
// fields, or with the layout of its default slot, and its buttons:
defineOptions({ inheritAttrs: false })

const form = inject(schemaFormKey, null)
if (!form) {
  throw new Error(
    'Unable to render `DitoSchemaForm` without `useDitoForm()`.'
  )
}

// Forms that aren't modal don't submit on Enter in inputs, and neither do the
// `<form>` elements of dialogs around them:
const onEnter = (event: KeyboardEvent) => {
  if (event.target instanceof HTMLInputElement) {
    event.preventDefault()
    event.stopPropagation()
  }
}

const preventSubmit = (event: MouseEvent) => {
  if ((event.target as Element).closest('[type="submit"]')) {
    event.preventDefault()
  }
}
</script>
