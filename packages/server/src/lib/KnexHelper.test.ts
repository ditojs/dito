import { KnexHelper } from './KnexHelper.ts'

// Knex instances with only the dialect that the helper reads, and the helper's
// methods as `mixin()` adds them:
class Catalog {
  declare static knexInstance: { client: { dialect?: string } } | null
  declare static getDialect: KnexHelper['getDialect']
  declare static isPostgreSQL: KnexHelper['isPostgreSQL']
  declare static isMySQL: KnexHelper['isMySQL']
  declare static isSQLite: KnexHelper['isSQLite']
  declare static isMsSQL: KnexHelper['isMsSQL']

  static knex() {
    return this.knexInstance
  }
}

KnexHelper.mixin(Catalog)

function createCatalog(dialect: string | null) {
  return class extends Catalog {
    static knexInstance = dialect ? { client: { dialect } } : null
  }
}

describe('KnexHelper', () => {
  it.each([
    ['postgresql', 'isPostgreSQL'],
    ['mysql', 'isMySQL'],
    ['sqlite3', 'isSQLite'],
    ['mssql', 'isMsSQL']
  ])('detects the %s dialect with %s()', (dialect, method) => {
    const catalogClass = createCatalog(dialect)
    expect(catalogClass.getDialect()).toBe(dialect)
    for (const otherMethod of [
      'isPostgreSQL',
      'isMySQL',
      'isSQLite',
      'isMsSQL'
    ] as const) {
      expect(catalogClass[otherMethod]()).toBe(otherMethod === method)
    }
  })

  it('returns null as dialect without a knex instance', () => {
    const catalogClass = createCatalog(null)
    expect(catalogClass.getDialect()).toBe(null)
    expect(catalogClass.isPostgreSQL()).toBe(false)
  })

  it('returns null as dialect for clients without a dialect', () => {
    const catalogClass = class extends Catalog {
      static knexInstance = { client: {} }
    }
    expect(catalogClass.getDialect()).toBe(null)
  })

  it('does not copy the constructor', () => {
    expect(Object.hasOwn(Catalog, 'getDialect')).toBe(true)
    expect(Catalog.constructor).toBe(Function)
  })
})
