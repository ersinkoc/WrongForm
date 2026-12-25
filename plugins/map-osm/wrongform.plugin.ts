import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'map-osm', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'OpenStreetMap', tr: 'OpenStreetMap' },
  description: { en: 'Map and place search from an OpenStreetMap-compatible service.', tr: 'OpenStreetMap uyumlu bir hizmetten harita ve yer araması.' },
  contributes: ['mapProviders'], permissions: [], entries: { server: './src/server.ts' },
})
