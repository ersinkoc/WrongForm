import { resolveText } from '@wrongform/plugin-sdk/client'
import type { DisplayRendererProps } from '@wrongform/plugin-sdk/client'
import { FileIcon, LocalImagePreview } from '@wrongform/ui'
import type { ImageProps } from './fields.js'

const alignments = {
  start: 'justify-start',
  center: 'justify-center',
  end: 'justify-end',
} as const

export function ContentImage({ props, mode, locale, defaultLocale, localAsset, t }: DisplayRendererProps<ImageProps>) {
  const { fileId, align } = props
  const alternative = resolveText(props.alt, locale, defaultLocale)
  const blob = fileId ? localAsset?.(fileId) : undefined
  if (!blob && mode === 'fill') return null

  return <div data-image-align={align} className={`flex min-w-0 ${alignments[align]}`}>
    {blob ? <LocalImagePreview blob={blob} label={alternative} className="h-auto max-h-[34rem] max-w-full rounded-xl object-contain" />
      : <div className="flex min-w-0 max-w-full items-center gap-2 rounded-xl border border-dashed border-(--wf-color-border) px-4 py-3 text-sm text-(--wf-color-muted)">
        <FileIcon width={16} height={16} className="shrink-0" />
        <span className="[overflow-wrap:anywhere]">{alternative || t('form.contentImageUnavailable')}</span>
      </div>}
  </div>
}
