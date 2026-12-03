import type { ThemeTokens } from '@wrongform/sdk'
import { Field, Input, Select } from '@wrongform/ui'
import { useMessages } from '../../../i18n.js'
import type { Message } from '../../../i18n.js'
import { hexColor } from './theme-preview.js'
import type { PreviewScheme } from './theme-preview.js'

const paletteFields = [
  ['primary', 'themes.primary'], ['primaryContrast', 'themes.primaryContrast'],
  ['background', 'themes.background'], ['surface', 'themes.surface'],
  ['text', 'themes.text'], ['muted', 'themes.muted'],
  ['danger', 'themes.danger'], ['success', 'themes.success'],
] as const
const defaults = {
  light: { primary: '#1e40af', primaryContrast: '#ffffff', background: '#f6f8fc', surface: '#ffffff',
    text: '#121b2c', muted: '#475569', danger: '#a31d16', success: '#146342' },
  dark: { primary: '#aac4ff', primaryContrast: '#13234f', background: '#0f172a', surface: '#17243a',
    text: '#f1f5ff', muted: '#c0cce0', danger: '#fca5a5', success: '#86e2b9' },
}

export function ThemePalette({ tokens, scheme, change }: {
  readonly tokens: ThemeTokens
  readonly scheme: PreviewScheme
  readonly change: (input: Partial<ThemeTokens>) => void
}) {
  const { t } = useMessages()
  const palette = tokens.colors?.[scheme]
  return <div className="grid min-w-0 grid-cols-2 gap-3">
    {paletteFields.map(([key, message]) => {
      const current = palette?.[key] ?? ''
      const value = hexColor(current)
      const label = t(message)
      const fallback = defaults[scheme][key]
      function setColor(color: string) {
        const next: Partial<Record<typeof key, string | undefined>> = { ...palette, [key]: color }
        if (!color) delete next[key]
        change({ colors: { ...tokens.colors, [scheme]: next } })
      }
      return <Field key={key} label={label} error={current && !value ? t('themes.invalidColor') : undefined}>
        {control => <div className="flex min-w-0 items-center gap-1">
          <input type="color" aria-label={t('themes.pickColor', { label })} value={value ?? fallback}
            className="size-8 shrink-0 cursor-pointer rounded-md border border-(--wf-color-border) bg-transparent p-0.5"
            onChange={event => setColor(event.currentTarget.value)} />
          <Input {...control} aria-label={label} autoCapitalize="none" spellCheck={false} maxLength={7}
            className="min-w-0 font-mono" value={current} placeholder={fallback}
            onChange={event => setColor(event.currentTarget.value)} />
        </div>}
      </Field>
    })}
  </div>
}

function Choice<Value extends string>({ label, value, options, onChange }: {
  readonly label: Message
  readonly value: Value
  readonly options: readonly (readonly [Value, Message])[]
  readonly onChange: (value: Value) => void
}) {
  const { t } = useMessages()
  return <Field label={t(label)}>{control => <Select value={value} triggerProps={control}
    options={options.map(([value, name]) => ({ value, label: t(name) }))}
    onValueChange={value => {
      const selected = options.find(([name]) => name === value)
      if (selected) onChange(selected[0])
    }} />}</Field>
}

export function ThemeLayout({ tokens, change }: {
  readonly tokens: ThemeTokens
  readonly change: (input: Partial<ThemeTokens>) => void
}) {
  const { t } = useMessages()
  const { layout, font } = tokens
  const sizes = [14, 15, 16, 17, 18] as const
  return <div className="grid min-w-0 grid-cols-2 gap-3">
    <Choice label="themes.formMode" value={tokens.mode ?? 'system'}
      options={ [['system', 'themes.system'], ['light', 'themes.light'], ['dark', 'themes.dark']] }
      onChange={mode => change({ mode })} />
    <Choice label="themes.family" value={font?.family ?? 'system'}
      options={ [['system', 'themes.systemFont'], ['inter', 'themes.inter'], ['serif', 'themes.serif']] }
      onChange={family => change({ font: { ...font, family } })} />
    <Field label={t('themes.size')}>{control => <Select value={String(font?.baseSize ?? 16)} triggerProps={control}
      options={sizes.map(size => ({ value: String(size), label: `${size} px` }))}
      onValueChange={value => {
        const baseSize = sizes.find(size => String(size) === value)
        if (baseSize) change({ font: { ...font, baseSize } })
      }} />}</Field>
    <Choice label="themes.radius" value={tokens.radius ?? 'md'}
      options={ [['none', 'themes.square'], ['sm', 'themes.small'], ['md', 'themes.medium'], ['lg', 'themes.large'], ['full', 'themes.round']] }
      onChange={radius => change({ radius })} />
    <Choice label="themes.density" value={tokens.density ?? 'comfortable'}
      options={ [['comfortable', 'themes.comfortable'], ['compact', 'themes.compact']] }
      onChange={density => change({ density })} />
    <Choice label="themes.alignment" value={layout?.align ?? 'center'}
      options={ [['center', 'themes.center'], ['left', 'themes.start']] }
      onChange={align => change({ layout: { ...layout, align } })} />
    <Field label={t('themes.width')} error={layout?.maxWidth !== undefined && (layout.maxWidth < 320 || layout.maxWidth > 1440)
      ? t('themes.invalidWidth') : undefined}>
      {control => <Input {...control} type="number" min={320} max={1440} inputMode="numeric"
        placeholder="736" value={layout?.maxWidth ?? ''}
        onChange={event => {
          const value = event.currentTarget.valueAsNumber
          const next = { ...layout }
          if (Number.isNaN(value)) delete next.maxWidth
          else next.maxWidth = value
          change({ layout: next })
        }} />}
    </Field>
  </div>
}
