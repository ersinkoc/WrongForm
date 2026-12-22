import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'antivirus-clamav', version: '0.1.0', engine: '>=0.9.0 <2.0.0', trust: 'core', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'ClamAV scanner', tr: 'ClamAV tarayıcısı' },
  description: { en: 'Scan private file bytes with the installation’s ClamAV daemon.', tr: 'Dosya baytlarını kurulumun özel ClamAV hizmetine taratır.' },
  contributes: ['antivirus'], permissions: [], entries: { server: './src/server.ts' },
})
