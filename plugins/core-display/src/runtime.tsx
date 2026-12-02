import { defineRuntime, resolveText } from '@wrongform/plugin-sdk/client'
import type { DisplayRendererProps } from '@wrongform/plugin-sdk/client'
import { registerDisplayFields } from './fields.js'
import type { HeadingProps } from './fields.js'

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

export default defineRuntime(ctx => {
  registerDisplayFields(ctx)
  ctx.fields.registerDisplayRenderer('heading', Heading)
  ctx.fields.registerDisplayRenderer('divider', Divider)
})
