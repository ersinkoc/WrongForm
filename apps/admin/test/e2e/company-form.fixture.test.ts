import { readFormJson } from '@wrongform/sdk'
import { expect, test } from 'vitest'
import { companyApplication } from './company-form.fixture.js'

test('imports the four-page company application with branching and reachable qualified fields', () => {
  const form = readFormJson(JSON.stringify(companyApplication))
  expect(form).toBeDefined()
  expect(form?.pages.map(page => page.title?.tr)).toEqual(['İletişim', 'İş deneyimi', 'Adres ve CV', 'Aydınlatma ve açık rıza'])
  expect(form?.pages[0]?.next).toEqual([{ when: "experience == 'none'", goto: form?.pages[2]?.id }])
  expect(form?.nodes).toMatchObject({
    nd_03: { type: 'locale-tr/tckn', sensitive: true },
    nd_05: { kind: 'repeat', children: ['nd_06', 'nd_07'], props: { min: 1 } },
    nd_08: { type: 'core-fields/address', props: { country: 'TR', useAddressOptions: true } },
    nd_09: { type: 'core-fields/file', props: { accept: ['application/pdf'] } },
    nd_0A: { kind: 'display' },
    nd_0B: { type: 'core-fields/checkbox', logic: { required: false } },
  })
  expect(form?.settings).toMatchObject({
    saveAndResume: { enabled: true, emailLink: true },
    verification: { email: { nodeKey: 'email', requiredBeforeSubmit: true } },
    notifications: { respondentReceipt: { enabled: true, emailKey: 'email' } },
  })
})
