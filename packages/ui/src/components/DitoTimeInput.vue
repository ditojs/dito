<template lang="pug">
.dito-time-input(
  ref="root"
  :class="$attrs.class"
)
  PopoverRoot(
    v-model:open="open"
  )
    //- The popup is placed at the field, not at its button:
    PopoverAnchor(asChild)
      //- The attributes but `class` go to the field, also the other props of
      //- `reka-ui`'s `TimeFieldRoot`:
      TimeFieldRoot.dito-input(
        v-slot="{ segments }"
        v-bind="fieldAttributes"
        :class="inputClasses"
        @update:modelValue="value => $emit('update:modelValue', value ?? null)"
        @focusin="onPartFocus"
        @focusout="onFocusOut"
        @click="onPartFocus"
        @keydown.esc="onEscape"
      )
        slot(name="prefix")
        .dito-date-segments(
          ref="segmentsElement"
          :class=`{
            'dito-date-segments--entered': segments.some(isEnteredSegment)
          }`
        )
          //- Shown instead of the empty parts while the field isn't focused:
          span.dito-date-segments__placeholder(
            v-if="placeholder"
          ) {{ placeholder }}
          TimeFieldInput.dito-date-segments__part(
            v-for="item in segments"
            ref="parts"
            :key="item.part"
            :part="item.part"
            :class="getSegmentClasses(item)"
          ) {{ item.value }}
        PopoverTrigger.dito-time-input__toggle(
          aria-label="Choose time"
          :disabled="disabled || readonly"
        )
          DitoIcon(
            name="clock"
            :disabled="disabled"
          )
        slot(name="suffix")
    //- No portal, so that the styles apply:
    PopoverContent.dito-time-input__popup(
      v-bind="placement"
      align="start"
      :sideOffset="2"
      @open-auto-focus="onOpenAutoFocus"
      @interact-outside="onInteractOutside"
    )
      DitoTimePanel(
        :modelValue="panelValue"
        :granularity="granularity"
        @update:modelValue="value => $emit('update:modelValue', value)"
        @select="focusPart"
      )
</template>

<script setup lang="ts">
import { Time, type CalendarDateTime } from '@internationalized/date'
import { computed, ref, useAttrs, useTemplateRef } from 'vue'
import {
  PopoverAnchor,
  PopoverContent,
  PopoverRoot,
  PopoverTrigger,
  TimeFieldInput,
  TimeFieldRoot,
  type TimeValue
} from 'reka-ui'
import DitoIcon from './DitoIcon.vue'
import DitoTimePanel from './DitoTimePanel.vue'
import {
  findSegment,
  focusSegment,
  getSegmentClasses,
  isEnteredSegment
} from './dateSegments.ts'
import { hasErrors } from '../utils/element.ts'
import { usePopupPlacement } from '../utils/vue.ts'

// A time field with the lists of `DitoTimePanel` in a popup, built on
// reka-ui's `TimeField`.
defineOptions({ inheritAttrs: false })

// The props of `TimeFieldRoot` that the field reads:
const props = withDefaults(
  defineProps<{
    modelValue?: TimeValue | null
    granularity?: 'hour' | 'minute' | 'second'
    hourCycle?: 12 | 24
    locale?: string
    // The value that typing and picking start from without a value:
    defaultPlaceholder?: TimeValue
    disabled?: boolean
    readonly?: boolean
    // Unlike `TimeFieldRoot`'s `placeholder`, the text of empty fields:
    placeholder?: string
  }>(),
  {
    modelValue: null,
    granularity: 'minute',
    locale: 'en-US'
  }
)

defineEmits<{
  'update:modelValue': [value: TimeValue | null]
}>()

const attrs = useAttrs()
const root = useTemplateRef<HTMLElement>('root')
const segmentsElement = useTemplateRef<HTMLElement>('segmentsElement')
const parts = useTemplateRef<InstanceType<typeof TimeFieldInput>[]>('parts')
const placement = usePopupPlacement(() => root.value!)
const open = ref(false)

const inputClasses = computed(() => ({
  'dito-input--has-errors': hasErrors(attrs),
  'dito-input--disabled': props.disabled,
  // The field looks focused while its popup is open:
  'dito-input--focus': open.value
}))

const fieldAttributes = computed(() => {
  const { placeholder: _, ...fieldProps } = props
  const { class: __, ...attributes } = attrs
  return { ...fieldProps, ...attributes }
})

// reka-ui's time values may also be `ZonedDateTime`, which the field doesn't
// receive:
const panelValue = computed(
  () =>
    (props.modelValue ?? props.defaultPlaceholder ?? new Time()) as
      Time | CalendarDateTime
)

// Focusing or clicking a part opens the popup, also after it was closed
// while the part kept the focus:
function onPartFocus(event: Event) {
  if (
    findSegment(parts.value, event.target) &&
    !props.disabled &&
    !props.readonly
  ) {
    open.value = true
  }
}

// Escape closes the open popup only, not also the dialog around it, which would
// see the key once the popup is gone:
function onEscape(event: KeyboardEvent) {
  if (open.value) {
    event.preventDefault()
    open.value = false
  }
}

// reka-ui focuses the popup when it opens. A focused part keeps the focus,
// and the button opens it with the focus in the first part instead:
function onOpenAutoFocus(event: Event) {
  event.preventDefault()
  if (!findSegment(parts.value, document.activeElement)) {
    focus()
  }
}

// Clicks on the field and the focus moving between its parts keep the
// popup open:
function onInteractOutside(event: Event) {
  const target = event.target as HTMLElement
  if (root.value!.contains(target) && !target.closest('button')) {
    event.preventDefault()
  }
}

// Show the start of clipped parts again once the focus leaves the field,
// as inputs do:
function onFocusOut(event: FocusEvent) {
  const field = event.currentTarget as HTMLElement
  if (!field.contains(event.relatedTarget as Node | null)) {
    segmentsElement.value!.scrollLeft = 0
  }
}

// The part that was picked in the panel becomes the focused one:
function focusPart(name: string) {
  focusSegment(parts.value, name)
}

function focus() {
  focusSegment(parts.value)
}

function blur() {
  root.value!.querySelector<HTMLElement>(':focus')?.blur()
}

defineExpose({ focus, blur })
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-time-input {
  .dito-input {
    display: flex;
    min-width: 6em;
  }

  &__toggle {
    @extend %button--plain;

    display: flex;
  }

  &__popup {
    @extend %popup--animated;
  }
}
</style>
