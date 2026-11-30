import type { v } from '@oxog/vld'
import type * as validators from './validators.js'

export type NodeId = v.infer<typeof validators.nodeIdSchema>
export type PageId = v.infer<typeof validators.pageIdSchema>
export type DataKey = v.infer<typeof validators.dataKeySchema>
export type PluginId = v.infer<typeof validators.pluginIdSchema>
export type NodeType = v.infer<typeof validators.nodeTypeSchema>
export type Locale = v.infer<typeof validators.localeSchema>
export type Expr = v.infer<typeof validators.exprSchema>
export type Text = v.infer<typeof validators.textSchema>
export type FormSchema = v.infer<typeof validators.formSchema>
export type Variable = v.infer<typeof validators.variableSchema>
export type FormSettings = v.infer<typeof validators.formSettingsSchema>
export type FormAiSettings = v.infer<typeof validators.formAiSettingsSchema>
export type SubmissionStatusDef = v.infer<typeof validators.submissionStatusDefSchema>
export type SubmitSettings = v.infer<typeof validators.submitSettingsSchema>
export type Confirmation = v.infer<typeof validators.confirmationSchema>
export type Page = v.infer<typeof validators.pageSchema>
export type NavRule = v.infer<typeof validators.navRuleSchema>
export type Node = v.infer<typeof validators.nodeSchema>
export type NodeBase = v.infer<typeof validators.nodeBaseSchema>
export type FieldNode = v.infer<typeof validators.fieldNodeSchema>
export type SectionNode = v.infer<typeof validators.sectionNodeSchema>
export type RepeatNode = v.infer<typeof validators.repeatNodeSchema>
export type ContainerNode = SectionNode | RepeatNode
export type DisplayNode = v.infer<typeof validators.displayNodeSchema>
export type Layout = v.infer<typeof validators.layoutSchema>
export type NodeLogic = v.infer<typeof validators.nodeLogicSchema>
export type NodePrint = v.infer<typeof validators.nodePrintSchema>
export type ValidationRef = v.infer<typeof validators.validationRefSchema>
export type BlockRef = v.infer<typeof validators.blockRefSchema>
export type RepeatProps = v.infer<typeof validators.repeatPropsSchema>
export type ChoiceProps = v.infer<typeof validators.choicePropsSchema>
export type Option = v.infer<typeof validators.optionSchema>
export type FormValues = v.infer<typeof validators.formValuesSchema>
export type Value = v.infer<typeof validators.valueSchema>
export type Money = v.infer<typeof validators.moneySchema>
export type FileRef = v.infer<typeof validators.fileRefSchema>
export type Address = v.infer<typeof validators.addressSchema>
export type PrintSettings = v.infer<typeof validators.printSettingsSchema>
export type BlockFragment = v.infer<typeof validators.blockFragmentSchema>

export interface Issue {
  code: 'schema.invalid' | 'node.orphan' | 'node.multi_parent' | 'key.duplicate' | 'key.invalid'
    | 'text.missing_default' | 'text.missing_translation'
  severity: 'error' | 'warning'
  path: readonly (string | number)[]
}
