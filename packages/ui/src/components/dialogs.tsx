import { cx } from '@oxog/classix'
import * as RadixAlert from '@radix-ui/react-alert-dialog'
import * as RadixDialog from '@radix-ui/react-dialog'
import type { ComponentPropsWithRef } from 'react'
import styles from './overlays.module.css'

export type DialogContentProps = Omit<ComponentPropsWithRef<typeof RadixDialog.Content>, 'asChild'> & {
  readonly portalContainer?: HTMLElement
}

export type AlertDialogContentProps = Omit<ComponentPropsWithRef<typeof RadixAlert.Content>, 'asChild'> & {
  readonly portalContainer?: HTMLElement
}

function DialogContent({ portalContainer, className, ...props }: DialogContentProps) {
  const overlay = <RadixDialog.Overlay className={styles.backdrop} />
  const content = <RadixDialog.Content {...props} className={cx(styles.dialog, className)} />
  return portalContainer
    ? <RadixDialog.Portal container={portalContainer}>{overlay}{content}</RadixDialog.Portal>
    : <>{overlay}{content}</>
}

function AlertDialogContent({ portalContainer, className, ...props }: AlertDialogContentProps) {
  const overlay = <RadixAlert.Overlay className={styles.backdrop} />
  const content = <RadixAlert.Content {...props} className={cx(styles.dialog, className)} />
  return portalContainer
    ? <RadixAlert.Portal container={portalContainer}>{overlay}{content}</RadixAlert.Portal>
    : <>{overlay}{content}</>
}

function DialogTitle({ className, ...props }: ComponentPropsWithRef<typeof RadixDialog.Title>) {
  return <RadixDialog.Title {...props} className={cx(styles.title, className)} />
}

function DialogDescription({ className, ...props }: ComponentPropsWithRef<typeof RadixDialog.Description>) {
  return <RadixDialog.Description {...props} className={cx(styles.description, className)} />
}

function AlertDialogTitle({ className, ...props }: ComponentPropsWithRef<typeof RadixAlert.Title>) {
  return <RadixAlert.Title {...props} className={cx(styles.title, className)} />
}

function AlertDialogDescription({ className, ...props }: ComponentPropsWithRef<typeof RadixAlert.Description>) {
  return <RadixAlert.Description {...props} className={cx(styles.description, className)} />
}

export const Dialog = {
  Root: RadixDialog.Root,
  Trigger: RadixDialog.Trigger,
  Content: DialogContent,
  Title: DialogTitle,
  Description: DialogDescription,
  Close: RadixDialog.Close,
} as const

export const AlertDialog = {
  Root: RadixAlert.Root,
  Trigger: RadixAlert.Trigger,
  Content: AlertDialogContent,
  Title: AlertDialogTitle,
  Description: AlertDialogDescription,
  Cancel: RadixAlert.Cancel,
  Action: RadixAlert.Action,
} as const
