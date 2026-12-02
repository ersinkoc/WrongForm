import { Accordion } from '@wrongform/ui'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import styles from './renderer.module.css'

export function SectionView({ title, description, children, bordered, collapsible, invalid, disabled }: {
  readonly title: string | undefined
  readonly description: string | undefined
  readonly children: ReactNode
  readonly bordered: boolean
  readonly collapsible: boolean
  readonly invalid: boolean
  readonly disabled: boolean
}) {
  const [open, setOpen] = useState(true)
  useEffect(() => { if (invalid) setOpen(true) }, [invalid])
  const content = <>{description && <p>{description}</p>}{children}</>

  return <fieldset className={styles.group} disabled={disabled} data-borderless={!bordered || undefined}>
    {title && <legend className={collapsible ? styles.sectionAccessibleTitle : undefined}>{title}</legend>}
    {collapsible ? <Accordion.Root type="single" collapsible value={open || invalid ? 'section' : ''}
      onValueChange={value => { if (!invalid) setOpen(value !== '') }}>
      <Accordion.Item value="section" className={styles.sectionItem}>
        <Accordion.Header><Accordion.Trigger className={styles.sectionTrigger} aria-disabled={invalid || undefined}>{title}</Accordion.Trigger></Accordion.Header>
        <Accordion.Content className={styles.sectionContent}><div className={styles.sectionBody}>{content}</div></Accordion.Content>
      </Accordion.Item>
    </Accordion.Root> : content}
  </fieldset>
}
