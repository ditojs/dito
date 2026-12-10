// The modules that come without types, as far as dito uses them:

declare module 'knex/lib/dialects/postgres/index.js' {
  import type { Knex } from 'knex'

  export default class PostgresClient extends Knex.Client {
    // The type parsers of the config, see `PostgreSQLClient`:
    config: Knex.Config & {
      typeParsers?: Record<string, (value: string) => unknown>
    }
  }
}

declare module 'knex/lib/dialects/better-sqlite3/index.js' {
  import type { Knex } from 'knex'

  export default class BetterSQLite3Client extends Knex.Client {
    _formatBindings(bindings?: unknown[]): unknown[]
  }
}

declare module 'leather' {
  export function readMediaAttributes(input: Buffer | string): {
    mime: string
    width: number
    height: number
  }
}

declare module 'passthrough-counter' {
  import { Transform } from 'stream'

  export default class Counter extends Transform {
    length: number
  }
}
