# Asking for input

Editors add books by their ISBN: the server looks up the book in a catalog and
creates it. The list of books needs an Import button that asks for the ISBN
and the number of copies in stock, sends them to the server and opens the new
book.

## Solution

On the server, an action of the controller validates its body and creates the
book:

```js
import { z } from 'zod'
import { defineAction } from '@ditojs/server'
import { defineModelController } from '@ditojs/objection'

export const books = defineModelController({
  model: Book,
  path: 'books',
  authorize: ['editor', 'admin'],
  actions: {
    'get': true,
    'post': true,
    'post import': defineAction({
      data: z.object({
        isbn: z.string().regex(/^97[89]\d{10}$/),
        stock: z.int().min(0).default(1)
      }),
      async handler({ database, data: { isbn, stock } }) {
        // `lookUpBook()` stands for your catalog's API:
        const { title, summary } = await lookUpBook(isbn)
        return Book.query(database).insertAndFetch({
          isbn,
          title,
          summary,
          stock
        })
      }
    }),
    // Opening the new book needs the record actions:
    'get :id': true,
    'patch :id': true,
    'delete :id': true
  }
})
```

In the admin, a button of the list shows the dialog:

```js
export const books = {
  type: 'view',
  field: {
    type: 'list',
    resource: 'books',
    form: bookForm,
    columns: ['title', 'isbn'],
    buttons: {
      import: {
        text: 'Import',
        async onClick(context) {
          const { showDialog, request, navigate } = context
          // Let the button take clicks again while the dialog is open:
          context.isRunning = false
          const data = await showDialog({
            fields: {
              isbn: { type: 'text', label: 'ISBN' },
              stock: { type: 'integer', minimum: 0 }
            },
            buttons: {
              cancel: {},
              import: { type: 'submit', text: 'Import' }
            },
            data: { stock: 1 },
            settings: { label: 'Import Book' }
          })
          if (data) {
            const book = await request({
              method: 'post',
              resource: 'import',
              data
            })
            await navigate(`/books/${book.id}`)
          }
        }
      }
    }
  }
}
```

## Why

`showDialog()` resolves to the dialog's data when its `submit` button is
clicked, and to `undefined` when it's cancelled. `request()` resolves
`resource` relative to the list's resource, here `POST books/import`, whose
`data` schema validates the body before the handler receives it: invalid input
responds with status 400 and its errors, which rejects the request and shows
as an error notification. The dialog itself doesn't validate on submit, so the
server's `data` schema is where the input is checked.

On `isRunning`, see
[Buttons that wait for a dialog](../guide/admin/buttons.md#buttons-that-wait-for-a-dialog).

See also: [Dialogs](../guide/admin/dialogs.md),
[`showDialog()`](../api/admin/context.md#showdialog),
[Parameters](../guide/server/controllers.md#parameters).
