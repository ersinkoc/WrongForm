import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'example-hello',
  version: '0.1.0',
  engine: '>=0.9.0 <2.0.0',
  displayName: { en: 'Hello example', tr: 'Merhaba örneği' },
  description: { en: 'Example field and server extensions for the WrongForm SDK.', tr: 'WrongForm SDK için alan ve sunucu uzantısı örneği.' },
  author: 'WrongForm',
  license: 'MIT',
  trust: 'platform',
  functionsNamespace: 'hello',
  contributes: ['fields', 'functions', 'httpRoutes', 'aiTools'],
  permissions: ['hooks:form.beforePublish', 'events:subscribe:tenant.created', 'http:routes'],
  entries: {
    server: './src/server.ts', runtime: './src/runtime.tsx', builder: './src/builder.ts', print: './src/print.tsx',
  },
})
