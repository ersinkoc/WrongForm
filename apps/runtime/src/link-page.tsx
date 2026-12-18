import { Button } from '@wrongform/ui'
import { Fragment, lazy, Suspense, useSyncExternalStore } from 'react'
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

function subscribeToFragment(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

function readFragment() {
  return window.location.hash.slice(1)
}

export function isCurrentReviewProof(path: string, token: string) {
  return window.location.pathname !== path || readFragment() === token
}

export function ProofLink({ pathToken, children }: {
  readonly pathToken: string | null
  readonly children: (token: string) => ReactNode
}) {
  const fragment = useSyncExternalStore(subscribeToFragment, readFragment)
  const token = pathToken ?? fragment
  return <Fragment key={token}>{children(token)}</Fragment>
}
