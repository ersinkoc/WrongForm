import { expect, test } from 'vitest'
import { readFormPayload } from './form-proof.js'

const endpoint = 'https://forms.example.test/confirm'

test('decodes browser form fields once and retains their order and repetitions', async () => {
  const body = '\ufeffna+me=%C3%87a%C4%9Fr%C4%B1&na%20me=%2526%3D%2B+%26&flag&&empty=&equals=a=b'
  const fields = await readFormPayload(new Request(endpoint, { method: 'POST', body }), 512)
  expect([...fields]).toEqual([
    ['na me', 'Çağrı'], ['na me', '%26=+ &'], ['flag', ''], ['empty', ''], ['equals', 'a=b'],
  ])
})

test.each(['proof=%', '%Z0=proof', 'proof=%E2%82', 'proof=%C3%28', 'proof=%ED%A0%80'])(
  'rejects malformed URL-encoded fields (%s)', async body => {
    await expect(readFormPayload(new Request(endpoint, { method: 'POST', body }), 512))
      .rejects.toMatchObject({ code: 'http.invalid_form', message: 'The URL-encoded form body is malformed' })
  },
)

test('rejects invalid raw UTF-8 bytes and keeps the byte limit', async () => {
  const invalid = Uint8Array.of(0x61, 0x3d, 0xc3, 0x28)
  await expect(readFormPayload(new Request(endpoint, { method: 'POST', body: invalid }), 8))
    .rejects.toMatchObject({ code: 'http.invalid_form' })
  const oversize = new Request(endpoint, { method: 'POST', body: 'a=ç' })
  await expect(readFormPayload(oversize, 3)).rejects.toMatchObject({ code: 'http.body_too_large' })
})

test('preserves a UTF-8 field value split across incoming chunks', async () => {
  const bytes = new TextEncoder().encode('a=ç')
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 3))
      controller.enqueue(bytes.subarray(3))
      controller.close()
    },
  })
  const init: RequestInit & { duplex: 'half' } = { method: 'POST', body, duplex: 'half' }
  const form = await readFormPayload(new Request(endpoint, init), bytes.length)
  expect([...form]).toEqual([['a', 'ç']])
})
