import { Readable } from 'node:stream'
import type { Context } from 'hono'
import { getMimeType } from 'hono/utils/mime'
import { createRequestContext } from './context.ts'
import type { DitoEnv } from './types.ts'

export interface SendFileOptions {
  filename?: string
  // Default: the type of the file's extension.
  type?: string
  // Shows the file in the browser, instead of downloading it.
  inline?: boolean
}

// The body may also be a stream, such as a Node `Readable`. Errors of a stream
// come after the headers are sent, so they go to the `onError` of the API,
// which routes outside of APIs don't have.
export function sendFile(
  c: Context<DitoEnv>,
  body: BodyInit | Uint8Array | AsyncIterable<Uint8Array>,
  { filename, type, inline }: SendFileOptions = {}
) {
  if (body instanceof Readable) {
    body.on('error', error => {
      // A client that leaves closes the stream early, which is no error:
      if (!('code' in error && error.code === 'ERR_STREAM_PREMATURE_CLOSE')) {
        c.var.onError?.(createRequestContext(c, { error }))
      }
    })
  }
  return c.body(body as never, 200, {
    'Content-Type': (
      type ||
      (filename && getMimeType(filename)) ||
      'application/octet-stream'
    ),
    'Content-Disposition': getDisposition(inline, filename)
  })
}

function getDisposition(inline?: boolean, filename?: string) {
  const type = inline ? 'inline' : 'attachment'
  if (filename) {
    // The plain name is for clients that don't read `filename*`.
    const plainName = filename.replace(/[^\x20-\x7e]|["\\]/g, '_')
    // `filename*` doesn't allow the characters `'()*`, which
    // `encodeURIComponent()` keeps.
    const encodedName = encodeURIComponent(filename).replace(
      /['()*]/g,
      char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
    )
    return `${type}; filename="${plainName}"; filename*=UTF-8''${encodedName}`
  } else {
    return type
  }
}
