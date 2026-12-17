import { Button, Field, Input, Textarea } from '@wrongform/ui'
import type { WorkflowInspectorProps } from '@wrongform/plugin-sdk/client'
import type { ReactNode } from 'react'
import { AssigneeField, AssigneesField, ChoiceField, ExpressionMap, ManyField, TextField, ToggleField, object, string, strings } from './fields.js'
import type { Translate } from './fields.js'

type Edit = (key: string, value: unknown) => void
type Settings = (props: WorkflowInspectorProps, t: Translate, edit: Edit) => ReactNode

const list = (value: string) => [...new Set(value.split(/[,\n]+/u).map(part => part.trim()).filter(Boolean))]
const choice = (value: string, label: string) => ({ value, label })

function inspector(render: Settings) {
  return function Inspector(props: WorkflowInspectorProps) {
    const t: Translate = (en, tr) => props.locale.startsWith('tr') ? tr : en
    const edit: Edit = (key, value) => {
      const next = { ...props.config }
      if (value === undefined) delete next[key]
      else next[key] = value
      props.onChange(next)
    }
    return <div className="grid gap-4">{render(props, t, edit)}</div>
  }
}

function branches({ config, steps, locale }: WorkflowInspectorProps, t: Translate, edit: Edit) {
  const selected = strings(config.branches).filter(id => steps.some(step => step.value === id))
  return <ManyField label={t('Branches', 'Dallar')} value={selected} change={value => edit('branches', value)}
    options={steps} locale={locale} placeholder={t('Select branches', 'Dalları seçin')} />
}

function editable({ config, fields, locale }: WorkflowInspectorProps, t: Translate, edit: Edit, key: string) {
  return <ManyField label={t('Editable form fields', 'Düzenlenebilir form alanları')} value={config[key]} change={value => edit(key, value)}
    options={fields} locale={locale} placeholder={t('Select fields', 'Alan seçin')} />
}

function durationLabel(unit: string, t: Translate) {
  switch (unit) {
    case 'S': return t('Seconds', 'Saniye')
    case 'M': return t('Minutes', 'Dakika')
    case 'H': return t('Hours', 'Saat')
    case 'D': return t('Days', 'Gün')
    default: return t('Weeks', 'Hafta')
  }
}

function DurationField({ label, value, change, t }: {
  readonly label: string; readonly value: unknown; readonly t: Translate; change(value: string): void
}) {
  const text = string(value)
  const match = /^P(?:T)?([0-9]+)([SMHDW])$/u.exec(text)
  const amount = match?.[1]
  const unit = match?.[2]
  if (!amount || !unit) return <TextField label={label} value={value} change={value => change(string(value))} />
  const set = (quantity: string, unit: string) => {
    if (!/^[0-9]+$/u.test(quantity)) return
    change('P' + ('SMH'.includes(unit) ? 'T' : '') + quantity + unit)
  }
  return <div className="grid gap-2 sm:grid-cols-2">
    <Field label={label}>{control => <Input {...control} type="number" min={0} step={1} value={amount}
      onChange={event => set(event.currentTarget.value, unit)} />}</Field>
    <ChoiceField label={t('Time unit', 'Süre birimi')} value={unit}
      options={['S', 'M', 'H', 'D', 'W'].map(value => choice(value, durationLabel(value, t)))} change={value => set(amount, string(value))} />
  </div>
}

function sla(props: WorkflowInspectorProps, t: Translate, edit: Edit) {
  const value = object(props.config.sla)
  const enabled = props.config.sla !== undefined
  const reminders: readonly unknown[] = Array.isArray(value.remind) ? value.remind : []
  const escalation = object(value.escalate)
  const updateEscalation = (patch: Record<string, unknown>) => edit('sla', { ...value, escalate: { ...escalation, ...patch } })
  return <fieldset className="grid gap-3 rounded-xl border border-[var(--wf-border)] p-3">
    <legend className="px-1 text-sm font-medium">{t('Deadline', 'Son tarih')}</legend>
    <ToggleField label={t('Set a deadline', 'Son tarih belirle')} value={enabled}
      change={checked => edit('sla', checked ? { dueIn: 'PT8H', onTimeout: 'none' } : undefined)} />
    {enabled && <>
      <DurationField label={t('Allowed time', 'Verilen süre')} value={value.dueIn} t={t}
        change={dueIn => edit('sla', { ...value, dueIn })} />
      <ToggleField label={t('Continue as timed out', 'Süre doldu sonucuyla devam et')} value={value.onTimeout === 'outcome'}
        change={checked => edit('sla', { ...value, onTimeout: checked ? 'outcome' : 'none' })} />
      {reminders.map((entry, index) => <div key={index} className="grid gap-2">
        <DurationField label={t('Remind before the deadline', 'Son tarihten önce hatırlat')} value={object(entry).before} t={t}
          change={before => edit('sla', { ...value, remind: reminders.map((current, position) => position === index ? { before } : current) })} />
        <Button variant="ghost" className="justify-self-start" onClick={() => edit('sla', {
          ...value, remind: reminders.filter((_, position) => position !== index),
        })}>{t('Remove reminder', 'Hatırlatmayı kaldır')}</Button>
      </div>)}
      <Button variant="secondary" className="justify-self-start" onClick={() => edit('sla', {
        ...value, remind: [...reminders, { before: 'PT1H' }],
      })}>{t('Add reminder', 'Hatırlatma ekle')}</Button>
      <ToggleField label={t('Escalate an undecided task', 'Karar bekleyen görevi eskale et')} value={value.escalate !== undefined}
        change={checked => {
          const next = { ...value }
          if (checked) next.escalate = { after: 'PT4H', mode: 'reassign', to: { kind: 'role', roleKey: '', mode: 'shared' } }
          else delete next.escalate
          edit('sla', next)
        }} />
      {value.escalate !== undefined && <>
        <DurationField label={t('Escalate after', 'Eskalasyon süresi')} value={escalation.after} t={t} change={after => updateEscalation({ after })} />
        <ChoiceField label={t('Escalation action', 'Eskalasyon işlemi')} value={escalation.mode}
          options={[choice('add', t('Add a task', 'Görev ekle')), choice('reassign', t('Replace the assignment', 'Görevi yeniden ata'))]}
          change={mode => updateEscalation({ mode })} />
        <AssigneeField label={t('Escalation recipient', 'Eskalasyon alıcısı')} value={escalation.to}
          t={t} directory={props} change={to => updateEscalation({ to })} />
      </>}
    </>}
  </fieldset>
}

export const settings = {
  condition: inspector((_props, t) => <p className="text-sm text-[var(--wf-muted-foreground)]">
    {t('Set the expressions on the outgoing connections.', 'İfadeleri çıkış bağlantılarında ayarlayın.')}</p>),
  parallel: inspector(branches),
  join: inspector((props, t, edit) => <>
    <ChoiceField label={t('Continue after', 'Devam koşulu')} value={props.config.mode} change={value => edit('mode', value)}
      options={[choice('all', t('All branches finish', 'Tüm dallar tamamlanır')), choice('any', t('The first branch finishes', 'İlk dal tamamlanır'))]} />
    {branches(props, t, edit)}
  </>),
  wait: inspector(({ config, onChange }, t, edit) => {
    const mode = Object.hasOwn(config, 'until') ? 'until' : 'duration'
    return <>
      <ChoiceField label={t('Wait until', 'Bekleme biçimi')} value={mode}
        options={[choice('duration', t('A duration passes', 'Belirli bir süre geçince')), choice('until', t('An expression date', 'İfadedeki zamana kadar'))]}
        change={next => onChange(next === 'until' ? { until: '' } : { duration: 'PT24H' })} />
      <TextField label={mode === 'until' ? t('Date expression', 'Tarih ifadesi') : t('Duration (ISO 8601)', 'Süre (ISO 8601)')}
        value={config[mode]} change={value => edit(mode, value)} />
    </>
  }),
  approval: inspector((props, t, edit) => {
    const { config } = props
    const mode = typeof config.mode === 'string' ? config.mode : 'quorum'
    const external = Array.isArray(config.assignees) && config.assignees.some(value => object(value).kind === 'email')
    return <>
      <AssigneesField label={t('Approvers', 'Onaycılar')} value={config.assignees} change={value => edit('assignees', value)} t={t} directory={props} />
      <ChoiceField label={t('Approval policy', 'Onay kuralı')} value={mode}
        options={[choice('any', t('First decision', 'İlk karar')), choice('all', t('Everyone must approve', 'Herkes onaylamalı')),
          choice('quorum', t('Minimum approvals', 'En az onay sayısı'))]} change={value => edit('mode', value === 'quorum' ? { quorum: 2 } : value)} />
      {mode === 'quorum' && <Field label={t('Required approvals', 'Gereken onay')}>{control =>
        <Input {...control} type="number" min={1} value={Number(object(config.mode).quorum) || 1}
          onChange={event => edit('mode', { quorum: event.currentTarget.valueAsNumber || 1 })} />
      }</Field>}
      {editable(props, t, edit, 'editableKeys')}
      {external && props.summaryFields && props.summaryFields.length > 0 && <ManyField label={t('External approval summary', 'Dış onay özeti')}
        options={props.summaryFields} locale={props.locale} value={config.summaryKeys} change={value => edit('summaryKeys', value)}
        placeholder={t('Select up to 12 fields', 'En fazla 12 alan seçin')} />}
      <ChoiceField label={t('Require a comment', 'Yorum zorunluluğu')} value={config.requireComment}
        options={[choice('never', t('Never', 'Hiçbir zaman')), choice('onReject', t('On rejection', 'Ret durumunda')),
          choice('always', t('Always', 'Her zaman'))]} change={value => edit('requireComment', value)} />
      <ToggleField label={t('Allow delegation', 'Devretmeye izin ver')} value={config.allowDelegate} change={value => edit('allowDelegate', value)} />
      <ToggleField label={t('Allow bulk approval', 'Toplu onaya izin ver')} value={config.allowBulk === true} change={value => edit('allowBulk', value)} />
      {sla(props, t, edit)}
    </>
  }),
  review: inspector((props, t, edit) => {
    const language = props.locale.startsWith('tr') ? 'tr' : 'en'
    const message = object(props.config.message)
    return <>
      <TextField label={t('Message to the respondent', 'Dolduran kişiye mesaj')} multiline value={message[language] ?? message.en}
        change={value => edit('message', { ...message, [language]: value })} />
      {editable(props, t, edit, 'keys')}
      {sla(props, t, edit)}
    </>
  }),
  task: inspector((props, t, edit) => <>
    <AssigneeField label={t('Assigned to', 'Atanacak kişi')} value={props.config.assignee} change={value => edit('assignee', value)} t={t} directory={props} />
    <Field label={t('Checklist', 'Kontrol listesi')} description={t('One item per line', 'Her satıra bir madde yazın')}>{control => {
      const language = t('en', 'tr')
      const items: readonly unknown[] = Array.isArray(props.config.checklist) ? props.config.checklist : []
      const text = items.map(item => string(object(item)[language] ?? object(item).en)).join('\n')
      return <Textarea {...control} key={text} defaultValue={text} onBlur={event => {
        if (event.currentTarget.value === text) return
        const lines = event.currentTarget.value.split('\n').map(line => line.trim()).filter(Boolean)
        edit('checklist', lines.map((line, index) => ({ ...object(items[index]), [language]: line })))
      }} />
    }}</Field>
    {sla(props, t, edit)}
  </>),
  assign: inspector((props, t, edit) =>
    <AssigneeField label={t('Assigned to', 'Atanacak kişi')} value={props.config.assignee} change={value => edit('assignee', value)} t={t} directory={props} />),
  'set-status': inspector(({ config, statuses }, t, edit) => {
    const label = t('New response status', 'Yeni yanıt durumu')
    const selected = string(config.status)
    if (!statuses) return <TextField label={label} value={selected} change={value => edit('status', value)} />
    const options = selected && !statuses.some(status => status.value === selected)
      ? [{ value: selected, label: selected }, ...statuses] : statuses
    return <ChoiceField label={label} value={selected} options={options} change={value => edit('status', value)} />
  }),
  'set-tags': inspector(({ config }, t, edit) => <>
    {['add', 'remove'].map(key => <Field key={key} label={key === 'add' ? t('Add tags', 'Eklenecek etiketler') : t('Remove tags', 'Kaldırılacak etiketler')}
      description={t('Separate tags with commas', 'Etiketleri virgülle ayırın')}>{control =>
        <Input {...control} key={strings(config[key]).join(', ')} defaultValue={strings(config[key]).join(', ')}
          onBlur={event => { if (event.currentTarget.value !== event.currentTarget.defaultValue) edit(key, list(event.currentTarget.value)) }} />
      }</Field>)}
  </>),
  'set-values': inspector(({ config, fields }, t, edit) =>
    <ExpressionMap label={t('Field values', 'Alan değerleri')} value={config.values} change={value => edit('values', value)} options={fields} t={t} />),
  notify: inspector((props, t, edit) => {
    const slack = props.config.channel === 'slack'
    const options = [choice('in-app', t('In-app notification', 'Uygulama bildirimi')), choice('email', t('Email', 'E-posta'))]
    if (slack || props.slackAvailable) options.push(choice('slack', 'Slack'))
    return <>
      <ChoiceField label={t('Delivery channel', 'Gönderim kanalı')} value={props.config.channel} options={options}
        change={channel => props.onChange({ channel, template: 'workflow', recipients: slack || channel === 'slack' ? [] : props.config.recipients })} />
      {slack ? <p className="text-sm text-[var(--wf-muted-foreground)]">
        {props.slackAvailable
          ? t('Sends to the Slack channel configured in organization settings.', 'Kuruluş ayarlarında yapılandırılan Slack kanalına gönderir.')
          : t('The Slack channel is unavailable. Check the organization plugin settings.', 'Slack kanalı kullanılamıyor. Kuruluşun eklenti ayarlarını kontrol edin.')}
      </p> : <AssigneesField label={t('Notify teammates', 'Ekip üyelerine bildir')} value={props.config.recipients}
        change={value => edit('recipients', value)} t={t} directory={props} membersOnly />}
    </>
  }),
  'generate-document': inspector(({ config }, t, edit) =>
    <TextField label={t('Document template ID (optional)', 'Belge şablonu kimliği (isteğe bağlı)')} value={config.templateId}
      change={value => edit('templateId', value || undefined)} />),
  webhook: inspector(({ config, webhooks, summaryFields, locale, onChange }, t, edit) => {
    const endpoints = webhooks ?? []
    const selected = endpoints.some(endpoint => endpoint.value === config.url) ? config.url : undefined
    if (!endpoints.length) return <p className="text-sm text-[var(--wf-muted-foreground)]">
      {t('Register an active webhook for this form in organization settings.', 'Kuruluş ayarlarında bu form için etkin bir webhook kaydedin.')}</p>
    const fields = summaryFields ?? []
    const keys = Object.keys(object(config.payload))
    return <>
      <ChoiceField label={t('Webhook destination', 'Webhook hedefi')} value={selected} options={endpoints}
        placeholder={t('Choose a registered webhook', 'Kayıtlı webhook seçin')}
        change={url => onChange({ url, ...(Boolean(selected && config.payload) && { payload: config.payload }) })} />
      {selected && fields.length > 0 && <ManyField label={t('Webhook fields', 'Webhook alanları')} value={keys} options={fields}
        locale={locale} placeholder={t('Send only the response ID', 'Yalnız yanıt kimliğini gönder')}
        change={value => {
          const selection = strings(value).filter(key => fields.some(field => field.value === key)).slice(0, 12)
          edit('payload', selection.length ? Object.fromEntries(selection.map(key => [key, key])) : undefined)
        }} />}
    </>
  }),
  'ai-classify': inspector((_props, t) => <p className="text-sm text-[var(--wf-muted-foreground)]">
    {t('Uses the classification labels configured for this form.', 'Bu formun sınıflandırma etiketlerini kullanır.')}</p>),
}
