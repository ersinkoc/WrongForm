import { createWrongformClient, csrfFromCookie, WrongformApiError } from '@wrongform/sdk'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { WrongformClient } from '@wrongform/sdk'
import type { ReactNode } from 'react'
import { useMessages } from './i18n.js'
import type { Message } from './i18n.js'
import styles from './app.module.css'

const ApiContext = createContext<WrongformClient | null>(null)

export function ApiProvider({ children }: { readonly children: ReactNode }) {
  const [client] = useState(() => createWrongformClient({ csrfToken: () => csrfFromCookie(document.cookie) }))
  return <ApiContext value={client}>{children}</ApiContext>
}

export function useApi(): WrongformClient {
  const value = useContext(ApiContext)
  if (!value) throw new Error('Missing WrongForm client')
  return value
}

function errorKey(error: unknown): Message {
  if (!(error instanceof WrongformApiError)) return 'error.generic'
  switch (error.code) {
    case 'auth.invalid_credentials': return 'error.credentials'
    case 'auth.invalid_mfa': return 'error.factor'
    case 'rate_limited': return 'error.rate'
    case 'auth.csrf_invalid':
    case 'auth.unauthenticated': return 'error.session'
    case 'auth.forbidden':
    case 'tenant.suspended': return 'error.forbidden'
    case 'invitation.not_found': return 'error.invitation'
    case 'conflict.totp_enrolled': return 'error.enrolled'
    case 'plugin.unavailable': return 'error.unavailable'
    default: return 'error.generic'
  }
}

export function RequestError({ error }: { readonly error: unknown }) {
  const { t } = useMessages()
  return error ? <p className={styles.error} role="alert">{t(errorKey(error))}</p> : null
}

export function useAction() {
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  async function run(action: () => Promise<void>) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError(null)
    try { await action() } catch (failure) { setError(failure) }
    finally { pending.current = false; setBusy(false) }
  }
  return { busy, error, run }
}

export type Resource<T> = { readonly kind: 'loading' } | { readonly kind: 'error'; readonly error: unknown } | { readonly kind: 'ready'; readonly value: T }

export function useResource<T>(load: (signal: AbortSignal) => Promise<T>): [Resource<T>, () => void] {
  const [version, changeVersion] = useState(0)
  const [result, setResult] = useState<Resource<T>>({ kind: 'loading' })
  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal).then(value => {
      if (!controller.signal.aborted) setResult({ kind: 'ready', value })
    }, error => {
      if (!controller.signal.aborted) setResult({ kind: 'error', error })
    })
    return () => controller.abort()
  }, [load, version])
  return [result, () => { setResult({ kind: 'loading' }); changeVersion(previous => previous + 1) }]
}
