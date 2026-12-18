import { Button } from '@wrongform/ui'
import { lazy, Suspense } from 'react'
import type { ComponentType, ReactNode } from 'react'

const messages = {
  en: { opening: 'Opening link…', unavailable: 'This link could not be opened.', reload: 'Reload page' },
  tr: { opening: 'Bağlantı açılıyor…', unavailable: 'Bu bağlantı açılamadı.', reload: 'Sayfayı yenile' },
} as const

type LinkPageLanguage = keyof typeof messages
type LinkPageProps = { readonly language: LinkPageLanguage }

const layout = 'mx-auto grid max-w-2xl justify-items-start gap-4 p-6'

function UnavailableLink({ language }: LinkPageProps) {
  const copy = messages[language]
  return <main className={layout}>
    <p role="alert">{copy.unavailable}</p>
    <Button onClick={() => window.location.reload()}>{copy.reload}</Button>
  </main>
}

export function lazyLinkPage<Props extends LinkPageProps>(load: () => Promise<ComponentType<Props>>) {
  return lazy(async () => {
    try { return { default: await load() } }
    catch { return { default: UnavailableLink } }
  })
}

export function LinkPage({ language, children }: LinkPageProps & { readonly children: ReactNode }) {
  return <Suspense fallback={<main className={layout}><p role="status">{messages[language].opening}</p></main>}>
    {children}
  </Suspense>
}
