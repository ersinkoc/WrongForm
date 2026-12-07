import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createWrongformKernel, emptySchema, formSchema, parsePluginManifest, readLockedPluginInstallations } from '@wrongform/kernel'
import { buildAutomaticPrintInput } from '../../src/services/documents/automatic-print.js'
import { loadDocumentPrintSource } from '../../src/services/documents/print-model.js'

const root = new URL('../../../../', import.meta.url)
const scope = { tenantId: `tnt_${'A'.repeat(26)}`, workspaceId: `ws_${'A'.repeat(26)}`, submissionId: 'sub_A' }
const createdAt = new Date('2026-03-16T08:30:12Z')

export const referenceNames = ['form-schema-example', 'company-application', 'verification-qr', 'rtl-page-bands'] as const
export const printNames = [...referenceNames, 'localized-field-values', 'page-bands', 'brand-header'] as const
export const verificationUrl = 'https://forms.example.test/v/1ABCDEFGHJ'

function pageBandFields(locale: 'tr' | 'ar') {
  const form = emptySchema(locale)
  const rows = Array.from({ length: locale === 'tr' ? 65 : 3 }, (_, index) => {
    const serial = index + 1
    return { id: `nd_${serial}`, key: `line_${serial}`, kind: 'field', type: 'core-fields/text', typeVersion: 1,
      label: { [locale]: locale === 'ar' ? `بند ${serial}` : `Belge satırı ${serial}` }, props: {}, layout: { span: 12 } }
  })
  return {
    schema: { ...form, pages: [{ id: 'pg_01', children: rows.map(row => row.id) }],
      nodes: Object.fromEntries(rows.map(row => [row.id, row])),
      print: { ...form.print, marginsMm: { top: 5, right: 12, bottom: 5, left: 18 },
        header: { tr: 'Belge {{ $submission.number }} · {{ $form.title }}', ar: 'وثيقة {{ $submission.number }} · {{ $form.title }}' },
        footer: { tr: 'Sayfa {{ $page }} / {{ $pages }}', ar: 'صفحة {{ $page }} / {{ $pages }}' },
      },
    },
    values: Object.fromEntries(rows.map(row => [row.key, locale === 'ar' ? 'قيمة تجريبية' : 'Örnek kayıt değeri'])),
  }
}

function localizedFields() {
  const form = emptySchema('tr')
  const field = { kind: 'field', typeVersion: 1, layout: { span: 6 } } as const
  const newYork = { ...field, type: 'core-fields/datetime', props: { timezone: 'America/New_York' } } as const
  return {
    ...form, print: { ...form.print, showAllOptions: true },
    pages: [{ id: 'pg_01', children: ['nd_01', 'nd_02', 'nd_03', 'nd_04', 'nd_05', 'nd_06', 'nd_07', 'nd_08', 'nd_09'] }],
    nodes: {
      nd_01: { ...newYork, id: 'nd_01', key: 'first_occurrence', label: { tr: 'New York · İlk saat' } },
      nd_02: { ...newYork, id: 'nd_02', key: 'second_occurrence', label: { tr: 'New York · İkinci saat' } },
      nd_03: { ...field, id: 'nd_03', type: 'core-fields/datetime', key: 'respondent_time', props: {}, label: { tr: 'Kayıt zamanı' } },
      nd_04: { ...field, id: 'nd_04', type: 'core-fields/money', key: 'amount', props: { currency: 'TRY' }, label: { tr: 'Tutar' } },
      nd_05: { ...field, id: 'nd_05', type: 'core-fields/address', key: 'address', props: { country: 'TR', useAddressOptions: true },
        label: { tr: 'Kurum adresi' }, layout: { span: 12 } },
      nd_06: { ...field, id: 'nd_06', type: 'core-fields/checkboxes', key: 'checks', label: { tr: 'Kontrol listesi' }, props: {
        options: [{ value: 'ready', label: { tr: 'Hazır' } }, { value: 'review', label: { tr: 'İnceleme gerekiyor' } }],
      } },
      nd_07: { ...field, id: 'nd_07', type: 'core-fields/computed', key: 'total', label: { tr: 'Hesaplanan toplam' },
        props: { display: 'number' }, logic: { value: '1234.125' } },
      nd_08: { ...field, id: 'nd_08', type: 'core-fields/computed', key: 'hidden_total', label: { tr: 'Gizli hesap' },
        props: { display: 'hidden' }, logic: { value: "'İç hesap sonucu'" } },
      nd_09: { ...field, id: 'nd_09', type: 'core-fields/hidden', key: 'hidden_fixture', label: { tr: 'İç alan' },
        props: {}, logic: { value: "'Gizli alan değeri'" } },
    },
  }
}

export async function buildPrintFixtures() {
  const specification = await readFile(new URL('docs/specs/04-form-schema.md', root), 'utf8')
  const example = /\n## 14\.[^\n]*\n\s*```json\n([\s\S]*?)\n```/u.exec(specification)?.[1]
  if (!example) throw new Error('The form schema example in §14 is missing')
  const companyFixture = fileURLToPath(new URL('apps/admin/test/e2e/company-form.fixture.ts', root))
  const company = v.object({ companyApplication: formSchema, companyApplicationTitle: v.string() })
    .parse(await import(companyFixture))

  const directory = await mkdtemp(join(tmpdir(), 'wrongform-visual-fixtures-'))
  try {
    await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
    const packages = await Promise.all(['core-fields', 'core-display', 'core-functions', 'locale-tr'].map(async id => {
      const source = new URL(`plugins/${id}/`, root)
      const { version, trust, permissions } = parsePluginManifest(JSON.parse(await readFile(new URL('dist/plugin.json', source), 'utf8')))
      const name = `@wrongform/plugin-${id}`
      await symlink(fileURLToPath(source), join(directory, 'node_modules', name), 'junction')
      return { id, package: name, version, trust, permissions }
    }))
    await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({
      version: 1, plugins: Object.fromEntries(packages.map(({ id, ...entry }) => [id, entry])),
    }))
    const kernel = await createWrongformKernel({ directory, plugins: await readLockedPluginInstallations(directory),
      corePackages: new Map(packages.map(entry => [entry.id, entry.package])), hookLogger: { warn() {}, error() {} },
    })
    try {
      for (const { id } of packages) {
        if (kernel.plugins.status(id)?.state !== 'ready') throw new Error(`Fixture plugin ${id} is not ready`)
      }
      const installed = packages.map(({ id, version }) => ({ id, version, candidate: `visual-${id}`, dependsOn: [] }))
      const pluginLock = Object.fromEntries(packages.map(({ id, version }) => [id, version]))
      const registry = { registries: kernel.registries,
        isCurrentPlugin: (id: string, candidate: string | null) => installed.some(row => row.id === id && row.candidate === candidate),
      }
      async function print(title: string, schema: unknown, values: object, locale = 'tr', qrUrl?: string, logoUrl?: string) {
        const row = { id: scope.submissionId, formId: `frm_${'A'.repeat(26)}`, versionId: `fv_${'A'.repeat(26)}`,
          version: 1, number: 42, status: 'new', tags: [], title, schema, values, pluginLock, createdAt,
          tenantName: 'Örnek kuruluş', tenantSettings: { timezone: 'Europe/Istanbul' }, sessionId: 'rs_A',
          locale, nowAnchor: createdAt, linkContext: { prefill: {}, url: {} }, verified: {},
        }
        const { model, fieldDefinitions } = await loadDocumentPrintSource({
          query: async sql => sql.includes('effective_tenant_plugins') ? installed : [row],
        }, registry, scope)
        const printable = logoUrl ? { ...model, tenant: { ...model.tenant, logoUrl } } : model
        const { assets, ...request } = buildAutomaticPrintInput(printable, fieldDefinitions, undefined, qrUrl)
        return { ...request, timeoutMs: 20_000,
          assets: Object.fromEntries(Object.entries(assets).map(([path, bytes]) => [path, Buffer.from(bytes).toString('base64')])) }
      }

      const bands = pageBandFields('tr')
      const rtlBands = pageBandFields('ar')
      const brandPrint = { ...emptySchema('tr').print, marginsMm: bands.schema.print.marginsMm, footer: bands.schema.print.footer }
      const logoUrl = 'data:image/png;base64,' + (await readFile(new URL('apps/admin/public/favicon.png', root))).toString('base64')
      return {
        'form-schema-example': await print('Aile bilgileri örneği', JSON.parse(example), {
          marital_status: 'married', spouse_name: 'Örnek Eş', child_count: 2,
          children: [{ name: 'Birinci satır', birth_date: '2012-02-20' }, { name: 'İkinci satır', birth_date: '2016-09-11' }],
        }),
        'company-application': await print(company.companyApplicationTitle, company.companyApplication, {
          name: 'Gizli Örnek Aday', email: 'sentetik@example.invalid', identity: '00000000000', experience: 'yes',
          jobs: [{ company: 'Örnek Atölye', position: 'Tasarımcı' }, { company: 'Deneme Stüdyosu', position: 'Araştırmacı' }],
          home_address: { country: 'TR', city: 'İstanbul', line1: 'Gizli Örnek Adres' },
          cv: [{ fileId: 'fil_A', name: 'gizli-ornek-cv.pdf', mime: 'application/pdf', size: 1024 }],
          kvkk_explicit_consent: false,
        }),
        'localized-field-values': await print('Tarih, saat ve tutar', localizedFields(), {
          first_occurrence: '2026-11-01T05:30:07Z', second_occurrence: '2026-11-01T06:30:07Z',
          respondent_time: '2026-03-16T22:15:12Z', amount: { amountMinor: 123450, currency: 'TRY' },
          address: { country: 'TR', city: '34-kadikoy', region: '34', line1: 'Örnek Sokak 1', postalCode: '34710',
            extra: { neighborhood: 'Örnek Mahalle' } },
          checks: ['ready'],
        }),
        'page-bands': await print('Çok sayfalı belge', bands.schema, bands.values),
        'brand-header': await print('Örnek başvuru belgesi', { ...bands.schema, print: brandPrint }, bands.values, 'tr', undefined, logoUrl),
        'rtl-page-bands': await print('تقرير الصفحات', rtlBands.schema, rtlBands.values, 'ar'),
        'verification-qr': await print('تقرير الصفحات', { ...rtlBands.schema, print: { ...rtlBands.schema.print, showQr: true } },
          rtlBands.values, 'ar', verificationUrl),
      }
    } finally { await kernel.stop() }
  } finally { await rm(directory, { recursive: true, force: true }) }
}
