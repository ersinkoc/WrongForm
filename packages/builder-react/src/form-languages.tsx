import { hasLocale, localeSchema } from '@wrongform/builder-core'
import type { FormSchema, Op } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Badge, Button, Dialog, Field, Input, Select, TextIcon } from '@wrongform/ui'
import { useState } from 'react'

const commonLanguages = ['en', 'tr', 'de', 'fr', 'es', 'it', 'pt-BR', 'nl', 'pl', 'ar', 'ja', 'zh-Hans'] as const
const custom = 'custom-language-code'

interface FormLanguagesProps {
  readonly settings: FormSchema['settings']
  readonly save: (ops: readonly Op[], label: string) => void
  readonly t: FormViewProps['t']
}

export function languageName(locale: string): string {
  try { return new Intl.DisplayNames(locale, { type: 'language' }).of(locale) ?? locale } catch { return locale }
}

export function FormLanguages({ t, ...props }: FormLanguagesProps) {
  return <Dialog.Root>
    <Dialog.Trigger asChild><Button variant="secondary">
      <TextIcon width={16} height={16} />{t('builder.formLanguages')}
    </Button></Dialog.Trigger>
    <Dialog.Content portalContainer={document.body}>
      <header className="grid gap-1">
        <Dialog.Title>{t('builder.formLanguages')}</Dialog.Title>
        <Dialog.Description>{t('builder.languageDescription')}</Dialog.Description>
      </header>
      <LanguageSettings {...props} t={t} />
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
      <Field label={t('builder.languageToAdd')}>{control => <Select triggerProps={control} value={selected}
        placeholder={t('builder.chooseLanguage')}
        options={[...options, { value: custom, label: t('builder.otherLanguage') }]}
        onValueChange={value => { setSelected(value); setError(undefined) }} />}</Field>
      {selected === custom && <Field label={t('builder.languageCode')}>
        {control => <Input {...control} value={code} placeholder="fr-CA" spellCheck={false}
          aria-invalid={Boolean(error) || undefined} onChange={event => {
            setCode(event.currentTarget.value)
            setError(undefined)
          }} />}
      </Field>}
      {error && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t(error)}</p>}
      <Button className="justify-self-start" type="submit" disabled={!selected || selected === custom && !code.trim()}>
        {t('builder.addLanguage')}
      </Button>
    </form>
  </>
}
