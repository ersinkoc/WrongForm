import { v } from '@oxog/vld'
import type { PdfElementInspectorProps, PdfLayoutElementEditor } from '@wrongform/plugin-sdk/client'
import { Component, useMemo, useState } from 'react'
import type { ComponentType, ReactNode } from 'react'
import type { SettingsText } from './settings-controls.js'

const propertiesSchema = v.record(v.json<unknown>())

class InspectorBoundary extends Component<{ readonly children: ReactNode; readonly fallback: ReactNode }> {
  override state = { failed: false }

  static getDerivedStateFromError() { return { failed: true } }

  override render() { return this.state.failed ? this.props.fallback : this.props.children }
}

export function ElementInspector({ element, properties, locale, copy, change }: {
  readonly element: PdfLayoutElementEditor | undefined
  readonly properties: Record<string, unknown>
  readonly locale: string
  readonly copy: SettingsText
  readonly change: (properties: Record<string, unknown>) => void
}) {
  const value = useMemo(() => structuredClone(properties), [properties])
  const [invalid, setInvalid] = useState(false)
  const Inspector = element?.inspector as ComponentType<PdfElementInspectorProps> | undefined
  const unavailable = <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{copy.extensionUnavailable}</p>

  function update(next: Record<string, unknown>) {
    const checked = propertiesSchema.safeParse(next)
    if (!checked.success) {
      setInvalid(true)
      return
    }
    const normalized = element?.normalizeProps ? element.normalizeProps(checked.data) : checked.data
    const accepted = propertiesSchema.safeParse(normalized)
    setInvalid(!accepted.success)
    if (accepted.success) change(accepted.data)
  }

  return Inspector ? <InspectorBoundary fallback={unavailable}>
    <Inspector value={value} locale={locale} onChange={update} />
    {invalid && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{copy.invalidProperties}</p>}
  </InspectorBoundary> : unavailable
}
