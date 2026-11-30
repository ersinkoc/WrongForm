import { cx } from '@oxog/classix'
import * as RadixContext from '@radix-ui/react-context-menu'
import * as RadixDropdown from '@radix-ui/react-dropdown-menu'
import type { ComponentPropsWithRef } from 'react'
import styles from './navigation.module.css'

interface MenuPortalProps {
  readonly portalContainer?: HTMLElement
}

export type DropdownMenuContentProps = ComponentPropsWithRef<typeof RadixDropdown.Content> & MenuPortalProps
export type ContextMenuContentProps = ComponentPropsWithRef<typeof RadixContext.Content> & MenuPortalProps

function DropdownContent({ portalContainer, className, sideOffset = 6, ...props }: DropdownMenuContentProps) {
  const content = <RadixDropdown.Content {...props} sideOffset={sideOffset} className={cx(styles.menu, className)} />
  return portalContainer ? <RadixDropdown.Portal container={portalContainer}>{content}</RadixDropdown.Portal> : content
}

function ContextContent({ portalContainer, className, ...props }: ContextMenuContentProps) {
  const content = <RadixContext.Content {...props} className={cx(styles.menu, className)} />
  return portalContainer ? <RadixContext.Portal container={portalContainer}>{content}</RadixContext.Portal> : content
}

function SubmenuArrow() {
  return <span aria-hidden="true" className={styles.submenuArrow}>›</span>
}

function DropdownItem({ className, ...props }: ComponentPropsWithRef<typeof RadixDropdown.Item>) {
  return <RadixDropdown.Item {...props} className={cx(styles.menuItem, className)} />
}

function ContextItem({ className, ...props }: ComponentPropsWithRef<typeof RadixContext.Item>) {
  return <RadixContext.Item {...props} className={cx(styles.menuItem, className)} />
}

function DropdownCheckboxItem({ className, children, ...props }: Omit<ComponentPropsWithRef<typeof RadixDropdown.CheckboxItem>, 'asChild'>) {
  return <RadixDropdown.CheckboxItem {...props} className={cx(styles.menuItem, className)}>
    {children}<RadixDropdown.ItemIndicator aria-hidden="true">✓</RadixDropdown.ItemIndicator>
  </RadixDropdown.CheckboxItem>
}

function ContextCheckboxItem({ className, children, ...props }: Omit<ComponentPropsWithRef<typeof RadixContext.CheckboxItem>, 'asChild'>) {
  return <RadixContext.CheckboxItem {...props} className={cx(styles.menuItem, className)}>
    {children}<RadixContext.ItemIndicator aria-hidden="true">✓</RadixContext.ItemIndicator>
  </RadixContext.CheckboxItem>
}

function DropdownRadioItem({ className, children, ...props }: Omit<ComponentPropsWithRef<typeof RadixDropdown.RadioItem>, 'asChild'>) {
  return <RadixDropdown.RadioItem {...props} className={cx(styles.menuItem, className)}>
    {children}<RadixDropdown.ItemIndicator aria-hidden="true">✓</RadixDropdown.ItemIndicator>
  </RadixDropdown.RadioItem>
}

function ContextRadioItem({ className, children, ...props }: Omit<ComponentPropsWithRef<typeof RadixContext.RadioItem>, 'asChild'>) {
  return <RadixContext.RadioItem {...props} className={cx(styles.menuItem, className)}>
    {children}<RadixContext.ItemIndicator aria-hidden="true">✓</RadixContext.ItemIndicator>
  </RadixContext.RadioItem>
}

function DropdownSeparator({ className, ...props }: ComponentPropsWithRef<typeof RadixDropdown.Separator>) {
  return <RadixDropdown.Separator {...props} className={cx(styles.separator, className)} />
}

function ContextSeparator({ className, ...props }: ComponentPropsWithRef<typeof RadixContext.Separator>) {
  return <RadixContext.Separator {...props} className={cx(styles.separator, className)} />
}

function DropdownSubTrigger({ className, children, ...props }: Omit<ComponentPropsWithRef<typeof RadixDropdown.SubTrigger>, 'asChild'>) {
  return <RadixDropdown.SubTrigger {...props} className={cx(styles.menuItem, className)}>{children}<SubmenuArrow /></RadixDropdown.SubTrigger>
}

function ContextSubTrigger({ className, children, ...props }: Omit<ComponentPropsWithRef<typeof RadixContext.SubTrigger>, 'asChild'>) {
  return <RadixContext.SubTrigger {...props} className={cx(styles.menuItem, className)}>{children}<SubmenuArrow /></RadixContext.SubTrigger>
}

function DropdownSubContent({ portalContainer, className, ...props }: ComponentPropsWithRef<typeof RadixDropdown.SubContent> & MenuPortalProps) {
  const content = <RadixDropdown.SubContent {...props} className={cx(styles.menu, className)} />
  return portalContainer ? <RadixDropdown.Portal container={portalContainer}>{content}</RadixDropdown.Portal> : content
}

function ContextSubContent({ portalContainer, className, ...props }: ComponentPropsWithRef<typeof RadixContext.SubContent> & MenuPortalProps) {
  const content = <RadixContext.SubContent {...props} className={cx(styles.menu, className)} />
  return portalContainer ? <RadixContext.Portal container={portalContainer}>{content}</RadixContext.Portal> : content
}

export const DropdownMenu = {
  Root: RadixDropdown.Root, Trigger: RadixDropdown.Trigger, Content: DropdownContent,
  Group: RadixDropdown.Group, Label: RadixDropdown.Label, Separator: DropdownSeparator, Item: DropdownItem,
  CheckboxItem: DropdownCheckboxItem, RadioGroup: RadixDropdown.RadioGroup, RadioItem: DropdownRadioItem,
  Sub: RadixDropdown.Sub, SubTrigger: DropdownSubTrigger, SubContent: DropdownSubContent,
} as const

export const ContextMenu = {
  Root: RadixContext.Root, Trigger: RadixContext.Trigger, Content: ContextContent,
  Group: RadixContext.Group, Label: RadixContext.Label, Separator: ContextSeparator, Item: ContextItem,
  CheckboxItem: ContextCheckboxItem, RadioGroup: RadixContext.RadioGroup, RadioItem: ContextRadioItem,
  Sub: RadixContext.Sub, SubTrigger: ContextSubTrigger, SubContent: ContextSubContent,
} as const
