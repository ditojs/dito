import {
  AssetError,
  AuthenticationError,
  AuthorizationError,
  NotFoundError,
  NotImplementedError,
  ResponseError,
  ValidationError
} from './index.ts'

describe('ResponseError subclasses', () => {
  it.each([
    [AssetError, 'Asset error', 400],
    [AuthenticationError, 'Authentication error', 401],
    [AuthorizationError, 'Unauthorized Access', 401],
    [NotFoundError, 'Not-found error', 404],
    [NotImplementedError, 'Method not implemented', 501],
    [ValidationError, 'Validation error', 400]
  ])('%o defaults to %o with status %i', (ErrorClass, message, status) => {
    const error = new ErrorClass()
    expect(error).toBeInstanceOf(ResponseError)
    expect(error.message).toBe(message)
    expect(error.status).toBe(status)
  })

  it('lets the error object override the default status', () => {
    const error = new ValidationError({
      message: 'The title is required',
      status: 422,
      errors: { title: [{ keyword: 'required' }] }
    })
    expect(error.message).toBe('The title is required')
    expect(error.status).toBe(422)
    expect(error.data).toEqual({ errors: { title: [{ keyword: 'required' }] } })
  })

  it('supports custom application error classes', () => {
    class ConflictError extends ResponseError {
      constructor(error?: unknown) {
        super(error, { message: 'Conflict', status: 409 })
      }
    }
    expect(new ConflictError().status).toBe(409)
    expect(new ConflictError('Already borrowed').message).toBe(
      'Already borrowed'
    )
  })
})
