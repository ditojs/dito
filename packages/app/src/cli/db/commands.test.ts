import { vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import {
  Application,
  AssetFile,
  Storage,
  type StorageConfig
} from '../../index.ts'
import {
  findAppOrphanedFiles,
  getAllAssetReferences
} from '../../adapters.ts'
import { checkDuration } from '../../utils/duration.ts'
import {
  deleteExpiredRecords,
  findOrphanedFiles,
  listAssetConfig,
  recountAssets,
  seed
} from './index.ts'

const lastModified = new Date('2026-11-01T10:00:00Z')

class MemoryStorage extends Storage {
  keys = new Set<string>()

  async _removeFile(file: AssetFile) {
    this.keys.delete(file.key)
  }

  async _listFiles() {
    if (!this.isInitialized) {
      throw new Error('Storage is not set up.')
    }
    return [...this.keys].map(key => ({ key, lastModified }))
  }
}

let output: string[]

beforeEach(() => {
  output = []
  const log = (...args: unknown[]) =>
    output.push(stripVTControlCharacters(args.join(' ')))
  vi.spyOn(console, 'info').mockImplementation(log)
  vi.spyOn(console, 'error').mockImplementation(log)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('CLI db commands (@ditojs/app)', () => {
  describe('deleteExpiredRecords()', () => {
    it('runs on all adapters, supports --adapter, and aggregates errors', async () => {
      const ran: string[] = []
      const app = new Application({
        config: { log: false },
        adapters: {
          objection: {
            models: {},
            async deleteExpiredRecords() {
              ran.push('objection')
            }
          },
          drizzle: {
            models: {},
            async deleteExpiredRecords() {
              ran.push('drizzle')
            }
          }
        }
      })
      expect(await deleteExpiredRecords(app)).toBe(true)
      expect(ran).toEqual(['objection', 'drizzle'])

      ran.length = 0
      expect(await deleteExpiredRecords(app, '--adapter=drizzle')).toBe(true)
      expect(ran).toEqual(['drizzle'])

      const failingApp = new Application({
        config: { log: false },
        adapters: {
          objection: {
            models: {},
            async deleteExpiredRecords() {
              throw new AggregateError(
                [new Error('Pantry is locked')],
                'failed'
              )
            }
          },
          drizzle: {
            models: {},
            async deleteExpiredRecords() {
              throw new Error('Fridge is locked')
            }
          }
        }
      })
      await expect(deleteExpiredRecords(failingApp)).rejects.toMatchObject({
        message: 'Unable to delete all expired records.',
        errors: [new Error('Pantry is locked'), new Error('Fridge is locked')]
      })
    })
  })

  describe('listAssetConfig()', () => {
    it('merges configs across adapters, routes model args, and guards collisions', async () => {
      const app = new Application({
        config: { log: false },
        adapters: {
          objection: {
            models: { Book: {}, Shared: {} },
            getAssetConfig: ({ models }: { models?: string[] } = {}) => {
              const all: Record<string, any> = {
                book: { cover: { cover: { storage: 'covers' } } },
                shared: {
                  file: { 'file/a': { storage: 'covers' } }
                }
              }
              return Object.fromEntries(
                Object.entries(all).filter(([k]) =>
                  (models ?? ['Book', 'Shared']).some(
                    m => m.toLowerCase() === k
                  )
                )
              )
            }
          },
          drizzle: {
            models: { Track: {}, Shared: {} },
            getAssetConfig: ({ models }: { models?: string[] } = {}) => {
              const all: Record<string, any> = {
                tracks: { artwork: { artwork: { storage: 'audio' } } },
                shared: {
                  file: { 'file/b': { storage: 'audio' } },
                  thumb: { thumb: { storage: 'audio' } }
                }
              }
              return Object.fromEntries(
                Object.entries(all).filter(([k]) =>
                  (models ?? ['Track', 'Shared']).some(
                    m => m.toLowerCase() === k || `${m.toLowerCase()}s` === k
                  )
                )
              )
            }
          }
        }
      })

      expect(await listAssetConfig(app)).toBe(true)
      expect(JSON.parse(output[0])).toEqual({
        book: { cover: { cover: { storage: 'covers' } } },
        tracks: { artwork: { artwork: { storage: 'audio' } } },
        shared: {
          file: {
            'file/a': { storage: 'covers' },
            'file/b': { storage: 'audio' }
          },
          thumb: { thumb: { storage: 'audio' } }
        }
      })

      output.length = 0
      expect(await listAssetConfig(app, 'Book', 'Track')).toBe(true)
      expect(JSON.parse(output[0])).toEqual({
        book: { cover: { cover: { storage: 'covers' } } },
        tracks: { artwork: { artwork: { storage: 'audio' } } }
      })

      await expect(listAssetConfig(app, 'Missing')).rejects.toThrow(
        `Unknown model: 'Missing'.`
      )
      await expect(listAssetConfig(app, 'toString')).rejects.toThrow(
        `Unknown model: 'toString'.`
      )
      await expect(listAssetConfig(app, 'Shared')).rejects.toThrow(
        `Model 'Shared' exists in multiple adapters (objection, drizzle): pass --adapter=<name>.`
      )

      output.length = 0
      expect(
        await listAssetConfig(app, '--adapter=drizzle', 'Shared')
      ).toBe(true)
      expect(JSON.parse(output[0])).toEqual({
        shared: {
          file: { 'file/b': { storage: 'audio' } },
          thumb: { thumb: { storage: 'audio' } }
        }
      })
    })
  })

  describe('recountAssets()', () => {
    it('aggregates and deduplicates recount results across adapters', async () => {
      const sharedAsset = {
        key: 'k-shared.jpg',
        count: 0,
        file: { name: 'shared.jpg' }
      }
      const missingFile = AssetFile.create({ name: 'missing.jpg', data: 'm' })
      const lostFile = AssetFile.create({ name: 'lost.jpg', data: 'l' })
      const missingRef = {
        key: missingFile.key,
        file: missingFile,
        model: 'Track',
        id: 1,
        dataPath: 'artwork',
        storage: 'memory',
        config: {}
      }
      const lostRef = {
        key: lostFile.key,
        file: lostFile,
        model: 'Photo',
        id: 2,
        dataPath: 'image',
        storage: 'memory',
        config: {}
      }
      const app = new Application({
        config: { log: false },
        adapters: {
          objection: {
            models: {},
            async recountAssets() {
              return {
                changed: [{ asset: sharedAsset, count: 2 }],
                missing: [{ key: missingFile.key, references: [missingRef] }],
                lost: [{ key: lostFile.key, references: [lostRef] }]
              }
            }
          },
          drizzle: {
            models: {},
            async recountAssets() {
              // Same keys from a shared table during --dry-run get deduped:
              return {
                changed: [{ asset: sharedAsset, count: 2 }],
                missing: [{ key: missingFile.key, references: [missingRef] }],
                lost: [{ key: lostFile.key, references: [lostRef] }]
              }
            }
          }
        }
      })

      expect(await recountAssets(app, '--dry-run')).toBe(true)
      expect(output).toEqual([
        `Asset 'shared.jpg' (k-shared.jpg): count 0 → 2`,
        `Asset 'missing.jpg' (${missingFile.key}): missing, 1 references`,
        `Asset 'lost.jpg' (${
          lostFile.key
        }): lost from storage 'memory', 1 references: Photo 2 image`,
        'Would change 1 counts, would create 1 missing assets, found 1 lost files.'
      ])

      output.length = 0
      expect(await recountAssets(app)).toBe(true)
      expect(output[3]).toBe(
        'Changed 1 counts, created 1 missing assets, found 1 lost files.'
      )
    })
  })

  describe('findOrphanedFiles()', () => {
    it('sets up storages, prints and removes orphans, and reports removal errors', async () => {
      const app = new Application({
        config: { log: false },
        adapters: {
          drizzle: {
            models: {},
            getAssetKeys: async () => [],
            getAssetReferences: async () => []
          }
        }
      })
      const storage = new MemoryStorage(app, 'memory', {} as StorageConfig)
      app.addStorage(storage)
      await expect(
        findOrphanedFiles(app, '--older-than=')
      ).rejects.toThrow()

      storage.keys.add('orphaned.txt')
      const line = `File 'orphaned.txt' of storage 'memory': modified ${
        lastModified.toISOString()
      }`
      expect(await findOrphanedFiles(app)).toBe(true)
      expect(output).toEqual([line, 'Found 1 orphaned files.'])

      output.length = 0
      expect(
        await findOrphanedFiles(app, 'memory', '--older-than=100y')
      ).toBe(true)
      expect(output).toEqual(['Found 0 orphaned files.'])

      output.length = 0
      expect(await findOrphanedFiles(app, '--remove')).toBe(true)
      expect(output).toEqual([
        line,
        'Removed 1 orphaned files, unable to remove 0.'
      ])
      expect(storage.keys.has('orphaned.txt')).toBe(false)

      storage.keys.add('stuck.txt')
      vi.spyOn(storage, 'removeFile').mockRejectedValue(new Error('Read-only'))
      const onError = vi.fn()
      app.on('error', onError)
      output.length = 0
      expect(await findOrphanedFiles(app, '--remove')).toBe(false)
      expect(output).toEqual([
        `File 'stuck.txt' of storage 'memory': modified ${
          lastModified.toISOString()
        }, unable to remove: Read-only`,
        'Removed 0 orphaned files, unable to remove 1.'
      ])
    })
  })

  describe('seed()', () => {
    let basePath: string

    beforeEach(async () => {
      basePath = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-seed-'))
      await fs.mkdir(path.join(basePath, 'seeds'))
    })

    afterEach(async () => {
      await fs.rm(basePath, { recursive: true, force: true })
    })

    const writeSeed = (name: string, content: string) =>
      fs.writeFile(path.join(basePath, 'seeds', name), content)

    it('routes data and function seeds across adapters and enforces --adapter on ambiguous seeds', async () => {
      const seeded: string[] = []
      const objAdapterInstance = {
        kind: 'obj',
        models: { Author: { name: 'Author' }, Shared: { name: 'Shared' } },
        async seedModel(modelName: string, data: unknown) {
          seeded.push(`objection:${modelName}:${JSON.stringify(data)}`)
          return data as unknown[]
        }
      }
      const drzAdapterInstance = {
        kind: 'drz',
        models: {
          BookReview: { name: 'BookReview' },
          Shared: { name: 'Shared' }
        },
        async seedModel(modelName: string, data: unknown) {
          seeded.push(`drizzle:${modelName}:${JSON.stringify(data)}`)
          return data as unknown[]
        }
      }
      const app = new Application({
        basePath,
        config: { log: false },
        adapters: {
          objection: objAdapterInstance,
          drizzle: drzAdapterInstance
        }
      })

      await writeSeed('book-reviews.json', JSON.stringify([{ text: 'Great' }]))
      await writeSeed('authors.json', JSON.stringify([{ name: 'Ada' }]))
      await writeSeed('unknown.json', JSON.stringify({ nope: true }))
      await writeSeed('.hidden.json', '[]')
      await writeSeed('README.md', '# Seeds')

      expect(await seed(app)).toBe(true)
      expect(seeded).toEqual([
        'objection:Author:[{"name":"Ada"}]',
        'drizzle:BookReview:[{"text":"Great"}]'
      ])
      expect(output).toEqual([
        'authors.json: 1 seed records created.',
        'book-reviews.json: 1 seed records created.',
        'unknown.json: No seed records created.'
      ])

      // Function seed matching a model runs on that model's adapter with
      // `(models, adapter)`:
      await writeSeed(
        'BookReview.js',
        `export default (models, adapter) => {
          if (!models.BookReview || adapter.kind !== 'drz') throw new Error('wrong adapter')
          return [{ ok: 1 }]
        }`
      )
      await fs.rm(path.join(basePath, 'seeds', 'book-reviews.json'))
      output.length = 0
      expect(await seed(app)).toBe(true)
      expect(output).toContain('BookReview.js: 1 seed records created.')

      // Unmatched function seed with 2 adapters requires --adapter=<name>:
      await writeSeed(
        '01-init.js',
        `export default (models, adapter) => [{ from: adapter.kind }]`
      )
      await expect(seed(app)).rejects.toThrow(
        `Seed '01-init.js' does not match a model in any adapter: pass --adapter=<name>.`
      )
      output.length = 0
      expect(await seed(app, '--adapter=drizzle')).toBe(true)
      expect(output).toContain('01-init.js: 1 seed records created.')

      // Colliding model seed across 2 adapters requires --adapter=<name>:
      await fs.rm(path.join(basePath, 'seeds', '01-init.js'))
      await writeSeed('shared.json', JSON.stringify([{}]))
      await expect(seed(app)).rejects.toThrow(
        `Seed 'shared.json' matches model 'Shared' in multiple adapters (objection, drizzle): pass --adapter=<name>.`
      )
    })

    it('runs unmatched function seeds on the sole adapter and continues past failing seeds', async () => {
      const instance = {
        ok: true,
        models: { Tag: {}, Book: {} },
        async seedModel(modelName: string, data: unknown) {
          if (modelName === 'Tag') throw new Error('invalid tag')
          return data as unknown[]
        }
      }
      const app = new Application({
        basePath,
        config: { log: false },
        adapters: { drizzle: instance }
      })
      await writeSeed('Tag.json', '[{}]')
      await writeSeed('Book.json', '[{"title":"Dune"}]')
      await writeSeed(
        'setup.js',
        'export default (models, adapter) => (models.Book && adapter.ok ? [1] : [])'
      )

      expect(await seed(app)).toBe(false)
      expect(output[0]).toMatch(/^Tag\.json: .*invalid tag/s)
      expect(output[1]).toBe('Book.json: 1 seed records created.')
      expect(output[2]).toBe('setup.js: 1 seed records created.')
    })

    it('skips another adapter function seed when --adapter=<name> filters it out', async () => {
      let ran = false
      ;(globalThis as any).__ditoSeedSpy = () => {
        ran = true
      }
      const app = new Application({
        basePath,
        config: { log: false },
        adapters: {
          objection: { models: { Author: {} } },
          drizzle: { models: { Track: {} } }
        }
      })
      await writeSeed(
        'Author.js',
        'export default () => { globalThis.__ditoSeedSpy(); return [1] }'
      )

      try {
        expect(await seed(app, '--adapter=drizzle')).toBe(true)
        expect(ran).toBe(false)
      } finally {
        delete (globalThis as any).__ditoSeedSpy
      }
    })

    it('handles adapters without optional hooks, special filenames, and empty adapters', async () => {
      const emptyApp = new Application({ basePath, config: { log: false } })
      await writeSeed('orphan-fn.js', 'export default () => [1]')
      await expect(seed(emptyApp)).rejects.toThrow(
        /No adapters are registered.*--conditions=@ditojs\/source/
      )
      await expect(listAssetConfig(emptyApp)).rejects.toThrow(
        /No adapters are registered.*--conditions=@ditojs\/source/
      )
      await fs.rm(path.join(basePath, 'seeds', 'orphan-fn.js'))

      // Adapter with no optional hooks exercises skip branches in CLI commands:
      const app = new Application({
        basePath,
        config: { log: false },
        adapters: { bare: { models: { Bare: {} } } }
      })
      expect(await deleteExpiredRecords(app)).toBe(true)
      expect(await listAssetConfig(app)).toBe(true)
      expect(await recountAssets(app)).toBe(true)

      // Seed without default export & direct AppAdapter object passed to seed:
      await writeSeed(
        '01-init.js',
        'export default (_models, adapter) => (adapter.models.Bare ? [1] : [])'
      )
      await writeSeed('Bare.js', 'export const extra = 1')
      output.length = 0
      expect(await seed(app)).toBe(true)
      expect(output).toContain('01-init.js: 1 seed records created.')
      expect(output).toContain('Bare.js: No seed records created.')
    })

    it('ignores TypeScript declaration (.d.ts) files in seeds directory', async () => {
      const app = new Application({
        basePath,
        config: { log: false },
        adapters: {
          drizzle: {
            models: { Book: {} },
            seedModel: async (_model: string, data: unknown) =>
              data as unknown[]
          }
        }
      })
      await writeSeed('Book.json', '[{ "name": "Dune" }]')
      await writeSeed(
        'types.d.ts',
        'export interface SeedHelper { id: number }'
      )

      expect(await seed(app)).toBe(true)
      expect(output).toEqual(['Book.json: 1 seed records created.'])
    })
  })

  describe('adapter registry and cross-adapter helpers', () => {
    it('resolves asset references and deduplicates across adapters', async () => {
      const emptyApp = new Application({ config: { log: false } })
      expect(await getAllAssetReferences(emptyApp)).toEqual([])
      const ref = {
        key: 'k1',
        file: AssetFile.create({ name: 'a.png', data: 'a' }),
        model: 'Photo',
        id: 1,
        dataPath: 'image',
        storage: 'memory',
        config: {}
      }
      const singleApp = new Application({
        config: { log: false },
        adapters: {
          main: {
            models: {},
            getAssetReferences: async () => [ref]
          }
        }
      })
      expect(await getAllAssetReferences(singleApp)).toEqual([ref])

      // Multi-adapter dedupe falls back to getAssetConfig and then ref.model:
      const app = new Application({
        config: { log: false },
        adapters: {
          first: { models: {} },
          second: {
            models: { Photo: {} },
            getAssetConfig: () => ({ photos: {} }),
            getAssetReferences: async () => [ref]
          },
          third: {
            models: { Photo: {} },
            getAssetReferences: async () => [{ ...ref, key: 'k2' }]
          }
        }
      })
      const refs = await getAllAssetReferences(app)
      expect(refs.map(r => r.key)).toEqual(['k1', 'k2'])

      // findAppOrphanedFiles returns [] when no adapter defines an asset model:
      const storage = new MemoryStorage(app, 'memory', {} as StorageConfig)
      app.addStorage(storage)
      await app.setup()
      storage.keys.add('ignored.txt')
      expect(await findAppOrphanedFiles(app)).toEqual([])
      expect(Symbol.for('@ditojs/app/adapters') in globalThis).toBe(false)
    })

    it('deduplicates cross-adapter asset references across number, string, bigint, and composite ids', async () => {
      const file = AssetFile.create({ name: 'a.png', data: 'a' })
      const base = {
        key: 'k1',
        file,
        model: 'Photo',
        dataPath: 'image',
        storage: 'memory',
        config: {}
      }
      const app = new Application({
        config: { log: false },
        adapters: {
          objection: {
            models: { Photo: {} },
            getTableName: () => 'photos',
            getAssetReferences: async () => [
              { ...base, id: 1 },
              { ...base, key: 'k2', id: [1, 'a'] }
            ]
          },
          drizzle: {
            models: { Photo: {} },
            getTableName: () => 'photos',
            getAssetReferences: async () => [
              { ...base, id: '1' },
              { ...base, id: 1n },
              { ...base, key: 'k2', id: ['1', 'a'] }
            ]
          }
        }
      })
      const refs = await getAllAssetReferences(app)
      expect(refs.map(r => r.key)).toEqual(['k1', 'k2'])
    })

    it('rejects non-finite and non-string durations in shared checkDuration()', () => {
      const opts = { min: 0, usage: 'Use a duration.' }
      expect(() => checkDuration('ttl', Infinity, opts)).toThrow(
        /Invalid duration/
      )
      expect(() => checkDuration('ttl', NaN, opts)).toThrow(/Invalid duration/)
      expect(() => checkDuration('ttl', {} as any, opts)).toThrow(
        /Invalid duration/
      )
    })
  })
})
