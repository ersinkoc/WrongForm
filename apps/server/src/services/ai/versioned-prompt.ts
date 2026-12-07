import { readFile } from 'node:fs/promises'
import { v } from '@oxog/vld'
import { aiFeatureSchema, WfError } from '@wrongform/kernel'
import type { AiFeature } from '@wrongform/kernel'

const metadata = v.strictObject({
  id: aiFeatureSchema,
  version: v.number().int().positive(),
  modelHints: v.array(v.enum(['tools', 'vision', 'jsonSchema'])),
})

function unavailable() {
  return new WfError('ai.prompt_unavailable', 'The system prompt could not be loaded')
}

export function readPrompt(raw: string, feature: AiFeature, version: number) {
  const [, header, body] = /^---\r?\n([\s\S]+?)\r?\n---\r?\n([\s\S]+)$/u.exec(raw) ?? []
  const text = body?.trim()
  if (!header || !text) throw unavailable()
  let value: unknown
  try { value = JSON.parse(header) } catch { throw unavailable() }
  const parsed = metadata.safeParse(value)
  if (!parsed.success || parsed.data.id !== feature || parsed.data.version !== version) throw unavailable()
  return { ...parsed.data, text }
}

export async function loadPrompt(url: URL, feature: AiFeature, version: number) {
  const raw = await readFile(url, 'utf8').catch(() => { throw unavailable() })
  return readPrompt(raw, feature, version)
}

export function loadFeaturePrompt(feature: AiFeature, version: number) {
  return loadPrompt(new URL(`./prompts/${feature}/${version}.md`, import.meta.url), feature, version)
}
