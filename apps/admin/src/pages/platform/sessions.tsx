import { v } from '@oxog/vld'
import { Card, Field, Input, Select } from '@wrongform/ui'
import { useState } from 'react'
import { useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PageHeading } from '../../page-heading.js'
import { loginPath, platformSessionsPath } from '../../router.js'
import { EndSessionControl } from '../auth/account-sessions.js'
import operations from './operations.module.css'

const emailSchema = v.string().trim().email()

const verifications = ['in-person', 'video-call', 'known-phone'] as const
type Verification = typeof verifications[number]

function FactorReset({ signInAgain }: { readonly signInAgain: () => Promise<void> }) {
  const client = useApi()
  const { t } = useMessages()
  const [email, setEmail] = useState('')
  const [verification, setVerification] = useState<Verification | null>(null)
  const [emailed, setEmailed] = useState<boolean | null>(null)
  const address = emailSchema.safeParse(email)
  return <Card className={operations.health}>
    <section aria-labelledby="platform-factor-reset" className={operations.section}>
      <h2 id="platform-factor-reset">{t('platformFactors.title')}</h2>
      <p className="m-0 text-sm text-(--wf-color-muted)">{t('platformFactors.help')}</p>
      <Field label={t('platformFactors.email')}>{control => <Input {...control} type="email" autoComplete="off" value={email}
        onChange={event => setEmail(event.currentTarget.value)} />}</Field>
      <Field label={t('platformFactors.verification')}>{control => <Select name="verification" value={verification ?? ''} triggerProps={control}
        options={verifications.map(value => ({ value, label: t(`platformFactors.${value}`) }))}
        onValueChange={value => setVerification(verifications.find(item => item === value) ?? null)} />}</Field>
      <EndSessionControl label={t('platformFactors.reset')} disabled={!address.success || verification === null} signInAgain={signInAgain}
        description={t('platformFactors.confirm', { email: address.success ? address.data : email })}
        end={async () => {
          if (!address.success || verification === null) return
          setEmailed(null)
          setEmailed((await client.resetAccountFactors({ email: address.data, verification })).emailAvailable)
        }} onEnded={() => { setEmail(''); setVerification(null) }} />
      {emailed !== null && <p className="m-0" role="status">{t(emailed ? 'platformFactors.done' : 'platformFactors.doneWithoutEmail')}</p>}
    </section>
  </Card>
}

export default function PlatformSessions() {
  const client = useApi()
  const { t, formatNumber } = useMessages()
  const [email, setEmail] = useState('')
  const [ended, setEnded] = useState<number | null>(null)
  const address = emailSchema.safeParse(email)
  async function end(target: Parameters<typeof client.revokeInstallationSessions>[0]) {
    setEnded(null)
    setEnded((await client.revokeInstallationSessions(target)).count)
  }
  async function signInAgain() {
    await client.logout()
    window.location.replace(loginPath(platformSessionsPath))
  }
  return <>
    <PageHeading>{t('navigation.platformSessions')}</PageHeading>
    <p className="m-0 text-sm text-(--wf-color-muted)">{t('platformSessions.help')}</p>
    <Card className={operations.health}>
      <section aria-labelledby="platform-user-sessions" className={operations.section}>
        <h2 id="platform-user-sessions">{t('platformSessions.userTitle')}</h2>
        <Field label={t('platformSessions.email')}>{control => <Input {...control} type="email" autoComplete="off" value={email}
          onChange={event => setEmail(event.currentTarget.value)} />}</Field>
        <EndSessionControl label={t('platformSessions.endUser')} disabled={!address.success} signInAgain={signInAgain}
          description={t('platformSessions.confirmUser', { email: address.success ? address.data : email })}
          end={() => end({ scope: 'user', email: address.success ? address.data : email })} onEnded={() => setEmail('')} />
      </section>
    </Card>
    <Card className={operations.health}>
      <section aria-labelledby="platform-all-sessions" className={operations.section}>
        <h2 id="platform-all-sessions">{t('platformSessions.allTitle')}</h2>
        <EndSessionControl label={t('platformSessions.endAll')} signInAgain={signInAgain}
          description={t('platformSessions.confirmAll')} end={() => end({ scope: 'all' })} onEnded={() => {}} />
      </section>
    </Card>
    <FactorReset signInAgain={signInAgain} />
    {ended !== null && <p role="status">{t('platformSessions.ended', { count: formatNumber(ended) })}</p>}
  </>
}
