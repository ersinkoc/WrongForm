import { ChevronEndIcon, Skeleton } from '@wrongform/ui'
import { useMessages } from '../../i18n.js'
import { formDetailsPath } from '../../router.js'

export function EditorLoading({ formId }: { readonly formId: string }) {
  const { t } = useMessages()
  return <main className="min-h-dvh bg-(--wf-color-background)" aria-label={t('builder.title')}>
    <header className="flex min-h-[4.65rem] flex-wrap items-center justify-between gap-2 border-b border-(--wf-color-border) bg-(--wf-color-surface) px-4 py-3 sm:px-7">
      <a href={formDetailsPath(formId)} className="inline-flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-(--wf-color-primary) hover:bg-(--wf-color-background)">
        <ChevronEndIcon width={16} height={16} className="rotate-180" aria-hidden="true" />{t('builder.back')}
      </a>
      <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{t('builder.opening')}</p>
    </header>
    <div aria-hidden="true" className="grid min-h-[calc(100dvh-4.65rem)] lg:grid-cols-[minmax(13.5rem,17rem)_minmax(0,1fr)_minmax(15rem,18rem)]">
      <div className="hidden content-start gap-3 border-e border-(--wf-color-border) bg-(--wf-color-surface) p-4 lg:grid">
        <Skeleton className="mb-1 h-5 w-24" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
      <div className="min-w-0 px-4 py-6 sm:px-8 sm:py-8">
        <div className="mx-auto grid max-w-3xl gap-5 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-5 sm:p-7">
          <Skeleton className="h-7 w-2/5" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      </div>
      <div className="hidden content-start gap-3 border-s border-(--wf-color-border) bg-(--wf-color-surface) p-4 lg:grid">
        <Skeleton className="mb-1 h-5 w-28" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    </div>
  </main>
}
