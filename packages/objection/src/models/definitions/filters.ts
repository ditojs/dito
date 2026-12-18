import { isObject } from '@ditojs/utils'
import { parseHandlerDefinition } from '../../utils/handler.ts'
import { mergeReversed } from '../../utils/object.ts'
import { QueryFilters } from '../../query/index.ts'
import { ParameterValidator } from '../../schema/ParameterValidator.ts'
import type { ErrorObject } from 'ajv'
import type { ObjectionAdapter } from '../../ObjectionAdapter.ts'
import type { ModelClass } from '../Model.ts'
import type { QueryBuilder } from '../../query/QueryBuilder.ts'
import type { PlainObject } from '../../types.ts'

// Filters receive the values of query parameters, of any type:
type FilterHandler = (query: QueryBuilder, ...args: any[]) => unknown
type FilterDescriptor = NonNullable<ReturnType<typeof parseHandlerDefinition>>

export default function filters(this: ModelClass, values: PlainObject[]) {
  const filters: Record<string, FilterHandler> = {}
  for (const [name, definition] of Object.entries(mergeReversed(values))) {
    const descriptor = parseFilterDefinition(name, definition)
    if (!descriptor) {
      throw new Error(
        `Invalid filter '${name}': Unrecognized definition: ${definition}.`
      )
    }
    filters[name] = wrapWithValidation(descriptor, name, this.adapter)
  }
  return filters
}

function parseFilterDefinition(
  name: string,
  definition: PlainObject
): FilterDescriptor | null {
  const { filter, properties }: PlainObject = isObject(definition)
    ? definition
    : {}
  if (!filter) {
    return parseHandlerDefinition(definition)
  }
  // Convert QueryFilter to normal filter function.
  const queryFilter = QueryFilters.get(filter)
  if (!queryFilter) {
    throw new Error(
      `Invalid filter '${name}': Unknown filter type '${filter}'.`
    )
  }
  // Support both object and function definitions.
  const { handler: queryHandler, ...descriptor } =
    parseHandlerDefinition(queryFilter)!
  const handler = properties
    ? (query: QueryBuilder, ...args: unknown[]) => {
        // When the filter provides multiple properties, match them
        // all, but combine the expressions with OR.
        for (const property of properties) {
          query.orWhere((query: QueryBuilder) =>
            queryHandler(query, property, ...args)
          )
        }
      }
    : (query: QueryBuilder, ...args: unknown[]) => {
        queryHandler(query, name, ...args)
      }
  return { ...descriptor, handler }
}

function wrapWithValidation(
  { handler, parameters, options }: FilterDescriptor,
  name: string,
  adapter: ObjectionAdapter
): FilterHandler {
  // TODO: Implement `response` validation for filters too.
  const validator = parameters
    ? new ParameterValidator(adapter, parameters, {
        ...options.parameters,
        dataName: 'query'
      })
    : null
  if (!validator?.validate) {
    // Without parameters, use the defined filter function unmodified.
    return handler
  }
  // Otherwise wrap the function in a closure that coerces and validates the
  // parameters.
  const keys = validator.list.map(parameter =>
    validator.getParameterKey(parameter)
  )
  return (query: QueryBuilder, ...args: unknown[]) => {
    // Convert args to object for validation:
    const object = Object.fromEntries(
      keys.map((key, index) => [key, args[index]])
    )
    // The parameters of filters validate synchronously:
    const errors = validator.validateParameters(object) as ErrorObject[]
    if (errors.length > 0) {
      throw adapter.createValidationError({
        type: 'FilterValidation',
        message: `The provided data for query filter '${name}' is not valid`,
        errors: adapter.validator.prefixInstancePaths(errors, `.${name}`)
      })
    }
    return validator.asObject
      ? handler(query, object)
      : // Pass on the coerced values, followed by any additional arguments.
        handler(
          query,
          ...keys.map(key => object[key]),
          ...args.slice(keys.length)
        )
  }
}
