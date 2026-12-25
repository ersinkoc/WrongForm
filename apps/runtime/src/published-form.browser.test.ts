import type { RespondentBootstrap } from '@wrongform/sdk'
import { expect, test } from 'vitest'
import { loadPublishedForm } from './published-form.js'

test('evaluates a pinned tenant function in the published browser engine', async () => {
  const script = document.createElement('script')
  script.type = 'importmap'
  script.textContent = '{"imports":{},"integrity":{}}'
  document.head.append(script)
  try {
    const nowAnchor = '2026-03-16T12:15:00Z'
    const bootstrap: RespondentBootstrap = {
      session: { id: 'rs_' + '1'.repeat(26), nowAnchor, timezone: 'UTC', locale: 'en', expiresAt: '2026-03-17T12:15:00Z' },
      form: { id: 'frm_' + '1'.repeat(26), versionId: 'fv_' + '1'.repeat(26), version: 1, title: 'Published form', schema: {
        schemaVersion: 1,
        settings: { defaultLocale: 'en', locales: ['en'], mode: 'single', saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 },
          limits: { onePer: 'none' }, antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false } },
        pages: [{ id: 'pg_11111111111111111111111111', children: [] }], nodes: {}, variables: [], plugins: {},
        print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
        submit: { confirmation: { kind: 'message', title: { en: 'Done' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
      } },
      registry: { plugins: [], tenantScripts: [{ name: 'price', source: 'export default ([value, digits]) => Number(value.toFixed(digits))' }] },
      theme: {}, messages: {}, verified: {}, initialValues: {}, lockedKeys: [], linkContext: { prefill: {}, url: {} },
    }
    const form = await loadPublishedForm(bootstrap)
    expect(form.engine.interpolate({ en: '{{ tenant.price(9.987, 2) }}' })).toBe('9.99')

    const pages = Array.from({ length: 6 }, (_, index) => ({ id: `pg_${String(index + 1).repeat(26)}` as const, children: [] }))
    const { schema } = bootstrap.form
    const shuffled = { ...bootstrap, form: { ...bootstrap.form, schema: { ...schema, pages, settings: { ...schema.settings, mode: 'wizard' as const, shufflePages: true } } } }
    const order = async (id: string, locale: string) => {
      const { schema: shown } = await loadPublishedForm({ ...shuffled, session: { ...bootstrap.session, id, locale } })
      return shown.pages.map(page => page.id).join()
    }
    const seen = await order(bootstrap.session.id, 'en')
    // packages/schema/src/shuffle.test.ts expects the same order in Node.
    expect(seen).toBe([3, 2, 5, 1, 6, 4].map(number => `pg_${String(number).repeat(26)}`).join())
    expect(await order(bootstrap.session.id, 'tr')).toBe(seen)
    expect(await order('rs_' + '2'.repeat(26), 'en')).not.toBe(seen)

    const ordinary = await loadPublishedForm({ ...bootstrap, registry: { plugins: [] } })
    expect(ordinary.registry.engineRegistry.functions?.has('tenant.price')).toBe(false)
  } finally { script.remove() }
})
