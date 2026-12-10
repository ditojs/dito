import { getEntriesAtDataPath } from './getEntriesAtDataPath.ts'

describe('getEntriesAtDataPath()', () => {
  const data = {
    object: {
      array: [
        null,
        {
          prop: 'expected'
        }
      ]
    }
  }

  it('should return data at a given path in property access notation', () => {
    expect(getEntriesAtDataPath(data, 'object.array[1].prop')).toStrictEqual({
      'object/array/1/prop': 'expected'
    })
  })

  it('should return data at a given JSON pointer path', () => {
    expect(getEntriesAtDataPath(data, '/object/array/1/prop')).toStrictEqual({
      'object/array/1/prop': 'expected'
    })
  })

  it(`should return data at a given 'relative' JSON pointer path`, () => {
    expect(getEntriesAtDataPath(data, 'object/array/1/prop')).toStrictEqual({
      'object/array/1/prop': 'expected'
    })
  })

  it('should throw an error with faulty paths', () => {
    expect(() => getEntriesAtDataPath(data, 'object/unknown/prop'))
      .toThrow('Invalid path: object/unknown/prop')
  })

  it('should throw an error with nullish objects', () => {
    expect(() => getEntriesAtDataPath(null, 'object'))
      .toThrow('Invalid path: object')
  })

  it('should support custom error handler', () => {
    const handleError = (object: any, part: string, index: number) =>
      `Error: ${part}, ${index}`
    expect(getEntriesAtDataPath(data, 'object/unknown/prop', handleError))
      .toStrictEqual({ 'object/unknown/prop': 'Error: unknown, 1' })
  })

  it('should handle non-existing paths with custom `handleError()`', () => {
    const handleError = () => undefined
    expect(getEntriesAtDataPath(data, 'object/unknown/prop', handleError))
      .toStrictEqual({})
  })

  it('should return shallow wildcard matches', () => {
    const data = {
      object1: {
        array: [
          {
            name: 'one',
            array: [
              { name: 'one.one' },
              { name: 'one.two' }
            ]
          },
          {
            name: 'two',
            array: [
              { name: 'two.one' },
              { name: 'two.two' }
            ]
          }
        ]
      },
      object2: {
        object: {
          one: {
            name: 'one',
            object: {
              one: { name: 'one.one' },
              two: { name: 'one.two' }
            }
          },
          two: {
            name: 'two',
            object: {
              one: { name: 'two.one' },
              two: { name: 'two.two' }
            }
          }
        }
      },
      object3: {
        array: [
          {
            one: { name: 'one.one' },
            two: { name: 'one.two' }
          },
          {
            one: { name: 'two.one' },
            two: { name: 'two.two' }
          }
        ]
      }
    }

    expect(getEntriesAtDataPath(data, 'object1/array/*/name'))
      .toStrictEqual({
        'object1/array/0/name': 'one',
        'object1/array/1/name': 'two'
      })
    expect(getEntriesAtDataPath(data, 'object1.array[*].name'))
      .toStrictEqual({
        'object1/array/0/name': 'one',
        'object1/array/1/name': 'two'
      })
    expect(getEntriesAtDataPath(data, 'object1/array/*/array/*/name'))
      .toStrictEqual({
        'object1/array/0/array/0/name': 'one.one',
        'object1/array/0/array/1/name': 'one.two',
        'object1/array/1/array/0/name': 'two.one',
        'object1/array/1/array/1/name': 'two.two'
      })
    expect(getEntriesAtDataPath(data, 'object2/object/*/name'))
      .toStrictEqual({
        'object2/object/one/name': 'one',
        'object2/object/two/name': 'two'
      })
    expect(getEntriesAtDataPath(data, 'object2/object/*/object/*/name'))
      .toStrictEqual({
        'object2/object/one/object/one/name': 'one.one',
        'object2/object/one/object/two/name': 'one.two',
        'object2/object/two/object/one/name': 'two.one',
        'object2/object/two/object/two/name': 'two.two'
      })
    expect(getEntriesAtDataPath(data, 'object3/array/*/*/name'))
      .toStrictEqual({
        'object3/array/0/one/name': 'one.one',
        'object3/array/0/two/name': 'one.two',
        'object3/array/1/one/name': 'two.one',
        'object3/array/1/two/name': 'two.two'
      })
  })

  it('should return deep wildcard matches', () => {
    const data = {
      object: {
        array: [
          { name: 'one' },
          { name: 'two' },
          {
            object: {
              one: { name: 'three' },
              two: { name: 'four' }
            },
            array: [
              { name: 'five' },
              { name: 'six' },
              {
                object: {
                  one: { name: 'seven' },
                  two: { name: 'eight' }
                }
              }
            ]
          }
        ]
      }
    }

    const expected = {
      'object/array/0/name': 'one',
      'object/array/1/name': 'two',
      'object/array/2/object/one/name': 'three',
      'object/array/2/object/two/name': 'four',
      'object/array/2/array/0/name': 'five',
      'object/array/2/array/1/name': 'six',
      'object/array/2/array/2/object/one/name': 'seven',
      'object/array/2/array/2/object/two/name': 'eight'
    }

    let result = getEntriesAtDataPath(data, '**/name')
    expect(result).toEqual(expected)
    expect(Object.values(result)).toEqual(Object.values(expected))

    result = getEntriesAtDataPath(data, 'object/**/name')
    expect(result).toEqual(expected)
    expect(Object.values(result)).toEqual(Object.values(expected))

    expect(getEntriesAtDataPath(data, 'object/**/array/**/name')).toEqual(
      expected
    )

    expect(getEntriesAtDataPath(data, 'object/**/object/**/name')).toEqual({
      'object/array/2/object/one/name': 'three',
      'object/array/2/object/two/name': 'four',
      'object/array/2/array/2/object/one/name': 'seven',
      'object/array/2/array/2/object/two/name': 'eight'
    })
  })

  it('should match zero or more levels with deep wildcards', () => {
    const data = { a: { c: 1, b: { c: 2 } } }
    expect(getEntriesAtDataPath(data, 'a/**/c')).toEqual({
      'a/c': 1,
      'a/b/c': 2
    })
    expect(getEntriesAtDataPath(data, '**/c')).toEqual({
      'a/c': 1,
      'a/b/c': 2
    })
    expect(getEntriesAtDataPath(data, 'a/**/b/c')).toEqual({ 'a/b/c': 2 })
    // At the end of the path, only the values inside:
    expect(getEntriesAtDataPath(data, 'a/b/**')).toEqual({ 'a/b/c': 2 })
    expect(getEntriesAtDataPath(data, 'a/**')).toEqual({
      'a/c': 1,
      'a/b': { c: 2 },
      'a/b/c': 2
    })
  })

  it('should key trailing wildcard entries without slashes', () => {
    const data = { a: { c: 1, b: { c: 2 } } }
    expect(getEntriesAtDataPath(data, 'a/*')).toEqual({
      'a/c': 1,
      'a/b': { c: 2 }
    })
  })
})
