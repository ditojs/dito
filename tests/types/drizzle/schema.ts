import {
  boolean,
  integer,
  pgTable,
  serial,
  text,
  timestamp
} from 'drizzle-orm/pg-core'

export const books = pgTable('books', {
  id: serial().primaryKey(),
  name: text().notNull(),
  secret: text(),
  createdAt: timestamp().notNull().defaultNow()
})

export const editions = pgTable('editions', {
  id: serial().primaryKey(),
  bookId: integer().notNull(),
  name: text().notNull(),
  isSold: boolean().notNull()
})

export const articles = pgTable('articles', {
  id: serial().primaryKey(),
  previousId: integer(),
  bookId: integer(),
  title: text().notNull()
})

export const genres = pgTable('genres', {
  id: serial().primaryKey(),
  name: text().notNull()
})

export const bookGenres = pgTable('book_genres', {
  bookId: integer().notNull(),
  genreId: integer().notNull(),
  isMain: boolean().notNull()
})
