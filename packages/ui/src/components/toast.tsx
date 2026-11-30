import { cx } from '@oxog/classix'
import * as RadixToast from '@radix-ui/react-toast'
import type { ComponentPropsWithRef } from 'react'
import styles from './toast.module.css'

export type ToastProps = ComponentPropsWithRef<typeof RadixToast.Root> & {
  readonly tone?: 'neutral' | 'success' | 'danger'
}

function ToastRoot({ tone = 'neutral', className, ...props }: ToastProps) {
  return <RadixToast.Root {...props} className={cx(styles.toast, className)} data-tone={tone} />
}

function ToastTitle({ className, ...props }: ComponentPropsWithRef<typeof RadixToast.Title>) {
  return <RadixToast.Title {...props} className={cx(styles.title, className)} />
}

function ToastDescription({ className, ...props }: ComponentPropsWithRef<typeof RadixToast.Description>) {
  return <RadixToast.Description {...props} className={cx(styles.description, className)} />
}

function ToastViewport({ className, ...props }: ComponentPropsWithRef<typeof RadixToast.Viewport>) {
  return <RadixToast.Viewport {...props} className={cx(styles.viewport, className)} />
}

export const Toast = {
  Provider: RadixToast.Provider,
  Viewport: ToastViewport,
  Root: ToastRoot,
  Title: ToastTitle,
  Description: ToastDescription,
  Action: RadixToast.Action,
  Close: RadixToast.Close,
} as const
