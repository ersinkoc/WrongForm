import { cx } from '@oxog/classix'
import * as RadixAccordion from '@radix-ui/react-accordion'
import * as RadixTabs from '@radix-ui/react-tabs'
import * as RadixToolbar from '@radix-ui/react-toolbar'
import type { ComponentPropsWithRef } from 'react'
import styles from './navigation.module.css'

function TabsRoot({ className, ...props }: ComponentPropsWithRef<typeof RadixTabs.Root>) {
  return <RadixTabs.Root {...props} className={cx(styles.tabs, className)} />
}

function TabsList({ className, ...props }: ComponentPropsWithRef<typeof RadixTabs.List>) {
  return <RadixTabs.List {...props} className={cx(styles.tabList, className)} />
}

function TabsTrigger({ className, ...props }: ComponentPropsWithRef<typeof RadixTabs.Trigger>) {
  return <RadixTabs.Trigger {...props} className={cx(styles.tab, className)} />
}

function TabsContent({ className, ...props }: ComponentPropsWithRef<typeof RadixTabs.Content>) {
  return <RadixTabs.Content {...props} className={cx(styles.tabPanel, className)} />
}

function AccordionRoot({ className, ...props }: ComponentPropsWithRef<typeof RadixAccordion.Root>) {
  return <RadixAccordion.Root {...props} className={cx(styles.accordion, className)} />
}

function AccordionItem({ className, ...props }: ComponentPropsWithRef<typeof RadixAccordion.Item>) {
  return <RadixAccordion.Item {...props} className={cx(styles.accordionItem, className)} />
}

function AccordionHeader({ className, ...props }: ComponentPropsWithRef<typeof RadixAccordion.Header>) {
  return <RadixAccordion.Header {...props} className={cx(styles.accordionHeader, className)} />
}

function AccordionTrigger({ className, children, ...props }: Omit<ComponentPropsWithRef<typeof RadixAccordion.Trigger>, 'asChild'>) {
  return <RadixAccordion.Trigger {...props} className={cx(styles.accordionTrigger, className)}>
    {children}<span aria-hidden="true" className={styles.accordionMark} />
  </RadixAccordion.Trigger>
}

function AccordionContent({ className, ...props }: ComponentPropsWithRef<typeof RadixAccordion.Content>) {
  return <RadixAccordion.Content {...props} className={cx(styles.accordionPanel, className)} />
}

export const Tabs = { Root: TabsRoot, List: TabsList, Trigger: TabsTrigger, Content: TabsContent } as const
export const Toolbar = { Root: RadixToolbar.Root, Button: RadixToolbar.Button } as const

export const Accordion = {
  Root: AccordionRoot, Item: AccordionItem, Header: AccordionHeader, Trigger: AccordionTrigger, Content: AccordionContent,
} as const
