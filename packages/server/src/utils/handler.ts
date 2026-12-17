import { isObject, isFunction, asArray } from '@ditojs/utils'
import type { PlainObject } from '../types.ts'

/**
 * Parses a handler definition into a plain descriptor, without modifying the
 * definition. Two forms are supported:
 * - A function, with optional settings as function properties, e.g.
 *   `handler.parameters = { ... }`.
 * - An object with a `handler` function and its settings, where `parameters`
 *   and `response` can also be provided as `[schema, options]` arrays.
 *
 * Any additional settings are collected in `extra`, e.g. `cached`, so they can
 * be passed on to application middleware.
 *
 * @param definition the handler definition
 * @return the descriptor, or `null` if the definition doesn't provide a
 *   handler function
 */
export function parseHandlerDefinition(definition: PlainObject) {
  const isFunctionDefinition = isFunction(definition)
  if (!isFunctionDefinition && !isFunction(definition?.handler)) {
    return null
  }
  const {
    handler = definition,
    before = null,
    after = null,
    core = false,
    authorize = null,
    transacted = null,
    scope = null,
    parameters,
    response,
    options = {},
    ...extra
  }: PlainObject = isFunctionDefinition ? { ...definition } : definition

  // Leftovers of the former `returns` would otherwise be silently ignored,
  // skipping the validation of the response:
  if (extra.returns || options.returns) {
    throw new Error(
      `Unsupported 'returns' in handler definition, use 'response' instead.`
    )
  }

  // In the function form, `parameters` and `response` are always schemas,
  // with their validation options in `handler.options`. The object form also
  // supports `[schema, options]` arrays.
  const [parametersSchema, parametersOptions] = isFunctionDefinition
    ? [parameters]
    : asArray(parameters)
  const [responseSchema, responseOptions] = isFunctionDefinition
    ? [response]
    : asArray(response)

  return {
    handler,
    before,
    after,
    core,
    authorize,
    transacted,
    scope: scope ? asArray(scope) : null,
    parameters: parametersSchema ?? null,
    response: responseSchema ?? null,
    options: {
      parameters: { ...options.parameters, ...parametersOptions },
      response: { ...options.response, ...responseOptions }
    },
    extra
  }
}
