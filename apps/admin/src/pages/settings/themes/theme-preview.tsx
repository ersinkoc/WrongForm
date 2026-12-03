import { FormMediaView } from '@wrongform/renderer'
import type { FormViewProps } from '@wrongform/renderer'
import type { ThemeTokens } from '@wrongform/sdk'
import { Card, installScopedThemeCss, LocalImagePreview, RadioGroup, themeAttributes } from '@wrongform/ui'
import { useLayoutEffect, useRef, useState } from 'react'
import { useMessages } from '../../../i18n.js'
import type { Message } from '../../../i18n.js'

export type PreviewScheme = 'light' | 'dark'

export function hexColor(value: string): string | undefined {
  if (!/^#(?:[\da-f]{3}|[\da-f]{6})$/iu.test(value)) return
  return value.length === 4 ? '#' + [...value.slice(1)].map(character => character.repeat(2)).join('') : value
}

function luminance(value: string) {
  const hex = hexColor(value)
  if (!hex) return
  const channels = [1, 3, 5].map(offset => {
    const channel = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  const [red = 0, green = 0, blue = 0] = channels
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

function contrast(first: string, second: string): number | undefined {
  const a = luminance(first)
  const b = luminance(second)
  if (a !== undefined && b !== undefined) return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

const pairs = [
  { label: 'themes.contrastButton', foreground: 'primary-contrast', background: 'primary' },
  { label: 'themes.contrastText', foreground: 'text', background: 'background' },
] as const

export function ThemePreview({ tokens, scheme, onScheme, css, loadMedia, logoId, backgroundId }: {
  readonly tokens: ThemeTokens
  readonly scheme: PreviewScheme
  readonly onScheme: (scheme: PreviewScheme) => void
  readonly css: string
  readonly loadMedia: FormViewProps['loadMedia']
  readonly logoId: string | undefined
  readonly backgroundId: string | undefined
}) {
  const { t, locale } = useMessages()
  const translate = (key: string) => t(key as Message)
  const canvas = useRef<HTMLDivElement>(null)
  const [ratios, setRatios] = useState<readonly (number | undefined)[]>([])
  const { layout, colors, ...options } = tokens
  const light = {
    ...colors?.light,
    ...(layout?.background?.kind === 'color' && { background: layout.background.value }),
  }
  const appearance = themeAttributes({ ...options, colors: { ...colors, light }, mode: scheme })

  useLayoutEffect(() => css ? installScopedThemeCss(css, document) : undefined, [css])
  useLayoutEffect(() => {
    if (!canvas.current) return
    const style = getComputedStyle(canvas.current)
    const color = (name: string) => style.getPropertyValue(`--wf-color-${name}`).trim()
    setRatios(pairs.map(pair => contrast(color(pair.foreground), color(pair.background))))
  }, [tokens, scheme])

  return <section id="theme-preview" aria-label={t('themes.preview')} className="grid min-w-0 scroll-mt-24 content-start gap-4 xl:sticky xl:top-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="m-0 text-lg font-semibold">{t('themes.preview')}</h2>
      <RadioGroup value={scheme} aria-label={t('themes.previewMode')} columns={2} orientation="horizontal"
        onValueChange={value => onScheme(value === 'dark' ? 'dark' : 'light')}
        options={[{ value: 'light', label: t('themes.light') }, { value: 'dark', label: t('themes.dark') }]} />
    </div>
    <div ref={canvas} {...appearance} aria-hidden="true"
      className="relative isolate min-w-0 overflow-hidden rounded-3xl border border-[color-mix(in_srgb,var(--wf-color-border)_45%,transparent)] bg-(--wf-color-background) p-4 text-(--wf-color-text) sm:p-8 lg:p-10"
      data-wf-theme-preview>
      {backgroundId && loadMedia && <FormMediaView key={'background:' + backgroundId} id={backgroundId} load={loadMedia} t={translate} edit={false} quiet>
        {blob => <div data-wf-theme-image="background" className="pointer-events-none absolute inset-0 -z-10">
          <LocalImagePreview blob={blob} className="size-full object-cover" />
        </div>}
      </FormMediaView>}
      <div className={`wf-form grid w-full min-w-0 gap-4 ${layout?.align === 'left' ? 'me-auto' : 'mx-auto'}`}
        style={{ maxInlineSize: layout?.maxWidth, fontFamily: 'var(--wf-font-family)', fontSize: 'var(--wf-font-size-base)' }}>
        {logoId && loadMedia && <FormMediaView key={'logo:' + logoId} id={logoId} load={loadMedia} t={translate} edit={false} quiet>
          {blob => <div data-wf-theme-image="logo"><LocalImagePreview blob={blob}
            className="h-auto max-h-16 w-auto max-w-full object-contain" /></div>}
        </FormMediaView>}
        <div className="grid gap-1">
          <div className="text-[1.4em] font-semibold tracking-tight">{t('themes.sampleTitle')}</div>
          <p className="m-0 text-[.875em] text-(--wf-color-muted)">{t('themes.sampleDescription')}</p>
        </div>
        <div className="grid gap-4 rounded-(--wf-radius) border border-(--wf-color-border) bg-(--wf-color-surface) p-4 shadow-sm sm:p-6">
          <div className="grid gap-1">
            <div className="text-[.875em] font-semibold">{t('themes.sampleLabel')}</div>
            <div className="flex min-h-(--wf-control-size) items-center rounded-(--wf-radius) border border-(--wf-color-border) px-3 text-[.875em] text-(--wf-color-muted)">
              {t('themes.samplePlaceholder')}
            </div>
          </div>
          <div className="grid gap-1">
            <div className="text-[.875em] font-semibold">{t('themes.sampleNotes')}</div>
            <div className="h-16 rounded-(--wf-radius) border border-(--wf-color-border)" />
          </div>
          <div className="flex min-h-(--wf-control-size) items-center justify-center justify-self-end rounded-(--wf-radius) bg-(--wf-color-primary) px-4 font-semibold text-(--wf-color-primary-contrast)">
            {t('themes.sampleSubmit')}
          </div>
        </div>
      </div>
    </div>
    <Card className="grid min-w-0 gap-2">
      <h3 className="m-0 text-sm font-semibold">{t(backgroundId ? 'themes.paletteContrast' : 'themes.contrast')}</h3>
      <dl className="m-0 grid gap-2 text-sm sm:grid-cols-2">
        {pairs.map(({ label }, index) => {
          const ratio = ratios[index]
          return <div key={label} className="grid gap-0.5">
            <dt className="text-(--wf-color-muted)">{t(label)}</dt>
            <dd className={`m-0 font-medium ${ratio !== undefined && ratio < 4.5 ? 'text-(--wf-color-danger)' : ''}`}>
              {ratio === undefined ? '—' : t(ratio < 4.5 ? 'themes.contrastLow' : 'themes.contrastPass',
                { ratio: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(ratio) })}
            </dd>
          </div>
        })}
      </dl>
    </Card>
  </section>
}
