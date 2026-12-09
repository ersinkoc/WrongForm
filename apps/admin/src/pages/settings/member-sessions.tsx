import { Button, Skeleton } from '@wrongform/ui'
import type { TenantMember } from '@wrongform/sdk'
import { useCallback, useState } from 'react'
import { collectPages, RequestError, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { EndSessionControl } from '../auth/account-sessions.js'
import { SettingsDialog } from './settings-form.js'

export function MemberSessionsDialog({ member, close }: { readonly member: TenantMember; readonly close: () => void }) {
  const { t, locale } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) =>
    collectPages((cursor, pageSignal) => client.memberSessions(member.id, cursor, pageSignal), signal), [client, member.id])
  const [resource, reload] = useResource(load)
  const [ended, setEnded] = useState<'one' | 'all' | null>(null)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return <SettingsDialog title={t('memberSessions.title', { name: member.email })} close={close}>
    {resource.kind === 'loading' && <Skeleton className="h-16 rounded-xl" />}
    {resource.kind === 'error' && <div>
      <RequestError error={resource.error} />
      <Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    </div>}
    {resource.kind === 'ready' && (resource.value.length ? <>
      <div className="flex flex-wrap justify-end">
        <EndSessionControl label={t('memberSessions.endAll')} end={() => client.revokeMemberSessions(member.id)}
          description={t('memberSessions.confirmAll', { name: member.email })} onEnded={() => { setEnded('all'); reload() }} />
      </div>
      <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
        {resource.value.map(session => {
          const started = date.format(new Date(session.createdAt))
          return <li key={session.id} className="grid min-w-0 items-center gap-3 rounded-xl border border-(--wf-color-border) px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div className="grid min-w-0 gap-1">
              <strong>{t(session.method ? `sessions.method.${session.method}` : 'memberSessions.unknownMethod')}</strong>
              <p className="m-0 text-sm text-(--wf-color-muted)">{t('sessions.started', { date: started })}</p>
              <p className="m-0 text-sm text-(--wf-color-muted)">{t('memberSessions.expires', { date: date.format(new Date(session.expiresAt)) })}</p>
            </div>
            <EndSessionControl end={() => client.revokeMemberSession(member.id, session.id)}
              description={t('memberSessions.confirm', { date: started })} onEnded={() => { setEnded('one'); reload() }} />
          </li>
        })}
      </ul>
    </> : <p className="m-0 text-sm text-(--wf-color-muted)">{t('sessions.empty')}</p>)}
    {ended && <p className="m-0 text-sm" role="status">{t(ended === 'all' ? 'memberSessions.closedAll' : 'sessions.closed')}</p>}
  </SettingsDialog>
}
