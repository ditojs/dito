<template lang="pug">
.dito-date(
  @focusin="onFocusIn"
  @focusout="onFocusOut"
)
  component(
    :is="pickerComponent"
    ref="element"
    v-model="dateValue"
    v-bind="pickerProps"
    @update:open="onUpdateOpen"
  )
    template(#prefix)
      DitoInputAffixes(
        v-if="inputAffixesProps.hasPrefix"
        position="prefix"
        v-bind="inputAffixesProps.prefix"
        absolute
      )
    template(#suffix)
      DitoInputAffixes(
        v-if="inputAffixesProps.hasSuffix"
        position="suffix"
        v-bind="inputAffixesProps.suffix"
        absolute
        @clear="onClear"
      )
</template>

<script setup lang="ts">
import { computed, onMounted, type Component } from 'vue'
import { getFormats } from './traits.ts'
import { fieldProps, useField } from '../composables/useField.ts'
import DitoInputAffixes from '../components/DitoInputAffixes.vue'
import { DitoDatePicker, DitoTimeInput } from '@ditojs/ui/src'
import {
  fromDate,
  getLocalTimeZone,
  toCalendarDate,
  toCalendarDateTime,
  today
} from '@internationalized/date'
import { convertToDate } from '../utils/date.ts'
import { createChangeOnceEdited } from '../utils/changeOnceEdited.ts'
import { isDate } from '@ditojs/utils'

const props = defineProps(fieldProps)
// Text fields keep `readonly` fields focusable instead of disabling them:
const field = useField(props, { nativeField: true, textField: true })
const {
  services,
  context,
  componentPath,
  value,
  attributes,
  inputAffixesProps
} = field
// Edits emit `change` when the focus leaves the field, and when the
// calendar closes, as picking a day keeps the focus in the field:
let open = false
const changeOnceEdited = createChangeOnceEdited({
  isEditing: () => open,
  emitChange: () => field.onChange()
})
// reka-ui's fields have no element that the `autofocus` attribute focuses:
onMounted(() => {
  if (field.autofocus.value) {
    field.element.value.focus()
  }
})

const pickerComponent = computed<Component>(() =>
  props.schema.type === 'time' ? DitoTimeInput : DitoDatePicker
)

// The parts of the time and `hour12` come from the time format:
const pickerProps = computed(() => {
  const { time } = getFormats(props.schema, context)
  const isTime = props.schema.type === 'time'
  const { title, ...attrs } = attributes.value
  return {
    // reka-ui gives the id to a hidden input, so the label focuses it:
    'id': componentPath.value,
    'locale': services.adminContext.api.locale,
    'granularity': !time
      ? 'day'
      : time.second
        ? 'second'
        : time.minute
          ? 'minute'
          : 'hour',
    'hourCycle': time?.hour12 != null ? (time.hour12 ? 12 : 24) : undefined,
    // Typing a time without a value keeps today's date:
    'defaultPlaceholder': isTime
      ? toCalendarDateTime(today(getLocalTimeZone()))
      : undefined,
    'placeholder': attrs.placeholder,
    'disabled': attrs.disabled,
    'readonly': attrs.readonly,
    'aria-label': title,
    'aria-labelledby': attrs['aria-labelledby'],
    'aria-invalid': attrs['aria-invalid'],
    'aria-describedby': attrs['aria-describedby']
  }
})

// The fields edit dates of `@internationalized/date` in the local time
// zone. Strings written by code stay in the data until the user edits
// them:
const dateValue = computed({
  get: () => {
    const date = convertToDate(value.value)
    return isDate(date) ? toDateValue(date, props.schema.type) : null
  },
  set(dateValue) {
    value.value = dateValue?.toDate(getLocalTimeZone()) ?? null
    changeOnceEdited.markEdited()
  }
})

function onUpdateOpen(isOpen: boolean) {
  open = isOpen
  changeOnceEdited.emitIfDone()
}

function onClear() {
  // Clearing blurs the field and emits its own change:
  changeOnceEdited.reset()
  field.clear()
}

// The field is focused while one of its parts or its popup is:
function onFocusIn(event: FocusEvent) {
  if (
    !(event.currentTarget as HTMLElement).contains(
      event.relatedTarget as Node | null
    )
  ) {
    field.onFocus()
  }
}

function onFocusOut(event: FocusEvent) {
  if (
    !(event.currentTarget as HTMLElement).contains(
      event.relatedTarget as Node | null
    )
  ) {
    changeOnceEdited.emitIfDone()
    field.onBlur()
  }
}

// A date of `@internationalized/date` with the local day and time of `date`:
function toDateValue(date: Date, type: string) {
  const zoned = fromDate(date, getLocalTimeZone())
  return type === 'date' ? toCalendarDate(zoned) : toCalendarDateTime(zoned)
}
</script>
