import { parseResponseNotice } from '@wrongform/sdk'
import { Button } from '@wrongform/ui'
import { useState } from 'react'
import { useMessages } from '../../i18n.js'
import { useRealtimeNotice } from '../../realtime-notice.js'
import styles from './list.module.css'

export function useResponseNotices(formId: string, enabled: boolean) {
  const [head, setHead] = useState(0)
  useRealtimeNotice({ t: 'watchResponses', formId }, enabled, data => {
    const notice = parseResponseNotice(data)
    if (notice?.formId !== formId) return false
    setHead(previous => Math.max(previous, notice.latestNumber))
    return true
  })
  return head
}

export function NewResponses({ count, refreshing, onRefresh }: {
  readonly count: number
  readonly refreshing: boolean
  readonly onRefresh: () => void
}) {
  const { t } = useMessages()
  const label = count > 0 ? t('inbox.newResponses', { count }) : ''
  return <>
    <p className="sr-only" role="status">{label}</p>
    {label && <div className={styles.liveNotice}>
      <span className="flex items-center gap-2 font-semibold" aria-hidden="true">
        <span className="size-2 rounded-full bg-(--wf-color-primary)" />{label}
      </span>
      <Button variant="secondary" disabled={refreshing} onClick={onRefresh}>{t('inbox.refreshResponses')}</Button>
    </div>}
  </>
}
