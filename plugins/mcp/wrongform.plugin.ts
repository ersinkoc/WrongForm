import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'mcp', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'MCP integration', tr: 'MCP entegrasyonu' },
  description: { en: 'Let authorized MCP clients discover organization forms.', tr: 'Yetkili MCP istemcilerinin kuruluş formlarını keşfetmesini sağlar.' },
  contributes: [], permissions: [],
  entries: { server: './src/server.ts' },
})
