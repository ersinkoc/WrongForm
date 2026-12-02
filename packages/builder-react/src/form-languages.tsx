import { hasLocale, localeSchema } from '@wrongform/builder-core'
import type { FormSchema, Op } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Badge, Button, Dialog, Field, Input, Select, Tabs, TextIcon } from '@wrongform/ui'
import { useState } from 'react'
import { languageName } from './language-name.js'
import { PageTranslations } from './page-translations.js'
import type { CheckPrintLabel, TranslationPage } from './page-translations.js'

const commonLanguages = ['en', 'tr', 'de', 'fr', 'es', 'it', 'pt-BR', 'nl', 'pl', 'ar', 'ja', 'zh-Hans'] as const
const custom = 'custom-language-code'

interface FormLanguagesProps {
  readonly settings: FormSchema['settings']
  readonly save: (ops: readonly Op[], label: string) => void
  readonly t: FormViewProps['t']
}

export function FormLanguages({ scope, checkPrintLabel, t, ...props }: FormLanguagesProps & {
  readonly scope: TranslationPage | undefined
  readonly checkPrintLabel: CheckPrintLabel
}) {
  const [tab, setTab] = useState('languages')
  const canTranslate = scope !== undefined && props.settings.locales.length > 1
  const active = canTranslate ? tab : 'languages'
  return <Dialog.Root onOpenChange={open => { if (!open) setTab('languages') }}>
    <Dialog.Trigger asChild><Button variant="secondary">
      <TextIcon width={16} height={16} />{t('builder.formLanguages')}
    </Button></Dialog.Trigger>
    <Dialog.Content portalContainer={document.body}
      className={active === 'translations' ? '[inline-size:min(54rem,calc(100%-2rem))]!' : undefined}>
      <header className="grid gap-1">
        <Dialog.Title>{t('builder.formLanguages')}</Dialog.Title>
        <Dialog.Description>{t('builder.languageDescription')}</Dialog.Description>
      </header>
      <Tabs.Root value={active} onValueChange={setTab} className="grid min-w-0 gap-4">
        <Tabs.List aria-label={t('builder.formLanguages')}>
          <Tabs.Trigger value="languages">{t('builder.languagesTab')}</Tabs.Trigger>
          <Tabs.Trigger value="translations" disabled={!canTranslate}>{t('builder.translationsTab')}</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="languages" className="grid min-w-0 gap-4"><LanguageSettings {...props} t={t} /></Tabs.Content>
        {canTranslate && <Tabs.Content value="translations">
          <PageTranslations scope={scope} settings={props.settings} checkPrintLabel={checkPrintLabel} t={t}
            save={op => props.save([op], t('builder.saveTranslation'))} />
        </Tabs.Content>}
      </Tabs.Root>
      <footer className="flex justify-end">
        <Dialog.Close asChild><Button variant="secondary">{t('settings.close')}</Button></Dialog.Close>
      </footer>
    </Dialog.Content>
  </Dialog.Root>
}

function LanguageSettings({ settings: { locales, defaultLocale }, save, t }: FormLanguagesProps) {
  const [selected, setSelected] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState<'builder.invalidLanguage' | 'builder.duplicateLanguage'>()
  const options = commonLanguages.filter(locale => !hasLocale(locales, locale))
    .map(locale => ({ value: locale, label: languageName(locale) }))

  function add() {
    if (!selected) return
    const tag = localeSchema.safeParse(selected === custom ? code.trim() : selected)
    if (!tag.success) { setError('builder.invalidLanguage'); return }
    if (hasLocale(locales, tag.data)) { setError('builder.duplicateLanguage'); return }
    save([{ kind: 'form.locale.add', locale: tag.data }], t('builder.addLanguage'))
    setSelected('')
    setCode('')
    setError(undefined)
  }

  return <>
    <ul className="m-0 list-none divide-y divide-(--wf-color-border) rounded-lg border border-(--wf-color-border) p-0">
      {locales.map(locale => <li key={locale} className="flex min-w-0 flex-wrap items-baseline justify-between gap-2 px-3 py-2">
        <span lang={locale} className="min-w-0 font-medium [overflow-wrap:anywhere]">{languageName(locale)}</span>
        {locale === defaultLocale && <Badge>{t('builder.defaultLanguage')}</Badge>}
      </li>)}
    </ul>
    <form className="grid min-w-0 gap-3" onSubmit={event => { event.preventDefault(); add() }}>
      <Field label={t('builder.languageToAdd')} error={selected !== custom && error ? t(error) : undefined}>{control => <Select triggerProps={control} value={selected}
        placeholder={t('builder.chooseLanguage')}
        options={[...options, { value: custom, label: t('builder.otherLanguage') }]}
        onValueChange={value => { setSelected(value); setError(undefined) }} />}</Field>
      {selected === custom && <Field label={t('builder.languageCode')} error={error ? t(error) : undefined}>
        {control => <Input {...control} value={code} placeholder="fr-CA" spellCheck={false}
          onChange={event => {
            setCode(event.currentTarget.value)
            setError(undefined)
          }} />}
      </Field>}
      <Button className="justify-self-start" type="submit" disabled={!selected || selected === custom && !code.trim()}>
        {t('builder.addLanguage')}
      </Button>
    </form>
  </>
}
