import { parseNotificationNotice } from '@wrongform/sdk'
import { Button, Field, IconButton, Popover, Switch } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useAction, useApi, useResource } from './api.js'
import { useMessages } from './i18n.js'
import { BellIcon } from './icons.js'
import { useRealtimeNotice } from './realtime-notice.js'
import { formResponsePath, Link } from './router.js'
import styles from './app.module.css'

const labels = {
  task_assigned: 'notifications.assigned',
  task_reminded: 'notifications.reminded',
  task_reassigned: 'notifications.reassigned',
  task_escalated: 'notifications.escalated',
  run_failed: 'notifications.workflowFailed',
  note_mentioned: 'notifications.mentioned',
  workflow_notice: 'notifications.workflowNotice',
} as const

function NotificationPreferences() {
  const { t } = useMessages()
  const client = useApi()
  const [record, reload] = useResource(useCallback((signal: AbortSignal) =>
    client.workflowNotificationPreferences(signal), [client]), { keepPrevious: true })
  const action = useAction()
  if (record.kind === 'loading') return null
  return <section className="grid gap-2 border-t border-(--wf-color-border) pt-3">
    {record.kind === 'ready' ? <><Field label={t('notifications.inApp')}>{control => <Switch {...control}
      checked={record.value.inApp} disabled={action.busy} onCheckedChange={inApp => void action.run(async () => {
        await client.setWorkflowNotificationPreferences({ inApp })
        reload()
      })} />}</Field>
      <Field label={t('notifications.email')}>{control => <Switch {...control} checked={record.value.email}
        disabled={action.busy} onCheckedChange={email => void action.run(async () => {
          await client.setWorkflowNotificationPreferences({ email })
          reload()
        })} />}</Field>
      {record.value.email && <Field label={t('notifications.dailyDigest')}>{control => <Switch {...control} checked={record.value.dailyDigest}
        disabled={action.busy} onCheckedChange={dailyDigest => void action.run(async () => {
          await client.setWorkflowNotificationPreferences({ dailyDigest })
          reload()
        })} />}</Field>}</> : <>
      <RequestError error={record.error} />
      <Button variant="secondary" className="justify-self-start" onClick={reload}>{t('app.retry')}</Button>
    </>}
    <RequestError error={action.error} />
  </section>
}

export function NotificationBell() {
  const { t, locale } = useMessages()
  const client = useApi()
  const [open, setOpen] = useState(false)
  const load = useCallback((signal: AbortSignal) => client.workflowNotifications(signal), [client])
  const [record, reload] = useResource(load, { keepPrevious: true })
  useRealtimeNotice({ t: 'watchNotifications' }, true, data => {
    if (!parseNotificationNotice(data)) return false
    reload()
    return true
  })
  const action = useAction()
  const unread = record.kind === 'ready' ? record.value.unread : 0
  const formatter = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return <Popover.Root open={open} onOpenChange={state => { setOpen(state); if (state) reload() }}>
    <Popover.Trigger asChild><IconButton className={styles.bell} label={unread > 0 ? t('notifications.titleUnread', { count: unread }) : t('notifications.title')}>
      <BellIcon />
      {unread > 0 && <span className={styles.unread}>{unread > 99 ? '99+' : unread}</span>}
    </IconButton></Popover.Trigger>
    <Popover.Content aria-label={t('notifications.title')} align="end" sideOffset={8} portalContainer={document.body}
      className="grid max-h-[28rem] w-[min(22rem,calc(100vw_-_2rem))] gap-3 overflow-auto p-3">
      {record.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
      {record.kind === 'error' && <div className="grid justify-items-start gap-2">
        <RequestError error={record.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
      </div>}
      {record.kind === 'ready' && (record.value.items.length > 0 ? <ul className="m-0 list-none divide-y divide-(--wf-color-border) p-0">
        {record.value.items.map(item => <li className="flex items-start justify-between gap-3 py-2" key={item.id}>
          <div className="grid gap-1">
            <Link href={formResponsePath(item.target.formId, item.target.submissionId, item.kind === 'note_mentioned' ? { note: item.target.noteId } : 'taskId' in item.target ? { task: item.target.taskId } : undefined)} onClick={() => setOpen(false)}
              className="font-medium underline underline-offset-2">{t(labels[item.kind])}</Link>
            <time dateTime={item.createdAt} className="text-xs text-(--wf-color-muted)">{formatter.format(new Date(item.createdAt))}</time>
          </div>
          {item.readAt === null && <Button variant="ghost" disabled={action.busy} onClick={() => void action.run(async () => {
            await client.markWorkflowNotificationRead(item.id)
            reload()
          })}>{t('notifications.markRead')}</Button>}
        </li>)}
      </ul> : <p className="text-sm text-(--wf-color-muted)">{t('notifications.empty')}</p>)}
      <RequestError error={action.error} />
      <NotificationPreferences />
    </Popover.Content>
  </Popover.Root>
}
