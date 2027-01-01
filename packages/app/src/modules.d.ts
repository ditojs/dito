// The modules that come without types, as far as dito uses them:

declare module 'leather' {
  export function readMediaAttributes(input: Buffer | string): {
    mime: string
    width: number
    height: number
  }
}

declare module 'leather/util' {
  export function lazystream(input: Buffer): {
    identifier(): string | undefined
  }
}
