import type { Model } from './types.ts'

// What an app registers of itself, by adding its `models` and the type of its
// `database` to this interface:
export interface Register {}

// The database of the app, or a transaction of it, with what both have in
// common: some drivers have methods that their transactions don't.
export type Database = Register extends { database: infer TDatabase }
  ? Pick<TDatabase, keyof TDatabase & keyof TransactionOf<TDatabase>>
  : any

type TransactionOf<TDatabase> = TDatabase extends {
  transaction: (
    callback: (transaction: infer TTransaction) => any,
    ...args: any
  ) => any
}
  ? TTransaction
  : never

type RegisteredModels = Register extends { models: infer TModels }
  ? TModels
  : {}

// The registered models by the keys of their tables, as relations refer to
// them:
export type ModelsByTable = {
  [K in keyof RegisteredModels as RegisteredModels[K] extends Model<
    any,
    any,
    any,
    infer TTableName
  >
    ? TTableName
    : never]: RegisteredModels[K]
}
