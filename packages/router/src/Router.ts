import http from 'http'
import Node from './Node.ts'
import Result from './Result.ts'
import type { Handler, Match } from './Node.ts'

interface RouterOptions {
  strict?: boolean
  prefix?: string
}

const CHAR_SLASH = '/'.charCodeAt(0)

export default class Router<T extends Handler = Function> {
  /** @internal */
  trees: Record<string, Node<T>>
  #options: RouterOptions

  constructor(options?: RouterOptions | null) {
    this.trees = {}
    const { strict, prefix } = options || {}
    this.#options = {
      strict,
      prefix: prefix && !strict ? removeTrailingSlash(prefix) : prefix
    }
  }

  add(method: string, path: string, handler?: T) {
    method = method.toUpperCase()
    path = this.normalizePath(path)
    const tree = this.trees[method] || (this.trees[method] = new Node())
    tree.add(path, handler)
    return this
  }

  find(method: string, path: string): Match<T> | Result {
    method = method.toUpperCase()
    const normalizedPath = this.normalizePath(path)
    const { trees } = this
    return (
      trees[method]?.find(normalizedPath) ||
      // HEAD requests fall back on GET routes:
      method === 'HEAD' && trees.GET?.find(normalizedPath) ||
      // `getAllowedMethods()` normalizes the path itself:
      new Result(this, method, path)
    )
  }

  getAllowedMethods(
    path: string | null = null,
    exclude: string | null | undefined = null
  ) {
    path &&= this.normalizePath(path)
    exclude = exclude?.toUpperCase()
    const allowed = Object.keys(this.trees).filter(
      method => (
        method !== exclude &&
        (!path || this.trees[method].find(path)?.handler)
      )
    )
    // HEAD is allowed wherever GET is, see `find()`:
    if (
      allowed.includes('GET') &&
      !allowed.includes('HEAD') &&
      exclude !== 'HEAD'
    ) {
      allowed.push('HEAD')
    }
    return allowed
  }

  get(path: string, handler?: T) {
    return this.add('GET', path, handler)
  }

  post(path: string, handler?: T) {
    return this.add('POST', path, handler)
  }

  put(path: string, handler?: T) {
    return this.add('PUT', path, handler)
  }

  patch(path: string, handler?: T) {
    return this.add('PATCH', path, handler)
  }

  delete(path: string, handler?: T) {
    return this.add('DELETE', path, handler)
  }

  head(path: string, handler?: T) {
    return this.add('HEAD', path, handler)
  }

  options(path: string, handler?: T) {
    return this.add('OPTIONS', path, handler)
  }

  trace(path: string, handler?: T) {
    return this.add('TRACE', path, handler)
  }

  connect(path: string, handler?: T) {
    return this.add('CONNECT', path, handler)
  }

  all(path: string, handler?: T) {
    for (const method of http.METHODS) {
      this.add(method, path, handler)
    }
    return this
  }

  normalizePath(path: string) {
    const { strict, prefix } = this.#options
    if (!strict && path !== '/') {
      // When not in strict mode, remove trailing slash from any path except
      // '/', and make sure path starts with '/'
      path = removeTrailingSlash(path)
      if (path.charCodeAt(0) !== CHAR_SLASH) {
        path = '/' + path
      }
    }
    return prefix ? prefix + path : path
  }

  toString(method = 'GET') {
    const tree = this.trees[method.toUpperCase()]
    return tree ? tree.toString() : ''
  }
}

function removeTrailingSlash(path: string) {
  const { length } = path
  return path.charCodeAt(length - 1) === CHAR_SLASH
    ? path.slice(0, length - 1)
    : path
}
