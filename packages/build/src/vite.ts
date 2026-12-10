import { defineConfig as viteDefineConfig } from 'vite'
import createVuePlugin from '@vitejs/plugin-vue'
import { getPostCssConfig } from './postcss.ts'
import {
  getRollupExternalsFromDependencies,
  isRollupExternal
} from './rollup.ts'
import type { UserConfig } from 'vite'

interface ViteConfigOptions<Config> extends Omit<UserConfig, 'build' | 'css'> {
  defineConfig?: (config: UserConfig) => Config
  name?: string
  css?: boolean
  vue?: boolean
  build?: boolean
  minify?: boolean
  sourcemap?: boolean | 'inline' | 'hidden'
  externals?: {
    include?: string[]
    exclude?: string[]
  }
}

export function defineViteConfig<Config = UserConfig>({
  defineConfig = viteDefineConfig as (config: UserConfig) => Config,
  name,
  css = false,
  vue = false,
  build = true,
  minify = !process.argv.includes('--watch'),
  // Inline source maps for watch builds, e.g. when linked into an app during
  // development, but none in published builds, to keep the packages small.
  sourcemap = minify ? false : 'inline',
  externals: {
    include = [],
    exclude = []
  } = {},
  ...rest
}: ViteConfigOptions<Config> = {}): Config {
  const externals = (
    build &&
    getRollupExternalsFromDependencies({
      include,
      exclude
    })
  )
  // Unused sections are null, which Vite's types don't allow:
  return defineConfig({
    plugins: vue
      ? [createVuePlugin()]
      : null,
    build: build
      ? {
          minify,
          sourcemap,
          cssCodeSplit: false,
          lib: {
            formats: ['es'],
            entry: './src/index.js',
            fileName: format => `${name}.${format}.js`,
            cssFileName: name
          },
          rollupOptions: {
            external: (id: string) =>
              isRollupExternal(id, externals as Record<string, string>),
            output: {
              manualChunks: undefined
            }
          }
        }
      : null,
    css: css
      ? {
          postcss: getPostCssConfig(),
          preprocessorOptions: {
            scss: {
              // TODO: Convert all @import statements to @use:
              // https://sass-lang.com/documentation/breaking-changes/import/
              silenceDeprecations: ['import']
            }
          }
        }
      : null,
    ...rest
  } as UserConfig)
}
