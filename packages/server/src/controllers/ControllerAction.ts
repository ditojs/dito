import { clone } from '@ditojs/utils'
import { ParameterValidator } from '../app/ParameterValidator.ts'
import { convertModelsToJson } from '../utils/model.ts'
import {
  versionHeader,
  getModelVersion,
  checkVersion
} from './version.ts'
import { ResponseError } from '../errors/index.ts'
import {
  setRecordGraph,
  isDelta,
  rejectDelta,
  deltaProp
} from '../graph/records.ts'
import type {
  Controller,
  Actions,
  Authorize,
  Authorization,
  HandlerDefinition
} from './Controller.ts'
import type { ErrorObject } from 'ajv'
import type { Application } from '../app/Application.ts'
import type { Model } from '../models/Model.ts'
import type { Context, OrArrayOf, PlainObject } from '../types.ts'

export default class ControllerAction {
  declare app: Application
  declare controller: Controller
  declare actions: Actions
  declare handler: Function
  declare before: Function | null
  declare after: Function | null
  declare type: string
  declare name: string
  declare identifier: string
  declare method: string
  declare path: string
  declare scope: OrArrayOf<string> | null
  declare authorize: Authorize
  declare sendsVersion: boolean
  declare savesVersion: boolean
  declare transacted: boolean
  declare authorization: Authorization
  declare paramsName: 'body' | 'query'
  declare parameters: ParameterValidator
  declare responseName: string | null
  declare response: ParameterValidator
  declare takesDelta: boolean;

  // The additional properties of the definition, see `extra` below:
  [key: string]: unknown

  constructor(
    controller: Controller,
    actions: Actions,
    definition: HandlerDefinition,
    type: string,
    name: string,
    identifier: string,
    method: string,
    path: string,
    authorize: Authorize
  ) {
    const {
      handler,
      before,
      after,
      core,
      scope,
      transacted,
      parameters,
      response,
      options,
      extra
    } = definition

    this.app = controller.app
    this.controller = controller
    this.actions = actions
    this.handler = handler
    this.before = before
    this.after = after
    this.type = type
    this.name = name
    this.identifier = identifier
    this.method = method
    this.path = path
    this.scope = scope
    this.authorize = authorize
    // The actions that return the record that they address send its version,
    // if the model has one: member `get`, `put` and `patch`, and collection
    // `post`:
    this.sendsVersion = !!(
      controller.modelClass?.versionProperty && (
        type === 'member'
          ? ['get', 'put', 'patch'].includes(name)
          : name === 'post'
      )
    )
    this.savesVersion = this.sendsVersion && type === 'member' && name !== 'get'
    this.transacted = !!(
      transacted ??
      controller.transacted ?? (
        // Core graph and assets operations are always transacted, unless the
        // method is 'get', and so are saves of versions, whose check locks the
        // record:
        (
          core &&
          method !== 'get' &&
          (controller.graph || controller.assets)
        ) ||
        this.savesVersion
      )
    )
    this.authorization = controller.processAuthorize(this.authorize)
    this.paramsName = ['post', 'put', 'patch'].includes(this.method)
      ? 'body'
      : 'query'
    this.parameters = new ParameterValidator(this.app, parameters, {
      async: true,
      ...options.parameters,
      dataName: this.paramsName
    })
    this.responseName = response?.name ?? null
    // Validate the response as a single parameter, named by `response.name`.
    const responseParameters = response ? [response] : null
    this.response = new ParameterValidator(this.app, responseParameters, {
      async: true,
      // Use patch validation for response, as we often don't return the
      // full model with all properties, but only a subset of them.
      patch: true,
      ...options.response,
      dataName: 'response'
    })
    // Copy over the additional properties, e.g. `cached` so application
    // middleware can implement caching mechanisms:
    Object.assign(this, extra)
    // Member patches of controllers with `delta` take deltas, as their version
    // check refuses them for records that changed since. Handlers that read
    // whole records turn deltas off with `delta: false`:
    this.takesDelta = !!(
      type === 'member' &&
      name === 'patch' &&
      this.savesVersion &&
      controller.delta &&
      this.delta !== false
    )
  }

  // Possible values for `from` are:
  // - 'path': Use `ctx.params` which is mapped to the route / path
  // - 'query': Use `ctx.request.query`, regardless of the action's method.
  // - 'body': Use `ctx.request.body`, regardless of the action's method.
  getParams(ctx: Context, from: string = this.paramsName) {
    // Read the parameters from the request by name:
    const params =
      from === 'path'
        ? ctx.params
        : (ctx.request as unknown as PlainObject)[from]
    // koa-bodyparser always sets an object, even when there is no body.
    // Detect this here and return null instead.
    const isNull = (
      from === 'body' &&
      ctx.request.headers['content-length'] === '0' &&
      Object.keys(params).length === 0
    )
    return isNull ? null : params
  }

  async callAction(ctx: Context) {
    if (isDelta(ctx.request.body)) {
      if (!this.takesDelta || ctx.request.body[deltaProp] !== true) {
        rejectDelta()
      } else if (!ctx.get(versionHeader)) {
        // Deltas only apply to the record they were taken from:
        throw new ResponseError({
          message: `Deltas require the version of the record in '${
            versionHeader
          }'.`,
          status: 428
        })
      }
    }
    const { params, wrapped } = await this.validateParameters(ctx)
    // Expose the query parameters that aren't consumed by the action's
    // parameters, for the default actions to pass on to their queries.
    ctx.filteredQuery = this.getFilteredQuery(ctx, params, wrapped)
    const { args, member } = await this.collectArguments(ctx, params)
    await this.controller.handleAuthorization(this.authorization, ctx, member)
    const { controller, identifier, before, after } = this
    if (this.savesVersion && ctx.get(versionHeader)) {
      ctx.memberVersion = await checkVersion(ctx, controller)
    }
    // Run the action's own hooks after the controller's:
    await controller.emitHook(`before:${identifier}`, false, ctx, ...args)
    await before?.call(controller, ctx, ...args)
    const response = await this.callHandler(ctx, ...args)
    const converted =
      // Don't convert response to JSON if it isn't being validated, or if the
      // response validation schema contains model references.
      !this.response.validate || this.response.hasModelRefs
        ? response
        : convertModelsToJson(response)
    const result = await controller.emitHook(
      `after:${identifier}`,
      true,
      ctx,
      converted
    )
    const res = await after?.call(controller, ctx, result)
    // `after` hooks may still update the returned model, e.g. through
    // `$query().patch()`:
    if (this.sendsVersion && response?.$isObjectionModel) {
      const version = await getModelVersion(response, ctx.transaction)
      if (version !== null) {
        ctx.set(versionHeader, version)
      }
    }
    // Forms of controllers that take deltas need the relations of the record.
    // Without `graph`, patches write no relations, so forms compare them as
    // whole values:
    if (
      this.sendsVersion &&
      response?.$isObjectionModel &&
      controller.patchAction?.takesDelta
    ) {
      setRecordGraph(ctx, controller.graph ? response : null)
    }
    return this.validateResponse(res !== undefined ? res : result)
  }

  async callHandler(ctx: Context, ...args: unknown[]) {
    return this.handler.call(this.actions, ctx, ...args)
  }

  createValidationError(
    options: Parameters<Application['createValidationError']>[0]
  ) {
    return this.app.createValidationError(options)
  }

  async validateParameters(ctx: Context) {
    if (!this.parameters.validate) {
      return { params: null, wrapped: false }
    }
    // NOTE: The data can be either an object or an array.
    const data = this.getParams(ctx)
    const params: PlainObject = {}
    const { dataName } = this.parameters
    let unwrapRoot = false
    for (const {
      name, // String: Property name to fetch from data. Overridable by `root`
      from // String: Allow parameters to be 'borrowed' from other objects.
    } of this.parameters.list) {
      // Don't validate member parameters as they get resolved separately after.
      if (from === 'member') continue
      const root = from === 'root'
      let wrapRoot = root
      let paramName = name
      // If no name is provided, wrap the full root object as value and unwrap
      // at the end, see `unwrapRoot`.
      if (!paramName) {
        paramName = dataName
        wrapRoot = true
        unwrapRoot = true
      }
      // Since validation also performs coercion, always create clones of the
      // params so that this doesn't modify the data on `ctx`.
      if (from && !root) {
        // Allow parameters to be 'borrowed' from other objects.
        const source = this.getParams(ctx, from)
        params[paramName] = clone(wrapRoot ? source : source?.[paramName])
      } else if (wrapRoot) {
        // If root is to be used, set the root object to validate under
        // `parameters.paramName`
        params[paramName] = clone(data)
      } else {
        params[paramName] = clone(data[paramName])
      }
    }
    const errors = await this.parameters.validateParameters(params)
    const validated = unwrapRoot ? params[dataName] : params
    if (errors.length > 0) {
      throw this.createValidationError({
        type: 'ParameterValidation',
        message: 'The provided action parameters are not valid',
        errors,
        json: validated
      })
    }
    return { params: validated, wrapped: validated !== params }
  }

  async validateResponse(response: unknown) {
    if (this.response.validate) {
      const { responseName } = this
      const responseWrapped = !!responseName
      // Use dataName if no name is given, see:
      // Application.compileParametersValidator(response, { dataName })
      const dataName = responseName || this.response.dataName
      const wrapped = { [dataName]: response }
      // If a named result is defined, return the data wrapped,
      // otherwise return the original unwrapped result object.
      const getResult = () => (responseWrapped ? wrapped : response)
      try {
        await this.response.validate(wrapped)
        return getResult()
      } catch (error: any) {
        // If the error contains errors, add them to the validation error:
        const { errors }: { errors: ErrorObject[] } = error
        const regexp = new RegExp(`^/${dataName}`)
        throw this.createValidationError({
          type: 'ResultValidation',
          message: 'The returned action result is not valid',
          errors: responseWrapped
            ? errors
            : errors.map(error => ({
                ...error,
                instancePath: error.instancePath.replace(regexp, '')
              })),
          json: getResult()
        })
      }
    }
    return response
  }

  async collectArguments(ctx: Context, params: PlainObject | null) {
    const { list, asObject } = this.parameters

    // The arguments of handlers are whatever their parameters describe:
    const args: any[] = asObject ? [{}] : []
    const addArgument = (name: string | null, value: unknown) => {
      if (asObject) {
        // The parameters of objects are named by their keys:
        args[0][name!] = value
      } else {
        args.push(value)
      }
    }

    let member: Model | null = null
    // If we have parameters, add them to the arguments now,
    // while also keeping track of consumed parameters:
    for (const param of list) {
      const { name, from } = param
      // Handle `{ from: 'member' }` parameters separately, by delegating to
      // `getMember()` to resolve to the given member.
      if (from === 'member') {
        member = await this.getMember(ctx, param)
        addArgument(name, member)
      } else {
        // If no name is provided, use the body object (params)
        // Validated parameters are always present:
        addArgument(name, name ? params![name] : params)
      }
    }
    return { args, member }
  }

  getFilteredQuery(ctx: Context, params: PlainObject | null, wrapped: boolean) {
    // `params` only holds the validated parameters, so filter the full query.
    return params && !wrapped && this.paramsName === 'query'
      ? this.filterParameters(ctx.query)
      : ctx.query
  }

  filterParameters(params: PlainObject) {
    const filtered: PlainObject = {}
    const consumedNames = Object.fromEntries(
      this.parameters.list
        .filter(param => !!param.name)
        .map(param => [param.name, true])
    )
    for (const [key, value] of Object.entries(params)) {
      if (!consumedNames[key]) {
        filtered[key] = value
      }
    }
    return filtered
  }

  async getMember(ctx: Context, param: PlainObject): Promise<Model | null> {
    // Members are resolved by `MemberAction`, from the id in the route. The
    // collection actions of one-to-one relations address their single related
    // model though, so resolve it as their member.
    return this.controller.isOneToOne
      ? this.controller.getMember(ctx, this, param)
      : null
  }
}
