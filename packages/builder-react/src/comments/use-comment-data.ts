import type { FormComment, FormCommentCounts, WebSocketBuilderTransport } from '@wrongform/builder-core'
import { useEffect, useReducer, useState } from 'react'

const emptyCounts: FormCommentCounts = { total: 0, nodes: {} }

export function useFormComments(transport: WebSocketBuilderTransport) {
  const [epoch, refresh] = useReducer((current: number) => current + 1, 0)
  const [counts, setCounts] = useState(emptyCounts)
  useEffect(() => {
    const unsubscribe = transport.subscribeComments(refresh)
    window.addEventListener('focus', refresh)
    return () => { unsubscribe(); window.removeEventListener('focus', refresh) }
  }, [transport])
  useEffect(() => {
    const controller = new AbortController()
    void transport.commentCounts(controller.signal).then(result => {
      if (result.success && !controller.signal.aborted) setCounts(result.data)
    })
    return () => { controller.abort() }
  }, [epoch, transport])
  return { counts, epoch, refresh }
}

interface CommentPageState {
  readonly items: readonly FormComment[]
  readonly hasMore: boolean
  readonly loading: boolean
  readonly error: boolean
}

export function useCommentPages(transport: WebSocketBuilderTransport, epoch: number, parentId?: string) {
  const [depth, more] = useReducer((current: number) => current + 1, 1)
  const [retry, refresh] = useReducer((current: number) => current + 1, 0)
  const [state, setState] = useState<CommentPageState>({ items: [], hasMore: false, loading: true, error: false })
  useEffect(() => {
    const controller = new AbortController()
    async function read() {
      const items: FormComment[] = []
      let cursor: string | null = null
      for (let index = 0; index < depth; index++) {
        const result = await transport.listComments({ ...(parentId && { parentId }), ...(cursor && { cursor }) }, controller.signal)
        if (controller.signal.aborted) return
        if (!result.success) {
          setState(previous => ({ ...previous, loading: false, error: true }))
          return
        }
        items.push(...result.data.items)
        cursor = result.data.nextCursor
        if (!cursor) break
      }
      setState({ items, hasMore: cursor !== null, loading: false, error: false })
    }
    void read()
    return () => { controller.abort() }
  }, [depth, epoch, parentId, retry, transport])
  return { ...state, refresh, more() {
    setState(current => ({ ...current, loading: true }))
    more()
  } }
}
