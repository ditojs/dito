import { Readable } from 'node:stream'
import { Hono } from 'hono'
import {
  createApi,
  defineController,
  sendFile,
  type DitoEnv
} from './index.ts'

describe('sendFile()', () => {
  const files = defineController({
    path: 'files',
    authorize: true,
    actions: {
      'get csv': context =>
        sendFile(context, 'a,b', { filename: 'export.csv' }),
      'get pdf': context => {
        context.header('Cache-Control', 'no-store')
        return sendFile(context, new Uint8Array([1, 2]), {
          filename: 'Ünï "1".pdf',
          type: 'application/x-pdf',
          inline: true
        })
      },
      'get buffer': context => {
        // As `readFile()` of storages types it, wider than `Buffer.from()`:
        const buffer: Buffer = Buffer.from('a,b')
        return sendFile(context, buffer, { filename: 'export.csv' })
      },
      'get quotes': context =>
        sendFile(context, 'data', { filename: `Font's (Bold)*.otf` }),
      'get unknown': context =>
        sendFile(context, 'data', { filename: 'data.unknown' }),
      'get empty-name': context => sendFile(context, 'data', { filename: '' }),
      'get plain': context => sendFile(context, 'data'),
      'get image': context =>
        sendFile(context, 'data', { type: 'image/png', inline: true }),
      'get broken': context =>
        sendFile(context, Readable.from(breakAfterFirstChunk())),
      'get abort': context => {
        stream = new Readable({ read() {} })
        stream.push('a')
        return sendFile(context, stream)
      },
      'get stream': context =>
        sendFile(
          context,
          Readable.from([Buffer.from('a,'), Buffer.from('b')]),
          {
            filename: 'export.csv'
          }
        )
    }
  })
  let stream: Readable
  const onError = vi.fn()
  const app = new Hono<DitoEnv>()
    .route('/api', createApi({ controllers: [files], onError }))
    // Routes outside of APIs have no `onError`:
    .get('/broken', context =>
      sendFile(context, Readable.from(breakAfterFirstChunk()))
    )

  beforeEach(() => onError.mockClear())

  async function* breakAfterFirstChunk() {
    yield Buffer.from('a')
    throw new Error('Download broke')
  }

  it('answers as an attachment with the type of the file name', async () => {
    const response = await app.request('/api/files/csv')
    expect(await response.text()).toBe('a,b')
    expect(response.headers.get('Content-Type')).toBe(
      'text/csv; charset=utf-8'
    )
    expect(response.headers.get('Content-Disposition')).toBe(
      `attachment; filename="export.csv"; filename*=UTF-8''export.csv`
    )
  })

  it('answers with the data of a buffer', async () => {
    const response = await app.request('/api/files/buffer')
    expect(await response.text()).toBe('a,b')
  })

  it('answers as an attachment without options', async () => {
    const response = await app.request('/api/files/plain')
    expect(response.headers.get('Content-Type')).toBe(
      'application/octet-stream'
    )
    expect(response.headers.get('Content-Disposition')).toBe('attachment')
  })

  it('answers inline with a type, and encodes the name', async () => {
    const response = await app.request('/api/files/pdf')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      new Uint8Array([1, 2])
    )
    expect(response.headers.get('Content-Type')).toBe('application/x-pdf')
    expect(response.headers.get('Content-Disposition')).toBe(
      `inline; filename="_n_ _1_.pdf"; ` +
      `filename*=UTF-8''%C3%9Cn%C3%AF%20%221%22.pdf`
    )
    expect(response.headers.get('Cache-Control')).toBe('no-store')
  })

  it(`escapes the quotes and parentheses of \`filename*\``, async () => {
    const response = await app.request('/api/files/quotes')
    expect(response.headers.get('Content-Disposition')).toBe(
      `attachment; filename="Font's (Bold)*.otf"; ` +
      `filename*=UTF-8''Font%27s%20%28Bold%29%2A.otf`
    )
  })

  it('falls back to binary data for unknown types', async () => {
    const response = await app.request('/api/files/unknown')
    expect(response.headers.get('Content-Type')).toBe(
      'application/octet-stream'
    )
  })

  it('falls back to binary data for an empty file name', async () => {
    const response = await app.request('/api/files/empty-name')
    expect(response.headers.get('Content-Type')).toBe(
      'application/octet-stream'
    )
    expect(response.headers.get('Content-Disposition')).toBe('attachment')
  })

  it('answers without a file name', async () => {
    const response = await app.request('/api/files/image')
    expect(response.headers.get('Content-Type')).toBe('image/png')
    expect(response.headers.get('Content-Disposition')).toBe('inline')
  })

  it('answers with a stream of Node', async () => {
    const response = await app.request('/api/files/stream')
    expect(await response.text()).toBe('a,b')
  })

  it('reports the error of a stream after its first chunk once', async () => {
    const response = await app.request('/api/files/broken')
    await expect(response.text()).rejects.toThrow()
    expect(onError).toHaveBeenCalledOnce()
    const [context] = onError.mock.calls[0]
    expect(context.error.message).toBe('Download broke')
    expect(context.req.path).toBe('/api/files/broken')
  })

  it('ignores the errors of streams outside of APIs', async () => {
    const response = await app.request('/broken')
    await expect(response.text()).rejects.toThrow()
    expect(onError).not.toHaveBeenCalled()
  })

  it('does not report a client that aborts the download', async () => {
    const response = await app.request('/api/files/abort')
    // What Node reports when the connection closes before the stream ends:
    stream.destroy(
      Object.assign(new Error('Premature close'), {
        code: 'ERR_STREAM_PREMATURE_CLOSE'
      })
    )
    await expect(response.text()).rejects.toThrow()
    expect(onError).not.toHaveBeenCalled()
  })
})
