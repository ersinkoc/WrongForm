import type { FormSchema } from '@wrongform/builder-core'

type DeviceType = 'desktop' | 'tablet' | 'mobile'

export interface RespondentDevice {
  readonly browser?: string
  readonly os?: string
  readonly type?: DeviceType
  readonly name?: string
}

const maximumAgentLength = 512
// Browsers built on another engine also name that engine, so the more specific product comes first.
const browsers = [
  ['Edge', /Edg(?:A|iOS|e)?\//u], ['Opera', /(?:OPR|OPiOS|Opera)\//u], ['Samsung Internet', /SamsungBrowser\//u],
  ['Firefox', /(?:Firefox|FxiOS)\//u], ['Chrome', /(?:Chrome|CriOS|Chromium)\//u], ['Safari', /Version\/[^ ]+.* Safari\//u],
] as const
const systems = [
  ['iOS', /iPhone|iPad|iPod/u], ['Android', /Android/u], ['Windows', /Windows/u], ['macOS', /Macintosh/u],
  ['ChromeOS', /CrOS/u], ['Linux', /Linux/u],
] as const

export function deviceClass(agent: string | null | undefined): DeviceType | undefined {
  if (!agent) return
  const value = agent.slice(0, maximumAgentLength)
  if (/(iPad|Tablet)/iu.test(value) || (/Android/iu.test(value) && !/Mobile/iu.test(value))) return 'tablet'
  return /Mobile|iPhone|Android/iu.test(value) ? 'mobile' : 'desktop'
}

function describeDevice(agent: string | null | undefined): RespondentDevice {
  const value = agent?.slice(0, maximumAgentLength) ?? ''
  const browser = browsers.find(([, pattern]) => pattern.test(value))?.[0]
  const os = systems.find(([, pattern]) => pattern.test(value))?.[0]
  // A script or an unknown client is not reported as a desktop computer.
  const type = browser || os ? deviceClass(value) : undefined
  const name = [browser, os].filter(Boolean).join(', ')
  return { ...(browser && { browser }), ...(os && { os }), ...(type && { type }), ...(name && { name }) }
}

/** Device details are personal data, so they are read only for a form whose expressions use them. */
export function respondentDevice(schema: FormSchema, agent: string | null | undefined): RespondentDevice | undefined {
  if (!/\$link\s*(?:\.|\[)[\s\\"']*device\b/u.test(JSON.stringify(schema))) return
  return describeDevice(agent)
}
