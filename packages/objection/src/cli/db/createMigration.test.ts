import { vi } from 'vitest'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { Application } from '@ditojs/app'
import {
  createObjectionAdapter,
  type ObjectionAdapter
} from '../../ObjectionAdapter.ts'
import {
  Model,
  type ModelProperties,
  type ModelRelations
} from '../../models/Model.ts'
import type { SchemaObject } from '../../types.ts'
import { createMigration } from './createMigration.ts'

class Author extends Model {
  static properties: ModelProperties = {
    name: {
      type: 'string',
      required: true,
      description: 'The  full\n    name of the author'
    },
    awards: {
      type: 'array',
      default: []
    }
  }
}

class Book extends Model {
  static properties: ModelProperties = {
    title: {
      type: 'string',
      required: true,
      unique: 'authorId_title'
    },
    authorId: {
      type: 'integer',
      unsigned: true,
      foreign: true,
      unique: 'authorId_title',
      index: true
    },
    price: {
      type: 'number',
      nullable: true,
      default: 0
    },
    details: {
      type: 'object',
      default: { pages: 0 }
    },
    genre: {
      type: 'string',
      default: 'fiction'
    },
    isAvailable: {
      type: 'boolean',
      default: false
    },
    publishedAt: {
      type: 'timestamp',
      default: 'now()'
    },
    isbn: {
      type: 'string',
      unique: true
    },
    location: {
      type: 'string',
      specificType: 'point'
    },
    excerpt: {
      type: 'string',
      computed: true
    }
  }

  static relations: ModelRelations = {
    author: {
      relation: 'belongsTo',
      from: 'Book.authorId',
      to: 'Author.id'
    },
    tags: {
      relation: 'manyToMany',
      from: 'Book.id',
      to: 'Tag.id'
    }
  }
}

class Tag extends Model {
  static properties: ModelProperties = {
    label: {
      type: 'string'
    }
  }

  static relations: ModelRelations = {
    books: {
      relation: 'manyToMany',
      from: 'Tag.id',
      to: 'Book.id',
      inverse: true
    }
  }
}

class Chapter extends Model {
  static properties: ModelProperties = {
    bookId: {
      type: 'integer',
      foreign: true
    }
  }

  static relations: ModelRelations = {
    book: {
      relation: 'belongsTo',
      from: 'Chapter.bookId',
      to: 'Book.id',
      owner: true
    }
  }
}

class Cover extends Model {
  static properties: SchemaObject = {
    id: {
      type: 'string',
      primary: true
    },
    image: {
      type: 'asset'
    },
    tint: {
      type: 'color'
    },
    author: {
      type: 'Author'
    },
    caption: {
      $ref: '#Caption',
      definitions: {
        '#Caption': { type: 'text' },
        '#Credit': { properties: { name: { type: 'string' } } }
      }
    },
    credit: {
      $ref: '#Credit'
    }
  }
}

type Reasons = unknown[] & { error?: unknown }

let basePath: string
let adapter: ObjectionAdapter

function getMigrationPath(filename: string) {
  return path.join(basePath, 'migrations', filename)
}

beforeAll(async () => {
  adapter = createObjectionAdapter(
    new Application({ config: { log: { silent: true } } }),
    {
      knex: { client: 'pg', normalizeDbNames: true },
      models: { Author, Book, Tag, Chapter, Cover }
    }
  )
  await adapter.setupModels()
})

afterAll(async () => {
  await adapter.knex.destroy()
})

beforeEach(async () => {
  basePath = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-migration-'))
  await fs.mkdir(path.join(basePath, 'migrations'))
  adapter.app.basePath = basePath
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 2, 4, 5, 6, 7))
  vi.spyOn(console, 'info').mockImplementation(() => {})
})

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  await fs.rm(basePath, { recursive: true, force: true })
})

// Returns the trimmed lines of the generated table.
function getTableLines(code: string, tableName: string) {
  const match = code.match(
    new RegExp(
      `\\.createTable\\('${tableName}', table => \\{\\n([^]*?)\\n {4}\\}\\)`
    )
  )
  return match![1]
    .split('\n')
    .map(line => line.trim())
}

describe('createMigration()', () => {
  it('writes a time-stamped migration file', async () => {
    expect(await createMigration(adapter, 'create_tags', 'Tag')).toBe(true)
    const files = await fs.readdir(path.join(basePath, 'migrations'))
    expect(files).toEqual(['20260304050607_create_tags.js'])
    expect(console.info).toHaveBeenCalledWith(
      expect.stringContaining(
        `Migration '20260304050607_create_tags.js' successfully created.`
      )
    )
  })

  it('creates up and down functions for the tables', async () => {
    await createMigration(adapter, 'create_tags', 'Tag')
    const code = await fs.readFile(
      getMigrationPath('20260304050607_create_tags.js'),
      'utf8'
    )
    expect(code).toMatch(/^\/\*\* @param \{import\('knex'\)\.Knex\} knex \*\//)
    expect(code).toContain(
      'export async function up(knex) {\n' +
      '  await knex.schema\n' +
      `    .createTable('tag', table => {\n` +
      `      table.increments('id').primary()\n` +
      `      table.string('label')\n`
    )
    expect(code).toContain(
      'export async function down(knex) {\n' +
      '  await knex.schema\n' +
      `    .dropTableIfExists('tag')\n` +
      '}'
    )
  })

  it('generates columns for all kinds of property settings', async () => {
    await createMigration(adapter, 'create_books', 'Book')
    const code = await fs.readFile(
      getMigrationPath('20260304050607_create_books.js'),
      'utf8'
    )
    expect(getTableLines(code, 'book')).toEqual([
      `table.increments('id').primary()`,
      `table.integer('author_id').unsigned().index()`,
      `.references('id').inTable('author').onDelete('CASCADE')`,
      `table.string('title').notNullable()`,
      `table.double('price').nullable().defaultTo(0)`,
      `table.json('details').defaultTo('{"pages":0}')`,
      `table.string('genre').defaultTo('fiction')`,
      `table.boolean('is_available').defaultTo(false)`,
      `table.timestamp('published_at')` +
      `.defaultTo(knex.raw('CURRENT_TIMESTAMP'))`,
      `table.string('isbn').unique()`,
      `table.specificType('location', 'point')`,
      `table.unique(['author_id', 'title'])`
    ])
    // Computed properties are not stored:
    expect(code).not.toContain('excerpt')
  })

  it('maps asset, color, model and referenced types and non-integer primary keys', async () => {
    await createMigration(adapter, 'create_covers', 'Cover')
    const code = await fs.readFile(
      getMigrationPath('20260304050607_create_covers.js'),
      'utf8'
    )
    expect(getTableLines(code, 'cover')).toEqual([
      `table.string('id').primary()`,
      `table.json('image')`,
      `table.string('tint')`,
      `table.json('author')`,
      `table.text('caption')`,
      `table.json('credit')`
    ])
  })

  it('adds normalized descriptions as comments', async () => {
    await createMigration(adapter, 'create_authors', 'Author')
    const code = await fs.readFile(
      getMigrationPath('20260304050607_create_authors.js'),
      'utf8'
    )
    expect(getTableLines(code, 'author')).toEqual([
      `table.increments('id').primary()`,
      '// The full name of the author',
      `table.string('name').notNullable()`,
      `table.json('awards').defaultTo('[]')`
    ])
  })

  it('does not cascade deletes of relations that own their data', async () => {
    await createMigration(adapter, 'create_chapters', 'Chapter')
    const code = await fs.readFile(
      getMigrationPath('20260304050607_create_chapters.js'),
      'utf8'
    )
    expect(getTableLines(code, 'chapter')).toEqual([
      `table.increments('id').primary()`,
      `table.integer('book_id')`,
      `.references('id').inTable('book')`
    ])
  })

  it('creates join tables for through relations', async () => {
    await createMigration(adapter, 'create_library', 'Author', 'Book', 'Tag')
    const code = await fs.readFile(
      getMigrationPath('20260304050607_create_library.js'),
      'utf8'
    )
    const tableNames = [...code.matchAll(/createTable\('(\w+)'/g)].map(
      match => match[1]
    )
    // Join tables are created after all model tables, and only once for both
    // sides of the relation:
    expect(tableNames).toEqual(['author', 'book', 'tag', 'book_tag'])
    expect(getTableLines(code, 'book_tag')).toEqual([
      `table.increments('id').primary()`,
      `table.integer('book_id').unsigned().index()`,
      `.references('id').inTable('book').onDelete('CASCADE')`,
      `table.integer('tag_id').unsigned().index()`,
      `.references('id').inTable('tag').onDelete('CASCADE')`
    ])
    // Tables are dropped in reverse order:
    const dropNames = [...code.matchAll(/dropTableIfExists\('(\w+)'/g)].map(
      match => match[1]
    )
    expect(dropNames).toEqual(['book_tag', 'tag', 'book', 'author'])
  })

  it('names the columns of join tables like the relations', async () => {
    class Novel extends Model {
      static relations: ModelRelations = {
        genres: { relation: 'manyToMany', from: 'Novel.id', to: 'Genre.id' }
      }
    }
    class Genre extends Model {}
    // Without `normalizeDbNames`, the names aren't converted:
    const plainAdapter = createObjectionAdapter(
      new Application({ config: { log: { silent: true } } }),
      { knex: { client: 'pg' }, models: { Novel, Genre } }
    )
    await plainAdapter.setupModels()
    plainAdapter.app.basePath = basePath
    await createMigration(plainAdapter, 'create_novels', 'Novel')
    const code = await fs.readFile(
      getMigrationPath('20260304050607_create_novels.js'),
      'utf8'
    )
    const { from, to } = Novel.getRelationMappings().genres.join.through
    expect([from, to]).toEqual(['NovelGenre.novelId', 'NovelGenre.genreId'])
    expect(getTableLines(code, 'NovelGenre')).toEqual([
      `table.increments('id').primary()`,
      `table.integer('novelId').unsigned().index()`,
      `.references('id').inTable('Novel').onDelete('CASCADE')`,
      `table.integer('genreId').unsigned().index()`,
      `.references('id').inTable('Genre').onDelete('CASCADE')`
    ])
    await plainAdapter.knex.destroy()
  })

  it('uses tableName in foreign keys, escapes defaultTo strings, and skips explicit through tables', async () => {
    class WriterModel extends Model {
      static tableName = 'writers'
    }
    class TopicModel extends Model {}
    class ArticleModel extends Model {
      static properties: ModelProperties = {
        publisher: { type: 'string', default: `O'Reilly\\Press` },
        writerId: { type: 'integer', foreign: true }
      }

      static relations: ModelRelations = {
        writer: {
          relation: 'belongsTo',
          from: 'ArticleModel.writerId',
          to: 'WriterModel.id'
        },
        topics: {
          relation: 'manyToMany',
          from: 'ArticleModel.id',
          to: 'TopicModel.id'
        },
        featuredTopics: {
          relation: 'manyToMany',
          from: 'ArticleModel.id',
          to: 'TopicModel.id',
          through: {
            from: 'featured_links.article_id',
            to: 'featured_links.topic_id'
          }
        }
      }
    }
    const customAdapter = createObjectionAdapter(
      new Application({ basePath, config: { log: { silent: true } } }),
      {
        knex: { client: 'pg' },
        models: { WriterModel, TopicModel, ArticleModel }
      }
    )
    await customAdapter.setupModels()
    await createMigration(
      customAdapter,
      'create_articles',
      'WriterModel',
      'TopicModel',
      'ArticleModel'
    )
    const code = await fs.readFile(
      getMigrationPath('20260304050607_create_articles.js'),
      'utf8'
    )
    expect(getTableLines(code, 'Article')).toEqual([
      `table.increments('id').primary()`,
      `table.integer('writerId')`,
      `.references('id').inTable('writers').onDelete('CASCADE')`,
      `table.string('publisher').defaultTo('O\\'Reilly\\\\Press')`
    ])
    expect(getTableLines(code, 'ArticleModelTopicModel')).toEqual([
      `table.increments('id').primary()`,
      `table.integer('articleModelId').unsigned().index()`,
      `.references('id').inTable('Article').onDelete('CASCADE')`,
      `table.integer('topicModelId').unsigned().index()`,
      `.references('id').inTable('Topic').onDelete('CASCADE')`
    ])
    const tableNames = [...code.matchAll(/createTable\('(\w+)'/g)].map(
      match => match[1]
    )
    // Only one join table (for `topics`), none for `featuredTopics`:
    expect(tableNames).toEqual([
      'writers',
      'Topic',
      'Article',
      'ArticleModelTopicModel'
    ])
    await customAdapter.knex.destroy()
  })

  it('creates empty functions without models', async () => {
    await createMigration(adapter, 'empty')
    const code = await fs.readFile(
      getMigrationPath('20260304050607_empty.js'),
      'utf8'
    )
    expect(code).not.toContain('knex.schema')
    expect(code).toMatch(/export async function up\(knex\) \{\n\s*\n\}/)
  })

  it('throws for unknown models', async () => {
    await expect(
      createMigration(adapter, 'create_shelves', 'Shelf')
    ).rejects.toThrow(`Model class with name 'Shelf' does not exist`)
  })

  it('does not overwrite existing migrations', async () => {
    const file = getMigrationPath('20260304050607_create_tags.js')
    await fs.writeFile(file, '// Existing')
    expect(await createMigration(adapter, 'create_tags', 'Tag')).toBe(false)
    expect(await fs.readFile(file, 'utf8')).toBe('// Existing')
    expect(console.info).toHaveBeenCalledWith(
      expect.stringContaining(
        `Migration '20260304050607_create_tags.js' already exists.`
      )
    )
  })

  it('skips the internal `#id` and `#ref` properties', async () => {
    await createMigration(adapter, 'create_tags', 'Tag')
    const code = await fs.readFile(
      getMigrationPath('20260304050607_create_tags.js'),
      'utf8'
    )
    expect(code).not.toContain(`'#id'`)
    expect(code).not.toContain(`'#ref'`)
  })

  it('rejects invalid foreign key relations', async () => {
    class Novel extends Model {}
    class Comment extends Model {}
    // Shares the table of `Comment`, as relations from other tables already
    // fail when the model is added to the app:
    class Review extends Model {
      static tableName = 'Comment'

      static properties: ModelProperties = {
        novelId: { type: 'integer', foreign: true }
      }

      static relations: ModelRelations = {
        novel: {
          relation: 'belongsTo',
          from: 'Comment.novelId',
          to: 'Novel.id'
        }
      }
    }
    const invalidAdapter = createObjectionAdapter(
      new Application({ basePath, config: { log: { silent: true } } }),
      { knex: { client: 'pg' }, models: { Novel, Comment, Review } }
    )
    const unhandledRejections: Reasons = []
    await captureUnhandledRejections(unhandledRejections, async () => {
      await expect(
        createMigration(invalidAdapter, 'create_reviews', 'Review')
      ).rejects.toThrow('Invalid relation declaration')
    })
    expect(unhandledRejections).toEqual([])
    expect(await fs.readdir(path.join(basePath, 'migrations'))).toEqual([])
    await invalidAdapter.knex.destroy()
  })
})

// Temporarily replaces the `unhandledRejection` handlers of the test runner,
// so that a floating rejection in the test above doesn't fail the run.
async function captureUnhandledRejections(
  reasons: Reasons,
  callback: () => Promise<void>
) {
  const listeners = process.listeners('unhandledRejection')
  process.removeAllListeners('unhandledRejection')
  const collect = (reason: unknown) => reasons.push(reason)
  process.on('unhandledRejection', collect)
  try {
    await callback().catch((error: unknown) => {
      reasons.error = error
    })
    // Give Node.js the chance to report unhandled rejections.
    await new Promise(resolve => setTimeout(resolve, 10))
  } finally {
    process.off('unhandledRejection', collect)
    for (const listener of listeners) {
      process.on('unhandledRejection', listener)
    }
  }
  if (reasons.error) {
    throw reasons.error
  }
}
