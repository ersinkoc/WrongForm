import type { ExprRecord, ExprValue } from '../stdlib/types.js'
import type { ValuePath } from './form-engine.js'

export interface RemoteResult {
  status: 'pending' | 'done' | 'error'
  valid: boolean | null
  data: ExprRecord | null
  messageKey?: string
}

export interface RemoteRequest {
  validatorId: string
  path: ValuePath
  value: ExprValue
  params: ExprRecord
}

export interface RemoteEntry {
  request: RemoteRequest
  result: RemoteResult
}

export type RemoteState = readonly RemoteEntry[]
