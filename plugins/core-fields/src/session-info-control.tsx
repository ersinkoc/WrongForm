import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { languageName } from './session-info-format.js'
import type { DeviceProps, LanguageProps } from './types/session-info.js'

function Result({ field: { ids, control }, text }: { readonly field: Pick<FieldRendererProps<unknown, string>, 'ids' | 'control'>; readonly text: string }) {
  return <output {...control} id={ids.input} aria-labelledby={ids.label}
    className="block rounded-lg border border-(--wf-color-border) bg-(--wf-color-background) px-3 py-2 [overflow-wrap:anywhere]">{text}</output>
}

function displayText({ mode, t, value }: Pick<FieldRendererProps<unknown, string>, 'mode' | 't' | 'value'>,
  display: LanguageProps['display'], format: (value: string) => string) {
  if (mode !== 'design' && display !== 'notice') return value ? format(value) : '—'
  return t('form.filledAutomatically')
}

export function LanguageControl(field: FieldRendererProps<LanguageProps, string>) {
  return <Result field={field}
    text={displayText(field, field.props.display, code => languageName(code, field.locale))} />
}

export function DeviceControl(field: FieldRendererProps<DeviceProps, string>) {
  const { props, t } = field
  const types: Readonly<Record<string, string>> = { desktop: t('form.deviceDesktop'), tablet: t('form.deviceTablet'), mobile: t('form.deviceMobile') }
  return <Result field={field}
    text={displayText(field, props.display, value => props.info === 'type' ? types[value] ?? value : value)} />
}
