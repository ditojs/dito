import type { InferSelectModel, SQL, Table } from 'drizzle-orm'
import type { Many, One } from 'drizzle-orm/relations'
import type { ModelsByTable } from './register.ts'
import type {
  AnyModel,
  CheckedShape,
  Model,
  Row,
  Shape
} from './types.ts'

// NOTE: These types never claim what isn't known for sure: where the model or
// the shape don't tell, records are of type `Row`.

// The record that a shape loads: one that the model names, one written inline,
// or without any, all columns that aren't hidden.
export type RecordOf<
  TModel extends AnyModel,
  TFind extends ShapeOf<TModel> | ShapeNameOf<TModel> | undefined = undefined
> = TFind extends unknown
  ? LoadedRecord<TModel, ResolvedShape<TModel, TFind>>
  : never

// Whether a `find` can load its records with a `query`, which can be anything:
export type HasQuery<TModel extends AnyModel, TFind> =
  true extends HasKey<ResolvedShape<TModel, TFind>, 'query'> ? true : false

// The shapes and names of shapes that a model knows:
export type ShapeOf<TModel extends AnyModel> = Omit<
  Shape,
  'properties' | 'with'
> & {
  properties?: { [K in PropertyNameOf<TModel>]?: true }
  with?: { [K in RelationNameOf<TModel>]?: Shape | string | true }
}

export type ShapeNameOf<TModel extends AnyModel> =
  TModel extends Model<any, any, any, any, any, infer TShapes>
    ? true extends IsAny<TModel> | IsAny<TShapes>
      ? string
      : keyof TShapes & string
    : never

type PropertyNameOf<TModel extends AnyModel> =
  TModel extends Model<infer TTable, any, any, any, infer TProperties>
    ? true extends IsAny<TTable> | IsAny<TProperties>
      ? string
      : (keyof TTable['_']['columns'] | keyof TProperties) & string
    : never

type RelationNameOf<TModel extends AnyModel> =
  TModel extends Model<any, infer TRelations>
    ? IsAny<TRelations> extends true
      ? string
      : keyof TRelations & string
    : never

type LoadedRecord<TModel, TShape> =
  TModel extends Model<
    infer TTable,
    infer TRelations,
    any,
    any,
    infer TProperties
  >
    ? true extends
        | IsAny<TModel>
        | IsAny<TTable>
        | IsAny<TProperties>
        | IsUnclear<TShape>
      ? Row
      : Simplify<
          LoadedProperties<TTable, TProperties, TShape> &
            LoadedRelations<TRelations, TShape>
        >
    : never

type LoadedProperties<
  TTable extends Table,
  TProperties,
  TShape
> = TShape extends { properties: infer TNames }
  ? {
      -readonly [K in keyof TNames]: K extends keyof InferSelectModel<TTable>
        ? InferSelectModel<TTable>[K]
        : K extends keyof TProperties
          ? ComputedValue<TProperties[K]>
          : unknown
    }
  : Omit<InferSelectModel<TTable>, HiddenNames<TProperties>>

type ComputedValue<TProperty> = TProperty extends {
  sql: (...args: any) => SQL<infer TValue>
}
  ? TValue
  : TProperty extends { get: (...args: any) => infer TValue }
    ? TValue
    : unknown

// Only `false` says for sure that a column isn't hidden, not `boolean`:
type HiddenNames<TProperties> = {
  [K in keyof TProperties]: 'hidden' extends keyof TProperties[K]
    ? TProperties[K] extends { hidden?: false }
      ? never
      : K
    : never
}[keyof TProperties]

type LoadedRelations<TRelations, TShape> = TShape extends { with: infer TWith }
  ? {
      -readonly [K in keyof TWith]: K extends keyof TRelations
        ? LoadedRelation<TRelations[K], TWith[K]>
        : unknown
    }
  : {}

type LoadedRelation<TRelation, TFind> =
  IsAny<TRelation> extends true
    ? any
    : TRelation extends { targetTableName: infer TTableName }
      ? TTableName extends keyof ModelsByTable
        ? RelatedRecords<
            TRelation,
            ResolvedShape<ModelsByTable[TTableName], TFind>,
            ModelsByTable[TTableName]
          >
        : RelatedRecords<TRelation, TFind, AnyModel>
      : unknown

type RelatedRecords<TRelation, TShape, TModel> =
  TRelation extends Many<any>
    ? LoadedRecord<TModel, TShape>[]
    : LoadedRecord<TModel, TShape> | MissingRecord<TRelation, TShape>

// To-one relations can be missing, unless they are `optional: false` and the
// shape is known not to filter them:
type MissingRecord<TRelation, TShape> =
  TRelation extends One<any, infer TOptional>
    ? true extends TOptional | IsAny<TShape> | CanFilter<TShape>
      ? null
      : never
    : never

// Distributes over the shapes that `with` can be:
type CanFilter<TShape> = TShape extends string ? true : HasKey<TShape, 'where'>

// Refuses names and options that the model and its shapes don't know:
export type CheckedFind<
  TModel extends AnyModel,
  TFind
> = TFind extends object
  ? CheckedShape<TFind, PropertyNameOf<TModel>, RelationNameOf<TModel>> &
      CheckedRelations<TModel, TFind>
  : unknown

// Checks the shapes of relations by the models that they lead to:
type CheckedRelations<TModel, TFind> = TFind extends { with: infer TWith }
  ? TModel extends Model<any, infer TRelations>
    ? {
        with: {
          [K in keyof TWith]: K extends keyof TRelations
            ? CheckedRelation<TRelations[K], TWith[K]>
            : unknown
        }
      }
    : unknown
  : unknown

// Records of to-many relations can also have the columns of a join table, so
// their properties can be of any name:
type CheckedRelation<TRelation, TFind> =
  RelatedModel<TRelation> extends infer TModel extends AnyModel
    ? TFind extends string
      ? string extends TFind
        ? unknown
        : ShapeNameOf<TModel>
      : TFind extends object
        ? CheckedShape<
            TFind,
            TRelation extends Many<any> ? string : PropertyNameOf<TModel>,
            RelationNameOf<TModel>
          > &
            CheckedRelations<TModel, TFind>
        : unknown
    : unknown

// The registered model of a relation, or without one, any model:
export type RelatedModel<TRelation> = TRelation extends {
  targetTableName: infer TTableName extends keyof ModelsByTable
}
  ? Extract<ModelsByTable[TTableName], AnyModel>
  : AnyModel

// The shape that a `find` or an entry of `with` stands for. Names that aren't
// literals can be any shape.
type ResolvedShape<TModel, TFind> =
  IsAny<TFind> extends true
    ? any
    : [TFind] extends [undefined]
      ? {}
      : TFind extends true
        ? {}
        : TFind extends string
          ? TModel extends Model<any, any, any, any, any, infer TShapes>
            ? string extends keyof TShapes
              ? any
              : TFind extends keyof TShapes
                ? TShapes[TFind] extends () => infer TShape
                  ? TShape
                  : TShapes[TFind]
                : any
            : any
          : TFind

// Whether a shape doesn't tell what it loads: with a `query` of its own, or
// with names that are optional or of a wide type, as in `Shape` itself.
type IsUnclear<TShape> =
  IsAny<TShape> extends true
    ? true
    :
        | HasKey<TShape, 'query'>
        | HasUnclearNames<TShape, 'properties'>
        | HasUnclearNames<TShape, 'with'>

type HasUnclearNames<TShape, TKey extends string> = TKey extends keyof TShape
  ? TShape extends { [K in TKey]: infer TNames }
    ? string extends keyof TNames
      ? true
      : false
    : true
  : false

// Distributes over the members of a union:
type HasKey<T, TKey extends string> = T extends unknown
  ? TKey extends keyof T
    ? true
    : false
  : never

export type IsAny<T> = 0 extends 1 & T ? true : false

type Simplify<T> = { [K in keyof T]: T[K] } & {}
