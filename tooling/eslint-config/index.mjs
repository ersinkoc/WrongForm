import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default [
  { ignores: ['**/dist/**', '**/coverage/**', '**/.turbo/**', '**/.codeguardian/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
]
