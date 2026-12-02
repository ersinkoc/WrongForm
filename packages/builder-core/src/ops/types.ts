import type { v } from '@oxog/vld'
import type { FormSchema, Issue, Node, NodeType } from '@wrongform/schema'
import type * as schemas from './schemas.js'

export type ParentRef = v.infer<typeof schemas.parentRefSchema>
export type NodePath = v.infer<typeof schemas.nodePathSchema>
export type PagePath = v.infer<typeof schemas.pagePathSchema>
export type FormPath = v.infer<typeof schemas.formPathSchema>
export type Op = v.infer<typeof schemas.opSchema>
export type OpEnvelope = v.infer<typeof schemas.opEnvelopeSchema>
export type Transaction = v.infer<typeof schemas.transactionSchema>

export interface OpError {
  readonly code: 'invalid_op' | 'invalid_value' | 'invalid_index' | 'invalid_structure' | 'target_deleted' | 'parent_deleted'
    | 'id_conflict' | 'cycle' | 'unknown_type' | 'revision_changed'
  readonly path?: readonly (string | number)[]
  readonly issues?: readonly Issue[]
}

export interface AppliedOp {
  readonly schema: FormSchema
  readonly inverse: Op[]
}

export interface NodeDefinition {
  readonly kind: Node['kind']
  readonly propsSchema: Pick<v.Schema<unknown, unknown, unknown>, 'safeParse'>
  readonly textTemplates?: readonly string[]
  readonly expressionProps?: readonly string[]
  readonly defaultValueExpression?: string
  readonly managedValueExpression?: (props: unknown) => string | undefined
  readonly migrateProps?: (fromVersion: number, props: unknown) => unknown
}

export type NodeRegistry = (type: NodeType, version: number) => NodeDefinition | undefined
