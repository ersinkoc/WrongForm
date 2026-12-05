import { resolveText } from '@wrongform/plugin-sdk/client'
import type { DisplayPrintBlock } from '@wrongform/plugin-sdk/client'
import type { CalloutProps, HeadingProps, ImageProps, ParagraphProps } from './fields.js'
import { paragraphParts } from './paragraph.js'

export function printHeading(props: HeadingProps, locale: string, defaultLocale: string): DisplayPrintBlock | undefined {
  const text = resolveText(props.text, locale, defaultLocale)
  return text.trim() ? { kind: 'heading', level: props.level, text } : undefined
}

export function printParagraph(props: ParagraphProps, locale: string, defaultLocale: string): DisplayPrintBlock | undefined {
  const parts = paragraphParts(resolveText(props.text, locale, defaultLocale), () => '')
    .map(({ kind, text }) => ({ kind: kind === 'link' ? 'text' as const : kind, text }))
  return parts.some(({ text }) => text.trim()) ? { kind: 'paragraph', parts } : undefined
}

export function printCallout(props: CalloutProps, locale: string, defaultLocale: string): DisplayPrintBlock | undefined {
  const text = resolveText(props.text, locale, defaultLocale)
  return text.trim() ? { kind: 'callout', tone: props.tone, text } : undefined
}

export function printDivider(): DisplayPrintBlock { return { kind: 'divider' } }

export function printImage({ fileId, alt, align }: ImageProps, locale: string, defaultLocale: string): DisplayPrintBlock | undefined {
  if (fileId) return { kind: 'image', fileId, alt: resolveText(alt, locale, defaultLocale), align }
}
