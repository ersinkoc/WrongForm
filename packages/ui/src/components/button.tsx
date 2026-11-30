import { cx } from '@oxog/classix'
import type { ComponentPropsWithRef } from 'react'
import styles from './primitives.module.css'

export interface ButtonProps extends ComponentPropsWithRef<'button'> {
  readonly variant?: 'primary' | 'secondary' | 'danger' | 'ghost'
}

export function Button({ className, variant = 'primary', type = 'button', ...props }: ButtonProps) {
  return <button {...props} type={type} className={cx(styles.button, className)} data-variant={variant} />
}

export interface IconButtonProps extends Omit<ButtonProps, 'aria-label' | 'aria-labelledby'> {
  readonly label: string
}

export function IconButton({ label, className, children, variant = 'ghost', ...props }: IconButtonProps) {
  return (
    <Button {...props} className={cx(styles.iconButton, className)} variant={variant} aria-label={label}>
      <span aria-hidden="true">{children}</span>
    </Button>
  )
}
