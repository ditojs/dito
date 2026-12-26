<template lang="pug">
.dito-date-picker(
  ref="root"
  :class="$attrs.class"
)
  //- Picking the selected day again keeps it:
  DatePickerRoot(
    v-bind="$props"
    v-model:placeholder="shownDate"
    v-model:open="open"
    preventDeselect
    weekdayFormat="short"
    @update:modelValue="value => $emit('update:modelValue', value ?? null)"
  )
    //- The popup is placed at the field, not at its button:
    DatePickerAnchor(asChild)
      //- The attributes but `class` go to the field, for its accessible name.
      DatePickerField.dito-input(
        v-slot="{ segments }"
        :class="inputClasses"
        v-bind="attributes"
        @mousedown="onMouseDown"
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
          DatePickerInput.dito-date-segments__part(
            v-for="item in segments"
            ref="parts"
            :key="item.part"
            :part="item.part"
            :class="getSegmentClasses(item)"
          ) {{ item.value }}
        //- The button opens the calendar, also of fields with a time:
        DatePickerTrigger.dito-date-picker__toggle(
          aria-label="Choose date"
          :disabled="disabled || readonly"
          @click="activePanel = 'date'"
        )
          DitoIcon(
            name="calendar"
            :disabled="disabled"
          )
        slot(name="suffix")
    //- No portal, so that the styles apply:
    DatePickerContent.dito-date-picker__popup(
      v-bind="placement"
      :portal="{ disabled: true }"
      :align="activePanel === 'time' ? 'end' : 'start'"
      :sideOffset="2"
      @open-auto-focus="keepPartFocused"
      @interact-outside="onInteractOutside"
    )
      DitoTimePanel(
        v-if="activePanel === 'time'"
        v-bind="timePanelProps"
        @update:modelValue="onTimePanelUpdate"
        @select="focusPart"
      )
      DatePickerCalendar.dito-calendar(
        v-else
        v-slot="{ weekDays, grid }"
      )
        DatePickerHeader.dito-calendar__header
          DatePickerPrev.dito-calendar__step(
            aria-label="Previous year"
            :prevPage="date => date.subtract({ years: 1 })"
          )
            span.dito-calendar__arrow.dito-calendar__arrow--prev-year
          DatePickerPrev.dito-calendar__step(aria-label="Previous month")
            span.dito-calendar__arrow.dito-calendar__arrow--prev
          //- The month and year that the calendar shows, not the value:
          .dito-calendar__heading
            select.dito-calendar__select(
              aria-label="Month"
              :value="shownDate.month"
              @change="setPlaceholder('month', $event)"
            )
              option(
                v-for="month in months"
                :key="month.value"
                :value="month.value"
              ) {{ month.label }}
            select.dito-calendar__select(
              aria-label="Year"
              :value="shownDate.year"
              @change="setPlaceholder('year', $event)"
            )
              option(
                v-for="year in years"
                :key="year"
                :value="year"
              ) {{ year }}
          DatePickerNext.dito-calendar__step(aria-label="Next month")
            span.dito-calendar__arrow.dito-calendar__arrow--next
          DatePickerNext.dito-calendar__step(
            aria-label="Next year"
            :nextPage="date => date.add({ years: 1 })"
          )
            span.dito-calendar__arrow.dito-calendar__arrow--next-year
        DatePickerGrid.dito-calendar__grid(
          v-for="month in grid"
          :key="month.value.toString()"
        )
          DatePickerGridHead
            DatePickerGridRow
              DatePickerHeadCell.dito-calendar__weekday(
                v-for="day in weekDays"
                :key="day"
              ) {{ day }}
          DatePickerGridBody
            DatePickerGridRow(
              v-for="(week, index) in month.rows"
              :key="index"
            )
              DatePickerCell(
                v-for="date in week"
                :key="date.toString()"
                :date="date"
              )
                //- Picking a day closes the calendar, while edits in the field
                //- keep it open. Dragging moves the selection along with the
                //- pointer, until its release picks the day:
                DatePickerCellTrigger.dito-calendar__day(
                  :day="date"
                  :month="month.value"
                  @mousedown.left="selectDay(date)"
                  @mouseenter="$event.buttons === 1 && selectDay(date)"
                  @mouseup.left="open = false"
                  @click="open = false"
                  @keydown.enter.space="open = false"
                )
        .dito-calendar__footer
          DatePickerClose(asChild)
            button.dito-calendar__now(
              type="button"
              @click="selectNow"
            ) {{ granularity === 'day' ? 'Today' : 'Now' }}
</template>

<script setup lang="ts">
import {
  getLocalTimeZone,
  isSameDay,
  now,
  toCalendarDateTime,
  today,
  type CalendarDateTime,
  type DateValue,
  type Time
} from '@internationalized/date'
import {
  computed,
  ref,
  useAttrs,
  useTemplateRef,
  watch,
  type Ref
} from 'vue'
import {
  DatePickerAnchor,
  DatePickerCalendar,
  DatePickerCell,
  DatePickerCellTrigger,
  DatePickerClose,
  DatePickerContent,
  DatePickerField,
  DatePickerGrid,
  DatePickerGridBody,
  DatePickerGridHead,
  DatePickerGridRow,
  DatePickerHeadCell,
  DatePickerHeader,
  DatePickerInput,
  DatePickerNext,
  DatePickerPrev,
  DatePickerRoot,
  DatePickerTrigger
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

type Granularity = 'day' | 'hour' | 'minute' | 'second'

// A date field with a calendar in a popup, built on reka-ui's `DatePicker`,
// with dates of `@internationalized/date` as values. While a part of the time
// is focused, the popup shows the lists of `DitoTimePanel` instead.
defineOptions({ inheritAttrs: false })

// The props of `DatePickerRoot` that the picker reads or passes on. With a
// `granularity` finer than `day`, the field also edits the time:
const {
  modelValue = null,
  granularity = 'day',
  locale = 'en-US',
  minValue,
  maxValue,
  disabled,
  readonly
} = defineProps<{
  modelValue?: DateValue | null
  // On reka-ui's hidden input, which focuses the field for its label:
  id?: string
  granularity?: Granularity
  hourCycle?: 12 | 24
  locale?: string
  minValue?: DateValue
  maxValue?: DateValue
  disabled?: boolean
  readonly?: boolean
  placeholder?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: DateValue | null]
  'update:open': [open: boolean]
}>()

const attrs = useAttrs()
const root = useTemplateRef<HTMLElement>('root')
const segmentsElement = useTemplateRef<HTMLElement>('segmentsElement')
const parts = useTemplateRef<InstanceType<typeof DatePickerInput>[]>('parts')
const placement = usePopupPlacement(() => root.value!)
// The month that the calendar shows, which the header's lists change.
// reka-ui calls it the placeholder:
const shownDate = ref(modelValue ?? getToday(granularity)) as Ref<DateValue>
const open = ref(false)
// The panel that the popup shows, 'date' or 'time':
const activePanel = ref<'date' | 'time'>('date')

const inputClasses = computed(() => ({
  'dito-input--has-errors': hasErrors(attrs),
  'dito-input--disabled': disabled,
  // The field looks focused while its calendar is open:
  'dito-input--focus': open.value
}))

const attributes = computed(() => {
  const { class: _, ...attributes } = attrs
  return attributes
})

const months = computed(() => {
  const { format } = new Intl.DateTimeFormat(locale, {
    month: 'short',
    timeZone: 'UTC'
  })
  return Array.from({ length: 12 }, (_, index) => ({
    value: index + 1,
    label: format(Date.UTC(2000, index, 1))
  }))
})

const years = computed(() => {
  // Ten years around the year that the calendar shows, within the limits,
  // so that the native menu stays short. The year arrows reach further:
  const shown = shownDate.value.year
  const first = Math.max(shown - 10, minValue?.year ?? -Infinity)
  const last = Math.min(shown + 10, maxValue?.year ?? Infinity)
  return Array.from({ length: last - first + 1 }, (_, index) => first + index)
})

// The time panel only shows with a granularity finer than `day`, so with
// dates that have a time:
const timePanelProps = computed(() => ({
  modelValue: (modelValue ?? shownDate.value) as CalendarDateTime,
  granularity: granularity as Exclude<Granularity, 'day'>
}))

watch(open, open => emit('update:open', open))

// Escape closes the open popup only, not also the dialog around it, which would
// see the key once the popup is gone:
function onEscape(event: KeyboardEvent) {
  if (open.value) {
    event.preventDefault()
    open.value = false
  }
}

function onTimePanelUpdate(value: Time | CalendarDateTime) {
  emit('update:modelValue', value as CalendarDateTime)
}

function setPlaceholder(field: 'month' | 'year', event: Event) {
  const { value } = event.target as HTMLSelectElement
  shownDate.value = shownDate.value.set({ [field]: +value })
}

function selectDay(date: DateValue) {
  if (!readonly && !(modelValue && isSameDay(date, modelValue))) {
    emit('update:modelValue', date)
  }
}

// Select today, or the current time without the time parts that the
// field doesn't edit:
function selectNow() {
  const date =
    granularity === 'day'
      ? getToday('day')
      : toCalendarDateTime(now(getLocalTimeZone())).set({
          millisecond: 0,
          ...(granularity !== 'second' && { second: 0 }),
          ...(granularity === 'hour' && { minute: 0 })
        })
  emit('update:modelValue', date)
}

// Clicks outside the parts and the button, e.g. on the placeholder, focus
// the first part:
function onMouseDown(event: MouseEvent) {
  if (
    !disabled &&
    !(event.target as HTMLElement).closest(
      '.dito-date-segments__part:not(.dito-date-segments__part--literal), button'
    )
  ) {
    focus()
    event.preventDefault()
  }
}

// Focusing or clicking a part opens the popup with the panel of the part,
// also after it was closed while the part kept the focus:
function onPartFocus(event: Event) {
  const segment = findSegment(parts.value, event.target)
  if (segment && !disabled && !readonly) {
    const { part } = segment.$props
    activePanel.value = timeParts.includes(part) ? 'time' : 'date'
    open.value = true
  }
}

// reka-ui focuses the calendar when the popup opens, which a focused part
// prevents:
function keepPartFocused(event: Event) {
  if (findSegment(parts.value, document.activeElement)) {
    event.preventDefault()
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

// The part that was picked in the time panel becomes the focused one:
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

const timeParts = ['hour', 'minute', 'second', 'dayPeriod']

// Today, with a time for granularities finer than `day`:
function getToday(granularity: Granularity) {
  const date = today(getLocalTimeZone())
  return granularity === 'day' ? date : toCalendarDateTime(date)
}
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-date-picker {
  .dito-input {
    display: flex;
    min-width: 8em;
  }

  &__toggle {
    @extend %button--plain;

    display: flex;
  }

  &__popup {
    @extend %popup--animated;
  }
}

.dito-calendar {
  @include user-select(none);

  min-width: 240px;
  padding: 0 0.5em 0.5em;

  &__header {
    display: flex;
    align-items: center;
    gap: 0.25em;
    height: $input-height;
    margin: 0 -0.5em 0.25em;
    padding: 0 0.25em;
    border-bottom: $border-style;
  }

  &__heading {
    flex: 1;
    display: flex;
    justify-content: center;
    gap: 0.25em;
  }

  // Plain text that opens the native menu, without its arrow:
  &__select {
    appearance: none;
    padding: 0 0.2em;
    font: inherit;
    font-weight: bold;
    color: inherit;
    border: 0;
    background: none;
    cursor: pointer;

    &:hover {
      color: $color-active;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }

  &__step {
    @extend %button--plain;

    display: flex;
    align-items: center;
    justify-content: center;
    width: $input-height;
    height: $input-height;

    &:hover {
      color: $color-active;
    }
  }

  // The years show two arrows, the months one:
  &__arrow {
    display: flex;

    &::before,
    &::after {
      display: block;
    }

    &--prev::before,
    &--prev-year::before,
    &--prev-year::after {
      @include arrow(6px, 'left', relative);
    }

    &--next::before,
    &--next-year::before,
    &--next-year::after {
      @include arrow(6px, 'right', relative);
    }

    &--prev-year::after,
    &--next-year::after {
      margin-left: -2px;
    }

    // In the color of the text, not the active one of the mixin:
    &::before,
    &::after {
      border-color: currentColor;
    }
  }

  &__footer {
    display: flex;
    justify-content: center;
    margin: 0.25em -0.5em -0.5em;
    border-top: $border-style;
  }

  &__now {
    @extend %button--plain;

    height: $input-height;
    padding: 0 1em;
  }

  &__grid {
    width: 100%;
    border-collapse: collapse;
  }

  &__weekday {
    // Columns of equal width. A fixed table layout would make the table as
    // wide as the popup can grow, as it sizes to its content:
    width: calc(100% / 7);
    font-weight: bold;
    height: $input-height;
  }

  &__day {
    height: $input-height;
    line-height: calc($input-height - 2 * $border-width);
    box-sizing: border-box;
    border: $border-width solid transparent;
    border-radius: $border-radius;
    text-align: center;
    cursor: pointer;
    outline: none;

    &:hover,
    &:focus-visible {
      background: $color-highlight;
    }

    &[data-today] {
      border-color: $color-active;
      color: $color-active;
    }

    &[data-selected] {
      &,
      &:hover {
        background: $color-active;
        color: $color-white;
      }
    }

    &[data-outside-view] {
      color: #999999;
    }

    &[data-disabled],
    &[data-unavailable] {
      color: $color-disabled;
      pointer-events: none;
    }
  }
}
</style>
