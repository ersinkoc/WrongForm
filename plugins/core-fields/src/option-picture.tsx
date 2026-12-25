import type { FieldRendererProps, Option } from '@wrongform/plugin-sdk/client'
import { LocalImagePreview } from '@wrongform/ui'
import { useEffect, useState } from 'react'
import { localizedText } from './localized-text.js'

type LoadMedia = NonNullable<FieldRendererProps<unknown, unknown>['loadMedia']>

const frame = {
  gridArea: 'media', display: 'grid', placeItems: 'center', boxSizing: 'border-box', inlineSize: '100%', minInlineSize: 0, aspectRatio: '4 / 3',
  overflow: 'hidden', borderRadius: 'var(--wf-radius-small)', background: 'var(--wf-color-background)',
} as const

function OptionPicture({ id, alt, load }: { readonly id: string; readonly alt: string; readonly load: LoadMedia }) {
  const [picture, setPicture] = useState<Blob | 'failed'>()
  useEffect(() => {
    const request = new AbortController()
    void load(id, request.signal).then(blob => {
      if (!request.signal.aborted) setPicture(blob)
    }, () => {
      if (!request.signal.aborted) setPicture('failed')
    })
    return () => request.abort()
  }, [id, load])
  // The alternative text takes the place of a picture that is still loading or did not arrive.
  return <span style={frame}>{picture instanceof Blob
    ? <LocalImagePreview blob={picture} label={alt} width={480} height={360} scaleToFit className="" />
    : <PictureText alt={alt} />}</span>
}

function PictureText({ alt }: { readonly alt: string }) {
  return <span style={{ padding: 'var(--wf-space-2)', color: 'var(--wf-color-muted)', fontSize: 'var(--wf-font-size-small)', textAlign: 'center', overflowWrap: 'anywhere' }}>{alt}</span>
}

export function optionPictures(options: readonly Option[], { locale, loadMedia }: Pick<FieldRendererProps<unknown, unknown>, 'locale' | 'loadMedia'>) {
  const byValue = new Map(options.map(option => [option.value, option]))
  return ({ value }: { readonly value: string }) => {
    const { image, alt = {} } = byValue.get(value) ?? {}
    if (!image) return null
    const text = localizedText(alt, locale)
    return loadMedia ? <OptionPicture key={image} id={image} alt={text} load={loadMedia} /> : <span style={frame}><PictureText alt={text} /></span>
  }
}
