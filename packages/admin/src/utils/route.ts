import { isArray } from '@ditojs/utils'
import type { Router, RouteLocationRaw } from 'vue-router'

// Queries as objects or as entries, with arrays for repeated keys:
export type Query =
  | Record<string, unknown>
  | [string, unknown][]
  | null
  | undefined

export function formatQuery(query: Query): string {
  const entries = query
    ? isArray(query)
      ? query
      : Object.entries(query)
    : []
  return (
    new URLSearchParams(
      // Expand array values into multiple entries under the same key:
      entries.reduce(
        // `URLSearchParams` converts the values to strings:
        (entries: [string, any][], [key, value]) => {
          if (isArray(value)) {
            for (const val of value) {
              // Keep null values in arrays, but not as strings:
              entries.push([key, val ?? ''])
            }
          } else if (value != null) {
            entries.push([key, value])
          }
          return entries
        },
        []
      )
    )
      .toString()
      // Decode these characters, like vue-router's own query encoding:
      .replaceAll(/%(?:21|24|28|29|2C|2F|3A|3B|3D|3F|40)/g, decodeURIComponent)
  )
}

// Compare whole path segments, so `/items-archive` isn't within `/items`:
export function isPathWithin(path: string, basePath: string): boolean {
  const prefix = basePath.endsWith('/') ? basePath : `${basePath}/`
  return path === basePath || path.startsWith(prefix)
}

// Resolve to whether the navigation happened, as guards may cancel it, e.g. the
// leave guard of a form:
export function navigate(
  router: Router,
  location: RouteLocationRaw
): Promise<boolean> {
  return router.push(location).then(failure => !failure)
}
