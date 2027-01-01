import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import awsLite from '@aws-lite/client'
import {
  Application,
  ResponseError,
  type AssetFile,
  type Storage
} from './index.ts'
import type { Adapter, AppAdapter } from './adapters.ts'
import { createUploadActions, type UploadConfig } from './uploads.ts'

class UploadTestAdapter
  implements AppAdapter, Pick<Adapter, 'app' | 'createAssets'>
{
  #app?: Application
  models = {}
  created: { storage: string; files: AssetFile[] }[] = []

  get app(): Application {
    if (!this.#app) {
      throw new Error(
        'Unable to use the adapter before it is passed to an Application.'
      )
    }
    return this.#app
  }

  attach(app: Application) {
    this.#app = app
  }

  async createAssets(storage: Storage, files: AssetFile[]) {
    this.created.push({ storage: storage.name, files })
  }
}

describe('createUploadActions()', () => {
  let directory: string
  let app: Application
  let adapter: UploadTestAdapter

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-app-uploads-'))
    adapter = new UploadTestAdapter()
    app = new Application({
      config: {
        log: false,
        app: { keys: ['uploads-test-key'] },
        storages: {
          files: { type: 'disk', path: directory, nestedFolders: false },
          bucket: {
            type: 's3',
            bucket: 'library-covers',
            s3: {
              region: 'ch-dk-2',
              credentials: { accessKeyId: 'key', secretAccessKey: 'secret' }
            }
          }
        }
      },
      adapters: { main: adapter }
    })
    await app.setup()
  })

  beforeEach(() => {
    adapter.created = []
  })

  afterEach(async () => {
    for (const file of await fs.readdir(directory)) {
      await fs.unlink(path.join(directory, file))
    }
  })

  afterAll(async () => {
    await fs.rm(directory, { recursive: true, force: true })
  })

  async function runUpload(
    uploads: Record<string, UploadConfig>,
    actionKey: `post upload/${string}`,
    requestInit: {
      headers?: Record<string, string>
      body?: BodyInit
    }
  ) {
    const actions = createUploadActions(adapter, uploads)
    const action = actions[actionKey]
    let result: unknown
    let caught: unknown
    const server = http.createServer(async (incoming, outgoing) => {
      try {
        result = await action.handler({
          req: {
            header: (name: string) =>
              incoming.headers[name.toLowerCase()] as string
          },
          env: { incoming, outgoing }
        })
        outgoing.writeHead(200)
        outgoing.end('ok')
      } catch (error) {
        caught = error
        outgoing.writeHead(500)
        outgoing.end('error')
      }
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as { port: number }
    try {
      await fetch(`http://127.0.0.1:${port}/`, {
        method: 'POST',
        ...requestInit
      })
      return { result, caught }
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
  }

  it('builds wildcard route keys, keeps actions untransacted, and resolves app lazily', () => {
    const unattached = new UploadTestAdapter()
    const actions = createUploadActions(unattached, {
      'coverImage': { storage: 'files', authorize: 'editor' },
      'chapters/*/image': { storage: 'files' },
      '**/file': { storage: 'files' }
    })
    expect(Object.keys(actions)).toEqual([
      'post upload/coverImage',
      'post upload/chapters/:token1/image',
      'post upload/:token0{.+}/file'
    ])
    expect(actions['post upload/coverImage'].transacted).toBe(false)
    expect(actions['post upload/coverImage'].authorize).toBe('editor')
  })

  it('rejects unknown storages and non-multipart requests with 415 ResponseError', async () => {
    const missing = await runUpload(
      { file: { storage: 'none' } },
      'post upload/file',
      {}
    )
    expect((missing.caught as Error).message).toBe(`Unknown storage: 'none'.`)

    const wrongType = await runUpload(
      { file: { storage: 'files' } },
      'post upload/file',
      {
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      }
    )
    expect(wrongType.caught).toBeInstanceOf(ResponseError)
    expect((wrongType.caught as ResponseError).status).toBe(415)
    expect((wrongType.caught as ResponseError).message).toBe('')
  })

  it('filters fields, enforces maxSize/maxFiles/fields limits, and calls createAssets', async () => {
    const form = new FormData()
    form.append('chapters/0/image', new Blob(['first']), 'a.txt')
    form.append('other', new Blob(['ignored']), 'b.txt')
    const ok = await runUpload(
      { 'chapters/*/image': { storage: 'files' } },
      'post upload/chapters/:token1/image',
      { body: form }
    )
    expect(ok.caught).toBeUndefined()
    const files = ok.result as AssetFile[]
    expect(files).toHaveLength(1)
    expect(files[0]).toMatchObject({
      name: 'a.txt',
      size: 5,
      signature: expect.any(String)
    })
    expect(adapter.created).toHaveLength(1)
    expect(adapter.created[0].storage).toBe('files')

    // Over maxSize -> 413 ResponseError and cleans up storage:
    const bigForm = new FormData()
    bigForm.append('file', new Blob(['too big content']), 'big.txt')
    const tooBig = await runUpload(
      { file: { storage: 'files', maxSize: 4 } },
      'post upload/file',
      { body: bigForm }
    )
    expect(tooBig.caught).toBeInstanceOf(ResponseError)
    expect((tooBig.caught as ResponseError).status).toBe(413)

    // Over maxFiles -> 413 ResponseError:
    const manyForm = new FormData()
    manyForm.append('file', new Blob(['1']), '1.txt')
    manyForm.append('file', new Blob(['2']), '2.txt')
    const tooMany = await runUpload(
      { file: { storage: 'files', maxFiles: 1 } },
      'post upload/file',
      { body: manyForm }
    )
    expect(tooMany.caught).toBeInstanceOf(ResponseError)
    expect((tooMany.caught as ResponseError).status).toBe(413)

    // Non-file field -> 400 ResponseError:
    const fieldForm = new FormData()
    fieldForm.append('file', new Blob(['ok']), 'ok.txt')
    fieldForm.append('note', 'not allowed')
    const withField = await runUpload(
      { file: { storage: 'files' } },
      'post upload/file',
      { body: fieldForm }
    )
    expect(withField.caught).toBeInstanceOf(ResponseError)
    expect((withField.caught as ResponseError).status).toBe(400)
  })

  async function uploadFile(
    name: string,
    config: Omit<UploadConfig, 'storage'>,
    storage = 'files'
  ) {
    const body = new FormData()
    body.append('file', new Blob(['content'], { type: 'text/html' }), name)
    const { result, caught } = await runUpload(
      { file: { storage, ...config } },
      'post upload/file',
      { body }
    )
    return (caught as ResponseError)?.status ?? (result as AssetFile[])[0].type
  }

  it.each([
    [['jpg', 'png']],
    [['.JPG', ' .Png ']],
    ['jpg,png'],
    ['.jpg, .PNG'],
    ['png,, jpg,']
  ])('takes files with the extensions %j', async extensions => {
    expect(await uploadFile('image.jpg', { extensions })).toBe('image/jpeg')
    expect(await uploadFile('image.PNG', { extensions })).toBe('image/png')
    expect(await uploadFile('image.gif', { extensions })).toBe(415)
    expect(await uploadFile('image', { extensions })).toBe(415)
  })

  it('takes extensions with several parts', async () => {
    const extensions = ['tar.gz']
    expect(await uploadFile('a.tar.gz', { extensions })).toBe(
      'application/gzip'
    )
    expect(await uploadFile('a.gz', { extensions })).toBe(415)
  })

  it('takes no files with empty `extensions`', async () => {
    expect(await uploadFile('image.jpg', { extensions: [] })).toBe(415)
    expect(await uploadFile('image.jpg', { extensions: '' })).toBe(415)
  })

  it('stores a generic type for extensions without one', async () => {
    expect(await uploadFile('a.unknown', { extensions: 'unknown' })).toBe(
      'application/octet-stream'
    )
  })

  it('sends the type of the extension to S3 storages', async () => {
    // S3 can't be reached in tests, so aws-lite mocks its responses:
    const { testing } = awsLite
    testing.enable()
    try {
      testing.mock('S3.CreateMultipartUpload', { UploadId: 'upload' })
      testing.mock('S3.UploadPart', { ETag: '"etag"' })
      testing.mock('S3.CompleteMultipartUpload', {})
      const extensions = ['jpg']
      expect(await uploadFile('image.jpg', { extensions }, 'bucket')).toBe(
        'image/jpeg'
      )
      expect(
        testing.getLastRequest('S3.CreateMultipartUpload').request.ContentType
      ).toBe('image/jpeg')
    } finally {
      testing.disable()
    }
  })
})
