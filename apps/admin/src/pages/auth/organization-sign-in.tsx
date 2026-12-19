import { WrongformApiError } from '@wrongform/sdk'
import { Accordion, Button, Field, Input } from '@wrongform/ui'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { organizationSlug } from '../../router.js'
import styles from '../../app.module.css'

const slugPattern = '[a-z0-9][a-z0-9\\-]{1,47}'

export function WorkAccountProviders({ tenant, destination }: { readonly tenant: string; readonly destination: string }) {
  const client = useApi()
  const { t } = useMessages()
  const loadOidc = useCallback((signal: AbortSignal) => client.organizationSignInProviders(tenant, signal), [client, tenant])
  const loadSaml = useCallback(async (signal: AbortSignal) => {
    try { return await client.samlSignInProviders(tenant, signal) }
    catch (error) {
      if (error instanceof WrongformApiError && error.status === 404) return { providers: [] }
      throw error
    }
  }, [client, tenant])
  const [oidc, retryOidc] = useResource(loadOidc)
  const [saml, retrySaml] = useResource(loadSaml)
  const { busy, error, run } = useAction()
  const active = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => active.current?.abort(), [tenant, destination])
  const loading = oidc.kind === 'loading' || saml.kind === 'loading'
  const failed = oidc.kind === 'error' || saml.kind === 'error'
  const providers = [
    ...(oidc.kind === 'ready' ? oidc.value.providers.map(provider => ({ ...provider, start: client.startOrganizationSignIn })) : []),
    ...(saml.kind === 'ready' ? saml.value.providers.map(provider => ({ ...provider, start: client.startSamlSignIn })) : []),
  ]
  return <div className="grid gap-2">
    {providers.length > 0 && <div className="grid gap-2" aria-busy={busy}>
      {providers.map(provider => <Button key={provider.id} variant="secondary" disabled={busy}
        onClick={() => void run(async () => {
          const request = new AbortController()
          active.current = request
          try {
            const { authorizationUrl } = await provider.start(provider.id, tenant, destination, request.signal)
            if (!request.signal.aborted) window.location.assign(authorizationUrl)
          } catch (failure) {
            if (!request.signal.aborted) throw failure
          } finally { active.current = null }
        })}>{provider.name}</Button>)}
      <RequestError error={error} />
    </div>}
    {loading && <p role="status">{t('app.loading')}</p>}
    {failed && <div className="grid gap-2">
      <p className={styles.error} role="alert">{t('auth.organizationProvidersFailed')}</p>
      <Button variant="secondary" onClick={() => {
        if (oidc.kind === 'error') retryOidc()
        if (saml.kind === 'error') retrySaml()
      }}>{t('auth.organizationRetryProviders')}</Button>
    </div>}
    {!loading && !failed && providers.length === 0 &&
      <p role="status" className="text-sm text-(--wf-color-muted)">{t('auth.organizationNoProviders')}</p>}
  </div>
}

export function OrganizationSignIn({ destination, tenant, failed }: {
  readonly destination: string; readonly tenant: string; readonly failed: boolean
}) {
  const { t } = useMessages()
  const [draft, setDraft] = useState(tenant)
  const [submitted, setSubmitted] = useState(tenant)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(organizationSlug(draft))
  }
  return <Accordion.Root type="single" collapsible defaultValue={tenant || failed ? 'work-account' : ''}>
    <Accordion.Item value="work-account" className="overflow-hidden rounded-xl border border-(--wf-color-border)">
      <Accordion.Header><Accordion.Trigger>{t('auth.organizationWorkAccount')}</Accordion.Trigger></Accordion.Header>
      <Accordion.Content className="grid gap-3">
        {failed && <p className={styles.error} role="alert">{t('auth.organizationSignInFailed')}</p>}
        <form className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end" onSubmit={submit}>
          <Field label={t('auth.organizationCode')} required>{control => <Input {...control} name="organization" value={draft}
            autoCapitalize="none" autoCorrect="off" spellCheck={false} pattern={slugPattern} maxLength={48}
            onChange={event => setDraft(event.currentTarget.value.toLowerCase())} />}</Field>
          <Button type="submit" variant="secondary">{t('auth.organizationFindProviders')}</Button>
        </form>
        {submitted && submitted === organizationSlug(draft) && <WorkAccountProviders key={submitted} tenant={submitted} destination={destination} />}
      </Accordion.Content>
    </Accordion.Item>
  </Accordion.Root>
}
