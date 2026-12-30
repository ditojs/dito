import type { Component as VueComponent } from 'vue'
import type { Html } from '@ditojs/utils'
import type { LoadableSchemas } from '../utils/types.ts'
import type {
  Buttons,
  Fields,
  Resolvable,
  RouteSchemaBase,
  SchemaToggle,
  TextOrHtml
} from './field.ts'
import type {
  ErrorEventHandler,
  ItemEventHandler,
  SchemaValue,
  SchemaValueCallback
} from './context.ts'

/**
 * How a value of an item is displayed, read-only: in the cells of the columns
 * of lists, and in the details of tree items.
 */
export type DisplaySchema<$Item = any, $Value = any> = {
  /**
   * The label of the value, the header of columns.
   * @defaultValue The labelized key.
   */
  label?: TextOrHtml
  /**
   * Use a Vue component to render the value. The component is specified
   * like this: import(...).
   */
  component?: Resolvable<VueComponent>
  /**
   * A function of the value and the item returning what is displayed: text, a
   * number, or HTML created with the `html` template of `@ditojs/utils`.
   */
  render?: SchemaValueCallback<
    $Item,
    { value: $Value },
    TextOrHtml | number | null | undefined
  >
  /**
   * CSS class(es) added to the cells of the column. Accepts a string or an
   * object of class-boolean pairs.
   */
  class?: string | Record<string, boolean>
  /**
   * The provided string is applied to the style property of the html
   * elements of the value.
   */
  style?: string | Partial<CSSStyleDeclaration>
  /** Whether to display the value. */
  if?: SchemaValue<$Item, {}, boolean>
}

export type ColumnSchema<$Item = any, $Value = any, $Parent = any> = Omit<
  DisplaySchema<$Item, $Value>,
  'if'
> & {
  /**
   * Whether to display the column, for all items: callbacks receive the
   * context of the list, whose `item` holds the list.
   */
  if?: SchemaValue<$Parent, {}, boolean>
  /**
   * Whether the column should be sortable. Sortable columns are sorted by
   * value and not by rendered name.
   */
  sortable?: boolean
  /**
   * Sort the colum in ascending or descending order, `true` for ascending.
   * Columns are ordered by the first column to specify `defaultSort`.
   */
  defaultSort?: true | 'asc' | 'desc'
}

/**
 * A form that can be provided directly, as a record of named forms
 * (e.g. a module namespace from `import()`), wrapped in a promise,
 * or returned from a function.
 */
export type ResolvableForm<$Item = any> = Resolvable<FormSchema<$Item>>

export type Columns<$Item = any, $Parent = any> = 0 extends 1 & $Item
  ? { [key: string]: ColumnSchema<any, any, $Parent> | undefined }
  : {
      [K in keyof $Item]?: ColumnSchema<$Item, $Item[K], $Parent>
    } & {
      [key: string]: ColumnSchema<$Item, any, $Parent> | undefined
    }

export type Details<$Item = any> = 0 extends 1 & $Item
  ? { [key: string]: DisplaySchema | undefined }
  : {
      [K in keyof $Item]?: DisplaySchema<$Item, $Item[K]>
    } & {
      [key: string]: DisplaySchema<$Item> | undefined
    }

/** A tab of a form, view or section. */
export type TabSchema<$Item = any> = Omit<
  FormSchema<$Item>,
  'tabs' | 'type'
> & {
  type: 'tab'
  /**
   * Whether this tab is selected by default.
   */
  defaultTab?: SchemaValue<$Item, {}, boolean>
}

export interface FormSchema<$Item = any>
  extends Omit<RouteSchemaBase<$Item>, 'buttons'>,
    SchemaToggle<$Item> {
  type: 'form'

  /**
   * Renders inlined forms with reduced spacing.
   *
   * @defaultValue `false`
   */
  compact?: boolean
  /**
   * The name of the item model produced by the form.
   */
  name?: SchemaValue<$Item, {}, string>
  /**
   * The label of the form.
   */
  label?: SchemaValue<$Item, {}, TextOrHtml | boolean>
  /**
   * Whether the list or object can create items with this form, of the forms
   * that it offers.
   *
   * @defaultValue `true`
   */
  creatable?: SchemaValue<$Item, {}, boolean>
  /**
   * Whether the entry of this form in the create menu of sources with several
   * forms is disabled, while it's still shown, unlike with `creatable: false`.
   *
   * @defaultValue `false`
   */
  disabled?: SchemaValue<$Item, {}, boolean>
  /**
   * Whether the edit buttons of the items of this form are enabled.
   *
   * @defaultValue `true`
   */
  editable?: SchemaValue<$Item, {}, boolean>
  /**
   * Whether the delete buttons of the items of this form are enabled.
   *
   * @defaultValue `true`
   */
  deletable?: SchemaValue<$Item, {}, boolean>
  /**
   * Whether the items of this form can be dragged.
   *
   * @defaultValue `true`
   */
  draggable?: SchemaValue<$Item, {}, boolean>
  /**
   * Display several forms in different tabs within the form.
   */
  tabs?: LoadableSchemas<TabSchema<$Item>>
  /** The form's fields. */
  fields?: Fields<$Item>
  /**
   * Buttons added to the default ones, `cancel` and `submit`, or merged into
   * them. `false` removes a default button.
   */
  buttons?: Record<string, Buttons<$Item>[string] | false>
  /**
   * The data of the form in the format of the server's model properties,
   * instead of `fields`, with the admin's keywords such as `if`, `exclude`
   * and `serializeValue()` in the same objects. Keywords may be functions of
   * the context. Lists hold items of `items.properties`, or of several
   * `forms` by their `type`. Widgets lay out the data, in the `component` of
   * nested forms or in the default slot of {@link DitoSchemaForm}.
   */
  properties?: Record<string, Record<string, any>>
  /**
   * A Vue component that lays out the form instead of its pane: its `fields`
   * with {@link DitoSchemaField} and {@link DitoPane}, or its `properties`
   * with widgets. It receives the `schema` and `context` of the form.
   */
  component?: Resolvable<VueComponent>
  /**
   * Called after saving the item of a form with its own resource, new and
   * existing ones. `context.isCreating` tells whether the item was created.
   * Return any value other than `undefined` to suppress the notification.
   */
  onSuccess?: ItemEventHandler<$Item>
  /**
   * Called when saving the item fails. The `error` property on the context
   * contains the request error. Return any value other than `undefined` to
   * suppress the notification.
   */
  onError?: ErrorEventHandler<$Item>
  /**
   * Called after a nested form applies its draft to the data of its parent,
   * instead of `onSuccess()`. Its return value is ignored.
   */
  onApply?: ItemEventHandler<$Item>
  /** Called after the form is closed with its cancel button. */
  onCancel?: ItemEventHandler<$Item>
}
