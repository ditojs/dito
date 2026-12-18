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
