import { eq, sql } from 'drizzle-orm'
import {
  foreignKey,
  integer,
  pgTable,
  serial,
  text,
  uniqueIndex
} from './test/tables.ts'
import { Application } from '@ditojs/app'
import { setupModels } from './relations.ts'
import { createApi, createHono } from '@ditojs/server'
import { createDrizzleAdapter, type DrizzleAdapter } from './adapter.ts'
import { defineModelController } from './controller.ts'
import { defineModel } from './model.ts'
import type { DrizzleDb } from './types.ts'
import {
  type TestClient,
  createTestClient,
  drizzle,
  isSQLiteTest
} from './test/database.ts'

// Tables exercising non-id relation keys in every direction:
// - `documents.uid` -> `revisions.document_uid` (owned many, from !== id)
// - `documents.uid` -> `doc_meta.document_uid` (owned inverse one, from !== id)
// - `documents.uid` <-> `tags.slug` via `document_tags` (through, from !== id &
// to !== id)
// - `documents.prev_uid` -> `documents.uid` (non-owned reference one, to !==
// id)
// - `documents.cover_code` -> `covers.code` (owned parent-FK one, to !== id)
// - `documents.id` -> `reviews.document_id` (non-owned inverse hasOne, from ===
// id)
// - `documents.uid` -> `tags.slug` through `document_tags`, as one record
// - `batches.code` -> `batch_items.batch_code` (owned many, `from` defaulted
//   by the database)

const randomCode = isSQLiteTest
  ? 'lower(hex(randomblob(16)))'
  : 'md5(random()::text)'

const covers = pgTable('covers', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  label: text('label').notNull()
})

const documents = pgTable('documents', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  title: text('title').notNull(),
  prevUid: text('prev_uid'),
  coverCode: text('cover_code').references(() => covers.code)
})

const revisions = pgTable('revisions', {
  id: serial('id').primaryKey(),
  documentUid: text('document_uid')
    .notNull()
    .references(() => documents.uid, { onDelete: 'cascade' }),
  label: text('label').notNull()
})

const docMeta = pgTable('doc_meta', {
  id: serial('id').primaryKey(),
  documentUid: text('document_uid')
    .notNull()
    .unique()
    .references(() => documents.uid, { onDelete: 'cascade' }),
  summary: text('summary').notNull()
})

const tags = pgTable('tags', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull()
})

const documentTags = pgTable(
  'document_tags',
  {
    documentUid: text('document_uid')
      .notNull()
      .references(() => documents.uid, { onDelete: 'cascade' }),
    tagSlug: text('tag_slug')
      .notNull()
      .references(() => tags.slug, { onDelete: 'cascade' }),
    order: integer('order').notNull().default(0)
  },
  t => [uniqueIndex('doc_tags_pair').on(t.documentUid, t.tagSlug)]
)

const reviews = pgTable('reviews', {
  id: serial('id').primaryKey(),
  documentId: integer('document_id')
    .notNull()
    .unique()
    .references(() => documents.id, { onDelete: 'cascade' }),
  verdict: text('verdict').notNull()
})

const batches = pgTable('batches', {
  id: serial('id').primaryKey(),
  code: text('code')
    .notNull()
    .unique()
    .default(sql.raw(randomCode))
})

const batchItems = pgTable('batch_items', {
  id: serial('id').primaryKey(),
  batchCode: text('batch_code')
    .notNull()
    .references(() => batches.code, { onDelete: 'cascade' }),
  label: text('label').notNull()
})

const ddl = `
CREATE TABLE covers (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL
);
CREATE TABLE documents (
  id SERIAL PRIMARY KEY,
  uid TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  prev_uid TEXT,
  cover_code TEXT REFERENCES covers(code)
);
CREATE TABLE revisions (
  id SERIAL PRIMARY KEY,
  document_uid TEXT NOT NULL REFERENCES documents(uid) ON DELETE CASCADE,
  label TEXT NOT NULL
);
CREATE TABLE doc_meta (
  id SERIAL PRIMARY KEY,
  document_uid TEXT NOT NULL UNIQUE REFERENCES documents(uid) ON DELETE CASCADE,
  summary TEXT NOT NULL
);
CREATE TABLE tags (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL
);
CREATE TABLE document_tags (
  document_uid TEXT NOT NULL REFERENCES documents(uid) ON DELETE CASCADE,
  tag_slug TEXT NOT NULL REFERENCES tags(slug) ON DELETE CASCADE,
  "order" INTEGER NOT NULL DEFAULT 0,
  UNIQUE(document_uid, tag_slug)
);
CREATE TABLE batches (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE DEFAULT (${randomCode})
);
CREATE TABLE batch_items (
  id SERIAL PRIMARY KEY,
  batch_code TEXT NOT NULL REFERENCES batches(code) ON DELETE CASCADE,
  label TEXT NOT NULL
);
CREATE TABLE reviews (
  id SERIAL PRIMARY KEY,
  document_id INTEGER NOT NULL UNIQUE REFERENCES documents(id) ON DELETE CASCADE,
  verdict TEXT NOT NULL
);
`

const schema = {
  covers,
  documents,
  revisions,
  docMeta,
  tags,
  documentTags,
  reviews,
  batches,
  batchItems
}

const Cover = defineModel({ schema, table: 'covers' })
const Revision = defineModel({ schema, table: 'revisions' })
const DocMeta = defineModel({ schema, table: 'docMeta' })
const BatchItem = defineModel({ schema, table: 'batchItems' })
const Batch = defineModel({
  schema,
  table: 'batches',
  relations: r => ({
    items: r.many.batchItems({
      from: r.batches.code,
      to: r.batchItems.batchCode
    })
  }),
  ownedRelations: ['items']
})
const Tag = defineModel({ schema, table: 'tags' })
const Review = defineModel({ schema, table: 'reviews' })

const Document = defineModel({
  schema,
  table: 'documents',
  relations: r => ({
    revisions: r.many.revisions({
      from: r.documents.uid,
      to: r.revisions.documentUid
    }),
    meta: r.one.docMeta({
      from: r.documents.uid,
      to: r.docMeta.documentUid
    }),
    tags: r.many.tags({
      from: r.documents.uid.through(r.documentTags.documentUid),
      to: r.tags.slug.through(r.documentTags.tagSlug)
    }),
    prevDoc: r.one.documents({
      from: r.documents.prevUid,
      to: r.documents.uid
    }),
    nextDocs: r.many.documents({
      from: r.documents.uid,
      to: r.documents.prevUid
    }),
    mainTag: r.one.tags({
      from: r.documents.uid.through(r.documentTags.documentUid),
      to: r.tags.slug.through(r.documentTags.tagSlug)
    }),
    cover: r.one.covers({
      from: r.documents.coverCode,
      to: r.covers.code
    }),
    review: r.one.reviews({
      from: r.documents.id,
      to: r.reviews.documentId
    }),
    // Keyed on a column that is null for documents without a predecessor:
    siblings: r.many.documents({
      from: r.documents.prevUid,
      to: r.documents.prevUid
    })
  }),
  ownedRelations: ['revisions', 'meta', 'cover']
})

describe('non-id relations: saves, references, and relation controllers', () => {
  let client: TestClient
  let db: DrizzleDb
  let app: Application
  let adapter: DrizzleAdapter
  let hono: ReturnType<typeof createHono>
  let doc1Id: number
  let tagDesignId: number

  const req = async (method: string, urlPath: string, body?: unknown) => {
    const res = await hono.fetch(
      new Request(`http://localhost${urlPath}`, {
        method,
        headers:
          body !== undefined ? { 'Content-Type': 'application/json' } : {},
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      })
    )
    const text = await res.text()
    return {
      status: res.status,
      body: text ? JSON.parse(text) : undefined
    }
  }

  beforeAll(async () => {
    client = await createTestClient()
    await client.exec(ddl)
    adapter = createDrizzleAdapter({
      models: {
        Cover,
        Document,
        Revision,
        DocMeta,
        Tag,
        Review,
        Batch,
        BatchItem
      },
      database: relations => drizzle({ client, relations })
    })
    app = new Application({
      config: { log: false, app: { keys: ['test-key'] } },
      adapters: { main: adapter }
    })
    await app.setup()
    db = adapter.db

    const [doc1] = await db
      .insert(documents)
      .values({ uid: 'doc-1', title: 'First' })
      .returning()
    doc1Id = doc1.id
    await db
      .insert(revisions)
      .values({ documentUid: 'doc-1', label: 'v1' })
    const [tag] = await db
      .insert(tags)
      .values({ slug: 'design', name: 'Design' })
      .returning()
    tagDesignId = tag.id

    const documentsController = defineModelController({
      model: Document,
      path: 'documents',
      graph: true,
      authorize: true,
      find: {
        with: {
          revisions: true,
          meta: true,
          tags: {
            properties: { id: true, slug: true, name: true, order: true }
          },
          prevDoc: { properties: { id: true, uid: true, title: true } },
          cover: true
        }
      },
      actions: {
        'get': true,
        'post': true,
        'get :id': true,
        'patch :id': true,
        'delete :id': true
      },
      relations: {
        revisions: {
          actions: {
            'get': true,
            'post': true,
            'get :id': true,
            'delete :id': true
          }
        },
        tags: {
          actions: {
            'get': true,
            'post': true,
            'get :id': true,
            'delete :id': true
          }
        },
        nextDocs: {
          actions: { 'get': true, 'post': true, 'delete :id': true }
        },
        siblings: {
          actions: { 'get': true, 'post': true, 'delete :id': true }
        }
      }
    })

    const batchesController = defineModelController({
      model: Batch,
      path: 'batches',
      graph: true,
      authorize: true,
      find: { with: { items: true } },
      actions: { post: true }
    })

    const flatDocumentsController = defineModelController({
      model: Document,
      path: 'flat-documents',
      graph: false,
      authorize: true,
      actions: { 'post': true, 'get :id': true, 'patch :id': true }
    })

    hono = createHono({ csrf: false })
    hono.route(
      '/api',
      createApi({
        controllers: [
          documentsController,
          flatDocumentsController,
          batchesController
        ]
      })
    )
  })

  afterAll(async () => {
    await client.close()
  })

  it('saves owned many, owned inverse one, and through links keyed on parent `from` instead of `id`', async () => {
    const res = await req('POST', '/api/documents', {
      uid: 'doc-owned',
      title: 'Owned Graph',
      revisions: [{ label: 'r1' }],
      meta: { summary: 'Intro' },
      tags: [{ slug: 'design', order: 1 }]
    })
    expect(res.status).toBe(201)
    expect(res.body.revisions.length).toBe(1)
    expect(res.body.revisions[0].documentUid).toBe('doc-owned')
    expect(res.body.meta?.documentUid).toBe('doc-owned')
    expect(res.body.tags.length).toBe(1)
    expect(res.body.tags[0].slug).toBe('design')
  })

  it('saves an owned parent-FK one relation targeting a non-id column (`coverCode -> covers.code`)', async () => {
    const res = await req('POST', '/api/documents', {
      uid: 'doc-cover',
      title: 'With Cover',
      cover: { code: 'cov-1', label: 'Hardcover' }
    })
    expect(res.status).toBe(201)
    expect(res.body.coverCode).toBe('cov-1')
    expect(res.body.cover?.label).toBe('Hardcover')
  })

  it('saves a non-id reference via relation object AND via direct FK column', async () => {
    // 1. Relation reference object (`prevDoc: { uid: 'doc-1' }`):
    const byRef = await req('POST', '/api/documents', {
      uid: 'doc-by-ref',
      title: 'By Ref',
      prevDoc: { uid: 'doc-1' }
    })
    expect(byRef.status).toBe(201)
    expect(byRef.body.prevUid).toBe('doc-1')
    expect(byRef.body.prevDoc?.uid).toBe('doc-1')

    // 2. Direct FK column write (`prevUid: 'doc-1'`) on a non-graph controller:
    const byFk = await req('POST', '/api/flat-documents', {
      uid: 'doc-by-fk',
      title: 'By FK',
      prevUid: 'doc-1'
    })
    expect(byFk.status).toBe(201)
    expect(byFk.body.prevUid).toBe('doc-1')
  })

  it('does not treat a non-owned inverse hasOne (`from === id`) as a parent-FK write', async () => {
    const res = await req('POST', '/api/documents', {
      uid: 'doc-inv',
      title: 'Inverse Non-Owned',
      review: { documentId: 9999 }
    })
    // The reference is ignored: it never overwrites `documents.id` with 9999.
    expect(res.status).toBe(201)
    expect(res.body.id).not.toBe(9999)
    const stored = await db
      .select()
      .from(documents)
      .where(eq(documents.id, 9999))
    expect(stored.length).toBe(0)
  })

  it('accepts and ignores a reference to a non-owned inverse hasOne', async () => {
    const res = await req('POST', '/api/documents', {
      uid: 'doc-inv-ref',
      title: 'Inverse Reference',
      review: { id: 5 }
    })
    expect(res.status).toBe(201)
  })

  it('refuses the relation controller of a parent whose key is null', async () => {
    for (const [method, body] of [
      ['GET'],
      ['POST', { id: doc1Id }]
    ] as const) {
      const res = await req(
        method,
        `/api/documents/${doc1Id}/siblings`,
        body
      )
      expect(res.status).toBe(404)
    }
  })

  it('scopes owned relation controller by `parent[relation.from]` instead of `parentId`', async () => {
    const list = await req('GET', `/api/documents/${doc1Id}/revisions`)
    expect(list.status).toBe(200)
    expect(list.body.map((r: any) => r.label)).toStrictEqual(['v1'])

    const created = await req('POST', `/api/documents/${doc1Id}/revisions`, {
      label: 'v2'
    })
    expect(created.status).toBe(201)
    expect(created.body.documentUid).toBe('doc-1')
  })

  it('scopes through relation controller by `parent[relation.from]` and `target[relation.to]`', async () => {
    const linked = await req('POST', `/api/documents/${doc1Id}/tags`, {
      id: tagDesignId,
      order: 3
    })
    expect(linked.status).toBe(201)
    expect(linked.body.slug).toBe('design')

    const list = await req('GET', `/api/documents/${doc1Id}/tags`)
    expect(list.status).toBe(200)
    expect(list.body.length).toBe(1)
    expect(list.body[0].slug).toBe('design')

    const unlinked = await req(
      'DELETE',
      `/api/documents/${doc1Id}/tags/${tagDesignId}`
    )
    expect(unlinked.status).toBe(200)
    expect(unlinked.body).toStrictEqual({ count: 1 })
  })

  it('unrelates instead of deleting target rows on a non-owned direct many relation controller', async () => {
    const [child] = await db
      .insert(documents)
      .values({ uid: 'doc-child', title: 'Child', prevUid: 'doc-1' })
      .returning()

    const list = await req('GET', `/api/documents/${doc1Id}/next-docs`)
    expect(list.status).toBe(200)
    // With the documents that earlier tests saved with `prevUid: 'doc-1'`:
    expect(list.body.map((d: any) => d.uid).sort()).toStrictEqual([
      'doc-by-fk',
      'doc-by-ref',
      'doc-child'
    ])

    const del = await req(
      'DELETE',
      `/api/documents/${doc1Id}/next-docs/${child.id}`
    )
    expect(del.status).toBe(200)
    // Non-owned relation must clear `prevUid` rather than deleting the Document
    // row:
    const [stillThere] = await db
      .select()
      .from(documents)
      .where(eq(documents.id, child.id))
    expect(
      stillThere,
      'non-owned target row should not be deleted'
    ).toBeTruthy()
    expect(stillThere.prevUid).toBe(null)
  })

  it('relates records that hold the key of a non-owned direct many relation', async () => {
    const [loose] = await db
      .insert(documents)
      .values({ uid: 'doc-loose', title: 'Loose' })
      .returning()
    const before = await db.select().from(documents)

    const related = await req('POST', `/api/documents/${doc1Id}/next-docs`, {
      id: loose.id
    })
    expect(related.status).toBe(201)
    expect(related.body.prevUid).toBe('doc-1')
    // The record is related, not created:
    expect((await db.select().from(documents)).length).toBe(before.length)
  })

  it('resolves a `#ref` to the key of the referenced record that the relation refers to', async () => {
    const res = await req('POST', '/api/documents', {
      '#id': 'self',
      'uid': 'doc-self',
      'title': 'Own Predecessor',
      'prevDoc': { '#ref': 'self' }
    })
    expect(res.status).toBe(201)
    expect(res.body.prevUid).toBe('doc-self')
  })

  it('links the record of a to-one relation through a join table by its key', async () => {
    const before = await db.select().from(tags)
    const res = await req('POST', '/api/documents', {
      uid: 'doc-main-tag',
      title: 'Main Tag',
      mainTag: { slug: 'design' }
    })
    expect(res.status).toBe(201)
    const links = await db
      .select()
      .from(documentTags)
      .where(eq(documentTags.documentUid, 'doc-main-tag'))
    expect(links).toMatchObject([{ tagSlug: 'design' }])
    // The record is related, not created:
    expect(await db.select().from(tags)).toEqual(before)
  })

  it('returns the keys that the database defaults for the records that it owns', async () => {
    const res = await req('POST', '/api/batches', { items: [{ label: 'a' }] })
    expect(res.status).toBe(201)
    expect(typeof res.body.code).toBe('string')
    expect(res.body.items.length).toBe(1)
    expect(res.body.items[0].batchCode).toBe(res.body.code)
  })
})

describe('the table that holds the foreign key of a relation', () => {
  // Unique columns on both ends: the model holds the key, or the related one:
  const people = pgTable('people', {
    id: serial('id').primaryKey(),
    passportNumber: text('passport_number')
      .notNull()
      .unique()
      .references(() => passports.number)
  })
  const passports = pgTable('passports', {
    id: serial('id').primaryKey(),
    number: text('number').notNull().unique()
  })
  const stamps = pgTable('stamps', {
    id: serial('id').primaryKey(),
    passportNumber: text('passport_number')
      .notNull()
      .unique()
      .references(() => passports.number)
  })
  // The key of the related id refers to a unique column of the model:
  const accounts = pgTable('accounts', {
    id: serial('id').primaryKey(),
    uid: integer('uid').notNull().unique()
  })
  const profiles = pgTable('profiles', {
    id: integer('id')
      .primaryKey()
      .references(() => accounts.uid)
  })
  const schema = { people, passports, stamps, accounts, profiles }

  const Person = defineModel({
    schema,
    table: 'people',
    relations: r => ({
      passport: r.one.passports({
        from: r.people.passportNumber,
        to: r.passports.number
      })
    })
  })
  const Passport = defineModel({
    schema,
    table: 'passports',
    relations: r => ({
      stamp: r.one.stamps({
        from: r.passports.number,
        to: r.stamps.passportNumber
      }),
      person: r.one.people({
        from: r.passports.number,
        to: r.people.passportNumber
      })
    })
  })
  const Stamp = defineModel({ schema, table: 'stamps' })
  const Account = defineModel({
    schema,
    table: 'accounts',
    relations: r => ({
      profile: r.one.profiles({ from: r.accounts.uid, to: r.profiles.id })
    })
  })
  const Profile = defineModel({ schema, table: 'profiles' })

  it('is the model that declares it, and not the related one', () => {
    setupModels({ Person, Passport, Stamp, Account, Profile })
    expect(Person.relations.passport.hasForeignKey).toBe(true)
    expect(Passport.relations.stamp.hasForeignKey).toBe(false)
    expect(Passport.relations.person.hasForeignKey).toBe(false)
    expect(Account.relations.profile.hasForeignKey).toBe(false)
  })

  it('detects table-level foreign keys as drizzle-kit pull emits them', () => {
    const imprints = pgTable('imprints', {
      id: serial('id').primaryKey(),
      code: text('code').notNull().unique()
    })
    const catalogues = pgTable(
      'catalogues',
      {
        id: serial('id').primaryKey(),
        imprintCode: text('imprint_code').notNull().unique()
      },
      table => [
        foreignKey({
          columns: [table.imprintCode],
          foreignColumns: [imprints.code],
          name: 'catalogues_imprint_code_fkey'
        })
      ]
    )
    const pulledSchema = { imprints, catalogues }
    const Imprint = defineModel({
      schema: pulledSchema,
      table: 'imprints',
      relations: r => ({
        catalogue: r.one.catalogues({
          from: r.imprints.code,
          to: r.catalogues.imprintCode
        })
      })
    })
    const Catalogue = defineModel({
      schema: pulledSchema,
      table: 'catalogues',
      relations: r => ({
        imprint: r.one.imprints({
          from: r.catalogues.imprintCode,
          to: r.imprints.code
        })
      })
    })
    setupModels({ Imprint, Catalogue })
    expect(Catalogue.relations.imprint.hasForeignKey).toBe(true)
    expect(Imprint.relations.catalogue.hasForeignKey).toBe(false)
  })
})
