import type { format as utilsFormat, Html } from '@ditojs/utils'
import type { Router as VueRouter } from 'vue-router'
import type { LiteralUnion, OmitNever } from '../utils/types.ts'
import type { ApiConfig, GlobalConfig, HttpMethod, Resource } from './api.ts'
import type { Field, Fields, OrArrayOf } from './field.ts'
import type { PageSchema, View, ViewSchema } from './view.ts'
import type { Buttons } from './form.ts'

/**
 * Handlers can be async, as events are awaited, e.g. by buttons that show
 * their progress while their `click` handler runs. What their return value
 * means depends on the event:
 *
 * - `input`, `change` and the `click` of buttons bubble to the schemas above:
 *   return `false` to stop them from propagating.
 * - `click` of buttons: return any value other than `undefined` to prevent
 *   the default, e.g. buttons with a `resource` submitting it.
 * - `success` and `error` of buttons and forms: return any value other than
 *   `undefined` to suppress the notification.
 *
 * The return values of other events are ignored.
 */
export type ItemEventHandler<$Item = any> = (
  context: SchemaContext<$Item>
) => unknown

/**
 * Called when a collapsible schema or a tree item is collapsed, and also when
 * it's expanded: `collapsed` tells which. In trees, `item` is the tree item.
 */
export type ToggleEventHandler<$Item = any> = (
  context: SchemaContext<$Item> & { collapsed: boolean }
) => unknown

/**
 * In buttons and forms, return any value other than `undefined` to suppress
 * the notification of the error.
 */
export type ErrorEventHandler<$Item = any> = (
  context: SchemaContext<$Item> & { error: unknown }
) => unknown

export type SchemaValue<
  $Item = any,
  $Params extends {} = {},
  $ReturnValue = any
> = SchemaValueCallback<$Item, $Params, $ReturnValue> | $ReturnValue

/**
 * Merges two object types into a single flat mapped type.
 * Unlike `A & B`, this preserves contextual typing for
 * callback parameters in complex intersections.
 */
type Merge<A, B> = {
  [K in keyof A | keyof B]: K extends keyof B
    ? B[K]
    : K extends keyof A
      ? A[K]
      : never
}

export type SchemaValueCallback<
  $Item = any,
  $Params extends {} = {},
  $ReturnValue = any
> = (context: Merge<SchemaContext<$Item>, $Params>) => $ReturnValue

/** The user that is logged in to the admin. */
/** The user of the server's session, with the properties of its model. */
export interface AdminUser {
  roles?: string[]
  hasRole(...roles: string[]): boolean
  [key: string]: any
}

export type SchemaContext<$Item = any> = {
  /**
   * The current value of the field, `undefined` in contexts of items,
   * e.g. in the events of forms and sections.
   */
  readonly value: any
  /**
   * Full slash-separated path to the current data. In event handlers, the path
   * of the component that the event comes from, like `event.target` in the
   * DOM, e.g. of the changed field in the `onChange()` of a form.
   */
  readonly dataPath: string
  /**
   * In event handlers, the data path of the component whose handler runs,
   * like `event.currentTarget` in the DOM, e.g. of the form in its
   * `onChange()`, also when the event bubbled up from one of its fields.
   * Elsewhere the same as `dataPath`.
   */
  readonly currentDataPath: string
  /** The property name of the current field. */
  readonly name: string
  /**
   * The index of the value in its list, `null` for values that aren't list
   * entries, e.g. of fields, whose item has `itemIndex`.
   */
  readonly valueIndex: number | null
  /**
   * Data path of `item`, the item that holds the value, or the item that the
   * context describes, e.g. in the events of forms.
   */
  readonly itemDataPath: string
  /**
   * Data path of the parent item ancestor, `null` for
   * root items.
   */
  readonly parentItemDataPath: string | null
  /** Index of the closest item in its list. */
  readonly itemIndex: number | null
  /** Index of the parent item in its list. */
  readonly parentItemIndex: number | null
  /** The current data item. */
  readonly item: OmitNever<$Item>
  /**
   * NOTE: `parentItem` isn't the closest data parent to `item`,
   * it's the closest parent that isn't an array, e.g. for
   * relations or nested JSON data. This is why the term `item`
   * was chosen over `data`, e.g. VS the use of `parentData` in
   * server-sided validation, which is the closest parent.
   */
  readonly parentItem: any
  /** The top-level root data item. */
  readonly rootItem: any
  /**
   * The item serialized for the server, built when it's
   * read. In `serializeValue()`, the item that is being
   * serialized, allowing modification of sibling fields.
   */
  readonly serializedItem: any
  /**
   * The root item serialized for the server, built when
   * it's read. In nested forms, with the draft in place
   * of the item, like `rootItem`.
   */
  readonly serializedRootItem: any
  /**
   * The form's current data serialized for clipboard
   * copy/paste operations.
   */
  readonly clipboardItem: any
  /** The currently authenticated user, `null` when logged out. */
  readonly user: AdminUser | null
  /** The admin API configuration. */
  readonly api: ApiConfig
  /** The schema definition for the current field. */
  readonly schema: Field | null
  /** All registered top-level views. */
  readonly views: Record<string, View>
  /** All views flattened into a single record. */
  readonly flattenedViews: Record<string, ViewSchema | PageSchema>
  /**
   * The text of the label of the current item: of the form's
   * item in all callbacks inside a form, e.g. its events and
   * the `if` and `label` of its fields, computed when
   * it's read. `null` in `itemLabel()` itself.
   */
  readonly itemLabel: string | null
  /** The label of the current form, as text. */
  readonly formLabel: string | null
  /**
   * The option being labelled, grouped, compared or valued in the callbacks
   * of `options`.
   */
  readonly option: any
  /**
   * The options of the field, in the callbacks of fields with options,
   * e.g. selects: also in `formatValue()`, `parseValue()`, events and
   * schema values, but not in its container's, e.g. `label`. In
   * `computeValue()`, they are
   * loaded when first read, also when the field isn't rendered.
   * Reading them while they load ends the callback, which keeps
   * the current value and runs again once they are loaded, so
   * they are always available in it.
   */
  readonly options: any
  /**
   * Whether the option that `options.label()` labels is
   * selected: the shown value, e.g. of a closed multiselect
   * or its tags, and the selected entries in the open list.
   */
  readonly isSelected: boolean
  /**
   * Whether a collapsible schema or a tree item collapses, in
   * its `toggle` event.
   */
  readonly collapsed: boolean | undefined
  /**
   * The current search term in select fields.
   */
  readonly searchTerm: string | undefined
  /**
   * Whether the click handler of a button is running, during which the button
   * ignores further clicks. Handlers can end it early, e.g. set
   * `context.isRunning = false` before awaiting a dialog.
   */
  isRunning: boolean
  /**
   * Whether the data has unsaved changes: the data of the
   * form, view, dialog or panel with its own data that the
   * context belongs to. Nested forms tell their own,
   * unless they mutate the item of their parent, which
   * tells the parent's. Only data with a button of type
   * `submit`, or of a type with `submitsData`, can be
   * dirty: without one, `isDirty` stays `false`.
   */
  readonly isDirty: boolean
  /**
   * Whether the form creates a new item, `false` outside
   * of forms, e.g. in dialogs and panels with their own
   * data.
   */
  readonly isCreating: boolean
  /**
   * The name of the selected tab of the nearest form, `null`
   * without tabs.
   */
  readonly selectedTab: string | null
  /** Current URL query parameters. */
  readonly routeQuery: Record<string, string | (string | null)[]>
  /**
   * The query of the nearest list, e.g. its scope, page,
   * order and filters, or `null` outside of lists, inside
   * forms and in `itemLabel()`.
   */
  readonly sourceQuery: Record<string, any> | null
  /**
   * The error, in the contexts of the `error` handlers of buttons and forms.
   */
  readonly error: unknown
  /**
   * Whether the event handler already called `context.notify()`, which
   * suppresses the default notification in the events of buttons and forms.
   */
  readonly wasNotified: boolean

  // Helper Methods

  /**
   * Returns the value of `key` in the context's `schema`, calling it with the
   * context if it's a function. An array of keys reads a nested value, e.g.
   * `['options', 'label']`.
   */
  getSchemaValue<T = any>(
    key: string | string[],
    options?: {
      /**
       * The types of the value, e.g. `Number` or `[String, Object]`: values
       * of other types are converted to the first type that they convert to.
       */
      type?: Function | Function[]
      /**
       * The value when the schema doesn't define `key`, called with the
       * context if it's a function and `type` doesn't include `Function`.
       */
      default?: T | ((context: SchemaContext<$Item>) => T)
    }
  ): T
  /**
   * Reads the value at `dataPath`, resolved like the `dataPath` of schemas:
   * relative to `item`, e.g. `'../../font'`, or absolute with a leading `/`.
   * Values that aren't there are `undefined`, paths above the root throw.
   */
  getValueAt<T = any>(dataPath: string): T
  /**
   * Performs an API request to `url`, or else to `resource`, resolved
   * relative to the nearest form or list with a resource, and resolves with
   * the data of the response.
   */
  request<T>(
    options: {
      /**
       * Caches the response:
       * - 'global': for the admin session, until the user changes.
       * - 'local': while the route of the form or view, or the dialog is
       *   shown.
       */
      cache?: 'local' | 'global'
      /**
       * @defaultValue `'get'`, or the `method` of `resource`
       */
      method?: HttpMethod
      query?:
        | Record<string, string | number | (string | number)[]>
        | [string, string | number][]
      data?: unknown
      /** Abort signal to cancel the request. */
      signal?: AbortSignal
      /**
       * Ends the request when the component unmounts, without settling its
       * promise. Not with `cache`, as other components share cached requests.
       */
      abortOnUnmount?: boolean
    } & (
      | { url: string; resource?: Resource }
      | { url?: string; resource: Resource }
    )
  ): Promise<T>
  /**
   * Returns a context that inherits from this one, with the members of
   * `values` added or overridden, e.g. the `value` that a callback receives.
   */
  extend<$Values extends Record<string, any>>(
    values: $Values
  ): Merge<SchemaContext<$Item>, $Values>
  /** Formats values using locale-aware formatters. */
  readonly format: typeof utilsFormat
  /**
   * Navigates to a route programmatically. Resolves to
   * `true` if the navigation happened, `false` if not, e.g.
   * when the user chose to stay instead of discarding
   * unsaved changes.
   */
  navigate(location: Parameters<VueRouter['push']>[0]): Promise<boolean>
  /**
   * Reveals the field that edits the value at `dataPath`, resolved like in
   * {@link SchemaContext.getValueAt}: opens the collapsed sections and items,
   * the tabs and the routed forms around it, scrolls it into view and focuses
   * it, unless `focus: false` is passed. Resolves to `true` if a field shows
   * the value then, `false` if none does, e.g. for hidden fields.
   */
  reveal(dataPath: string, options?: { focus?: boolean }): Promise<boolean>
  /** Returns the URL of a route location. */
  getRouteUrl(location: Parameters<VueRouter['resolve']>[0]): string
  /**
   * Submits the data through the button that the context
   * belongs to, like buttons with a resource do when
   * clicked: through its list or other source, or else to
   * its form, which saves its data or applies it to its
   * parent. Elsewhere in forms, it submits the form like a
   * click on its submit button, but leaves it open unless
   * `closeForm: true` is passed. Resolves with whether it
   * succeeded. Throws in forms without a submit button, and
   * outside of forms and buttons of sources.
   */
  submit(options?: {
    validate?: boolean
    closeForm?: boolean
  }): Promise<boolean>
  /**
   * Reloads the items of the list or object that the
   * field is or is in, from its resource, and resolves
   * once they're loaded. Sources without their own resource
   * have nothing to load. Throws outside of sources.
   */
  reload(): Promise<void>
  /**
   * Closes the form, navigating to its parent route.
   * Resolves to `true` if the form closed, `false` if it's
   * still open, e.g. when the user chose to stay instead of
   * discarding unsaved changes. Throws outside of forms.
   */
  closeForm(): Promise<boolean>
  /**
   * Triggers a file download from the given URL or
   * options.
   */
  readonly download: {
    (url: string): void
    (options: {
      url: string
      filename?: string
      query?: Record<string, any>
    }): void
  }
  /**
   * Returns the URL of the nearest form or list with a resource: of the item
   * that the form edits, or of the collection that the list loads or the
   * form creates its item in. Throws without such a form or list.
   */
  getResourceUrl(): string
  /**
   * Returns the URL of `resource`, resolved relative to the nearest form or
   * list with a resource, or `null` if it resolves to no path.
   */
  getResourceUrl(resource: Resource): string | null
  /**
   * Validates the data of the form, view, dialog or panel
   * with its own data that the context belongs to, or only
   * the values whose data paths match `match`, and shows
   * their errors. Returns whether they are valid. Data paths
   * in `match` are relative to the item of the context, or
   * absolute with a leading `/`, and support `*` for one level
   * and `**` for zero or more levels, or for everything inside
   * at the end, e.g. `'items/*'` or `'items/**'`. Regular
   * expressions and functions match the absolute data paths.
   */
  validate(
    match?: string | string[] | RegExp | ((dataPath: string) => boolean)
  ): boolean
  /**
   * Like {@link SchemaContext.validate}, but without showing
   * the errors.
   */
  isValid(
    match?: string | string[] | RegExp | ((dataPath: string) => boolean)
  ): boolean
  /**
   * Returns the errors that the data of the form, view, dialog
   * or panel with its own data holds, from validation, from the
   * server and of fields, by the absolute data paths of their
   * values, or
   * only those at the data paths that match `match`, see
   * {@link SchemaContext.validate}. Returns `null` without
   * errors. Reactive, and it doesn't show or change them.
   */
  getErrors(
    match?: string | string[] | RegExp | ((dataPath: string) => boolean)
  ): Record<
    string,
    { message: string; keyword?: string; params?: Record<string, any> }[]
  > | null
  /**
   * Clears the errors of the data of the form, view, dialog
   * or panel with its own data that the context belongs to,
   * or only the errors at the data paths that match `match`
   * and beneath them, see {@link SchemaContext.validate}.
   */
  clearErrors(
    match?: string | string[] | RegExp | ((dataPath: string) => boolean)
  ): void
  /**
   * Marks the data of the form, view, dialog or panel with
   * its own data as dirty, e.g. after changing values in
   * place. Writes through `item`, `parentItem`, `rootItem`
   * and `value` of contexts make it dirty already.
   */
  markDirty(): void
  /**
   * Resets the data of the form, view, dialog or panel with
   * its own data to `data`, e.g. the response of a request,
   * like loaded data: deserialized, with defaults and
   * computed values, and clean. Values that `data` lacks are
   * reset too, except the item's id, type and position.
   * Without `data`, it resets to the defaults. Returns the
   * new data, which forms merge into their item to keep the
   * identity of its objects.
   */
  resetItem(data?: Record<string, any>): $Item
  /**
   * Merges `data`, e.g. values that the server changed, into
   * the data of the form, view, dialog or panel with its own
   * data, like loaded data: deserialized, with defaults and
   * computed values. Unlike `resetItem()`, only the values in
   * `data` change, the user's edits of other values stay, and
   * the data stays as clean or dirty as it is. Returns the
   * data.
   */
  mergeItem(data: Record<string, any>): $Item
  /**
   * Shows a modal dialog and resolves with the value that
   * it's closed with: its data when submitted, `undefined`
   * when cancelled, or the value of `closeDialog()`.
   */
  showDialog<$Result = unknown>(options: {
    fields?: Fields
    buttons?: Buttons<any>
    data?: Record<string, any>
    settings?: {
      /** The accessible label of the dialog. */
      label?: string
      /**
       * The maximum width of the dialog's content, without its padding: a
       * number in pixels, or a CSS length.
       *
       * @defaultValue `'35em'`
       */
      width?: number | string
      /**
       * The minimum width of the dialog's content, without its padding: a
       * number in pixels, or a CSS length. Narrow windows can make it
       * smaller.
       */
      minWidth?: number | string
      /** Whether clicking outside of the dialog closes it. */
      clickToClose?: boolean
      /**
       * The time in milliseconds that the dialog stays visible at least,
       * when it's submitted right after it opened, e.g. by a password
       * manager.
       *
       * @defaultValue `0`
       */
      minDuration?: number
    }
  }): Promise<$Result | undefined>
  /**
   * Closes the dialog that the context belongs to, and
   * resolves `showDialog()` with `value`. Throws outside
   * of dialogs.
   */
  closeDialog(value?: unknown): void
  /**
   * Asks for a confirmation in a dialog with the message, a Cancel button
   * and a button with the text of `action`, and resolves to whether it was
   * confirmed. The message is text, or HTML created with `html`.
   */
  confirm(
    message: string | Html,
    options?: {
      /** The text of the button to confirm. @defaultValue `'OK'` */
      action?: string
    }
  ): Promise<boolean>
  /**
   * Asks for a value in a dialog with a field of the type `type`, labelled
   * with the message, a Cancel button and a button with the text of `action`.
   * Resolves to the field's value once it validates, or to `undefined` when
   * cancelled. The message is text, or HTML created with `html`.
   */
  prompt<$Value = unknown>(
    message: string | Html,
    options?: {
      /** The text of the button to submit. @defaultValue `'OK'` */
      action?: string
      /** The initial value of the field. */
      value?: $Value
      /**
       * The type of the field, any type of component that holds a value.
       *
       * @defaultValue `'text'`
       */
      type?: string
    }
  ): Promise<$Value | undefined>
  /**
   * Shows the message in a dialog with a button with the text of `action`,
   * and resolves once it's closed, also with Escape. The message is text, or
   * HTML created with `html`.
   */
  alert(
    message: string | Html,
    options?: {
      /** The text of the button to close. @defaultValue `'OK'` */
      action?: string
    }
  ): Promise<void>
  /**
   * Displays a notification to the user, with the
   * paragraphs of `text`.
   */
  notify(options: {
    /** Notification style. @defaultValue `'info'` */
    type?: LiteralUnion<'warning' | 'error' | 'info' | 'success'>
    /**
     * Heading text, escaped like `text`. Defaults to
     * a label matching `type`.
     */
    title?: string
    /**
     * The original error object. When `type` is
     * `'error'`, this is logged to the console
     * alongside the message.
     */
    error?: unknown
    /**
     * Display duration in milliseconds. When omitted,
     * calculated automatically from content length.
     * Use `0` for sticky.
     */
    duration?: number
    /**
     * Body text, escaped, or HTML created with the
     * `html` template of `@ditojs/utils`. Each entry
     * is a paragraph, newlines in text become `<br>`,
     * and `false` and `null` entries are skipped.
     */
    text: OrArrayOf<string | Html | false | null>
  }): void
}

/**
 * The context of the admin, as `DitoAdmin.context`. `user`, `views` and
 * `flattenedViews` change with each login, and are reactive.
 */
export interface AdminContext {
  /** The admin API configuration. */
  readonly api: ApiConfig
  /** The settings of the `dito` object, e.g. `rootClass`. */
  readonly settings: NonNullable<GlobalConfig['settings']>
  /** Logs users in and out through the `api.users` resources. */
  readonly session: {
    /**
     * Asks for the credentials and logs in, again after
     * each failure, until it succeeds or the user cancels.
     */
    login(): Promise<SchemaContext['user']>
    /** Logs out, and resolves to whether it worked. */
    logout(): Promise<boolean>
    /** Fetches the user of the server's session. */
    fetchUser(): Promise<SchemaContext['user']>
    /**
     * Asks to log in if the session expired, and resolves to the user, or
     * `null` if the user cancels.
     */
    ensureUser(): Promise<SchemaContext['user']>
  }
  /** The logged in user, `null` when logged out. */
  readonly user: SchemaContext['user']
  /** All registered top-level views. */
  readonly views: Record<string, View>
  /** All views flattened into a single record. */
  readonly flattenedViews: Record<string, ViewSchema | PageSchema>
  showDialog: SchemaContext['showDialog']
  confirm: SchemaContext['confirm']
  prompt: SchemaContext['prompt']
  alert: SchemaContext['alert']
  notify: SchemaContext['notify']
}
