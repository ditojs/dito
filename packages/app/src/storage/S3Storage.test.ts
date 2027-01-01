import { execFile } from 'child_process'
import { PassThrough, Readable } from 'stream'
import { promisify } from 'util'
import awsLite from '@aws-lite/client'
import { Application } from '../app/Application.ts'
import { S3Storage } from './S3Storage.ts'
import { AssetFile } from './AssetFile.ts'
import { Storage } from './index.ts'
import type { PlainObject } from '../types.ts'
import type { StorageFile, UploadRequest } from './Storage.ts'

const { testing } = awsLite
const MB = 1024 * 1024

// S3 can't be reached in tests, so aws-lite's testing mode answers the
// requests of the real client with these mocks of a bucket instead:
const objects = new Map<string, PlainObject>()
const uploads = new Map<string, { params: PlainObject; parts: Buffer[] }>()
let pages: PlainObject | null = null

beforeEach(() => {
  objects.clear()
  uploads.clear()
  pages = null
  testing.enable()
  testing.mock('S3.PutObject', ({ Key, Body, ...params }: PlainObject) => {
    objects.set(Key, { ...getObjectParams(params), Body: Buffer.from(Body) })
    return {}
  })
  testing.mock('S3.CreateMultipartUpload', (params: PlainObject) => {
    const UploadId = `upload-${uploads.size + 1}`
    uploads.set(UploadId, { params, parts: [] })
    return { UploadId }
  })
  testing.mock(
    'S3.UploadPart',
    ({ UploadId, PartNumber, Body }: PlainObject) => {
      uploads.get(UploadId)!.parts.push(Body)
      return { ETag: `"etag-${PartNumber}"` }
    }
  )
  testing.mock('S3.CompleteMultipartUpload', ({ UploadId }: PlainObject) => {
    const {
      params: { Key, ...params },
      parts
    } = uploads.get(UploadId)!
    objects.set(Key, { ...getObjectParams(params), Body: Buffer.concat(parts) })
    uploads.delete(UploadId)
    return {}
  })
  testing.mock('S3.AbortMultipartUpload', ({ UploadId }: PlainObject) => {
    uploads.delete(UploadId)
    return {}
  })
  testing.mock('S3.GetObject', ({ Key }: PlainObject) => {
    const { Body, ContentType } = objects.get(Key)!
    return { Body, ContentType }
  })
  testing.mock('S3.DeleteObject', ({ Key }: PlainObject) => {
    objects.delete(Key)
    return {}
  })
  testing.mock('S3.ListObjectsV2', ({ ContinuationToken }: PlainObject) => {
    return pages![ContinuationToken ?? 'first']
  })
})

afterAll(() => {
  testing.disable()
})

// Leave out the params that aws-lite adds to requests:
function getObjectParams(params: PlainObject) {
  const { Bucket, ACL, ContentType, Metadata, CacheControl } = params
  return Object.fromEntries(
    Object.entries({ Bucket, ACL, ContentType, Metadata, CacheControl }).filter(
      ([, value]) => value !== undefined
    )
  )
}

function getRequests(method: string) {
  return testing.getAllRequests(`S3.${method}`).map(({ request }) => request)
}

const s3Config = {
  endpoint: 'https://sos-ch-dk-2.exo.io',
  region: 'ch-dk-2',
  credentials: { accessKeyId: 'key', secretAccessKey: 'secret' }
}

function createApp() {
  return new Application({
    basePath: '/app',
    config: {
      app: { keys: ['secret'] },
      log: { silent: true },
      logger: { prettyPrint: false, level: 'silent' }
    }
  })
}

async function createS3Storage(config: PlainObject = {}) {
  const storage = new S3Storage(createApp(), 'covers', {
    type: 's3',
    s3: s3Config,
    acl: 'public-read',
    bucket: 'library-covers',
    ...config
  })
  await storage.setup()
  return storage
}

function uploadFile(
  storage: Storage,
  {
    originalname,
    mimetype,
    chunks
  }: { originalname: string; mimetype?: string; chunks: Buffer[] },
  config: PlainObject = {}
) {
  const uploadStorage = storage.getUploadStorage(config)
  const file = {
    fieldname: 'file',
    originalname,
    mimetype,
    stream: Readable.from(chunks)
  } as StorageFile
  return new Promise<StorageFile>((resolve, reject) => {
    uploadStorage!._handleFile({} as UploadRequest, file, (err, info) =>
      err ? reject(err) : resolve({ ...file, ...info })
    )
  })
}

function createChunks(size: number, chunkSize = 64 * 1024) {
  const chunks: Buffer[] = []
  for (let offset = 0; offset < size; offset += chunkSize) {
    chunks.push(Buffer.alloc(Math.min(chunkSize, size - offset), offset % 251))
  }
  return chunks
}

function createPngHeader(width: number, height: number) {
  const buffer = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer)
  buffer.writeUInt32BE(13, 8)
  buffer.write('IHDR', 12)
  buffer.writeUInt32BE(width, 16)
  buffer.writeUInt32BE(height, 20)
  return buffer
}

describe('S3Storage', () => {
  it('is registered as the `s3` storage type', () => {
    expect(Storage.get('s3')).toBe(S3Storage)
  })

  describe('setup()', () => {
    it('creates the aws-lite S3 client', async () => {
      const storage = await createS3Storage()
      expect(storage.s3.PutObject).toBeTypeOf('function')
      expect(storage.bucket).toBe('library-covers')
      expect(storage.uploadParams).toEqual({ ACL: 'public-read' })
    })

    it('throws without bucket', async () => {
      // @ts-expect-error Invalid on purpose.
      const storage = new S3Storage(createApp(), 'covers', {
        type: 's3',
        s3: s3Config
      })
      await expect(storage.setup()).rejects.toThrow(
        'Missing configuration (bucket) for storage covers'
      )
    })

    it('throws without credentials', async () => {
      const storage = new S3Storage(createApp(), 'covers', {
        type: 's3',
        bucket: 'library-covers',
        // @ts-expect-error Invalid on purpose.
        s3: { region: 'eu-central-1' }
      })
      await expect(storage.setup()).rejects.toThrow(
        'Missing configuration (s3.credentials) for storage covers'
      )
    })

    it('throws without region', async () => {
      const storage = new S3Storage(createApp(), 'covers', {
        type: 's3',
        bucket: 'library-covers',
        // @ts-expect-error Invalid on purpose.
        s3: { credentials: s3Config.credentials }
      })
      await expect(storage.setup()).rejects.toThrow(
        'Missing configuration (s3.region) for storage covers'
      )
    })

    it('throws on upload options that are not strings', async () => {
      await expect(
        createS3Storage({
          cacheControl: (
            req: unknown,
            file: unknown,
            cb: (error: null, value: string) => void
          ) => cb(null, '')
        })
      ).rejects.toThrow(
        'Invalid configuration (cacheControl) for storage covers: ' +
        'Only strings are supported.'
      )
    })

    it('sets up storages that override `initialize()`', async () => {
      class CoverStorage extends S3Storage {
        declare hasClient: boolean

        async initialize() {
          this.hasClient = !!this.s3
        }
      }
      const app = new Application({ config: { log: { silent: true } } })
      const storage = new CoverStorage(app, 'covers', {
        type: 's3',
        s3: s3Config,
        bucket: 'library-covers'
      })
      app.addStorage(storage, 'covers')
      await app.setupStorages()
      expect(storage.hasClient).toBe(true)
      expect(storage.storage!._handleFile).toBeTypeOf('function')
    })
  })

  describe('urls', () => {
    it('uses the configured url', async () => {
      const storage = await createS3Storage({
        url: 'https://covers.example.com/'
      })
      expect(storage.getFileUrl({ key: 'a.png' })).toBe(
        'https://covers.example.com/a.png'
      )
    })

    it('gives files no url without `url`', async () => {
      const storage = await createS3Storage()
      const file = AssetFile.create({ name: 'blurb.txt', data: 'Blurb' })
      await storage.addFile(file, file.data!)
      expect(file.url).toBeUndefined()
    })
  })

  describe('uploads', () => {
    it('stores uploads under unique keys with the file extension', async () => {
      const storage = await createS3Storage()
      const result = await uploadFile(storage, {
        originalname: 'Front Cover.TXT',
        mimetype: 'text/plain',
        chunks: [Buffer.from('Front')]
      })
      expect(result.key).toMatch(/^[0-9a-f-]{36}\.txt$/)
      expect(result.size).toBe(5)
      expect(objects.get(result.key)).toEqual({
        Bucket: 'library-covers',
        ACL: 'public-read',
        ContentType: 'text/plain',
        Body: Buffer.from('Front')
      })
      expect(storage.convertStorageFile(result).url).toBeUndefined()
    })

    it('uploads streams in parts of 8 MB', async () => {
      const storage = await createS3Storage()
      const chunks = createChunks(20 * MB)
      const { key, size } = await uploadFile(storage, {
        originalname: 'sample.bin',
        mimetype: 'application/octet-stream',
        chunks
      })
      expect(size).toBe(20 * MB)
      expect(getRequests('UploadPart').map(({ Body }) => Body.length)).toEqual(
        [8 * MB, 8 * MB, 4 * MB]
      )
      expect(getRequests('CompleteMultipartUpload')[0].MultipartUpload).toEqual(
        {
          Parts: [
            { PartNumber: 1, ETag: '"etag-1"' },
            { PartNumber: 2, ETag: '"etag-2"' },
            { PartNumber: 3, ETag: '"etag-3"' }
          ]
        }
      )
      // Compare large buffers with `equals()`, as `toEqual()` is too slow:
      expect(objects.get(key)!.Body.equals(Buffer.concat(chunks))).toBe(true)
      expect(uploads.size).toBe(0)
    })

    it('uploads streams of exactly one part in one part', async () => {
      const storage = await createS3Storage()
      const { size } = await uploadFile(storage, {
        originalname: 'sample.bin',
        mimetype: 'application/octet-stream',
        chunks: createChunks(8 * MB)
      })
      expect(size).toBe(8 * MB)
      expect(getRequests('UploadPart')).toHaveLength(1)
    })

    it('uploads empty streams as one empty part', async () => {
      const storage = await createS3Storage()
      const { key, size } = await uploadFile(storage, {
        originalname: 'empty.txt',
        mimetype: 'text/plain',
        chunks: []
      })
      expect(size).toBe(0)
      expect(getRequests('UploadPart').map(({ Body }) => Body)).toEqual([
        Buffer.alloc(0)
      ])
      expect(objects.get(key)!.Body).toEqual(Buffer.alloc(0))
    })

    it('aborts failed multipart uploads', async () => {
      const storage = await createS3Storage()
      testing.mock('S3.UploadPart', () => {
        throw new Error('Connection lost')
      })
      await expect(
        uploadFile(storage, {
          originalname: 'sample.bin',
          mimetype: 'application/octet-stream',
          chunks: [Buffer.from('data')]
        })
      ).rejects.toThrow('Connection lost')
      expect(getRequests('AbortMultipartUpload')).toHaveLength(1)
      expect(uploads.size).toBe(0)
      expect(objects.size).toBe(0)
    })

    it('removes uploaded files that multer discards', async () => {
      const storage = await createS3Storage()
      const file = await uploadFile(storage, {
        originalname: 'a.txt',
        mimetype: 'text/plain',
        chunks: [Buffer.from('a')]
      })
      await new Promise<void>((resolve, reject) => {
        storage.storage!._removeFile({} as UploadRequest, file, err =>
          err ? reject(err) : resolve()
        )
      })
      expect(objects.size).toBe(0)
    })

    it('applies the upload options to all uploaded objects', async () => {
      const storage = await createS3Storage({ cacheControl: 'max-age=60' })
      const { key } = await uploadFile(storage, {
        originalname: 'a.txt',
        mimetype: 'text/plain',
        chunks: [Buffer.from('a')]
      })
      expect(objects.get(key)!.CacheControl).toBe('max-age=60')
      expect(getRequests('CreateMultipartUpload')[0]).toMatchObject({
        ACL: 'public-read',
        CacheControl: 'max-age=60'
      })
    })

    it('detects the mime-type from the full data if needed', async () => {
      const storage = await createS3Storage()
      const header = createPngHeader(16, 16)
      const rest = Buffer.from('pixels')
      // The first chunk alone is too short to detect the type:
      const { key } = await uploadFile(storage, {
        originalname: 'cover',
        chunks: [header.subarray(0, 10), header.subarray(10), rest]
      })
      expect(objects.get(key)).toMatchObject({
        ContentType: 'image/png',
        Body: Buffer.concat([header, rest])
      })
    })

    it('detects the mime-type from the first chunk', async () => {
      const storage = await createS3Storage()
      const stream = new PassThrough()
      const promise = new Promise<StorageFile>((resolve, reject) => {
        storage.storage!._handleFile(
          {} as UploadRequest,
          { originalname: 'cover', stream: stream as Readable } as StorageFile,
          (err, info) => (err ? reject(err) : resolve(info as StorageFile))
        )
      })
      // Emit the chunk directly, so a thrown error surfaces here and not as an
      // uncaught exception.
      const header = createPngHeader(16, 16)
      expect(() => stream.emit('data', header)).not.toThrow()
      stream.end()
      const { key } = await promise
      // The first chunk still reaches the uploaded object:
      expect(objects.get(key)).toMatchObject({
        ContentType: 'image/png',
        Body: header
      })
    })

    it('detects non-media types with file-type', async () => {
      const storage = await createS3Storage()
      const { key } = await uploadFile(storage, {
        originalname: 'document',
        chunks: [Buffer.from('%PDF-1.4\n%âã\n1 0 obj\n<<>>\nendobj\n')]
      })
      expect(objects.get(key)!.ContentType).toBe('application/pdf')
    })

    it('falls back to application/octet-stream for unknown data', async () => {
      const storage = await createS3Storage()
      const { key } = await uploadFile(storage, {
        originalname: 'notes',
        chunks: [Buffer.from('plain'), Buffer.from(' text')]
      })
      expect(objects.get(key)).toMatchObject({
        ContentType: 'application/octet-stream',
        Body: Buffer.from('plain text')
      })
    })

    it('detects the mime-type of incomplete videos', async () => {
      // Detection can't be stopped from within the process, so use one of its
      // own with a deadline:
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [
          '--conditions=@ditojs/source',
          '--input-type=module',
          '--eval',
          `
          import { Readable } from 'stream'
          import awsLite from '${import.meta.resolve('@aws-lite/client')}'
          import { Application } from '${
            new URL('../index.ts', import.meta.url)
          }'
          const { testing } = awsLite
          testing.enable()
          testing.mock('S3.CreateMultipartUpload', { UploadId: 'upload' })
          testing.mock('S3.UploadPart', { ETag: 'etag' })
          testing.mock('S3.CompleteMultipartUpload', {})
          const config = ${JSON.stringify({ bucket: 'videos', s3: s3Config })}
          const app = new Application({
            config: {
              log: false,
              storages: { videos: { type: 's3', ...config } }
            }
          })
          await app.setup()
          // A box of an unknown type, and a handler without content:
          const video = Buffer.alloc(28)
          video.writeUInt32BE(20)
          video.write('abcd', 4)
          video.writeUInt32BE(4, 20)
          video.write('hdlr', 24)
          app.getStorage('videos').getUploadStorage({})._handleFile(
            {},
            { originalname: 'movie', stream: Readable.from([video]) },
            error => {
              if (error) throw error
              const { request } = testing.getLastRequest(
                'S3.CreateMultipartUpload'
              )
              console.log(request.ContentType)
              process.exit()
            }
          )
          `
        ],
        { timeout: 10_000 }
      )
      expect(stdout.trim()).toBe('video/mp4')
    })

    it('falls back for unknown data in a single chunk', async () => {
      const storage = await createS3Storage()
      // The stream ends while the first chunk is still examined:
      const { key } = await uploadFile(storage, {
        originalname: 'notes',
        chunks: [Buffer.from('plain text')]
      })
      expect(objects.get(key)).toMatchObject({
        ContentType: 'application/octet-stream',
        Body: Buffer.from('plain text')
      })
    })

    it('falls back to application/octet-stream once unknown data exceeds 8 MB', async () => {
      const storage = await createS3Storage()
      const stream = new PassThrough()
      let uploadStarted!: () => void
      const started = new Promise<void>(resolve => {
        uploadStarted = resolve
      })
      testing.mock('S3.CreateMultipartUpload', (params: PlainObject) => {
        const UploadId = `upload-${uploads.size + 1}`
        uploads.set(UploadId, { params, parts: [] })
        uploadStarted()
        return { UploadId }
      })
      const promise = new Promise<StorageFile>((resolve, reject) => {
        storage.storage!._handleFile(
          {} as UploadRequest,
          {
            originalname: 'large.bin',
            stream: stream as Readable
          } as StorageFile,
          (err, info) => (err ? reject(err) : resolve(info as StorageFile))
        )
      })
      const chunks = createChunks(8 * MB)
      for (const chunk of chunks) {
        stream.write(chunk)
      }
      // Without the 8 MB sniffing cap, getContentType() waits for `end` and
      // never starts the multipart upload while the stream is still open:
      await started
      const tail = Buffer.alloc(MB, 2)
      stream.end(tail)
      const { key, size } = await promise
      expect(size).toBe(9 * MB)
      expect(objects.get(key)!.ContentType).toBe('application/octet-stream')
      expect(
        objects.get(key)!.Body.equals(Buffer.concat([...chunks, tail]))
      ).toBe(true)

      // Also when a single first chunk already reaches the 8 MB cap:
      const single = Buffer.alloc(8 * MB, 3)
      const firstChunkResult = await uploadFile(storage, {
        originalname: 'single-large.bin',
        chunks: [single]
      })
      expect(objects.get(firstChunkResult.key)!.ContentType).toBe(
        'application/octet-stream'
      )
      expect(objects.get(firstChunkResult.key)!.Body.equals(single)).toBe(true)
    })

    it('rejects when an upload stream without mimetype errors', async () => {
      const storage = await createS3Storage()
      const stream = new PassThrough()
      const promise = new Promise<StorageFile>((resolve, reject) => {
        storage.storage!._handleFile(
          {} as UploadRequest,
          { originalname: 'notes', stream: stream as Readable } as StorageFile,
          (err, info) => (err ? reject(err) : resolve(info as StorageFile))
        )
      })
      stream.emit('data', Buffer.from('partial'))
      stream.emit('error', new Error('Upload aborted'))
      await expect(promise).rejects.toThrow('Upload aborted')
      await new Promise(resolve => setTimeout(resolve, 10))
    })

    it('forwards stream errors after content-type sniffing pipes the upload', async () => {
      const storage = await createS3Storage()
      const stream = new PassThrough()
      const promise = new Promise<StorageFile>((resolve, reject) => {
        storage.storage!._handleFile(
          {} as UploadRequest,
          {
            originalname: 'cover.png',
            stream: stream as Readable
          } as StorageFile,
          (err, info) => (err ? reject(err) : resolve(info as StorageFile))
        )
      })
      stream.write(createPngHeader(10, 10))
      await new Promise(resolve => setTimeout(resolve, 20))
      stream.destroy(new Error('Aborted mid-upload'))
      await expect(promise).rejects.toThrow('Aborted mid-upload')
    })

    it('falls back for empty uploads', async () => {
      const storage = await createS3Storage()
      const { key } = await uploadFile(storage, {
        originalname: 'empty',
        chunks: []
      })
      expect(objects.get(key)).toMatchObject({
        ContentType: 'application/octet-stream',
        Body: Buffer.alloc(0)
      })
    })

    it('stores the dimensions as metadata', async () => {
      const storage = await createS3Storage()
      const header = createPngHeader(320, 200)
      const result = await uploadFile(
        storage,
        { originalname: 'cover.png', mimetype: 'image/png', chunks: [header] },
        { readDimensions: true }
      )
      expect(result).toMatchObject({ width: 320, height: 200 })
      expect(objects.get(result.key)!.Metadata).toEqual({
        width: '320',
        height: '200'
      })
    })

    it('stores no metadata without dimensions', async () => {
      const storage = await createS3Storage()
      const { key } = await uploadFile(storage, {
        originalname: 'cover.png',
        mimetype: 'image/png',
        chunks: [createPngHeader(16, 16)]
      })
      expect(objects.get(key)!.Metadata).toBeUndefined()
    })
  })

  describe('file operations', () => {
    it('puts added files into the bucket', async () => {
      const storage = await createS3Storage({ cacheControl: 'max-age=60' })
      const file = AssetFile.create({ name: 'blurb.txt', data: 'Blurb' })
      await storage.addFile(file, file.data!)
      expect(objects.get(file.key)).toEqual({
        Bucket: 'library-covers',
        ACL: 'public-read',
        ContentType: 'text/plain',
        CacheControl: 'max-age=60',
        Body: Buffer.from('Blurb')
      })
      expect(getRequests('CreateMultipartUpload')).toHaveLength(0)
      expect(file.size).toBe(5)
      expect(file.path).toBeUndefined()
    })

    it('puts added files with the type of their extension', async () => {
      const storage = await createS3Storage()
      const file = AssetFile.create({
        name: 'image.jpg',
        type: 'text/html',
        data: 'content'
      })
      await storage.addFile(file, file.data!, { extensions: ['jpg'] })
      expect(file.type).toBe('image/jpeg')
      expect(objects.get(file.key)!.ContentType).toBe('image/jpeg')
    })

    it('puts added files larger than a part in one request', async () => {
      const storage = await createS3Storage()
      const data = Buffer.concat(createChunks(9 * MB))
      const file = AssetFile.create({ name: 'sample.bin', data })
      await storage.addFile(file, file.data!)
      expect(objects.get(file.key)!.Body.equals(data)).toBe(true)
      expect(getRequests('PutObject')).toHaveLength(1)
      expect(file.size).toBe(9 * MB)
    })

    it('reads files raw with their content type', async () => {
      const storage = await createS3Storage()
      const file = AssetFile.create({ name: 'cover.json', data: '{"a":1}' })
      file.type = 'application/json'
      await storage.addFile(file, file.data!)
      const buffer = (await storage.readFile(file)) as Buffer & {
        type?: string
      }
      expect(getRequests('GetObject')[0].rawResponsePayload).toBe(true)
      expect(buffer.toString()).toBe('{"a":1}')
      expect(buffer.type).toBe('application/json')
      // The type is picked up when creating new files from the data:
      expect(AssetFile.create({ name: 'copy', data: buffer }).type).toBe(
        'application/json'
      )
    })

    it('deletes removed files from the bucket', async () => {
      const storage = await createS3Storage()
      const file = AssetFile.create({ name: 'a.txt', data: 'a' })
      await storage.addFile(file, file.data!)
      await storage.removeFile(file)
      expect(getRequests('DeleteObject')).toMatchObject([
        { Bucket: 'library-covers', Key: file.key }
      ])
      expect(objects.size).toBe(0)
    })

    it('lists keys across truncated result pages', async () => {
      const storage = await createS3Storage()
      pages = {
        first: {
          Contents: [{ Key: 'a.png' }, { Key: 'b.png' }],
          IsTruncated: true,
          NextContinuationToken: 'second'
        },
        second: {
          Contents: [],
          IsTruncated: true,
          NextContinuationToken: 'third'
        },
        third: {
          Contents: [{ Key: 'c.png' }],
          IsTruncated: false
        }
      }
      expect(await storage.listKeys()).toEqual(['a.png', 'b.png', 'c.png'])
      expect(
        getRequests('ListObjectsV2').map(
          ({ ContinuationToken }) => ContinuationToken
        )
      ).toEqual([undefined, 'second', 'third'])
    })

    it('lists files with their modification dates', async () => {
      const storage = await createS3Storage()
      const lastModified = '2026-11-01T10:00:00.000Z'
      pages = {
        first: {
          Contents: [{ Key: 'a.png', LastModified: lastModified }],
          IsTruncated: false
        }
      }
      expect(await storage.listFiles()).toEqual([
        { key: 'a.png', lastModified: new Date(lastModified) }
      ])
    })

    it('lists no keys for empty buckets', async () => {
      const storage = await createS3Storage()
      // S3 leaves out `Contents` for empty buckets:
      pages = { first: { IsTruncated: false } }
      expect(await storage.listKeys()).toEqual([])
    })
  })
})
