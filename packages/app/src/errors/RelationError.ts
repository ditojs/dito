import { ResponseError } from './ResponseError.ts'

export class RelationError extends ResponseError {
  constructor(error?: unknown) {
    super(
      error,
      { message: 'Relation error', status: 400 },
      error instanceof Error ? getFormattedOverrides(error) : null
    )
  }
}

function getFormattedOverrides(error: Error) {
  // Adjust Objection.js error messages to point to the right property.
  const format = (str?: string) =>
    str?.replace(/\brelationMappings\b/g, 'relations')
  const { message, stack } = error
  return {
    message: format(message),
    stack: format(stack)
  }
}
