// Releases all packages under a new version, see "Releasing Dito.js" in
// `README.md`: `pnpm release 8.1.0`, or `patch`, `minor` or `major` to bump the
// version of the root `package.json`. Use `--yes` to skip the confirmation, and
// `--no-push` to commit and tag the version without pushing it.

import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline/promises'

const args = process.argv.slice(2)
const options = args.filter(arg => arg.startsWith('--'))
const [bump] = args.filter(arg => !arg.startsWith('--'))
const files = ['package.json', ...fs.globSync('packages/*/package.json')]
const version = getVersion(readJson('package.json').version, bump)
const tag = `v${version}`
const branch = git('branch', '--show-current')

if (git('status', '--porcelain', '--untracked-files=no')) {
  fail('Unable to release with uncommitted changes.')
}
// Fail before writing anything, rather than when tagging or pushing:
git('fetch', '--tags', 'origin', branch)
if (git('tag', '--list', tag)) {
  fail(`Unable to release ${tag}, the tag exists already.`)
}
if (git('rev-list', '--count', `HEAD..origin/${branch}`) !== '0') {
  fail(`Unable to release with '${branch}' behind 'origin/${branch}'.`)
}
if (!options.includes('--yes')) {
  const readline = createInterface({
    input: process.stdin,
    output: process.stdout
  })
  const answer = await readline.question(`Release ${tag} from '${branch}'? `)
  readline.close()
  if (!/^y(es)?$/i.test(answer)) process.exit(0)
}

for (const file of files) {
  fs.writeFileSync(
    file,
    JSON.stringify({ ...readJson(file), version }, null, 2) + '\n'
  )
}
run('node', 'scripts/changelog.ts')
run('pnpm', 'install')
run('git', 'commit', '--all', '--message', tag)
run('git', 'tag', '--annotate', tag, '--message', tag)
if (!options.includes('--no-push')) {
  // Push the branch and its tag together, so that the Publish workflow only
  // starts for versions that are on the branch:
  run('git', 'push', '--atomic', 'origin', branch, tag)
}

function getVersion(current: string, bump = '') {
  const [major, minor, patch] = current.split('-')[0].split('.').map(Number)
  const versions: Record<string, string> = {
    major: `${major + 1}.0.0`,
    minor: `${major}.${minor + 1}.0`,
    patch: `${major}.${minor}.${patch + 1}`
  }
  return (
    versions[bump] ?? (
      /^\d+\.\d+\.\d+(-[\w.]+)?$/.test(bump)
        ? bump
        : fail(`Invalid version '${bump}'.`)
    )
  )
}

function readJson(file: string) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function git(...args: string[]) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim()
}

function run(command: string, ...args: string[]) {
  execFileSync(command, args, { stdio: 'inherit' })
}

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}
