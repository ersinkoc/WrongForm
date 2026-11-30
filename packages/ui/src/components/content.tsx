import { cx } from '@oxog/classix'
import type { ComponentPropsWithRef, ReactNode } from 'react'
import styles from './primitives.module.css'

export interface BadgeProps extends ComponentPropsWithRef<'span'> {
  readonly tone?: 'neutral' | 'success' | 'danger'
}

export function Badge({ className, tone = 'neutral', ...props }: BadgeProps) {
  return <span {...props} className={cx(styles.badge, className)} data-tone={tone} />
}

export function Card({ className, ...props }: ComponentPropsWithRef<'div'>) {
  return <div {...props} className={cx(styles.card, className)} />
}

export type SkeletonProps = Omit<ComponentPropsWithRef<'span'>, 'children' | 'role' | 'tabIndex'>

export function Skeleton({ className, ...props }: SkeletonProps) {
  return <span {...props} className={cx(styles.skeleton, className)} aria-hidden="true" />
}

export interface EmptyStateProps extends Omit<ComponentPropsWithRef<'div'>, 'children' | 'title'> {
  readonly title: string
  readonly description?: ReactNode
  readonly action?: ReactNode
}

export function EmptyState({ title, description, action, className, ...props }: EmptyStateProps) {
  return (
    <div {...props} className={cx(styles.emptyState, className)}>
      <h2>{title}</h2>
      {description && <div className={styles.description}>{description}</div>}
      {action}
    </div>
  )
}
