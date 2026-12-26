import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  build,
  createServer,
  type InlineConfig,
  type Plugin,
  type Rollup
} from 'vite'
import { defineAdminViteConfig } from './index.ts'

// What Vite calls the config with, to build and to serve:
const buildEnv = { command: 'build', mode: 'production' } as const
const serveEnv = { command: 'serve', mode: 'development' } as const

describe('defineAdminViteConfig()', () => {
  const root = path.join(import.meta.dirname, '../test/admin-app')
  let dist: string

  beforeAll(async () => {
    dist = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-admin-build-'))
    await build(
      await defineAdminViteConfig({
        root,
        base: '/admin',
        build: { outDir: dist },
        logLevel: 'silent'
      })(buildEnv)
    )
  }, 30000)

  afterAll(() => fs.rm(dist, { recursive: true }))

  // Builds the admin of `root` into a folder of its own, and returns it.
  async function buildAdmin(root: string) {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-admin-root-'))
    try {
      await build(
        await defineAdminViteConfig({
          root,
          base: '/admin',
          build: { outDir: path.join(folder, 'dist') },
          logLevel: 'silent'
        })(buildEnv)
      )
      return await readViews(path.join(folder, 'dist'))
    } finally {
      await fs.rm(folder, { recursive: true })
    }
  }

  // The chunk of the views and its styles, which `createAdmin()` protects:
  const viewsFiles = ['views.css', 'views.js']

  // Leaves out the hashes of the names, which would decide their order:
  async function readViews(dist: string) {
    const files = await fs.readdir(path.join(dist, 'views'))
    return files.map(file => file.replace(/-.*(?=\.)/, '')).sort()
  }

  it('defines the config for the mode of Vite', async () => {
    const getConfig = defineAdminViteConfig({ root, base: '/admin' })
    const built = await getConfig(buildEnv)
    expect(built.mode).toBe('production')
    expect(built.build!.rolldownOptions).toBeDefined()
    const served = await getConfig(serveEnv)
    expect(served.mode).toBe('development')
    expect(served.build).toEqual({})
  })

  it('resolves `build.outDir` against the working directory', async () => {
    const getOutDir = async (outDir?: string) =>
      (
        await defineAdminViteConfig({
          root,
          base: '/admin',
          build: { outDir }
        })(buildEnv)
      ).build!.outDir
    expect(await getOutDir('dist/admin')).toBe(path.resolve('dist/admin'))
    expect(await getOutDir(dist)).toBe(dist)
    expect(await getOutDir()).toBeUndefined()
  })

  it('builds the views and their styles into files of their own', async () => {
    expect(await readViews(dist)).toEqual(viewsFiles)
    expect(await fs.readdir(path.join(dist, 'assets'))).not.toContainEqual(
      expect.stringMatching(/^views-/)
    )
  })

  it('builds the views of a linked root into their chunk', async () => {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-admin-link-'))
    const link = path.join(folder, 'admin')
    await fs.symlink(root, link)
    try {
      expect(await buildAdmin(link)).toEqual(viewsFiles)
    } finally {
      await fs.rm(folder, { recursive: true })
    }
  }, 30000)

  it('fails builds that give the views no chunk', async () => {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-admin-bare-'))
    await fs.cp(root, folder, { recursive: true })
    await fs.writeFile(path.join(folder, 'index.js'), 'export {}')
    try {
      await expect(buildAdmin(folder)).rejects.toThrow(
        'Unable to build the views into a chunk of their own'
      )
    } finally {
      await fs.rm(folder, { recursive: true })
    }
  }, 30000)

  // The fixture's entry and views share a module. The login loads before the
  // user may load the views, so the entry must not need their chunk.
  it('loads the views only when the admin imports them', async () => {
    const html = await fs.readFile(path.join(dist, 'index.html'), 'utf8')
    expect(html).toContain('/admin/dito.js')
    expect(html).not.toMatch(/views-/)
    const assets = path.join(dist, 'assets')
    const files = await fs.readdir(assets)
    expect(files.some(file => file.endsWith('.js'))).toBe(true)
    for (const file of files.filter(file => file.endsWith('.js'))) {
      const code = await fs.readFile(path.join(assets, file), 'utf8')
      expect(code).not.toMatch(/^import[^;]*views-/m)
      expect(code).not.toMatch(/\bfrom\s*["']\.\.\/views\//)
    }
  })
  it(`adds the lists of the app's config to the default ones`, async () => {
    const options = { root, base: '/admin' }
    const defaults = await defineAdminViteConfig(options)(serveEnv)
    const config = await defineAdminViteConfig({
      ...options,
      plugins: [{ name: 'catalog' }],
      optimizeDeps: { exclude: ['catalog-utils'] },
      resolve: { alias: [{ find: '#views', replacement: '/views' }] }
    })(serveEnv)
    const getNames = ({ plugins }: InlineConfig) =>
      (plugins as (Plugin | null)[]).map(plugin => plugin?.name)
    expect(getNames(config)).toEqual([...getNames(defaults), 'catalog'])
    expect(config.optimizeDeps!.exclude).toEqual([
      ...defaults.optimizeDeps!.exclude!,
      'catalog-utils'
    ])
    // The aliases of the app come first, to take precedence:
    expect(config.resolve!.alias).toEqual([
      { find: '#views', replacement: '/views' },
      { find: '@', replacement: root }
    ])
  })

  it('defines the config for roots that only exist when building', async () => {
    // Tools load the config from other directories, e.g. knip:
    const root = path.join(os.tmpdir(), 'dito-admin-missing')
    const config = await defineAdminViteConfig({ root, base: '/admin' })(
      buildEnv
    )
    expect(config.root).toBe(root)
  })

  describe('with Dito.js packages', () => {
    let dir: string

    beforeEach(async () => {
      // Vite resolves to real paths, also of the temporary directory:
      dir = await fs.realpath(
        await fs.mkdtemp(path.join(os.tmpdir(), 'dito-packages-'))
      )
    })

    afterEach(async () => {
      await fs.rm(dir, { recursive: true })
    })

    // Write a package with the exports of Dito.js' admin and UI packages:
    async function createPackage(
      packagePath: string,
      exports: Record<string, unknown> = {
        '.': { import: './dist/index.js' },
        './style.css': './dist/style.css',
        './src': './src/index.ts'
      }
    ) {
      await fs.mkdir(path.join(packagePath, 'src'), { recursive: true })
      await fs.mkdir(path.join(packagePath, 'dist'))
      await fs.writeFile(
        path.join(packagePath, 'package.json'),
        JSON.stringify({ type: 'module', exports })
      )
      for (const file of ['src/index.ts', 'dist/index.js', 'dist/style.css']) {
        await fs.writeFile(path.join(packagePath, file), '')
      }
      return packagePath
    }

    // Write a package with the exports of Dito.js' utils in a checkout:
    function createUtilsPackage(packagePath: string) {
      return createPackage(packagePath, {
        '.': {
          '@ditojs/source': './src/index.ts',
          'import': './dist/index.js'
        }
      })
    }

    // Link `node_modules/@ditojs/${name}` inside `from` to the package `to`:
    async function linkPackage(from: string, name: string, to: string) {
      const modulePath = path.join(from, 'node_modules', '@ditojs', name)
      await fs.mkdir(path.dirname(modulePath), { recursive: true })
      await fs.symlink(to, modulePath)
    }

    async function createCheckout() {
      const admin = await createPackage(path.join(dir, 'dito/packages/admin'))
      const ui = await createPackage(path.join(dir, 'dito/packages/ui'))
      const utils = await createUtilsPackage(
        path.join(dir, 'dito/packages/utils')
      )
      await linkPackage(admin, 'ui', ui)
      await linkPackage(path.join(dir, 'app'), 'admin', admin)
      await linkPackage(path.join(dir, 'app'), 'ui', ui)
      await linkPackage(path.join(dir, 'app'), 'utils', utils)
    }

    // Install the packages like pnpm does, linked to its store inside
    // `node_modules`, and return the store's path relative to `dir`:
    async function createInstallation() {
      const store = 'app/node_modules/.pnpm/node_modules/@ditojs'
      const admin = await createPackage(path.join(dir, store, 'admin'))
      const ui = await createPackage(path.join(dir, store, 'ui'))
      const utils = await createUtilsPackage(path.join(dir, store, 'utils'))
      await linkPackage(path.join(dir, 'app'), 'admin', admin)
      await linkPackage(path.join(dir, 'app'), 'ui', ui)
      await linkPackage(path.join(dir, 'app'), 'utils', utils)
      return store
    }

    // Resolve the imports of the app's admin through its vite config, to the
    // files relative to `dir`, or to 'empty' for empty modules:
    async function resolveImports(
      mode: 'production' | 'development',
      ids: string[],
      config?: InlineConfig
    ) {
      const root = path.join(dir, 'app')
      const server = await createServer({
        ...(await defineAdminViteConfig({ ...config, root, base: '/admin' })({
          command: 'serve',
          mode
        })),
        logLevel: 'silent',
        server: { middlewareMode: true, ws: false },
        // Resolve the packages themselves, not their optimized dependencies:
        optimizeDeps: { noDiscovery: true }
      })
      const { pluginContainer } = server
      const resolve = async (id: string) => {
        const resolved = (await pluginContainer.resolveId(
          id,
          path.join(root, 'index.js')
        ))!
        const result = await pluginContainer.load(resolved.id)
        return (result as Rollup.SourceDescription | null)?.code === ''
          ? 'empty'
          : path.relative(dir, resolved.id)
      }
      try {
        return Object.fromEntries(
          await Promise.all(ids.map(async id => [id, await resolve(id)]))
        )
      } finally {
        await server.close()
      }
    }

    const ids = [
      '@ditojs/admin',
      '@ditojs/admin/style.css',
      '@ditojs/ui',
      '@ditojs/ui/style.css',
      '@ditojs/utils'
    ]

    it('loads linked packages from their sources in development mode', async () => {
      await createCheckout()
      expect(await resolveImports('development', ids)).toEqual({
        '@ditojs/admin': 'dito/packages/admin/src/index.ts',
        '@ditojs/admin/style.css': 'empty',
        '@ditojs/ui': 'dito/packages/ui/src/index.ts',
        '@ditojs/ui/style.css': 'empty',
        '@ditojs/utils': 'dito/packages/utils/src/index.ts'
      })
    })

    it(`loads linked packages from their sources with the app's own conditions`, async () => {
      await createCheckout()
      expect(
        await resolveImports('development', ['@ditojs/utils'], {
          resolve: { conditions: ['custom'] }
        })
      ).toEqual({ '@ditojs/utils': 'dito/packages/utils/src/index.ts' })
    })

    it('loads linked packages from their builds in production mode', async () => {
      await createCheckout()
      expect(await resolveImports('production', ids)).toEqual({
        '@ditojs/admin': 'dito/packages/admin/dist/index.js',
        '@ditojs/admin/style.css': 'dito/packages/admin/dist/style.css',
        '@ditojs/ui': 'dito/packages/ui/dist/index.js',
        '@ditojs/ui/style.css': 'dito/packages/ui/dist/style.css',
        '@ditojs/utils': 'dito/packages/utils/dist/index.js'
      })
    })

    it('loads installed packages from their builds in development mode', async () => {
      const store = await createInstallation()
      expect(await resolveImports('development', ids)).toEqual({
        '@ditojs/admin': `${store}/admin/dist/index.js`,
        '@ditojs/admin/style.css': `${store}/admin/dist/style.css`,
        '@ditojs/ui': `${store}/ui/dist/index.js`,
        '@ditojs/ui/style.css': `${store}/ui/dist/style.css`,
        '@ditojs/utils': `${store}/utils/dist/index.js`
      })
    })

    async function getExcludedPackages() {
      const config = await defineAdminViteConfig({
        root: path.join(dir, 'app'),
        base: '/admin'
      })(serveEnv)
      return config.optimizeDeps!.exclude
    }

    it('excludes linked packages from pre-bundling', async () => {
      await createCheckout()
      expect(await getExcludedPackages()).toEqual([
        '@ditojs/admin',
        '@ditojs/ui',
        '@ditojs/utils'
      ])
    })

    it('pre-bundles installed packages', async () => {
      await createInstallation()
      expect(await getExcludedPackages()).toEqual([])
    })
  })
})
