import type { PdfOverlayDraft, PdfOverlayTemplateSerializer } from '@wrongform/plugin-sdk/client'
import type { DocumentSigningPolicy } from '@wrongform/sdk'
import { Button, Field, Input, Select } from '@wrongform/ui'
import { useMemo } from 'react'
import { RequestError, useAction, useApi } from '../../../api.js'
import { OverlayDraftProof } from './overlay-draft-proof.js'
import type { ProofDraft } from './overlay-draft-proof.js'
import { downloadPdfBlob } from './pdf-download.js'
import { signingPolicyChanged, TemplateSigning } from './template-signing.js'

type Revision = Awaited<ReturnType<ReturnType<typeof useApi>['documentTemplate']>>
type Font = PdfOverlayDraft['font']
type Placements = PdfOverlayDraft['placements']
type Mappings = PdfOverlayDraft['mappings']

export interface OverlayPublicationDraft {
  readonly name?: string
  readonly font?: Font
  readonly sign?: DocumentSigningPolicy | null
  readonly saved?: { readonly record: Revision; readonly signature: string }
}

const defaultFont: Font = { family: 'sans', sizePt: 12, color: '#182038' }
const fontFamilies = ['sans', 'serif', 'mono'] as const
const text = {
  en: {
    name: 'Template name', publish: 'Publish template', update: 'Publish new version', busy: 'Publishing…', published: 'Version published',
    invalid: 'Check the content and measurements of all boxes before publishing.', download: 'Download PDF preview', filename: 'overlay-preview.pdf',
    fonts: 'Font and color', family: 'Font family', size: 'Font size (pt)', color: 'Text color',
    sans: 'Sans serif', serif: 'Serif', mono: 'Monospace',
  },
  tr: {
    name: 'Şablon adı', publish: 'Şablonu yayımla', update: 'Yeni sürüm yayımla', busy: 'Yayımlanıyor…', published: 'Sürüm yayımlandı',
    invalid: 'Yayımlamadan önce kutuların içeriğini ve ölçülerini kontrol et.', download: 'PDF provasını indir', filename: 'yerlesim-provasi.pdf',
    fonts: 'Yazı tipi ve renk', family: 'Yazı tipi', size: 'Yazı boyutu (pt)', color: 'Metin rengi',
    sans: 'Tırnaksız', serif: 'Tırnaklı', mono: 'Eş aralıklı',
  },
} as const

export function overlayDraftSignature(placements: Placements, mappings: Mappings, draft?: OverlayPublicationDraft): string {
  return JSON.stringify([placements, [...mappings].sort(([left], [right]) => left.localeCompare(right)), draft?.name ?? '', draft?.font ?? defaultFont,
    draft?.sign ?? null])
}

export function overlayHasUnsavedChanges(placements: Placements, mappings: Mappings, draft?: OverlayPublicationDraft): boolean {
  if (draft?.saved) return overlayDraftSignature(placements, mappings, draft) !== draft.saved.signature
  return placements.length > 0 || mappings.size > 0 || draft?.name !== undefined || draft?.font !== undefined || draft?.sign != null
}

export function OverlayPublication({ formId, fileId, sourceName, pages, placements, mappings, locale, serialize, draft, changeDraft, creationKey, onPublished, proof,
  canManage }: {
  readonly formId: string
  readonly fileId: string
  readonly sourceName: string
  readonly pages: PdfOverlayDraft['pages']
  readonly placements: Placements
  readonly mappings: Mappings
  readonly locale: string
  readonly serialize: PdfOverlayTemplateSerializer
  readonly draft: OverlayPublicationDraft | undefined
  readonly changeDraft: (update: (draft: OverlayPublicationDraft) => OverlayPublicationDraft) => void
  readonly proof?: ProofDraft
  readonly onPublished?: (record: Revision) => void
  readonly creationKey: (input: unknown, scope: string) => string
  readonly canManage: boolean
}) {
  const copy = locale.startsWith('tr') ? text.tr : text.en
  const client = useApi()
  const publish = useAction()
  const preview = useAction()
  const name = draft?.name ?? sourceName.replace(/\.pdf$/iu, '').trim().slice(0, 160)
  const font = draft?.font ?? defaultFont
  const saved = draft?.saved
  const signature = useMemo(() => overlayDraftSignature(placements, mappings, draft), [placements, mappings, draft])
  const isPublished = saved?.signature === signature
  const definition = useMemo(() => serialize({ baseFileId: fileId, pages, placements, mappings, font }),
    [fileId, pages, placements, mappings, font, serialize])

  function publishTemplate() {
    if (!definition || !name.trim() || isPublished || publish.busy) return
    const sign = draft?.sign ?? null
    const input = { name: name.trim(), definition, ...(signingPolicyChanged(sign, saved?.record.value.sign ?? null) && { sign }) }
    void publish.run(async () => {
      const record = saved
        ? await client.publishDocumentTemplate(saved.record.value.id, input, saved.record.etag)
        : await client.createDocumentTemplate({ ...input, formId, kind: 'overlay' }, creationKey(input, fileId))
      changeDraft(current => ({ ...current, saved: { record, signature } }))
      onPublished?.(record)
    })
  }

  return <form className="grid min-w-0 gap-3 border-b border-(--wf-color-border) pb-4" onSubmit={event => {
    event.preventDefault()
    publishTemplate()
  }}>
    <div className="flex flex-wrap items-end gap-3">
      <Field label={copy.name} className="min-w-0 flex-1 basis-52">{control => <Input {...control} maxLength={160} value={name}
        disabled={publish.busy} onChange={event => {
          const value = event.currentTarget.value
          changeDraft(current => ({ ...current, name: value }))
        }} />}</Field>
      <Button type="submit" disabled={!definition || !name.trim() || isPublished || publish.busy}>
        {publish.busy ? copy.busy : saved ? copy.update : copy.publish}
      </Button>
      {canManage && <TemplateSigning formId={formId} value={draft?.sign ?? null} disabled={publish.busy} change={sign =>
        changeDraft(current => ({ ...current, sign }))} />}
      {proof && <OverlayDraftProof formId={formId} draft={proof} locale={locale} definition={definition} />}
      {saved && isPublished && <Button variant="secondary" disabled={preview.busy} onClick={() => {
        void preview.run(async () => {
          const blob = await client.previewDocumentTemplate(saved.record.value.id, { formId })
          downloadPdfBlob(blob, copy.filename)
        })
      }}>{copy.download}</Button>}
    </div>
    {!definition && <p className="m-0 text-sm text-(--wf-color-muted)">{copy.invalid}</p>}
    {saved && isPublished && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">
      {copy.published} · v{saved.record.value.version}
    </p>}
    <RequestError error={publish.error ?? preview.error} />
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">{copy.fonts}</summary>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <Field label={copy.family}>{control => <Select value={font.family} triggerProps={control} disabled={publish.busy}
          options={fontFamilies.map(value => ({ value, label: copy[value] }))}
          onValueChange={value => {
            const family = fontFamilies.find(option => option === value)
            if (family) changeDraft(current => ({ ...current, font: { ...font, family } }))
          }} />}</Field>
        <Field label={copy.size}>{control => <Input {...control} type="number" step="any" min={1} max={144}
          value={font.sizePt} disabled={publish.busy} onChange={event => {
            const sizePt = event.currentTarget.valueAsNumber
            if (Number.isFinite(sizePt) && sizePt >= 1 && sizePt <= 144) changeDraft(current => ({ ...current, font: { ...font, sizePt } }))
          }} />}</Field>
        <Field label={copy.color}>{control => <Input {...control} className="max-w-24" type="color" value={font.color}
          disabled={publish.busy} onChange={event => {
            const color = event.currentTarget.value
            changeDraft(current => ({ ...current, font: { ...font, color } }))
          }} />}</Field>
      </div>
    </details>
  </form>
}
