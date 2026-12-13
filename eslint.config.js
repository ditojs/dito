// http://eslint.org/docs/user-guide/configuring
import globals from 'globals'
import vueParser from 'vue-eslint-parser'
// eslint-disable-next-line import/default
import tsParser from '@typescript-eslint/parser'
import pluginJs from '@eslint/js'
import pluginVue from 'eslint-plugin-vue'
import pluginVuePug from 'eslint-plugin-vue-pug'
import pluginImport from 'eslint-plugin-import'
import pluginPrettierRecommended from 'eslint-plugin-prettier/recommended'
import { defaultConditionNames } from 'eslint-import-resolver-typescript'

const isProduction = process.env.NODE_ENV === 'production'

const globalsNode = {
  ...globals.node,
  ...globals.jest
}

const globalsBrowser = {
  ...globals.browser,
  ...globals.es2022
}

export default [
  {
    ignores: [
      '**/node_modules/**/*',
      'packages/**/dist/**/*',
      'packages/**/*.snap',
      'tests/test-results/**/*',
      '**/.DS_Store'
    ]
  },
  {
    files: ['**/*.js', '**/*.mjs', '**/*.cjs', '**/*.vue']
  },
  pluginJs.configs.recommended,
  pluginPrettierRecommended,
  ...pluginVue.configs['flat/recommended'],
  ...pluginVuePug.configs['flat/recommended'],
  pluginImport.flatConfigs.errors,
  pluginImport.flatConfigs.typescript,
  {
    languageOptions: {
      globals: globals.node,
      parser: vueParser,
      ecmaVersion: 2022,
      sourceType: 'module'
    },

    settings: {
      'import/resolver': {
        typescript: {
          project: '*/jsconfig.json',
          extensions: ['.js', '.vue'],
          // Resolve the workspace packages that build to `dist/` from their
          // sources:
          conditionNames: ['@ditojs/source', ...defaultConditionNames]
        }
      }
    },

    rules: {
      ...getJsRules(),
      ...getVueRules()
    }
  },
  {
    // Only in the admin, where cycles grew, as the rule doubles the time of
    // linting everything. Type-only imports don't count, and neither do the
    // imports inside Vue files, which the rule doesn't read:
    files: ['packages/admin/src/**/*'],
    rules: {
      'import/no-cycle': 'error'
    }
  },
  {
    files: ['packages/server/**/*'],
    languageOptions: {
      globals: globalsNode
    }
  },
  {
    files: ['packages/router/**/*'],
    languageOptions: {
      globals: globalsNode
    }
  },
  {
    files: ['packages/utils/**/*'],
    languageOptions: {
      globals: globalsNode
    }
  },
  {
    files: ['packages/schema/**/*'],
    languageOptions: {
      globals: globalsNode
    }
  },
  {
    files: ['packages/admin/**/*'],
    languageOptions: {
      globals: globalsBrowser
    }
  },
  {
    files: ['packages/ui/**/*'],
    languageOptions: {
      globals: globalsBrowser
    }
  },
  {
    // The admin's tests against servers share their helpers in `tests/admin`:
    files: ['**/*.test.*', 'tests/admin/**/*'],

    languageOptions: {
      globals: {
        ...globalsBrowser,
        ...globals.jest
      }
    }
  },
  {
    files: ['packages/*/src/**/*.ts'],

    languageOptions: {
      parser: tsParser,
      globals: globalsBrowser
    },

    rules: {
      // TypeScript checks these, also for types, which these rules don't know.
      'constructor-super': 'off',
      'no-undef': 'off',
      'no-unused-vars': 'off',
      'no-redeclare': 'off'
    }
  },
  {
    // Parse `<script setup lang="ts">`:
    files: ['**/*.vue'],

    languageOptions: {
      parserOptions: {
        parser: tsParser
      }
    },

    rules: {
      // Optional props in TypeScript are `undefined` without a default:
      'vue/require-default-prop': 'off',
      // The base rule takes the parameters of function types for arguments:
      'no-unused-vars': [
        isProduction ? 'error' : 'warn',
        { args: 'none', ignoreRestSiblings: true }
      ]
    }
  },
  {
    files: ['tests/**/*.ts'],

    languageOptions: {
      parser: tsParser,
      globals: {
        ...globalsNode,
        ...globalsBrowser
      }
    },

    rules: {
      // TypeScript checks these, also for types, which these rules don't know.
      'no-undef': 'off',
      'no-unused-vars': 'off',
      'no-redeclare': 'off',
      // Playwright fixtures that use no other fixtures receive `{}`.
      'no-empty-pattern': 'off',
      // `#views` is aliased to the views of each scenario by Vite.
      'import/no-unresolved': ['error', { ignore: ['^#views$'] }]
    }
  },
  {
    files: ['**/*.d.ts'],

    languageOptions: {
      parser: tsParser
    },

    rules: {
      'import/export': 'off',
      // TypeScript checks the names of namespaces, also of types, which this
      // rule looks up in the JavaScript exports.
      'import/namespace': 'off',
      'no-dupe-class-members': 'off',
      // TypeScript checks these, also for types, which these rules don't know.
      'no-undef': 'off',
      'no-redeclare': 'off',
      'no-unused-vars': 'off',
      'no-use-before-define': 'off',
      // TypeScript checks these after the build, which emits the declarations
      // that the published ones re-export.
      'import/no-unresolved': 'off'
    }
  }
]

function getJsRules() {
  return {
    'prettier/prettier': 'error',
    'array-bracket-spacing': ['error', 'never'],
    'dot-notation': 'error',

    'eqeqeq': ['error', 'always', { null: 'ignore' }],

    'generator-star-spacing': 'off',

    'lines-between-class-members': [
      'error',
      'always',
      { exceptAfterSingleLine: true }
    ],

    'max-len': [
      'error',
      {
        code: 80,
        comments: 80,
        tabWidth: 2,
        ignoreUrls: true,
        ignoreStrings: true,
        ignoreTemplateLiterals: true,
        ignoreRegExpLiterals: true
      }
    ],

    'new-cap': [
      'error',
      {
        newIsCap: true,
        capIsNew: true,
        newIsCapExceptions: ['constructor'],
        capIsNewExceptions: ['Knex'],
        capIsNewExceptionPattern: 'Mixin$'
      }
    ],

    'no-console': [
      isProduction ? 'error' : 'warn',
      {
        allow: [
          'info',
          'warn',
          'error'
        ]
      }
    ],

    'no-async-promise-executor': 'off',
    'no-cond-assign': 'error',
    'no-const-assign': 'error',
    'no-constant-condition': isProduction ? 'error' : 'warn',

    // Allow debugger during development.
    'no-debugger': isProduction ? 'error' : 'warn',
    'no-dupe-keys': 'error',
    'no-empty': ['error', { allowEmptyCatch: true }],
    'no-fallthrough': ['error', { allowEmptyCase: true }],
    'no-prototype-builtins': 'off',
    'no-return-assign': 'error',
    'no-throw-literal': 'error',
    'no-undef': isProduction ? 'error' : 'warn',
    'no-unreachable': isProduction ? 'error' : 'warn',
    'no-unused-vars': [
      isProduction ? 'error' : 'warn',
      {
        args: 'after-used',
        argsIgnorePattern: '^_',
        ignoreRestSiblings: true
      }
    ],
    'no-var': 'error',
    'object-shorthand': 'error',

    'prefer-const': [
      'error',
      { destructuring: 'all' }
    ],
    'valid-typeof': 'error',
    'no-restricted-syntax': [
      'error',
      {
        selector:
          "CallExpression[callee.name='parseInt']:not(CallExpression[arguments.length=2])",
        message: 'Avoid using parseInt() without a radix. Use Number() instead.'
      },
      {
        selector: "CallExpression[callee.name='parseInt'] > Literal[value=10]",
        message:
          'Avoid using parseInt() with a radix of 10. Use Number() instead.'
      },
      {
        selector:
          "MemberExpression[object.property.name='to'][object.object.callee.name='expect']",
        message:
          'Avoid using Chai BDD-style `expect(...).to.<anything>`. Use Jest-style assertions like `toBe()`, `toEqual()`, `toThrow()`, etc.'
      },
      {
        selector:
          "MemberExpression[object.property.name='to'][object.object.object.callee.name='expect'][object.object.property.name='not']",
        message:
          'Avoid using Chai BDD-style `expect(...).not.to.<anything>`. Use Jest-style assertions like `not.toBe()`, `not.toEqual()`, `not.toThrow()`, etc.'
      },
      {
        // Prettier picks double quotes for strings with single quotes in them,
        // template literals keep their backticks. Strings with both single
        // quotes and backticks may use double quotes.
        selector: `Literal[raw=/^"/]:not(Literal[raw=/'/][raw=/\`/])`,
        message:
          'Avoid double quotes. Use backticks for strings with single quotes.'
      }
    ]
  }
}

function getVueRules() {
  return {
    'vue/order-in-components': [
      'error',
      {
        order: [
          'el',
          'name',
          'key',
          'parent',
          'functional',
          ['delimiters', 'comments'],
          'extends',
          'mixins',
          ['components', 'directives', 'filters'],
          'emits',
          ['inject', 'provide'],
          'model',
          ['props', 'propsData'],
          'setup',
          'data',
          'computed',
          'watch',
          'ROUTER_GUARDS',
          'LIFECYCLE_HOOKS',
          'methods',
          ['template', 'render'],
          'renderError'
        ]
      }
    ],

    'vue/attributes-order': [
      'error',
      {
        order: [
          'LIST_RENDERING',
          'CONDITIONALS',
          'DEFINITION',
          'RENDER_MODIFIERS',
          'GLOBAL',
          ['UNIQUE', 'SLOT'],
          'TWO_WAY_BINDING',
          'OTHER_DIRECTIVES',
          'OTHER_ATTR',
          'EVENTS',
          'CONTENT'
        ],
        alphabetical: false
      }
    ],

    'vue-pug/no-pug-control-flow': 'off',

    'vue/component-options-name-casing': ['error', 'PascalCase'],
    'vue-pug/component-name-in-template-casing': [
      'error',
      'PascalCase',
      {
        registeredComponentsOnly: false,
        ignores: ['component']
      }
    ],

    'vue/prop-name-casing': ['error', 'camelCase'],
    'vue/slot-name-casing': ['error', 'kebab-case'],
    'vue/attribute-hyphenation': ['error', 'never'],

    'vue/v-on-event-hyphenation': [
      'error',
      'always',
      {
        ignore: ['update:modelValue']
      }
    ],

    'vue/require-v-for-key': 'off',
    'vue/multi-word-component-names': 'off',
    'vue/no-v-html': 'off',
    'vue/no-v-text-v-html-on-component': 'off',
    'vue/html-indent': [
      'error',
      2,
      {
        attribute: 1,
        baseIndent: 0,
        closeBracket: 0,
        alignAttributesVertically: true,
        ignores: []
      }
    ],
    // prettier/plugin-pug handles this:
    'vue/html-quotes': 'off'
  }
}
