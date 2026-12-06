import type { PrintModel } from '@wrongform/plugin-sdk/client'
import { localeDirection, parseInterpolation, resolveText } from '@wrongform/schema'

export function PrintPageBand({ model, kind }: { readonly model: PrintModel; readonly kind: 'header' | 'footer' }) {
  const { locale, title } = model.form
  const template = model.schema.print[kind]
  const text = template && resolveText(template, locale, model.schema.settings.defaultLocale).trim()
  if (!text) return null

  const direction = localeDirection(locale)
  const { left, right } = model.options.marginsMm
  return <div dir={direction} lang={locale} style={{
    boxSizing: 'border-box', width: '100%', color: '#38536c', fontFamily: 'Noto Sans, sans-serif', fontSize: '9pt',
    lineHeight: '5mm', paddingInlineStart: `${direction === 'rtl' ? right : left}mm`,
    paddingInlineEnd: `${direction === 'rtl' ? left : right}mm`, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
    textAlign: kind === 'header' ? 'start' : 'end',
  }}>
    {parseInterpolation(text).map((part, index) => {
      if (part.kind === 'text') return part.value
      switch (part.source) {
        case '$form.title': return title
        case '$submission.number': return String(model.submission.number)
        case '$page': return <span key={index} className="pageNumber" />
        case '$pages': return <span key={index} className="totalPages" />
        default: return `{{ ${part.source} }}`
      }
    })}
  </div>
}
