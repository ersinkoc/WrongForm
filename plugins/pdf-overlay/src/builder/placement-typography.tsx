import { overlayCharacterPitch } from '@wrongform/plugin-sdk/client'
import type { PdfOverlayBinding, PdfOverlayCharacterBoxes, PdfOverlayPlacementStyle, PdfOverlayRect } from '@wrongform/plugin-sdk/client'
import { Field, Input, Select } from '@wrongform/ui'
import { useState } from 'react'
import { overlayGridPt } from './geometry.js'

const text = {
  en: {
    align: 'Alignment', left: 'Left', center: 'Center', right: 'Right', fit: 'Text fit', shrink: 'Shrink to fit', wrap: 'Wrap', clip: 'Clip',
    font: 'Font size (pt)', automatic: 'Use template size', boxes: 'Character boxes', off: 'Off', count: 'By count', pitch: 'By spacing',
    slots: 'Box count', millimeters: 'Spacing (mm)', current: 'Box spacing', invalidFont: 'Choose a font size from 1 to 144 pt.',
    invalidCount: 'Enter a positive whole number.', invalidPitch: 'Choose a positive spacing within the box width.',
  },
  tr: {
    align: 'Hizalama', left: 'Sol', center: 'Orta', right: 'Sağ', fit: 'Metin sığdırma', shrink: 'Küçült', wrap: 'Satırla', clip: 'Kırp',
    font: 'Yazı boyutu (pt)', automatic: 'Şablon boyutunu kullan', boxes: 'Karakter kutuları', off: 'Kapalı', count: 'Kutu sayısıyla', pitch: 'Aralıkla',
    slots: 'Kutu sayısı', millimeters: 'Aralık (mm)', current: 'Kutu aralığı', invalidFont: '1–144 pt arasında bir yazı boyutu seç.',
    invalidCount: 'Pozitif bir tam sayı gir.', invalidPitch: 'Kutu genişliğini aşmayan pozitif bir aralık seç.',
  },
} as const

const emptyStyle: PdfOverlayPlacementStyle = { align: 'left', fit: 'shrink' }
const alignments = ['left', 'center', 'right'] as const
const fits = ['shrink', 'wrap', 'clip'] as const
const boxModes = ['off', 'count', 'pitch'] as const

export function PlacementTypography({ locale, rect, kind, style, onChange }: {
  readonly locale: string
  readonly rect: PdfOverlayRect
  readonly kind: PdfOverlayBinding['kind'] | 'none'
  readonly style: PdfOverlayPlacementStyle | undefined
  readonly onChange: (value: PdfOverlayPlacementStyle) => void
}) {
  const copy = locale.startsWith('tr') ? text.tr : text.en
  const current = style ?? emptyStyle
  const [font, setFont] = useState(current.fontSizePt?.toString() ?? '')
  const [count, setCount] = useState(current.boxes?.kind === 'count' ? String(current.boxes.count) : '1')
  const [pitch, setPitch] = useState(current.boxes?.kind === 'pitch' ? String(current.boxes.pitchPt / overlayGridPt) : '')
  const fontNumber = Number(font)
  const badFont = font !== '' && (!Number.isFinite(fontNumber) || fontNumber < 1 || fontNumber > 144)
  const countNumber = Number(count)
  const badCount = !Number.isSafeInteger(countNumber) || countNumber <= 0
  const pitchPt = Number(pitch) * overlayGridPt
  const badPitch = !Number.isFinite(pitchPt) || pitchPt <= 0 || pitchPt > rect.widthPt + 0.000_001
  const gridPitch = overlayCharacterPitch(rect, current.boxes)
  const textBox = kind === 'field' || kind === 'expr'

  function changeBoxes(boxes?: PdfOverlayCharacterBoxes) {
    const next = { ...current }
    if (boxes) next.boxes = boxes
    else delete next.boxes
    onChange(next)
  }

  return <>
    {kind !== 'none' && kind !== 'check' && <Field label={copy.align}>{control => <Select value={current.align} triggerProps={control}
      options={alignments.map(value => ({ value, label: copy[value] }))}
      onValueChange={value => {
        const align = alignments.find(option => option === value)
        if (align) onChange({ ...current, align })
      }} />}</Field>}
    {textBox && <>
      {!current.boxes && <Field label={copy.fit}>{control => <Select value={current.fit} triggerProps={control}
        options={fits.map(value => ({ value, label: copy[value] }))}
        onValueChange={value => {
          const fit = fits.find(option => option === value)
          if (fit) onChange({ ...current, fit })
        }} />}</Field>}
      <Field label={copy.font} error={badFont ? copy.invalidFont : undefined}>{control => <Input {...control} type="number" step="any"
        min={1} max={144} placeholder={copy.automatic} value={font} onChange={event => {
          const value = event.currentTarget.value
          setFont(value)
          const number = Number(value)
          if (value === '') {
            const next = { ...current }
            delete next.fontSizePt
            onChange(next)
          } else if (Number.isFinite(number) && number >= 1 && number <= 144) onChange({ ...current, fontSizePt: number })
        }} />}</Field>
      <Field label={copy.boxes}>{control => <Select value={current.boxes?.kind ?? 'off'} triggerProps={control}
        options={boxModes.map(value => ({ value, label: copy[value] }))}
        onValueChange={value => {
          if (value === 'off') changeBoxes()
          if (value === 'count') {
            const slots = gridPitch ? Math.max(1, Math.floor((rect.widthPt + 0.000_001) / gridPitch)) : 1
            setCount(String(slots))
            changeBoxes({ kind: 'count', count: slots })
          }
          if (value === 'pitch') {
            const step = gridPitch && gridPitch <= rect.widthPt ? gridPitch : rect.widthPt
            setPitch(String(step / overlayGridPt))
            changeBoxes({ kind: 'pitch', pitchPt: step })
          }
        }} />}</Field>
      {current.boxes?.kind === 'count' && <Field label={copy.slots} error={badCount ? copy.invalidCount : undefined}>{control => <Input {...control}
        type="number" min={1} step={1} value={count} onChange={event => {
          const value = event.currentTarget.value
          setCount(value)
          const slots = Number(value)
          if (Number.isSafeInteger(slots) && slots > 0) changeBoxes({ kind: 'count', count: slots })
        }} />}</Field>}
      {current.boxes?.kind === 'pitch' && <Field label={copy.millimeters} error={badPitch ? copy.invalidPitch : undefined}>{control => <Input {...control}
        type="number" step="any" value={pitch} onChange={event => {
          const value = event.currentTarget.value
          setPitch(value)
          const step = Number(value) * overlayGridPt
          if (Number.isFinite(step) && step > 0 && step <= rect.widthPt + 0.000_001) changeBoxes({ kind: 'pitch', pitchPt: step })
        }} />}</Field>}
      {current.boxes?.kind === 'count' && gridPitch && <p className="m-0 text-sm tabular-nums text-(--wf-color-muted)">
        {copy.current} {new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(gridPitch / overlayGridPt)} mm
      </p>}
    </>}
  </>
}
