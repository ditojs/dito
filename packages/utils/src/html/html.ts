import { isArray } from '../base/index.ts'
import { escapeHtml } from './escapeHtml.ts'

const SYMBOL_HTML = Symbol.for('dito.html')

/**
 * HTML created by the `html` tagged template, which dito renders as HTML,
 * unlike strings, which it renders as text.
 */
class Html {
  readonly value: string

  constructor(value: string) {
    this.value = value
  }

  // The brand by which `isHtml()` recognizes the values of `html`, also across
  // copies of this module:
  get [SYMBOL_HTML](): true {
    return true
  }

  toString(): string {
    return this.value
  }
}

export type { Html }

/**
 * Tagged template that escapes the interpolated values, except `Html` values,
 * joins arrays, and renders `null`, `undefined` and `false` as empty.
 * Trusted HTML from elsewhere passes as `html([value])`.
 */
export function html(
  strings: TemplateStringsArray | readonly string[],
  ...values: unknown[]
): Html {
  return new Html(
    strings.reduce(
      (result, string, index) => result + string + toHtml(values[index]),
      ''
    )
  )
}

/**
 * Checks whether the value was created by the `html` tagged template.
 */
export function isHtml(arg: unknown): arg is Html {
  return !!(arg as Html | null | undefined)?.[SYMBOL_HTML]
}

/**
 * Returns the HTML of `Html` values, and escapes other values as text with
 * `escapeHtml()`.
 */
export function asHtml(arg: unknown): string {
  return isHtml(arg) ? arg.value : escapeHtml(arg as string)
}

function toHtml(value: unknown): string {
  return isArray(value)
    ? value.map(toHtml).join('')
    : value === false
      ? ''
      : asHtml(value)
}
