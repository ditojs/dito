<template lang="pug">
component.dito-button(
  :is="as"
  :type="isNativeButton ? type : null"
  :disabled="isNativeButton ? disabled : null"
  :aria-disabled="isAriaDisabled ? 'true' : null"
  :tabindex="isAriaDisabled ? -1 : null"
  :title="title ?? verbAttributes.title"
  :aria-label="verbAttributes['aria-label']"
  :class=`[
    classes,
    verbAttributes.class,
    {
      'dito-button--affixed': hasAffixes,
      'dito-button--disabled': isAriaDisabled
    }
  ]`
  v-bind="attributes"
  @click.capture="onClickCapture"
)
  template(
    v-if="text || hasAffixes"
  )
    .dito-button__prefix(
      v-if="hasAffixes"
    )
      slot(name="prefix")
    .dito-button__text {{ text || '' }}
      slot
    .dito-button__suffix(
      v-if="hasAffixes"
    )
      slot(name="suffix")
  slot(
    v-else
  )
</template>

<script setup lang="ts">
import { computed, useAttrs, useSlots, type Component } from 'vue'
import { hasSlotContent } from '../utils/vue.ts'
import { getVerbButtonAttributes } from '../utils/button.ts'

// Renders all buttons, so that they're of `type="button"` unless stated
// otherwise and not accidentally submit their forms.
defineOptions({ inheritAttrs: false })

const {
  as = 'button',
  type = 'button',
  text = null,
  title = null,
  disabled = false,
  verb = null,
  subject = null
} = defineProps<{
  // The element or component to render, e.g. 'a' or 'RouterLink' for links
  // styled as buttons, which are disabled through `aria-disabled`.
  as?: string | Component
  type?: string
  text?: string | null
  title?: string | null
  disabled?: boolean
  // The verb that the button performs, e.g. 'delete', which styles it and
  // labels it when it doesn't display text, along with its `subject`.
  verb?: string | null
  subject?: string | null
}>()

const attrs = useAttrs()
const slots = useSlots()

const isNativeButton = computed(() => as === 'button')
const isAriaDisabled = computed(() => disabled && !isNativeButton.value)
const verbAttributes = computed(() =>
  verb ? getVerbButtonAttributes({ verb, subject, text }) : {}
)
const hasAffixes = computed(
  () => hasSlotContent(slots.prefix) || hasSlotContent(slots.suffix)
)
const classes = computed(() => attrs.class)
const attributes = computed(() => {
  const { class: _, ...attributes } = attrs
  return attributes
})

function onClickCapture(event: MouseEvent) {
  // Disabled links don't navigate nor reach the click handlers of their
  // owners, like disabled native buttons. Capture listeners on the target
  // run before all others, e.g. the navigation of `RouterLink`.
  if (isAriaDisabled.value) {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
}
</script>
