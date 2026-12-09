<template lang="pug">
.dito-input(
  :class="classes"
  @mousedown="onMouseDown"
)
  slot(name="prefix")
  input(
    :id="id"
    ref="input"
    v-model="currentValue"
    :type="type"
    :name="name"
    :title="title"
    :disabled="disabled"
    :readonly="readonly"
    :autofocus="autofocus"
    :placeholder="placeholder"
    :autocomplete="autocomplete"
    :aria-label="title"
    :size.attr="size"
    v-bind="attributes"
    @mousedown="onMouseDown"
  )
  slot(name="suffix")
</template>

<script setup lang="ts">
import { computed, ref, useAttrs, useTemplateRef, watch } from 'vue'
import { hasErrors } from '../utils/element.js'

defineOptions({ inheritAttrs: false })

const {
  modelValue = null,
  type = 'text',
  disabled = false,
  readonly = false,
  focused = false,
  autocomplete = 'off'
} = defineProps<{
  modelValue?: string | number | null
  type?: string
  id?: string
  name?: string
  title?: string
  disabled?: boolean
  readonly?: boolean
  autofocus?: boolean
  focused?: boolean
  placeholder?: string
  autocomplete?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string | number | null]
}>()

const attrs = useAttrs()
const input = useTemplateRef<HTMLInputElement>('input')
const currentValue = ref(modelValue)

const classes = computed(() => [
  attrs.class,
  {
    'dito-input--focus': focused,
    'dito-input--has-errors': hasErrors(attrs),
    'dito-input--disabled': disabled,
    'dito-input--readonly': readonly
  }
])

const attributes = computed(() => {
  // `size` is bound separately, see the `size` computed property.
  const { class: _class, size: _size, ...attributes } = attrs
  return attributes
})

const size = computed(() => {
  // Unless a size is provided, fit the longest of the min & max settings.
  // Bound as an attribute, as Vue sets a missing `size` property to `0`,
  // which throws:
  const size = attrs.size as string | number | undefined
  const { min, max } = attrs
  const getLength = (value: unknown) => (value != null ? `${value}`.length : 0)
  return size || Math.max(getLength(min), getLength(max)) || undefined
})

watch(
  () => modelValue,
  value => {
    currentValue.value = value
  }
)

watch(currentValue, currentValue => {
  if (currentValue !== modelValue) {
    emit('update:modelValue', currentValue)
  }
})

function focus() {
  input.value!.focus()
}

function blur() {
  input.value!.blur()
}

function onMouseDown(event: MouseEvent) {
  if (event.target === input.value) {
    // When directly clicking the input, do not propagate the event and
    // avoid `preventDefault()` below, to keep supporting selection.
    event.stopPropagation()
  } else {
    // When clicking outside the input, e.g. on affixes, bring the focus
    // back to the input.
    if (!disabled && !readonly) {
      focus()
      event.preventDefault()
    }
  }
}

defineExpose({ focus, blur })
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-input {
  display: inline-flex;
  align-items: center;
  // Space the affixes from the text:
  gap: $input-padding-hor;

  @extend %input;

  &--has-errors {
    @extend %input--has-errors;
  }

  &--disabled {
    @extend %field--disabled;
  }

  &--readonly {
    @extend %field--readonly;
  }

  input {
    // Inherit all styling from .dito-input
    all: inherit;
    flex: 1;
    min-width: 0;
    display: inline-block;
    border: 0;
    margin: 0;
    padding: 0;
  }
}
</style>
