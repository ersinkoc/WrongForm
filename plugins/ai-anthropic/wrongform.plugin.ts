import { definePlugin } from '@wrongform/plugin-sdk'
import { settings } from './src/config.js'

export default definePlugin({
  id: 'ai-anthropic', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Anthropic', tr: 'Anthropic' },
  description: { en: 'Connect a Claude model.', tr: 'Bir Claude modeli bağla.' },
  contributes: ['aiProviders'], permissions: ['secrets', 'network:api.anthropic.com'],
  configScope: 'tenant', config: settings,
  secrets: [{ name: 'api-key', scope: 'tenant', label: { en: 'API key', tr: 'API anahtarı' } }],
  entries: { server: './src/server.ts' },
})
