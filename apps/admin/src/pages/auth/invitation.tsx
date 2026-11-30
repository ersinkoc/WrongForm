import { Button } from '@wrongform/ui'
import { useState } from 'react'
import { RequestError, useAction, useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { homePath, Link, loginPath, navigate } from '../../router.js'
import styles from '../../app.module.css'
import { PageHeading } from '../../page-heading.js'

export default function Invitation({ token: fragment, signedIn }: { readonly token: string; readonly signedIn: boolean }) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const [accepted, setAccepted] = useState(false)
  const token = /^[A-Za-z0-9_-]{43}\.tnt_[0-9A-HJKMNP-TV-Z]{26}\.mem_[0-9A-HJKMNP-TV-Z]{26}$/u.test(fragment) ? fragment : null
  const proceed = () => void run(async () => {
    if (!token) return
    await client.acceptInvitation(token)
    setAccepted(true)
    navigate('/admin/invitations/accept', true)
  })
  return <>
    <PageHeading>{t(accepted ? 'auth.inviteDone' : 'auth.invite')}</PageHeading>
    {accepted ? <>
      {!signedIn && <p>{t('auth.inviteDoneBody')}</p>}
      {signedIn ? <Button onClick={() => window.location.replace(homePath)}>{t('app.continue')}</Button>
        : <Link className={styles.secondaryLink} href={loginPath()}>{t('auth.signIn')}</Link>}
    </> : <>
      <p>{t(token ? 'auth.inviteBody' : 'auth.inviteMissing')}</p>
      <RequestError error={error} />
      {token && <Button onClick={proceed} disabled={busy}>{t('auth.invite')}</Button>}
    </>}
  </>
}
