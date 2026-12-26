import { sql } from 'drizzle-orm'
import {
  boolean,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  serial,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
  varchar
} from './tables.ts'
import { integerType } from './database.ts'
import { defineModel } from '../model.ts'

// --- Drizzle Tables ---

export const assets = pgTable('assets', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  storage: text('storage').notNull(),
  file: jsonb('file').notNull(),
  count: integer('count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
})

export const imprints = pgTable('imprints', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  bundleDiscount: integer('bundle_discount').notNull().default(0)
})

export const genres = pgTable(
  'genres',
  {
    id: serial('id').notNull(),
    name: text('name').notNull()
  },
  table => [primaryKey({ columns: [table.id], name: 'genres_pkey' })]
)

export const books = pgTable('books', {
  id: serial('id').primaryKey(),
  isbn: text('isbn').notNull(),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
  revision: jsonb('revision').$type<[number, number]>().notNull(),
  published: boolean('published').notNull().default(false),
  sellable: boolean('sellable').notNull().default(false),
  order: integer('order'),
  internalNote: text('internal_note'),
  // A plain date, as a `Date` at midnight:
  releasedOn: date('released_on', { mode: 'date' }),
  documents: jsonb('documents').$type<any[]>().notNull().default([]),
  imprintId: integer('imprint_id').references(
    () => imprints.id
  ),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
})

// The texts on the covers of books, which count their versions:
export const blurbs = pgTable('blurbs', {
  id: serial('id').primaryKey(),
  text: text('text').notNull(),
  version: integer('version').default(0)
})

// The proofs of blurbs, whose columns have no defaults:
export const proofs = pgTable('proofs', {
  id: serial('id').primaryKey(),
  text: text('text').notNull(),
  revision: integer('revision').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull()
})

export const bookGenres = pgTable(
  'book_genres',
  {
    bookId: integer('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    genreId: integer('genre_id')
      .notNull()
      .references(() => genres.id, { onDelete: 'cascade' }),
    order: integer('order').notNull().default(0)
  },
  t => [uniqueIndex('book_genre_pair').on(t.bookId, t.genreId)]
)

export const editions = pgTable('editions', {
  id: serial('id').primaryKey(),
  bookId: integer('book_id')
    .notNull()
    .references(() => books.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  cover: jsonb('cover'),
  order: integer('order').notNull().default(0)
})

export const printings = pgTable('printings', {
  id: serial('id').primaryKey(),
  editionId: integer('edition_id')
    .notNull()
    .references(() => editions.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  pages: integer('pages').notNull().default(400),
  order: integer('order').notNull().default(0)
})

// The runs of the press, with columns of the types that the other tables
// don't have:
export const printRuns = pgTable('print_runs', {
  id: serial('id').primaryKey(),
  formats: text('formats').array().notNull(),
  finishes: text('finishes', { enum: ['matte', 'gloss'] }).array(),
  inkCodes: varchar('ink_codes', { length: 3 }).array(),
  // Drizzle types lists within lists as lists of the type of the column:
  sheets: integer('sheets').$type<number[]>().array().array(),
  plates: varchar('plates', { length: 3 }).array('[][]'),
  unitCost: numeric('unit_cost', { mode: 'number' }),
  printedOn: date('printed_on'),
  pressTime: time('press_time'),
  approvedAt: timestamp('approved_at', { mode: 'string', withTimezone: true }),
  batchUid: uuid('batch_uid')
})

export const addresses = pgTable('addresses', {
  id: serial('id').primaryKey(),
  customerId: integer('customer_id'),
  city: text('city').notNull(),
  country: text('country').notNull()
})

export const customers = pgTable('customers', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash')
})

export const orders = pgTable('orders', {
  id: serial('id').primaryKey(),
  orderNumber: text('order_number').notNull().unique(),
  // The order that this one follows up, by its number:
  previousOrderNumber: text('previous_order_number'),
  state: text('state').notNull().default('open'),
  total: integer('total').notNull().default(0),
  billingAddressId: integer('billing_address_id').references(
    () => addresses.id
  ),
  deliveryAddressId: integer('delivery_address_id').references(
    () => addresses.id
  ),
  // The book as it was when it was ordered:
  bookSnapshot: jsonb('book_snapshot'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
})

export const orderItems = pgTable('order_items', {
  id: serial('id').primaryKey(),
  orderId: integer('order_id')
    .notNull()
    .references(() => orders.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  price: integer('price').notNull(),
  order: integer('order').notNull().default(0)
})

// All tables of the demo, which the models and the adapter relate:
export const schema = {
  assets,
  imprints,
  genres,
  books,
  blurbs,
  proofs,
  bookGenres,
  editions,
  printings,
  printRuns,
  addresses,
  customers,
  orders,
  orderItems
}

export const ddl = `
CREATE TABLE assets (
  id SERIAL PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  storage TEXT NOT NULL,
  file JSONB NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE imprints (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  bundle_discount INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE genres (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL
);
CREATE TABLE books (
  id SERIAL PRIMARY KEY,
  isbn TEXT NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  revision JSONB NOT NULL,
  published BOOLEAN NOT NULL DEFAULT FALSE,
  sellable BOOLEAN NOT NULL DEFAULT FALSE,
  "order" INTEGER,
  internal_note TEXT,
  released_on DATE,
  documents JSONB NOT NULL DEFAULT '[]'::jsonb,
  imprint_id INTEGER REFERENCES imprints(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE blurbs (
  id SERIAL PRIMARY KEY,
  text TEXT NOT NULL,
  version INTEGER DEFAULT 0
);
CREATE TABLE proofs (
  id SERIAL PRIMARY KEY,
  text TEXT NOT NULL,
  revision INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE book_genres (
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  genre_id INTEGER NOT NULL REFERENCES genres(id) ON DELETE CASCADE,
  "order" INTEGER NOT NULL DEFAULT 0,
  UNIQUE(book_id, genre_id)
);
CREATE TABLE editions (
  id SERIAL PRIMARY KEY,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  cover JSONB,
  "order" INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE printings (
  id SERIAL PRIMARY KEY,
  edition_id INTEGER NOT NULL REFERENCES editions(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  pages INTEGER NOT NULL DEFAULT 400,
  "order" INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE print_runs (
  id SERIAL PRIMARY KEY,
  formats TEXT[] NOT NULL,
  finishes TEXT[],
  ink_codes VARCHAR(3)[],
  sheets INTEGER[][],
  plates VARCHAR(3)[][],
  unit_cost NUMERIC,
  printed_on DATE,
  press_time TIME,
  approved_at TIMESTAMPTZ,
  batch_uid UUID
);
CREATE TABLE addresses (
  id SERIAL PRIMARY KEY,
  customer_id INTEGER,
  city TEXT NOT NULL,
  country TEXT NOT NULL
);
CREATE TABLE customers (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT
);
CREATE TABLE orders (
  id SERIAL PRIMARY KEY,
  order_number TEXT NOT NULL UNIQUE,
  previous_order_number TEXT,
  state TEXT NOT NULL DEFAULT 'open',
  total INTEGER NOT NULL DEFAULT 0,
  billing_address_id INTEGER REFERENCES addresses(id),
  delivery_address_id INTEGER REFERENCES addresses(id),
  book_snapshot JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price INTEGER NOT NULL,
  "order" INTEGER NOT NULL DEFAULT 0
);
`

// --- Dito Drizzle Models ---

export const hookLog: string[] = []

const ordered = { orderBy: { order: 'asc', id: 'asc' } } as const

export const Imprint = defineModel({
  schema,
  table: 'imprints',
  properties: {
    bookCount: {
      sql: t => sql<number>`(select cast(count(*) as ${
        sql.raw(integerType)
      }) from ${books}
        where ${books.imprintId} = ${t.id})`
    }
  }
})

export const Genre = defineModel({
  schema,
  table: 'genres'
})

export const Blurb = defineModel({
  schema,
  table: 'blurbs',
  properties: {
    version: { version: true }
  }
})

export const Printing = defineModel({
  schema,
  table: 'printings',
  shapes: { ordered },
  properties: { name: { minLength: 1 } }
})

export const Edition = defineModel({
  schema,
  table: 'editions',
  relations: r => ({
    printings: r.many.printings({
      from: r.editions.id,
      to: r.printings.editionId
    })
  }),
  ownedRelations: ['printings'],
  shapes: { ordered: { ...ordered, with: { printings: 'ordered' } } },
  properties: { name: { minLength: 1 } },
  hooks: {
    'before:update'({ items }) {
      for (const item of items) {
        hookLog.push(`Edition:before:update:${item.id}`)
      }
    }
  }
})

export const Book = defineModel({
  schema,
  table: 'books',
  timestamps: true,
  assets: {
    'documents/*': { storage: 'documents' }
  },
  shapes: {
    internal: { properties: { id: true, name: true, internalNote: true } }
  },
  relations: r => ({
    imprint: r.one.imprints({
      from: r.books.imprintId,
      to: r.imprints.id
    }),
    editions: r.many.editions({
      from: r.books.id,
      to: r.editions.bookId
    }),
    genres: r.many.genres({
      from: r.books.id.through(r.bookGenres.bookId),
      to: r.genres.id.through(r.bookGenres.genreId)
    })
  }),
  ownedRelations: ['editions'],
  properties: {
    name: { minLength: 1 },
    // Hooks fill in missing slugs:
    slug: { pattern: '^[a-z0-9-]+$', required: false },
    revision: { tuple: [{ type: 'integer' }, { type: 'integer' }] },
    internalNote: { hidden: true },
    updatedAt: { version: true },
    documents: { items: { type: 'asset' } },
    editionCount: {
      sql: t => sql<number>`(select cast(count(*) as ${
        sql.raw(integerType)
      }) from ${editions}
        where ${editions.bookId} = ${t.id})`
    },
    fullName: {
      depends: ['name', 'revision'],
      get: row => `${row.name} ${row.revision.join('.')}`
    }
  },
  validate({ data, options }) {
    if (data.sellable && !data.published) {
      throw new Error('must be published to be sellable')
    }
    if (!options.graph) return
    if (data.sellable && (!data.editions || data.editions.length === 0)) {
      throw new Error('has no editions')
    }
  },
  hooks: {
    'before:insert'({ items }) {
      for (const item of items) {
        if (!item.slug && item.name) {
          item.slug = String(item.name)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
        }
        hookLog.push(`Book:before:insert:${item.slug}`)
      }
    },
    'after:delete'({ items }) {
      for (const item of items) {
        hookLog.push(`Book:after:delete:${item.id}`)
      }
    }
  }
})

export const Address = defineModel({
  schema,
  table: 'addresses',
  properties: {
    city: { minLength: 1 },
    country: { minLength: 2, maxLength: 2 }
  }
})

export const Customer = defineModel({
  schema,
  table: 'customers',
  properties: {
    passwordHash: { hidden: true }
  },
  relations: r => ({
    // The address holds the key (`addresses.customer_id -> customers.id`):
    address: r.one.addresses({
      from: r.customers.id,
      to: r.addresses.customerId
    })
  }),
  ownedRelations: ['address']
})

export const OrderItem = defineModel({
  schema,
  table: 'orderItems',
  shapes: { ordered }
})

export const Order = defineModel({
  schema,
  table: 'orders',
  timestamps: true,
  relations: r => ({
    // The order holds the keys of its addresses
    // (`orders.billing_address_id -> addresses.id`):
    billingAddress: r.one.addresses({
      from: r.orders.billingAddressId,
      to: r.addresses.id
    }),
    deliveryAddress: r.one.addresses({
      from: r.orders.deliveryAddressId,
      to: r.addresses.id
    }),
    orderItems: r.many.orderItems({
      from: r.orders.id,
      to: r.orderItems.orderId
    }),
    // Relations on the order number, not the id:
    previousOrder: r.one.orders({
      from: r.orders.previousOrderNumber,
      to: r.orders.orderNumber
    }),
    followUps: r.many.orders({
      from: r.orders.orderNumber,
      to: r.orders.previousOrderNumber
    })
  }),
  ownedRelations: ['billingAddress', 'deliveryAddress', 'orderItems'],
  properties: {
    itemCount: { depends: ['orderItems'], get: row => row.orderItems.length }
  },
  shapes: { ordered: { with: { orderItems: 'ordered' } } },
  hooks: {
    'before:update'({ items }) {
      for (const item of items) {
        hookLog.push(`Order:before:update:${item.id}`)
      }
    }
  }
})
