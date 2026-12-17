import type { FormState } from '@wrongform/engine'
import type { Page } from '@wrongform/schema'
import { useId } from 'react'
import type { FormViewProps } from './form-view.js'
import { NodeList } from './node-view.js'
import styles from './renderer.module.css'

export function PageView({ page, options, snapshot }: {
  readonly page: Page
  readonly options: FormViewProps
  readonly snapshot: FormState
}) {
  const heading = useId()
  const title = page.title && options.engine.interpolate(page.title)
  const description = page.description && options.engine.interpolate(page.description)
  return <section className={styles.page} aria-labelledby={title ? heading : undefined}>
    {(title || description) && <header className={styles.pageHeader}>
      {title && <h2 id={heading}>{title}</h2>}
      {description && <p>{description}</p>}
    </header>}
    <NodeList ids={page.children} options={options} snapshot={snapshot} row={[]} pageId={page.id} />
  </section>
}
