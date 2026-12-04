import type { FormSchema, FormValues } from '@wrongform/schema'
import type { PrintModel } from './providers.js'

type Data = Readonly<Record<string, unknown>>
type Definition<Input, Write extends keyof Input = never> = {
  readonly input: Readonly<Input>
  readonly output: Readonly<Partial<Pick<Input, Write>>>
}

export interface HookIssue {
  readonly code: string
  readonly path: readonly (string | number)[]
  readonly message?: string
  readonly messageKey?: string
  readonly severity?: 'error' | 'warning'
}

export type HookActor =
  | { readonly kind: 'user' | 'respondent' | 'apiKey' | 'plugin'; readonly id: string }
  | { readonly kind: 'system'; readonly id?: string }

type SessionRequest = Readonly<{ ip: string; country?: string; userAgent?: string }>
type SubmissionValidation<Values = Readonly<FormValues>> = { schema: FormSchema; values: Values; session: Data }

export interface HookMap {
  'form.ops.beforeApply': Definition<{ form: Data; ops: readonly Data[]; actor: HookActor }, 'ops'>
  'form.beforePublish': Definition<{ form: Data; schema: FormSchema; issues: readonly HookIssue[] }, 'issues'>
  'runtime.bootstrap': Definition<{ form: Data; version: Data; link: Data; payload: Data }, 'payload'>
  'session.beforeStart': Definition<{ link: Data; request: SessionRequest }>
  'submission.beforeValidate': Definition<SubmissionValidation<Data>, 'values'>
  'submission.validate': Definition<SubmissionValidation & { issues: readonly HookIssue[] }, 'issues'>
  'submission.beforeSave': Definition<{ submission: Data }, 'submission'>
  'submission.beforeStatusChange': Definition<{ submission: Data; from: string; to: string; actor: HookActor }>
  'file.beforeAccept': Definition<{
    file: Data; owner: Data; sniffedMime: string; action?: 'accept' | 'quarantine' | 'reject'; reason?: string
  }, 'action' | 'reason'>
  'export.row': Definition<{ form: Data; columns: readonly Data[]; row: readonly unknown[] }, 'row'>
  'webhook.beforeDeliver': Definition<{ webhook: Data; event: Data; payload: Data }, 'payload'>
  'notify.beforeSend': Definition<{ channel: Data; message: Data }, 'message'>
  'http.csp': Definition<{
    surface: 'admin' | 'runtime'; directives: Readonly<Record<string, readonly string[]>>
  }, 'directives'>
  'document.beforeRender': Definition<{ submission: Data; template: Data; model: Readonly<Pick<PrintModel, 'options'>> }, 'model'>
  'document.afterRender': Definition<{ document: Data; bytes: Uint8Array }, 'bytes'>
  'ai.beforeRequest': Definition<{ feature: string; request: Data }, 'request'>
  'ai.afterResponse': Definition<{ feature: string; request: Data; response: Data }, 'response'>
  'workflow.beforeTransition': Definition<{ run: Data; step: Data; transition: Data; actor: HookActor }>
  'auth.beforeLogin': Definition<{ user: Data; method: string; request: SessionRequest }>
  'audit.redact': Definition<{ entry: Data }, 'entry'>
}

export type HookName = keyof HookMap
export type HookInput<Name extends HookName> = HookMap[Name]['input']
type OutputByHook = {
  [Name in HookName]: keyof HookMap[Name]['output'] extends never ? void : HookMap[Name]['output'] | void
}
export type HookOutput<Name extends HookName> = OutputByHook[Name]

export interface HookInvocation {
  readonly tenantId: string | null
  readonly requestId?: string
}

export interface HookContext extends HookInvocation {
  readonly signal: AbortSignal
  veto(code: `${string}.${string}`, message: string): never
}

export type HookHandler<Name extends HookName> = (
  input: HookInput<Name>,
  context: HookContext,
) => HookOutput<Name> | Promise<HookOutput<Name>>

export interface HookOptions {
  readonly priority?: number
}
