/// <reference path="./modules.d.ts" />
export type LiteralUnion<T extends U, U = string> =
  T | (U & Record<never, never>)

// Data, options and configs, as plain objects of any shape:
export type PlainObject = Record<string, any>

// Schemas, as plain objects of any shape:
export type SchemaObject = Record<string, any>

export type OrArrayOf<T> = T | T[]

export type OrPromiseOf<T> = T | Promise<T>
