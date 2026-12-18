import path from 'path'

export function resolveFileUrl(url: string) {
  return url?.startsWith('file://')
    ? `file://${path.resolve(url.slice(7))}`
    : url
}
