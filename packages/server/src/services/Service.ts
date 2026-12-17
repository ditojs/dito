import { camelize, hyphenate } from '@ditojs/utils'
import type { Class } from 'type-fest'
import type { Application } from '../app/Application.ts'

export type Services = Record<string, Class<Service> | Service>

export class Service<$Config extends object = Record<string, unknown>> {
  declare app: Application
  declare name: string
  declare config: $Config | null

  isInitialized = false
  #loggerName: string

  // The application passes no `config` and calls `configure()` once the
  // instance exists, as subclasses can override `name` in class fields:
  constructor(
    app: Application,
    name?: string,
    config: $Config | null = null
  ) {
    this.app = app
    this.name = camelize(
      (name || this.constructor.name).match(/^(.*?)(?:Service|)$/)![1]
    )
    this.#loggerName = hyphenate(this.name)
    this.config = config
  }

  // Internal, called by the application. Apps override the hooks below, which
  // stay empty, so overrides never need to call super.
  configure(config: $Config) {
    this.config = config
  }

  // @overridable
  async initialize() {}

  // @overridable
  async start() {}

  // @overridable
  async stop() {}

  get logger() {
    return this.app.logger.child({ name: this.#loggerName })
  }
}
