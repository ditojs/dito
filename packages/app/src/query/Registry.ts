import { isObject } from '@ditojs/utils'

export default class Registry<T> {
  #registry: Record<string, T> = Object.create(null)
  #allowed: Record<string, boolean> = Object.create(null)

  get(name: string) {
    return this.#registry[name]
  }

  has(name: string) {
    return name in this.#registry
  }

  register(name: string | Record<string, T>, handler?: T) {
    if (isObject(name)) {
      for (const key in name) {
        this.register(key, name[key])
      }
    } else {
      this.#registry[name] = handler!
      this.#allowed[name] = true
    }
  }

  getAllowed() {
    return this.#allowed
  }
}
