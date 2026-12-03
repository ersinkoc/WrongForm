import type { v } from '@oxog/vld'
import type { Option, PhoneMeta, Text } from '@wrongform/schema'

export type { BlockFragment, FieldNode, FileRef, FormSchema, FormValues, Option, Text } from '@wrongform/schema'
export type { ContributionIssue, ExprCallContext, ExprFunctionSignature, ExprType, ExprValue, FieldData, FieldValidationContext, NodeState } from '@wrongform/engine'

export type VldSchema<Value = unknown> = v.Schema<Value, unknown, unknown>
export type PluginSetup<Context> = (context: Context) => void | Promise<void>

export interface NamedContribution {
  readonly name: string
}

export type ClientComponent<Props> = (props: Props) => unknown

export type AddressChoices =
  | { readonly kind: 'list'; readonly options: readonly Option[] }
  | { readonly kind: 'dependent'; readonly parent: string; readonly byValue: Readonly<Record<string, readonly Option[]>> }

export interface AddressFormatDef {
  readonly country: string
  readonly fields: readonly {
    readonly key: string
    readonly label: Text
    readonly required: boolean
    readonly dataSource?: string
    readonly choices?: AddressChoices
    readonly pattern?: string
  }[]
  readonly printTemplate: string
}

export type PhoneMetaDef = PhoneMeta

export interface LocaleRegistry {
  registerMessages(locale: string, messages: Readonly<Record<string, string>>): void
  registerAddressFormat(definition: AddressFormatDef): void
  registerPhoneMeta(definition: PhoneMetaDef): void
}
