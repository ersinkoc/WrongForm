import { cx } from '@oxog/classix'
import * as RadixSelect from '@radix-ui/react-select'
import { getNonce } from 'get-nonce'
import type { ComponentPropsWithRef } from 'react'
import styles from './choices.module.css'

export interface ChoiceOption {
  readonly value: string
  readonly label: string
  readonly disabled?: boolean
}

type SelectTriggerProps = Omit<ComponentPropsWithRef<typeof RadixSelect.Trigger>, 'asChild' | 'children'> & {
  readonly required?: boolean
}

export type SelectProps = Omit<ComponentPropsWithRef<typeof RadixSelect.Root>, 'children'> & {
  readonly options: readonly ChoiceOption[]
  readonly placeholder?: string
  readonly triggerProps?: SelectTriggerProps
  readonly portalContainer?: HTMLElement
}

function Chevron() {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

function SelectOptions({ options }: { options: readonly ChoiceOption[] }) {
  return (
    <RadixSelect.Content className={styles.selectContent} position="popper" sideOffset={4}>
      <RadixSelect.ScrollUpButton className={cx(styles.scrollButton, styles.scrollUp)}><Chevron /></RadixSelect.ScrollUpButton>
      <RadixSelect.Viewport className={styles.selectViewport} nonce={getNonce()}>
        {options.map(({ value, label, disabled }) => (
          <RadixSelect.Item key={value} value={value} disabled={disabled ?? false} className={styles.selectItem}>
            <RadixSelect.ItemText>{label}</RadixSelect.ItemText>
            <RadixSelect.ItemIndicator className={styles.itemIndicator} aria-hidden="true">✓</RadixSelect.ItemIndicator>
          </RadixSelect.Item>
        ))}
      </RadixSelect.Viewport>
      <RadixSelect.ScrollDownButton className={styles.scrollButton}><Chevron /></RadixSelect.ScrollDownButton>
    </RadixSelect.Content>
  )
}

export function Select({ options, placeholder, triggerProps, portalContainer, ...props }: SelectProps) {
  const { className, required, ...trigger } = triggerProps ?? {}
  const list = <SelectOptions options={options} />
  return (
    <RadixSelect.Root {...props} required={props.required ?? required ?? false}>
      <RadixSelect.Trigger {...trigger} className={cx(styles.selectTrigger, className)}>
        <RadixSelect.Value placeholder={placeholder} />
        <RadixSelect.Icon><Chevron /></RadixSelect.Icon>
      </RadixSelect.Trigger>
      {portalContainer ? <RadixSelect.Portal container={portalContainer}>{list}</RadixSelect.Portal> : list}
    </RadixSelect.Root>
  )
}
