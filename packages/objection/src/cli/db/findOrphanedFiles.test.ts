import { vi } from 'vitest'
import { stripVTControlCharacters } from 'util'
import { Application, Storage } from '@ditojs/app'
import { createObjectionAdapter } from '../../ObjectionAdapter.ts'
import { Model } from '../../models/index.ts'
import { AssetMixin } from '../../mixins/index.ts'
import type { PlainObject } from '../../types.ts'
import { findOrphanedFiles } from './findOrphanedFiles.ts'
import { createTestKnex } from '../../../../../tests/utils/test-knex.ts'
import { createTestDatabase } from '../../../../../tests/utils/database.ts'

const lastModified = new Date('2026-11-01T10:00:00Z')

class MemoryStorage extends Storage {
  keys = new Set<string>()

  async _removeFile(file: PlainObject) {
    this.keys.delete(file.key)
  }

  async _listFiles() {
    // Like `S3Storage`, it lists no files before it is set up:
    if (!this.isInitialized) {
      throw new Error('Storage is not set up.')
    }
    return [...this.keys].map(key => ({ key, lastModified }))
  }
}

class Asset extends AssetMixin(Model) {}

describe('findOrphanedFiles()', () => {
  const adapter = createObjectionAdapter(
    new Application({ config: { log: { silent: true } } }),
    { knex: createTestKnex(), models: { Asset } }
  )
  const storage = new MemoryStorage(adapter.app, 'memory', {})
  adapter.app.addStorage(storage)
  let output: string[]

  beforeAll(async () => {
    await createTestDatabase({ adapter })
  })

  afterAll(async () => {
    await adapter.knex.destroy()
  })

  beforeEach(() => {
    output = []
    vi.spyOn(console, 'info').mockImplementation((...args) => {
      output.push(stripVTControlCharacters(args.join(' ')))
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('prints the orphaned files, and removes them with --remove', async () => {
    storage.keys.add('orphaned.txt')
    const line = (
      `File 'orphaned.txt' of storage 'memory': modified ` +
      lastModified.toISOString()
    )
    expect(await findOrphanedFiles(adapter)).toBe(true)
    expect(output).toEqual([line, 'Found 1 orphaned files.'])
    expect(storage.keys.has('orphaned.txt')).toBe(true)
    output = []
    expect(await findOrphanedFiles(adapter, '--remove')).toBe(true)
    expect(output).toEqual([
      line,
      'Removed 1 orphaned files, unable to remove 0.'
    ])
    expect(storage.keys.has('orphaned.txt')).toBe(false)
  })

  it('reports the files that it cannot remove', async () => {
    storage.keys.add('stuck.txt')
    const removeFile = vi
      .spyOn(storage, 'removeFile')
      .mockRejectedValue(new Error('Storage is read-only'))
    const onError = vi.fn()
    adapter.app.on('error', onError)
    const line = (
      `File 'stuck.txt' of storage 'memory': modified ` +
      `${lastModified.toISOString()}, unable to remove: Storage is read-only`
    )
    try {
      expect(await findOrphanedFiles(adapter, '--remove')).toBe(false)
      expect(output).toEqual([
        line,
        'Removed 0 orphaned files, unable to remove 1.'
      ])
      expect(removeFile).toHaveBeenCalledOnce()
    } finally {
      adapter.app.off('error', onError)
      storage.keys.delete('stuck.txt')
    }
  })

  it('takes the storages and the minimum age as arguments', async () => {
    storage.keys.add('recent.txt')
    expect(
      await findOrphanedFiles(adapter, 'memory', '--older-than=100y')
    ).toBe(
      true
    )
    expect(output).toEqual(['Found 0 orphaned files.'])
    await expect(findOrphanedFiles(adapter, 'unknown')).rejects.toThrow(
      `Unknown storage: 'unknown'.`
    )
  })
})
