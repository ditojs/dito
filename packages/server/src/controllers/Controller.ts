import pico from 'picocolors'
import { MulterError } from 'multer'
import { EventEmitter } from '../lib/index.ts'
import ControllerAction from './ControllerAction.ts'
import MemberAction from './MemberAction.ts'
import {
  ResponseError,
  ControllerError,
  AuthorizationError
} from '../errors/index.ts'
import {
  getOwnProperty,
  getOwnKeys,
  getAllKeys,
  getInheritanceChain
} from '../utils/object.ts'
import {
  convertHandlerDefinitions,
  getHandlerDefinition,
  getOwnHandlerAuthorize
} from '../utils/handler.ts'
import type { parseHandlerDefinition } from '../utils/handler.ts'
import { isHttpMethod } from '../utils/http.ts'
import { describeFunction } from '../utils/function.ts'
import { formatJson } from '../utils/json.ts'
import {
  isObject,
  isString,
  isArray,
  isBoolean,
  isFunction,
  asArray,
  equals,
  hyphenate,
  deprecate,
  parseDataPath,
  normalizeDataPath
} from '@ditojs/utils'
import type Koa from 'koa'
import type { ListenerFn } from 'eventemitter2'
import type { Application } from '../app/Application.ts'
import type { Model } from '../models/Model.ts'
import type { StorageFile } from '../storage/Storage.ts'
import type {
  Context,
  Next,
  OrArrayOf,
  OrPromiseOf,
  PlainObject
} from '../types.ts'

// The values of action objects are handlers, their definitions and settings,
// or `false` to drop inherited actions, so they stay untyped. Their handlers
// are called on the controller, see `setupActions()`:
export type Actions<$Controller = Controller> = Record<string, any> &
  ThisType<$Controller>

export type Authorize =
  | OrArrayOf<string>
  | boolean
  | ((ctx: Context, member?: Model | null) => OrPromiseOf<Authorize>)
  | null
  | undefined

export type Authorization = (
  ctx: Context,
  member?: Model | null
) => OrPromiseOf<boolean | undefined>

export type Middleware = (ctx: Context, next: Next) => unknown

export type HandlerDefinition = NonNullable<
  ReturnType<typeof parseHandlerDefinition>
>

type ProcessedValues =
  | { values?: undefined; allow?: undefined; authorize?: undefined }
  | {
      values: Actions
      allow: string[]
      authorize: Record<string, Authorize>
    }

export interface Controller extends EventEmitter {}

export class Controller {
  static {
    EventEmitter.mixin(this.prototype)
  }

  // Controllers hold the actions and settings that apps declare as fields,
  // which are read by name, see `inheritValues()`:
  [key: string]: any

  declare ['constructor']: typeof Controller
  declare app: Application
  declare namespace?: string | null
  declare logRoutes: boolean
  declare level: number

  name: string = null! // Set by `configure()`
  path: string = null! // Set by `configure()`
  url: string = null! // Set by `configure()`
  assets: boolean | PlainObject | null = null
  actions: Actions | null = null
  transacted: boolean | null = null
  isInitialized = false

  constructor(app: Application, namespace?: string | null) {
    this.app = app
    this.namespace = namespace
    this.logRoutes = this.app.config.log.routes
    this.level = 0
  }

  // `configure()` is called right after the constructor, but before `setup()`
  // which sets up the actions and routes, and the custom `async initialize()`.
  // @overridable
  configure() {
    if (this.hooks) {
      deprecate(
        'Controller `hooks` fields are deprecated, use `static hooks` instead.'
      )
    }
    // Collect the static hooks of all classes that declare them, then the
    // inheritance chain of the deprecated `hooks` fields and relation objects,
    // reversed so that the callbacks from base classes are run first.
    const chain = [
      ...getInheritanceChain(this.inheritValues('hooks')),
      ...getInheritanceChain(this.constructor)
        .filter(controllerClass => Object.hasOwn(controllerClass, 'hooks'))
        .map(controllerClass => controllerClass.hooks)
    ].reverse()
    const keys = Object.keys(Object.assign({}, ...chain))
    const events: Record<string, ListenerFn[]> = {}
    for (const key of keys) {
      const callbacks = chain
        .map(hooks => (hooks.hasOwnProperty(key) ? hooks[key] : null))
        .filter(Boolean)
      for (const part of key.split(',')) {
        // Keys can list events that other keys name too, so merge:
        const event = part.trim()
        events[event] = [...(events[event] ?? []), ...callbacks]
      }
    }
    this._configureEmitter(events, {
      // Support wildcard hooks only on controllers:
      wildcard: true
    })
    // If the class name ends in 'Controller', remove it from controller name.
    // The pattern matches all names:
    this.name ||= this.constructor.name.match(/^(.*?)(?:Controller|)$/)![1]
    this.path ??= this.app.normalizePath(this.name)
    const { path, namespace } = this
    // TODO: The distinction between  `url` and `path` is a bit tricky, since
    // what we call `url` here is called `path` in Router, and may contain
    // mapped parameters or wildcards. Consider `path` / `route` instead?
    const url = path ? `/${path}` : ''
    this.url = namespace ? `/${namespace}${url}` : url
  }

  // @overridable
  setup() {
    this.logController()
    // Now that the instance fields are reflected in the `controller` object
    // we can use the normal inheritance mechanism through `setupActions()`:
    this.setProperty('actions', this.setupActions('actions'))
    this.setProperty('assets', this.setupAssets())
  }

  // @overridable
  async initialize() {
    // To be overridden in sub-classes, if the controller needs to initialize.
  }

  // @return {Application|Function} [app or function]
  // @overridable
  compose(): Koa | Koa.Middleware | void {
    // To be overridden in sub-classes, if the controller needs to install
    // middleware. For normal routes, use `this.app.addRoute()` instead.
  }

  // @overridable
  logController() {
    const { path, namespace } = this
    this.logRoute(
      `${
        namespace ? pico.green(`/${namespace}/`) : ''
      }${
        pico.cyan(path)
      }${
        pico.white(':')
      }`,
      this.level
    )
  }

  setProperty(key: string, value: unknown) {
    Object.defineProperty(this, key, {
      value,
      writable: false,
      enumerable: true,
      configurable: true
    })
  }

  logRoute(str: string, indent = 0) {
    if (this.logRoutes) {
      console.info(`${'  '.repeat(indent)}${str}`)
    }
  }

  // Returns a logger bound to the given context, falling back to the logger
  // of the current request, if any.
  getLogger(ctx?: Context) {
    return (ctx?.logger ?? this.app.logger).child({ name: this.name })
  }

  get logger() {
    return this.getLogger()
  }

  markAsCoreActions(actions: Actions<this>) {
    // Mark action object and methods as core, so `Controller.processValues()`
    // can filter correctly.
    for (const action of Object.values(actions)) {
      // Mark action functions also, so ControllerAction can use it to determine
      // value for `transacted`.
      action.core = true
    }
    actions.$core = true
    return actions
  }

  setupRoute(
    method: string,
    url: string,
    transacted: boolean,
    authorize: Authorize,
    action: ControllerAction | null,
    middlewares: Middleware[]
  ) {
    this.logRoute(
      `${
        pico.magenta(method.toUpperCase())
      } ${
        pico.green(this.url)
      }${
        pico.cyan(url.slice(this.url.length))
      } ${
        pico.white(this.describeAuthorize(authorize))
      }`,
      this.level + 1
    )
    this.app.addRoute(method, url, transacted, middlewares, this, action)
  }

  setupActions(type: string) {
    const values = this.inheritValues(type)
    const { values: actions, authorize } = this.processValues(values)
    if (actions) {
      const namesByIdentifier: Record<string, string> = {}
      for (const name of Object.keys(actions)) {
        const { identifier } = this.setupAction(
          type,
          actions,
          name,
          getHandlerDefinition(values, name),
          authorize[name]
        )
        const otherName = namesByIdentifier[identifier]
        if (otherName) {
          throw new ControllerError(
            this,
            `Actions '${otherName}' and '${name}' share the identifier '${
              identifier
            }' of their hooks: Change the route of '${name}'.`
          )
        }
        namesByIdentifier[identifier] = name
      }
      // Expose a direct reference to the controller on the action object, but
      // also make it inherit from the controller so that all its public fields
      // and functions (`app`, `query()`, `execute()`, etc.) can be accessed
      // directly through `this` from actions.
      // NOTE: Inheritance is also set up by `inheritValues()` so that from the
      // handlers, `super` points to the parent controller's actions object, so
      // that calling `super.patch()` from a patch handler magically works.
      actions.controller = this
      Object.setPrototypeOf(actions, this)
    }
    return actions
  }

  setupAction(
    type: string,
    actions: Actions,
    name: string,
    definition: HandlerDefinition | null,
    authorize: Authorize
  ) {
    if (!definition) {
      throw new ControllerError(
        this,
        `Missing handler in '${name}' action: ${formatJson(actions[name])}`
      )
    }
    // Action naming convention: `'<method> <path>'`, or just `'<method>'` for
    // the default methods.
    const [method, path = ''] = name.split(' ')
    if (!isHttpMethod(method)) {
      throw new ControllerError(
        this,
        `Unsupported HTTP method '${method}' in action '${name}'`
      )
    }
    // Custom member actions have their own class so they can fetch the members
    // ahead of their call.
    const actionClass = type === 'member' ? MemberAction : ControllerAction
    // eslint-disable-next-line new-cap
    const controllerAction = new actionClass(
      this,
      actions,
      definition,
      type,
      name,
      getIdentifier(type, name),
      method,
      path,
      authorize
    )
    this.setupActionRoute(type, controllerAction)
    return controllerAction
  }

  setupActionRoute(type: string, action: ControllerAction) {
    const url = this.getUrl(type, action.path)
    const { method, transacted, authorize } = action
    this.setupRoute(method, url, transacted, authorize, action, [
      async (ctx: Context) => {
        const res = await action.callAction(ctx)
        if (res !== undefined) {
          ctx.body = res
        }
      }
    ])
  }

  setupAssets() {
    const {
      values: assets,
      authorize
    } = this.processValues(this.inheritValues('assets'))
    for (const [dataPath, config] of Object.entries(assets || {})) {
      // Values come with their `authorize` settings:
      this.setupAssetRoute(dataPath, config, authorize![dataPath])
    }
    return assets
  }

  setupAssetRoute(dataPath: string, config: PlainObject, authorize: Authorize) {
    const {
      storage: storageName,
      // TODO: What exactly should control the use of `transacted`?
      transacted,
      ...settings
    } = config
    const storage = this.app.getStorage(storageName)
    if (!storage) {
      throw new ControllerError(
        this,
        `Unknown storage configuration: '${storageName}'`
      )
    }
    const tokens = parseDataPath(dataPath)
    const getDataPath = (callback: (token: string) => string) =>
      normalizeDataPath(tokens.map(callback))

    const normalizedPath = getDataPath(
      // Router supports both shallow & deep wildcards, no normalization needed.
      token =>
        token === '*' || token === '**'
          ? token
          : this.app.normalizePath(token)
    )

    // Convert `dataPath` to a regular expression to match field names
    // against, but convert wildcards (*) to match both numeric ids and words,
    // e.g. 'create':
    const matchDataPath = new RegExp(
      `^${
        getDataPath(
          // Use the same wildcard regexps as in `Router`:
          token =>
            token === '*'
              ? '[^/]+' // shallow wildcard
              : token === '**'
                ? '.+?' // deep wildcard
                : token
        )
      }$`
    )

    const url = this.getUrl('controller', `upload/${normalizedPath}`)
    const upload = storage.getUploadHandler({
      ...settings,
      // Only let uploads pass that match the normalizePath + wildcards:
      fileFilter: (req, file, cb) => {
        cb(null, matchDataPath.test(file.fieldname))
      }
    })

    const authorization = this.processAuthorize(authorize)
    this.setupRoute('post', url, transacted, authorize, null, [
      async (ctx: Context, next: Next) => {
        await this.handleAuthorization(authorization, ctx)
        return next()
      },

      async (ctx: Context, next: Next) => {
        try {
          // The storage classes provide upload engines:
          await upload!(ctx, next)
        } catch (err) {
          // Multer's errors describe the request, but carry no status:
          throw err instanceof MulterError
            ? new ResponseError(err, {
                status: err.code === 'LIMIT_FILE_SIZE' ? 413 : 400
              })
            : err
        }
      },

      async (ctx: Context, next: Next) => {
        // `getUploadHandler()` receives all files, as an array:
        const files = storage.convertStorageFiles(
          ctx.request.files as StorageFile[]
        )
        await this.app.createAssets(storage, files, 0, ctx.transaction)
        // Send the file objects back for the upload component to store in the
        // data.
        ctx.body = files
        return next()
      }
    ])
  }

  getPath(type: string, path: string) {
    // To be overridden by sub-classes.
    return path
  }

  getUrl(type: string, path: string) {
    path = this.getPath(type, path)
    // Use '.' as the path for the controller's "index" action.
    return path && path !== '.' ? `${this.url}/${path}` : this.url
  }

  // The fields are read by name, and hold values of any shape:
  inheritValues(type: string): any {
    // Gets the controller class's instance field for a given action type, e.g.
    // `controller` (`Controller`), `collection`, `member` (`ModelController`,
    // `RelationController`), `relation` (`RelationController`), and sets up an
    // inheritance chain for it that goes all the way up to it base class (e.g.
    // `CollectionController`), so that the default definitions for all HTTP
    // methods can be inherited and overridden while using `super.<action>()`.
    const parentClass = Object.getPrototypeOf(this.constructor)
    // Create one instance of each controller class up the chain in order to
    // get to their definitions of the inheritable values. Cache both instance
    // and resolved values per parentClass in an inheritanceMap.
    if (!inheritanceMap.has(parentClass)) {
      inheritanceMap.set(parentClass, {
        // eslint-disable-next-line new-cap
        instance: new parentClass(this.app, this.namespace)
      })
    }
    // Set above if missing:
    const entry = inheritanceMap.get(parentClass)!
    if (!entry[type]) {
      const parent = entry.instance
      let values = parent[type]
      if (parentClass !== Controller) {
        // Recursively set up inheritance chains.
        values = parent.inheritValues(type)
      }
      entry[type] = values
    }
    // If there are no values defined on `this` that differ from the parent,
    // set to an empty object so inheritance can be set up and `processValues()`
    // can still be called.
    // NOTE: We can't check with `this.hasOwnProperty(type)` because the
    // field can be on the class prototype as well, in case of accessors.
    const parentValues = entry[type]
    let currentValues = this[type]
    if (currentValues && currentValues === parentValues) {
      currentValues = this[type] = {}
    }
    // Combine parentValues and currentValues with correct inheritance.
    return isObject(parentValues) && isObject(currentValues)
      ? Object.setPrototypeOf(currentValues, parentValues)
      : currentValues
  }

  processValues(values: Actions | null | undefined): ProcessedValues {
    if (!values) return {}
    // All levels are linked now, by `inheritValues()` and its overrides:
    convertHandlerDefinitions(values)
    // Respect `allow` settings and clear entries that aren't allowed.
    // Also collect and expand `authorize` settings so that in the end, an
    // `authorize` object can be returned with valid settings for all values.
    //
    // Rules:
    // - Own values on objects that don't define an `allow` array are
    //   automatically allowed. If an `allow` array is defined as well, then
    //   these own values need to be explicitly listed.
    // - If no `allow` arrays are defined in the prototypal hierarchy, each
    //   level allows its own values, and these are merged, except for those
    //   marked as `$core`, which need to be explicitly listed in `allow`.
    // - Values set to `false` drop the inherited values of the same name, until
    //   a sub-class defines them again.

    // NOTE: `handleAllow()` and `handleAuthorize()` are applied in sequence of
    // the `values` inheritance, from sub-class to base-class.

    let allowMap: Record<string, boolean> = {}
    const authorizeMap: Record<string, Authorize> = {}

    const includeKey = (key: string) =>
      !['allow', 'authorize', '$core'].includes(key)

    const handleAllow = (
      allow: OrArrayOf<string> | undefined,
      current: Actions
    ) => {
      const getFilteredMap = (keys: string[]) =>
        Object.fromEntries(
          keys
            .filter(key => includeKey(key) && current[key] !== false)
            .map(key => [key, true])
        )

      if (allow) {
        // The controller action object provides its own allow setting:
        // - Clear whatever has been collected in `mergedAllow` so far
        // - Merge the `allow` setting with all the own keys of the object,
        //   unless:
        // - If the allow setting includes '*', allow all keys of the object,
        //   even the inherited ones.
        let keys = asArray(allow)
        if (keys.includes('*')) {
          keys = getAllKeys(current)
        } else {
          keys = [
            ...keys,
            ...getOwnKeys(current)
          ]
        }
        allowMap = getFilteredMap(keys) // Clear previous keys by overriding.
      } else {
        // The controller action object does not provide its own allow setting,
        // so add its own keys to the already allowed inherited keys so far.
        Object.assign(allowMap, getFilteredMap(getOwnKeys(current)))
      }
      for (const key of getOwnKeys(current)) {
        if (current[key] === false) {
          if (!(key in Object.getPrototypeOf(current))) {
            throw new ControllerError(
              this,
              `Unable to drop '${key}': no inherited action.`
            )
          }
          // `asArray()` types optional values as `never[]`:
          if ((asArray(allow) as string[]).includes(key)) {
            throw new ControllerError(
              this,
              `Unable to drop '${key}' and allow it at the same time.`
            )
          }
          delete allowMap[key]
        }
      }
    }

    const handleAuthorize = (
      authorize: Authorize | Record<string, Authorize>,
      allowOverride: boolean
    ) => {
      const add = (key: string, value: Authorize) => {
        if (key in values && includeKey(key)) {
          if (allowOverride || !(key in authorizeMap)) {
            authorizeMap[key] = value
          }
        }
      }

      if (isObject(authorize)) {
        for (const key in authorize) {
          add(key, authorize[key])
        }
      } else if (authorize != null) {
        // This is a values-wide setting. Loop through all values, not just
        // current ones, and apply to any action that doesn't already have one:
        for (const key in values) {
          add(key, authorize)
        }
      }
    }

    // Process the `allow` and `authorize` settings in reversed sequence of the
    // `values` inheritance, from base-class to sub-class.
    const chain: Actions[] = []
    let current = values
    while (current !== Object.prototype && !current.hasOwnProperty('$core')) {
      chain.unshift(current)
      current = Object.getPrototypeOf(current)
    }

    for (const current of chain) {
      handleAllow(getOwnProperty(current, 'allow'), current)
      handleAuthorize(getOwnProperty(current, 'authorize'), true)
      // Settings on the handlers rank above the `authorize` of their level:
      handleAuthorize(getOwnHandlerAuthorize(current), true)
    }

    // At the end of the chain, also support authorize settings on the
    // controller-level, acting as a fallback for actions that don't already
    // have authorization.
    handleAuthorize(this.authorize, false)

    return {
      // Create a filtered `values` object that only contains the allowed fields
      values: getAllKeys(values).reduce(
        (result, key) => {
          if (allowMap[key]) {
            result[key] = values[key]
          }
          return result
        },
        // Create a new object for the filtered `values` that keeps inheritance
        // intact. This is required by `convertActionObject()`, to support
        // `super` in handler functions.
        Object.create(Object.getPrototypeOf(values))
      ),
      allow: Object.keys(allowMap),
      authorize: authorizeMap
    }
  }

  async emitHook(
    type: string,
    handleResult: boolean,
    ctx: Context,
    ...args: unknown[]
  ) {
    let result = handleResult ? args.shift() : undefined
    for (const listener of this.listeners(type)) {
      if (handleResult) {
        const res = await listener.call(this, ctx, result, ...args)
        if (res !== undefined) {
          result = res
        }
      } else {
        await listener.call(this, ctx, ...args)
      }
    }
    return result
  }

  async getMember(
    ..._args: [ctx: Context, base?: unknown, param?: PlainObject]
  ): Promise<Model | null> {
    // This is only defined in `CollectionController`, where it resolves to the
    // member represented by the given route.
    return null
  }

  /**
   * Converts the authorize config settings into an authorization function that
   * can be passed to `handleAuthorization()`.
   *
   * @param {boolean|function|string|string[]} authorize the authorize config
   * settings
   * @return {function} the authorization function
   */
  processAuthorize(authorize: Authorize): Authorization {
    if (authorize == null) {
      return () => true
    } else if (isBoolean(authorize)) {
      return () => authorize
    } else if (isFunction(authorize)) {
      return async (ctx: Context, member?: Model | null) => {
        const res = await authorize.call(this, ctx, member)
        // Deny access if the function forgot to return a value.
        // Otherwise pass res through `processAuthorize()` to
        // support strings & arrays.
        return res === undefined
          ? false
          : this.processAuthorize(res)(ctx, member)
      }
    } else if (isString(authorize) || isArray(authorize)) {
      return async (ctx: Context, member?: Model | null) => {
        const { user } = ctx.state
        if (!user) {
          return false
        }
        const values = asArray(authorize)
        // For '$owner', fetch `member` now in case the action parameters
        // didn't already request it:
        if (!member && values.includes('$owner')) {
          member = await this.getMember(ctx)
        }
        return !!values.find(
          // Support 3 scenarios:
          // - '$self': The requested member is checked against `ctx.state.user`
          //   and the action is only authorized if it matches the member.
          // - '$owner': The member is asked if it is owned by `ctx.state.user`
          //   through the optional `Model.$hasOwner()` method.
          // - any string:  `ctx.state.user` is checked for this role through
          //   the overridable `UserModel.$hasRole()` method.
          value => {
            return value === '$self'
              ? user.constructor === this.modelClass &&
                equals(user.$id(), ctx.memberId)
              : value === '$owner'
                ? member?.$hasOwner?.(user)
                : user.$hasRole(value)
          }
        )
      }
    } else {
      throw new ControllerError(
        this,
        `Unsupported authorize setting: '${authorize}'`
      )
    }
  }

  describeAuthorize(authorize: Authorize) {
    return isFunction(authorize)
      ? describeFunction(authorize)
      : isString(authorize)
        ? `'${authorize}'`
        : isArray(authorize)
          ? `[${authorize.map(value => `'${value}'`).join(', ')}]`
          : ''
  }

  async handleAuthorization(
    authorization: Authorization,
    ctx: Context,
    member?: Model | null
  ) {
    const ok = await authorization(ctx, member)
    if (ok !== true) {
      throw new AuthorizationError()
    }
  }
}

// The instance of each parent controller class, and its values by type:
const inheritanceMap = new WeakMap<object, Record<string, any>>()

// Identify actions in hooks by their type, method and route, with hyphenated
// parameter names and without wildcards, e.g. 'get :shopId/:format' in member
// as 'member:get-shop-id-format'. The parameters avoid clashes of common pairs
// like 'get' and 'get :section'.
function getIdentifier(type: string, key: string) {
  return `${type}:${
    key
      .replace(/[:*]/g, '')
      .split(/[\s/-]+/)
      .filter(part => part && part !== '.')
      .map(hyphenate)
      .join('-')
  }`
}
