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

export function GripIcon(props: IconProps) {
  return <Icon {...props} fill="currentColor" stroke="none">
    <circle cx="9" cy="5" r="1.5" /><circle cx="15" cy="5" r="1.5" />
    <circle cx="9" cy="12" r="1.5" /><circle cx="15" cy="12" r="1.5" />
    <circle cx="9" cy="19" r="1.5" /><circle cx="15" cy="19" r="1.5" />
  </Icon>
}

export function MoreIcon(props: IconProps) {
  return <Icon {...props} fill="currentColor" stroke="none">
    <circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" />
  </Icon>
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

export function CalendarIcon(props: IconProps) {
  return <Icon {...props}><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M16 3v4M8 3v4M3 10h18" /></Icon>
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

export function GridIcon(props: IconProps) {
  return <Icon {...props}><rect x={3} y={3} width={7} height={7} rx={1} /><rect x={14} y={3} width={7} height={7} rx={1} />
    <rect x={3} y={14} width={7} height={7} rx={1} /><rect x={14} y={14} width={7} height={7} rx={1} /></Icon>
}

export function BuildingIcon(props: IconProps) {
  return <Icon {...props}><path d="M4 21h16M6 21V5l12-2v18M10 8h.01M14 8h.01M10 12h.01M14 12h.01M10 16h.01M14 16h.01" /></Icon>
}

export function UsersIcon(props: IconProps) {
  return <Icon {...props}><circle cx={9} cy={8} r={3} /><path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-15a3 3 0 0 1 0 6m5 9v-2a4 4 0 0 0-3-4" /></Icon>
}

export function FolderIcon(props: IconProps) {
  return <Icon {...props}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" /></Icon>
}

export function LayersIcon(props: IconProps) {
  return <Icon {...props}><path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5" /></Icon>
}

export function ShieldIcon(props: IconProps) {
  return <Icon {...props}><path d="m12 3 8 3v5c0 4-3 7-8 10-5-3-8-6-8-10V6l8-3Zm-3 9 2 2 4-4" /></Icon>
}

export function PulseIcon(props: IconProps) {
  return <Icon {...props}><path d="M3 12h5l3-7 3 14 2-7h5" /></Icon>
}

export function ClockIcon(props: IconProps) {
  return <Icon {...props}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Icon>
}

export function TextIcon(props: IconProps) {
  return <Icon {...props}><path d="M4 6V4h16v2M12 4v16m-4 0h8" /></Icon>
}

export function CommentIcon(props: IconProps) {
  return <Icon {...props}><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.5-3.1A7.5 7.5 0 1 1 20 11.5Z" /><path d="M9 10h7m-7 4h5" /></Icon>
}

export function MailIcon(props: IconProps) {
  return <Icon {...props}><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m4 7 8 6 8-6" /></Icon>
}

export function PhoneIcon(props: IconProps) {
  return <Icon {...props}><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M10.5 6h3M12 18h.01" /></Icon>
}

export function ToggleIcon(props: IconProps) {
  return <Icon {...props}><rect x="2" y="6" width="20" height="12" rx="6" /><circle cx="8" cy="12" r="3" /></Icon>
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
