import type { Knex } from 'knex'

// Provided by the classes that the helper is mixed into:
export interface KnexHelper {
  knex(): Knex
}

export class KnexHelper {
  getDialect(): string | null {
    return this.knex()?.client?.dialect || null
  }

  isPostgreSQL() {
    return this.getDialect() === 'postgresql'
  }

  isMySQL() {
    return this.getDialect() === 'mysql'
  }

  isSQLite() {
    return this.getDialect() === 'sqlite3'
  }

  isMsSQL() {
    return this.getDialect() === 'mssql'
  }

  static mixin(target: object) {
    Object.defineProperties(target, properties)
  }
}

const {
  constructor, // Don't extract constructor, but everything else
  ...properties
} = Object.getOwnPropertyDescriptors(KnexHelper.prototype)
