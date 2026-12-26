import type { WorkflowStep, WorkflowStepCatalogue } from '@wrongform/sdk'
import { Button, Field, Input, Skeleton, Switch } from '@wrongform/ui'
import { useCallback } from 'react'
import type { ComponentType } from 'react'
import type { WorkflowInspectorProps } from '@wrongform/plugin-sdk/client'
import { useApi, useResource } from '../../../api.js'
import { roleName, useMessages } from '../../../i18n.js'
import { formWorkflowsPath } from '../../../router.js'
import { loadWorkflowInspector } from '../builder-modules.js'

interface Props {
  readonly formId: string
  readonly step: WorkflowStep
  readonly steps: readonly WorkflowStep[]
  readonly fields: WorkflowStepCatalogue['fields']
  readonly summaryFields: WorkflowStepCatalogue['summaryFields']
  readonly webhooks: WorkflowStepCatalogue['webhooks']
  readonly slackAvailable: WorkflowStepCatalogue['slackAvailable']
  readonly statuses: WorkflowStepCatalogue['statuses']
  readonly roles: WorkflowStepCatalogue['roles']
  readonly members: WorkflowStepCatalogue['members']
  change(step: WorkflowStep): void
}

export function WorkflowStepSettings({ formId, step, steps, fields, summaryFields, webhooks, slackAvailable, statuses, roles, members, change }: Props) {
  const { t, locale } = useMessages()
  const client = useApi()
  const findMembers = useCallback(async (query: string, selected: string, signal: AbortSignal) =>
    (await client.findWorkflowMembers(formId, query, selected, signal)).items.map(item => ({ value: item.id, label: item.name })), [client, formId])
  const load = useCallback((signal: AbortSignal) => loadWorkflowInspector(signal, formWorkflowsPath(formId), step.type), [formId, step.type])
  const [result, retry] = useResource(load)
  const language = locale.split('-')[0] ?? 'en'
  const label = (name: WorkflowStep['name']) => name[locale] ?? name[language] ?? name.en ?? Object.values(name)[0] ?? ''
  const Editor = result.kind === 'ready' ? result.value as ComponentType<WorkflowInspectorProps> : undefined
  return <section className="grid gap-4 rounded-xl border border-(--wf-color-border) bg-(--wf-color-background) p-4">
    <Field label={t('workflows.stepName')} required>{control =>
      <Input {...control} maxLength={120} value={label(step.name)} onChange={event => change({
        ...step, name: { ...step.name, [language]: event.currentTarget.value },
      })} />
    }</Field>
    <Field label={t('workflows.stepPublic')} className="flex items-center justify-between gap-3">{control =>
      <Switch {...control} checked={step.public === true} onCheckedChange={visible => change({ ...step, public: visible })} />
    }</Field>
    {result.kind === 'loading' && <Skeleton className="h-16" aria-label={t('app.loading')} />}
    {result.kind === 'error' && <div className="grid justify-items-start gap-2">
      <p role="status" className="text-sm text-(--wf-color-muted)">{t('workflows.stepUnavailable')}</p>
      <Button variant="secondary" onClick={retry}>{t('app.retry')}</Button>
    </div>}
    {Editor && <Editor config={step.config} locale={locale}
      steps={steps.filter(target => target.id !== step.id).map(target => ({ value: target.id, label: label(target.name) || target.id }))}
      fields={fields.map(field => ({ value: field.key, label: label(field.label) || field.key }))}
      {...(summaryFields && { summaryFields: summaryFields.map(field => ({ value: field.key, label: label(field.label) || field.key })) })}
      {...(webhooks && { webhooks: webhooks.map(endpoint => ({ value: endpoint.url, label: endpoint.name })) })}
      {...(slackAvailable && { slackAvailable })}
      {...(statuses && { statuses: statuses.map(status => ({ value: status.key, label: label(status.label) || status.key })) })}
      {...(roles && { roles: roles.map(role => ({ value: role.key, label: roleName(role, locale) })) })}
      {...(members && { members: members.map(member => ({ value: member.id, label: member.name })) })}
      findMembers={findMembers}
      onChange={config => change({ ...step, config: { ...config } })} />}
  </section>
}
