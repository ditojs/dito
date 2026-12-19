import { vi } from 'vitest'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { execFile } from 'child_process'
import { pathToFileURL } from 'url'
import { promisify, stripVTControlCharacters } from 'util'
import { Application } from '@ditojs/app'
import { createObjectionAdapter } from '../../ObjectionAdapter.ts'
import { Model } from '../../models/index.ts'
import { UserMixin } from '../../mixins/index.ts'
import { seed } from './seed.ts'
import { createTestKnex } from '../../../../../tests/utils/test-knex.ts'
import { createTestDatabase } from '../../../../../tests/utils/database.ts'

// Seeds insert their related models with ids, instead of relating them:
const graphOptions = { relations: { '*': { added: 'insert' } } }

class Tag extends Model {
  static properties = {
    label: { type: 'string', required: true }
  }
}

class Book extends Model {
  static properties = {
    title: { type: 'string' }
  }
}

class BookReview extends Model {
  static properties = {
    text: { type: 'string' }
  }
}

class Author extends Model {
  static properties = {
    name: { type: 'string' }
  }
}

const models = { Tag, Book, BookReview, Author }
const adapter = createObjectionAdapter(
  new Application({ config: { log: { silent: true } } }),
  { knex: createTestKnex(), models }
)

let basePath: string
let output: string[]

// Booting PGlite can exceed the default timeout under full-suite load.
beforeAll(async () => {
  await createTestDatabase({ adapter })
}, 30_000)

afterAll(async () => {
  await adapter.knex.destroy()
})

beforeEach(async () => {
  basePath = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-seed-'))
  await fs.mkdir(path.join(basePath, 'seeds'))
  adapter.app.basePath = basePath
  for (const modelClass of Object.values(models)) {
    vi.spyOn(modelClass, 'truncate')
    vi.spyOn(modelClass, 'insertGraph')
  }
  output = []
  const log = (...args: unknown[]) =>
    output.push(stripVTControlCharacters(args.join(' ')))
  vi.spyOn(console, 'info').mockImplementation(log)
  vi.spyOn(console, 'error').mockImplementation(log)
})

afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(basePath, { recursive: true, force: true })
})

function writeSeed(filename: string, content: string) {
  return fs.writeFile(path.join(basePath, 'seeds', filename), content)
}

describe('seed()', () => {
  it('inserts JSON seed data for the related models', async () => {
    await writeSeed('Author.json', JSON.stringify([{ name: 'Ada' }]))
    expect(await seed(adapter)).toBe(true)
    expect(Author.truncate).toHaveBeenCalledWith({ cascade: true })
    expect(Author.insertGraph).toHaveBeenCalledWith(
      [{ name: 'Ada' }],
      graphOptions
    )
    expect(await Author.query()).toMatchObject([{ name: 'Ada' }])
    expect(output).toEqual(['Author.json: 1 seed records created.'])
  })

  it('finds models by plural and hyphenated seed names', async () => {
    await writeSeed('books.json', JSON.stringify([{ title: 'A' }]))
    await writeSeed('book-reviews.json', JSON.stringify([{}, {}]))
    await seed(adapter)
    expect(Book.insertGraph).toHaveBeenCalledWith(
      [{ title: 'A' }],
      graphOptions
    )
    expect(BookReview.insertGraph).toHaveBeenCalledWith([{}, {}], graphOptions)
  })

  it(`seeds in the order of the adapter's models`, async () => {
    // Files are read in alphabetical order, but seeded in model order:
    await writeSeed('a-function.js', 'export default () => []')
    await writeSeed('Author.json', '[]')
    await writeSeed('Book.json', '[]')
    await writeSeed('Tag.json', '[]')
    await seed(adapter)
    expect(output).toEqual([
      'Tag.json: 0 seed records created.',
      'Book.json: 0 seed records created.',
      'Author.json: 0 seed records created.',
      // Seeds without models are handled last:
      'a-function.js: 0 seed records created.'
    ])
  })

  it('calls seed functions with the models', async () => {
    await writeSeed(
      'authors.js',
      `export default async function (models) {
        globalThis.seedModels = models
        return [{ name: 'Ada' }, { name: 'Grace' }]
      }`
    )
    const globals = globalThis as typeof globalThis & { seedModels?: unknown }
    try {
      await seed(adapter)
      expect(globals.seedModels).toEqual(models)
      // Seed functions take care of the data themselves:
      expect(Author.truncate).not.toHaveBeenCalled()
      expect(Author.insertGraph).not.toHaveBeenCalled()
      expect(output).toEqual(['authors.js: 2 seed records created.'])
    } finally {
      delete globals.seedModels
    }
  })

  it('uses the named exports of seed modules without default export', async () => {
    await writeSeed('Author.js', `export const name = 'Ada'`)
    await seed(adapter)
    expect(Author.insertGraph).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Ada' }),
      graphOptions
    )
  })

  it('reports seeds that do not return records', async () => {
    await writeSeed('setup.js', 'export default () => {}')
    await writeSeed('unknown.json', '{ "title": "A" }')
    await seed(adapter)
    expect(output.sort()).toEqual([
      'setup.js: No seed records created.',
      'unknown.json: No seed records created.'
    ])
  })

  it('logs errors, continues with the next seed and fails', async () => {
    await writeSeed('Tag.json', '[{}]')
    await writeSeed('Book.json', '[{}]')
    expect(await seed(adapter)).toBe(false)
    expect(output[0]).toMatch(
      /^Tag\.json: .*The provided data for the Tag model is not valid/s
    )
    expect(output[1]).toBe('Book.json: 1 seed records created.')
  })

  it('ignores hidden files and other file types', async () => {
    await writeSeed('.Author.json', '[{}]')
    await writeSeed('Author.txt', '[{}]')
    await seed(adapter)
    expect(Author.insertGraph).not.toHaveBeenCalled()
    expect(output).toEqual([])
  })

  it('rejects without a seeds folder', async () => {
    await fs.rm(path.join(basePath, 'seeds'), { recursive: true })
    await expect(seed(adapter)).rejects.toMatchObject({
      code: 'ENOENT'
    })
  })

  // Vitest handles JSON imports itself, so loading JSON seeds is only
  // verifiable in a separate, plain Node.js process.
  // Starting an app in it can exceed the default timeout under load.
  it('imports JSON seeds in plain Node.js', { timeout: 30_000 }, async () => {
    await writeSeed('Author.json', '[{ "name": "Ada" }]')
    const getUrl = (file: string) =>
      JSON.stringify(
        pathToFileURL(path.resolve(import.meta.dirname, file)).href
      )
    const script = `
      const { Application } = await import('@ditojs/app')
      const { createObjectionAdapter } = await import(${
        getUrl('../../ObjectionAdapter.ts')
      })
      const { Model } = await import(${getUrl('../../models/index.ts')})
      const { seed } = await import(${getUrl('./seed.ts')})
      class Author extends Model {
        static properties = { name: { type: 'string' } }
      }
      const adapter = createObjectionAdapter(
        new Application({
          basePath: ${JSON.stringify(basePath)},
          config: { log: { silent: true } }
        }),
        {
          knex: {
            client: 'better-sqlite3',
            connection: { filename: ':memory:' },
            useNullAsDefault: true
          },
          models: { Author }
        }
      )
      await adapter.knex.schema.createTable('Author', table => {
        table.increments('id')
        table.string('name')
      })
      await seed(adapter)
      await adapter.knex.destroy()
    `
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['--input-type=module', '--eval', script],
      { env: { ...process.env, NO_COLOR: '1' } }
    )
    expect(stdout).toContain('Author.json: 1 seed records created.')
  })

  it('sets up models before seeding on an uninitialized adapter', async () => {
    class Member extends UserMixin(Model) {}
    const freshAdapter = createObjectionAdapter(
      new Application({ basePath, config: { log: { silent: true } } }),
      {
        knex: {
          client: 'better-sqlite3',
          connection: { filename: ':memory:' },
          useNullAsDefault: true
        },
        models: { Member }
      }
    )
    await freshAdapter.knex.schema.createTable('Member', table => {
      table.increments('id')
      table.string('username')
      table.string('hash')
      table.timestamp('lastLogin')
    })
    await writeSeed(
      'Member.json',
      JSON.stringify([{ username: 'ada', password: 'open sesame' }])
    )
    expect(await seed(freshAdapter)).toBe(true)
    const member = await Member.query().findOne({ username: 'ada' })
    expect(await member!.$verifyPassword('open sesame')).toBe(true)
    await freshAdapter.knex.destroy()
  })
})
