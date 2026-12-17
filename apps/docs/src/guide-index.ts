import type { Guide, GuideLocale, GuideTarget } from './guide-content.js'

const pages = new Set(['./api.html', './sdk.html', './components.html', './wfx.html'])
const slug = /^[a-z][a-z0-9-]*$/u
const repoPath = /^(?:[\w.-]+\/)*[\w.-]+\.md$/u

export function validateGuideLinks(guides: readonly Guide[]) {
  const anchors = new Set<string>()
  const sources = new Set<string>()
  for (const guide of guides) {
    function addAnchor(id: string, anchor: string) {
      if (!slug.test(id) || anchors.has(anchor)) throw new Error(`Invalid or duplicate guide anchor: ${anchor}`)
      anchors.add(anchor)
    }
    addAnchor(guide.id, guide.id)
    for (const section of guide.sections) addAnchor(section.id, `${guide.id}/${section.id}`)
  }
  for (const { sections } of guides) {
    for (const { links = [] } of sections) {
      for (const { target } of links) {
        if (target.startsWith('repo:')) {
          const path = target.slice('repo:'.length)
          if (!repoPath.test(path) || path.split('/').includes('..')) throw new Error(`Invalid guide source: ${path}`)
          sources.add(path)
        } else if (!(pages.has(target) || (target.startsWith('#') && anchors.has(target.slice(1))))) {
          throw new Error(`Unknown guide link: ${target}`)
        }
      }
    }
  }
  return [...sources]
}

export function guideHref(target: GuideTarget, locale: GuideLocale) {
  if (target.startsWith('repo:')) return `https://github.com/ersinkoc/WrongForm/blob/main/${target.slice('repo:'.length)}`
  if (target.startsWith('#')) return `#guide/${target.slice(1)}`
  return target === './components.html' ? target : `${target}?lang=${locale}`
}

function fold(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ı', 'i')
}

export function searchGuides(guides: readonly Guide[], search: string, locale: GuideLocale) {
  const query = fold(search.trim())
  if (!query) return guides
  const terms = query.split(/\s+/u)
  return guides.filter(guide => {
    const body = guide.sections.flatMap(section => [
      section.title[locale], ...(section.paragraphs?.[locale] ?? []), ...(section.steps?.[locale] ?? []),
      section.code ?? '', ...(section.links?.map(link => link.label[locale]) ?? []),
    ])
    const text = fold([guide.title[locale], guide.summary[locale], ...body].join(' '))
    return terms.every(term => text.includes(term))
  })
}
