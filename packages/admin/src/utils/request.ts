import { isAbsoluteUrl, isString } from '@ditojs/utils'
import { formatQuery, type Query } from './route.ts'
import type AdminUser from '../AdminUser.ts'
import type { Api } from './types.ts'
import type {
  RequestMethod,
  RequestMethodResponse
} from '../schema/index.ts'

// The API options that requests need, so `DitoAdmin` can pass the API while
// it sets it up:
type RequestApi = Pick<
  Api,
  'timeout' | 'headers' | 'cors' | 'getApiUrl' | 'isApiUrl'
>

type RequestOptions = Parameters<RequestMethod>[0]

// `createAdmin()` passes the URL of the API in the settings of the admin:
type ApiUrl = { url: string }

export class RequestError extends Error {
  response: Response

  constructor(response: Response) {
    super(
      `Request failed with status code: ${response.status} (${
        response.statusText
      })`
    )
    this.response = response
  }
}

// Responses without a message have none, e.g. `{ type: 'ServerError' }`:
export function getErrorMessage(error: any): string | null {
  return isString(error?.message) ? error.message : null
}

export async function request<T>(
  api: RequestApi,
  {
    url,
    method = 'get',
    query = null,
    headers = null,
    data = null,
    signal = null,
    timeout = api.timeout ?? null
  }: RequestOptions
): Promise<RequestMethodResponse<T>> {
  const fetchOptions = getFetchOptions(api, url)
  const isFormData = data instanceof FormData
  const response = await fetch(api.getApiUrl({ url, query }), {
    method: method.toUpperCase(),
    ...(data ? { body: isFormData ? data : JSON.stringify(data) } : null),
    headers: {
      ...(
        isFormData
          ? omitContentType(fetchOptions.headers)
          : fetchOptions.headers
      ),
      ...headers
    },
    credentials: fetchOptions.credentials,
    signal: getRequestSignal({ signal, timeout })
  })

  // The response holds the JSON data, if there is any:
  const result = response as RequestMethodResponse<T>
  if (response.headers.get('Content-Type')?.includes('application/json')) {
    result.data = await response.json()
  }

  if (!response.ok) {
    throw new RequestError(response)
  }
  return result
}

export function getRequestCacheKey({
  method,
  url,
  query,
  data,
  headers
}: Record<string, any>): string {
  return [
    method || 'get',
    url,
    JSON.stringify(query || ''),
    JSON.stringify(data || ''),
    JSON.stringify(headers || '')
  ].join(' ')
}

// Unlike `getApiUrl()`, keep root-relative URLs such as `/files/1` as they are:
export function resolveDownloadUrl(api: RequestApi, url: string): string {
  return isAbsoluteUrl(url) || url.startsWith('/')
    ? url
    : api.getApiUrl({ url })
}

export async function fetchBlob(api: RequestApi, url: string): Promise<Blob> {
  const downloadUrl = resolveDownloadUrl(api, url)
  // Decide on the authentication with the absolute URL, as `isApiUrl()` treats
  // all root-relative URLs as API URLs. No `api.timeout`, as it would cut off
  // downloads of large files:
  const response = await fetch(
    downloadUrl,
    getFetchOptions(api, getAbsoluteUrl(downloadUrl))
  )
  if (!response.ok) {
    throw new RequestError(response)
  }
  return response.blob()
}

// Another tab can log in as another user, so tell the API whose page this is.
// Ids are encoded, as headers only hold Latin-1:
export function getUserHeaders(
  user: AdminUser | null
): Record<string, string> {
  return user ? { 'Dito-User': encodeURIComponent(user.id) } : {}
}

export function getUploadOptions(
  api: RequestApi,
  url: string,
  user: AdminUser | null
) {
  const { headers, credentials } = getFetchOptions(api, url)
  return {
    headers: {
      ...omitContentType(headers),
      ...(api.isApiUrl(url) && getUserHeaders(user))
    },
    withCredentials: credentials === 'include'
  }
}

// Leave out the JSON `Content-Type` of form data, as the browser needs to set
// the boundary of its multipart encoding itself:
function omitContentType(
  headers: Record<string, string>
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).filter(
      ([name]) => name.toLowerCase() !== 'content-type'
    )
  )
}

// Only requests to the API receive its headers and, with CORS, its credentials:
function getFetchOptions(
  api: RequestApi,
  url: string
): { headers: Record<string, string>; credentials: RequestCredentials } {
  const isApiUrl = api.isApiUrl(url)
  return {
    headers: { ...(isApiUrl && api.headers) },
    credentials:
      isApiUrl && api.cors?.credentials
        ? 'include'
        : 'same-origin'
  }
}

// Abort after the timeout too, so nothing waits for requests forever:
function getRequestSignal({
  signal = null,
  timeout = null
}: Pick<RequestOptions, 'signal' | 'timeout'>): AbortSignal {
  const signals = [signal, timeout ? AbortSignal.timeout(timeout) : null]
  return AbortSignal.any(
    signals.filter((signal): signal is AbortSignal => !!signal)
  )
}

// Relative and root-relative URLs go to the API, as `getApiUrl()` resolves them
// against it. Compare absolute forms, so a root-relative API URL matches too:
export function isApiUrl(api: ApiUrl, url: string): boolean {
  return (
    !isAbsoluteUrl(url) ||
    isUrlInside(getAbsoluteUrl(url), getAbsoluteUrl(api.url))
  )
}

function getAbsoluteUrl(url: string): string {
  return new URL(url, document.baseURI).href
}

// `/api/books` is inside `/api`, but `/api-docs` isn't:
function isUrlInside(url: string, baseUrl: string): boolean {
  if (!url.startsWith(baseUrl)) {
    return false
  }
  const nextCharacter = url[baseUrl.length]
  return (
    baseUrl.endsWith('/') ||
    nextCharacter === undefined ||
    '/?#'.includes(nextCharacter)
  )
}

export function getApiUrl(
  api: ApiUrl,
  { url, query }: { url: string; query?: Query }
): string {
  const apiUrl =
    !url.startsWith(api.url) && !isAbsoluteUrl(url)
      ? combineUrls(api.url, url)
      : url
  const search = formatQuery(query)
  return search
    ? `${apiUrl}${apiUrl.includes('?') ? '&' : '?'}${search}`
    : apiUrl
}

function combineUrls(baseUrl: string, relativeUrl: string): string {
  // Use same approach as axios `combineURLs()` to join baseUrl & relativeUrl:
  return `${baseUrl.replace(/\/+$/, '')}/${relativeUrl.replace(/^\/+/, '')}`
}
