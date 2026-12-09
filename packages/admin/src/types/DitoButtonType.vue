<template lang="pug">
DitoButton(
  :id="componentPath"
  ref="element"
  :type="schema.type"
  :verb="verbs[schema.name]"
  :text="text"
  :title="text"
  :aria-busy="isRunning"
  :class="{ 'dito-button--primary': isPrimary }"
  v-bind="attributes"
)
  template(#prefix)
    DitoAffixes(
      v-if="prefixes.length > 0"
      :items="prefixes"
      position="prefix"
      :disabled="disabled"
      :parentContext="context"
    )
  template(#suffix)
    DitoAffixes(
      v-if="suffixes.length > 0"
      :items="suffixes"
      position="suffix"
      :disabled="disabled"
      :parentContext="context"
    )
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { fieldProps, useField } from '../composables/useField.ts'
import { getVerbs } from '../utils/services.ts'
import DitoAffixes from '../components/DitoAffixes.vue'
import { DitoButton } from '@ditojs/ui/src'
import { asArray } from '@ditojs/utils'
import type { DataContext } from '../utils/DataContext.ts'
import type { SubmitOptions } from '../utils/ResourceContext.ts'

const props = defineProps(fieldProps)
const isRunning = ref(false)
const field = useField(props, {
  getEvents: ({ onFocus, onBlur }) => ({ onFocus, onBlur, onClick })
})
const {
  context,
  services,
  componentPath,
  disabled,
  attributes,
  getSchemaValue,
  emitEvent
} = field
props.field.addMembers({
  // Handlers can end it early, like before opening a dialog:
  get isRunning() {
    return isRunning.value
  },

  set isRunning(value) {
    isRunning.value = value
  },

  // Buttons of sources submit through them, the others to their form,
  // which applies or saves its data:
  get submit() {
    const { sourceContext, dataContext } = services
    // Sources ignore the options:
    const target = (sourceContext ?? dataContext) as DataContext | null
    return target?.submit
      ? (options?: SubmitOptions) => target.submit!(button, options)
      : null
  }
})
const closeForm = computed(() =>
  getSchemaValue('closeForm', { type: Boolean, default: false })
)
// The button that forms and sources submit through, see `SubmitButton`:
const button = {
  get schema() {
    return props.schema
  },

  get closeForm() {
    return closeForm.value
  },

  context,
  createContext: field.createContext,
  getSchemaValue,
  emitEvent
}

async function onClick() {
  // Run once at a time. The button stays enabled, as `disabled` reflects
  // the state of the schema:
  if (!isRunning.value) {
    isRunning.value = true
    try {
      const res = await emitEvent('click', { bubble: true })
      // Have buttons that define resources submit by default:
      if (
        res === undefined && // Meaning: don't prevent default.
        props.schema.resource != null
      ) {
        await services.submit?.()
      }
    } catch (error: any) {
      // Aborted requests, e.g. cancelled confirmations, end quietly:
      if (error?.name !== 'AbortError') {
        const context = field.createContext({ error })
        const res = await emitEvent('error', { context })
        if (res === undefined && !context.wasNotified) {
          services.adminContext.notify({ type: 'error', text: error })
        }
      }
    } finally {
      isRunning.value = false
    }
  }
}

const verbs = computed(() => getVerbs(services))
const text = computed(() => getSchemaValue('text', { type: String }))
const isPrimary = computed(() =>
  getSchemaValue('primary', { type: Boolean, default: false })
)
const prefixes = computed(() => asArray(props.schema.prefix))
const suffixes = computed(() => asArray(props.schema.suffix))
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-button {
  $self: &;

  &__text {
    @include ellipsis;
  }
}
</style>
