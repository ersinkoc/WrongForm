import type { v } from '@oxog/vld'
import type { Text } from '@wrongform/schema'

export type { BlockFragment, FieldNode, FileRef, FormSchema, FormValues, Option, Text } from '@wrongform/schema'
export type { ContributionIssue, ExprCallContext, ExprFunctionSignature, ExprType, ExprValue, FieldValidationContext, NodeState } from '@wrongform/engine'

export type VldSchema<Value = unknown> = v.Schema<Value, unknown, unknown>
export type PluginSetup<Context> = (context: Context) => void | Promise<void>

export interface NamedContribution {
  readonly name: string
}

export interface ContributionRegistry {
  register<Definition extends NamedContribution>(definition: Definition): void
}

export type ClientComponent<Props> = (props: Props) => unknown

export interface AddressFormatDef {
  readonly country: string
  readonly fields: readonly {
    readonly key: string
    readonly label: Text
    readonly required: boolean
    readonly dataSource?: string
    readonly pattern?: string
  }[]
  readonly printTemplate: string
}

export interface PhoneMetaDef {
  readonly country: string
  readonly callingCode: string
  readonly nationalPattern: string
  readonly example: string
}

export interface LocaleRegistry {
  registerMessages(locale: string, messages: Readonly<Record<string, string>>): void
  registerAddressFormat(definition: AddressFormatDef): void
  registerPhoneMeta(definition: PhoneMetaDef): void
}
