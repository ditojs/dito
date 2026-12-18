# Ordering by drag

Editors decide the order of a book's chapters, and the order in which the
genres appear in the shop's menu. Both lists should be reordered by dragging,
and the order stored in a `position` column.

## Chapters inside the book

The chapters are part of the book's data and saved with it, see
[Editing a graph](./edit-graph.md). The list numbers them by their position:

```js
chapters: {
  type: 'list',
  orderKey: 'position',
  draggable: true,
  creatable: true,
  deletable: true,
  itemLabel: 'title',
  fields: {
    title: { type: 'text' }
  }
}
```

On the server, the relation loads them in that order:

```js
export class Chapter extends Model {
  static properties = {
    title: { type: 'string' },
    position: { type: 'integer', nullable: true }
  }

  static scopes = {
    ordered: query => query.orderBy('position')
  }
}

// In `Book.relations`:
chapters: {
  relation: 'hasMany',
  from: 'Book.id',
  to: 'Chapter.bookId',
  owner: true,
  scope: 'ordered'
}
```

## A list with its own resource

The genres are loaded from their own resource. A button below the list sends
the new order to a custom action:

```js
export const genres = {
  type: 'view',
  field: {
    type: 'list',
    resource: 'genres',
    form: genreForm,
    columns: ['name'],
    orderKey: 'position',
    draggable: true,
    buttons: {
      saveOrder: {
        text: 'Save Order',
        resource: {
          path: 'order',
          method: 'post',
          data: ({ item: genres }) =>
            genres.map(({ id, position }) => ({ id, position }))
        },
        onSuccess({ notify }) {
          notify({ type: 'success', text: 'The order was saved.' })
        }
      }
    }
  }
}
```

On the server, the `default` scope of `Genre` loads the genres in their order,
and an action of the controller stores it:

```js
import { z } from 'zod'
import { Model } from '@ditojs/objection'
import { defineAction } from '@ditojs/server'
import { defineModelController } from '@ditojs/objection'

export class Genre extends Model {
  static properties = {
    name: { type: 'string', required: true },
    position: { type: 'integer', nullable: true }
  }

  static scopes = {
    default: query => query.orderBy('position')
  }
}

export const genres = defineModelController({
  model: Genre,
  path: 'genres',
  authorize: ['editor', 'admin'],
  actions: {
    'get': true,
    'post': true,
    'post order': defineAction({
      body: z.array(z.object({ id: z.int(), position: z.int() })),
      handler: ({ database, body }) => Genre.query(database).patchGraph(body)
    }),
    'get :id': true,
    'patch :id': true,
    'delete :id': true
  }
})
```

## Why

With `orderKey`, the list numbers its items when they're loaded, added,
removed or moved, so the order is part of the data. Inside a form, that data is
saved with the form. A list with its own `resource` doesn't save its items, so
a button submits its `resource.data` instead, relative to the list's resource:
here `POST genres/order`, which patches the positions. In a view with a
single list, the list's buttons receive the list's data as their `item`.

See also: [Source options](../api/admin/schemas.md#source-options),
[`button`](../api/admin/schemas.md#button-submit),
[Parameters](../guide/server/controllers.md#parameters).
