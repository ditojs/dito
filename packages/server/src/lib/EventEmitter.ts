import eventemitter2 from 'eventemitter2'
import type {
  EventEmitter2 as EventEmitter2Class,
  ConstructorOptions,
  ListenerFn,
  event,
  eventNS
} from 'eventemitter2'
import { isPlainObject, isString, isArray, asArray } from '@ditojs/utils'

// NOTE: Under nodenext, eventemitter2's types make its default export the
// module instead of the class, so we type it for the emitted declarations:
const EventEmitter2: typeof EventEmitter2Class = eventemitter2

type OrArrayOf<T> = T | T[]
type Events = event | eventNS | Record<string, ListenerFn>

export type EventCallbacks = Record<string, OrArrayOf<OrArrayOf<ListenerFn>>>

export class EventEmitter extends EventEmitter2 {
  // Method for classes that use `EventEmitter.mixin()` to setup the emitter.
  _configureEmitter(events?: EventCallbacks, options?: ConstructorOptions) {
    EventEmitter2.call(this, {
      delimiter: ':',
      maxListeners: 0,
      ...options
    })
    for (const key in events) {
      for (const part of key.split(',')) {
        const event = part.trim()
        // Inherited hooks arrive as arrays that can hold arrays themselves:
        for (const callback of asArray(events[key]).flat()) {
          this.on(event, callback)
        }
      }
    }
  }

  // NOTE: EventEmitter2 types `emit()` as returning a boolean, while this
  // returns the promise of `emitAsync()`:
  emit(event: string, ...args: unknown[]): any {
    // Always use async version to emit events: It will perform the same as
    // the normal one when the methods aren't actually async.
    return this.emitAsync(event, ...args)
  }

  on(event: Events, callback?: ListenerFn) {
    return this._handle('on', event, callback)
  }

  off(event: Events, callback?: ListenerFn) {
    return this._handle('off', event, callback)
  }

  once(event: Events, callback?: ListenerFn) {
    return this._handle('once', event, callback)
  }

  _handle(
    method: 'on' | 'off' | 'once',
    event: Events,
    callback?: ListenerFn
  ) {
    if (isString(event)) {
      super[method](event, callback!)
    } else if (isArray(event)) {
      for (const ev of event) {
        super[method](ev, callback!)
      }
    } else if (isPlainObject(event)) {
      for (const key in event) {
        super[method](key, event[key])
      }
    }
    return this
  }

  static mixin(target: object) {
    Object.defineProperties(target, properties)
  }
}

const {
  constructor, // Don't extract constructor, but everything else
  ...properties
} = {
  ...Object.getOwnPropertyDescriptors(EventEmitter2.prototype),
  ...Object.getOwnPropertyDescriptors(EventEmitter.prototype)
}
