import type { FormViewProps } from '@wrongform/renderer'

export function RuleExplanation({ text, t }: { readonly text?: string | undefined; readonly t: FormViewProps['t'] }) {
  return <div className="min-w-0 rounded-lg border border-(--wf-color-border) bg-(--wf-color-background) px-3 py-2.5 text-sm wrap-anywhere">
    {text !== undefined && <p className="mb-1 text-xs font-medium text-(--wf-color-muted)">{t('builder.ruleExplanation')}</p>}
    <p className={text === undefined ? 'text-(--wf-color-muted)' : undefined}>{text ?? t('builder.ruleExplanationUnavailable')}</p>
  </div>
}
