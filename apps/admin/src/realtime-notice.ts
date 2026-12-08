import type { RealtimeNoticeSubscription } from '@wrongform/sdk'
import { useEffect, useEffectEvent } from 'react'

const initialRetryMs = 1_000
const maxRetryMs = 10_000
const heartbeatMs = 25_000

export function useRealtimeNotice(watch: RealtimeNoticeSubscription, enabled: boolean, receive: (data: unknown) => boolean) {
  const receiveLatest = useEffectEvent(receive)
  const subscription = JSON.stringify(watch)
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
        socket.send(subscription)
        heartbeat = setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) socket.send('{"t":"ping"}')
        }, heartbeatMs)
      }
      socket.onmessage = event => {
        if (disposed || active !== socket) return
        if (receiveLatest(event.data)) delay = initialRetryMs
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
  }, [enabled, subscription])
}
