import { readFile } from 'node:fs/promises'
import { v } from '@oxog/vld'
import { aiFeatureSchema, WfError } from '@wrongform/kernel'

const versions = Object.freeze({ 'builder.generate': 1, 'builder.edit': 1, 'builder.chat': 1 })
export type BuilderAiFeature = keyof typeof versions

const metadata = v.strictObject({
  id: aiFeatureSchema,
  version: v.number().int().positive(),
  modelHints: v.array(v.enum(['tools', 'vision', 'jsonSchema'])),
})

function unavailable() {
  return new WfError('ai.prompt_unavailable', 'The system prompt could not be loaded')
}

export function readPrompt(raw: string, feature: BuilderAiFeature, version: number) {
  const [, header, body] = /^---\r?\n([\s\S]+?)\r?\n---\r?\n([\s\S]+)$/u.exec(raw) ?? []
  const text = body?.trim()
  if (!header || !text) throw unavailable()
  let value: unknown
  try { value = JSON.parse(header) } catch { throw unavailable() }
  const parsed = metadata.safeParse(value)
  if (!parsed.success || parsed.data.id !== feature || parsed.data.version !== version) throw unavailable()
  return { ...parsed.data, text }
}

export async function getPrompt(feature: BuilderAiFeature) {
  const version = versions[feature]
  const raw = await readFile(new URL(`./prompts/${feature}/${version}.md`, import.meta.url), 'utf8')
    .catch(() => { throw unavailable() })
  return readPrompt(raw, feature, version)
}
