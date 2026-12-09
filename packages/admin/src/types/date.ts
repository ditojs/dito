import { defineType } from '../utils/schema/types.ts'
import { getFormats } from './traits.ts'
import { convertToDate } from '../utils/date.ts'
import { isDate, formatPlainDate } from '@ditojs/utils'
import DitoDateType from './DitoDateType.vue'

defineType({
  type: ['date', 'datetime', 'time'],
  component: DitoDateType,
  hasInputAffixes: true,

  // Times are sent as full date-times:
  getProperty: ({ type }) => ({ type: type === 'date' ? 'date' : 'datetime' }),

  // Edit dates as `Date` objects:
  deserializeValue({ value }) {
    return convertToDate(value)
  },

  getValidations: () => ({ date: true }),

  getDisplayValue(context) {
    const { schema, value, format } = context
    const { date, time } = getFormats(schema, context)
    const dateValue = convertToDate(value)
    return isDate(dateValue)
      ? format(dateValue, { date: date ?? false, time: time ?? false })
      : value
  },

  serializeValue({ schema, value }) {
    // Send plain dates, so they can't shift to another day through time zones:
    return isDate(value)
      ? schema.type === 'date'
        ? formatPlainDate(value)
        : value.toISOString()
      : value
  }
})
