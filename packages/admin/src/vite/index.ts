import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import type { ConfigEnv, InlineConfig, ResolvedConfig } from 'vite'
import { normalizeBase } from '../server/normalizeBase.ts'

// The admin's Vite config, to build it and to develop it with `createAdmin()`.

// Vite's config, merged into the admin's. `build.outDir` says where the build
// writes the admin, relative to the working directory.
export interface AdminViteConfig extends Omit<InlineConfig, 'mode'> {
  // The admin's sources, with `index.html` and `views/`.
  root: string
  // The path the admin is served at, such as `/admin`.
  base: string
}

// Vite calls the config with its mode: `'production'` to build the admin, and
// `createAdmin()` with `'development'` to serve its sources.
export function defineAdminViteConfig({
  root: rootPath,
  base: basePath,
  build,
  ...config
}: AdminViteConfig) {
  return async ({ mode }: ConfigEnv): Promise<InlineConfig> => {
    // The build tools are only needed to build or develop the admin.
    const { defaultClientConditions, mergeConfig } = await import('vite')
    const { default: createVuePlugin } = await import('@vitejs/plugin-vue')
    const { default: autoprefixer } = await import('autoprefixer')
    const isDevelopment = mode === 'development'
    const root = path.resolve(rootPath)
    // The base with one slash on each side, such as `/admin/`, or `/`:
    const base = `${normalizeBase(basePath)}/`
    let resolvedBase = base
    // The views as the ids of Vite name them: by their real path, with forward
    // slashes also on Windows. Resolve it only when building, as tools also
    // load the config from other directories, where the root doesn't exist.
    let viewsDirectory: string | null = null
    const getViewsDirectory = () =>
      (viewsDirectory ??= path
        .join(fs.realpathSync(root), 'views', path.sep)
        .replaceAll(path.sep, '/'))
    // Resolve linked packages to their sources only when Node itself loaded
    // this module from source (`--conditions=@ditojs/source`), so running
    // against built packages serves the built admin and UI bundles too:
    const linkedSources =
      isDevelopment && import.meta.url.endsWith('.ts')
        ? getLinkedSources(root)
        : null

    return mergeConfig(
      {
        root,
        base,
        mode,
        envDir: false,
        configFile: false,
        plugins: [
          createVuePlugin(),
          {
            // Load the `dito` object from `dito.js` before the main module.
            name: 'inject-dito-object',
            // `createAdmin()` sets the base in development.
            configResolved(config: ResolvedConfig) {
              resolvedBase = config.base
            },
            transformIndexHtml: {
              order: 'post',
              handler(html: string) {
                return html.replace(
                  /(\s*)(<script type="module"[^>]*?><\/script>)/,
                  `$1<script src="${resolvedBase}dito.js"></script>$1$2`
                )
              }
            }
          },
          linkedSources && {
            // Resolve linked Dito.js packages to their sources:
            name: 'resolve-linked-sources',
            enforce: 'pre',
            // The sources import other Dito.js packages, resolve these to their
            // sources too. Vite adds this to the app's own conditions:
            config: () => ({
              resolve: {
                conditions: ['@ditojs/source', ...defaultClientConditions]
              }
            }),
            resolveId: (id: string) => linkedSources[id],
            load: (id: string) => (id === emptyModule ? '' : null)
          },
          {
            // Without the chunk of the views, `authorize` of `createAdmin()`
            // would protect nothing.
            name: 'check-views-chunk',
            apply: 'build',
            generateBundle(_options: unknown, bundle: Record<string, unknown>) {
              if (
                !Object.keys(bundle).some(file => file.startsWith('views/'))
              ) {
                throw new Error(
                  'Unable to build the views into a chunk of their own'
                )
              }
            }
          }
        ],
        build: isDevelopment
          ? {}
          : {
              emptyOutDir: true,
              chunkSizeWarningLimit: 1000,
              rolldownOptions: {
                output: {
                  // Give the views a chunk below `views/` for `authorize` of
                  // `createAdmin()`, without their imports, so that the login
                  // doesn't need it. This needs the strict execution order.
                  chunkFileNames: ({ name }: { name: string }) =>
                    `${name === 'views' ? 'views' : 'assets'}/[name]-[hash].js`,
                  // Their styles are named after the chunk, and go beside it:
                  assetFileNames: ({ names }: { names: string[] }) =>
                    `${
                      names.includes('views.css') ? 'views' : 'assets'
                    }/[name]-[hash][extname]`,
                  strictExecutionOrder: true,
                  codeSplitting: {
                    groups: [
                      {
                        name: 'views',
                        test: (id: string) =>
                          id.startsWith(getViewsDirectory()),
                        includeDependenciesRecursively: false
                      }
                    ]
                  }
                }
              }
            },
        css: {
          postcss: { plugins: [autoprefixer()] },
          devSourcemap: isDevelopment
        },
        optimizeDeps: {
          // Only linked packages change while the dev server runs:
          exclude: linkedSources
            ? ['@ditojs/admin', '@ditojs/ui', '@ditojs/utils']
            : [],
          // One copy of ProseMirror for the editor and its plugins, see:
          // https://discuss.prosemirror.net/t/rangeerror-adding-different-instances-of-a-keyed-plugin-plugin/4242/13
          include: [
            '@tiptap/pm > prosemirror-state',
            '@tiptap/pm > prosemirror-transform',
            '@tiptap/pm > prosemirror-model',
            '@tiptap/pm > prosemirror-view'
          ]
        },
        resolve: {
          extensions: [
            '.js',
            '.mjs',
            '.jsx',
            '.ts',
            '.mts',
            '.tsx',
            '.json',
            '.vue'
          ],
          alias: [{ find: '@', replacement: root }]
        }
      },
      {
        ...config,
        // Vite would resolve it against `root`, unlike `createAdmin()` its
        // `dist`:
        build: build?.outDir
          ? { ...build, outDir: path.resolve(build.outDir) }
          : build
      }
    )
  }
}

const emptyModule = '\0dito-empty-module'

// When the app links Dito.js from a checkout, resolve its admin and UI to
// their sources, also for the app's own imports: their builds would be
// stale, and second copies next to the sources. The source components bring
// their styles.
function getLinkedSources(root: string): Record<string, string> | null {
  const adminSource = createRequire(path.join(root, 'index.js')).resolve(
    '@ditojs/admin/src'
  )
  // Installed packages resolve inside `node_modules`, also in pnpm's store.
  return adminSource.split(path.sep).includes('node_modules')
    ? null
    : {
        '@ditojs/admin': adminSource,
        '@ditojs/ui': createRequire(adminSource).resolve('@ditojs/ui/src'),
        '@ditojs/admin/style.css': emptyModule,
        '@ditojs/ui/style.css': emptyModule
      }
}
