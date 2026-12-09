import { computed, shallowRef, type ComputedRef } from 'vue'
import { isObject, isFunction, isPromise } from '@ditojs/utils'
import { toModelData } from './data.ts'
import type { Context } from './schema/types.ts'

// A function that loads the value, or a promise of it:
type PromiseOrLoader = Promise<unknown> | ((context: Context) => unknown)

interface FinishedLoad {
  promiseOrLoader: PromiseOrLoader | null
  value: unknown
  error: unknown
}

// Resolve data schemas, `{ data, dataPath }`, lazily: nothing loads before
// `value` or `isLoading` is read. `data()` can return a function that loads the
// value, e.g. `({ item: { id } }) => async () => load(id)`, so loads only start
// again when the dependencies of `data()` change. Outdated loads are discarded.
export class DataSchemaResolver {
  dataSchema: { data?: unknown; dataPath?: string }
  createContext: () => Context
  onLoadStart: ((promise: Promise<unknown>) => void) | null
  // The values of `data()` can be of any type:
  valueOrPromiseOrLoader: ComputedRef<any>
  valueOrUndefinedWhileLoading: ComputedRef<any>
  currentPromiseOrLoader: PromiseOrLoader | null = null
  // Resolves once the current load finished:
  currentLoadPromise: Promise<void> | null = null
  lastFinishedLoad = shallowRef<FinishedLoad>({
    promiseOrLoader: null,
    value: undefined,
    error: null
  })

  constructor(
    dataSchema: unknown,
    {
      createContext,
      onLoadStart = null
    }: {
      createContext: () => Context
      onLoadStart?: ((promise: Promise<unknown>) => void) | null
    }
  ) {
    this.dataSchema = isObject(dataSchema) ? dataSchema : { data: dataSchema }
    this.createContext = createContext
    this.onLoadStart = onLoadStart
    this.valueOrPromiseOrLoader = computed(() =>
      this.getValueOrPromiseOrLoader()
    )
    // Data that `data()` returns through contexts is editable, see
    // `toModelData()`:
    this.valueOrUndefinedWhileLoading = computed(() =>
      toModelData(this.getValueOrStartLoad())
    )
  }

  get value(): any {
    return this.valueOrUndefinedWhileLoading.value
  }

  get isLoading(): boolean {
    // Read `value` first, so that its loading starts:
    if (this.value !== undefined) {
      return false
    }
    const valueOrPromiseOrLoader = this.valueOrPromiseOrLoader.value
    return (
      isPromiseOrLoader(valueOrPromiseOrLoader) &&
      this.lastFinishedLoad.value.promiseOrLoader !== valueOrPromiseOrLoader
    )
  }

  // Also wait for the loads that replace outdated ones:
  async waitForValue(): Promise<any> {
    while (this.isLoading) {
      await this.currentLoadPromise
    }
    return this.value
  }

  // The error of the last load, if it failed and isn't outdated:
  get lastLoadError(): unknown {
    const { promiseOrLoader, error } = this.lastFinishedLoad.value
    return promiseOrLoader === this.valueOrPromiseOrLoader.value ? error : null
  }

  getValueOrPromiseOrLoader(): any {
    const { data, dataPath } = this.dataSchema
    if (data !== undefined) {
      return isFunction(data) ? data(this.createContext()) : data
    } else if (dataPath) {
      return this.createContext().getValueAt(dataPath)
    }
  }

  getValueOrStartLoad(): any {
    const valueOrPromiseOrLoader = this.valueOrPromiseOrLoader.value
    if (!isPromiseOrLoader(valueOrPromiseOrLoader)) {
      return valueOrPromiseOrLoader
    }
    const { promiseOrLoader, value } = this.lastFinishedLoad.value
    if (promiseOrLoader === valueOrPromiseOrLoader) {
      return value
    }
    if (this.currentPromiseOrLoader !== valueOrPromiseOrLoader) {
      this.startLoad(valueOrPromiseOrLoader)
    }
    return undefined
  }

  startLoad(promiseOrLoader: PromiseOrLoader): void {
    this.currentPromiseOrLoader = promiseOrLoader
    const context = this.createContext()
    // Keep the result unless the load is outdated:
    const finishLoad = (value: unknown, error: unknown = null) => {
      if (this.currentPromiseOrLoader === promiseOrLoader) {
        this.lastFinishedLoad.value = { promiseOrLoader, value, error }
      }
    }
    // Call loaders in a microtask, outside of the computed property that
    // started the load, so they don't add to its dependencies:
    const promise = Promise.resolve()
      .then(() =>
        isFunction(promiseOrLoader) ? promiseOrLoader(context) : promiseOrLoader
      )
      .then(value => finishLoad(value))
      .catch(error => {
        console.error(error)
        finishLoad(undefined, error)
      })
    this.currentLoadPromise = promise
    this.onLoadStart?.(promise)
  }
}

function isPromiseOrLoader(
  valueOrPromiseOrLoader: unknown
): valueOrPromiseOrLoader is PromiseOrLoader {
  return isFunction(valueOrPromiseOrLoader) || isPromise(valueOrPromiseOrLoader)
}
