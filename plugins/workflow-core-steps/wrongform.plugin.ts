import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'workflow-core-steps',
  version: '0.1.0',
  engine: '>=0.9.0 <2.0.0',
  displayName: { en: 'Workflow steps', tr: 'Akış adımları' },
  description: { en: 'Built-in workflow controls.', tr: 'Yerleşik akış kontrol adımları.' },
  author: 'WrongForm',
  license: 'MIT',
  trust: 'core',
  contributes: ['workflowSteps'],
  entries: { server: './src/server.ts', builder: './src/builder/index.ts' },
})
