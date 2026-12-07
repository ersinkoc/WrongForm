import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { Field } from '@wrongform/ui'
import type { FieldControlProps } from '@wrongform/ui'
import { useId } from 'react'
import type { ReactNode } from 'react'
import styles from './renderer.module.css'

export interface FieldShellControl extends FieldControlProps {
  readonly ids: FieldRendererProps<unknown, unknown>['ids']
}

export interface FieldShellProps {
  readonly label: string
  readonly description?: string
  readonly help?: string
  readonly errors?: readonly string[]
  readonly required?: boolean
  readonly children: (control: FieldShellControl) => ReactNode
}

export function FieldShell({ label, description, help, errors = [], required = false, children }: FieldShellProps) {
  const input = useId()
  const ids = { input, label: `${input}-label`, description: `${input}-description`, error: `${input}-error` }
  const details = (description || help) && <span className={styles.fieldDetails}>
    {description && <span>{description}</span>}
    {help && <span>{help}</span>}
  </span>
  const error = errors.length > 1
    ? <ul className={styles.errors}>{errors.map((message, index) => <li key={index}>{message}</li>)}</ul>
    : errors[0]
  return <Field id={input} className={styles.fieldShell} label={<span id={ids.label}>{label}</span>}
    description={details} error={error} required={required}>
    {control => children({ ...control, ids })}
  </Field>
}
