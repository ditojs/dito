import type {
  Column,
  ExtractTablesFromSchema,
  InferSelectModel,
  Operators,
  RelationsBuilder,
  SQL,
  Table
} from 'drizzle-orm'
import type { AnyRelation, Schema } from 'drizzle-orm/relations'
import type { Application, AssetFile, AssetFileObject } from '@ditojs/app'
import type { AssetRecord } from '@ditojs/app/internal'
import type { RequestContext } from '@ditojs/server'
import type {
  Schema as PropertySchema,
  ValidateResult
} from '@ditojs/schema'
import type { DrizzleAdapter } from './adapter.ts'
import type { ColumnOf, Dialect } from './dialects/index.ts'
import type { ColumnValue } from './recordData.ts'
import type { IsAny } from './recordTypes.ts'
import type { Database } from './register.ts'

export type Row = Record<string, any>

// A Drizzle database or transaction handle (works identically on pg and
// PGlite). What apps see is a `Database` instead, whose type they register.
export type DrizzleDb = any

export type Operand = string | number | bigint | boolean | Date

export type OrderDirection =
  | 'asc'
  | 'desc'
  | 'asc first'
  | 'asc last'
  | 'desc first'
  | 'desc last'

export interface WhereOperators {
  eq?: Operand
  ne?: Operand
  gt?: Operand
  gte?: Operand
  lt?: Operand
  lte?: Operand
  like?: string
  notLike?: string
  ilike?: string
  notIlike?: string
  in?: Operand[]
  notIn?: Operand[]
  isNull?: true
  isNotNull?: true
}

export interface Where {
  AND?: Where[]
  OR?: Where[]
  NOT?: Where
  // SQL, as Drizzle's relational queries take it, for what the operators can't
  // say:
  RAW?: SQL | ((table: any, operators: Operators) => SQL)
  [property: string]:
    | Operand
    | WhereOperators
    | Where
    | Where[]
    | SQL
    | ((table: any, operators?: any) => SQL)
    | undefined
}

// What a query finds and loads, as plain data in the form of the relational
// queries of Drizzle:
export interface Shape {
  // What to load of a record, by name: columns of its table, `properties` of
  // its model, and in relations through a join table, the other columns of
  // that table. Without it, the columns of the table that aren't hidden.
  properties?: Record<string, true>
  // The relations to load, each with its own shape, the name of one of the
  // shapes of its model, or `true` for all of it:
  with?: Record<string, Shape | string | true>
  where?: Where
  orderBy?: Record<string, OrderDirection>
  // Loads the records with a query of its own, for what the data can't say,
  // such as joins and `DISTINCT ON`. The relations in `with` are then loaded
  // for them.
  query?: (db: Database, context?: RequestContext) => Promise<Row[]>
}

// Says what the queries of a model controller find and load, such as only
// the records of the user, with their relations:
export type Find =
  | Shape
  | string
  | ((context: RequestContext) => Shape | string)

// The shapes that a model names in its `shapes`, as functions where they
// depend on when they are used:
export type ModelShapes = Record<string, Shape | (() => Shape)>

export interface AssetFieldConfig {
  storage: string
  maxSize?: number | string
  // The allowed extensions of new files, as a list or separated by commas:
  extensions?: string | string[]
  // Whether the files of images store their width and height, and the color
  // space of their embedded profile, like `'gray'`, `'rgb'` or `'cmyk'`:
  readDimensions?: boolean
  readColorProfile?: boolean
}

export type RelationsRecord = Record<string, AnyRelation>

// A relation of a model as the loader and the saves read it, from the
// relational config of Drizzle and `ownedRelations` of the model:
export interface ModelRelation {
  name: string
  // The related model:
  model: Model
  many: boolean
  // Whether the records belong to their parent, which creates and deletes
  // them. Others are linked and unlinked.
  owned: boolean
  // Whether this model holds the key that refers to the related record, as
  // `Order.billingAddressId`. Otherwise the related record refers to it, as
  // `Address.customerId`. Only to-one relations hold keys.
  hasForeignKey: boolean
  // The properties that relate the records: `from` of this model, `to` of the
  // related one.
  from: string
  to: string
  // The join table of many-to-many relations, with the properties that hold
  // the values of `from` and `to`, and `extras`, its other columns:
  through?: {
    // Any table, for the queries of every database to take it:
    table: any
    from: string
    to: string
    extras: string[]
  }
  // The condition that the related records meet:
  where?: Where
}

// Before a save, `items` hold the values to write, of which any can be missing,
// afterwards whole rows. `stored` are the rows from before the save, and
// `inputs` the data as given, with that of relations.
export interface HookContext<TItem = Row, TStored = Row> {
  items: TItem[]
  inputs?: Row[]
  stored?: TStored[]
  tx: Database
  app: Application
}

type Hook<TItem, TStored> = (
  ctx: HookContext<TItem, TStored>
) => void | Promise<unknown>

export interface ModelHooks<TTable extends Table = any> {
  'before:insert'?: Hook<ChangedRow<TTable>, TableRow<TTable>>
  'after:insert'?: Hook<TableRow<TTable>, TableRow<TTable>>
  'before:update'?: Hook<
    ChangedRow<TTable> & ChangedId<TTable>,
    TableRow<TTable>
  >
  'after:update'?: Hook<TableRow<TTable>, TableRow<TTable>>
  'before:delete'?: Hook<TableRow<TTable>, TableRow<TTable>>
  'after:delete'?: Hook<TableRow<TTable>, TableRow<TTable>>
}

// The values to write, as given: only the database turns dates into `Date`.
type ChangedRow<TTable extends Table> = {
  [K in keyof TableRow<TTable>]?: ColumnValue<TableRow<TTable>[K]>
}

// Updates always tell the id of the record:
type ChangedId<TTable extends Table> =
  TableRow<TTable> extends { id: infer TId extends {} } ? { id: TId } : unknown

type TableRow<TTable extends Table> =
  IsAny<TTable> extends true ? Row : InferSelectModel<TTable>

// What the `validate()` functions of properties and models receive next to
// their `data`:
export interface ValidateContext {
  app: Application
  adapter: DrizzleAdapter
  // The database that the save runs on: the transaction of its request, one
  // of its own, or the database of the adapter.
  database: Database
  options: { patch: boolean; async: boolean; graph: boolean }
}

// Checks the whole data of a record, after its properties and, in graphs, its
// relations passed their own checks:
export type ModelValidate<TTable extends Table = any> = (
  params: { data: ChangedRow<TTable> & Row } & ValidateContext
) => ValidateResult | Promise<ValidateResult>

// The rule that checks the values of a column, in the keywords of
// `@ditojs/schema`. The type, `nullable` and `required` come from the column,
// unless the rule sets them:
export type ColumnRule<TColumn extends Column = Column> = PropertySchema<
  unknown extends TColumn['_']['data'] ? any : TColumn['_']['data'],
  ValidateContext
> & {
  hidden?: boolean
  version?: boolean
}

// A property that the database computes from the table of the model, or one
// that JavaScript computes from its `depends`, which are loaded for it:
// columns, other properties and relations of the model, or paths through its
// relations such as `edition.book.name`. Both are only read, never written.
export type PropertyDefinition<TTable extends Table = Table> =
  | {
      sql: (table: TTable) => SQL
      hidden?: boolean
      get?: never
      depends?: never
      version?: never
    }
  | {
      get: (row: InferSelectModel<TTable> & Record<string, any>) => unknown
      depends?: readonly string[]
      hidden?: boolean
      sql?: never
      version?: never
    }

// What the loader reads of a property that JavaScript computes:
export interface GetProperty {
  depends: readonly string[]
  get(row: Row): unknown
}

// Turns the names in the shapes of a model that it doesn't know into errors.
// Shapes that also select columns of a join table, or sort by them, are written
// where a relation loads them, not here.
export type CheckedShape<
  TShape,
  TProperties extends string,
  TRelations extends string
> = TShape extends () => infer TResult
  ? () => CheckedShape<TResult, TProperties, TRelations>
  : {
      properties?: TShape extends { properties?: infer T }
        ? CheckedNames<T, TProperties>
        : undefined
      with?: TShape extends { with?: infer T }
        ? CheckedNames<T, TRelations>
        : undefined
      where?: TShape extends { where?: infer T }
        ? CheckedNames<T, TProperties | 'AND' | 'OR' | 'NOT' | 'RAW'>
        : undefined
      orderBy?: TShape extends { orderBy?: infer T }
        ? CheckedNames<T, TProperties>
        : undefined
    } & CheckedOptions<TShape>

type CheckedNames<T, TNames extends string> = string extends keyof T
  ? T
  : { [K in keyof T]: K extends TNames ? T[K] : never }

// Turns options that shapes don't have into errors, also in the shapes of their
// relations, which inferred types would otherwise allow.
type CheckedOptions<TShape> = TShape extends object
  ? { [K in Exclude<keyof TShape, keyof Shape>]: never } & (TShape extends {
      with: infer T
    }
      ? string extends keyof T
        ? unknown
        : { with: { [K in keyof T]: CheckedOptions<T[K]> } }
      : unknown)
  : unknown

// Types a property by its definition, and turns keys that the definition
// doesn't have into errors.
type CheckedProperty<TProperty, TDefinition> = TDefinition & {
  [K in Exclude<keyof TProperty, KeyOf<TDefinition>>]: never
}

// The keys of all members of a union:
type KeyOf<T> = T extends unknown ? keyof T : never

// The keys of the tables in a schema. Without a schema any key, so that the
// missing `schema` is reported, not the key.
export type TableKeyOf<TSchema extends Record<string, unknown>> =
  string extends keyof TSchema
    ? string
    : keyof ExtractTablesFromSchema<TSchema> & string

export type TableOf<
  TSchema extends Record<string, unknown>,
  TTableName extends TableKeyOf<TSchema>
> = TTableName extends keyof ExtractTablesFromSchema<TSchema>
  ? Extract<ExtractTablesFromSchema<TSchema>[TTableName], Table>
  : any

export interface ModelDefinition<
  TSchema extends Record<string, unknown> = Record<string, unknown>,
  TTableName extends TableKeyOf<TSchema> = TableKeyOf<TSchema>,
  TRelations extends RelationsRecord = RelationsRecord,
  TProperties = Record<string, PropertyDefinition>,
  TShapes = ModelShapes,
  TTable extends Table = TableOf<TSchema, TTableName>
> {
  // The schema of the app, and the key of the table of the model in it:
  schema: TSchema
  table: TTableName
  // The relations of the model, with the builder of Drizzle:
  relations?: (
    r: RelationsBuilder<ExtractTablesFromSchema<TSchema>>
  ) => TRelations
  // The relations whose records belong to the records of the model:
  ownedRelations?: (keyof TRelations & string)[]
  timestamps?: boolean
  assets?: Record<string, AssetFieldConfig>
  // The rules that check the values of columns, by their names, and the
  // values that the database or JavaScript computes, loaded where the
  // `properties` of shapes name them, by their own names:
  properties?: TProperties & {
    [K in keyof TProperties]: K extends keyof TTable['_']['columns']
      ? CheckedProperty<
          TProperties[K],
          ColumnRule<TTable['_']['columns'][K]>
        >
      : CheckedProperty<TProperties[K], PropertyDefinition<TTable>>
  }
  shapes?: TShapes & {
    // The shape itself types what functions return and `query` takes. Where the
    // names aren't known, also after a mistake, it is all there is to check:
    [K in keyof TShapes]: string extends K
      ? Shape | (() => Shape)
      : (Shape | (() => Shape)) &
          CheckedShape<
            TShapes[K],
            NoInfer<
              | (keyof TTable['_']['columns'] & string)
              | (keyof TProperties & string)
            >,
            NoInfer<keyof TRelations & string>
          >
  }
  validate?: ModelValidate<TTable>
  hooks?: ModelHooks<TTable>
}

// Without type arguments, any model, whatever its table and relations. The
// properties and shapes say what its records hold, see `RecordOf`:
export interface Model<
  TTable extends Table = any,
  TRelations extends RelationsRecord = any,
  TTables extends Schema = any,
  TTableName extends string = any,
  TProperties = any,
  TShapes = any
> {
  // The schema that the model was defined for, the key of its table in it,
  // and what defines its relations:
  readonly schema: Record<string, unknown>
  readonly tableName: TTableName
  readonly defineRelations?: (r: RelationsBuilder<TTables>) => TRelations
  readonly ownedRelations: readonly string[]
  readonly table: TTable
  /** @internal */
  readonly dialect: Dialect
  readonly idColumn: string
  readonly columns: Record<string, ColumnOf<TTable>>
  readonly timestamps: boolean
  readonly versionProperty: string | undefined
  readonly hidden: readonly string[]
  readonly dates: readonly string[]
  readonly assets: Record<string, AssetFieldConfig>
  readonly sqlProperties: Record<string, SQL>
  readonly getProperties: Record<string, GetProperty>
  readonly shapes: TShapes
  // The schemas of the columns, with what their rules and columns imply:
  readonly columnSchemas: Record<string, PropertySchema<any, ValidateContext>>
  readonly validate?: ModelValidate
  readonly hooks: ModelHooks
  // The adapter names the model after its key in `models`, attaches itself,
  // and resolves its relations with those of the other models:
  adapter: DrizzleAdapter
  name: string
  relations: Record<string, ModelRelation>
  getColumn(name: string): ColumnOf<TTable>
}

export type AnyModel = Model

export type AssetRow = Row & AssetRecord

export interface AssetsStore {
  findByKey(tx: DrizzleDb, key: string): Promise<AssetRow | null>
  createAssets(
    tx: DrizzleDb,
    storage: string,
    files: (AssetFile | AssetFileObject)[],
    count?: number
  ): Promise<void>
  incrementCounts(tx: DrizzleDb, files: AssetFile[]): Promise<void>
  decrementCounts(tx: DrizzleDb, keys: string[]): Promise<void>
  getCount(tx: DrizzleDb, key: string): Promise<number | null>
}
