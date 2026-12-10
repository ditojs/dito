import type { ObjectDirective } from 'vue'
import { asArray } from '@ditojs/utils'

type ResizeHandler = (event: ResizeObserverEntry) => void

export default {
  mounted(node, binding) {
    observeResize(node, binding.value)
  },

  unmounted(node, binding) {
    unobserveResize(node, binding.value)
  }
} satisfies ObjectDirective<Element, ResizeHandler>

export function observeResize(
  node: Element,
  handler: ResizeHandler,
  options?: ResizeObserverOptions
): void {
  Observer.getObserver(options).observe(node, handler)
}

export function unobserveResize(
  node: Element,
  handler: ResizeHandler,
  options?: ResizeObserverOptions
): void {
  Observer.getObserver(options).unobserve(node, handler)
}

export const isResizeSupported = typeof ResizeObserver !== 'undefined'

const observers: Record<string, Observer> = {}

class Observer {
  key: string
  options: ResizeObserverOptions
  observer: ResizeObserver | null
  handlersByNode = new WeakMap<Element, Set<ResizeHandler>>()
  nodeCount = 0

  constructor(key: string, options: ResizeObserverOptions) {
    this.key = key
    this.options = options
    this.observer = isResizeSupported
      ? new ResizeObserver(entries => this.handle(entries))
      : null
  }

  observe(node: Element, handler: ResizeHandler) {
    let handlers = this.handlersByNode.get(node)
    if (!handlers) {
      handlers = new Set()
      this.handlersByNode.set(node, handlers)
      this.observer?.observe(node, this.options)
      this.nodeCount++
    }
    handlers.add(handler)
  }

  unobserve(node: Element, handler: ResizeHandler) {
    const handlers = this.handlersByNode.get(node)
    if (handlers?.delete(handler) && handlers.size === 0) {
      this.handlersByNode.delete(node)
      this.observer?.unobserve(node)
      if (--this.nodeCount === 0) {
        delete observers[this.key]
      }
    }
  }

  handle(entries: ResizeObserverEntry[]) {
    for (const entry of entries) {
      const handlers = this.handlersByNode.get(entry.target)
      if (handlers) {
        const event = {
          target: entry.target,
          contentRect: entry.contentRect,
          // Use `asArray` since Firefox before v92 returns these as objects:
          borderBoxSize: asArray(entry.borderBoxSize),
          contentBoxSize: asArray(entry.contentBoxSize),
          devicePixelContentBoxSize: asArray(entry.devicePixelContentBoxSize)
        }
        for (const handler of handlers) {
          handler(event)
        }
      }
    }
  }

  static getObserver({ box = 'content-box' }: ResizeObserverOptions = {}) {
    const options = { box }
    const key = JSON.stringify(options)
    observers[key] ||= new Observer(key, options)
    return observers[key]
  }
}
