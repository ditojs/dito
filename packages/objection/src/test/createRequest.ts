import {
  createApi,
  createHono,
  type ControllerDefinition,
  type CreateApiOptions
} from '@ditojs/next'
import type { Application } from '@ditojs/server'
import { createObjectionAdapter } from '../index.ts'

// Serve the controllers at `/api`, and send them requests with JSON bodies:
export function createRequest(
  app: Application,
  controllers: ControllerDefinition[],
  options: Partial<CreateApiOptions> = {}
) {
  const hono = createHono()
  hono.route(
    '/api',
    createApi({
      controllers,
      adapter: createObjectionAdapter(app),
      onError: ({ error }) => {
        throw error
      },
      ...options
    })
  )
  return async (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {}
  ) => {
    const response = await hono.request(`/api/${path}`, {
      method,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...headers
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const text = await response.text()
    return {
      status: response.status,
      headers: response.headers,
      data: text ? JSON.parse(text) : null
    }
  }
}
