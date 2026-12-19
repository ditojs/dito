import { setValueAtDataPath } from './setValueAtDataPath.ts'

describe('setValueAtDataPath()', () => {
  const data = {
    object: {
      array: [
        {} as Record<string, unknown>
      ],
      number: 10
    }
  }

  const add = { prop: 'new' }

  it('should add data at a path to a given object', () => {
    expect(() => setValueAtDataPath(data, 'object.array[0].added', add))
      .not.toThrow()
    expect(data.object.array[0].added).toStrictEqual(add)
  })

  it('should add data at a path to a given array', () => {
    expect(() => setValueAtDataPath(data, 'object.array[1]', add)).not.toThrow()
    expect(data.object.array[1]).toStrictEqual(add)
  })

  it('should throw an error with faulty paths', () => {
    expect(() => setValueAtDataPath(data, 'object/unknown/prop', add))
      .toThrow('Invalid path: object/unknown/prop')
    expect(() => setValueAtDataPath(data, ['object', 'unknown', 'prop'], add))
      .toThrow('Invalid path: object/unknown/prop')
  })

  it('should throw an error with invalid target', () => {
    expect(() => setValueAtDataPath(data, 'object/number/invalid', add))
      .toThrow('Invalid path: object/number/invalid')
  })

  it('should reject empty paths and __proto__ segments', () => {
    expect(() => setValueAtDataPath({}, '', 1)).toThrow(
      `Invalid data path: ''.`
    )
    expect(() => setValueAtDataPath({}, [], 1)).toThrow(
      `Invalid data path: ''.`
    )
    expect(() => setValueAtDataPath({}, '__proto__/polluted', 1)).toThrow(
      `Invalid data path: '__proto__/polluted'.`
    )
    expect(Object.prototype).not.toHaveProperty('polluted')
    // Other property names such as `constructor` remain writable:
    const target: Record<string, unknown> = {}
    setValueAtDataPath(target, 'constructor', 'custom')
    expect(target.constructor).toBe('custom')
  })
})
