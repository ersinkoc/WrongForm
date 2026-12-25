import type { ContributionIssue, ExprFunctionDef, ExprType, FieldData, FieldValidationContext } from '@wrongform/engine'
import type { BlockFragment, DigitizeFieldHint, DisplayPrintBlock, FieldNode, FieldPrintValue, FormSchema, Issue, Node, Option, Text } from '@wrongform/schema'
import type { VldSchema } from './types.js'

export type { ExprFunctionDef } from '@wrongform/engine'
export type FieldValidateContext = FieldValidationContext
export type ValidateContext = FieldValidationContext

export interface FieldCheckIssue extends Pick<Issue, 'severity' | 'path'> {
  readonly code: string
  readonly message?: string
}

/** A ready-made starting point that the builder lists next to the field type. */
export interface FieldPreset<Props> {
  readonly name: string
  readonly label: Text
  readonly help?: Text
  readonly props: Props
  /** Marks the new field as personal data. Falls back to `pii` of the field type. */
  readonly sensitive?: boolean
}

/** A result that the respondent sees after the response is received. */
export interface FieldReceipt {
  readonly value: string
  readonly title?: string
  readonly text?: string
}

interface FieldDefinition<Props, Value> {
  readonly name: string
  readonly version: number
  readonly category: 'basic' | 'choice' | 'date' | 'media' | 'structure' | 'computed' | 'display' | 'locale' | 'payment'
  readonly icon: string
  readonly label: Text
  readonly propsSchema: VldSchema<Props>
  readonly defaultProps: NoInfer<Props>
  readonly presets?: readonly FieldPreset<NoInfer<Props>>[]
  readonly defaultValueExpression?: string
  readonly managedValueExpression?: (props: Props) => string | undefined
  readonly designOnly?: (props: Props) => boolean
  readonly exprType: ExprType | ((props: Props) => ExprType)
  readonly expressions?: Readonly<Record<string, ExprType>>
  readonly textTemplates?: readonly string[]
  readonly normalize?: (raw: unknown, props: Props, fieldData?: FieldData) => Value | null
  readonly isEmpty?: (value: Value, props: Props) => boolean
  /** Derives the effective answer from the stored one, for example by dropping members that an expression hides. */
  readonly resolveValue?: (value: Value, props: Props, expressionProps: Readonly<Record<string, unknown>>) => Value | null
  /** Runs `valueSchema` and `validate` for an empty optional answer too. */
  readonly validatesEmpty?: (props: Props) => boolean
  readonly validate?: (value: Value, props: Props, context: FieldValidateContext) => readonly ContributionIssue[]
  readonly check?: (node: Node, schema: FormSchema, fieldData?: FieldData) => readonly FieldCheckIssue[]
  readonly pluginDependencies?: (props: Props, fieldData?: FieldData) => readonly string[]
  readonly migrateProps?: (fromVersion: number, props: unknown) => Props
  /** Locates the chosen options in a record answer so that response distributions can count them. */
  readonly selection?: (props: Props) => { readonly member: string; readonly multiple: boolean; readonly options: readonly Option[] }
  /** Shows the final value of a field outside repeating groups on the page that follows submission. */
  readonly receipt?: (value: Value, props: Props, context: Pick<FieldPrintContext, 'locale' | 'defaultLocale'>) => FieldReceipt | undefined
  readonly pii?: boolean
  /** Offers the map of the installation to respondents of a form with this field. */
  readonly usesMap?: (props: Props) => boolean
  readonly export?: {
    columns(node: FieldNode, props: Props): readonly { readonly suffix: string; readonly label: Text }[]
    cells(value: Value | undefined, props: Props, locale: string): readonly (string | number | boolean | null)[]
  }
  readonly ai: {
    readonly description: string
    readonly propsHint?: string
    readonly digitize?: DigitizeFieldHint
    readonly examples?: readonly { readonly prompt: string; readonly props: Partial<Props> }[]
  }
}

export interface FieldPrintContext {
  readonly locale: string
  readonly defaultLocale: string
  readonly showEmpty: boolean
  readonly showAllOptions?: boolean
  readonly options?: readonly Option[]
  /** Results of the expressions that the field type declares, for example the visibility of a list item. */
  readonly expressionProps?: Readonly<Record<string, unknown>>
  readonly fieldData?: FieldData
}

export type FieldTypeDef<Props, Value> = FieldDefinition<Props, Value> & (
  | { readonly kind: 'field'; readonly valueSchema: (props: Props) => VldSchema<Value>;
      readonly fieldPrint?: (value: Value | undefined, props: Props, context: FieldPrintContext) => FieldPrintValue | null | undefined }
  | { readonly kind: 'section' | 'repeat'; readonly valueSchema?: (props: Props) => VldSchema<Value> }
  | { readonly kind: 'display'; readonly valueSchema?: (props: Props) => VldSchema<Value>;
      readonly displayPrint?: (props: Props, locale: string, defaultLocale: string) => DisplayPrintBlock | undefined }
)

export interface ValidatorDef<Params> {
  readonly name: string
  readonly paramsSchema: VldSchema<Params>
  readonly scope?: 'repeat'
  readonly expressions?: Readonly<Record<string, ExprType>>
  readonly appliesTo: readonly ExprType[] | 'any'
  readonly validate: (value: unknown, params: NoInfer<Params>, context: ValidateContext) => ContributionIssue | null
  readonly messageKey: string
  readonly ai: { readonly description: string }
}

export interface DataSourceContext {
  readonly tenantId: string
  readonly locale: string
  readonly signal: AbortSignal
}

export type RemoteValidatorContext = DataSourceContext

export interface DataSourceDef<Params> {
  readonly name: string
  readonly paramsSchema: VldSchema<Params>
  readonly cacheTtlSeconds: number
  readonly fetch: (params: NoInfer<Params>, context: DataSourceContext) => Promise<readonly Option[]>
  readonly static?: boolean
}

export interface RemoteValidatorDef<Params> {
  readonly name: string
  readonly paramsSchema: VldSchema<Params>
  readonly timeoutMs: number
  readonly cacheTtlSeconds: number
  readonly run: (params: NoInfer<Params>, context: RemoteValidatorContext) => Promise<{
    readonly valid: boolean
    readonly data?: Readonly<Record<string, unknown>>
    readonly messageKey?: string
  }>
}

export interface BlockDef {
  readonly name: string
  readonly label: Text
  readonly category: string
  readonly fragment: BlockFragment
  readonly ai: { readonly description: string }
}

export interface FormContributionRegistries {
  readonly fields: { register<Props, Value>(definition: FieldTypeDef<Props, Value>): void }
  readonly validators: { register<Params>(definition: ValidatorDef<Params>): void }
  readonly functions: { register(definition: ExprFunctionDef): void }
  readonly dataSources: { register<Params>(definition: DataSourceDef<Params>): void }
  readonly remoteValidators: { register<Params>(definition: RemoteValidatorDef<Params>): void }
  readonly blocks: { register(definition: BlockDef): void }
}

export function defineFieldType<Props, Value>(definition: FieldTypeDef<Props, Value>): FieldTypeDef<Props, Value> {
  return definition
}

export function defineValidator<Params>(definition: ValidatorDef<Params>): ValidatorDef<Params> {
  return definition
}

export function defineFunction<const Definition extends ExprFunctionDef>(definition: Definition): Definition {
  return definition
}

export function defineDataSource<Params>(definition: DataSourceDef<Params>): DataSourceDef<Params> {
  return definition
}

export function defineRemoteValidator<Params>(definition: RemoteValidatorDef<Params>): RemoteValidatorDef<Params> {
  return definition
}

export function defineBlock<const Definition extends BlockDef>(definition: Definition): Definition {
  return definition
}
