import pico from 'picocolors'
import type { Application } from '../../app/Application.ts'
import { findAppOrphanedFiles } from '../../adapters.ts'
import { extractAdapterArg, selectAdapters } from '../utils.ts'

export async function findOrphanedFiles(app: Application, ...args: string[]) {
  const { adapterName, rest } = extractAdapterArg(args)
  // Validate `--adapter=<name>` if provided; orphan detection still checks all
  // adapters on `app` so shared storages never lose files of another adapter:
  selectAdapters(app, adapterName)
  const remove = rest.includes('--remove')
  const olderThan = rest
    .find(arg => arg.startsWith('--older-than='))
    ?.slice('--older-than='.length)
  const storages = rest.filter(arg => !arg.startsWith('--'))
  // The CLI doesn't start the app, so the storages aren't set up yet:
  await app.setupStorages()
  const files = await findAppOrphanedFiles(app, {
    remove,
    ...(olderThan !== undefined && { olderThan }),
    ...(storages.length > 0 && { storages })
  })
  for (const { storage, key, lastModified, error } of files) {
    console.info(
      `File ${pico.green(`'${key}'`)} of storage ${
        pico.green(`'${storage}'`)
      }: modified ${lastModified.toISOString()}${
        error ? `, ${pico.red(`unable to remove: ${error.message}`)}` : ''
      }`
    )
  }
  const failed = files.filter(file => file.error)
  console.info(
    remove
      ? `Removed ${files.length - failed.length} orphaned files, unable to ` +
        `remove ${failed.length}.`
      : `Found ${files.length} orphaned files.`
  )
  return failed.length === 0
}
