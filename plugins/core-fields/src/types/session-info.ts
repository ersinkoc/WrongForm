import { v } from '@oxog/vld'
import type { FieldTypeDef } from '@wrongform/plugin-sdk/client'
import { textValue } from './text-value.js'

/** `notice` keeps the label and help text on the form without showing the value. */
const display = v.enum(['text', 'notice', 'hidden']).meta({ title: 'builder.property.sessionInfoDisplay' })
const languageProps = v.strictObject({ display: display.default('text') })
const deviceProps = v.strictObject({
  info: v.enum(['name', 'browser', 'os', 'type']).meta({ title: 'builder.property.deviceInfo' }).default('name'),
  display: display.default('notice'),
})
export type LanguageProps = v.infer<typeof languageProps>
export type DeviceProps = v.infer<typeof deviceProps>

const languageValue = '$form.locale'
const deviceValue = ({ info }: DeviceProps) => `$link.device.${info}`

type InfoField<Props> = Extract<FieldTypeDef<Props, string>, { kind: 'field' }>
type Node = Parameters<NonNullable<InfoField<LanguageProps>['check']>>[0]

function checkSource(node: Node, expected: string | undefined) {
  if (expected === undefined || node.logic?.value === expected) return []
  return [{ code: 'core-fields.session_info_source', severity: 'error' as const, path: ['nodes', node.id, 'logic', 'value'],
    message: 'This field is filled by the server. Restore its value expression.' }]
}

const base = {
  version: 1, kind: 'field', category: 'computed', exprType: 'string', isEmpty: textValue.isEmpty, export: textValue.export,
} as const

export const languageField: InfoField<LanguageProps> = {
  ...base, name: 'language', icon: 'text', label: { en: 'Form language', tr: 'Form dili' },
  propsSchema: languageProps, defaultProps: { display: 'text' },
  defaultValueExpression: languageValue, managedValueExpression: () => languageValue,
  designOnly: props => props.display === 'hidden',
  valueSchema: () => v.string().meta({ examples: ['en'] }),
  check: node => checkSource(node, languageValue),
  ai: { description: 'The language code in which the respondent fills the form, for example en or tr. Filled automatically.' },
}

export const deviceField: InfoField<DeviceProps> = {
  ...base, name: 'device', icon: 'grid', label: { en: 'Browser and device', tr: 'Tarayıcı ve cihaz' }, pii: true,
  propsSchema: deviceProps, defaultProps: { info: 'name', display: 'notice' },
  defaultValueExpression: '$link.device.name', managedValueExpression: deviceValue,
  designOnly: props => props.display === 'hidden',
  valueSchema: () => v.string().meta({ examples: ['Firefox, Linux'] }),
  check(node) {
    const props = deviceProps.safeParse(node.props).data
    return checkSource(node, props && deviceValue(props))
  },
  ai: { description: 'The browser, operating system or device type (desktop, tablet, mobile) that opened the form. Filled by the server.' },
}
