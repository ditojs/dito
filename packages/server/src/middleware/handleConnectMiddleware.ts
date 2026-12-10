import { PassThrough } from 'stream'
import { isString, isArray, isObject } from '@ditojs/utils'
import type { IncomingMessage } from 'http'
import type { Context, Next } from '../types.ts'

type ConnectMiddleware = (
  req: IncomingMessage,
  res: object,
  next: (error?: unknown) => void
) => void

export function handleConnectMiddleware(
  middleware: ConnectMiddleware,
  { expandMountPath = false }: { expandMountPath?: boolean }
) {
  return (ctx: Context, next: Next) => {
    return new Promise<unknown>((resolve, reject) => {
      const { req } = ctx
      const mountedUrl = req.url
      if (expandMountPath && ctx.mountPath) {
        // Hand the full url including the mount path to the connect
        // middleware, and restore the mounted url before returning to Koa.
        req.url = ctx.mountPath + mountedUrl
      }

      function restoreUrl() {
        req.url = mountedUrl
      }

      let bodyStream: PassThrough | null = null

      const res = {
        locals: ctx.state,

        get statusCode() {
          return ctx.status
        },

        set statusCode(status: number) {
          ctx.status = status
        },

        getHeader(field: string) {
          // console.log('getHeader', ...arguments)
          return ctx.response.get(field)
        },

        setHeader(field: string, value: string | string[]) {
          // console.log('setHeader', ...arguments)
          ctx.set(field, value)
        },

        appendHeader(field: string, value: string | string[]) {
          // console.log('appendHeader', ...arguments)
          ctx.append(field, value)
        },

        // Node's `writeHead()` takes the headers in several forms:
        writeHead(status: number, message?: any, headers?: any) {
          // console.log('writeHead', ...arguments)
          ctx.status = status
          if (isString(message)) {
            ctx.body = message
          } else {
            headers = message
          }
          if (isArray(headers)) {
            // Convert raw headers array to object.
            headers = Object.fromEntries(
              headers.reduce(
                // Translate raw array to [field, value] tuples.
                (entries: string[][], value: string, index: number) => {
                  if (index & 1) {
                    // Odd: value
                    entries[entries.length - 1].push(value)
                  } else {
                    // Even: field
                    entries.push([value])
                  }
                  return entries
                },
                []
              )
            )
          }
          if (isObject(headers)) {
            // Koa converts the values of the headers to strings:
            ctx.set(headers as Record<string, string>)
          }
        },

        write(...args: Parameters<PassThrough['write']>) {
          // console.log('write', ...arguments)
          if (!bodyStream) {
            bodyStream = new PassThrough()
            ctx.body = bodyStream
          }
          bodyStream.write(...args)
        },

        end(chunk?: unknown) {
          // console.log('end', chunk?.substring?.(0, 256))
          if (bodyStream) {
            // Write the optional final chunk and end the stream started by
            // `write()`.
            bodyStream.end(chunk)
          } else if (chunk !== undefined) {
            ctx.body = chunk
          }
          restoreUrl()
          resolve(undefined)
        }
      }

      try {
        // Requests that the connect middleware passes on through its `next()`
        // continue with the next Koa middleware.
        middleware(req, res, (error?: unknown) => {
          restoreUrl()
          if (error) {
            reject(error)
          } else {
            resolve(next())
          }
        })
      } catch (error) {
        restoreUrl()
        reject(error)
      }
    })
  }
}
