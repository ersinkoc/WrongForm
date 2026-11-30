import { cx } from '@oxog/classix'
import * as RadixPopover from '@radix-ui/react-popover'
import * as RadixTooltip from '@radix-ui/react-tooltip'
import type { ComponentPropsWithRef } from 'react'
import styles from './overlays.module.css'

export type PopoverContentProps = Omit<ComponentPropsWithRef<typeof RadixPopover.Content>, 'asChild'> & {
  readonly portalContainer?: HTMLElement
}

export type TooltipContentProps = Omit<ComponentPropsWithRef<typeof RadixTooltip.Content>, 'asChild'> & {
  readonly portalContainer?: HTMLElement
}

function PopoverContent({ portalContainer, className, sideOffset = 6, ...props }: PopoverContentProps) {
  const content = <RadixPopover.Content {...props} sideOffset={sideOffset} className={cx(styles.popover, className)} />
  return portalContainer ? <RadixPopover.Portal container={portalContainer}>{content}</RadixPopover.Portal> : content
}

function TooltipContent({ portalContainer, className, sideOffset = 6, ...props }: TooltipContentProps) {
  const content = <RadixTooltip.Content {...props} sideOffset={sideOffset} className={cx(styles.tooltip, className)} />
  return portalContainer ? <RadixTooltip.Portal container={portalContainer}>{content}</RadixTooltip.Portal> : content
}

export const Popover = {
  Root: RadixPopover.Root,
  Anchor: RadixPopover.Anchor,
  Trigger: RadixPopover.Trigger,
  Content: PopoverContent,
  Close: RadixPopover.Close,
} as const

export const Tooltip = {
  Provider: RadixTooltip.Provider,
  Root: RadixTooltip.Root,
  Trigger: RadixTooltip.Trigger,
  Content: TooltipContent,
} as const
