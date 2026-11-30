import { cx } from '@oxog/classix'
import { useId } from 'react'
import type { ComponentPropsWithRef, ReactNode } from 'react'
import styles from './primitives.module.css'

export interface FieldControlProps {
  readonly id: string
  readonly required: boolean
  readonly 'aria-describedby'?: string
  readonly 'aria-invalid'?: true
}

export interface FieldProps extends Omit<ComponentPropsWithRef<'div'>, 'children' | 'id'> {
  readonly id?: string
  readonly label: ReactNode
  readonly description?: ReactNode
  readonly error?: ReactNode
  readonly required?: boolean
  readonly children: (control: FieldControlProps) => ReactNode
}

function hasContent(node: ReactNode): boolean {
  return node !== undefined && node !== null && typeof node !== 'boolean' && node !== ''
}

export function Field({ id, label, description, error, required = false, children, className, ...props }: FieldProps) {
  const automaticId = useId()
  const controlId = id ?? automaticId
  const descriptionId = hasContent(description) ? `${controlId}-description` : undefined
  const errorId = hasContent(error) ? `${controlId}-error` : undefined
  const describedBy = [descriptionId, errorId].filter(Boolean).join(' ')
  return (
    <div {...props} className={cx(styles.field, className)}>
      <label className={styles.label} htmlFor={controlId}>{label}{required && <span aria-hidden="true"> *</span>}</label>
      {children({
        id: controlId,
        required,
        ...(describedBy ? { 'aria-describedby': describedBy } : {}),
        ...(errorId ? { 'aria-invalid': true } : {}),
      })}
      {descriptionId && <div className={styles.description} id={descriptionId}>{description}</div>}
      {errorId && <div className={styles.error} id={errorId} role="alert">{error}</div>}
    </div>
  )
}
