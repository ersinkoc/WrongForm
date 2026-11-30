import { cx } from '@oxog/classix'
import type { ComponentPropsWithRef } from 'react'
import styles from './primitives.module.css'

export type InputProps = ComponentPropsWithRef<'input'>
export type TextareaProps = ComponentPropsWithRef<'textarea'>

export function Input({ className, ...props }: InputProps) {
  return <input {...props} className={cx(styles.control, className)} />
}

export function Textarea({ className, ...props }: TextareaProps) {
  return <textarea {...props} className={cx(styles.control, styles.textarea, className)} />
}
