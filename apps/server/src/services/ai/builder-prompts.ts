import { loadPrompt } from './versioned-prompt.js'

export { readPrompt } from './versioned-prompt.js'

const versions = Object.freeze({ 'builder.generate': 1, 'builder.edit': 1, 'builder.chat': 3 })
export type BuilderAiFeature = keyof typeof versions

export async function getPrompt(feature: BuilderAiFeature) {
  const version = versions[feature]
  return loadPrompt(new URL(`./prompts/${feature}/${version}.md`, import.meta.url), feature, version)
}
