// Test harness that mounts schemas in the real Dito.js admin: `DitoAdmin`
// creates the app with its provides, plugins and directives, `DitoRoot` sets
// up the routes of the views, and `DitoView` or `DitoForm` own the data and its
// `DataModel`. Only the network is stubbed: `api.request()` answers the session
// request with a user, and passes all other requests to the test's `request()`,
// unless a real server answers them, see `mountAdmin()`.
import { vi, afterEach } from 'vitest'
import { nextTick, type ComponentPublicInstance } from 'vue'
import {
  VueWrapper,
  DOMWrapper,
  flushPromises,
  type BaseWrapper
} from '@vue/test-utils'
import type { DetachedWindowAPI } from 'happy-dom'
import { clone } from '@ditojs/utils'
import DitoAdmin from '../DitoAdmin.ts'
import DitoView from '../components/DitoView.vue'
import DitoForm from '../components/DitoForm.vue'
import DitoContainer from '../components/DitoContainer.vue'
import DitoSchema from '../components/DitoSchema.vue'
import { appendDataPath } from '../utils/data.ts'
import { request as sendRequest } from '../utils/request.ts'
import type { Capabilities } from '../utils/Session.ts'
import type { Data, Schema } from '../utils/types.ts'
import type { ApiConfig, Fields, RequestMethod } from '../schema/index.ts'

// The `vm` of test-utils, which also reads the state of script setup that the
// types of the components don't list:
export type Vm = ComponentPublicInstance & Record<string, any>
export type RequestOptions = Parameters<RequestMethod>[0]
// Answers requests with `{ data }`, or throws:
export type Request = (options: RequestOptions) => unknown
export type Admin = Awaited<ReturnType<typeof mountAdmin>>
export type MountResult = ReturnType<typeof createMountResult>
type Views = NonNullable<ConstructorParameters<typeof DitoAdmin>[1]>['views']

interface MountOptions {
  request?: Request | null
  server?: string | null
  path?: string
  api?: ApiConfig
  settings?: Record<string, any>
  capabilities?: Capabilities
  user?: { id: number; username: string } | null
  options?: Record<string, any>
}

const mountedAdmins = new Set<Admin>()
const confirmObservers = new Set<MutationObserver>()

// Unmounts all admins that are still mounted, see `mountAdmin()`. Called after
// each test, so tests don't need to clean up themselves.
afterEach(() => {
  for (const admin of mountedAdmins) {
    unmountAdmin(admin)
  }
  for (const observer of confirmObservers) {
    observer.disconnect()
  }
  confirmObservers.clear()
  vi.unstubAllGlobals()
})

// Mounts a view with the properties of `schema`, e.g. its `fields`, and
// sets `data` as the view's data. Views don't submit, use `mountForm()` for
// forms with a resource that load and submit an item.
// Returns the `wrapper` of the root, the reactive `data`, the view's
// `dataModel`, and the `view` and its `schemaComponent`.
export async function mountSchema({
  schema,
  data = {},
  ...options
}: { schema: Schema; data?: Data } & MountOptions) {
  const name = 'test'
  const admin = await mountAdmin({
    views: {
      [name]: { type: 'view', label: 'Test', ...schema }
    },
    ...options
  })
  await admin.navigate(`/${name}`)
  // The admin is at the view's route now:
  const view = admin.getRouteComponent(isView)!
  view.dataContext.resetItem(clone(data))
  await settle(view)
  return createMountResult(admin, view)
}

// Mounts a form with the properties of `schema`, e.g. its `fields`, for
// an item of a list with a resource, at `/items/1` when there's `data`, which
// the form loads as the item, or else at `/items/create`. Requests that the
// form makes for the item, e.g. to submit, are passed to `request()`, so the
// item isn't loaded through it. With a `path`, e.g. of a nested form, the admin
// starts there, as when reloading it, and returns its deepest form.
export async function mountForm({
  schema,
  data = null,
  request = null,
  path = null,
  ...options
}: {
  schema: Schema
  data?: Data | null
  request?: Request | null
  path?: string | null
} & Omit<MountOptions, 'request' | 'path'>) {
  const id = data?.id ?? 1
  const admin = await mountAdmin({
    views: {
      items: {
        type: 'view',
        field: {
          type: 'list',
          resource: { path: 'items' },
          form: { type: 'form', ...schema }
        }
      }
    },
    request(options) {
      const { method = 'get', url } = options
      if (method === 'get' && url === '/items') {
        return { data: data ? [{ id, ...data }] : [] }
      }
      if (method === 'get' && url === `/items/${id}` && data) {
        return { data: { id, ...clone(data) } }
      }
      return request?.(options)
    },
    path: path ?? '/',
    ...options
  })
  if (!path) {
    await admin.navigate(data ? `/items/${id}` : '/items/create')
  }
  // The admin is at the route of a form now:
  const form = admin.getRouteComponent(isForm)!
  await settle(form)
  return createMountResult(admin, form)
}

// Mounts `DitoAdmin` with `views` into a new element in the document, and
// waits until the views are resolved and their routes are set up, or until it
// asks to log in. `request(options)` handles the API requests other than the
// requests of the session, and returns the response as `{ data }` or throws.
// With the URL of a `server`, e.g. of a scenario's app, the server answers all
// requests instead. The admin starts at `path`. `api` is merged into the API
// settings, e.g. `api.defaults` or `api.formats`, `settings` are the ones of
// the `dito` object, and `capabilities` those of the users API, which they
// override with a `server`. `user` is the logged-in user, `null` for none.
export async function mountAdmin({
  views,
  request = null,
  server = null,
  path = '/',
  api = {},
  settings = {},
  capabilities = {},
  user = { id: 1, username: 'tester' },
  options = {}
}: { views: Views } & MountOptions) {
  if (server) {
    // Run the admin on the server's origin, which keeps its session cookie:
    const { happyDOM } = window as typeof window & {
      happyDOM: DetachedWindowAPI
    }
    happyDOM.setURL(server)
  }
  // The router uses the web history, reset it to start at `path`:
  window.history.replaceState(null, '', path)
  const element = document.createElement('div')
  document.body.appendChild(element)
  const requestStub = vi.fn(async (options: RequestOptions) => {
    const { method = 'get', url } = options
    if (method === 'get' && url === '/users/self') {
      return { data: user && { ...user } }
    } else if (method === 'get' && url === '/users/capabilities') {
      return { data: capabilities }
    }
    if (!request) {
      throw new Error(`Unexpected request: ${method} ${url}`)
    }
    return request(options)
  })
  // `createAdmin()` provides the `dito` object as `window.dito` too:
  window.dito = { base: '/', api: {}, settings }
  const dito: DitoAdmin = new DitoAdmin(element, {
    dito: window.dito,
    api: server
      ? {
          url: '/',
          ...api,
          // Unlike browsers, happy-dom caches responses without cache headers:
          headers: { 'Cache-Control': 'no-cache', ...api.headers },
          async request<T>(options: RequestOptions) {
            // The admin sends its first requests while it's constructed:
            await null
            const response = await sendRequest<T>(dito.api, options)
            if (options.url?.endsWith('/capabilities')) {
              Object.assign(response.data as object, capabilities)
            }
            return response
          }
        }
      : // The admin only reads the `data` of the responses:
        { url: '/', ...api, request: requestStub as RequestMethod },
    views,
    ...options
  })
  const { app, context } = dito
  const { router } = context
  // `app` is mounted, with the `root` ref of its render function:
  const wrapper = new VueWrapper(
    app,
    app._instance!.proxy!.$refs.root as ComponentPublicInstance
  )
  // The `vm` of test-utils, which reads the state of script setup:
  const root = wrapper.vm as Vm
  // Wait for `DitoRoot` to fetch the user and add the routes of the views, or
  // to ask to log in:
  await vi.waitFor(() => {
    if (!context.routeTree && !element.querySelector('.dito-dialog')) {
      throw new Error('Views not resolved yet')
    }
  })
  const routeComponentsByInstance = new WeakMap<object, Vm>()
  const admin = {
    dito,
    app,
    context,
    router,
    root,
    element,
    request: requestStub,
    wrapper,

    async navigate(path: string) {
      await router.push(path)
      await flushPromises()
    },

    // Returns the route components by route level that match `filter()`,
    // through the `vm` of test-utils, which reads the state of script setup.
    // Each wrapper has a new `vm`, so keep the first one of each instance:
    getRouteComponents(
      filter: (component: Vm) => boolean = () => true
    ): Vm[] {
      const components = [DitoView, DitoForm].flatMap(component =>
        wrapper.findAllComponents(component).map(({ vm }: { vm: Vm }) => {
          if (!routeComponentsByInstance.has(vm.$)) {
            routeComponentsByInstance.set(vm.$, vm)
          }
          return routeComponentsByInstance.get(vm.$)!
        })
      )
      return context.routes
        .map(route =>
          components.find(({ routeContext }) => routeContext === route)
        )
        .filter(component => component && filter(component)) as Vm[]
    },

    // Returns the route component of the deepest route level that matches
    // `filter()`, e.g. the open form.
    getRouteComponent(filter?: (component: Vm) => boolean): Vm | null {
      return admin.getRouteComponents(filter).at(-1) ?? null
    },

    // Returns the container of the first type component in the data of
    // `routeComponent` that displays the value at `dataPath`, e.g.
    // `authors/0/name`. Unnested components, e.g. sections, are found by the
    // data path of their parent and their name, e.g. `authors/0/details`.
    getContainer(routeComponent: Vm, dataPath: string): Vm | null {
      const containers = wrapper
        .findAllComponents(DitoContainer)
        .map(({ vm }): Vm => vm)
        .filter(
          ({ field }) => (
            field.services.dataContext === routeComponent.dataContext
          )
        )
      return (
        containers.find(
          container => container.nested && container.dataPath === dataPath
        ) ??
        containers.find(
          container => (
            !container.nested && (
              appendDataPath(container.dataPath, container.schema.name) ===
              dataPath
            )
          )
        ) ??
        null
      )
    },

    // Returns the type component of the container, see `getContainer()`,
    // through the `vm` of test-utils, as refs hide the state of script setup.
    getComponent(routeComponent: Vm, dataPath: string): Vm | null {
      const component = admin.getContainer(routeComponent, dataPath)?.$refs
        .component as Vm | undefined
      return component ? new VueWrapper(app, component.$.proxy!).vm : null
    },

    // Returns the context of the field of the container, see `getContainer()`.
    getContext(routeComponent: Vm, dataPath: string) {
      return admin.getContainer(routeComponent, dataPath)?.field.context ?? null
    },

    // Returns the schema component that displays the data of `routeComponent`,
    // the first one of its data context:
    getSchemaComponent(routeComponent: Vm): Vm | null {
      return (
        wrapper
          .findAllComponents(DitoSchema)
          .find(
            ({ vm }: { vm: Vm }) => (
              vm.dataContext === routeComponent.dataContext
            )
          )?.vm ?? null
      )
    }
  }
  mountedAdmins.add(admin)
  return admin
}

// Mounts an admin with a `genres` view, which lists the options that editable
// components edit in their forms, see `DitoOptionsEditButtons`, and navigates
// to a `test` view with `fields` and `data`.
// Returns the `admin` and the `view`.
export async function mountAdminWithGenresView({
  fields,
  data = {}
}: {
  fields: Fields
  data?: Data
}) {
  const admin = await mountAdmin({
    views: {
      genres: {
        type: 'view',
        field: {
          type: 'list',
          resource: { path: 'genres' },
          form: { type: 'form', fields: { name: { type: 'text' } } }
        }
      },
      test: { type: 'view', label: 'Test', fields }
    }
  })
  await admin.navigate('/test')
  // The admin is at the view's route now:
  const view = admin.getRouteComponent(isView)!
  view.dataContext.resetItem(data)
  await settle(view)
  return { admin, view }
}

export function unmountAdmin(admin: Admin) {
  mountedAdmins.delete(admin)
  admin.app.unmount()
  admin.element.remove()
}

// Tell the route components of views and forms apart, e.g. in
// `admin.getRouteComponent(isForm)`:
export function isView(component: Vm) {
  return !component.routeContext.isForm
}

export function isForm(component: Vm) {
  return component.routeContext.isForm
}

// Waits until rendering, events and requests are done, and the data model of
// `component` settled, i.e. its options and data schemas are loaded and the
// computed values are written into the data.
export async function settle(component: Vm) {
  await flushPromises()
  await component.dataContext?.model.waitUntilSettled()
  await flushPromises()
  await nextTick()
}

// Answers the confirmation dialogs, e.g. to delete items, see `confirm()` in
// `utils/dialogs.ts`: Once a dialog shows, the returned mock is called with the
// text of its message, and its return value decides whether to click the
// confirm or the cancel button. Change the answer and check the questions
// through the mock. The answering stops after each test.
export function stubConfirm(answer = true) {
  const confirm = vi.fn<(message: string | null) => boolean>(() => answer)
  const observer = new MutationObserver(() => {
    for (const message of document.querySelectorAll<HTMLElement>(
      '.dito-dialog .dito-confirm-message:not([data-answered])'
    )) {
      message.dataset.answered = ''
      // Messages are in dialogs with both buttons, see the selector:
      const dialog = message.closest('.dito-dialog')!
      const button = confirm(message.textContent)
        ? dialog.querySelector<HTMLElement>('button[type="submit"]')!
        : dialog.querySelector<HTMLElement>('.dito-button--cancel')!
      button.click()
    }
  })
  observer.observe(document.body, { childList: true, subtree: true })
  confirmObservers.add(observer)
  return confirm
}

// Enters `value` into the input or textarea of `wrapper` like a user does:
// Unlike `setValue()`, which triggers `change` right after `input`, the
// `change` event is triggered once the input updated the data, as in browsers.
export async function enterValue(
  wrapper: DOMWrapper<HTMLInputElement | HTMLTextAreaElement>,
  value: string
) {
  wrapper.element.value = value
  await wrapper.trigger('input')
  await flushPromises()
  await wrapper.trigger('change')
  await flushPromises()
}

// The label of the `.dito-dialog` wrapper, the text of the title that labels
// its `role="dialog"` element:
export function getDialogLabel(dialog: DOMWrapper<Element>) {
  const id = dialog.find('[role="dialog"]').attributes('aria-labelledby')
  return dialog.find(`[id="${id}"]`).text()
}

// Clicks the first info in `wrapper`, and returns the content of its popup,
// which is in the pane or else next to the info:
export async function openInfo(wrapper: BaseWrapper<Node>) {
  const info = wrapper.find('.dito-info')
  await info.trigger('click')
  await flushPromises()
  const id = info.attributes('aria-controls')
  return (info.element.getRootNode() as ParentNode).querySelector<HTMLElement>(
    `[id="${id}"] .dito-info__content`
  )!
}

function createMountResult(admin: Admin, routeComponent: Vm) {
  const { wrapper } = admin
  // Route components display their data in a schema component:
  const schemaComponent = admin.getSchemaComponent(routeComponent)!

  // Returns the first type component of the route component's data that
  // displays the value at `dataPath`, e.g. `authors/0/name`. Unnested
  // components, e.g. sections, are found by the data path of their parent and
  // their name, e.g. `authors/0/details`.
  const getComponent = (dataPath: string) =>
    admin.getComponent(routeComponent, dataPath)

  // Returns the context of the component at `dataPath`.
  const getContext = (dataPath: string) =>
    admin.getContext(routeComponent, dataPath)

  // Focuses the component at `dataPath`, revealing it first, as showing its
  // errors does.
  const focusField = (dataPath: string) =>
    routeComponent.dataContext.componentTree.reveal(
      admin.getContainer(routeComponent, dataPath)!.componentPath,
      { focus: true }
    )

  // Returns a wrapper of `element`, or an empty one that doesn't exist:
  const wrapElement = (element: Element | null | undefined) =>
    element ? new DOMWrapper(element) : wrapper.find('.dito-missing-element')

  // Returns the wrapper of the element of the component at `dataPath`.
  const findField = (dataPath: string) =>
    wrapElement(getComponent(dataPath)?.$el)

  // Returns the wrapper of the container of the component at `dataPath`,
  // with its label, the component and its errors.
  const findContainer = (dataPath: string) =>
    wrapElement(getComponent(dataPath)?.$el?.closest?.('.dito-container'))

  // Returns the error messages that the component at `dataPath` displays.
  const getErrors = (dataPath: string) => {
    const container = findContainer(dataPath)
    return container.exists()
      ? container.findAll('.dito-errors li').map(item => item.text())
      : []
  }

  // Clicks the submit button of the form, see `mountForm()`, and returns the
  // data that it sent, or `null` if it didn't send any, e.g. when the data is
  // invalid.
  const submit = async () => {
    const callCount = admin.request.mock.calls.length
    await wrapper
      .find('.dito-buttons--main button[type="submit"]')
      .trigger('click')
    await settle(routeComponent)
    const call = admin.request.mock.calls
      .slice(callCount)
      .find(([{ method = 'get' }]) => method !== 'get')
    return (call?.[0].data as Data | undefined) ?? null
  }

  return {
    admin,
    wrapper,
    routeComponent,
    schemaComponent,
    dataModel: routeComponent.dataContext.model,
    request: admin.request,
    get data() {
      return routeComponent.data
    },
    // Waits until the data model settled, see `settle()`.
    settle: () => settle(routeComponent),
    getComponent,
    getContext,
    focusField,
    findField,
    findContainer,
    getErrors,
    submit
  }
}
