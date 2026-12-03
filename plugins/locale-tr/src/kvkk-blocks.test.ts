import { describe, expect, it } from 'vitest'
import { kvkkConsentBlock, kvkkNoticeBlock } from './kvkk-blocks.js'

const notice = Object.values(kvkkNoticeBlock.fragment.nodes)
const consent = Object.values(kvkkConsentBlock.fragment.nodes)

describe('Turkish privacy templates', () => {
  it('keeps the notice informational and independently insertable', () => {
    expect(kvkkNoticeBlock.name).toBe('kvkk-notice')
    expect(notice.map(node => node.kind)).toEqual(['display', 'display'])
    expect(notice[1]?.props).toMatchObject({ text: { tr: expect.stringContaining('[Veri sorumlusu]') } })
    expect(notice[1]?.props).toMatchObject({ text: { tr: expect.stringContaining('[Başvuru kanalı]') } })
  })

  it('asks for affirmative, optional consent to a separate processing purpose', () => {
    expect(kvkkConsentBlock.name).toBe('kvkk-consent')
    expect(consent.map(node => node.kind)).toEqual(['display', 'display', 'field'])
    const control = consent[2]
    expect(control).toMatchObject({
      type: 'core-fields/checkbox', key: 'kvkk_explicit_consent',
      props: { text: { tr: expect.stringContaining('[Belirli amaç]') } },
    })
    expect(control?.props).toMatchObject({ text: { tr: expect.stringContaining('[Veri kategorileri]') } })
    expect(control).not.toHaveProperty('logic')
    expect(control?.props).not.toHaveProperty('checked')
  })

  it('marks both entries as templates for organization-specific legal review', () => {
    for (const block of [kvkkNoticeBlock, kvkkConsentBlock]) {
      expect(block.label.tr).toContain('şablonu')
      expect(block.ai.description).toContain('avukat')
    }
  })
})
