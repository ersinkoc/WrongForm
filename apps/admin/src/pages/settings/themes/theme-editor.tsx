import { MediaPicker } from '@wrongform/builder-react'
import type { BuilderMediaLibrary } from '@wrongform/builder-react'
import { themeTokensSchema, WrongformApiError } from '@wrongform/sdk'
import type { Revision, ThemeInput, ThemeRecord, ThemeTokens } from '@wrongform/sdk'
import { Button, Card, Field, Input, Tabs, Textarea } from '@wrongform/ui'
import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { RequestError, useAction, useApi, useCreationKey } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import type { Message } from '../../../i18n.js'
import { PageHeading } from '../../../page-heading.js'
import { ThemeLayout, ThemePalette } from './theme-controls.js'
import { hexColor, ThemePreview } from './theme-preview.js'
import type { PreviewScheme } from './theme-preview.js'

type ThemeDraft = { name: string; tokens: ThemeTokens; css: string; logoFileId: string | null }
type CssValidation =
  | { readonly source: string; readonly retry: number; readonly css: string }
  | { readonly source: string; readonly retry: number; readonly failure: unknown }

function draftFrom(record?: ThemeRecord): ThemeDraft {
  const { mode, colors, font, radius, density, layout } = record?.tokens ?? {}
  const fields = Object.fromEntries(Object.entries({ mode, colors, font, radius, density, layout }).filter(([, value]) => value !== undefined))
  const tokens = themeTokensSchema.safeParse(fields).data
    ?? themeTokensSchema.safeParse({ ...fields, colors: { light: colors } }).data ?? {}
  return { name: record?.name ?? '', tokens, css: record?.customCss ?? '', logoFileId: record?.logoFileId ?? null }
}

function previewTokens(tokens: ThemeTokens): ThemeTokens {
  const safeColors = Object.fromEntries(Object.entries(tokens.colors ?? {}).map(([mode, colors]) => [
    mode, Object.fromEntries(Object.entries(colors ?? {}).filter(([, value]) => value && hexColor(value))),
  ]))
  return { ...tokens, colors: safeColors }
}

function useCssValidation(source: string, retry: number) {
  const client = useApi()
  const [checked, setChecked] = useState<CssValidation>()
  useEffect(() => {
    if (!source.trim()) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      void client.validateThemeCss(source, controller.signal).then(result => {
        if (!controller.signal.aborted) setChecked({ source, retry, css: result.css })
      }, failure => {
        if (!controller.signal.aborted) setChecked({ source, retry, failure })
      })
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [source, client, retry])
  return checked?.source === source && checked.retry === retry ? checked : undefined
}

export function ThemeEditor({ initial, back, onCreated }: {
  readonly initial?: Revision<ThemeRecord>
  readonly back: () => void
  readonly onCreated: (id: string) => void
}) {
  const { t } = useMessages()
  const translate = (key: string) => t(key as Message)
  const client = useApi()
  const [record, setRecord] = useState(initial)
  const [draft, setDraft] = useState(() => draftFrom(initial?.value))
  const [scheme, setScheme] = useState<PreviewScheme>(draft.tokens.mode === 'dark' ? 'dark' : 'light')
  const [saved, setSaved] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [retryCss, setRetryCss] = useState(0)
  const creationKey = useCreationKey()
  const themeId = record?.value.id
  const media = useMemo<BuilderMediaLibrary | undefined>(() => themeId ? {
    list: (cursor, signal) => client.themeMedia(themeId, cursor, signal),
    upload: (file, key, signal) => client.uploadThemeMedia(themeId, file, key, signal),
    preview: (fileId, signal) => client.previewThemeMedia(themeId, fileId, signal),
  } : undefined, [client, themeId])
  const { busy, error, run } = useAction()
  const checked = useCssValidation(draft.css, retryCss)
  const { name, tokens, css, logoFileId } = draft
  const { background } = tokens.layout ?? {}
  const backgroundId = background?.kind === 'image' ? background.value : undefined
  const cssSource = css.trim() ? css : null
  const cssReady = cssSource === null || checked !== undefined && 'css' in checked
  const original = draftFrom(record?.value)
  const cssChanged = css !== original.css
  const tokensChanged = JSON.stringify(tokens) !== JSON.stringify(original.tokens)
  const logoChanged = logoFileId !== original.logoFileId
  const dirty = name.trim() !== original.name || cssChanged || tokensChanged || logoChanged
  const archived = record?.value.archivedAt != null
  const canSave = !archived && !conflict && !busy && dirty && name.trim() !== '' &&
    themeTokensSchema.safeParse(tokens).success && (!cssChanged || cssReady)

  function change(input: Partial<ThemeDraft>) {
    setDraft(current => ({ ...current, ...input }))
    setSaved(false)
  }

  function load(updated: Revision<ThemeRecord>) {
    setRecord(updated)
    setDraft(draftFrom(updated.value))
    setConflict(false)
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSave) return
    void run(async () => {
      const input: ThemeInput = { name: name.trim(), tokens, customCss: cssSource }
      if (!record) {
        const created = await client.createTheme(input, creationKey(input))
        load(created)
        onCreated(created.value.id)
        return
      }
      try {
        load(await client.updateTheme(record.value.id, {
          ...(name.trim() !== original.name && { name: input.name }),
          ...(tokensChanged && { tokens }), ...(cssChanged && { customCss: cssSource }),
          ...(logoChanged && { logoFileId }),
        }, record.etag))
        setSaved(true)
      } catch (reason) {
        if (reason instanceof WrongformApiError && reason.code === 'conflict.stale') setConflict(true)
        throw reason
      }
    })
  }

  function changeBackground(id?: string) {
    const layout = { ...tokens.layout }
    if (id) layout.background = { kind: 'image', value: id }
    else if (original.tokens.layout?.background?.kind === 'color') layout.background = original.tokens.layout.background
    else delete layout.background
    const next = { ...tokens }
    if (Object.keys(layout).length) next.layout = layout
    else delete next.layout
    change({ tokens: next })
  }

  const cssFailure = checked && 'failure' in checked ? checked.failure : undefined
  const offset = cssFailure instanceof WrongformApiError ? cssFailure.issues[0]?.path.at(-1) : undefined
  const invalidCss = cssFailure instanceof WrongformApiError && cssFailure.status === 422
  const cssError = invalidCss
    ? typeof offset === 'number' ? t('themes.cssInvalidAt', { offset: offset + 1 }) : t('themes.cssInvalid')
    : undefined
  const shownCss = cssSource !== null && checked && 'css' in checked ? checked.css : ''

  return <>
    <div className="flex w-full flex-wrap items-center justify-between gap-3">
      <PageHeading>{record?.value.name ?? t('themes.create')}</PageHeading>
      <div className="flex flex-wrap gap-2">
        <a href="#theme-preview" className="self-center text-sm font-semibold text-(--wf-color-primary) lg:hidden">{t('themes.preview')}</a>
        <Button variant="secondary" disabled={busy} onClick={back}>{t('themes.back')}</Button>
        {record && (archived
          ? <Button disabled={busy} onClick={() => void run(async () => {
            load(await client.updateTheme(record.value.id, { archived: false }, record.etag))
          })}>{t('themes.restore')}</Button>
          : <Button variant="ghost" disabled={busy} onClick={() => void run(async () => {
            await client.archiveTheme(record.value.id, record.etag)
            back()
          })}>{t('settings.archive')}</Button>)}
      </div>
    </div>
    <div className="grid w-full min-w-0 items-start gap-5 lg:grid-cols-[minmax(19rem,24rem)_minmax(0,1fr)] xl:gap-8">
      <Card className="min-w-0">
        <form className="grid min-w-0 gap-4" aria-busy={busy} onSubmit={save}>
          <fieldset disabled={busy || archived} className="m-0 grid min-w-0 gap-4 border-0 p-0">
            <Field label={t('themes.name')} required>{control => <Input {...control} value={name} maxLength={120}
              onChange={event => change({ name: event.currentTarget.value })} />}</Field>
            <Tabs.Root defaultValue="colors" className="min-w-0">
              <Tabs.List aria-label={t('themes.sections')}
                className="mb-3 flex-nowrap! overflow-x-auto [&>button]:flex-none [&>button]:whitespace-nowrap [&>button]:-outline-offset-2!">
                <Tabs.Trigger value="colors">{t('themes.colors')}</Tabs.Trigger>
                <Tabs.Trigger value="layout">{t('themes.layout')}</Tabs.Trigger>
                {media && <Tabs.Trigger value="images">{t('themes.images')}</Tabs.Trigger>}
                <Tabs.Trigger value="css">{t('themes.css')}</Tabs.Trigger>
              </Tabs.List>
              <Tabs.Content value="colors">
                <ThemePalette tokens={tokens} scheme={scheme} change={input => change({ tokens: { ...tokens, ...input } })} />
              </Tabs.Content>
              <Tabs.Content value="layout">
                <ThemeLayout tokens={tokens} change={input => change({ tokens: { ...tokens, ...input } })} />
              </Tabs.Content>
              {media && <Tabs.Content value="images" className="grid gap-3">
                <MediaPicker media={media} currentId={logoFileId ?? undefined} label={t('themes.logo')}
                  change={file => change({ logoFileId: file?.fileId ?? null })} t={translate} />
                <MediaPicker media={media} currentId={backgroundId} label={t('themes.backgroundImage')}
                  change={file => changeBackground(file?.fileId)} t={translate} />
              </Tabs.Content>}
              <Tabs.Content value="css">
                <Field label={t('themes.cssLabel')} description={t('themes.cssHelp')} error={cssError}>
                  {control => <Textarea {...control} value={css} rows={8} spellCheck={false} autoCapitalize="none" maxLength={20 * 1024}
                    className="font-mono" placeholder=":scope { --accent: #136c5d; }"
                    onChange={event => change({ css: event.currentTarget.value })} />}
                </Field>
                {cssSource !== null && !checked && <p role="status" className="m-0 mt-2 text-sm text-(--wf-color-muted)">{t('themes.cssChecking')}</p>}
                {cssSource !== null && checked && 'css' in checked && <p role="status" className="m-0 mt-2 text-sm text-(--wf-color-success)">{t('themes.cssValid')}</p>}
                {cssFailure !== undefined && !invalidCss && <div className="mt-2 grid justify-items-start gap-2">
                  <RequestError error={cssFailure} />
                  <Button variant="secondary" onClick={() => setRetryCss(value => value + 1)}>{t('app.retry')}</Button>
                </div>}
              </Tabs.Content>
            </Tabs.Root>
          </fieldset>
          {conflict && record ? <div className="grid justify-items-start gap-2">
            <RequestError error={error} />
            <Button variant="secondary" disabled={busy} onClick={() => void run(async () => load(await client.theme(record.value.id)))}>
              {t('settings.reload')}
            </Button>
          </div> : <RequestError error={error} />}
          {saved && <p role="status" className="m-0 text-sm text-(--wf-color-success)">{t('themes.saved')}</p>}
          {!archived && <Button type="submit" className="justify-self-start" disabled={!canSave}>{t(record ? 'settings.save' : 'themes.create')}</Button>}
        </form>
      </Card>
      <ThemePreview tokens={previewTokens(tokens)} scheme={scheme} onScheme={setScheme} css={shownCss}
        loadMedia={media?.preview} logoId={logoFileId ?? undefined} backgroundId={backgroundId} />
    </div>
  </>
}
