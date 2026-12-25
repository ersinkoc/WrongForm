import { resolveText } from '@wrongform/plugin-sdk/client'
import type { FieldNode, Text } from '@wrongform/plugin-sdk/client'

export function exportComponentLabel(node: Pick<FieldNode, 'key' | 'label'>, label: Text, key: string, separator = ' · '): Text {
  const fieldLabel = node.label ?? {}
  const locales = new Set([...Object.keys(fieldLabel), ...Object.keys(label)])
  const fieldFallback = Object.values(fieldLabel)[0] || node.key
  const componentFallback = Object.values(label)[0] || key
  return Object.fromEntries([...locales].map(locale => [
    locale, `${resolveText(fieldLabel, locale, 'en') || fieldFallback}${separator}${resolveText(label, locale, 'en') || componentFallback}`,
  ]))
}
