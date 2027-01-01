# Storages and assets

> The models on this page are those of `@ditojs/objection`. For apps on Drizzle,
> see
> [Uploads and Assets](../../../packages/drizzle/README.md#uploads-and-assets).

Dito.js stores uploaded files, e.g. book covers or sample pages, in
storages, and keeps track of them in the models that use them:

- A **storage** keeps files, on disk or in Amazon S3.
- An **asset property** of a model holds file objects that describe stored
  files.
- **Upload actions** of controllers receive files and store them.
- An **asset model** records every file, counts its references, and removes
  files that are no longer used.

## Storages

Storages are configured in `config.storages`, keyed by name:

```js
// config/index.js
export default {
  storages: {
    covers: {
      type: 'disk',
      path: 'storage/covers',
      url: 'https://bookshop.example.com/covers/'
    },
    samplePages: {
      type: 'disk',
      path: 'storage/sample-pages',
      url: 'https://bookshop.example.com/sample-pages/'
    }
  }
}
```

`url` is the absolute URL at which the files are public, ending in `/`.
Storages with `url` are public: each time a file is read, it gets a `url` built
from the storage's `url`. The `url` isn't stored, so changing a storage's `url`
needs no change of the data. Storages without `url`, or with `public: false`,
are private, e.g. private S3 buckets: their files have no `url`, and the admin
downloads them from the upload schema's
[`downloadUrl`](../../api/admin/schemas.md#upload). `path` is the folder of a disk storage,
relative to the app's `basePath`. The
[`StorageConfig`](../../api/server/storage.md#storageconfig) lists all
options.

To keep the sample pages in Amazon S3 instead, give the storage the bucket,
and the configuration of the S3 client in `s3`. S3 storages need
[optional peer dependencies](../../api/server/storage.md):

```js
samplePages: {
  type: 's3',
  bucket: 'bookshop-sample-pages',
  acl: 'public-read',
  url: 'https://bookshop.example.com/sample-pages/',
  s3: {
    region: 'eu-central-1',
    credentials: {
      accessKeyId: process.env.S3_KEY,
      secretAccessKey: process.env.S3_SECRET
    }
  }
}
```

Dito.js doesn't serve the files of disk storages. Serve them with Hono
middleware at the storage's `url`, e.g. with `serveStatic()` of
`@hono/node-server`, in the app of `createHono()`:

```js
import { serveStatic } from '@hono/node-server/serve-static'

const hono = createHono()
hono.use(
  '/covers/*',
  serveStatic({
    root: 'storage/covers',
    rewriteRequestPath: path => path.slice('/covers'.length),
    onFound: (path, c) => {
      c.header('Content-Security-Policy', 'sandbox')
    }
  })
)
```

With `Content-Security-Policy: sandbox`, browsers run no scripts in uploaded
files that are opened directly, e.g. HTML or SVG files. It is safer still to
serve uploads from a separate origin that users don't log in to, such as
`https://bookshop-files.example`.

`app.getStorage(name)` returns a storage. The
[`Storage` API](../../api/server/storage.md) lists its methods, e.g.
`readFile()` and `listKeys()`.

## File objects

Files are described by plain objects, stored as JSON in the models:

```json
{
  "key": "3f2a9c1e-6d0b-4c47-9b51-0a8d5e3c7f21.jpg",
  "name": "emma-cover.jpg",
  "type": "image/jpeg",
  "size": 48213,
  "url": "https://bookshop.example.com/covers/3/f/3f2a9c1e-….jpg",
  "width": 800,
  "height": 1200,
  "profile": "rgb"
}
```

`key` is the file's unique name in the storage, `name` its original name.
`url` is only there in public storages, and is added on each read rather than
stored. `width` and `height` are only there for images and videos of assets
with `readDimensions`. `profile` is only there for JPEG and PNG images that
embed an ICC profile, of assets with `readColorProfile`: it is the color space of
that profile, e.g. `'gray'`, `'rgb'` or `'cmyk'`, which tells apps how image
services will treat the file. An image without a profile has none, whatever
its colors are.

Uploads read these attributes, and so do writes that import, copy, create or
replace the files of these assets. For files that are already stored,
[`storage.readFileAttributes()`](../../api/server/storage.md#readfileattributes)
reads them.

## Asset properties

The static `assets` field of a model names the properties that hold files, and
the storage of each. The built-in `asset` type validates file objects:

```js
import { Model } from '@ditojs/objection'

export class Book extends Model {
  static properties = {
    title: { type: 'string', required: true },
    cover: { type: 'asset', nullable: true },
    samplePages: { type: 'array', items: { type: 'asset' }, default: [] }
  }

  static assets = {
    cover: { storage: 'covers', readDimensions: true },
    samplePages: { storage: 'samplePages' }
  }
}
```

The keys are data paths, so files can also sit deeper in JSON properties, with
`*` for any key or index and `**` for any number of levels:
`'extras/*/file'`, `'**/image'`. Files in related models belong in the
`assets` of the related model.

When a model is saved, Dito.js compares its files with the stored ones: it
adds the new files, counts their references, and releases the files that were
replaced or removed.

## Uploads

Model controllers route the upload actions of their model's `assets` with
`uploads: true` (or an object using the same keys as the model's `assets`,
including wildcards, mapped to `true` or overrides of `maxSize`, `extensions`,
`maxFiles` and `authorize`). Controllers without a model use `defineUploads()`
of `@ditojs/objection` in `mixins`:

```js
import { defineModelController } from '@ditojs/objection'
import { Book } from '../models/index.js'

export const books = defineModelController({
  model: Book,
  path: 'books',
  authorize: 'editor',
  uploads: true,
  actions: {
    'get': true,
    'post': true,
    'get :id': true,
    'patch :id': true
  }
})
```

This adds `POST /api/books/upload/cover` and
`POST /api/books/upload/sample-pages` (hyphenated by `createApi()` by default).
They take multipart form data, with the files in fields named like the data path, and
respond with an array of file objects. The client puts these into the model's
data and saves it. The admin's `upload` type does all of this, see the
[admin guide](../admin/fields.md).

The `accept`, `extensions` and `maxSize` of the admin's `upload` type only
apply in the browser. On the server, the `maxSize` and `extensions` of the
model's asset limit the files, see
[`static assets`](../../api/server/model.md#static-assets). Without them, files
of any size and type are stored:

```js
static assets = {
  cover: {
    storage: 'covers',
    maxSize: '10MB',
    extensions: ['jpg', 'png', 'webp']
  }
}
```

Uploads can have their own `authorize` and limits, and any controller can
have them, see [Controllers](controllers.md#uploads).

### Signatures

Upload responses and the file objects that models send to clients carry a
`signature`, made with the first of `config.app.keys`. When files come back in
the data of a request, the signature proves that they came from this server
with their key and metadata unchanged; files without a valid signature are
rejected with an [`AssetError`](errors.md). The signature isn't stored.

Signatures aren't bound to a user or a record: whoever receives a file object
with its signature can attach that file to other records, in the fields that
[its storage allows](#files-of-other-storages). Only send private files to users
who may read them.

Configure `app.keys`: without them, a random key is used, and signatures
don't survive restarts of the process. Empty strings are refused.

## The asset model

The asset model records every stored file: its `key`, its `file` object, its
`storage`, and `count`, the number of references to it. It is the model named
`Asset`, made with `AssetMixin`:

```js
import { AssetMixin, Model } from '@ditojs/objection'

export class Asset extends AssetMixin(Model) {}
```

Register it with the other models, and create its table with a
[migration](database.md#creating-migrations-from-models):

```sh
pnpm db:create_migration create_assets Asset
```

Without an asset model, files are still stored and verified, but not counted
or removed, and files can't be added from code or imported.

### Cleanup

Files that no model references anymore are removed, along with their records,
once they haven't changed for `assets.deleteUnusedAfter` of the
[adapter](../../api/server/adapter.md#options). Files that were uploaded but
never saved in a model are removed after `assets.deleteUnsavedAfter`. Both
default to 24 hours, and `false` keeps the files. Durations are milliseconds or
strings like `'2h'` or `'1 day'`.

These are minimum ages: the adapter checks for such files with
[`adapter.deleteExpiredRecords()`](../../api/server/adapter.md#deleteexpiredrecords),
every `deleteExpiredRecordsEvery` (one hour by default), and removes
them at the first run after them. Before removing a file, it checks that no
data references it anymore, as writes that skip the model hooks, e.g. of
scripts and seeds, don't count the references they add. To remove unused
files right away, e.g. from an admin action, call
`adapter.releaseUnusedAssets({ olderThan: 0 })`. `pnpm db:recount_assets`
sets the counts to the references in the data again.

Files that a storage holds without an asset record and without a reference,
e.g. of uploads from before the asset model, are orphaned.
`pnpm db:find_orphaned_files` lists the ones older than a day, and removes
them with `--remove`. It only counts files with the keys that Dito.js
generates, but also those of other apps that share the storage's folder or
bucket, so check the list before removing.
See
[`adapter.findOrphanedFiles()`](../../api/server/adapter.md#findorphanedfiles).

## Adding files in code

`AssetFile.create()` creates a file from data, which is stored when the model
is saved:

```js
import { AssetFile } from '@ditojs/app'

const cover = AssetFile.create({
  name: 'emma-cover.jpg',
  data: await fs.readFile('covers/emma.jpg')
})
await book.$patch({ cover })
```

`data` can be a `Buffer`, a string or a data URI. This needs the asset model.

When a transaction rolls back with an error, the files that were stored or
imported in it are removed again. Rollbacks without an error keep them in the
storage. Failed writes outside of transactions keep them too, with counts that
`pnpm db:recount_assets` corrects.

### Importing files

File objects with a `url` and a key that has no asset record yet, e.g. files
copied from another server, are imported: Dito.js downloads them from their
`url` and stores them. As such files carry no valid signature, only URLs that
match the storage's `allowedImports` are accepted, and only keys in the format
that Dito.js generates: letters, digits, `_` and `-`, with an optional file
extension, like the UUIDs that Dito.js uses:

```js
covers: {
  type: 'disk',
  path: 'storage/covers',
  url: 'https://bookshop.example.com/covers/',
  allowedImports: ['https://staging.bookshop.example.com/covers/**']
}
```

`file://` URLs import local files, e.g. `'file:///data/covers/**'`.
Importing needs the asset model.

A `maxSize` in the model's asset settings limits the size of uploaded,
imported and copied files, e.g.
`cover: { storage: 'covers', maxSize: '10MB' }`, see
[`static assets`](../../api/server/model.md#static-assets).

### Files of other storages

Files of public storages can be saved in fields of other storages, e.g. when they
are pasted from another upload field in the admin. They are copied to the
field's storage under a new key.

Files of private storages stay in their storage: saving one in a field of another
storage answers 400 with an [`AssetError`](errors.md). To copy one on purpose,
create a new file from its data in server code:

```js
const { name, type } = book.contract
const data = await app.getStorage('contracts').readFile(book.contract)
await book.$patch({ flyer: AssetFile.create({ name, type, data }) })
```

## Custom storages

Storages for other backends extend `Storage` and register themselves for a
`type`. The [`Storage` API](../../api/server/storage.md#custom-storages)
describes the methods to implement.
