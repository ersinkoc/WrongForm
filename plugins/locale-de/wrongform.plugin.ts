import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'locale-de',
  version: '0.1.0',
  engine: '>=0.9.0 <2.0.0',
  displayName: { en: 'Germany', de: 'Deutschland', tr: 'Almanya' },
  description: { en: 'German tax identifiers, postal codes, address and phone formats, and DSGVO blocks.',
    de: 'Deutsche Steuerkennzeichen, Postleitzahlen, Adress- und Telefonformate sowie DSGVO-Bausteine.',
    tr: 'Almanya vergi numaraları, posta kodu, adres ve telefon biçimleri ile DSGVO metin blokları.' },
  author: 'WrongForm',
  license: 'MIT',
  trust: 'core',
  contributes: ['fields', 'locales', 'blocks'],
  entries: { server: './src/server.ts', runtime: './src/runtime.tsx', builder: './src/builder.ts' },
})
