/// <reference path="./modules.d.ts" />
import type { DefaultContext, ParameterizedContext } from 'koa'
import type { Knex } from 'knex'
import type { Logger } from 'pino'
import type { Application } from './app/Application.ts'
import type { Controller } from './controllers/Controller.ts'
import type ControllerAction from './controllers/ControllerAction.ts'
import type { Model } from './models/Model.ts'

// Data, options and configs, as plain objects of any shape:
export type PlainObject = Record<string, any>

// Schemas, as plain objects of any shape:
export type SchemaObject = Record<string, any>

export type OrArrayOf<T> = T | T[]

export type OrPromiseOf<T> = T | Promise<T>

export interface LoginOptions {
  session?: boolean
  [key: string]: unknown
}

// The Koa context, with the properties that dito's middleware adds:
export type Context = ParameterizedContext<
  { user?: Model | null; [key: string]: unknown },
  DefaultContext & {
    app: Application
    // The data that clients send, of any shape:
    request: { body: any }
    // koa-session's sessions, which hold data of any shape, and are cleared
    // by setting `null`:
    get session(): PlainObject
    set session(session: PlainObject | null)
    route: Record<string, any>
    params: Record<string, string>
    controller?: Controller
    action?: ControllerAction
    transaction?: Knex.Transaction
    logger: Logger | null
    memberId?: unknown
    // Versions are integers or timestamps, see `checkVersion()`:
    memberVersion?: number | Date | null
    filteredQuery?: PlainObject
    mountPath?: string
    login(user: Model, options?: LoginOptions): Promise<void>
    logout(options?: Record<string, unknown>): Promise<void>
    isAuthenticated(): boolean
    isUnauthenticated(): boolean
    extend<T extends object>(object: T): Context & T
  }
>

export type Next = () => Promise<unknown>
