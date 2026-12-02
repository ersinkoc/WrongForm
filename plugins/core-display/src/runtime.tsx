import { defineRuntime, resolveText } from '@wrongform/plugin-sdk/client'
import type { DisplayRendererProps } from '@wrongform/plugin-sdk/client'
import { Fragment } from 'react'
import { ContentImage } from './content-image.js'
import { registerDisplayFields } from './fields.js'
import type { CalloutProps, HeadingProps, ParagraphProps } from './fields.js'
import { paragraphParts } from './paragraph.js'

const headings = [
  { tag: 'h1', size: 'text-3xl' },
  { tag: 'h2', size: 'text-2xl' },
  { tag: 'h3', size: 'text-xl' },
  { tag: 'h4', size: 'text-lg' },
] as const

function Heading({ props, locale, defaultLocale }: DisplayRendererProps<HeadingProps>) {
  const { tag: Tag, size } = headings[props.level - 1] ?? headings[1]
  return <Tag className={`m-0 ${size} font-semibold leading-tight tracking-tight [overflow-wrap:anywhere]`}>
    {resolveText(props.text, locale, defaultLocale)}
  </Tag>
}

function Divider() {
  return <hr className="m-0 w-full border-0 border-t border-(--wf-color-border)" />
}

function Paragraph({ props, locale, defaultLocale, interpolate }: DisplayRendererProps<ParagraphProps>) {
  const source = resolveText(props.text, locale, defaultLocale)
  const parts = paragraphParts(source, expression => interpolate({ [defaultLocale]: `{{ ${expression} }}` }))
  return <p className="m-0 whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere]">
    {parts.map(part => {
      if (part.kind === 'strong') return <strong key={part.at}>{part.text}</strong>
      if (part.kind === 'emphasis') return <em key={part.at}>{part.text}</em>
      if (part.kind === 'link') return <a key={part.at} href={part.href} target="_blank" rel="noopener noreferrer"
        className="text-(--wf-color-primary) underline underline-offset-2">{part.text}</a>
      return <Fragment key={part.at}>{part.text}</Fragment>
    })}
  </p>
}

const tones = {
  info: 'border-(--wf-color-primary) bg-[color-mix(in_srgb,var(--wf-color-primary)_8%,var(--wf-color-surface))]',
  warning: 'border-(--wf-color-danger) bg-[color-mix(in_srgb,var(--wf-color-danger)_8%,var(--wf-color-surface))]',
  success: 'border-(--wf-color-success) bg-[color-mix(in_srgb,var(--wf-color-success)_8%,var(--wf-color-surface))]',
} as const

function Callout({ props, locale, defaultLocale, t }: DisplayRendererProps<CalloutProps>) {
  return <aside role="note" aria-label={t(`form.callout.${props.tone}`)} data-tone={props.tone}
    className={`min-w-0 rounded-lg border-s-2 px-4 py-3 ${tones[props.tone]}`}>
    <p className="m-0 whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere]">
      {resolveText(props.text, locale, defaultLocale)}
    </p>
  </aside>
}

export default defineRuntime(ctx => {
  registerDisplayFields(ctx)
  ctx.fields.registerDisplayRenderer('heading', Heading)
  ctx.fields.registerDisplayRenderer('divider', Divider)
  ctx.fields.registerDisplayRenderer('paragraph', Paragraph)
  ctx.fields.registerDisplayRenderer('callout', Callout)
  ctx.fields.registerDisplayRenderer('image', ContentImage)
})
