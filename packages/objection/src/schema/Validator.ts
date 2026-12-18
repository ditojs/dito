import * as objection from 'objection'
import { Ajv2020 as Ajv } from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import {
  isArray,
  isObject,
  isFunction,
  clone,
  isAsync,
  isPromise,
  normalizeDataPath
} from '@ditojs/utils'
import { keywords as schemaKeywords } from '@ditojs/schema'
import { formatJson } from '../utils/json.ts'
import {
  keywords as defaultKeywords,
  formats as defaultFormats,
  types as defaultTypes,
  convertSchema
} from '../schema/index.ts'
import type {
  CodeKeywordDefinition,
  ErrorObject,
  FormatDefinition,
  FuncKeywordDefinition,
  MacroKeywordDefinition,
  Options as AjvOptions
} from 'ajv'
import type { SetOptional } from 'type-fest'
import type { ObjectionAdapter } from '../ObjectionAdapter.ts'
import type { Model, ModelOptions } from '../models/Model.ts'
import type { PlainObject, SchemaObject, OrPromiseOf } from '../types.ts'

export type Keyword = (
  | SetOptional<MacroKeywordDefinition, 'keyword'>
  | SetOptional<CodeKeywordDefinition, 'keyword'>
  | SetOptional<FuncKeywordDefinition, 'keyword'>
) & {
  /** Custom error message shown when validation fails. */
  message?: string
  /** When true, validation errors for this keyword are suppressed. */
  silent?: boolean
}

export type Format = FormatDefinition<string> & {
  /** Custom error message shown when validation fails. */
  message?: string
  /** When true, validation errors for this format are suppressed. */
  silent?: boolean
}

// Ajv's options, and dito's additions:
export type ValidatorOptions = AjvOptions & {
  async?: boolean
  patch?: boolean
  throw?: boolean
}

// Validates data, with `this` passed as context to Ajv, see `passContext`:
type CompiledValidator = {
  (this: unknown, data: unknown): OrPromiseOf<boolean>
  errors?: ErrorObject[] | null
}

// Errors as Ajv reports them, as parameter coercion reports them without
// `schemaPath`, and as dito did before Ajv 8, see `parseErrors()`:
type ValidationErrorObject = Omit<ErrorObject, 'schemaPath'> & {
  schemaPath?: string
  dataPath?: string
}

type ValidatorArgs = Omit<objection.ValidatorArgs, 'model' | 'options'> & {
  model: Model
  options: ModelOptions
}

// Dito.js does not rely on objection.AjvValidator but instead implements its
// own validator instance that is shared across the whole app and handles schema
// compilation and caching differently:
// It relies on Ajv's addSchema() / getSchema() pattern in conjunction with the
// `schemaId: '$id'` option, and each schema is assigned an $id based on the
// model class name. That way, schemas can reference each other, and they can
// easily validate nested structures.

export class Validator extends objection.Validator {
  declare adapter: ObjectionAdapter
  declare options: ValidatorOptions
  declare keywords: Record<string, PlainObject>
  declare formats: Record<string, FormatDefinition<string> & PlainObject>
  declare types: Record<string, SchemaObject>
  declare schemas: SchemaObject[]
  declare ajvCache: Record<string, { ajv: Ajv; options: ValidatorOptions }>

  constructor({
    options,
    keywords,
    formats,
    types
  }: {
    options?: ValidatorOptions
    keywords?: Record<string, Keyword>
    formats?: Record<string, Format>
    types?: Record<string, SchemaObject>
  } = {}) {
    super()

    this.options = {
      ...defaultOptions,
      ...options
    }
    this.keywords = {
      ...defaultKeywords,
      ...keywords
    }
    this.formats = {
      ...defaultFormats,
      ...formats
    }
    this.types = {
      ...defaultTypes,
      ...types
    }

    this.schemas = []

    // Dictionary to hold all created Ajv instances, using the stringified
    // options with which they were created as their keys.
    this.ajvCache = Object.create(null)
  }

  createAjv(options: ValidatorOptions) {
    // Split options into native Ajv options and our additions (async, patch):
    const { async, patch, ...opts } = options
    const ajv = new Ajv({
      ...this.options,
      ...opts,
      // Patch-validators don't use default values:
      ...(patch && { useDefaults: false })
    })
    addFormats(ajv, { mode: 'full' })

    const addSchemas = <T>(
      schemas: Record<string, T>,
      callback: (name: string, schema: T) => void
    ) => {
      for (const [name, schema] of Object.entries(schemas)) {
        if (schema) {
          callback(getAjvName(name), schema)
        }
      }
    }

    addSchemas(this.keywords, (keyword, schema) =>
      ajv.addKeyword({
        keyword,
        ...schema
      })
    )
    addSchemas(this.formats, (format, schema) =>
      ajv.addFormat(format, {
        ...schema
      })
    )

    addSchemas(this.types, (type, schema) => {
      ajv.addSchema({
        $id: type,
        ...this.processSchema(convertSchema(schema), options)
      })
    })

    // Also add all model schemas that were already compiled so far.
    for (const schema of this.schemas) {
      ajv.addSchema(this.processSchema(schema, options))
    }

    return ajv
  }

  getAjv(options: ValidatorOptions = {}) {
    // Cache Ajv instances by keys that represent their options. For improved
    // matching, convert options to a version with all default values missing:
    const filteredOptions = Object.fromEntries(
      Object.entries(options).filter(
        ([key, value]) => (
          key in validatorOptions &&
          value !== validatorOptions[key as keyof typeof validatorOptions]
        )
      )
    )
    const cacheKey = formatJson(filteredOptions, false)
    const { ajv } = (this.ajvCache[cacheKey] ??= {
      ajv: this.createAjv(filteredOptions),
      options: filteredOptions
    })
    return ajv
  }

  compile(
    jsonSchema: SchemaObject,
    options: ValidatorOptions = {}
  ): CompiledValidator {
    const ajv = this.getAjv(options)
    const validator = ajv.compile(this.processSchema(jsonSchema, options))
    // Assume `options.throw = true` as the default.
    const dontThrow = options.throw === false
    return options.async
      ? // For async:
        dontThrow
        ? async function validate(this: unknown, data: unknown) {
            // Emulate `options.throw == false` behavior for async validation:
            // Return `true` or `false`, and store errors on `validate.errors`
            // if validation failed.
            let result
            try {
              // Use `call()` to pass `this` as context to Ajv, see passContext:
              result = await validator.call(this, data)
            } catch (error: any) {
              // Ajv throws its `ValidationError`, and validators anything:
              if (error.errors) {
                ;(validate as CompiledValidator).errors = error.errors
                result = false
              } else {
                throw error
              }
            }
            return result
          }
        : validator // The default for async is to throw.
      : // For sync:
        dontThrow
        ? validator // The default for sync is to not throw.
        : function (this: unknown, data: unknown) {
            // Emulate `options.throw == true` behavior for sync validation:
            // Return `true` if successful, throw `Ajv.ValidationError`
            // otherwise. Use `call()` to pass `this` as context to Ajv,
            // see `passContext`:
            const result = validator.call(this, data)
            if (!result) {
              // Ajv sets the errors when the validation fails:
              throw new Ajv.ValidationError(validator.errors!)
            }
            return result
          }
  }

  getKeyword(keyword: string) {
    return getDefinitionByAjvName(this.keywords, keyword)
  }

  getFormat(format: string) {
    return getDefinitionByAjvName(this.formats, format)
  }

  addSchema(jsonSchema: SchemaObject) {
    this.schemas.push(jsonSchema)
    // Add schema to all previously created Ajv instances, so they can reference
    // the models.
    for (const { ajv, options } of Object.values(this.ajvCache)) {
      ajv.addSchema(this.processSchema(jsonSchema, options))
    }
  }

  processSchema(jsonSchema: SchemaObject, options: ValidatorOptions = {}) {
    const { patch, async } = options
    const schema = clone(jsonSchema, {
      processValue: value => {
        if (isObject(value)) {
          if (patch) {
            // Remove all required keywords from schema for patch validation,
            // except for the discriminator's tag that Ajv needs. Keep the
            // 'required' formats, so values that are sent are still checked:
            if (value.discriminator) {
              // `isObject()` narrows to values of unknown type:
              value.required = [
                (value.discriminator as PlainObject).propertyName
              ]
            } else {
              delete value.required
            }
          }
          // Convert async `validate()` keywords to `validateAsync()`:
          if (isAsync(value.validate)) {
            value.validateAsync = value.validate
            delete value.validate
          }
          if (!async) {
            // Remove all async keywords for synchronous validation.
            for (const key in value) {
              const keyword = this.getKeyword(key)
              if (keyword?.async) {
                delete value[key]
              }
            }
          }
        }
      }
    })
    if (async) {
      schema.$async = true
      for (const definition of Object.values<SchemaObject>(
        schema.definitions || {}
      )) {
        definition.$async = true
      }
    }
    return schema
  }

  parseErrors(
    errors: ValidationErrorObject[],
    options: { dataPath?: string } = {}
  ) {
    // Convert from Ajv errors array to Objection-style errorHash,
    // with additional parsing and processing.
    const errorHash: Record<string, PlainObject[]> = {}
    const duplicates: Record<string, boolean> = {}
    for (const error of errors) {
      // NOTE: As of Ajv 8, `error.dataPath` is now called `error.instancePath`,
      // but we stick to `error.dataPath` in Dito.js, and support both in errors
      // passed in here.
      const instancePath = (error.instancePath ?? error.dataPath) || ''
      // Objection passes the paths of nested models in its own notation, e.g.
      // `.pets[0]`, or `[1].pets[0]` for array input. Normalize these only:
      const dataPath = options.dataPath
        ? `/${normalizeDataPath(options.dataPath)}${instancePath}`
        : instancePath
      // Unknown properties are reported in `['propertyName']` notation,
      // so replace those with dot-notation, see:
      // https://github.com/epoberezkin/ajv/issues/671
      const key = dataPath.replace(/\['([^']*)'\]/g, '/$1').slice(1)
      const { message, keyword, params } = error
      const definition =
        keyword === 'format'
          ? this.getFormat(params.format)
          : this.getKeyword(keyword)
      const identifier = `${key}_${keyword}`
      if (
        // Ajv produces duplicate validation errors sometimes, filter them out.
        !duplicates[identifier] &&
        // Skip keywords that start with $ such as $merge and $patch.
        !/^\$/.test(keyword) &&
        // Skip macro keywords that are only delegating to other keywords.
        !definition?.macro &&
        // Skip `if` errors, as their `then` / `else` branch reports its own.
        keyword !== 'if' &&
        // Filter out all custom keywords and formats that want to be silent.
        !definition?.silent
      ) {
        const array = errorHash[key] || (errorHash[key] = [])
        array.push({
          // Allow custom formats and keywords to override error messages, and
          // take the messages of standard keywords from `@ditojs/schema`.
          message: definition
            ? definition.message || message
            : getSchemaMessage(error) || message,
          keyword,
          params
        })
        duplicates[identifier] = true
      }
    }
    return errorHash
  }

  prefixInstancePaths(errors: ErrorObject[], instancePathPrefix: string) {
    // As of Ajv 8, `error.dataPath` is now called `error.instancePath`. In
    // Dito.js we stick to `error.dataPath`, but until the errors pass through
    // `parseErrors()`, we stick to `error.instancePath` for consistency.
    return errors.map(error => ({
      ...error,
      instancePath: error.instancePath
        ? `${instancePathPrefix}${error.instancePath}`
        : instancePathPrefix
    }))
  }

  // @override
  beforeValidate({ json, model, ctx, options }: ValidatorArgs) {
    // Add validator instance, adapter, app and options to context
    ctx.validator = this
    ctx.adapter = this.adapter
    ctx.app = this.adapter.app
    ctx.options = options
    ctx.jsonSchema = model.constructor.getJsonSchema()
    const { $beforeValidate } = model
    if ($beforeValidate !== objection.Model.prototype.$beforeValidate) {
      // TODO: Consider adding hooks for 'before:validate' and 'after:validate',
      // and if so, decide what to do about modifying / returning json-schema.
      // Probably we shouldn't allow it there.

      // Only clone jsonSchema if the handler actually receives it.
      if ($beforeValidate.length > 0) {
        ctx.jsonSchema = clone(ctx.jsonSchema)
      }
      const ret = model.$beforeValidate(ctx.jsonSchema, json, options)
      if (ret !== undefined) {
        ctx.jsonSchema = ret
      }
    }
  }

  // @override
  // NOTE: objection's types don't know asynchronous validation, which returns
  // a promise:
  validate({ json, model, ctx, options }: ValidatorArgs): any {
    const { jsonSchema } = ctx
    if (jsonSchema) {
      // We need to clone the input json if we are about to set default values.
      if (
        !options.mutable &&
        !options.patch &&
        hasDefaults(jsonSchema.properties)
      ) {
        json = clone(json)
      }
      // Get the right Ajv instance for the given patch and async options
      // The schemas of models are added by `ObjectionAdapter#addModels()`:
      const validate = this.getAjv(options).getSchema(jsonSchema.$id)!
      // Use `call()` to pass ctx as context to Ajv, see passContext:
      const res = validate.call(ctx, json)
      const handleErrors = (errors?: ErrorObject[] | null) => {
        if (errors) {
          // NOTE: The conversion from Ajv errors to Objection errors happen in
          // Model.createValidationError(), which calls Validator.parseError()
          throw model.constructor.createValidationError({
            type: 'ModelValidation',
            errors,
            options,
            json
          })
        }
      }
      // Handle both async and sync validation here:
      if (isPromise(res)) {
        return res
          .catch(error => handleErrors(error.errors))
          .then(() => json)
      } else {
        handleErrors(validate.errors)
        return json
      }
    }
  }
}

function hasDefaults(obj: unknown): boolean {
  if (isArray(obj)) {
    for (const val of obj) {
      if (val && hasDefaults(val)) {
        return true
      }
    }
  } else if (isObject(obj)) {
    for (const [key, val] of Object.entries(obj)) {
      if (key === 'default' || val && hasDefaults(val)) {
        return true
      }
    }
  }
  return false
}

// Keywords, formats and types may be registered with a leading '_' to avoid
// clashes with JS reserved words (e.g. `_instanceof`). Ajv receives and reports
// them without it.
function getAjvName(name: string) {
  return name.replace(/^_/, '')
}

function getDefinitionByAjvName(
  definitions: Record<string, SchemaObject>,
  ajvName: string
): SchemaObject | undefined {
  return definitions[ajvName] ?? definitions[`_${ajvName}`]
}

function getSchemaMessage({
  keyword,
  params,
  schemaPath
}: ValidationErrorObject) {
  // Only replace the messages of Ajv's own errors. The errors of parameter
  // coercion and the ones thrown by `validate()` functions, which Ajv reports
  // at the path of the `validate` keyword, keep theirs:
  if (schemaPath?.endsWith(`/${keyword}`)) {
    const message = getDefinitionByAjvName(schemaKeywords, keyword)?.message
    // Ajv reports the setting of the keyword in its params, mostly as `limit`:
    const setting =
      keyword === 'enum'
        ? params.allowedValues
        : params.limit ?? params[keyword]
    return isFunction(message) ? message(setting) : message
  }
}

const defaultOptions = {
  strictSchema: true,
  strictNumbers: true,
  strictTuples: true,
  strictTypes: false,
  strictRequired: false,
  allErrors: true,
  discriminator: true,
  ownProperties: true,
  passContext: true,
  useDefaults: true,
  validateSchema: true
}

// Options that are allowed to be passed on to the created Ajv instances, with
// their default settings (some defaults are from Ajv, some from defaultOptions)
const validatorOptions = {
  // Our extensions:
  async: false,
  patch: false,
  // Ajv Options:
  $data: false,
  $comment: false,
  coerceTypes: false,
  discriminator: true,
  multipleOfPrecision: false,
  ownProperties: true,
  removeAdditional: false,
  uniqueItems: true,
  useDefaults: true,
  verbose: false
}
