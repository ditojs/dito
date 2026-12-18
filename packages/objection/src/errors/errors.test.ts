import { ResponseError } from '@ditojs/app'
import { GraphError, ModelError, QueryBuilderError } from './index.ts'
import { Model } from '../models/Model.ts'

describe('ResponseError subclasses', () => {
  it.each([
    [GraphError, 'Graph error', 400],
    [QueryBuilderError, 'Query-builder error', 400]
  ])('%o defaults to %o with status %i', (ErrorClass, message, status) => {
    const error = new ErrorClass()
    expect(error).toBeInstanceOf(ResponseError)
    expect(error.message).toBe(message)
    expect(error.status).toBe(status)
  })
})

describe('ModelError', () => {
  class Book extends Model {}

  it('prefixes the message with the name of a model class', () => {
    const error = new ModelError(Book, 'Invalid shelf')
    expect(error.message).toBe(`Model 'Book': Invalid shelf`)
    expect(error.status).toBe(400)
  })

  it('takes the name of the class of a model instance', () => {
    const error = new ModelError(new Book(), 'Invalid shelf')
    expect(error.message).toBe(`Model 'Book': Invalid shelf`)
  })
})
