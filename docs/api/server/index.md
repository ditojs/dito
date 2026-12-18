# @ditojs/app

```js
import { Application } from '@ditojs/app'
import { Model } from '@ditojs/objection'
```

The application of a Dito.js server, with
[Objection.js](https://vincit.github.io/objection.js/) models, services, file
storages and JSON schema validation. The package has one entry point,
`@ditojs/app`, with its TypeScript types; deep imports aren't supported.

Everything not listed here is internal. Members marked _Hook_ are meant to be
overridden in subclasses; _Hook, call `super`_ means that overrides have to
call the inherited method. The [server guide](../../guide/server/index.md)
explains the concepts; these pages list the members.

## Server packages

`@ditojs/app` is one of the four packages of the server:

| Package             | Description                                                                                                    |
| ------------------- | -------------------------------------------------------------------------------------------------------------- |
| `@ditojs/app`       | The application, models, queries, validation, services and storages, listed on this page.                      |
| `@ditojs/server`    | Controllers, actions and the HTTP server, on [Hono](https://hono.dev/), see [Controllers](controllers.md).     |
| `@ditojs/objection` | Model controllers, uploads and the adapter for the models of `@ditojs/app`, see [Controllers](controllers.md). |
| `@ditojs/auth`      | Users, sessions and logins, see [Auth](auth.md).                                                               |

## Pages

- [Application](application.md): the application, its configuration and
  lifecycle, and the `dito` command.
- [Model](model.md): model definitions, static and instance members, and
  the mixins for timestamps, users, sessions and asset records.
- [QueryBuilder](query-builder.md): scopes, filters, `find()`, graphs.
- [Controllers](controllers.md): the API of `@ditojs/server` and
  `@ditojs/objection`.
- [Auth](auth.md): the API of `@ditojs/auth`.
- [Service](service.md): application services.
- [Storage](storage.md): file storages and asset files.
- [Validator](validator.md): schemas, keywords, formats and types.
- [Errors](errors.md): the errors of `@ditojs/app`.

## Classes

| Export                                                       | Description                             |
| ------------------------------------------------------------ | --------------------------------------- |
| [`Application`](application.md)                              | The application and its configuration.  |
| [`useApp()`](application.md#useapp)                          | Returns the application of the process. |
| [`Model`](model.md)                                          | The base class of models.               |
| [`QueryBuilder`](query-builder.md)                           | The query builder of models.            |
| [`Service`](service.md)                                      | The base class of services.             |
| [`Storage`](storage.md), [`AssetFile`](storage.md#assetfile) | File storages and their files.          |
| [`Validator`](validator.md)                                  | The JSON schema validator.              |

## Mixins and models

| Export                                                              | Description                        |
| ------------------------------------------------------------------- | ---------------------------------- |
| [`TimestampedMixin`, `TimestampedModel`](model.md#timestampedmixin) | `createdAt` and `updatedAt`.       |
| [`UserMixin`, `UserModel`](model.md#usermixin)                      | Users that log in with a password. |
| [`SessionMixin`, `SessionModel`](model.md#sessionmixin)             | Session storage.                   |
| [`CredentialMixin`, `CredentialModel`](model.md#credentialmixin)    | The passkeys and TOTP of users.    |
| [`AssetMixin`, `AssetModel`](model.md#assetmixin)                   | Asset records.                     |

## Registries and schema

| Export                                                                        | Description                                                     |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------- |
| [`QueryParameters`](query-builder.md#queryparameters)                         | Handlers of the query parameters of `find()`.                   |
| [`QueryFilters`](query-builder.md#queryfilters)                               | Filter types for model filters.                                 |
| [`keywords`, `formats`, `types`](validator.md)                                | The built-in schema keywords, formats and types.                |
| [`convertSchema()`](validator.md#convertschema)                               | Converts a Dito.js schema to a JSON schema.                     |
| [`convertRelations()`, `convertRelation()`](model.md#relation-helpers)        | Convert relation definitions to Objection.js relation mappings. |
| [`getRelationClass()`, `isThroughRelationClass()`](model.md#relation-helpers) | Map relation type names to Objection.js relation classes.       |
| [`addRelationSchemas()`](model.md#relation-helpers)                           | Adds the schemas of a model's relations to its properties.      |

## Command line

The [`dito` command](application.md#cli) runs migrations and seeds, creates
migrations from models, and starts an interactive console.

## Errors

[`ResponseError`](errors.md) and its subclasses `AssetError`,
`AuthenticationError`, `AuthorizationError`, `DatabaseError`, `GraphError`,
`ModelError`, `NotFoundError`, `NotImplementedError`, `QueryBuilderError`,
`RelationError` and `ValidationError`.

## Types

Main TypeScript types, besides the classes above:

| Type                                                                                                                                                        | Description                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `ApplicationConfig`                                                                                                                                         | [Configuration](application.md#applicationconfig).                                      |
| `ApplicationServices`, `ApplicationStorages`                                                                                                                | Interfaces to augment for typed `app.services` and `app.storages`.                      |
| `ModelProperty`, `ModelProperties`, `ModelRelation`, `ModelRelations`, `ModelScope(s)`, `ModelFilter(s)`, `ModelModifier(s)`, `ModelHooks`, `ModelAsset(s)` | [Model definitions](model.md#definitions).                                              |
| `QueryFilterTypes`                                                                                                                                          | Interface to augment with custom filter types.                                          |
| `GraphWriteOptions`, `QueryParameterOptions`                                                                                                                | [Query builder](query-builder.md) options.                                              |
| `StorageConfig`, `DiskStorageConfig`, `S3StorageConfig`                                                                                                     | [Storage](storage.md) configurations.                                                   |
| `Schema`, `ParameterSchema`, `Keyword`, `Format`                                                                                                            | [Schemas](validator.md).                                                                |
| `Id`, `Page`, `SerializedModel`                                                                                                                             | Ids, `range` results, and the JSON of models.                                           |
| `FromModel`                                                                                                                                                 | [Instance types derived from definitions](../../guide/server/models.md#deriving-types). |
