import type { Node } from '@wrongform/schema'
import { Button } from '@wrongform/ui'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { FormViewProps, LoadFormMedia } from './form-view.js'
import styles from './renderer.module.css'

export function authoredMediaId(node: Node): string | undefined {
  if (node.type === 'core-display/image' && node.kind === 'display') {
    const id = node.props.fileId
    return typeof id === 'string' && id ? id : undefined
  }
  if (node.type === 'core-fields/drawing' && node.kind === 'field') {
    const background = node.props.background
    if (background && typeof background === 'object' && !Array.isArray(background) && 'fileId' in background) {
      const id = background.fileId
      if (typeof id === 'string' && id) return id
    }
  }
}

export function FormMediaView({ id, load, edit, quiet, t, children }: {
  readonly id: string
  readonly load: LoadFormMedia
  readonly edit: boolean
  readonly quiet?: boolean
  readonly t: FormViewProps['t']
  readonly children: (blob: Blob) => ReactNode
}) {
  const [preview, setPreview] = useState<{ load: LoadFormMedia; result: Blob | 'error' }>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void load(id, controller.signal).then(result => {
      if (!controller.signal.aborted) setPreview({ load, result })
    }, () => {
      if (!controller.signal.aborted) setPreview({ load, result: 'error' })
    })
    return () => controller.abort()
  }, [id, load, attempt])
  const result = preview?.load === load ? preview.result : undefined
  if (result instanceof Blob) return children(result)
  if (quiet) return null
  return <div className={styles.unavailable} role="status">
    <p>{t(result === 'error' ? 'form.contentImageUnavailable' : 'form.previewLoading')}</p>
    {!edit && result === 'error' && <Button variant="secondary" onClick={() => { setPreview(undefined); retry(value => value + 1) }}>
      {t('form.retryPreview')}
    </Button>}
  </div>
}
