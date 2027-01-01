import {
  asArray,
  formatFileSize,
  getEntriesAtDataPath,
  isArray,
  isString
} from '@ditojs/utils'
import { AssetError } from './errors/AssetError.ts'
import type { AssetFile, AssetFileObject } from './storage/AssetFile.ts'
import type { PlainObject } from './types.ts'
import { checkDuration } from './utils/duration.ts'

export interface AssetOptions {
  deleteUnusedAfter?: string | number | false
  deleteUnsavedAfter?: string | number | false
}

export interface AssetRecord {
  key: string
  storage: string
  file: AssetFileObject
  count: number
  error?: unknown
}

const defaultAssetOptions: Required<AssetOptions> = {
  // Only delete unused assets that haven't seen changes for this long, or
  // `false` to keep them:
  deleteUnusedAfter: '24h',
  // Unsaved assets got uploaded but never stored in a model, e.g. when the
  // admin uploads a file but doesn't save the form. This must not be `0`, or
  // uploads would be deleted before their form is saved:
  deleteUnsavedAfter: '24h'
}

export function validateAssetOptions(
  assets?: AssetOptions
): Required<AssetOptions> {
  const assetOptions: Required<AssetOptions> = {
    ...defaultAssetOptions,
    ...assets
  }
  // Fail loudly on unknown or invalid asset options, as falling back to the
  // defaults would delete files that apps mean to keep:
  for (const [key, value] of Object.entries<number | string | false>(
    assetOptions as Record<string, number | string | false>
  )) {
    if (!(key in defaultAssetOptions)) {
      throw new Error(`Unknown asset option: 'assets.${key}'.`)
    }
    const isUnsaved = key === 'deleteUnsavedAfter'
    checkDuration(`assets.${key}`, value, {
      min: isUnsaved ? 1 : 0,
      allowFalse: true,
      usage: `Use a duration${
        isUnsaved ? ' above 0' : ''
      }, or \`false\` to keep the assets.`
    })
  }
  return assetOptions
}

export function getAssetFiles(json: PlainObject, dataPaths: string[]) {
  const files: { file: AssetFile; path: string; dataPath: string }[] = []
  // Overlapping data paths can reach the same location: it belongs to the
  // first data path that reaches it.
  const filePaths = new Set<string>()
  for (const dataPath of dataPaths) {
    // Wildcard data paths (e.g. `**.file`) expand to multiple concrete paths,
    // each with its own location. Ignore data paths that don't resolve, e.g.
    // missing parents.
    const entries = getEntriesAtDataPath(json, dataPath, ignoreMissing)
    for (const [path, value] of Object.entries(entries)) {
      for (const [index, file] of asArray(value).entries()) {
        const filePath = isArray(value) ? `${path}/${index}` : path
        if (file != null && !filePaths.has(filePath)) {
          filePaths.add(filePath)
          files.push({
            file: file as AssetFile,
            path: filePath,
            dataPath
          })
        }
      }
    }
  }
  return files
}

// Check the files that are new to their field. Those that the record has there
// already stay valid, whatever their extension:
export function checkNewAssetFiles(
  assets: Record<string, { extensions?: string | string[] }>,
  values: PlainObject,
  stored: PlainObject = {}
) {
  const dataPaths = Object.keys(assets)
  if (dataPaths.some(dataPath => assets[dataPath].extensions != null)) {
    const getId = (dataPath: string, file: AssetFile) =>
      `${dataPath}:${file.key}`
    const storedIds = new Set(
      getAssetFiles(stored, dataPaths).map(
        ({ file, dataPath }) => getId(dataPath, file)
      )
    )
    for (const { file, dataPath } of getAssetFiles(values, dataPaths)) {
      // Values without a key aren't files, such as raw SQL:
      if (isString(file.key) && !storedIds.has(getId(dataPath, file))) {
        checkFileExtension(file, assets[dataPath].extensions)
      }
    }
  }
}

// Files are served under their key, so its extension counts as well as the one
// of the name:
export function checkFileExtension(
  { key, name }: Pick<AssetFileObject, 'key' | 'name'>,
  extensions: string | string[] | undefined,
  status = 400
) {
  if (extensions != null) {
    const allowed = asArray(
      isString(extensions) ? extensions.split(',') : extensions
    )
      .map(extension => extension.trim().replace(/^\./, '').toLowerCase())
      .filter(Boolean)
    const hasExtension = (value: unknown, extensions: string[]) => (
      isString(value) &&
      extensions.some(
        extension => value.toLowerCase().endsWith(`.${extension}`)
      )
    )
    // Keys only keep the last part of extensions like `tar.gz`:
    const keyExtensions = allowed.map(
      extension => extension.split('.').at(-1)!
    )
    if (!(hasExtension(name, allowed) && hasExtension(key, keyExtensions))) {
      throw new AssetError({
        message: `Unsupported extension of file '${
          name ?? key
        }': Allowed are ${
          allowed.map(extension => `'${extension}'`).join(', ') || 'none'
        }.`,
        status
      })
    }
  }
}

// Imports follow no redirects, which could leave the allowed sources, store no
// error pages, and give up on slow sources, which hold the transaction open:
export async function fetchImport(url: string, maxBytes: number) {
  const response = await fetch(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000)
  })
  const message = `Unable to import asset from '${url}'`
  if (!response.ok) {
    await response.body?.cancel()
    throw new AssetError(`${message}: status ${response.status}`)
  }
  const length = response.headers.get('content-length')
  if (length && +length > maxBytes) {
    await response.body?.cancel()
    checkImportSize(message, +length, maxBytes)
  }
  // Without or with a wrong `Content-Length`, stop reading at the limit:
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body ?? []) {
    size += chunk.length
    checkImportSize(message, size, maxBytes)
    chunks.push(chunk)
  }
  // `fs.writeFile()` expects a Buffer, not a Uint8Array.
  return Buffer.concat(chunks)
}

export function checkImportSize(
  message: string,
  size: number,
  maxBytes: number
) {
  if (size > maxBytes) {
    throw new AssetError(`${message}: larger than ${formatFileSize(maxBytes)}`)
  }
}

// Escape the wildcards of `like` patterns, with `!` as the escape character:
export function escapeLike(string: string) {
  return string.replace(/[!%_]/g, '!$&')
}

export function mergeAssetFile(
  target: PlainObject,
  source: AssetFile | AssetFileObject
) {
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) {
      delete target[key]
    } else {
      target[key] = value
    }
  }
  // Files of private storages have no `url`.
  if (!source.url) delete target.url
}

const ignoreMissing = () => undefined
