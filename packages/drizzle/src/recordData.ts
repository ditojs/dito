import type { InferInsertModel, InferSelectModel, Table } from 'drizzle-orm'
import type { Many } from 'drizzle-orm/relations'
import type { IsAny } from './recordTypes.ts'
import type { ModelsByTable } from './register.ts'
import type { AnyModel, Model, Row } from './types.ts'

// What saves take: any columns and relations of the model. Which of them are
// required is left to the server, since hooks and defaults can fill them in.
export type RecordData<TModel extends AnyModel> =
  IsAny<TModel> extends true
    ? Row
    : TModel extends Model<infer TTable, infer TRelations>
      ? IsAny<TTable> extends true
        ? Row
        : ColumnData<TTable> &
            RelationData<TRelations> &
            Omit<GraphData, keyof InferInsertModel<TTable>>
      : never

// The type of the ids of records. Drizzle's types don't tell which column is
// the primary key, unless it is called `id`.
export type IdOf<TModel extends AnyModel> =
  TModel extends Model<infer TTable>
    ? IsAny<TTable> extends true
      ? any
      : InferSelectModel<TTable> extends {
            id: infer TId extends string | number | bigint
          }
        ? TId
        : any
    : never

interface GraphData {
  '#id'?: string
  '#ref'?: string
  // Only the adapter knows which models are users, whose password it hashes:
  'password'?: string
}

type ColumnData<TTable extends Table> = {
  [K in keyof InferInsertModel<TTable>]?: ColumnValue<
    InferInsertModel<TTable>[K]
  >
}

// Dates can also be written as in JSON:
export type ColumnValue<T> = Date extends T ? T | string : T

// NOTE: Rows of to-many relations can hold columns of a join table, which the
// types of Drizzle don't tell, so that unknown names aren't refused there.
type RelationData<TRelations> =
  IsAny<TRelations> extends true
    ? unknown
    : {
        [K in keyof TRelations]?: TRelations[K] extends Many<infer TTableName>
          ? (RelatedData<TTableName> & Record<string, unknown>)[]
          : TRelations[K] extends { targetTableName: infer TTableName }
            ? RelatedData<TTableName> | null
            : never
      }

type RelatedData<TTableName> = TTableName extends keyof ModelsByTable
  ? ModelsByTable[TTableName] extends infer TModel extends AnyModel
    ? RecordData<TModel>
    : Row
  : Row
