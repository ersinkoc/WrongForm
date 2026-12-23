import { v } from '@oxog/vld'
import { createRegistryCatalog, emptySchema } from '@wrongform/kernel'
import type { PrintModel } from '@wrongform/kernel'
import { selectPrintContent } from '@wrongform/renderer/print'
import { expect, test } from 'vitest'
import { enabledFields } from '../builder-catalog/contributions.js'
import { buildAutomaticPrintInput, selectDocumentPrintContent } from './automatic-print.js'
import { projectDocumentPrintScope } from './print-projection.js'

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
  expect(input.headerHtml).toContain('Ekip &lt;başvurusu&gt;')
  expect(input).not.toHaveProperty('footerHtml')
  expect(input.html).toContain('<html lang="tr" dir="ltr">')
  expect(input.html).toContain('Ekip &lt;başvurusu&gt;')
  expect(input.html).toContain('Ada &lt;strong&gt;')
  expect(input.html).toContain('Evet')
  expect(input.html).toContain('Örnek şirket')
  expect(input.html).toContain('<section class="repeat"><h3>1</h3>')
  expect(input.html.indexOf('Ada &lt;strong&gt;')).toBeLessThan(input.html.indexOf('Örnek şirket'))
  expect(input.html).not.toMatch(/Hassas|Gizli|Ulaşılmadı|Pasif|Atlanan sayfa/u)
})

test('escapes localized page bands and reserves space for real Chromium counters', () => {
  const base = printFixture()
  const { headerHtml, footerHtml, marginsMm, html } = buildAutomaticPrintInput({ ...base,
    form: { ...base.form, locale: 'ar' },
    schema: { ...base.schema, print: { ...base.schema.print,
      header: { tr: '{{ $form.title }} · {{ $submission.number }}', ar: 'وثيقة {{ $form.title }} · {{ $submission.number }}' },
      footer: { tr: 'Sayfa {{ $page }} / {{ $pages }} {{ company }}' },
    } },
    options: { ...base.options, marginsMm: { top: 2, right: 12, bottom: 3, left: 18 } },
  })
  expect(headerHtml).toContain('dir="rtl"')
  expect(headerHtml).toContain('padding-inline-start:12mm;padding-inline-end:18mm')
  expect(headerHtml).toContain('وثيقة Ekip &lt;başvurusu&gt; · 42')
  expect(footerHtml).toContain('Sayfa <span class="pageNumber"></span> / <span class="totalPages"></span> {{ company }}')
  expect(marginsMm).toEqual({ top: 10, right: 12, bottom: 10, left: 18 })
  expect(html).not.toContain('class="pageNumber"')
})

test('ignores a blank band and retains an explicitly larger page margin', () => {
  const base = printFixture()
  const input = buildAutomaticPrintInput({ ...base,
    schema: { ...base.schema, print: { ...base.schema.print, header: { tr: '   ' }, footer: { tr: 'Altbilgi' } } },
    options: { ...base.options, marginsMm: { top: 2, right: 12, bottom: 25, left: 18 } },
  })
  expect(input.headerHtml).toBeUndefined()
  expect(input.footerHtml).toContain('Altbilgi')
  expect(input.marginsMm).toEqual({ top: 2, right: 12, bottom: 25, left: 18 })
})

test('repeats a default title and embedded logo with the print reading direction', () => {
  const base = printFixture()
  const brand = 'data:image/png;base64,ZW1wdHk='
  const model = { ...base, form: { ...base.form, locale: 'ar', title: 'نموذج {{ $page }}' },
    tenant: { ...base.tenant, logoUrl: brand } }
  const { headerHtml, marginsMm } = buildAutomaticPrintInput(model)
  expect(headerHtml).toContain('dir="rtl"')
  expect(headerHtml).toContain('نموذج {{ $page }}')
  expect(headerHtml).toContain(brand)
  expect(headerHtml).not.toContain('class="pageNumber"')
  expect(marginsMm.top).toBe(15)
  const custom = buildAutomaticPrintInput({ ...model,
    schema: { ...model.schema, print: { ...model.schema.print, header: { tr: 'Belge kaydı' } } },
  }).headerHtml
  expect(custom).toContain('Belge kaydı')
  expect(custom).not.toContain(brand)
  expect(buildAutomaticPrintInput({ ...model, tenant: { ...model.tenant, logoUrl: 'https://example.test/brand.png' } }).headerHtml)
    .not.toContain('https://example.test')
})

test('embeds a physically sized verification QR only for enabled publications', () => {
  const base = printFixture()
  const url = 'https://forms.example.test/v/1ABCDEFGHJ'
  const qr = buildAutomaticPrintInput({ ...base,
    schema: { ...base.schema, print: { ...base.schema.print, showQr: true } },
  }, [], undefined, url)
  expect(qr.footerHtml).toContain('src="data:image/svg+xml;base64,')
  expect(qr.footerHtml).toContain('width:25mm;height:25mm')
  expect(qr.marginsMm.bottom).toBe(32)
  expect(qr.html).not.toContain(url)
  expect(buildAutomaticPrintInput(base, [], undefined, url)).toEqual(buildAutomaticPrintInput(base))
})

test('omits design-only fields and their assets before composing the PDF', () => {
  const base = printFixture()
  const field = base.schema.nodes.nd_01
  if (field?.kind !== 'field') throw new Error('Invalid print fixture')
  const model: PrintModel = { ...base, schema: { ...base.schema, nodes: { ...base.schema.nodes,
    nd_01: { ...field, props: { hidden: true }, label: { tr: 'Gizli hesap' } },
  } }, values: { ...base.values, name: { fileId: 'fil_A', mime: 'image/png', name: 'internal.png', size: 10 } } }
  const registries = createRegistryCatalog(() => new Set(['sample']))
  const propsSchema = v.strictObject({ hidden: v.boolean().default(false) })
  const definition = { name: 'input', kind: 'field', version: 1, propsSchema, designOnly: ({ hidden }: v.infer<typeof propsSchema>) => hidden }
  registries.fields.register('sample', definition)
  const fields = enabledFields(registries, new Set(['sample']))
  expect(selectDocumentPrintContent(model, fields).attachments).toEqual([])
  expect(buildAutomaticPrintInput(model, fields).html).not.toMatch(/Gizli hesap|internal\.png/u)
  expect(buildAutomaticPrintInput(model, fields).html).toContain('Örnek şirket')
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

test('prints a registered field table and preserves the publication scope and empty-field policy', () => {
  const base = printFixture()
  const field = base.schema.nodes.nd_01
  if (field?.kind !== 'field') throw new Error('Invalid print fixture')
  const model: PrintModel = { ...base, schema: { ...base.schema, nodes: { ...base.schema.nodes,
    nd_01: { ...field, type: 'sample/matrix', typeVersion: 2, key: 'matrix', label: { tr: 'Değerlendirme' } },
    nd_03: { ...field, id: 'nd_03', type: 'sample/matrix', typeVersion: 2, key: 'secret', sensitive: true },
  } }, values: { ...base.values, matrix: 'visible', secret: 'private' } }
  const registries = createRegistryCatalog(() => new Set(['sample']))
  const definition = { name: 'matrix', kind: 'field', version: 2, propsSchema: v.strictObject({}),
    fieldPrint(value: unknown, props: unknown, context: { locale: string; defaultLocale: string; showEmpty: boolean }) {
      expect(props).toEqual({})
      expect(context).toMatchObject({ locale: 'tr', defaultLocale: 'tr' })
      expect(value).not.toBe('private')
      return value || context.showEmpty ? { rows: [{ label: 'Bakım <A>', values: value ? ['İyi', 'Tamam'] : [] }] } : null
    },
  }
  registries.fields.register('sample', definition)
  const fields = enabledFields(registries, new Set(['sample']))
  const { html } = buildAutomaticPrintInput(model, fields)
  expect(html).toContain('<table class="print-answer-table" aria-label="Değerlendirme">')
  expect(html).toContain('<th scope="row">Bakım &lt;A&gt;</th><td>İyi\nTamam</td>')
  expect(html).not.toContain('private')
  const empty = { ...model, values: {} }
  expect(buildAutomaticPrintInput(empty, fields).html).not.toContain('aria-label="Değerlendirme"')
  expect(buildAutomaticPrintInput({ ...empty, options: { ...empty.options, showEmpty: true } }, fields).html).toContain('<td>—</td>')
  expect(buildAutomaticPrintInput(model).html).not.toContain('aria-label="Değerlendirme"')
})

test('escapes a field printer’s plain text and falls back only for an undefined result', () => {
  const model = printFixture()
  const registries = createRegistryCatalog(() => new Set(['sample']))
  const definition = {
    name: 'input', kind: 'field', version: 1, propsSchema: v.strictObject({}),
    fieldPrint(value: unknown) {
      expect(value).not.toBe('Hassas')
      if (value === model.values.name) return '29 Şub 2024 <takvim>'
      if (value === 'blank') return ''
    },
    export: { cells: () => ['ISO yedeği'] },
  }
  registries.fields.register('sample', definition)
  const fields = enabledFields(registries, new Set(['sample']))
  const { html } = buildAutomaticPrintInput(model, fields)
  expect(html).toContain('<dt>Ad</dt><dd>29 Şub 2024 &lt;takvim&gt;</dd>')
  expect(html).toContain('<dt>Şirket</dt><dd>ISO yedeği</dd>')
  const blank = { ...model, values: { ...model.values, name: 'blank' } }
  expect(buildAutomaticPrintInput(blank, fields).html).not.toContain('<dt>Ad</dt>')
  expect(buildAutomaticPrintInput({ ...blank, options: { ...blank.options, showEmpty: true } }, fields).html).toContain('<dt>Ad</dt><dd></dd>')
})

test('prints only visible static blocks registered for the published type version', () => {
  const base = printFixture()
  const visible = base.state.nodes.get('nd_01') ?? expect.unreachable()
  const display = (id: `nd_${string}`, content: string, typeVersion = 2) => ({
    id, kind: 'display' as const, type: 'sample/note' as const, props: { content }, typeVersion, layout: { span: 12 as const },
  })
  const model: PrintModel = { ...base,
    schema: { ...base.schema,
      nodes: {
        nd_01: display('nd_01', 'Bölüm <A>'),
        nd_02: { ...display('nd_02', 'Baskıda gizli'), print: { hidden: true } },
        nd_03: display('nd_03', 'Devre dışı'),
        nd_04: display('nd_04', 'Eski sürüm', 1),
        nd_05: display('nd_05', 'Görünmüyor'),
        nd_08: display('nd_08', 'Atlanan içerik'),
      },
    }, state: { ...base.state, nodes: new Map(Object.entries({
      nd_01: visible, nd_02: visible, nd_03: { ...visible, enabled: false }, nd_04: visible,
      nd_05: { ...visible, visible: false }, nd_08: visible,
    })) },
  }
  const registries = createRegistryCatalog(() => new Set(['sample']))
  const propsSchema = v.strictObject({ content: v.string() })
  const definition = { name: 'note', kind: 'display', version: 2, propsSchema,
    displayPrint: ({ content }: v.infer<typeof propsSchema>, locale: string) => ({ kind: 'heading', level: 3, text: `${content} (${locale})` }),
  }
  registries.fields.register('sample', definition)
  const definitions = enabledFields(registries, new Set(['sample']))
  const { html } = buildAutomaticPrintInput(model, definitions)
  expect(html).toContain('<h3>Bölüm &lt;A&gt; (tr)</h3>')
  expect(html).not.toMatch(/Baskıda gizli|Devre dışı|Eski sürüm|Görünmüyor|Atlanan içerik/u)
  expect(buildAutomaticPrintInput(model).html).not.toContain('Bölüm &lt;A&gt;')
})
import type { NodeState } from '@wrongform/engine'

test('projects only printable values and scopes field lookup to the current repeat row', () => {
  const model = printFixture()
  const projection = projectDocumentPrintScope(model, [])
  expect(projection.values).toEqual({ name: 'Ada <strong>', choice: 'yes', jobs: [{ company: 'Örnek şirket' }] })
  const scope = { values: projection.values, context: {} }
  expect(projection.readField('name', scope)).toMatchObject({ label: 'Ad', value: 'Ada <strong>' })
  expect(projection.readField('choice', scope)).toMatchObject({ label: 'Seçim', value: 'Evet' })
  expect(projection.readField('internal', scope)).toBeUndefined()
  const jobs = projection.values.jobs
  if (!Array.isArray(jobs) || !jobs[0]) expect.unreachable('Expected the projected repeat row')
  const row = { ...scope, context: { item: jobs[0] } }
  expect(projection.readField('company', row)?.value).toBe('Örnek şirket')
  expect(projection.readField('disabled', row)).toBeUndefined()
  expect(projection.readField('name', row)).toBeUndefined()
  expect(projection.readField('company', scope)).toBeUndefined()
})

test('drops fields suppressed by their published print contribution from the WFX values', () => {
  const base = printFixture()
  const model: PrintModel = { ...base, schema: { ...base.schema, nodes: { ...base.schema.nodes,
    nd_01: { id: 'nd_01', kind: 'field', type: 'sample/suppressed', typeVersion: 1, key: 'name', props: {}, layout: { span: 6 } },
  } } }
  const registries = createRegistryCatalog(() => new Set(['sample']))
  const suppressed = { name: 'suppressed', kind: 'field', version: 1, propsSchema: v.strictObject({}), fieldPrint: () => null }
  registries.fields.register('sample', suppressed)
  const fields = enabledFields(registries, new Set(['sample']))
  const projection = projectDocumentPrintScope(model, fields)
  expect(projection.values).not.toHaveProperty('name')
  expect(projection.readField('name', { values: projection.values, context: {} })).toBeUndefined()
  expect(projection.values).toHaveProperty('choice', 'yes')
})

test('applies print conditions to every PDF layout and refuses a condition that failed', () => {
  const base = printFixture()
  const withCondition = (printHidden: boolean, diagnostics: PrintModel['state']['diagnostics'] = []): PrintModel => {
    const name = base.schema.nodes.nd_01
    const state = base.state.nodes.get('nd_01')
    if (name?.kind !== 'field' || !state) throw new Error('Invalid print fixture')
    return { ...base,
      schema: { ...base.schema, nodes: { ...base.schema.nodes, nd_01: { ...name, print: { hidden: "choice == 'yes'" } } } },
      state: { ...base.state, diagnostics, nodes: new Map([...base.state.nodes, ['nd_01', { ...state, printHidden }]]) } }
  }
  const hidden = withCondition(true)
  expect(buildAutomaticPrintInput(hidden).html).not.toContain('Ada &lt;strong&gt;')
  // Designed and overlay templates read their values from this projection.
  const projection = projectDocumentPrintScope(hidden, [])
  expect(projection.values).not.toHaveProperty('name')
  expect(projection.readField('name', { values: projection.values, context: {} })).toBeUndefined()
  const shown = withCondition(false)
  expect(buildAutomaticPrintInput(shown).html).toContain('Ada &lt;strong&gt;')
  expect(projectDocumentPrintScope(shown, []).values).toHaveProperty('name')
  const failed = withCondition(false, [{ code: 'expr.runtime', cell: 'nd_01.printHidden' }])
  expect(() => selectDocumentPrintContent(failed, [])).toThrow(expect.objectContaining({ code: 'validation.print_condition' }))
})
