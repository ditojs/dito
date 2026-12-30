import type { Component as VueComponent } from 'vue'
import type {
  Loadable,
  LoadableSchema,
  LoadableSchemas
} from '../utils/types.ts'
import type {
  Field,
  Fields,
  Resolvable,
  RouteSchemaBase,
  TextOrHtml
} from './field.ts'
import type { SchemaValue } from './context.ts'
import type { TabSchema } from './form.ts'

export interface MenuSchema<$Item = any> {
  type: 'menu'
  /**
   * The label shown in the navigation menu.
   */
  label?: string
  /**
   * The name of the menu group.
   *
   * @defaultValue Camelized from `label`.
   */
  name?: string
  /**
   * The URL path that the paths of the views start with.
   *
   * @defaultValue The normalized name.
   */
  path?: string
  /**
   * Conditionally display the group in the menu. Otherwise, the URLs of its
   * views redirect to the start page.
   */
  if?: SchemaValue<{}, {}, boolean>
  /**
   * Sub-views shown as menu items under this group, also as an array of views
   * with names, e.g. of dynamic imports of modules that export one view by
   * name.
   */
  items: Loadable<
    | Record<string, LoadableSchema<View<$Item>>>
    | LoadableSchema<View<$Item>>[]
  >
}

export type View<$Item = any> =
  | ViewSchema<$Item>
  | PageSchema
  | MenuSchema<$Item>

export interface ViewSchema<$Item = any> extends RouteSchemaBase<$Item> {
  type: 'view'
  /**
   * The label shown in the navigation menu.
   *
   * @defaultValue The title-cased view name.
   */
  label?: SchemaValue<$Item, {}, TextOrHtml>
  /**
   * The URL path for the view.
   */
  path?: string
  /**
   * The name of the view.
   */
  name?: string
  /**
   * Display several schemas in different tabs within
   * the view.
   */
  tabs?: LoadableSchemas<
    // Tabs of views can also display a single field, as views do:
    TabSchema<$Item> & Pick<ViewSchema<$Item>, 'field'>
  >
  /**
   * The single field that the view displays instead of `fields`, e.g. a list.
   */
  field?: Field<$Item>
  /** The view's fields. */
  fields?: Fields<$Item>
}

/**
 * A view whose content is a Vue component, without data or a form of its own.
 * The component reads the params of the page's `path` with vue-router's
 * `useRoute()`, and its context with `useDitoContext()`.
 */
export interface PageSchema {
  type: 'page'
  /**
   * The label shown in the navigation menu and the trail.
   *
   * @defaultValue The title-cased page name.
   */
  label?: SchemaValue<{}, {}, TextOrHtml>
  /**
   * The URL path of the page, with route params, e.g. `'products/:id'`.
   * Pages with required params have no menu item.
   */
  path?: string
  /**
   * The name of the page.
   */
  name?: string
  /**
   * The Vue component that the page displays.
   */
  component: Resolvable<VueComponent>
  /**
   * Custom breadcrumb text shown in page navigation.
   *
   * @defaultValue The label.
   */
  breadcrumb?: string
  /**
   * Conditionally display this page.
   */
  if?: SchemaValue<{}, {}, boolean>
}
