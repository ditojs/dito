import { isNumber, isDate, isObject } from '../base/index.ts'

export interface TimeFormat {
  /**
   * @defaultValue `'2-digit'`
   */
  hour?: boolean | 'numeric' | '2-digit'
  /**
   * @defaultValue `'2-digit'`
   */
  minute?: boolean | 'numeric' | '2-digit'
  /**
   * @defaultValue `'2-digit'`
   */
  second?: boolean | 'numeric' | '2-digit'

  format?: (
    value: string,
    type: Intl.DateTimeFormatPartTypes,
    options: Omit<TimeFormat, 'format'>
  ) => string | undefined
}

export interface DateFormat {
  /**
   * @defaultValue `'numeric'`
   */
  day?: boolean | 'numeric' | '2-digit'
  /**
   * @defaultValue `'long'`
   */
  month?: boolean | 'numeric' | '2-digit' | 'long' | 'short' | 'narrow'
  /**
   * @defaultValue `'numeric'`
   */
  year?: boolean | 'numeric' | '2-digit'
  /**
   * Format date in a custom way.
   */
  format?: (
    value: string,
    type: Intl.DateTimeFormatPartTypes,
    options: Omit<DateFormat, 'format'>
  ) => string | undefined
}

export interface NumberFormat extends Intl.NumberFormatOptions {
  format?: (
    value: string,
    type: Intl.NumberFormatPartTypes,
    options: Intl.NumberFormatOptions
  ) => string | undefined
}

/**
 * Default format options for number, date, and time formatting.
 */
export const defaultFormats: {
  number: NumberFormat
  date: DateFormat
  time: TimeFormat
} = {
  number: {
    style: 'decimal'
  },
  date: {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  },
  time: {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }
}

/**
 * Formats the value as a string.
 */
export function format(
  value: Date | string | number | null | undefined,
  {
    locale = 'en-US',
    number,
    date,
    time,
    defaults = defaultFormats
  }: {
    /**
     * @defaultValue `'en-US'`
     */
    locale?: string
    date?: boolean | DateFormat
    time?: boolean | TimeFormat
    number?: boolean | NumberFormat
    defaults?: {
      number?: NumberFormat
      date?: DateFormat
      time?: TimeFormat
    }
  } = {}
): string | null | undefined {
  const formats = { number, date, time }
  const defaultValue = number || date || time ? undefined : true
  const getOptions = (name: keyof typeof formats): any => {
    const defaultOption = defaults[name]
    const option = formats[name] ?? defaultValue
    return option === true
      ? defaultOption
      : isObject(option)
        ? Object.entries({
            ...defaultOption,
            ...option
          }).reduce((opt: Record<string, any>, [key, value]) => {
            if (value !== false) {
              opt[key] = value
            }
            return opt
          }, {})
        : {}
  }

  if (value != null) {
    if (number) {
      value = isNumber(value) ? value : parseFloat(value as string)
    } else if (date || time) {
      value = isDate(value) ? value : new Date(value)
    }
  }

  let options: any
  if (isNumber(value)) {
    if (number === false) {
      return ''
    } else {
      options = getOptions('number')
      if (options.format) {
        // Support custom post-formatting of number formats,
        // e.g. to replace decimals and such:
        const parts = new Intl.NumberFormat(locale, options)
          .formatToParts(value)
        return parts
          .map(
            ({ type, value }) => options.format(value, type, options) ?? value
          )
          .join('')
      }
    }
  } else if (isDate(value)) {
    if (date === false && time === false) {
      return ''
    } else {
      // Flatten the separate date / time options down to one
      const opts: Record<string, Record<string, any>> = {
        date: getOptions('date'),
        time: getOptions('time')
      }
      options = {
        ...opts.date,
        ...opts.time
      }
      if (options.format) {
        // Support custom post-formatting of both time and date formats,
        // e.g. to replace separators and such:
        const parts = new Intl.DateTimeFormat(locale, options)
          .formatToParts(value)
        let modeOpts: Record<string, any> | null = null
        return parts
          .map(({ type, value }) => {
            if (type !== 'literal') {
              // Switch mode between date/time to pick the right format method:
              const mode = ['weekday', 'day', 'month', 'year'].includes(type)
                ? 'date'
                : 'time'
              modeOpts = opts[mode]
            }
            return modeOpts?.format?.(value, type, modeOpts) ?? value
          })
          .join('')
      }
    }
  }
  return value != null
    ? value.toLocaleString(locale, options)
    : value
}
