import { emptySchema } from '@wrongform/kernel'
import type { PrintModel } from '@wrongform/kernel'
import { selectPrintContent } from '@wrongform/renderer/print'
import { expect, test } from 'vitest'
import { buildAutomaticPrintInput } from './automatic-print.js'

function printFixture(): PrintModel {
  const base = emptySchema('tr')
  const field = { kind: 'field' as const, type: 'sample/input' as const, typeVersion: 1, props: {}, layout: { span: 6 as const } }
  const schema: PrintModel['schema'] = {
    ...base, settings: { ...base.settings, mode: 'wizard' },
    pages: [
      { id: 'pg_01', title: { tr: 'Başvuru' }, children: ['nd_01', 'nd_02', 'nd_03', 'nd_04', 'nd_05'] },
      { id: 'pg_02', title: { tr: 'Atlanan sayfa' }, children: ['nd_08'] },
    ],
    nodes: {
      nd_01: { ...field, id: 'nd_01', key: 'name', label: { tr: 'Ad' } },
      nd_02: { ...field, id: 'nd_02', key: 'choice', label: { tr: 'Seçim' } },
      nd_03: { ...field, id: 'nd_03', key: 'internal', sensitive: true },
      nd_04: { ...field, id: 'nd_04', key: 'hidden' },
      nd_05: { ...field, id: 'nd_05', kind: 'repeat', key: 'jobs', children: ['nd_06', 'nd_07'], label: { tr: 'Deneyim' } },
      nd_06: { ...field, id: 'nd_06', key: 'company', label: { tr: 'Şirket' } },
      nd_07: { ...field, id: 'nd_07', key: 'disabled' },
      nd_08: { ...field, id: 'nd_08', key: 'skipped' },
    },
  }
  const visible = { visible: true, enabled: true, value: null, required: false, readonly: false, issues: [] }
  return {
    tenant: { name: 'Örnek kuruluş' }, form: { title: 'Ekip <başvurusu>', version: 3, locale: 'tr' },
    submission: { id: 'sub_A', number: 42, status: 'new', statusLabel: 'Yeni', createdAt: '2026-03-16T08:30:12Z' }, schema,
    values: { name: 'Ada <strong>', choice: 'yes', internal: 'Hassas', hidden: 'Gizli', skipped: 'Ulaşılmadı',
      jobs: [{ company: 'Örnek şirket', disabled: 'Pasif' }] },
    state: {
      values: {}, cells: new Map(), vars: {}, remote: [], diagnostics: [],
      pages: new Map([['pg_01', { visible: true, visited: true }], ['pg_02', { visible: true, visited: false }]]),
      nodes: new Map<string, NodeState>([
        ['nd_01', visible], ['nd_02', { ...visible, options: [{ value: 'yes', label: { tr: 'Evet' } }] }],
        ['nd_03', visible], ['nd_04', { ...visible, visible: false }], ['nd_05', visible], ['nd_06@jobs.0', visible],
        ['nd_07@jobs.0', { ...visible, enabled: false }], ['nd_08', visible],
      ]),
    },
    options: { ...base.print, paper: 'A5', orientation: 'landscape' },
  }
}

test('prepares escaped, localized print HTML in publication order from the permitted response fields', () => {
  const model = printFixture()
  const input = buildAutomaticPrintInput(model)
  expect(input).toMatchObject({ paper: 'A5', orientation: 'landscape', metadataAt: model.submission.createdAt, assets: {} })
  expect(input.html).toContain('<html lang="tr" dir="ltr">')
  expect(input.html).toContain('Ekip &lt;başvurusu&gt;')
  expect(input.html).toContain('Ada &lt;strong&gt;')
  expect(input.html).toContain('Evet')
  expect(input.html).toContain('Örnek şirket')
  expect(input.html).toContain('<section class="repeat"><h3>1</h3>')
  expect(input.html.indexOf('Ada &lt;strong&gt;')).toBeLessThan(input.html.indexOf('Örnek şirket'))
  expect(input.html).not.toMatch(/Hassas|Gizli|Ulaşılmadı|Pasif|Atlanan sayfa/u)
})

test('prints repeat rows under shared headers and honors per-row visibility and empty cells', () => {
  const base = printFixture()
  const repeat = base.schema.nodes.nd_05
  const company = base.schema.nodes.nd_06
  const job = base.schema.nodes.nd_07
  const visible = base.state.nodes.get('nd_06@jobs.0')
  if (repeat?.kind !== 'repeat' || company?.kind !== 'field' || job?.kind !== 'field' || !visible) throw new Error('Invalid print fixture')
  const model: PrintModel = {
    ...base,
    schema: { ...base.schema, nodes: { ...base.schema.nodes,
      nd_05: { ...repeat, props: { display: 'table' }, children: ['nd_06', 'nd_07', 'nd_09', 'nd_10'] },
      nd_07: { ...job, key: 'role', label: { tr: 'Görev' } },
      nd_09: { ...job, id: 'nd_09', key: 'note', label: { tr: 'Not' } },
      nd_10: { ...job, id: 'nd_10', key: 'secret', label: { tr: 'Özel etiket' }, sensitive: true },
    } },
    values: { ...base.values, jobs: [
      { company: 'İlk şirket', role: 'Gizli görev', secret: 'Özel değer' },
      { company: 'İkinci şirket', role: 'Tasarımcı' },
      { company: 'Gizli şirket' },
    ] },
    state: { ...base.state, nodes: new Map([...base.state.nodes,
      ['nd_06@jobs.1', visible], ['nd_07@jobs.1', visible], ['nd_09@jobs.1', visible], ['nd_10@jobs.0', visible],
      ['nd_06@jobs.2', { ...visible, visible: false }],
    ]) },
  }
  const { html } = buildAutomaticPrintInput(model)
  expect(html).toContain('<thead><tr><th scope="col">Şirket</th><th scope="col">Görev</th></tr></thead>')
  expect(html).toContain('<tbody><tr><td>İlk şirket</td><td></td></tr><tr><td>İkinci şirket</td><td>Tasarımcı</td></tr></tbody>')
  expect(html).not.toMatch(/Gizli görev|Gizli şirket|Özel değer|Özel etiket/u)
  const withEmpty = buildAutomaticPrintInput({ ...model, options: { ...model.options, showEmpty: true } }).html
  expect(withEmpty).toContain('<th scope="col">Not</th>')
  expect(withEmpty).toContain('<td>İkinci şirket</td><td>Tasarımcı</td><td></td>')
})

test('selects file previews using the same rules as the printed answer', () => {
  const base = printFixture()
  const attachment = (name: string) => ({ fileId: name, name: `${name}.png`, mime: 'image/png', size: 345 })
  const visible = attachment('visible')
  const repeated = attachment('repeated')
  const values = { name: visible, internal: attachment('sensitive'), hidden: attachment('hidden'),
    skipped: attachment('skipped'), jobs: [{ company: repeated, disabled: attachment('disabled') }] }
  const model = { ...base, values }
  const selection = selectPrintContent(model)
  expect(selection.attachments.map(({ ref }) => ref)).toEqual([visible, repeated])
  const { html } = buildAutomaticPrintInput(model, [], { selection, paths: new Map([['repeated', 'attachments/repeated.png']]), assets: {} })
  expect(html).toContain('<img src="attachments/repeated.png" alt=""/>')
  expect(html).toContain('visible.png')
  expect(html).not.toMatch(/sensitive\.png|hidden\.png|skipped\.png|disabled\.png/u)
  expect(buildAutomaticPrintInput({ ...model, form: { ...model.form, locale: 'x-fixture' } }).html).toContain('345 bytes')
})
import type { NodeState } from '@wrongform/engine'
