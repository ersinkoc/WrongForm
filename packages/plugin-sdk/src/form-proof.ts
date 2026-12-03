export interface FormProofChallenge {
  readonly challenge: string
  readonly difficulty: 16 | 20
  readonly expiresAt: string
  readonly sig: string
}

export interface FormProofSolution extends FormProofChallenge {
  readonly nonce: number
}

export interface FormProofScope {
  readonly tenantId: string
  readonly linkId: string
  readonly versionId: string
  readonly level: 'low' | 'high'
}

export type FormProofFactory = (key: Uint8Array) => {
  issue(scope: FormProofScope, now: Date): Promise<FormProofChallenge>
  verify(scope: FormProofScope, solution: FormProofSolution, now: Date): Promise<boolean>
}

export type FormSubmissionGuard = (input: {
  readonly honeypotEnabled: boolean
  readonly honeypotValue: string
  readonly minFillSeconds: number
  readonly elapsedMs: number
}) => 'allow' | 'reject'
