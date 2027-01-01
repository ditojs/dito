import { clone } from './clone.ts'
import { vi } from 'vitest'

describe('clone()', () => {
  it('should clone objects', () => {
    const object = { a: 1, b: 2 }
    const copy = clone(object)
    expect(copy).toEqual(object)
    expect(copy).not.toBe(object)
  })

  it('should clone arrays', () => {
    const array = [1, 2, 3]
    const copy = clone(array)
    expect(copy).toStrictEqual(array)
    expect(copy).not.toBe(array)
  })

  it('should clone dates', () => {
    const date = new Date(2012, 5, 9)
    const copy = clone(date)
    expect(copy).toStrictEqual(date)
    expect(copy).not.toBe(date)
  })

  it('should clone regular expressions', () => {
    const regexp = /regexp/gi
    const copy = clone(regexp)
    expect(copy).toStrictEqual(regexp)
    expect(copy).not.toBe(regexp)
  })

  it('should clone typed arrays', () => {
    const array = new Float32Array([1.5, 2.5])
    const copy = clone(array)
    expect(copy).toStrictEqual(array)
    expect(copy.buffer).not.toBe(array.buffer)
  })

  it('should clone buffers as buffers', () => {
    const buffer = Buffer.from('abc')
    const copy = clone(buffer)
    expect(Buffer.isBuffer(copy)).toBe(true)
    expect(copy).toStrictEqual(buffer)
    copy[0] = 0
    expect(buffer[0]).toBe(97)
  })

  it('should return functions unmodified', () => {
    const func = () => {}
    expect(clone(func)).toBe(func)
  })

  it('should clone nested objects and arrays', () => {
    const object = { a: [1, 2, 3], b: { c: 4, d: 5 } }
    const copy = clone(object)
    expect(copy).toStrictEqual(object)
    expect(copy).not.toBe(object)
    expect(copy.a).not.toBe(object.a)
    expect(copy.b).not.toBe(object.b)
  })

  it('should support shallow-cloning', () => {
    const object = { a: [1, 2, 3] }
    const copy = clone(object, { shallow: true })
    expect(object.a).toBe(copy.a)
  })

  it('should use clone() methods if available', () => {
    const object = {
      a: 1,
      clone: vi.fn(() => ({ b: 2 }))
    }
    const copy = clone(object)
    expect(object.clone).toBeCalledTimes(1)
    expect(copy).toStrictEqual({ b: 2 })
  })

  it('should preserve identity', async () => {
    const object: Record<string, any> = { a: { b: 1 } }
    object.c = object.a
    const copy = clone(object)
    expect(copy).toEqual(object)
    expect(copy.c).toBe(copy.a)
  })

  it('should handle circular references', async () => {
    const object: Record<string, any> = { a: { b: 1 } }
    object.c = object
    const copy = clone(object)
    expect(copy).toEqual(object)
    expect(copy.c).toBe(copy)
  })

  it('should handle non-enumerable properties', async () => {
    const object: Record<string, any> = { a: 1 }
    Object.defineProperty(object, 'b', { value: 2, enumerable: false })
    const copy = clone(object, { enumerable: false })
    expect(copy.a).toEqual(1)
    expect(copy.b).toEqual(2)
  })

  it('should copy accessors and empty values with `descriptors`', () => {
    const object: Record<string, any> = { title: null, tags: ['soup'] }
    Object.defineProperty(object, 'summary', {
      get(this: { tags: string[] }) {
        return `${this.tags.length} tag(s)`
      },
      enumerable: false
    })
    const copy = clone(object, { descriptors: true, enumerable: false })
    const descriptor = Object.getOwnPropertyDescriptor(copy, 'summary')!
    expect(descriptor.get).toBeTypeOf('function')
    expect(descriptor.enumerable).toBe(false)
    expect(copy.title).toBe(null)
    expect(copy.tags).toEqual(['soup'])
    expect(copy.tags).not.toBe(object.tags)
    copy.tags.push('stew')
    expect(copy.summary).toBe('2 tag(s)')
    expect(object.summary).toBe('1 tag(s)')
  })

  it('should transform cloned values by `processValue`', () => {
    const object = {
      a: { b: 1, c: 2 },
      d: { e: 3, f: 4 }
    }
    const copy = clone(object, {
      processValue: (value: any) => {
        if (typeof value === 'object') {
          value.g = 5
        }
      }
    })
    const expected = {
      a: { b: 1, c: 2, g: 5 },
      d: { e: 3, f: 4, g: 5 },
      g: 5
    }
    expect(copy).toStrictEqual(expected)
  })

  it('should call `processValue` after cloning all children', () => {
    const array = [
      { a: 1, b: 2 },
      { a: 3, b: 4 }
    ]
    const copy = clone(array, {
      processValue: (value: any) => {
        if (typeof value === 'object') {
          delete value.b
        }
      }
    })
    const expected = [
      { a: 1 },
      { a: 3 }
    ]
    expect(copy).toStrictEqual(expected)
  })

  it('should handle promises', async () => {
    const promise = (async () => 1)()
    const result = clone(promise)
    expect(await result).toStrictEqual(1)
  })

  it('should copy own __proto__ properties without changing the prototype', () => {
    const object = JSON.parse('{"__proto__":{"a":1},"b":2}')
    const copy = clone(object)
    expect(Object.getPrototypeOf(copy)).toBe(Object.prototype)
    expect(copy.a).toBeUndefined()
    expect(Object.hasOwn(copy, '__proto__')).toBe(true)
    expect(Object.getOwnPropertyDescriptor(copy, '__proto__')?.value).toEqual({
      a: 1
    })
    expect(copy.b).toBe(2)
  })
})
