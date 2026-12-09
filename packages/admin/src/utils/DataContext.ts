import { nextTick, shallowReactive } from 'vue'
import {
  isEmpty,
  labelize,
  normalizeDataPath,
  parseDataPath
} from '@ditojs/utils'
import SchemaContext from '../SchemaContext.ts'
import { ComponentTree } from './ComponentTree.ts'
import { appendDataPath, getRelativeDataPath } from './data.ts'
import { getText } from './html.ts'
import { getLabel } from './schema/value.ts'
import {
  getDataPathMatcher,
  getMatchingValidationErrors,
  type DataPathMatch
} from './schema/validation.ts'
import { getDataValidationErrors } from './schema/data.ts'
import type { DataModel } from './DataModel.ts'
import type { ValueError } from './DataErrors.ts'
import type { SubmitButton, SubmitOptions } from './ResourceContext.ts'
import type { Services } from './services.ts'
import type { SourceContext } from './SourceContext.ts'
import type { Data, Schema } from './types.ts'

type Errors = Record<string, ValueError[]>

// Without a button, forms submit with their submit button:
type Submit = (
  button: SubmitButton | null,
  options?: SubmitOptions
) => Promise<boolean>

// The data of a view, form, dialog or panel with its own data, and its state.
export interface DataContext {
  // The model that holds the data, the parent's in forms that edit its item:
  readonly model: DataModel
  readonly services: Services
  // The schema that displays the data at `dataPath`, at `componentPath`:
  readonly schema: Schema
  readonly data: Data | null
  readonly dataPath: string
  readonly componentPath: string
  // The components of the data, mounted or not:
  readonly componentTree: ComponentTree
  readonly isDirty: boolean
  readonly isCreating: boolean
  readonly hasData: boolean
  // The sources in the data, e.g. to reload the list of a saved item:
  readonly sources: Set<SourceContext>
  // Dialogs and the containers in them, e.g. panels with their own data:
  readonly closeDialog: ((value?: unknown) => void) | null
  // The responses of `request({ cache: 'local' })`:
  readonly loadCache: Record<string, Promise<unknown>> | null
  // Forms and the containers in them, e.g. panels with their own data:
  readonly submit: Submit | null
  // The verbs of forms that submit through it, e.g. `save` or `create`:
  readonly verbs: Record<string, string> | null
  validate(match?: DataPathMatch): boolean
  verify(match?: DataPathMatch): boolean
  getErrors(match?: DataPathMatch): Errors | null
  clearErrors(match?: DataPathMatch): void
  showValidationErrors(errors: Errors, dataPath?: string): Promise<void>
  revealErrors(): Promise<string[]>
  reveal(dataPaths: string[], options: { focus: boolean }): Promise<string[]>
  markEdited(): void
  resetItem(data: any): any
  mergeItem(data: any): any
}

export interface DataContextOptions {
  getModel(): DataModel
  services: Services
  getSchema(): Schema
  getData(): Data | null
  getDataPath(): string
  getComponentPath(): string
  isCreating(): boolean
  closeDialog: ((value?: unknown) => void) | null
  loadCache: Record<string, Promise<unknown>> | null
  submit: Submit | null
  getVerbs(): Record<string, string> | null
  resetItem(data: any): any
  mergeItem(data: any): any
  // Forms take over the errors of their item in the parent's data:
  copyErrors?: () => void
  // The store of the schema that displays the data:
  store: Record<string, any>
}

export function createDataContext({
  getModel,
  services,
  getSchema,
  getData,
  getDataPath,
  getComponentPath,
  isCreating,
  closeDialog,
  loadCache,
  submit,
  getVerbs,
  resetItem,
  mergeItem,
  copyErrors,
  store
}: DataContextOptions): DataContext {
  // Validate the data, not the mounted components, to include collapsed
  // schemas and closed nested forms:
  const getValidationErrors = (match?: DataPathMatch): Errors | null => {
    const { schema, data, dataPath, model } = context
    const errors = data
      ? getDataValidationErrors(schema, data, {
          dataPath,
          services,
          rootData: model.rootData
        })
      : null
    return match ? getMatchingValidationErrors(errors, match) : errors
  }

  // Notify the errors that no mounted component displays once they're revealed:
  const showErrors = async (
    errors: Errors,
    {
      dataPath = context.dataPath,
      server = false,
      match
    }: { dataPath?: string; server?: boolean; match?: DataPathMatch } = {}
  ) => {
    const fieldDataPaths = context.model.errors.replace(errors, {
      dataPath,
      server,
      isMatchingDataPath: match ? getDataPathMatcher(match) : null
    })
    const displayedDataPaths = await revealDataPaths(
      [...new Set(Object.values(fieldDataPaths))],
      { focus: true, revealInForm: dataContext => dataContext.revealErrors() }
    )
    if (!isEmpty(errors)) {
      // The label of the data's schema, also for the errors of its sources:
      const { schema, data } = context
      const label = getText(
        getLabel(
          schema,
          new SchemaContext(services, {
            schema,
            nested: false,
            data,
            dataPath: context.dataPath
          })
        )
      )
      const messages = Object.entries(errors)
        .filter(
          ([dataPath]) => !displayedDataPaths.includes(fieldDataPaths[dataPath])
        )
        .flatMap(([dataPath, errs]) => {
          const field = labelize(parseDataPath(dataPath).pop())
          const prefix = field ? `The field ${field}` : `The ${label}`
          return errs.map(({ message }) => `${prefix} ${message}`)
        })
      services.adminContext.notify({
        type: 'error',
        title: 'Validation Errors',
        text: messages.join('\n') || 'Please correct the highlighted errors.'
      })
    }
  }

  // Reveal the fields at `dataPaths`, and return the data paths of the ones
  // that mounted components display then. Fields in the forms of nested routes
  // open the form, where `revealInForm()` reveals them:
  const revealDataPaths = async (
    dataPaths: string[],
    {
      focus,
      revealInForm
    }: {
      focus: boolean
      revealInForm: (dataContext: DataContext) => Promise<string[]>
    }
  ) => {
    const { adminContext, routeContext } = services
    const { router, routes } = adminContext
    const [firstDataPath] = dataPaths
    // Let collapsed schemas render their content hidden, also the widgets that
    // lay out the properties of fields:
    await nextTick()
    // Routed sources display errors in the forms of their items, which their
    // component paths lead to. Dialogs and panels with their own data aren't
    // part of routes:
    const getFormRoute = (componentPath: string) =>
      routeContext?.dataContext === context
        ? routeContext.getFormRoute(componentPath)
        : null
    // Without a component that displays it, the first source that holds the
    // value opens the form of its item:
    const getSourceFormRoute = (dataPath: string) => {
      for (const source of context.sources) {
        const path = getRelativeDataPath(dataPath, source.dataPath)
        const formRoute = path
          ? getFormRoute(appendDataPath(source.componentPath, path))
          : null
        if (formRoute) return formRoute
      }
      return null
    }
    // The components that display the fields, mounted or not: the widgets
    // that lay out their properties, or else their own:
    const entriesByDataPath = new Map(
      dataPaths.map(dataPath => [
        dataPath,
        componentTree
          .getFieldNodes(dataPath)
          .flatMap(node =>
            node.leaves.size > 0
              ? [...node.leaves].map(leaf => leaf.componentPath)
              : [node.componentPath]
          )
          .map(componentPath => ({
            componentPath,
            formRoute: getFormRoute(componentPath)
          }))
      ])
    )
    // The first component that can display the first value wins:
    const [firstEntry] = entriesByDataPath.get(firstDataPath) ?? []
    const formRoute = firstEntry
      ? firstEntry.formRoute
      : firstDataPath
        ? getSourceFormRoute(firstDataPath)
        : null
    const displayedDataPaths: string[] = []
    if (formRoute) {
      const findRoute = () =>
        routes.find(route => route.path === formRoute.path)
      // The form may be open already, e.g. a nested form in one of its tabs:
      const failure = findRoute()?.isLastRoute
        ? null
        : await router.push({ path: formRoute.path })
      if (!failure) {
        await nextTick()
        // Select the tab and open the sections that hold the source of the
        // form, also when its route was open already, e.g. while another tab
        // was selected:
        const claim = routeContext?.childClaim
        if (claim) {
          await componentTree.reveal(claim.location.componentPath, {
            select: true
          })
        }
        const route = findRoute()
        if (route) {
          displayedDataPaths.push(...(await revealInForm(route.dataContext)))
        }
      }
    }
    // The components of this data, which display the values once they're
    // revealed and mounted:
    const componentPathsByDataPath = new Map(
      [...entriesByDataPath].map(([dataPath, entries]) => [
        dataPath,
        entries
          .filter(({ formRoute }) => !formRoute)
          .map(({ componentPath }) => componentPath)
      ])
    )
    const isMounted = (componentPath: string) =>
      componentTree.getNode(componentPath).isMounted
    if (!formRoute) {
      // Reveal them, and select or focus the first one that is mounted then:
      const componentPaths = [...componentPathsByDataPath.values()].flat()
      for (const componentPath of componentPaths) {
        await componentTree.reveal(componentPath)
      }
      const componentPath = componentPaths.find(isMounted)
      if (componentPath) {
        await componentTree.reveal(componentPath, { focus, select: true })
      }
    }
    return [
      ...displayedDataPaths,
      ...dataPaths.filter(dataPath =>
        componentPathsByDataPath.get(dataPath)!.some(isMounted)
      )
    ]
  }

  const context: DataContext = shallowReactive({
    get model() {
      return getModel()
    },

    services,

    get schema() {
      return getSchema()
    },

    get data() {
      return getData()
    },

    get dataPath() {
      return getDataPath()
    },

    get componentPath() {
      return getComponentPath()
    },

    get componentTree() {
      return componentTree
    },

    get isDirty() {
      return getModel().isDirty
    },

    get isCreating() {
      return isCreating()
    },

    get hasData() {
      return !!getData()
    },

    sources: shallowReactive(new Set<SourceContext>()),
    closeDialog,
    loadCache,
    submit,

    get verbs() {
      return getVerbs()
    },

    validate(match?: DataPathMatch) {
      const errors = getValidationErrors(match)
      showErrors(errors ?? {}, { match }).catch(console.error)
      return !errors
    },

    verify(match?: DataPathMatch) {
      return !getValidationErrors(match)
    },

    // The errors that the model holds, by the data paths of their values:
    getErrors(match?: DataPathMatch) {
      const model = getModel()
      const errors: Errors = {}
      const addError = (dataPath: string, error: ValueError) => {
        errors[dataPath] = [...(errors[dataPath] ?? []), error]
      }
      for (const dataPath of model.errors.getDataPaths(getDataPath())) {
        for (const { path, ...error } of model.errors.get(dataPath) ?? []) {
          addError(path ? appendDataPath(dataPath, path) : dataPath, error)
        }
        for (const message of model.errors.getFieldMessages(dataPath) ?? []) {
          addError(dataPath, { message })
        }
      }
      return match
        ? getMatchingValidationErrors(errors, match)
        : isEmpty(errors)
          ? null
          : errors
    },

    // Clear the errors at the matching data paths and beneath them:
    clearErrors(match?: DataPathMatch) {
      const model = getModel()
      if (match) {
        const isMatchingDataPath = getDataPathMatcher(match)
        const isWithinMatch = (dataPath: string) => {
          const path = parseDataPath(dataPath)
          return path.some((_, index) =>
            isMatchingDataPath(normalizeDataPath(path.slice(0, index + 1)))
          )
        }
        for (const dataPath of model.errors.getDataPaths(getDataPath())) {
          if (isWithinMatch(dataPath)) {
            model.errors.clear(dataPath)
          }
        }
      } else {
        model.errors.clear(getDataPath())
      }
    },

    // Show the server's errors of the data that was sent, at `dataPath`. Their
    // paths in property access notation lack the data path of the sent data:
    showValidationErrors(errors: Errors, dataPath = getDataPath()) {
      return showErrors(
        Object.fromEntries(
          Object.entries(errors).map(([path, errs]) => [
            normalizeDataPath(appendDataPath(dataPath, path)),
            errs
          ])
        ),
        { dataPath, server: true }
      )
    },

    // Forms take over the errors of their item first, also when they're open
    // already, e.g. when their parent shows its errors:
    revealErrors() {
      copyErrors?.()
      return revealDataPaths(getModel().errors.getDataPaths(getDataPath()), {
        focus: true,
        revealInForm: dataContext => dataContext.revealErrors()
      })
    },

    reveal(dataPaths: string[], { focus }: { focus: boolean }) {
      return revealDataPaths(dataPaths, {
        focus,
        revealInForm: dataContext => dataContext.reveal(dataPaths, { focus })
      })
    },

    markEdited() {
      getModel().markEdited()
    },

    resetItem,
    mergeItem
  })
  const componentTree = new ComponentTree(context, store)
  return context
}
