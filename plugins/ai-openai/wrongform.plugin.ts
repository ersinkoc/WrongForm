import { definePlugin } from '@wrongform/plugin-sdk'
import { settings } from './src/config.js'

export default definePlugin({
  id: 'ai-openai', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'OpenAI compatible', tr: 'OpenAI uyumlu' },
  description: { en: 'Connect an OpenAI compatible model.', tr: 'OpenAI uyumlu bir model bağla.' },
  contributes: ['aiProviders'],
  permissions: ['secrets', 'network:api.openai.com', 'network:openrouter.ai', 'network:api.deepseek.com', 'network:api.z.ai'],
  configScope: 'tenant', config: settings,
  secrets: [{ name: 'api-key', scope: 'tenant', label: { en: 'API key', tr: 'API anahtarı' } }],
  entries: { server: './src/server.ts' },
})
