import { Button } from '@wrongform/ui'
import { useEffect, useRef, useState } from 'react'
import { RequestError, useAction, useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { homePath, Link, loginPath, navigate } from '../../router.js'
import styles from '../../app.module.css'
import { PageHeading } from '../../page-heading.js'

const invitationPath = '/admin/invitations/accept'

function isCurrentInvitation(token: string) {
  return window.location.pathname.replace(/\/$/u, '') === invitationPath && window.location.hash === '#' + token
}

export default function Invitation({ token: fragment, signedIn }: { readonly token: string; readonly signedIn: boolean }) {
  const { t } = useMessages()
  const [view, setView] = useState({ fragment, accepted: false })
  if (view.fragment !== fragment) {
    setView({ fragment, accepted: fragment === '' && view.accepted })
  }
  if (view.accepted) return <>
    <PageHeading>{t('auth.inviteDone')}</PageHeading>
    {!signedIn && <p>{t('auth.inviteDoneBody')}</p>}
    {signedIn ? <Button onClick={() => window.location.replace(homePath)}>{t('app.continue')}</Button>
      : <Link className={styles.secondaryLink} href={loginPath()}>{t('auth.signIn')}</Link>}
  </>

  return <InvitationConfirmation key={fragment} fragment={fragment} onAccepted={() => {
    setView({ fragment, accepted: true })
    navigate(invitationPath, true)
  }} />
}

function InvitationConfirmation({ fragment, onAccepted }: { readonly fragment: string; readonly onAccepted: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  const token = /^[A-Za-z0-9_-]{43}\.tnt_[0-9A-HJKMNP-TV-Z]{26}\.mem_[0-9A-HJKMNP-TV-Z]{26}$/u.test(fragment) ? fragment : null
  const proceed = () => void run(async () => {
    if (!token || !isCurrentInvitation(token)) return
    const request = new AbortController()
    active.current = request
    try {
      await client.acceptInvitation(token, request.signal)
      if (!request.signal.aborted && isCurrentInvitation(token)) onAccepted()
    } finally { active.current = null }
  })
  return <>
    <PageHeading>{t('auth.invite')}</PageHeading>
    <p>{t(token ? 'auth.inviteBody' : 'auth.inviteMissing')}</p>
    <RequestError error={error} />
    {token && <Button onClick={proceed} disabled={busy}>{t('auth.invite')}</Button>}
  </>
}
