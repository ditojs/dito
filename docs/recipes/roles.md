# Roles

The shop's staff have roles: editors work on books, sales staff on orders, and
only admins may delete books. Each user should see the views and buttons of
their roles, and the server has to enforce the same rules.

## Solution

On the server, users store their roles, and controllers authorize by them:

```js
import { Model, UserMixin } from '@ditojs/objection'
import { defineModelController } from '@ditojs/objection'

// `UserMixin` adds `password`, `hash` and `lastLogin`:
export class User extends UserMixin(Model) {
  static properties = {
    username: { type: 'string', required: true },
    roles: {
      type: 'array',
      items: { type: 'string', enum: ['editor', 'sales', 'admin'] },
      default: []
    }
  }
}

export const books = defineModelController({
  model: Book,
  path: 'books',
  // For all actions without their own setting:
  authorize: ['editor', 'admin'],
  actions: {
    'get': true,
    'post': true,
    'get :id': true,
    'patch :id': true,
    'delete :id': { authorize: 'admin' }
  }
})

export const orders = defineModelController({
  model: Order,
  path: 'orders',
  authorize: ['sales', 'admin'],
  actions: {
    'get': true,
    'post': true,
    'get :id': true,
    'patch :id': true
  }
})
```

In the admin, `context.user` is the logged-in user, with its roles:

```js
export const books = {
  type: 'view',
  if: ({ user }) => user.hasRole('editor', 'admin'),
  field: {
    type: 'list',
    resource: 'books',
    form: bookForm,
    creatable: true,
    editable: true,
    deletable: ({ user }) => user.hasRole('admin')
  }
}

export const orders = {
  type: 'view',
  if: ({ user }) => user.hasRole('sales', 'admin'),
  field: { type: 'list', resource: 'orders', form: orderForm }
}
```

## Why

A string in `authorize` names a role, which the server looks up in the `roles`
of the user; an array authorizes any of its roles, and an action can have an
`authorize` of its own. The admin's `user.hasRole()` reads the same
`roles` array of the session's user, so the admin only shows what the server
allows. A view's `if` also blocks opening it by its URL, but the admin's checks
are for the interface only: the server's `authorize` settings protect the
data. `createAdmin()` itself needs to let all of them in, with
`authorize: ['editor', 'sales', 'admin']`.

See also: [Authorization](../guide/server/controllers.md#authorization),
[`UserMixin`](../api/server/model.md#usermixin),
[`user`](../api/admin/context.md#user),
[Controllers](../guide/server/controllers.md).
