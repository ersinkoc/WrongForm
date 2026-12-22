import { definePlugin } from '@wrongform/plugin-sdk'
import { settings } from './src/config.js'

export default definePlugin({
  id: 'ai-ollama', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Ollama', tr: 'Ollama' },
  description: { en: 'Use models from the installation’s local Ollama service.', tr: 'Kurulumun yerel Ollama modellerini kullanın.' },
  contributes: ['aiProviders'], permissions: [], configScope: 'tenant', config: settings,
  entries: { server: './src/server.ts' },
})
