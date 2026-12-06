import type { PrintModel } from '@wrongform/plugin-sdk/client'
import { localeDirection, parseInterpolation, resolveText } from '@wrongform/schema'
import { PrintVerificationQr } from './qr.js'

export function PrintPageBand({ model, kind, verificationUrl }: {
  readonly model: PrintModel
  readonly kind: 'header' | 'footer'
  readonly verificationUrl?: string
}) {
  const { locale, title } = model.form
  const template = model.schema.print[kind]
  const useDefaultHeader = kind === 'header' && template === undefined
  const text = useDefaultHeader ? title.trim() : template && resolveText(template, locale, model.schema.settings.defaultLocale).trim()
  const logo = useDefaultHeader && model.tenant.logoUrl && /^data:image\/(?:png|jpeg|webp);base64,/u.test(model.tenant.logoUrl)
    ? model.tenant.logoUrl : undefined
  const qrUrl = kind === 'footer' && model.schema.print.showQr ? verificationUrl : undefined
  if (!text && !qrUrl && !logo) return null

  const direction = localeDirection(locale)
  const { left, right } = model.options.marginsMm
  const content = !text || useDefaultHeader ? text : parseInterpolation(text).map((part, index) => {
    if (part.kind === 'text') return part.value
    switch (part.source) {
      case '$form.title': return title
      case '$submission.number': return String(model.submission.number)
      case '$page': return <span key={index} className="pageNumber" />
      case '$pages': return <span key={index} className="totalPages" />
      default: return `{{ ${part.source} }}`
    }
  })
  return <div dir={direction} lang={locale} style={{
    boxSizing: 'border-box', width: '100%', color: '#38536c', fontFamily: 'Noto Sans, sans-serif', fontSize: '9pt',
    lineHeight: '5mm', paddingInlineStart: `${direction === 'rtl' ? right : left}mm`,
    paddingInlineEnd: `${direction === 'rtl' ? left : right}mm`, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
    textAlign: kind === 'header' ? 'start' : 'end',
    ...(logo && { display: 'flex', alignItems: 'center', gap: '2mm' }),
    ...(qrUrl && { position: 'relative', height: '25mm', paddingRight: `${right + 28}mm`, paddingTop: '10mm' }),
  }}>
    {logo && <img alt="" src={logo} style={{ maxWidth: '20mm', maxHeight: '6mm', objectFit: 'contain', flexShrink: 0 }} />}
    {logo ? <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{content}</span> : content}
    {qrUrl && <PrintVerificationQr url={qrUrl} rightMm={right} />}
  </div>
}
