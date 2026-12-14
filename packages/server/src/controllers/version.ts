import { isDate, isNumber, isString } from '@ditojs/utils'
import { ResponseError } from '../errors/index.ts'
import type { Knex } from 'knex'
import type { Controller } from './Controller.ts'
import type ControllerAction from './ControllerAction.ts'
import type { Model, ModelClass } from '../models/Model.ts'
import type { QueryBuilder } from '../query/index.ts'
import type { Context, PlainObject } from '../types.ts'

// Models mark one property with `version: true`. Member actions that return
// such a model send its version in the `Dito-Record-Version` header, and saves
// that send it back fail with status 412 if the record's version differs. Only
// the version of the record that the request addresses counts. These saves
// read it with a lock until their transaction ends, and write the next version,
// also when they only change relations. The version is opaque to clients.
export const versionHeader = 'Dito-Record-Version'

export function formatVersion(value: unknown) {
  return JSON.stringify(value instanceof Date ? value.toISOString() : value)
}

// The version of a returned model. Read it when the model holds none, as when
// a scope leaves out the version property, or when an instance patch leaves
// the expression that counts it up. Then also put it on the model:
export async function getModelVersion(
  model: Model,
  transaction?: Knex.Transaction
) {
  const { constructor: modelClass } = model
  const name = modelClass.versionProperty
  const value = model[name]
  if (
    value === null ||
    isNumber(value) ||
    isString(value) ||
    isDate(value)
  ) {
    return formatVersion(value)
  }
  const record = await modelClass
    .query(transaction)
    .ignoreScope()
    .findById(model.$id())
    .select(name)
  if (!record) return null
  if (name in model) {
    model[name] = record[name]
  }
  return formatVersion(record[name])
}

// Read the version of the addressed record, with a lock for saves. Missing
// records respond with 404. The scopes of relations still apply, as they pick
// their members. The lock names the model's table, so that it leaves the pivot
// rows of relations alone:
async function readVersion(
  ctx: Context,
  controller: Controller,
  { lock = false } = {}
) {
  const { modelClass } = controller
  const name = modelClass.versionProperty
  const record = await controller.execute(
    ctx,
    (query: QueryBuilder, transaction?: Knex.Transaction) =>
      query
        .clearWithScope()
        .ignoreScope('default')
        .findById(ctx.memberId)
        .select(name)
        .throwIfNotFound()
        .modify(
          (query: QueryBuilder) => (
            lock &&
            transaction &&
            query.forUpdate(query.tableRefFor(modelClass))
          )
        )
  )
  return record[name]
}

// Fail with 412 if the version of the record differs from the one in the
// request, and return it:
export async function checkVersion(
  ctx: Context,
  controller: Controller
) {
  const version = await readVersion(ctx, controller, { lock: true })
  if (ctx.get(versionHeader) !== formatVersion(version)) {
    throw new ResponseError({
      message: (
        'The record changed since it was loaded. Copy your unsaved ' +
        'changes, then reload it.'
      ),
      status: 412
    })
  }
  return version
}

// The handler of `GET :id/record-version`, which controllers route next to
// member `get` for models with a version. Forms check through it whether saves
// would be refused, with the same read of the version as saves, but without
// the record:
export async function sendRecordVersion(this: ControllerAction, ctx: Context) {
  ctx.set(
    versionHeader,
    formatVersion(await readVersion(ctx, this.controller))
  )
  ctx.status = 204
}

// Checked saves write the next version, never one from the body, also when
// they only change relations. Other saves write it when the record changes:
export function addNextVersion(
  ctx: Context,
  modelClass: ModelClass,
  body: PlainObject
) {
  const name = modelClass.versionProperty
  return name && body && ctx.memberVersion !== undefined
    ? { ...body, [name]: modelClass.getNextVersion(ctx.memberVersion) }
    : body
}
