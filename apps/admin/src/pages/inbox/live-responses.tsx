import { parseResponseNotice } from '@wrongform/sdk'
import { Button } from '@wrongform/ui'
import { useEffect, useState } from 'react'
import { useMessages } from '../../i18n.js'
import styles from './list.module.css'

const initialRetryMs = 1_000
const maxRetryMs = 10_000
const heartbeatMs = 25_000

export function useResponseNotices(formId: string, enabled: boolean) {
  const [head, setHead] = useState(0)

  useEffect(() => {
    if (!enabled) return
    const url = new URL('/api/v1/realtime', window.location.href)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    let active: WebSocket | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let heartbeat: ReturnType<typeof setInterval> | undefined
    let delay = initialRetryMs
    let disposed = false

    function connect() {
      const socket = new WebSocket(url)
      active = socket
      socket.onopen = () => {
        if (disposed || active !== socket) return
        socket.send(JSON.stringify({ t: 'watchResponses', formId }))
        heartbeat = setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) socket.send('{"t":"ping"}')
        }, heartbeatMs)
      }
      socket.onmessage = event => {
        if (disposed || active !== socket) return
        const notice = parseResponseNotice(event.data)
        if (notice?.formId !== formId) return
        delay = initialRetryMs
        setHead(previous => Math.max(previous, notice.latestNumber))
      }
      socket.onclose = event => {
        if (disposed || active !== socket) return
        clearInterval(heartbeat)
        if (event.code === 1008) return
        retry = setTimeout(connect, delay)
        delay = Math.min(delay * 2, maxRetryMs)
      }
    }

    connect()
    return () => {
      disposed = true
      clearInterval(heartbeat)
      clearTimeout(retry)
      active?.close()
    }
  }, [enabled, formId])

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
