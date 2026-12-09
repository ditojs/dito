import type { Context } from './schema/types.ts'
import type { Schema } from './types.ts'

// The suffix also holds the clear button, and the info of components without a
// label, as the label shows it otherwise.
export function getInputAffixesProps({
  schema,
  disabled,
  clearable,
  value,
  label,
  info,
  context
}: {
  schema: Schema
  disabled: boolean
  clearable: boolean
  value: any
  label: unknown
  info: unknown
  context: Context
}) {
  const prefix = {
    items: schema.prefix ?? null,
    disabled,
    clearable: false,
    hasValue: false,
    inlineInfo: null,
    parentContext: context
  }
  const suffix = {
    items: schema.suffix ?? null,
    disabled,
    clearable: !!clearable,
    // Empty strings and lists are no value to clear either:
    hasValue: value != null && value.length !== 0,
    inlineInfo: (!label && info) || null,
    parentContext: context
  }
  return {
    prefix,
    suffix,
    // Most fields have no affixes, so we only mount the ones with content:
    hasPrefix: hasContent(prefix),
    hasSuffix: hasContent(suffix)
  }
}

function hasContent({
  items,
  clearable,
  hasValue,
  inlineInfo
}: {
  items: unknown
  clearable: boolean
  hasValue: boolean
  inlineInfo: unknown
}): boolean {
  return !!(items || clearable && hasValue || inlineInfo)
}
