import type { AccountProfile } from '@wrongform/sdk'
import { BuildingIcon, Button, ChevronEndIcon } from '@wrongform/ui'
import { useEffect, useRef } from 'react'
import { RequestError, useAction, useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PageHeading } from '../../page-heading.js'
import { homePath, Link, platformHomePath } from '../../router.js'
import styles from '../../app.module.css'

export function WorkspaceEntry({ profile, destination, organization }: {
  readonly profile: AccountProfile
  readonly destination: string
  readonly organization?: string
}) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const requested = organization === undefined ? undefined : profile.memberships.find(member => member.tenantId === organization)
  const sole = organization === undefined && profile.memberships.length === 1 ? profile.memberships[0] : undefined
  const attempted = useRef<string | null>(null)

  function enter(tenantId: string) {
    void run(async () => {
      await client.selectTenant(tenantId)
      window.location.replace(destination)
    })
  }

  useEffect(() => {
    if (sole && attempted.current !== sole.tenantId) {
      attempted.current = sole.tenantId
      enter(sole.tenantId)
    }
  })

  if (organization !== undefined && !requested) return <>
    <PageHeading>{t('workspaceEntry.linkUnavailable')}</PageHeading>
    <Link className={styles.secondaryLink} href={homePath}>{t('app.backHome')}</Link>
  </>
  if (requested) return <>
    <PageHeading>{requested.tenantName}</PageHeading>
    <Button className="justify-self-start" disabled={busy} onClick={() => enter(requested.tenantId)}>
      {t('workspaceEntry.openOrganization')}
    </Button>
    <RequestError error={error} />
  </>
  if (sole) return <>
    <PageHeading>{sole.tenantName}</PageHeading>
    {error ? <><RequestError error={error} /><Button onClick={() => enter(sole.tenantId)}>{t('app.retry')}</Button></>
      : <p role="status">{t('workspaceEntry.opening')}</p>}
  </>

  return <>
    <PageHeading>{t('workspaceEntry.title')}</PageHeading>
    <ul className="m-0 grid list-none gap-2 p-0">
      {profile.memberships.map(member => <li key={member.tenantId}>
        <Button className={styles.workspaceChoice} variant="secondary" disabled={busy}
          onClick={() => enter(member.tenantId)}>
          <span className={styles.workspaceIcon}><BuildingIcon width={18} height={18} /></span>
          <span className="min-w-0 flex-1 truncate text-start">{member.tenantName}</span>
          <ChevronEndIcon width={16} height={16} />
        </Button>
      </li>)}
    </ul>
    <RequestError error={error} />
    {profile.user.isPlatformAdmin && <Link className={styles.secondaryLink} href={platformHomePath}>{t('home.platformTitle')}</Link>}
  </>
}
