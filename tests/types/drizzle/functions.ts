import type { RecordOf } from '@ditojs/drizzle'
import type { Book } from './models.ts'

export function renameBook(book: RecordOf<typeof Book, 'back'>) {
  return book.editions.map(({ id, isSold }) => [id.toFixed(), isSold === true])
}

export function getBookId(book: RecordOf<typeof Book, 'tiny'>) {
  return book.id
}

export function getEditionIds(
  book: RecordOf<
    typeof Book,
    { with: { editions: { properties: { id: true } } } }
  >
) {
  return book.editions.map(({ id }) => id)
}

export function getTime(book: RecordOf<typeof Book>) {
  return book.createdAt.getTime()
}
