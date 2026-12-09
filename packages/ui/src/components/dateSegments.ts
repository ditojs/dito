import type { ComponentPublicInstance } from 'vue'

// The segments of reka-ui's date and time fields, and the components that
// render their parts:
interface DateSegment {
  part: string
  value: string
}
type DateSegmentPart = ComponentPublicInstance<{ part: string }>

// The parts of date and time fields that hold numbers. reka-ui shows them as
// letters or dashes while they're empty, and as digits once entered:
const numberParts = ['year', 'month', 'day', 'hour', 'minute', 'second']

export function isEnteredSegment({ part, value }: DateSegment): boolean {
  return numberParts.includes(part) && /\p{Nd}/u.test(value)
}

export function getSegmentClasses(
  segment: DateSegment
): Record<string, boolean> {
  return {
    'dito-date-segments__part--literal': segment.part === 'literal',
    'dito-date-segments__part--empty': (
      numberParts.includes(segment.part) && !isEnteredSegment(segment)
    )
  }
}

// The part that `element` is, unless it's a literal:
export function findSegment(
  parts: DateSegmentPart[] | null | undefined,
  element: EventTarget | null
): DateSegmentPart | undefined {
  return parts?.find(
    part => part.$el === element && part.$props.part !== 'literal'
  )
}

// Focus the part called `name`, or the first that isn't a literal. reka-ui's
// parts of disabled fields can't take the focus:
export function focusSegment(
  parts: DateSegmentPart[] | null | undefined,
  name?: string
): void {
  const segment = parts?.find(({ $props }) =>
    name ? $props.part === name : $props.part !== 'literal'
  )
  segment?.$el.focus()
}
