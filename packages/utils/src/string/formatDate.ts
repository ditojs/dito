import { isDate } from '../base/index.ts'
import { format, type DateFormat, type TimeFormat } from './format.ts'

/**
 * Formats a date value as a string. If the value is not a Date,
 * attempts to convert it to a Date first.
 */
export function formatDate(
  value: any,
  {
    locale = 'en-US',
    date = true,
    time = true
  }: {
    /**
     * @defaultValue `'en-US'`
     */
    locale?: string
    /**
     * @defaultValue `true`
     */
    date?: boolean | DateFormat
    /**
     * @defaultValue `true`
     */
    time?: boolean | TimeFormat
  } = {}
): string | null | undefined {
  return format(
    isDate(value) || value == null ? value : new Date(value),
    { locale, date, time }
  )
}
