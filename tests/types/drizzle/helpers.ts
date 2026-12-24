import { sql, type ExtractTablesFromSchema, type SQL } from 'drizzle-orm'
import type { AnyRelation, Many, One } from 'drizzle-orm/relations'
import { defineModel } from '@ditojs/drizzle'

// Helpers around `defineModel()`, as apps write them for what their models
// share.

// Adds nothing to the types:
export const defineTimedModel: typeof defineModel = definition =>
  defineModel({ timestamps: true, ...definition })

type TableKey<TSchema extends Record<string, unknown>> =
  string extends keyof TSchema
    ? string
    : keyof ExtractTablesFromSchema<TSchema> & string

type Definition<
  TSchema extends Record<string, unknown>,
  TTable extends TableKey<TSchema>,
  TRelations extends Record<string, AnyRelation>,
  TProperties extends Record<string, any>,
  TShapes extends Record<string, any>
> = Parameters<
  typeof defineModel<TSchema, TTable, TRelations, TProperties, TShapes>
>[0]

type RevisionRelations<TTable extends string> = {
  previous: One<TTable, true>
  revisions: Many<TTable>
}

type RevisionProperties = { isLatest: { sql: () => SQL<boolean> } }

// Adds relations and a property to any table:
export function defineRevisionedModel<
  TSchema extends Record<string, unknown>,
  TTable extends TableKey<TSchema>,
  TRelations extends Record<string, AnyRelation> = Record<string, AnyRelation>,
  const TProperties extends Record<string, any> = {},
  const TShapes extends Record<string, any> = {}
>(definition: {
  schema: TSchema
  table: TTable
  relations?: Definition<
    TSchema,
    TTable,
    TRelations,
    TProperties,
    TShapes
  >['relations']
  properties?: Definition<
    TSchema,
    TTable,
    TRelations,
    TProperties,
    TShapes
  >['properties']
  shapes?: Definition<
    TSchema,
    TTable,
    TRelations & RevisionRelations<TTable>,
    TProperties & RevisionProperties,
    TShapes
  >['shapes']
}): ReturnType<
  typeof defineModel<
    TSchema,
    TTable,
    (string extends keyof TRelations ? {} : TRelations) &
      RevisionRelations<TTable>,
    TProperties & RevisionProperties,
    TShapes
  >
> {
  const { table, relations, properties } = definition as any
  return defineModel({
    ...(definition as any),
    relations: (r: any) => ({
      previous: r.one[table]({ from: r[table].previousId, to: r[table].id }),
      revisions: r.many[table]({ from: r[table].id, to: r[table].previousId }),
      ...relations?.(r)
    }),
    properties: { isLatest: { sql: () => sql<boolean>`true` }, ...properties }
  }) as any
}
