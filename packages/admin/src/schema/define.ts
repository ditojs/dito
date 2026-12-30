import type { SchemaByType } from './field.ts'
import type { FormSchema } from './form.ts'
import type { View } from './view.ts'

// NOTE: Without `NoInfer`, TypeScript infers `$Item` from the fields, which
// rejects valid callbacks, and can keep it busy for minutes.

/**
 * Returns the view as it is, with its options checked and completed in editors.
 */
export function defineView<$Item = any>(
  view: View<NoInfer<$Item>>
): View<$Item> {
  return view
}

/**
 * Returns the form as it is, with its options checked and completed in editors.
 */
export function defineForm<$Item = any>(
  form: FormSchema<NoInfer<$Item>>
): FormSchema<$Item> {
  return form
}

/**
 * Returns the field as it is, with its options checked and completed in
 * editors, e.g. to share it between forms.
 */
export function defineField<
  $Item = any,
  // Panels aren't fields, so forms would refuse a result that includes them:
  $Type extends keyof SchemaByType = Exclude<keyof SchemaByType, 'panel'>
>(
  field: { type: $Type } & SchemaByType<NoInfer<$Item>>[$Type]
): SchemaByType<$Item>[$Type] {
  return field
}
