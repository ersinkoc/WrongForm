import { expect, test, vi } from 'vitest'
import { fillContact } from './company-native-journeys.js'
import { NativePage, withSafari } from './native-webdriver.js'

function fixture(...values: string[]) {
  const command = vi.fn<ConstructorParameters<typeof NativePage>[0]>().mockResolvedValue(null)
  const page = new NativePage(command)
  const locate = vi.spyOn(page, 'element').mockResolvedValueOnce('/element/first').mockResolvedValueOnce('/element/second')
  const read = vi.spyOn(page, 'script')
  for (const value of values) read.mockResolvedValueOnce(value)
  return { page, command, locate, read }
}

test.each([
  { device: 'fixture-device', platform: 'iOS', acceptInsecureCerts: false },
  { device: undefined, platform: 'macOS', acceptInsecureCerts: true },
])('requests the expected TLS validation for a $platform Safari session', async ({ device, platform, acceptInsecureCerts }) => {
  const driver = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ value: {
      sessionId: 'fixture', capabilities: { browserName: 'safari', browserVersion: '16.0', platformName: platform },
    } }))
    .mockResolvedValueOnce(Response.json({ value: null }))
  vi.stubGlobal('fetch', driver)
  try {
    await withSafari('http://127.0.0.1:6105', async () => {}, device)
    expect(JSON.parse(String(driver.mock.calls[0]?.[1]?.body))).toMatchObject({
      capabilities: { alwaysMatch: { browserName: 'safari', acceptInsecureCerts } },
    })
  } finally { vi.unstubAllGlobals() }
})

test('types once when the complete field value matches', async () => {
  const { page, locate, read } = fixture('ab')

  await page.fillCharacters('input', 'ab', 'Email')

  expect(locate).toHaveBeenCalledExactlyOnceWith('input', 'Email', true)
  expect(read).toHaveBeenCalledTimes(1)
})

test('locates and clears the control again before retrying incomplete input', async () => {
  const { page, command, locate } = fixture('a', 'ab')

  await page.fillCharacters('input', 'ab', 'Email')

  expect(locate).toHaveBeenCalledTimes(2)
  expect(command.mock.calls).toEqual([
    ['/element/first/clear', 'POST', {}],
    ['/element/first/value', 'POST', { text: 'a' }],
    ['/element/first/value', 'POST', { text: 'b' }],
    ['/element/second/clear', 'POST', {}],
    ['/element/second/value', 'POST', { text: 'a' }],
    ['/element/second/value', 'POST', { text: 'b' }],
  ])
})

test('fails after two incomplete attempts without reporting the field value', async () => {
  const { page, locate } = fixture('a', 'b')

  await expect(page.fillCharacters('input', 'ab', 'Email')).rejects.toThrow(/^WebDriver did not enter the expected input for Email$/u)
  expect(locate).toHaveBeenCalledTimes(2)
})

test('propagates a WebDriver command failure without retrying', async () => {
  const { page, command, locate } = fixture()
  const error = new Error('Element command failed')
  command.mockRejectedValueOnce(error)

  await expect(page.fillCharacters('input', 'ab', 'Email')).rejects.toBe(error)
  expect(locate).toHaveBeenCalledTimes(1)
})

test('decodes the WebDriver session screenshot', async () => {
  const { page, command } = fixture()
  const png = Buffer.from('89504e470d0a1a0a', 'hex')
  command.mockResolvedValueOnce(png.toString('base64'))

  await expect(page.screenshot()).resolves.toEqual(png)
  expect(command).toHaveBeenCalledExactlyOnceWith('/screenshot')
})

test('keeps the first field failure if the startup diagnostic also fails', async () => {
  const { page } = fixture()
  vi.spyOn(page, 'goto').mockResolvedValue(null)
  const error = new Error('First field is unavailable')
  const fill = vi.spyOn(page, 'fill').mockRejectedValueOnce(error)
  const capture = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('Screenshot unavailable'))
  const output = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

  try {
    await expect(fillContact(page, new URL('https://127.0.0.1/f/demo/test'), new URL('http://127.0.0.1:8025'),
      { name: 'Test respondent', email: 'respondent@example.test' }, true, capture)).rejects.toBe(error)
    expect(fill).toHaveBeenCalledOnce()
    expect(capture).toHaveBeenCalledOnce()
    expect(output).toHaveBeenCalledWith('Could not capture iOS form startup diagnostics.\n')
  } finally { output.mockRestore() }
})
