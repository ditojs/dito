import type { Config } from 'prettier'

export default {
  plugins: ['@prettier/plugin-pug', 'prettier-plugin-penere'],
  printWidth: 80,
  semi: false,
  singleQuote: true,
  quoteProps: 'consistent',
  arrowParens: 'avoid',
  trailingComma: 'none',
  wrap: 'preserve',
  pugFramework: 'vue',
  pugSingleQuote: false,
  pugAttributeSeparator: 'none',
  pugCommentPreserveSpaces: 'trim-all',
  pugWrapAttributesThreshold: 1,
  pugWrapAttributesPattern: '^(@|v-)',
  overrides: [
    {
      // Keep the code examples of the docs as they're laid out, often as
      // fragments that aren't valid code on their own:
      files: '*.md',
      options: { embeddedLanguageFormatting: 'off' }
    }
  ]
} satisfies Config
