import { expect, it, vi } from 'vitest'
import { districts, provinces } from './address-data.js'
import { registerTurkishLocales } from './locales.js'

const context = { tenantId: 'demo', locale: 'tr', signal: new AbortController().signal }

it('contains 81 stable province keys and 973 distinct district options', async () => {
  const options = await provinces.fetch({}, context)
  expect(options).toHaveLength(81)
  expect(new Set(options.map(option => option.value)).size).toBe(81)
  expect(options).toContainEqual({ value: '01', label: { tr: 'Adana' } })
  expect(options).toContainEqual({ value: '34', label: { tr: 'İstanbul' } })
  const groups = await Promise.all(options.map(async ({ value }) => {
    const result = await districts.fetch({ province: value }, context)
    expect(result.length).toBeGreaterThan(0)
    expect(result.every(option => option.value.startsWith(`${value}-`))).toBe(true)
    return result
  }))
  expect(new Set(groups.flat().map(option => option.value)).size).toBe(973)
  expect(groups.flat().filter(option => option.label.tr === 'Merkez')).toHaveLength(51)
})

it('returns only districts within the selected province', async () => {
  const istanbul = await districts.fetch({ province: '34' }, context)
  expect(istanbul).toHaveLength(39)
  expect(istanbul).toContainEqual({ value: '34-kadikoy', label: { tr: 'Kadıköy' } })
  expect(istanbul.some(option => option.label.tr === 'Çankaya')).toBe(false)
  const ankara = await districts.fetch({ province: '06' }, context)
  expect(ankara).toHaveLength(25)
  expect(ankara).toContainEqual({ value: '06-cankaya', label: { tr: 'Çankaya' } })
  expect(await districts.fetch({ province: '55' }, context)).toContainEqual({ value: '55-19-mayis', label: { tr: '19 Mayıs' } })
  expect(districts.paramsSchema.safeParse({ province: '06', query: 'x' }).success).toBe(false)
  expect(districts.paramsSchema.safeParse({ province: '99' }).success).toBe(false)
  const signal = AbortSignal.abort(new Error('Canceled'))
  await expect(districts.fetch({ province: '34' }, { ...context, signal })).rejects.toThrow('Canceled')
})

it('registers the Turkish address and phone plan with Turkish runtime messages', () => {
  const registerAddressFormat = vi.fn()
  const registerPhoneMeta = vi.fn()
  const registerMessages = vi.fn()
  registerTurkishLocales({ registerAddressFormat, registerPhoneMeta, registerMessages })
  expect(registerAddressFormat).toHaveBeenCalledWith(expect.objectContaining({ country: 'TR', fields: expect.arrayContaining([
    expect.objectContaining({ key: 'region', dataSource: 'locale-tr/provinces' }),
    expect.objectContaining({ key: 'city', dataSource: 'locale-tr/districts' }),
  ]) }))
  expect(registerPhoneMeta).toHaveBeenCalledWith(expect.objectContaining({ country: 'TR', callingCode: '+90', nationalPrefix: '0' }))
  expect(registerMessages).toHaveBeenCalledWith('tr', expect.objectContaining({ 'form.addressCountry': 'Ülke veya bölge' }))
})
