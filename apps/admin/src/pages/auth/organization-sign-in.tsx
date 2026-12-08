import { WrongformApiError } from '@wrongform/sdk'
import { Accordion, Button, Field, Input } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import type { FormEvent } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import styles from '../../app.module.css'

const slugPattern = '[a-z0-9][a-z0-9\\-]{1,47}'
const validSlug = /^[a-z0-9][a-z0-9-]{1,47}$/u

export function organizationSlug(value: string) {
  const slug = value.trim().toLowerCase()
  return validSlug.test(slug) ? slug : ''
}

export function WorkAccountProviders({ tenant, destination }: { readonly tenant: string; readonly destination: string }) {
  const client = useApi()
  const { t } = useMessages()
  const load = useCallback(async (signal: AbortSignal) => {
    const [oidc, saml] = await Promise.all([
      client.organizationSignInProviders(tenant, signal),
      client.samlSignInProviders(tenant, signal).catch(error => {
        if (error instanceof WrongformApiError && error.status === 404) return { providers: [] }
        throw error
      }),
    ])
    return [...oidc.providers.map(provider => ({ ...provider, method: 'oidc' as const })),
      ...saml.providers.map(provider => ({ ...provider, method: 'saml' as const }))]
  }, [client, tenant])
  const [options, retry] = useResource(load)
  const { busy, error, run } = useAction()
  if (options.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (options.kind === 'error') return <div className="grid gap-3">
    <RequestError error={options.error} /><Button variant="secondary" onClick={retry}>{t('app.retry')}</Button>
  </div>
  if (options.value.length === 0) return <p role="status" className="text-sm text-(--wf-color-muted)">{t('auth.organizationNoProviders')}</p>
  return <div className="grid gap-2" aria-busy={busy}>
    {options.value.map(provider => <Button key={provider.id} variant="secondary" disabled={busy}
      onClick={() => void run(async () => {
        const start = provider.method === 'saml' ? client.startSamlSignIn : client.startOrganizationSignIn
        const { authorizationUrl } = await start(provider.id, tenant, destination)
        window.location.assign(authorizationUrl)
      })}>{provider.name}</Button>)}
    <RequestError error={error} />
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
