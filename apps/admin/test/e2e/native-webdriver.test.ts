import { expect, test, vi } from 'vitest'
import { fillAddressAndSubmit, fillContact, fillExperience } from './company-native-journeys.js'
import { NativePage, openIPhoneHealthPage, reopenIPhoneSafari, withFirefox, withSafari } from './native-webdriver.js'

function fixture(values: readonly unknown[] = [], iphone = false) {
  const command = vi.fn<ConstructorParameters<typeof NativePage>[0]>().mockResolvedValue(null)
  const page = new NativePage(command, iphone ? 'iphone' : 'default')
  const locate = vi.spyOn(page, 'element').mockResolvedValueOnce('/element/first').mockResolvedValueOnce('/element/second')
  const read = vi.spyOn(page, 'script')
  for (const value of values) read.mockResolvedValueOnce(value)
  return { page, command, locate, read }
}

test.each([true, false])('checks the loopback health response through the iPhone session (%s)', async healthy => {
  const { page, command, read } = fixture([healthy], true)
  const url = 'http://127.0.0.1:6105/healthz'
  const opened = openIPhoneHealthPage(page, url)
  if (healthy) await expect(opened).resolves.toBeUndefined()
  else await expect(opened).rejects.toThrow('iPhone Safari did not load the expected health page')
  expect(command).toHaveBeenCalledExactlyOnceWith('/url', 'POST', { url })
  expect(read).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('location.href'), [url])
})

test('rejects a non-loopback health page before navigating iPhone Safari', async () => {
  const { page, command } = fixture([], true)
  await expect(openIPhoneHealthPage(page, 'https://example.test/healthz')).rejects.toThrow('Expected the iPhone loopback health page')
  expect(command).not.toHaveBeenCalled()
})

test.each(['launch', 'openurl', 'success'] as const)('reports and bounds each iPhone restart command (%s)', failure => {
  const health = 'http://127.0.0.1:6105/healthz'
  const stopped = new Error('simulator command failed')
  const run = vi.fn<(args: readonly string[], timeout: number) => void>(args => {
    if (args[1] === failure) throw stopped
  })
  const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  try {
    const reopen = () => reopenIPhoneSafari('fixture-device', health, { run })
    if (failure === 'success') expect(reopen).not.toThrow()
    else expect(reopen).toThrow(stopped)
    expect(run.mock.calls).toEqual([
      [['simctl', 'launch', '--terminate-running-process', 'fixture-device', 'com.apple.mobilesafari'], 60_000],
      ...(failure === 'launch' ? [] : [[['simctl', 'openurl', 'fixture-device', health], 60_000]]),
    ])
    expect(output).toHaveBeenNthCalledWith(1, 'Relaunching MobileSafari on the test simulator.\n')
    if (failure !== 'launch') expect(output).toHaveBeenNthCalledWith(2, 'Opening the health page in restarted MobileSafari.\n')
  } finally { output.mockRestore() }
})

test('rejects a non-fixture address before restarting MobileSafari', () => {
  const run = vi.fn()

  expect(() => reopenIPhoneSafari('fixture-device', 'http://example.test:6105/healthz', { run }))
    .toThrow('Expected the iPhone loopback health page')
  expect(run).not.toHaveBeenCalled()
})

test.each([
  { exit: 60, retry: true, retryFails: false },
  { exit: 60, retry: true, retryFails: true },
  { exit: 1, retry: false, retryFails: false },
  { exit: null, retry: false, retryFails: false },
])('reopens the same health page only after an explicit simulator timeout ($exit, retry fails $retryFails)',
  ({ exit, retry, retryFails }) => {
    const health = 'http://127.0.0.1:6105/healthz'
    const firstError = Object.assign(new Error('Could not open health page'), {
      status: exit, stderr: Buffer.from(exit === 1 ? '(domain=NSPOSIXErrorDomain, code=1)' : '(domain=NSPOSIXErrorDomain, code=60)'),
    })
    const lastError = new Error('Second open failed')
    const run = vi.fn<(args: readonly string[], timeout: number) => void>()
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => { throw firstError })
    if (retryFails) run.mockImplementationOnce(() => { throw lastError })
    const reopen = () => reopenIPhoneSafari('fixture-device', health, { run })

    if (retry && !retryFails) expect(reopen).not.toThrow()
    else expect(reopen).toThrow(retryFails ? lastError : firstError)
    expect(run.mock.calls).toEqual([
      [['simctl', 'launch', '--terminate-running-process', 'fixture-device', 'com.apple.mobilesafari'], 60_000],
      [['simctl', 'openurl', 'fixture-device', health], 60_000],
      ...(retry ? [[['simctl', 'openurl', 'fixture-device', health], 60_000]] : []),
    ])
  })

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

test('activates the remaining iPhone form buttons and verifies consent before submitting', async () => {
  const { page, locate } = fixture([], true)
  vi.spyOn(page, 'fill').mockResolvedValue(undefined)
  vi.spyOn(page, 'fillCharacters').mockResolvedValue(undefined)
  vi.spyOn(page, 'upload').mockResolvedValue(undefined)
  const choose = vi.spyOn(page, 'chooseCombobox').mockResolvedValue(undefined)
  const tap = vi.spyOn(page, 'tap').mockImplementation(async (_selector, label) => {
    if (label === 'Yanıtı gönder') {
      expect(locate).toHaveBeenLastCalledWith('button[role="checkbox"][aria-checked="true"]')
    }
  })
  locate.mockReset().mockResolvedValue('/element/fixture')

  await fillAddressAndSubmit(page, '/fixture.pdf')

  expect(choose.mock.calls).toEqual([['İl', 'Ankara'], ['İlçe', 'Çankaya']])
  expect(tap.mock.calls).toEqual([
    ['button,[role="button"]', 'İleri'],
    ['button[role="checkbox"]'],
    ['button,[role="button"]', 'Yanıtı gönder'],
  ])
  expect(locate).toHaveBeenLastCalledWith('h1,h2,h3', 'Başvurun alındı')
})

test.each([
  { active: 'Ankara', committed: 'Ankara', error: undefined },
  { active: 'İstanbul', committed: undefined, error: 'expected option' },
  { active: 'Ankara', committed: '', error: 'commit the option' },
])('uses native iPhone address keys and validates the selection ($error)', async ({ active, committed, error }) => {
  const { page, command, locate, read } = fixture([active, committed], true)
  const fill = vi.spyOn(page, 'fillCharacters').mockResolvedValue(undefined)
  const selection = page.chooseCombobox('İl', 'Ankara')
  if (error) await expect(selection).rejects.toThrow(error)
  else await expect(selection).resolves.toBeUndefined()

  expect(fill).toHaveBeenCalledExactlyOnceWith('input[role="combobox"]:enabled:not([readonly])', 'Ankara', 'İl', { focusBeforeInput: true })
  expect(locate).toHaveBeenNthCalledWith(1, expect.stringContaining('[aria-expanded="true"]'), 'İl', true)
  expect(read).toHaveBeenNthCalledWith(1, expect.stringContaining('aria-activedescendant'), [
    { 'element-6066-11e4-a52e-4f735466cecf': 'first' },
  ])
  expect(command.mock.calls).toEqual([
    ['/element/first/value', 'POST', { text: '\uE015' }],
    ...(active === 'Ankara' ? [['/element/first/value', 'POST', { text: '\uE007' }]] : []),
  ])
  if (active === 'Ankara') expect(locate).toHaveBeenNthCalledWith(2, expect.stringContaining('[aria-expanded="false"]'), 'İl', true)
})

test('selects a desktop address option with the pointer', async () => {
  const { page } = fixture()
  const fill = vi.spyOn(page, 'fill').mockResolvedValue(undefined)
  const click = vi.spyOn(page, 'click').mockResolvedValue(undefined)

  await page.chooseCombobox('İl', 'Ankara')

  expect(fill).toHaveBeenCalledExactlyOnceWith('input[role="combobox"]', 'Ankara', 'İl')
  expect(click).toHaveBeenCalledExactlyOnceWith('[role="option"]', 'Ankara')
})

test.each([false, true])('requires verified experience values before advancing (mismatch %s)', async mismatch => {
  const { page, locate } = fixture([], true)
  const error = new Error('Experience value did not match')
  const capture = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  vi.spyOn(page, 'fill').mockResolvedValue(undefined)
  const fill = vi.spyOn(page, 'fillCharacters').mockResolvedValueOnce(undefined)
  if (mismatch) fill.mockRejectedValueOnce(error)
  else fill.mockResolvedValueOnce(undefined)
  const tap = vi.spyOn(page, 'tap').mockResolvedValue(undefined)

  const journey = fillExperience(page, capture)
  if (mismatch) {
    await expect(journey).rejects.toBe(error)
    expect(tap).not.toHaveBeenCalled()
    expect(capture).toHaveBeenCalledExactlyOnceWith('experience-next')
  } else {
    await expect(journey).resolves.toBeUndefined()
    expect(tap).toHaveBeenCalledExactlyOnceWith('button,[role="button"]', 'İleri')
    expect(locate).toHaveBeenCalledExactlyOnceWith('h1,h2,h3', 'Adres ve CV')
    expect(capture).not.toHaveBeenCalled()
  }
  const options = { wholeTextFirst: true, focusBeforeInput: true }
  expect(fill).toHaveBeenNthCalledWith(1, 'input,textarea', 'Örnek Şirket', 'Şirket', options)
  expect(fill).toHaveBeenNthCalledWith(2, 'input,textarea', 'Tasarımcı', 'Pozisyon', options)
})

test('activates an iPhone control with a native touch sequence at its hit-tested point', async () => {
  const { page, command, locate, read } = fixture([{ x: 118, y: 207 }], true)

  await page.tap('button', 'Verify email')

  expect(locate).toHaveBeenCalledExactlyOnceWith(':is(button):not(:disabled):not([aria-disabled="true"])', 'Verify email')
  expect(read).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('elementFromPoint'), [
    { 'element-6066-11e4-a52e-4f735466cecf': 'first' },
  ])
  expect(command).toHaveBeenCalledExactlyOnceWith('/actions', 'POST', { actions: [{
    type: 'pointer', id: 'finger', parameters: { pointerType: 'touch' }, actions: [
      { type: 'pointerMove', origin: 'viewport', duration: 0, x: 118, y: 207 },
      { type: 'pointerDown', button: 0 },
      { type: 'pause', duration: 50 },
      { type: 'pointerUp', button: 0 },
    ],
  }] })
})

test('fails an obstructed iPhone interaction before sending touch input', async () => {
  const { page, command, read } = fixture([], true)
  read.mockResolvedValue(null)

  await expect(page.tap('button', 'Verify email')).rejects.toThrow('WebDriver could not tap Verify email')
  expect(command).not.toHaveBeenCalled()
})

test('waits for the iPhone target to become reachable before sending a single touch', async () => {
  const { page, command, read } = fixture([null, { x: 118, y: 207 }], true)

  await page.tap('button', 'Verify email')

  expect(read).toHaveBeenCalledTimes(2)
  expect(command).toHaveBeenCalledOnce()
})

test('uses native keyboard activation for the rest of the iPhone session when touch is unsupported', async () => {
  const keyboardTarget = { 'element-6066-11e4-a52e-4f735466cecf': 'focusable' }
  const driver = vi.fn<typeof fetch>()
  const value = (payload: unknown) => Response.json({ value: payload })
  driver.mockResolvedValueOnce(value({
    sessionId: 'fixture', capabilities: { browserName: 'safari', browserVersion: '16.0', platformName: 'iOS' },
  })).mockResolvedValueOnce(value(keyboardTarget)).mockResolvedValueOnce(value({ x: 118, y: 207 }))
    .mockResolvedValueOnce(Response.json({ value: { error: 'not implemented', message: '' } }, { status: 501 }))
    .mockResolvedValueOnce(value(keyboardTarget)).mockResolvedValueOnce(value(null))
    .mockResolvedValueOnce(value(keyboardTarget)).mockResolvedValueOnce(value(keyboardTarget)).mockResolvedValueOnce(value(null))
    .mockResolvedValueOnce(value(null))
  vi.stubGlobal('fetch', driver)
  try {
    await withSafari('http://127.0.0.1:6105', async page => {
      await page.tap('label,[role="radio"]', 'Var')
      await page.tap('button', 'Verify email')
    }, 'fixture-device')
    expect(driver.mock.calls.filter(([url]) => String(url).endsWith('/actions'))).toHaveLength(1)
    const keys = driver.mock.calls.filter(([url]) => String(url).endsWith('/element/focusable/value'))
    expect(keys.map(([, request]) => JSON.parse(String(request?.body)))).toEqual([{ text: '\uE00D' }, { text: '\uE00D' }])
    expect(driver.mock.calls.some(([, request]) => String(request?.body).includes('document.activeElement'))).toBe(true)
  } finally { vi.unstubAllGlobals() }
})

test('uses element click for a desktop control', async () => {
  const { page, command, read } = fixture()

  await page.tap('button', 'Verify email')

  expect(read).not.toHaveBeenCalled()
  expect(command).toHaveBeenCalledExactlyOnceWith('/element/first/click', 'POST', {})
})

test('preserves ordinary iPhone element clicks where the journey has not requested touch', async () => {
  const { page, command, read } = fixture([], true)

  await page.click('button', 'Next')

  expect(read).not.toHaveBeenCalled()
  expect(command).toHaveBeenCalledExactlyOnceWith('/element/first/click', 'POST', {})
})

test.each([
  { device: 'fixture-device', journeyFails: false },
  { device: 'fixture-device', journeyFails: true },
  { device: undefined, journeyFails: true },
])('preserves the native session result when cleanup also fails ($device, $journeyFails)', async ({ device, journeyFails }) => {
  const driver = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ value: {
      sessionId: 'fixture', capabilities: { browserName: 'safari', browserVersion: device ? '16.0' : '27.2', platformName: device ? 'iOS' : 'macOS' },
    } }))
    .mockResolvedValueOnce(Response.json({ value: { message: 'cleanup failed' } }, { status: 500 }))
  vi.stubGlobal('fetch', driver)
  const error = new Error('Journey failed')
  try {
    const journey = withSafari('http://127.0.0.1:6105', async () => {
      if (journeyFails) throw error
    }, device)
    if (journeyFails) await expect(journey).rejects.toBe(error)
    else await expect(journey).rejects.toThrow('WebDriver DELETE /session/fixture failed: cleanup failed')
    expect(driver.mock.calls.map(([, request]) => request?.method)).toEqual(['POST', 'DELETE'])
  } finally { vi.unstubAllGlobals() }
})

const iosAttachTimeout = 'The session timed out while connecting to a Safari instance and waiting for its RWIApplication to appear.'
const desktopAttachTimeout = 'Could not create a session: The session timed out while connecting to a Safari instance. The following asynchronous operation timed out: Finding or launching a compatible local Safari and waiting for its RWIApplication to appear and become ready.'

test.each([false, true])('keeps MobileSafari running for the final attachment attempt (warm-up fails %s)', async warmupFails => {
  const health = 'http://127.0.0.1:6105/healthz'
  const refused = () => Response.json({ value: { error: 'session not created', message: iosAttachTimeout } }, { status: 500 })
  const driver = vi.fn<typeof fetch>().mockResolvedValueOnce(refused()).mockResolvedValueOnce(refused())
    .mockResolvedValueOnce(Response.json({ value: {
      sessionId: 'fixture', capabilities: { browserName: 'safari', browserVersion: '16.0', platformName: 'iOS' },
    } })).mockResolvedValueOnce(Response.json({ value: null }))
  const run = vi.fn<(args: readonly string[], timeout: number) => void>(() => {
    expect(driver).toHaveBeenCalledTimes(2)
    if (warmupFails) throw new Error('Loopback navigation timed out')
  })
  const work = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  vi.stubGlobal('fetch', driver)
  try {
    await expect(withSafari('http://127.0.0.1:6105', work, 'fixture-device',
      () => reopenIPhoneSafari('fixture-device', health, { keepRunning: true, run }))).resolves.toBeUndefined()
    expect(run).toHaveBeenCalledExactlyOnceWith(['simctl', 'openurl', 'fixture-device', health], 60_000)
    expect(driver.mock.calls.filter(([, request]) => request?.method === 'POST')).toHaveLength(3)
    expect(work).toHaveBeenCalledOnce()
  } finally { vi.unstubAllGlobals() }
})

test('records the warm-up command result when the running MobileSafari cannot be warmed', () => {
  const health = 'http://127.0.0.1:6105/healthz'
  const run = vi.fn<(args: readonly string[], timeout: number) => void>(() => {
    throw Object.assign(new Error('Could not open the loopback health page'), {
      status: 60, stderr: Buffer.from('(domain=NSPOSIXErrorDomain, code=60)'),
    })
  })
  const output = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  try {
    reopenIPhoneSafari('fixture-device', health, { keepRunning: true, run })
    expect(output).toHaveBeenCalledWith(
      'Could not warm the running MobileSafari before the final session request: status 60: (domain=NSPOSIXErrorDomain, code=60)\n')
  } finally { output.mockRestore() }
})

test.each([
  { device: 'fixture-device', code: 'session not created', message: iosAttachTimeout, retries: true, retrySucceeds: true },
  { device: 'fixture-device', code: 'session not created', message: iosAttachTimeout, retries: true, retrySucceeds: false },
  { device: 'fixture-device', code: 'session not created', message: 'Simulator is unavailable', retries: false, retrySucceeds: false },
  { device: 'fixture-device', code: 'unknown error', message: iosAttachTimeout, retries: false, retrySucceeds: false },
  { device: undefined, code: 'session not created', message: desktopAttachTimeout, retries: true, retrySucceeds: true },
  { device: undefined, code: 'session not created', message: desktopAttachTimeout, retries: true, retrySucceeds: false },
  { device: undefined, code: 'session not created', message: 'Safari automation is disabled', retries: false, retrySucceeds: false },
  { device: undefined, code: 'unknown error', message: desktopAttachTimeout, retries: false, retrySucceeds: false },
])('retries only an uncreated Safari session after the attachment timeout ($device, $code, $retries, $retrySucceeds)',
  async ({ device, code, message, retries, retrySucceeds }) => {
    const failure = () => Response.json({ value: { error: code, message } }, { status: 500 })
    const driver = vi.fn<typeof fetch>().mockResolvedValueOnce(failure()).mockResolvedValueOnce(retrySucceeds
      ? Response.json({ value: { sessionId: 'fixture', capabilities: {
        browserName: 'safari', browserVersion: device ? '16.0' : '27.2', platformName: device ? 'iOS' : 'macOS',
      } } })
      : failure()).mockResolvedValueOnce(Response.json({ value: null }))
    const work = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
    vi.stubGlobal('fetch', driver)
    try {
      const session = withSafari('http://127.0.0.1:6105', work, device)
      if (retrySucceeds) await expect(session).resolves.toBeUndefined()
      else await expect(session).rejects.toThrow(`WebDriver POST /session failed: ${message}`)
      expect(driver.mock.calls.filter(([, request]) => request?.method === 'POST')).toHaveLength(retries ? 2 : 1)
      if (retries) expect(driver.mock.calls[0]?.[1]?.body).toBe(driver.mock.calls[1]?.[1]?.body)
      expect(work).toHaveBeenCalledTimes(retrySucceeds ? 1 : 0)
      if (retrySucceeds) expect(driver.mock.calls[2]?.[1]?.method).toBe('DELETE')
    } finally { vi.unstubAllGlobals() }
  })

test.each(['fixture-device', undefined])('does not retry Safari session creation after an ambiguous transport failure (%s)', async device => {
  const driver = vi.fn<typeof fetch>().mockRejectedValue(new Error('Connection reset'))
  vi.stubGlobal('fetch', driver)
  try {
    await expect(withSafari('http://127.0.0.1:6105', async () => {}, device))
      .rejects.toThrow('WebDriver POST /session did not return a response')
    expect(driver).toHaveBeenCalledOnce()
  } finally { vi.unstubAllGlobals() }
})

test('does not apply Safari session recovery to Firefox', async () => {
  const driver = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({ value: { error: 'session not created', message: desktopAttachTimeout } }, { status: 500 }))
  const work = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  vi.stubGlobal('fetch', driver)
  try {
    await expect(withFirefox('http://127.0.0.1:6105', '/fixture/firefox', { width: 1440, height: 900 }, work))
      .rejects.toThrow('WebDriver POST /session failed')
    expect(driver).toHaveBeenCalledOnce()
    expect(work).not.toHaveBeenCalled()
  } finally { vi.unstubAllGlobals() }
})

test.each([
  { secondFailure: 'attachment', restartFails: false, lastFails: false, sessionRequests: 3 },
  { secondFailure: 'attachment', restartFails: false, lastFails: true, sessionRequests: 3 },
  { secondFailure: 'attachment', restartFails: true, lastFails: false, sessionRequests: 2 },
  { secondFailure: 'transport', restartFails: false, lastFails: false, sessionRequests: 2 },
  { secondFailure: 'other', restartFails: false, lastFails: false, sessionRequests: 2 },
])('reopens Safari only for two confirmed attachment timeouts ($secondFailure, $restartFails, $lastFails)',
  async ({ secondFailure, restartFails, lastFails, sessionRequests }) => {
    const refused = (message: string) => Response.json({ value: { error: 'session not created', message } }, { status: 500 })
    const driver = vi.fn<typeof fetch>().mockResolvedValueOnce(refused(iosAttachTimeout))
    if (secondFailure === 'transport') driver.mockRejectedValueOnce(new Error('Connection reset'))
    else driver.mockResolvedValueOnce(refused(secondFailure === 'attachment' ? iosAttachTimeout : 'Simulator is unavailable'))
    driver.mockResolvedValueOnce(lastFails ? refused(iosAttachTimeout) : Response.json({ value: {
      sessionId: 'fixture', capabilities: { browserName: 'safari', browserVersion: '16.0', platformName: 'iOS' },
    } })).mockResolvedValueOnce(Response.json({ value: null }))
    const work = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
    const reopen = vi.fn(() => {
      expect(driver).toHaveBeenCalledTimes(2)
      if (restartFails) throw new Error('MobileSafari relaunch failed')
    })
    vi.stubGlobal('fetch', driver)
    try {
      const session = withSafari('http://127.0.0.1:6105', work, 'fixture-device', reopen)
      const succeeded = secondFailure === 'attachment' && !restartFails && !lastFails
      if (succeeded) await expect(session).resolves.toBeUndefined()
      else await expect(session).rejects.toThrow('WebDriver POST /session')
      expect(reopen).toHaveBeenCalledTimes(secondFailure === 'attachment' ? 1 : 0)
      expect(work).toHaveBeenCalledTimes(succeeded ? 1 : 0)
      const requests = driver.mock.calls.filter(([, request]) => request?.method === 'POST')
      expect(requests).toHaveLength(sessionRequests)
      expect(new Set(requests.map(([, request]) => request?.body)).size).toBe(1)
    } finally { vi.unstubAllGlobals() }
  })

test('types once when the complete field value matches', async () => {
  const { page, locate, read } = fixture(['ab'])

  await page.fillCharacters('input', 'ab', 'Email')

  expect(locate).toHaveBeenCalledExactlyOnceWith('input', 'Email', true)
  expect(read).toHaveBeenCalledTimes(1)
})

test('locates and clears the control again before retrying incomplete input', async () => {
  const { page, command, locate } = fixture(['a', 'ab'])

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

test('sends iPhone text in one native command when the full value matches', async () => {
  const { page, command, read } = fixture(['ab'], true)

  await page.fillCharacters('input', 'ab', 'Email')

  expect(command.mock.calls).toEqual([
    ['/element/first/clear', 'POST', {}],
    ['/element/first/value', 'POST', { text: 'ab' }],
  ])
  expect(read).toHaveBeenCalledOnce()
})

test('retries incomplete whole iPhone input with native character entry', async () => {
  const { page, command, read } = fixture(['a', 'ab'], true)

  await page.fillCharacters('input', 'ab', 'Email')

  expect(command.mock.calls).toEqual([
    ['/element/first/clear', 'POST', {}],
    ['/element/first/value', 'POST', { text: 'ab' }],
    ['/element/second/clear', 'POST', {}],
    ['/element/second/value', 'POST', { text: 'a' }],
    ['/element/second/value', 'POST', { text: 'b' }],
  ])
  expect(read).toHaveBeenCalledTimes(2)
})

test('preserves the leading zero when desktop postal entry uses the whole value first', async () => {
  const { page, command, read } = fixture([true, '6550', true, '06550'])

  await page.fillCharacters('input', '06550', 'Posta kodu', { wholeTextFirst: true, focusBeforeInput: true })

  expect(command.mock.calls).toEqual([
    ['/element/first/clear', 'POST', {}],
    ['/element/first/value', 'POST', { text: '06550' }],
    ['/element/second/clear', 'POST', {}],
    ...Array.from('06550', text => ['/element/second/value', 'POST', { text }]),
  ])
  expect(read).toHaveBeenNthCalledWith(1, expect.stringContaining('document.activeElement'), [
    { 'element-6066-11e4-a52e-4f735466cecf': 'first' },
  ])
  expect(read).toHaveBeenNthCalledWith(3, expect.stringContaining('document.activeElement'), [
    { 'element-6066-11e4-a52e-4f735466cecf': 'second' },
  ])
  expect(read.mock.invocationCallOrder[0]).toBeLessThan(command.mock.invocationCallOrder[1] ?? 0)
  expect(read.mock.invocationCallOrder[2]).toBeLessThan(command.mock.invocationCallOrder[3] ?? 0)
})

test('does not send postal keystrokes to a control that cannot receive focus', async () => {
  const { page, command } = fixture([false])

  await expect(page.fillCharacters('input', '06550', 'Posta kodu', { wholeTextFirst: true, focusBeforeInput: true }))
    .rejects.toThrow('WebDriver could not focus Posta kodu')

  expect(command).toHaveBeenCalledExactlyOnceWith('/element/first/clear', 'POST', {})
})

test.each([true, false])('requires full residual text selection before native iPhone input (%s)', async selected => {
  const { page, command, read } = fixture([
    selected ? 5 : 'selection failed',
    { matches: true, length: 12, focused: true, connected: true },
  ], true)
  const input = page.fillCharacters('input', 'Örnek Şirket', 'Şirket', { focusBeforeInput: true })
  if (selected) await expect(input).resolves.toBeUndefined()
  else await expect(input).rejects.toThrow('WebDriver could not select existing input for Şirket')

  expect(read).toHaveBeenNthCalledWith(1, expect.stringContaining('control.selectionEnd !== control.value.length'), [
    { 'element-6066-11e4-a52e-4f735466cecf': 'first' }, true,
  ])
  expect(command.mock.calls).toEqual([
    ['/element/first/clear', 'POST', {}],
    ...(selected ? [['/element/first/value', 'POST', { text: 'Örnek Şirket' }]] : []),
  ])
})

test('clears a partial iPhone email before retrying when the control reports no selection', async () => {
  const { page, command, read } = fixture([], true)
  read.mockImplementation((script, args) => {
    const element = JSON.stringify(args?.[0])
    if (args?.[1] === true) {
      expect(script).toContain('control.selectionStart !== null &&')
      return Promise.resolve(element.includes('second') ? 1 : 0)
    }
    if (script.includes("control.value === ''")) return Promise.resolve(true)
    if (script.includes('setSelectionRange')) return Promise.resolve(false)
    const retried = command.mock.calls.some(([route, , body]) =>
      route === '/element/second/value' && JSON.stringify(body) === JSON.stringify({ text: 'b' }))
    return Promise.resolve({ matches: retried, length: retried ? 3 : 1, focused: true, connected: true })
  })

  await expect(page.fill('input', 'a@b', 'E-posta adresi')).resolves.toBeUndefined()
  expect(command.mock.calls.slice(2)).toEqual([
    ['/element/second/clear', 'POST', {}],
    ['/element/second/value', 'POST', { text: '\uE003' }],
    ['/element/second/value', 'POST', { text: 'a' }],
    ['/element/second/value', 'POST', { text: '@' }],
    ['/element/second/value', 'POST', { text: 'b' }],
  ])
})

test('verifies a plain iPhone field and retries partial native input', async () => {
  const { page, command, read } = fixture([], true)
  read.mockImplementation((_script, args) => {
    if (args?.[1] === true) return Promise.resolve(0)
    const retried = command.mock.calls.some(([route]) => route === '/element/second/value')
    return Promise.resolve({ matches: retried, length: retried ? 3 : 1, focused: true, connected: true })
  })

  await expect(page.fill('input', '123', 'T.C. kimlik numarası')).resolves.toBeUndefined()
  expect(command.mock.calls).toEqual([
    ['/element/first/clear', 'POST', {}],
    ['/element/first/value', 'POST', { text: '123' }],
    ['/element/second/clear', 'POST', {}],
    ['/element/second/value', 'POST', { text: '1' }],
    ['/element/second/value', 'POST', { text: '2' }],
    ['/element/second/value', 'POST', { text: '3' }],
  ])
})

test('continues an iPhone field after a timed out clear command', async () => {
  const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError')
  const { page, command, read } = fixture([
    4,
    { matches: true, length: 2, focused: true, connected: true },
  ], true)
  command.mockRejectedValueOnce(timeout)

  await expect(page.fillCharacters('input', 'ab', 'Ad ve soyad', { wholeTextFirst: true, focusBeforeInput: true }))
    .resolves.toBeUndefined()

  expect(command.mock.calls).toEqual([
    ['/element/first/clear', 'POST', {}],
    ['/element/first/value', 'POST', { text: 'ab' }],
  ])
  expect(read).toHaveBeenCalledTimes(2)
})

test('keeps a failed iPhone clear command fatal when it is not a timeout', async () => {
  const error = new Error('Element command failed')
  const { page, command } = fixture([], true)
  command.mockRejectedValueOnce(error)

  await expect(page.fillCharacters('input', 'ab', 'Ad ve soyad', { wholeTextFirst: true, focusBeforeInput: true }))
    .rejects.toBe(error)
})

test('waits for acknowledged iPhone text before issuing more keys', async () => {
  const { page, command, read, locate } = fixture([
    0,
    { matches: false, length: 0, focused: true, connected: true },
    { matches: true, length: 6, focused: true, connected: true },
  ], true)

  await expect(page.fillCharacters('input[role="combobox"]', 'Ankara', 'İl', { focusBeforeInput: true }))
    .resolves.toBeUndefined()

  expect(locate).toHaveBeenCalledOnce()
  expect(read).toHaveBeenCalledTimes(3)
  expect(command.mock.calls).toEqual([
    ['/element/first/clear', 'POST', {}],
    ['/element/first/value', 'POST', { text: 'Ankara' }],
  ])
})

test('makes one character retry when a focused iPhone value stays empty', async () => {
  const { page, command, read, locate } = fixture([], true)
  read.mockImplementation((_script, args) => {
    if (args?.[1] === true) return Promise.resolve(0)
    const retried = command.mock.calls.some(([route]) => route === '/element/second/value')
    return Promise.resolve({ matches: retried, length: retried ? 2 : 0, focused: true, connected: true })
  })

  await expect(page.fillCharacters('input', 'ab', 'İl', { focusBeforeInput: true })).resolves.toBeUndefined()

  expect(locate).toHaveBeenCalledTimes(2)
  expect(command.mock.calls).toEqual([
    ['/element/first/clear', 'POST', {}],
    ['/element/first/value', 'POST', { text: 'ab' }],
    ['/element/second/clear', 'POST', {}],
    ['/element/second/value', 'POST', { text: 'a' }],
    ['/element/second/value', 'POST', { text: 'b' }],
  ])
})

test.each([true, false])('uses one native Backspace only for a verified second copy (%s)', async selected => {
  const { page, command, read } = fixture([], true)
  const backspace = { text: '\uE003' }
  read.mockImplementation((script, args) => {
    if (args?.[1] === true) return Promise.resolve(0)
    if (script.includes('setSelectionRange')) return Promise.resolve(selected)
    const retried = command.mock.calls.some(([route]) => route === '/element/second/value')
    const corrected = command.mock.calls.some(([, , body]) =>
      typeof body === 'object' && body !== null && 'text' in body && body.text === backspace.text)
    return Promise.resolve({
      matches: corrected,
      length: corrected ? 2 : retried ? 4 : 0,
      focused: retried,
      connected: true,
    })
  })
  const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  try {
    const filled = page.fillCharacters('input', 'ab', 'Şirket', { focusBeforeInput: true })
    if (selected) await expect(filled).resolves.toBeUndefined()
    else await expect(filled).rejects.toThrow(/^WebDriver did not enter the expected input for Şirket$/u)

    expect(read).toHaveBeenCalledWith(
      expect.stringContaining('expected.repeat(2).startsWith(extra)'),
      [expect.any(Object), 'ab'],
    )
    expect(command.mock.calls).toEqual([
      ['/element/first/clear', 'POST', {}],
      ['/element/first/value', 'POST', { text: 'ab' }],
      ['/element/second/clear', 'POST', {}],
      ['/element/second/value', 'POST', { text: 'a' }],
      ['/element/second/value', 'POST', { text: 'b' }],
      ...(selected ? [['/element/second/value', 'POST', backspace]] : []),
    ])
  } finally { write.mockRestore() }
})

test.each([
  { trailing: 'abcab', selected: true, erased: true },
  { trailing: 'abcab', selected: true, erased: false },
  { trailing: 'abcax', selected: false, erased: false },
])('checks delayed iPhone input after native prefix completion ($trailing, $erased)', async ({ trailing, selected, erased }) => {
  let time = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => (time += 1500))
  const { page, command, read } = fixture([], true)
  const text = 'abc'
  const retryCommands = () => command.mock.calls.filter(([route]) => route === '/element/second/value')
  const backspace = { text: '\uE003' }
  read.mockImplementation((script, args) => {
    if (args?.[1] === true) return Promise.resolve(0)
    if (script.includes('expected.slice(0, length)')) return Promise.resolve(true)
    if (script.includes('expected.repeat(2).startsWith(extra)')) return Promise.resolve(selected)
    const sent = retryCommands()
    const complete = erased && sent.some(([, , body]) => body?.text === backspace.text)
    const length = complete ? text.length : sent.length >= 5 ? text.length + trailing.length : sent.length ? 1 : 0
    return Promise.resolve({ matches: complete, length, focused: sent.length > 0, connected: true })
  })
  const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  try {
    const fill = page.fillCharacters('input', text, 'Ad ve soyad', { focusBeforeInput: true })
    if (erased) await expect(fill).resolves.toBeUndefined()
    else await expect(fill).rejects.toThrow('WebDriver did not enter the expected input')
    expect(read).toHaveBeenCalledWith(
      expect.stringContaining('control.value.startsWith(expected)'),
      [expect.any(Object), text],
    )
    expect(retryCommands()).toEqual([
      ...[...text, ...text.slice(1)].map(character => ['/element/second/value', 'POST', { text: character }]),
      ...(selected ? [['/element/second/value', 'POST', backspace]] : []),
    ])
  } finally {
    clock.mockRestore()
    write.mockRestore()
  }
})

test.each([true, false])('finishes native iPhone text only when the partial value is the exact prefix (%s)', async prefixMatches => {
  vi.useFakeTimers()
  const { page, command, read } = fixture([], true)
  const text = 'Örnek Şirket'
  const suffix = ['\uE00D', 'Ş', 'i', 'r', 'k', 'e', 't']
  read.mockImplementation((script, args) => {
    if (args?.[1] === true) return Promise.resolve(0)
    if (script.includes('expected.slice(0, length)')) return Promise.resolve(prefixMatches)
    const retried = command.mock.calls.some(([route]) => route === '/element/second/value')
    const complete = command.mock.calls.some(([, , body]) => body?.text === '\uE00D')
    return Promise.resolve({ matches: complete, length: complete ? text.length : retried ? 5 : 0, focused: retried, connected: true })
  })
  const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  try {
    const fill = page.fillCharacters('input', text, 'Şirket', { focusBeforeInput: true })
    const outcome = prefixMatches ? expect(fill).resolves.toBeUndefined() : expect(fill).rejects.toThrow('WebDriver did not enter the expected input for Şirket')
    await vi.advanceTimersByTimeAsync(1_600)
    await outcome
    expect(read).toHaveBeenCalledWith(expect.stringContaining('control.setSelectionRange(length, length)'), [expect.any(Object), text, 5])
    expect(command.mock.calls).toEqual([
      ['/element/first/clear', 'POST', {}],
      ['/element/first/value', 'POST', { text }],
      ['/element/second/clear', 'POST', {}],
      ...[...text, ...(prefixMatches ? suffix : [])].map(character => ['/element/second/value', 'POST', { text: character }]),
    ])
    if (prefixMatches) expect(write).not.toHaveBeenCalled()
    else expect(write).toHaveBeenCalledWith(expect.not.stringContaining(text))
  } finally {
    vi.useRealTimers()
    write.mockRestore()
  }
})

test('completes the first exact iPhone street prefix with native keys', async () => {
  vi.useFakeTimers()
  const { page, command, read, locate } = fixture([], true)
  const text = 'Örnek Sokak 12'
  read.mockImplementation((script, args) => {
    if (args?.[1] === true) return Promise.resolve(0)
    if (script.includes('expected.slice(0, length)')) return Promise.resolve(true)
    const complete = command.mock.calls.at(-1)?.[2]?.text === '2'
    return Promise.resolve({ matches: complete, length: complete ? text.length : 5, focused: true, connected: true })
  })
  try {
    const result = expect(page.fillCharacters('input', text, 'Cadde', { focusBeforeInput: true })).resolves.toBeUndefined()
    await vi.advanceTimersByTimeAsync(1_600)
    await result
    expect(locate).toHaveBeenCalledOnce()
    expect(command.mock.calls).toEqual([
      ['/element/first/clear', 'POST', {}],
      ['/element/first/value', 'POST', { text }],
      ...[...text.slice(5)].map(key => ['/element/first/value', 'POST', { text: key === ' ' ? '\uE00D' : key }]),
    ])
  } finally { vi.useRealTimers() }
})

test.each([true, false])('checks that a retained iPhone value was erased before typing again (%s)', async erased => {
  const { page, command, read } = fixture([
    0, { matches: false, length: 5, focused: false, connected: true },
    5, erased, { matches: true, length: 2, focused: true, connected: true },
  ], true)
  const fill = page.fillCharacters('input', 'ab', 'Cadde', { focusBeforeInput: true })
  if (erased) await expect(fill).resolves.toBeUndefined()
  else await expect(fill).rejects.toThrow('WebDriver could not clear Cadde before retrying')
  expect(read).toHaveBeenCalledWith(
    expect.stringContaining("control.value === ''"), [expect.any(Object)],
  )
  expect(command.mock.calls).toEqual([
    ['/element/first/clear', 'POST', {}],
    ['/element/first/value', 'POST', { text: 'ab' }],
    ['/element/second/clear', 'POST', {}],
    ['/element/second/value', 'POST', { text: '\uE003' }],
    ...(erased ? [
      ['/element/second/value', 'POST', { text: 'a' }],
      ['/element/second/value', 'POST', { text: 'b' }],
    ] : []),
  ])
})

test('reports incomplete focused iPhone input without logging the typed or expected text', async () => {
  const { page, read, locate } = fixture([
    5, { matches: false, length: 4, focused: false, connected: true },
    0, { matches: false, length: 0, focused: false, connected: false },
  ], true)
  const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  try {
    await expect(page.fillCharacters('input', 'Örnek Şirket', 'Şirket', { focusBeforeInput: true }))
      .rejects.toThrow(/^WebDriver did not enter the expected input for Şirket$/u)
    expect(locate).toHaveBeenCalledTimes(2)
    expect(read).toHaveBeenCalledTimes(4)
    expect(write.mock.calls).toEqual([[
      'Incomplete iPhone text entry: ' + JSON.stringify([
        { afterClear: 5, afterTyping: 4, focused: false, connected: true, commands: 1 },
        { afterClear: 0, afterTyping: 0, focused: false, connected: false, commands: 12 },
      ]) + '\n',
    ]])
  } finally { write.mockRestore() }
})

test('fails after two incomplete attempts without reporting the field value', async () => {
  const { page, locate } = fixture(['a', 'b'])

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

const safariNullCharacter = String.raw`An unknown error occurred: A JavaScript exception occured: Invalid character: '\0'`

test.each([
  { browser: 'desktop-safari', empty: true, clear: false },
  { browser: 'desktop-safari', empty: false, clear: true },
  { browser: 'default', empty: true, clear: true },
] as const)('clears sign-in fields only when needed on $browser (empty $empty)', async ({ browser, empty, clear }) => {
  const command = vi.fn<ConstructorParameters<typeof NativePage>[0]>().mockResolvedValue(null)
  const page = new NativePage(command, browser)
  vi.spyOn(page, 'element').mockResolvedValue('/element/first')
  const read = vi.spyOn(page, 'script')
  if (browser === 'desktop-safari') read.mockResolvedValueOnce(empty)
  read.mockResolvedValueOnce('ab')
  if (!clear) command.mockImplementation(async route => {
    if (route.endsWith('/clear')) throw new Error('Empty field clear did not return a response')
    return null
  })

  await expect(page.fillSignInField('input[type="email"]', 'ab')).resolves.toBeUndefined()

  expect(command.mock.calls).toEqual([
    ...(clear ? [['/element/first/clear', 'POST', {}]] : []),
    ...(browser === 'desktop-safari' ? [['/element/first/value', 'POST', { text: 'ab' }]] : [
      ['/element/first/value', 'POST', { text: 'a' }], ['/element/first/value', 'POST', { text: 'b' }],
    ]),
  ])
  expect(read).toHaveBeenCalledTimes(browser === 'desktop-safari' ? 2 : 1)
  if (browser === 'desktop-safari') expect(read).toHaveBeenNthCalledWith(1,
    "return arguments[0].value === ''", [{ 'element-6066-11e4-a52e-4f735466cecf': 'first' }])
})

test('requires a native clear on retry after an incomplete Safari sign-in value', async () => {
  const command = vi.fn<ConstructorParameters<typeof NativePage>[0]>().mockResolvedValue(null)
  const page = new NativePage(command, 'desktop-safari')
  vi.spyOn(page, 'element').mockResolvedValueOnce('/element/first').mockResolvedValueOnce('/element/second')
  vi.spyOn(page, 'script').mockResolvedValueOnce(true).mockResolvedValueOnce('a').mockResolvedValueOnce('ab')

  await page.fillSignInField('input[type="password"]', 'ab')

  expect(command.mock.calls).toEqual([
    ['/element/first/value', 'POST', { text: 'ab' }],
    ['/element/second/clear', 'POST', {}],
    ['/element/second/value', 'POST', { text: 'a' }], ['/element/second/value', 'POST', { text: 'b' }],
  ])
})

test('stops desktop Safari sign-in when the native typing command times out', async () => {
  const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError')
  const command = vi.fn<ConstructorParameters<typeof NativePage>[0]>().mockRejectedValueOnce(timeout)
  const page = new NativePage(command, 'desktop-safari')
  const locate = vi.spyOn(page, 'element').mockResolvedValue('/element/first')
  const read = vi.spyOn(page, 'script').mockResolvedValueOnce(true)

  await expect(page.fillSignInField('input[type="email"]', 'ab')).rejects.toBe(timeout)

  expect(command).toHaveBeenCalledExactlyOnceWith('/element/first/value', 'POST', { text: 'ab' })
  expect(locate).toHaveBeenCalledTimes(1)
  expect(read).toHaveBeenCalledTimes(1)
})

test.each([true, false])('alternates native desktop Safari entry after a completed character attempt (%s)', async matches => {
  const command = vi.fn<ConstructorParameters<typeof NativePage>[0]>().mockResolvedValue(null)
  const page = new NativePage(command, 'desktop-safari')
  const locate = vi.spyOn(page, 'element').mockResolvedValueOnce('/element/first').mockResolvedValueOnce('/element/second')
  const read = vi.spyOn(page, 'script').mockResolvedValueOnce(true).mockResolvedValueOnce('a')
    .mockResolvedValueOnce(true).mockResolvedValueOnce(matches ? 'ab' : 'a')

  const attempt = page.fillCharacters('input', 'ab', 'Email', { focusBeforeInput: true })
  if (matches) await expect(attempt).resolves.toBeUndefined()
  else await expect(attempt).rejects.toThrow('WebDriver did not enter the expected input for Email')

  expect(locate).toHaveBeenCalledTimes(2)
  expect(read).toHaveBeenCalledTimes(4)
  expect(command.mock.calls).toEqual([
    ['/element/first/clear', 'POST', {}],
    ['/element/first/value', 'POST', { text: 'a' }],
    ['/element/first/value', 'POST', { text: 'b' }],
    ['/element/second/clear', 'POST', {}],
    ['/element/second/value', 'POST', { text: 'ab' }],
  ])
})

test.each([
  { outcome: 'valid value', device: undefined, first: safariNullCharacter, last: 'ab', retry: true, success: true },
  { outcome: 'incomplete value', device: undefined, first: safariNullCharacter, last: 'a', retry: true, success: false },
  { outcome: 'failed whole value', device: undefined, first: safariNullCharacter, last: undefined, retry: true, success: false },
  { outcome: 'other driver error', device: undefined, first: 'Element command failed', last: undefined, retry: false, success: false },
  { outcome: 'unanswered command', device: undefined, first: undefined, last: undefined, retry: false, success: false },
  { outcome: 'iPhone driver error', device: 'fixture-device', first: safariNullCharacter, last: undefined, retry: false, success: false },
])('uses a bounded native text fallback for $outcome', async ({ device, first, last, retry, success }) => {
  const element = (id: string) => ({ 'element-6066-11e4-a52e-4f735466cecf': id })
  const reply = (value: unknown) => Response.json({ value })
  const refusal = (message: string) => Response.json({ value: { error: 'unknown error', message } }, { status: 500 })
  const driver = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(reply({ sessionId: 'fixture', capabilities: {
      browserName: 'safari', browserVersion: '27.2', platformName: device ? 'iOS' : 'macOS',
    } }))
    .mockResolvedValueOnce(reply(element('first')))
    .mockResolvedValueOnce(reply(null))
  if (first === undefined) driver.mockRejectedValueOnce(new Error('Connection reset'))
  else driver.mockResolvedValueOnce(refusal(first))
  if (retry) {
    driver.mockResolvedValueOnce(reply(element('second'))).mockResolvedValueOnce(reply(null))
    if (last === undefined) driver.mockResolvedValueOnce(refusal(safariNullCharacter))
    else driver.mockResolvedValueOnce(reply(null)).mockResolvedValueOnce(reply(last))
  }
  driver.mockResolvedValueOnce(reply(null))
  vi.stubGlobal('fetch', driver)
  try {
    const journey = withSafari('http://127.0.0.1:6105', page => page.fillCharacters('input', 'ab', 'Email'), device)
    if (success) await expect(journey).resolves.toBeUndefined()
    else await expect(journey).rejects.toThrow(last === 'a' ? 'did not enter the expected input for Email' : first ?? 'did not return a response')
    const edits = driver.mock.calls.filter(([url]) => String(url).includes('/element/'))
      .map(([url, request]) => [String(url).split('/element/')[1], JSON.parse(String(request?.body))])
    expect(edits).toEqual([
      ['first/clear', {}], ['first/value', { text: device ? 'ab' : 'a' }],
      ...(retry ? [['second/clear', {}], ['second/value', { text: 'ab' }]] : []),
    ])
    expect(driver.mock.calls.at(-1)?.[1]?.method).toBe('DELETE')
  } finally { vi.unstubAllGlobals() }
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
  const fill = vi.spyOn(page, 'fillCharacters').mockRejectedValueOnce(error)
  const capture = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('Screenshot unavailable'))
  const output = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

  try {
    await expect(fillContact(page, new URL('https://127.0.0.1/f/demo/test'), new URL('http://127.0.0.1:8025'),
      { name: 'Test respondent', email: 'respondent@example.test' }, true,
      { recordEmailDialog: async () => {}, capture })).rejects.toBe(error)
    expect(fill).toHaveBeenCalledExactlyOnceWith('input,textarea', 'Test respondent', 'Ad ve soyad',
      { wholeTextFirst: true, focusBeforeInput: true })
    expect(capture).toHaveBeenCalledExactlyOnceWith('form-input')
    expect(output).toHaveBeenCalledWith('Could not capture iOS form diagnostics.\n')
  } finally { output.mockRestore() }
})

test('records the verification interaction and preserves a missing dialog failure', async () => {
  const { page, locate } = fixture()
  vi.spyOn(page, 'goto').mockResolvedValue(null)
  vi.spyOn(page, 'fill').mockResolvedValue(undefined)
  vi.spyOn(page, 'fillCharacters').mockResolvedValue(undefined)
  const recordEmailDialog = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const click = vi.spyOn(page, 'click').mockImplementation(async (_selector, text) => {
    if (text === 'E-postayı doğrula') expect(recordEmailDialog).toHaveBeenCalledOnce()
  })
  const error = new Error('Verification dialog is missing')
  locate.mockReset().mockRejectedValue(error)
  const capture = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)

  await expect(fillContact(page, new URL('https://127.0.0.1/f/demo/test'), new URL('http://127.0.0.1:8025'),
    { name: 'Test respondent', email: 'respondent@example.test' }, true,
    { recordEmailDialog, capture })).rejects.toBe(error)
  expect(click).toHaveBeenNthCalledWith(2, 'button,[role="button"]', 'E-postayı doğrula')
  expect(capture).toHaveBeenCalledExactlyOnceWith('email-dialog')
})

test.each([
  { experienced: true, heading: 'İş deneyimi', blocked: 'contact-next' },
  { experienced: false, heading: 'Adres ve CV', blocked: undefined },
  { experienced: false, heading: 'Adres ve CV', blocked: 'email-code' },
] as const)('uses native activation and checks the expected contact-page branch ($heading, $blocked)', async ({ experienced, heading, blocked }) => {
  const { page, locate } = fixture([true, { sent: true }], true)
  const recipient = 'respondent@example.test'
  const error = new Error('Expected page is missing')
  const capture = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const mailpit = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ messages: [{ ID: 'code', Subject: 'Form doğrulama kodunuz', To: [{ Address: recipient }] }] }))
    .mockResolvedValueOnce(Response.json({ Text: '123456' }))
  vi.spyOn(page, 'fill').mockResolvedValue(undefined)
  const fillCharacters = vi.spyOn(page, 'fillCharacters').mockImplementation(async (_selector, _text, label) => {
    if (blocked === 'email-code' && label === 'Doğrulama kodu') throw error
  })
  const tap = vi.spyOn(page, 'tap').mockResolvedValue(undefined)
  locate.mockReset().mockImplementation(async (_selector, label) => {
    if (blocked === 'contact-next' && label === heading) throw error
    return '/element/fixture'
  })
  vi.stubGlobal('fetch', mailpit)
  try {
    const journey = fillContact(page, new URL('https://127.0.0.1/f/demo/test'), new URL('http://127.0.0.1:8025'),
      { name: 'Test respondent', email: recipient }, experienced, { recordEmailDialog: async () => {}, capture })
    if (blocked) await expect(journey).rejects.toBe(error)
    else await expect(journey).resolves.toBeUndefined()
    expect(fillCharacters).toHaveBeenNthCalledWith(1, 'input,textarea', 'Test respondent', 'Ad ve soyad',
      { wholeTextFirst: true, focusBeforeInput: true })
    expect(fillCharacters).toHaveBeenNthCalledWith(2, 'input,textarea', recipient, 'E-posta adresi',
      { focusBeforeInput: true })
    expect(fillCharacters).toHaveBeenNthCalledWith(3, '[role="dialog"] input[autocomplete="one-time-code"]:not(:disabled)',
      '123456', 'Doğrulama kodu', { focusBeforeInput: true })
    if (blocked === 'email-code') {
      expect(tap).toHaveBeenLastCalledWith('[role="dialog"] button', 'Kod gönder')
    } else {
      expect(tap).toHaveBeenLastCalledWith('button,[role="button"]', 'İleri')
      expect(locate).toHaveBeenLastCalledWith('h1,h2,h3', heading)
    }
    if (blocked) expect(capture).toHaveBeenCalledExactlyOnceWith(blocked)
    else expect(capture).not.toHaveBeenCalled()
  } finally { vi.unstubAllGlobals() }
})

test('retries the desktop Safari element lookup once when the driver does not answer', async () => {
  const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError')
  const command = vi.fn<ConstructorParameters<typeof NativePage>[0]>()
    .mockRejectedValueOnce(timeout)
    .mockResolvedValueOnce({ 'element-6066-11e4-a52e-4f735466cecf': 'first' })
  const page = new NativePage(command, 'desktop-safari')
  const output = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

  try {
    await expect(page.element('input')).resolves.toBe('/element/first')
    expect(command).toHaveBeenCalledTimes(2)
    expect(output).toHaveBeenCalledExactlyOnceWith('SafariDriver did not answer the element lookup. Retrying the lookup once.\n')
  } finally { output.mockRestore() }
})

test('stops the desktop Safari element lookup when the driver does not answer twice', async () => {
  const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError')
  const command = vi.fn<ConstructorParameters<typeof NativePage>[0]>().mockRejectedValue(timeout)
  const page = new NativePage(command, 'desktop-safari')
  const output = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

  try {
    await expect(page.element('input')).rejects.toBe(timeout)
    expect(command).toHaveBeenCalledTimes(2)
  } finally { output.mockRestore() }
})

test.each(['iphone', 'default'] as const)('keeps the element lookup failure fatal for the %s input', async input => {
  const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError')
  const command = vi.fn<ConstructorParameters<typeof NativePage>[0]>().mockRejectedValue(timeout)
  const page = new NativePage(command, input)

  await expect(page.element('input')).rejects.toBe(timeout)
  expect(command).toHaveBeenCalledTimes(1)
})
