import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'locale-ee',
  version: '0.1.0',
  engine: '>=0.9.0 <2.0.0',
  displayName: { en: 'Estonia', et: 'Eesti', tr: 'Estonya' },
  description: { en: 'Estonian identification codes, address and phone formats, and privacy blocks.',
    et: 'Eesti isikukoodid, aadressi- ja telefonivormingud ning andmekaitseplokid.',
    tr: 'Estonya kimlik numarası, adres ve telefon biçimleri ile gizlilik metni blokları.' },
  author: 'WrongForm',
  license: 'MIT',
  trust: 'core',
  functionsNamespace: 'ee',
  contributes: ['fields', 'functions', 'locales', 'blocks'],
  entries: { server: './src/server.ts', runtime: './src/runtime.tsx', builder: './src/builder.ts' },
})
