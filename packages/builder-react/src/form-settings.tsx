import type { FormSchema, Node, Op } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, CloseIcon, Dialog, IconButton, Tabs, ToggleIcon } from '@wrongform/ui'
import { useState } from 'react'
import type { AiTranslationAction } from './ai/translate-draft.js'
import { FormLanguages } from './form-languages.js'
import styles from './form-settings.module.css'
import { NotificationSettings, notificationSettingsOperations } from './notification-settings.js'
import type { NotificationDirectoryLoader } from './notification-settings.js'
import type { CheckPrintLabel, TranslationPage } from './page-translations.js'
import { RespondentSettings, respondentSettingsOperations } from './respondent-settings.js'
import { ResponseAnalysisSettings, responseAnalysisOperations } from './response-analysis-settings.js'
import type { ResponseAnalysisRegistry } from './response-analysis-settings.js'

interface FormSettingsProps {
  readonly schema: FormSchema
  readonly latestSchema: () => FormSchema
  readonly scope: TranslationPage | undefined
  readonly label: (node: Node) => string
  readonly locale: string
  readonly t: FormViewProps['t']
  readonly loadDirectory?: NotificationDirectoryLoader
  readonly checkPrintLabel: CheckPrintLabel
  readonly ai?: AiTranslationAction
  readonly responseAnalysisRegistry?: ResponseAnalysisRegistry
  readonly save: (ops: readonly Op[], label: string) => void
}

export function FormSettings({ schema, latestSchema, scope, label, locale, t, loadDirectory, checkPrintLabel, ai, responseAnalysisRegistry, save }: FormSettingsProps) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState('response')
  const description = tab === 'notification' ? 'builder.notificationPublish' :
    tab === 'language' ? 'builder.languageDescription' :
      tab === 'analysis' ? 'builder.responseAnalysisDescription' : 'builder.responseSettingsDescription'
  const close = () => setOpen(false)
  const analysisTab = tab === 'analysis'
  const tabClass = 'min-w-0 rounded-lg border-0! px-2! text-center! text-sm leading-tight wrap-anywhere data-[state=active]:bg-(--wf-color-surface) data-[state=active]:shadow-sm'
  return <Dialog.Root open={open} onOpenChange={next => {
    if (next) setTab('response')
    setOpen(next)
  }}>
    <Dialog.Trigger asChild><Button variant="secondary">
      <ToggleIcon width={17} height={17} />{t('builder.formSettings')}
    </Button></Dialog.Trigger>
    <Dialog.Content portalContainer={document.body}
      className={analysisTab ? styles.analysisDialog : tab === 'language' ? '[inline-size:min(54rem,calc(100%-2rem))]!' : undefined}>
      <header className="grid gap-1">
        <div className="flex items-center justify-between gap-4">
          <Dialog.Title>{t('builder.formSettings')}</Dialog.Title>
          <Dialog.Close asChild><IconButton variant="ghost" label={t('settings.close')}>
            <CloseIcon width={18} height={18} />
          </IconButton></Dialog.Close>
        </div>
        <Dialog.Description>{t(description)}</Dialog.Description>
      </header>
      <Tabs.Root value={tab} onValueChange={setTab} className={analysisTab ? styles.analysisTabs : undefined}>
        <Tabs.List aria-label={t('builder.formSettings')} className={`grid! gap-1! rounded-xl border-0! bg-(--wf-color-background) p-1 ${responseAnalysisRegistry ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}>
          <Tabs.Trigger value="response" className={tabClass}>{t('builder.responseSettings')}</Tabs.Trigger>
          <Tabs.Trigger value="notification" className={tabClass}>{t('builder.notifications')}</Tabs.Trigger>
          <Tabs.Trigger value="language" className={tabClass}>{t('builder.formLanguages')}</Tabs.Trigger>
          {responseAnalysisRegistry && <Tabs.Trigger value="analysis" className={tabClass}>{t('builder.responseAnalysis')}</Tabs.Trigger>}
        </Tabs.List>
        <Tabs.Content value="response" forceMount hidden={tab !== 'response'} className="px-0!">
          <RespondentSettings schema={schema} label={label} t={t} close={close} save={(previous, next) => {
            const ops = respondentSettingsOperations(latestSchema(), previous, next)
            if (!ops) return false
            if (ops.length) save(ops, t('builder.responseSettings'))
            return true
          }} />
        </Tabs.Content>
        <Tabs.Content value="notification" forceMount hidden={tab !== 'notification'} className="px-0!">
          <NotificationSettings schema={schema} label={label} t={t} locale={locale} close={close}
            {...(tab === 'notification' && loadDirectory && { loadDirectory })} save={(previous, next) => {
              const ops = notificationSettingsOperations(latestSchema(), previous, next)
              if (!ops) return false
              if (ops.length) save(ops, t('builder.notifications'))
              return true
            }} />
        </Tabs.Content>
        <Tabs.Content value="language" forceMount hidden={tab !== 'language'} className="px-0!">
          <FormLanguages settings={schema.settings} scope={scope} checkPrintLabel={checkPrintLabel} save={save} t={t} {...(ai && { ai })} />
        </Tabs.Content>
        {responseAnalysisRegistry && <Tabs.Content value="analysis" forceMount hidden={!analysisTab} className={`${styles.analysisPanel} px-0!`}>
          <ResponseAnalysisSettings schema={schema} registry={responseAnalysisRegistry} label={label} t={t} close={close} save={(previous, next) => {
            const ops = responseAnalysisOperations(latestSchema(), responseAnalysisRegistry, previous, next)
            if (!ops) return false
            if (ops.length) save(ops, t('builder.responseAnalysis'))
            return true
          }} />
        </Tabs.Content>}
      </Tabs.Root>
    </Dialog.Content>
  </Dialog.Root>
}
