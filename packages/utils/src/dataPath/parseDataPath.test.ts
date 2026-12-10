import { parseDataPath } from './parseDataPath.ts'

describe('parseDataPath()', () => {
  it('should parse JSON pointers', () => {
    expect(parseDataPath('/object/array/1/prop'))
      .toStrictEqual(['object', 'array', '1', 'prop'])
  })

  it('should parse property access notation', () => {
    const expected = ['object', 'array', '1', 'prop']
    expect(parseDataPath('.object.array[1].prop')).toStrictEqual(expected)
    expect(parseDataPath(`.object["array"][1].prop`)).toStrictEqual(expected)
    expect(parseDataPath(`['object']['array'][1]['prop']`))
      .toStrictEqual(expected)
  })

  it(`should parse 'relative' JSON pointers`, () => {
    expect(parseDataPath('object/array/1/prop'))
      .toStrictEqual(['object', 'array', '1', 'prop'])
  })

  it(`should parse 'relative' property access notation`, () => {
    expect(parseDataPath('object.array[1].prop'))
      .toStrictEqual(['object', 'array', '1', 'prop'])
  })

  it('should parse relative and absolute tokens', () => {
    expect(parseDataPath('/object/property1/../property2/../value'))
      .toStrictEqual(['object', 'property1', '..', 'property2', '..', 'value'])
    expect(parseDataPath('../object/value'))
      .toStrictEqual(['..', 'object', 'value'])
    expect(parseDataPath('./object/value'))
      .toStrictEqual(['.', 'object', 'value'])
    // This happens when concatenating a data path with another absolute one, an
    // empty space will be interpreted as "start from scratch" when normalizing.
    expect(parseDataPath('//object/value'))
      .toStrictEqual(['', 'object', 'value'])
  })

  it('should handle white-space in JSON pointers', () => {
    expect(parseDataPath('/object/property name'))
      .toStrictEqual(['object', 'property name'])
  })

  it('should handle white-space in property access notation', () => {
    const expected = ['object', 'property name']
    expect(parseDataPath(`.object["property name"]`)).toStrictEqual(expected)
    expect(parseDataPath(`.object['property name']`)).toStrictEqual(expected)
  })

  it('should return a clone if argument is already an array', () => {
    const array = ['object', 'array', '1']
    const actual = parseDataPath(array)
    expect(actual).toStrictEqual(array)
    expect(actual).not.toBe(array)
  })

  it('should return undefined for null and undefined', () => {
    expect(parseDataPath(null)).toBe(undefined)
    expect(parseDataPath(undefined)).toBe(undefined)
  })

  it('should throw for other values than array / string', () => {
    // @ts-expect-error: Not a data path.
    expect(() => parseDataPath({})).toThrow(
      `Invalid data path: '[object Object]'.`
    )
    // @ts-expect-error: Not a data path.
    expect(() => parseDataPath(false)).toThrow(`Invalid data path: 'false'.`)
    // @ts-expect-error: Not a data path.
    expect(() => parseDataPath(10)).toThrow(`Invalid data path: '10'.`)
  })

  it('should parse an empty string to an empty array', () => {
    expect(parseDataPath('')).toStrictEqual([])
  })
})
