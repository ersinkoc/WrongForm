import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default [
  { ignores: ['**/dist/**', '**/coverage/**', '**/.turbo/**', '**/.codeguardian/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: {
        execScript: 'readonly',
        global: 'readonly',
        self: 'readonly',
        setInterval: 'readonly',
        setTimeout: 'readonly',
        window: 'readonly',
      },
    },
    rules: {
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-eval': 'error',
      'no-new-func': 'error',
      'no-implied-eval': 'error',
      'no-restricted-imports': ['error', 'vm', 'node:vm'],
      'no-restricted-syntax': ['error', {
        selector: 'ImportExpression[source.value=/^(?:node:)?vm$/]',
        message: 'Use the QuickJS guest for tenant scripts.',
      }, {
        selector: 'CallExpression[callee.name="require"] > Literal[value=/^(?:node:)?vm$/]',
        message: 'Use the QuickJS guest for tenant scripts.',
      }],
    },
  },
]
