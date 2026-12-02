import { cx } from '@oxog/classix'
import { useId } from 'react'
import type { ComponentPropsWithRef } from 'react'
import { ChevronDownIcon } from '../icons/index.js'
import { formattingLocale } from '../intl.js'
import { DropdownMenu } from './menus.js'
import type { ChoiceOption } from './select.js'
import styles from './choices.module.css'

export interface MultiSelectProps {
  readonly value: readonly string[]
  readonly options: readonly ChoiceOption[]
  readonly locale: string
  readonly placeholder: string
  readonly onValueChange: (value: string[]) => void
  readonly onClose?: () => void
  readonly triggerProps: Omit<ComponentPropsWithRef<typeof DropdownMenu.Trigger>, 'asChild' | 'children'>
}

export function MultiSelect({ value, options, locale, placeholder, onValueChange, onClose, triggerProps }: MultiSelectProps) {
  const summaryId = useId()
  const { className, 'aria-describedby': description, ...trigger } = triggerProps
  const labelledBy = trigger['aria-labelledby'] ?? trigger.id
  const selected = new Set(value)
  const labels = new Map(options.map(option => [option.value, option.label]))
  const summary = value.length ? new Intl.ListFormat(formattingLocale(locale)).format(value.map(item => labels.get(item) ?? item)) : ''
  return <DropdownMenu.Root modal={false} onOpenChange={open => { if (!open) onClose?.() }}>
    <DropdownMenu.Trigger {...trigger} className={cx(styles.selectTrigger, styles.multiSelectTrigger, className)}
      aria-describedby={summary ? [description, summaryId].filter(Boolean).join(' ') : description}
      data-placeholder={value.length ? undefined : ''} title={summary || undefined}>
      {value.length ? <span className={styles.selectedChoices} aria-hidden="true">
        {value.slice(0, 2).map(item => <span className={styles.choiceChip} key={item}>{labels.get(item) ?? item}</span>)}
        {value.length > 2 && <span className={styles.choiceChip}>+{value.length - 2}</span>}
      </span> : placeholder}
      {summary && <span id={summaryId} hidden>{summary}</span>}
      <ChevronDownIcon width={16} height={16} />
    </DropdownMenu.Trigger>
    <DropdownMenu.Content className={styles.multiSelectMenu} align="start" {...(labelledBy && { 'aria-labelledby': labelledBy })}>
      {options.map(option => <DropdownMenu.CheckboxItem key={option.value} checked={selected.has(option.value)}
        disabled={option.disabled ?? false} onSelect={event => event.preventDefault()} onCheckedChange={checked => {
          onValueChange(checked ? [...value, option.value] : value.filter(item => item !== option.value))
        }}>{option.label}</DropdownMenu.CheckboxItem>)}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
}
