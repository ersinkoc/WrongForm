import { localeFieldData } from '@wrongform/plugin-sdk/client'
import type { Address } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { AddressControl } from './address-control.js'

const region = { key: 'region', required: true }
const line = { key: 'line1', label: { tr: 'Adres satırı' }, required: false }
const printTemplate = '{line1}\n{city} {region}'
const fieldData = localeFieldData([
  { pluginId: 'locale-en', contribution: { country: 'US', printTemplate, fields: [line, {
    ...region, label: { tr: 'Eyalet' }, choices: { kind: 'list', options: [{ value: 'NY', label: { en: 'New York' } }] },
  }] } },
  { pluginId: 'locale-tr', contribution: { country: 'TR', printTemplate, fields: [line, {
    ...region, label: { tr: 'İl' }, choices: { kind: 'list', options: [{ value: '06', label: { tr: 'Ankara' } }, { value: '34', label: { tr: 'İstanbul' } }] },
  }, {
    key: 'city', required: true, label: { tr: 'İlçe' }, choices: { kind: 'dependent', parent: 'region', byValue: {
      '06': [{ value: '06-cankaya', label: { tr: 'Çankaya' } }], '34': [{ value: '34-kadikoy', label: { tr: 'Kadıköy' } }],
    } },
  }] } },
])
const props = { countries: ['TR', 'US'], useAddressOptions: true }
const state = { visible: true, enabled: true, readonly: false, required: true, value: null, issues: [] }

function Sample({ readonly = false }: { readonly?: boolean }) {
  const [value, setValue] = useState<Address | null>(null)
  return <main>
    <h1 id="address-label">Adres</h1>
    <AddressControl props={props} value={value} state={state} mode={readonly ? 'readonly' : 'fill'} locale="tr" fieldData={fieldData}
      node={{ id: 'nd_01', kind: 'field', type: 'core-fields/address', typeVersion: 1, props, layout: { span: 12 }, key: 'address' }}
      ids={{ input: 'address', label: 'address-label', description: 'address-description', error: 'address-error' }}
      t={(key, params) => key === 'form.addressCountry' ? 'Ülke' : key === 'form.addressChooseParent' ? `${params?.parent} seçilince kullanılabilir.` : key}
      uploads={{ async upload() { throw new Error('No file field') } }} dataSource={async () => { throw new Error('Local options should not fetch') }}
      onChange={setValue} onBlur={() => {}} />
    <output>{JSON.stringify(value)}</output>
  </main>
}

test('selects province and district with keyboard, resets dependent values and prints labels', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<Sample />))
    const country = page.getByRole('combobox', { name: 'Ülke' })
    await country.click()
    await page.getByRole('option', { name: 'Türkiye' }).click()
    const province = page.getByRole('combobox', { name: 'İl' })
    const district = page.getByRole('combobox', { name: 'İlçe' })
    await expect.element(district).toBeDisabled()
    await expect.element(district).toHaveAccessibleDescription('İl seçilince kullanılabilir.')
    await province.fill('İst')
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await expect.element(province).toHaveValue('İstanbul')
    await district.click()
    await page.getByRole('option', { name: 'Kadıköy' }).click()
    await expect.element(district).toHaveValue('Kadıköy')
    expect(host.querySelector('output')?.textContent).toContain('"city":"34-kadikoy"')
    await province.fill('Ank')
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await expect.element(district).toHaveValue('')
    await district.click()
    await expect.element(page.getByRole('option', { name: 'Çankaya' })).toBeVisible()
    await expect.element(page.getByRole('option', { name: 'Kadıköy' })).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await page.getByRole('textbox', { name: 'Adres satırı' }).fill('Örnek Sokak')
    await country.click()
    await page.getByRole('option', { name: /Amerika/ }).click()
    await expect.element(page.getByRole('textbox', { name: 'Adres satırı' })).toHaveValue('')
    const state = page.getByRole('combobox', { name: 'Eyalet' })
    await state.click()
    await page.getByRole('option', { name: 'New York' }).click()
    expect(host.querySelector('output')?.textContent).toContain('"region":"NY"')
    flushSync(() => root.render(<Sample readonly />))
    await expect.element(page.getByText('New York Amerika Birleşik Devletleri')).toBeVisible()
  } finally { root.unmount(); host.remove() }
})
