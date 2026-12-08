import { readRuleConstant, readVisualRuleTree } from '@wrongform/builder-core'
import type { emptyOperators } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, CloseIcon, Dialog, IconButton } from '@wrongform/ui'
import { useState } from 'react'
import styles from './builder.module.css'
import { canEditVisualRule, VisualRuleForm } from './visual-rule-form.js'
import type { VisualRuleField } from './visual-rule-form.js'

export interface PageVisualConditionOptions {
  readonly fields: readonly VisualRuleField[]
  readonly emptyChecks: readonly (typeof emptyOperators)[number][]
  readonly locale: string
  readonly t: FormViewProps['t']
}

export function PageVisualCondition({ value, allowEmpty, title, change, labels, ...options }: PageVisualConditionOptions & {
  readonly value: string
  readonly allowEmpty?: boolean
  readonly title: string
  readonly change: (value: string) => void
  readonly labels?: Partial<Pick<Parameters<typeof VisualRuleForm>[0]['panel'], 'modeLabel' | 'inactive'>>
}) {
  const { fields, emptyChecks, t } = options
  const [open, setOpen] = useState(false)
  const constant = allowEmpty && !value.trim() ? true : readRuleConstant(value)
  const rule = constant === undefined ? readVisualRuleTree(value) : undefined
  if (!fields.length || constant === undefined && (!rule || !canEditVisualRule(rule, fields, emptyChecks))) return null

  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button type="button" variant="secondary">{t('builder.pageVisualCondition')}</Button></Dialog.Trigger>
    <Dialog.Content className={styles.drawer} portalContainer={document.body} aria-describedby={undefined}
      onSubmit={event => event.stopPropagation()}>
      <div className={styles.drawerHeader}>
        <Dialog.Title>{title}</Dialog.Title>
        <Dialog.Close asChild><IconButton label={t('builder.closePanel')}><CloseIcon width={18} height={18} /></IconButton></Dialog.Close>
      </div>
      <VisualRuleForm {...options} rule={rule} constant={constant}
        panel={{ defaultValue: true, modeLabel: labels?.modeLabel ?? 'builder.pageConditionMode',
          active: 'builder.showAlways', inactive: labels?.inactive ?? 'builder.showNever', applyLabel: 'builder.applyPageCondition' }}
        apply={next => {
          change(allowEmpty && next === true ? '' : String(next))
          setOpen(false)
          return null
        }} />
    </Dialog.Content>
  </Dialog.Root>
}
