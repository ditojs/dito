import { vi } from 'vitest'
import { Application } from '@ditojs/app'
import { createObjectionAdapter } from '../ObjectionAdapter.ts'
import { AssetModel } from '../models/AssetModel.ts'

class Asset extends AssetModel {}

const adapter = createObjectionAdapter(
  new Application({ config: { log: { silent: true } } }),
  { models: { Asset } }
)

beforeAll(() => adapter.setupModels())

describe('AssetMixin#$parseJson()', () => {
  it('parses the time-stamp attributes to dates', () => {
    const asset = Asset.fromJson({
      key: 'image.png',
      storage: 'files',
      createdAt: '2026-05-14T10:00:00.000Z',
      updatedAt: '2026-05-15T10:00:00.000Z'
    })
    expect(asset.createdAt).toBeInstanceOf(Date)
    expect(asset.createdAt.toISOString()).toBe('2026-05-14T10:00:00.000Z')
    expect(asset.updatedAt).toBeInstanceOf(Date)
    expect(asset.updatedAt.toISOString()).toBe('2026-05-15T10:00:00.000Z')
  })

  it('delegates deleteExpiredRecords() to adapter.releaseUnusedAssets() without double-running', async () => {
    const releaseSpy = vi
      .spyOn(adapter, 'releaseUnusedAssets')
      .mockResolvedValue([])
    try {
      await Asset.deleteExpiredRecords()
      expect(releaseSpy).toHaveBeenCalledTimes(1)

      releaseSpy.mockClear()
      await adapter.deleteExpiredRecords()
      expect(releaseSpy).toHaveBeenCalledTimes(1)
    } finally {
      releaseSpy.mockRestore()
    }
  })
})
