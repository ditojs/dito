export interface ArrayLike<T> {
  readonly length: number
  readonly [n: number]: T
}

export interface Dictionary<T> {
  [index: string]: T
}

export type RecursiveArray<T> = Array<T | RecursiveArray<T>>

export type OrArrayOf<T> = T | T[]
