import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { exists } from './fs.ts'

let dir: string

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-fs-'))
})

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

describe('exists()', () => {
  it('returns true for existing files and directories', async () => {
    const file = path.join(dir, 'chapter.txt')
    await fs.writeFile(file, 'Once upon a time')
    expect(await exists(file)).toBe(true)
    expect(await exists(dir)).toBe(true)
  })

  it('returns false for missing paths', async () => {
    expect(await exists(path.join(dir, 'missing.txt'))).toBe(false)
  })
})
