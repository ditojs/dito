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

<script lang="ts">
// vue-tsc only emits the docs of components from a normal `<script>`:
/**
 * Renders the form of {@link useDitoForm} of the component that it's in, with
 * its buttons. Its default slot lays out the form's fields, placing them with
 * {@link DitoSchemaField} and {@link DitoPane}.
 */
export default { inheritAttrs: false }
</script>

<script setup lang="ts">
import { inject } from 'vue'
import { schemaFormKey } from '../utils/keys.ts'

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
