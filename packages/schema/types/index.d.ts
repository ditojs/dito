// Type definitions for Dito.js schema
// Project: <https://github.com/ditojs/dito/>

/**
 * A keyword definition: validates values against the keyword's setting, and
 * describes the setting in its message.
 */
export interface Keyword<
  Setting = unknown,
  Message = string | ((setting: Setting) => string)
> {
  validate(value: unknown, setting: Setting): boolean
  message: Message
  /** Validate empty values too, which the admin skips for other definitions. */
  validatesEmptyValues?: boolean
}

/**
 * A format definition: a keyword without a setting.
 */
export interface Format extends Keyword<undefined> {
  validate(value: unknown): boolean
  message: string
}

/** The formats of Dito.js schemas. */
export const formats: {
  color: Format
  empty: Format
  required: Format
}

/**
 * The standard JSON Schema keywords and Dito.js's own ones. Keywords that are
 * reserved words are exported with a leading `_`.
 */
export const keywords: {
  type: Keyword<string | string[], (type: string | string[]) => string>
  _enum: Pick<Keyword<unknown[], string>, 'message'>
  minimum: Keyword<number, (minimum: number) => string>
  maximum: Keyword<number, (maximum: number) => string>
  range: Keyword<[number, number], (range: [number, number]) => string>
  multipleOf: Pick<Keyword<number, (multipleOf: number) => string>, 'message'>
  decimals: Keyword<
    number | '*' | undefined,
    (decimals: number | '*' | undefined) => string
  >
  minLength: Keyword<number, (minLength: number) => string>
  maxLength: Keyword<number, (maxLength: number) => string>
  pattern: Keyword<string, (pattern: string) => string>
  minItems: Keyword<number, (minItems: number) => string>
  maxItems: Keyword<number, (maxItems: number) => string>
}
