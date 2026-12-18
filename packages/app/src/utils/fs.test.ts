import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { removeIfEmpty } from './fs.ts'

let dir: string

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-fs-'))
})

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

describe('removeIfEmpty()', () => {
  it('removes empty directories and returns true', async () => {
    const empty = path.join(dir, 'empty')
    await fs.mkdir(empty)
    expect(await removeIfEmpty(empty)).toBe(true)
    await expect(fs.access(empty)).rejects.toThrow()
  })

  it('keeps directories with content and returns false', async () => {
    await fs.writeFile(path.join(dir, 'chapter.txt'), '')
    expect(await removeIfEmpty(dir)).toBe(false)
    await expect(fs.access(dir)).resolves.toBeUndefined()
  })

  it('returns false for directories that were already removed', async () => {
    expect(await removeIfEmpty(path.join(dir, 'gone'))).toBe(false)
  })

  it('rethrows errors other than missing directories', async () => {
    const file = path.join(dir, 'chapter.txt')
    await fs.writeFile(file, '')
    await expect(removeIfEmpty(file)).rejects.toMatchObject({
      code: 'ENOTDIR'
    })
  })
})
