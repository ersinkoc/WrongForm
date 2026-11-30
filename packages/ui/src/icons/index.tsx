import { useDirection } from '@radix-ui/react-direction'
import { useId } from 'react'
import type { ComponentPropsWithRef, ReactNode } from 'react'

export interface IconProps extends Omit<ComponentPropsWithRef<'svg'>,
  'children' | 'viewBox' | 'role' | 'aria-label' | 'aria-labelledby' | 'aria-hidden' | 'focusable' | 'tabIndex'> {
  readonly title?: string
}

function Icon({ title, children, ...props }: IconProps & { readonly children: ReactNode }) {
  const titleId = useId()
  return (
    <svg
      width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
      strokeLinecap="round" strokeLinejoin="round" {...props} focusable="false"
      role={title ? 'img' : undefined} aria-labelledby={title ? titleId : undefined} aria-hidden={title ? undefined : true}
    >
      {title && <title id={titleId}>{title}</title>}
      {children}
    </svg>
  )
}

export function AddIcon(props: IconProps) {
  return <Icon {...props}><path d="M12 5v14M5 12h14" /></Icon>
}

export function CloseIcon(props: IconProps) {
  return <Icon {...props}><path d="m6 6 12 12M18 6 6 18" /></Icon>
}

export function CheckIcon(props: IconProps) {
  return <Icon {...props}><path d="m4 12 5 5L20 6" /></Icon>
}

export function ChevronDownIcon(props: IconProps) {
  return <Icon {...props}><path d="m6 9 6 6 6-6" /></Icon>
}

export function ChevronEndIcon(props: IconProps) {
  const direction = useDirection()
  return <Icon {...props}><path d={direction === 'rtl' ? 'm15 6-6 6 6 6' : 'm9 6 6 6-6 6'} /></Icon>
}

export function MenuIcon(props: IconProps) {
  return <Icon {...props}><path d="M4 6h16M4 12h16M4 18h16" /></Icon>
}

export function SearchIcon(props: IconProps) {
  return <Icon {...props}><circle cx="10.5" cy="10.5" r="6" /><path d="m15 15 5 5" /></Icon>
}

export function FileIcon(props: IconProps) {
  return <Icon {...props}><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Zm0 0v6h6M8 13h8M8 17h6" /></Icon>
}

export function TextIcon(props: IconProps) {
  return <Icon {...props}><path d="M4 6V4h16v2M12 4v16m-4 0h8" /></Icon>
}

export function NumberIcon(props: IconProps) {
  return <Icon {...props}><path d="m10 4-4 16m12-16-4 16M4 9h16M3 15h16" /></Icon>
}

export function InfoIcon(props: IconProps) {
  return <Icon {...props}><circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-8h.01" /></Icon>
}

export function WarningIcon(props: IconProps) {
  return <Icon {...props}><path d="m10.25 5-7 12A2 2 0 0 0 5 20h14a2 2 0 0 0 1.75-3l-7-12a2 2 0 0 0-3.5 0ZM12 9v4m0 3h.01" /></Icon>
}

export function StarIcon(props: IconProps) {
  return <Icon {...props}><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z" /></Icon>
}

export function HeartIcon(props: IconProps) {
  return <Icon {...props}><path d="M20.6 5.5a5.2 5.2 0 0 0-7.3 0L12 6.8l-1.3-1.3a5.2 5.2 0 0 0-7.3 7.3L12 21l8.6-8.2a5.2 5.2 0 0 0 0-7.3Z" /></Icon>
}

export function TrashIcon(props: IconProps) {
  return <Icon {...props}><path d="M4 6h16M9 6V4h6v2m3 0-1 14H7L6 6m4 4v6m4-6v6" /></Icon>
}
