import { Field, Select } from '@wrongform/ui'
import type { DesignedTemplate } from '../model.js'
import { ColorSetting, NumberSetting } from './settings-controls.js'
import type { SettingsText } from './settings-controls.js'

export function Typography({ styles, copy, change }: {
  readonly styles: DesignedTemplate['styles']; readonly copy: SettingsText
  readonly change: (styles: DesignedTemplate['styles']) => void
}) {
  const families = ['sans', 'serif', 'mono'] as const
  return <details className="border-t border-(--wf-color-control-border)/50 pt-3">
    <summary className="cursor-pointer text-sm font-medium">{copy.typography}</summary>
    <div className="mt-3 grid grid-cols-2 gap-3">
      <Field label={copy.font} className="col-span-2">{control => <Select triggerProps={control} value={styles.fontFamily}
        options={families.map(family => ({ value: family, label: copy[family] }))} onValueChange={value => {
          const fontFamily = families.find(family => family === value)
          if (fontFamily) change({ ...styles, fontFamily })
        }} />}</Field>
      <NumberSetting label={copy.size} value={styles.baseSizePt} min={6} max={72} step={0.1}
        change={baseSizePt => change({ ...styles, baseSizePt })} />
      <NumberSetting label={copy.lineHeight} value={styles.lineHeight} min={0.8} max={3} step={0.1}
        change={lineHeight => change({ ...styles, lineHeight })} />
      <ColorSetting label={copy.color} value={styles.textColor} change={textColor => change({ ...styles, textColor })} />
      <ColorSetting label={copy.accent} value={styles.accentColor} change={accentColor => change({ ...styles, accentColor })} />
    </div>
  </details>
}
