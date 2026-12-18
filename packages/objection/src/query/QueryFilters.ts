import { isArray } from '@ditojs/utils'
import Registry from './Registry.ts'
import type { QueryBuilder } from './QueryBuilder.ts'
import type { PlainObject, SchemaObject } from '../types.ts'

/**
 * Registry of known filter type names for use with
 * `{ filter: '...', properties: [...] }` in model filter definitions.
 *
 * Filter types are reusable query filters registered via
 * `QueryFilters.register()`. Dito.js ships with three built-in types:
 * - `'text'` — text search with operators (contains, equals, etc.)
 * - `'equals'` — comparison with one value, or with a list of values
 * - `'date-range'` — date range filtering with from/to parameters
 *
 * Register custom filter types at runtime with
 * `QueryFilters.register()`, then declare them for type safety
 * via module augmentation:
 *
 * ```ts
 * // Register at runtime:
 * QueryFilters.register({
 *   'country': {
 *     parameters: { code: { type: 'string' } },
 *     handler(query, property, { code }) {
 *       query.where(property, code)
 *     }
 *   }
 * })
 *
 * // Declare for type safety:
 * declare module '@ditojs/objection' {
 *   interface QueryFilterTypes {
 *     'country': true
 *   }
 * }
 * ```
 *
 * @see {@link https://github.com/ditojs/dito/blob/main/docs/guide/server/queries.md#filters|Filters}
 */
export interface QueryFilterTypes {
  'text': true
  'equals': true
  'date-range': true
}

type QueryFilter = {
  parameters: SchemaObject
  handler(query: QueryBuilder, property: string, values: PlainObject): void
}

export const QueryFilters = new Registry<QueryFilter>()

QueryFilters.register({
  'text': {
    parameters: {
      operator: {
        type: 'string'
      },
      text: {
        type: 'string'
      }
    },

    handler(query, property, { operator, text }) {
      if (text === undefined) {
        text = operator
        operator = null
      }
      operator ||= 'contains'
      const templates: Record<string, (text: string) => string> = {
        'equals': text => text,
        'contains': text => `%${text}%`,
        'starts-with': text => `${text}%`,
        'ends-with': text => `%${text}`
      }
      if (text) {
        // Match the wildcards of `LIKE` in the text literally:
        const operand = templates[operator]?.(text.replace(/[\\%_]/g, '\\$&'))
        if (operand) {
          if (query.isPostgreSQL()) {
            query.where(property, 'ILIKE', operand)
          } else {
            // Only PostgreSQL escapes with backslashes by default:
            query.whereRaw(
              `LOWER(??) LIKE ? ESCAPE ?`,
              [property, operand.toLowerCase(), '\\']
            )
          }
        }
      }
    }
  },

  'equals': {
    parameters: {
      value: {
        type: ['string', 'number', 'boolean', 'null', 'array'],
        items: { type: ['string', 'number', 'boolean', 'null'] },
        required: true
      }
    },

    handler(query, property, { value }) {
      if (isArray(value)) {
        const values = value.filter(value => value !== null)
        if (values.length < value.length) {
          // `IN (NULL)` matches no rows, so match `null` with `IS NULL`:
          query.where((query: QueryBuilder) =>
            query.whereIn(property, values).orWhereNull(property)
          )
        } else {
          query.whereIn(property, values)
        }
      } else {
        query.where(property, value)
      }
    }
  },

  'date-range': {
    parameters: {
      from: {
        type: 'datetime',
        nullable: true
      },
      to: {
        type: 'datetime',
        nullable: true
      }
    },

    handler(query, property, { from, to }) {
      if (from && to) {
        query.whereBetween(property, [new Date(from), new Date(to)])
      } else if (from) {
        query.where(property, '>=', new Date(from))
      } else if (to) {
        query.where(property, '<=', new Date(to))
      } else {
        // TODO: Can we get validation to catch the case where both are empty?
      }
    }
  }
})
