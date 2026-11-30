import type { HookMap, HookName } from '@wrongform/plugin-sdk'

type HookCatalog = {
  readonly [Name in HookName]: {
    readonly failMode: 'open' | 'closed'
    readonly phase: number
    readonly writes: readonly Extract<keyof HookMap[Name]['output'], string>[]
  }
}

export const HOOKS: HookCatalog = {
  'form.ops.beforeApply': { failMode: 'closed', phase: 2, writes: ['ops'] },
  'form.beforePublish': { failMode: 'open', phase: 2, writes: ['issues'] },
  'runtime.bootstrap': { failMode: 'open', phase: 3, writes: ['payload'] },
  'session.beforeStart': { failMode: 'closed', phase: 3, writes: [] },
  'submission.beforeValidate': { failMode: 'closed', phase: 3, writes: ['values'] },
  'submission.validate': { failMode: 'closed', phase: 3, writes: ['issues'] },
  'submission.beforeSave': { failMode: 'closed', phase: 3, writes: ['submission'] },
  'submission.beforeStatusChange': { failMode: 'closed', phase: 3, writes: [] },
  'file.beforeAccept': { failMode: 'closed', phase: 3, writes: ['action', 'reason'] },
  'export.row': { failMode: 'open', phase: 3, writes: ['row'] },
  'webhook.beforeDeliver': { failMode: 'open', phase: 3, writes: ['payload'] },
  'notify.beforeSend': { failMode: 'open', phase: 3, writes: ['message'] },
  'http.csp': { failMode: 'open', phase: 3, writes: ['directives'] },
  'document.beforeRender': { failMode: 'closed', phase: 4, writes: ['model'] },
  'document.afterRender': { failMode: 'closed', phase: 4, writes: ['bytes'] },
  'ai.beforeRequest': { failMode: 'closed', phase: 5, writes: ['request'] },
  'ai.afterResponse': { failMode: 'open', phase: 5, writes: ['response'] },
  'workflow.beforeTransition': { failMode: 'closed', phase: 6, writes: [] },
  'auth.beforeLogin': { failMode: 'closed', phase: 7, writes: [] },
  'audit.redact': { failMode: 'open', phase: 7, writes: ['entry'] },
}

export function isHookName(name: string): name is HookName {
  return Object.hasOwn(HOOKS, name)
}
