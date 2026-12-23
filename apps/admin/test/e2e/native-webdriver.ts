import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as pause } from 'node:timers/promises'
import { v } from '@oxog/vld'

const elementKey = 'element-6066-11e4-a52e-4f735466cecf'
const elementReference = v.object({ [elementKey]: v.string() })
const viewportPoint = v.object({ x: v.number().int(), y: v.number().int() })
const textEntryState = v.object({ matches: v.boolean(), length: v.number().int(), focused: v.boolean(), connected: v.boolean() })
const envelope = v.object({ value: v.unknown() })
const driverError = v.object({ message: v.string(), error: v.string().optional() })
const sessionInfo = v.object({
  sessionId: v.string(),
  capabilities: v.object({
    browserVersion: v.string(), browserName: v.string(),
    platformName: v.string().optional(), webSocketUrl: v.string().optional(),
  }),
})
const contexts = v.object({ contexts: v.array(v.object({ context: v.string() })) })
const bidiResponse = v.object({ id: v.number(), type: v.string(), result: v.unknown(), message: v.string().optional() })

class WebDriverCommandError extends Error {
  readonly driverCode: string | undefined
  constructor(message: string, driverCode?: string) {
    super(message)
    this.driverCode = driverCode
  }
}

async function command(origin: string, route: string, method = 'GET', body?: Readonly<Record<string, unknown>>) {
  const timeout = route === '/session' && method === 'POST' ? 60_000 : 30_000
  const response = await fetch(origin + route, {
    method, headers: { 'Content-Type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }), signal: AbortSignal.timeout(timeout),
  }).catch((cause: unknown) => {
    throw new Error(`WebDriver ${method} ${route} did not return a response`, { cause })
  })
  const { value } = envelope.parse(await response.json())
  if (!response.ok) {
    const failure = driverError.safeParse(value)
    const detail = failure.success ? failure.data : undefined
    throw new WebDriverCommandError(`WebDriver ${method} ${route} failed: ${detail?.message ?? response.status}`, detail?.error)
  }
  return value
}

async function setViewport(endpoint: string, width: number, height: number) {
  const url = new URL(endpoint)
  if (url.protocol !== 'ws:' || url.hostname !== '127.0.0.1') throw new Error('Expected a loopback WebDriver socket')
  const socket = new WebSocket(url)
  try {
    await once(socket, 'open', { signal: AbortSignal.timeout(8_000) })
    async function send(id: number, method: string, params: Readonly<Record<string, unknown>>) {
      const received = once(socket, 'message', { signal: AbortSignal.timeout(8_000) })
      socket.send(JSON.stringify({ id, method, params }))
      const [event]: unknown[] = await received
      if (!(event instanceof MessageEvent) || typeof event.data !== 'string') throw new Error('Expected a BiDi message')
      const message = bidiResponse.parse(JSON.parse(event.data))
      if (message.id !== id || message.type !== 'success') throw new Error(message.message ?? `Unexpected BiDi response to ${method}`)
      return message.result
    }
    const [tab] = contexts.parse(await send(1, 'browsingContext.getTree', { maxDepth: 0 })).contexts
    if (!tab) throw new Error('Firefox session did not expose a tab')
    await send(2, 'browsingContext.setViewport', { context: tab.context, viewport: { width, height } })
  } finally { socket.close() }
}

export async function withNativeDriver<T>(executable: string, work: (origin: string) => Promise<T>) {
  const driver = spawn(executable, ['--host', '127.0.0.1', '--port', '0'], { stdio: ['ignore', 'pipe', 'inherit'] })
  const closed = once(driver, 'close')
  try {
    const origin = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('WebDriver did not start')), 10_000)
      let output = ''
      driver.stdout.on('data', chunk => {
        output = (output + String(chunk)).slice(-1024)
        const listening = output.match(/Listening on (127\.0\.0\.1:\d+)/u)?.[1]
        if (listening) {
          clearTimeout(timeout)
          resolve('http://' + listening)
        }
      })
      void closed.then(() => {
        clearTimeout(timeout)
        reject(new Error('WebDriver exited during startup'))
      }, reject)
    })
    return await work(origin)
  } finally {
    driver.kill()
    await closed
  }
}

export async function withFirefox<T>(origin: string, binary: string, size: { width: number; height: number },
  work: (page: NativePage, version: string) => Promise<T>, language = 'en-US') {
  return withSession(origin, {
    browserName: 'firefox', acceptInsecureCerts: true, webSocketUrl: true,
    'moz:firefoxOptions': { binary, args: ['-headless'], prefs: { 'intl.accept_languages': language } },
  }, async (page, capabilities) => {
    if (!capabilities.webSocketUrl) throw new Error('Firefox did not provide a BiDi endpoint')
    await setViewport(capabilities.webSocketUrl, size.width, size.height)
    return work(page, capabilities.browserVersion)
  })
}

export async function withSafari<T>(origin: string, work: (page: NativePage, version: string) => Promise<T>, deviceId?: string,
  reopen?: () => void) {
  const simulator = deviceId ? {
    platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceUDID': deviceId,
    'safari:platformVersion': '16.0',
  } : {}
  return withSession(origin, { browserName: 'safari', acceptInsecureCerts: !deviceId, ...simulator }, (page, capabilities) => {
    if (capabilities.browserName.toLowerCase() !== 'safari') throw new Error('Expected native Safari')
    if (deviceId && capabilities.platformName?.toLowerCase() !== 'ios') throw new Error('Expected an iOS Safari session')
    process.stdout.write(`Opened native Safari ${capabilities.browserVersion} on ${capabilities.platformName ?? 'macOS'}.\n`)
    return work(page, capabilities.browserVersion)
  }, Boolean(deviceId), deviceId ? reopen : undefined)
}

function isSafariAttachTimeout(error: unknown) {
  return error instanceof WebDriverCommandError && error.driverCode === 'session not created' &&
    error.message.includes('timed out') && error.message.includes('waiting for its RWIApplication to appear')
}

function isMissingResponse(error: unknown) {
  if (error instanceof Error && error.message.includes('did not return a response')) return true
  return error instanceof DOMException && error.name === 'TimeoutError'
}

function iPhoneHealthUrl(startupPage: string) {
  const url = new URL(startupPage)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.pathname !== '/healthz' ||
    url.username || url.password || url.search || url.hash) throw new Error('Expected the iPhone loopback health page')
  return url
}

export async function openIPhoneHealthPage(page: NativePage, startupPage: string) {
  const url = iPhoneHealthUrl(startupPage)
  await page.goto(url)
  const healthy = await page.script(`
    if (location.href !== arguments[0]) return false
    try { return JSON.parse(document.body?.textContent ?? '').status === 'ok' }
    catch { return false }
  `, [url.href])
  if (healthy !== true) throw new Error('iPhone Safari did not load the expected health page')
  process.stdout.write('Loaded the loopback health page in iPhone Safari.\n')
}

function simulatorFailure(error: unknown): { readonly status: number; readonly output: string } | undefined {
  if (!(error instanceof Error) || !('status' in error) || typeof error.status !== 'number' || error.status === 0 ||
    !('stderr' in error) || (typeof error.stderr !== 'string' && !Buffer.isBuffer(error.stderr))) return undefined
  return { status: error.status, output: error.stderr.toString().trim() }
}

export function reopenIPhoneSafari(deviceId: string, startupPage: string, {
  keepRunning = false,
  run = (args, timeout) => {
    execFileSync('xcrun', args, { timeout, stdio: 'pipe', env: { ...process.env, LC_ALL: 'C' } })
  },
}: { readonly keepRunning?: boolean; readonly run?: (args: readonly string[], timeout: number) => void } = {}) {
  const url = iPhoneHealthUrl(startupPage)
  const timeout = 60_000
  const open = ['simctl', 'openurl', deviceId, url.href]
  if (keepRunning) {
    try {
      run(open, timeout)
      process.stdout.write('Asked the running MobileSafari to open the loopback health page.\n')
    } catch (error) {
      const failure = simulatorFailure(error)
      const detail = failure ? `status ${failure.status}: ${failure.output}` : error instanceof Error ? error.message : String(error)
      process.stderr.write(`Could not warm the running MobileSafari before the final session request: ${detail}\n`)
    }
    return
  }
  process.stdout.write('Relaunching MobileSafari on the test simulator.\n')
  run(['simctl', 'launch', '--terminate-running-process', deviceId, 'com.apple.mobilesafari'], timeout)
  process.stdout.write('Opening the health page in restarted MobileSafari.\n')
  try { run(open, timeout) }
  catch (error) {
    const failure = simulatorFailure(error)
    if (!failure || !failure.output.includes('(domain=NSPOSIXErrorDomain, code=60)')) throw error
    process.stderr.write('Retrying the restarted MobileSafari health page after NSPOSIXErrorDomain code 60.\n')
    run(open, timeout)
  }
}

async function openSession(origin: string, alwaysMatch: Readonly<Record<string, unknown>>, reopen?: () => void) {
  const request = { capabilities: { alwaysMatch } }
  const open = () => command(origin, '/session', 'POST', request)
  try { return await open() }
  catch (error) {
    if (alwaysMatch.browserName !== 'safari' || !isSafariAttachTimeout(error)) throw error
  }
  process.stderr.write('SafariDriver timed out before creating a session. Retrying session creation once.\n')
  try { return await open() }
  catch (error) {
    if (!reopen || !isSafariAttachTimeout(error)) throw error
    process.stderr.write('SafariDriver timed out again. Preparing MobileSafari before the final session request.\n')
    try { reopen() }
    catch {
      process.stderr.write('Could not reopen the iPhone fixture.\n')
      throw error
    }
  }
  return open()
}

async function withSession<T>(origin: string, alwaysMatch: Readonly<Record<string, unknown>>,
  work: (page: NativePage, capabilities: v.infer<typeof sessionInfo>['capabilities']) => Promise<T>, iphone = false, reopen?: () => void) {
  const session = sessionInfo.parse(await openSession(origin, alwaysMatch, reopen))
  const path = '/session/' + encodeURIComponent(session.sessionId)
  let result: T
  let cleanupFailure: { error: unknown } | undefined
  try {
    const desktop = session.capabilities.browserName.toLowerCase() === 'safari' ? 'desktop-safari' : 'default'
    const page = new NativePage((route, method, body) => command(origin, path + route, method, body), iphone ? 'iphone' : desktop)
    result = await work(page, session.capabilities)
  } finally {
    try { await command(origin, path, 'DELETE') }
    catch (error) { cleanupFailure = { error } }
  }
  if (cleanupFailure) throw cleanupFailure.error
  return result
}

type SessionCommand = (route: string, method?: string, body?: Readonly<Record<string, unknown>>) => Promise<unknown>
type NativeInput = 'default' | 'desktop-safari' | 'iphone'

function referenceFor(target: string) {
  return { [elementKey]: decodeURIComponent(target.slice('/element/'.length)) }
}

export class NativePage {
  private readonly request: SessionCommand
  private readonly input: NativeInput
  private touchUnavailable = false
  constructor(request: SessionCommand, input: NativeInput = 'default') {
    this.request = request
    this.input = input
  }

  goto(url: URL) { return this.request('/url', 'POST', { url: url.href }) }
  refresh() { return this.request('/refresh', 'POST', {}) }
  script(script: string, args: readonly unknown[] = []) { return this.request('/execute/sync', 'POST', { script, args }) }
  cookie(name: string) { return this.request('/cookie/' + encodeURIComponent(name)) }

  async screenshot() {
    return Buffer.from(v.string().parse(await this.request('/screenshot')), 'base64')
  }

  async click(selector: string, text?: string) {
    const target = await this.element(`:is(${selector}):not(:disabled):not([aria-disabled="true"])`, text)
    await this.request(target + '/click', 'POST', {})
  }

  async tap(selector: string, text?: string) {
    if (this.input !== 'iphone') {
      await this.click(selector, text)
      return
    }
    const target = await this.element(`:is(${selector}):not(:disabled):not([aria-disabled="true"])`, text)
    const element = referenceFor(target)
    if (!this.touchUnavailable) {
      if (await this.sendTouch(element, text ?? selector)) return
      this.touchUnavailable = true
      process.stderr.write('SafariDriver does not implement touch actions on this iPhone. Using native keyboard activation.\n')
    }
    const focused = await this.script(`
      const target = arguments[0]
      const control = target instanceof HTMLLabelElement ? target.control : target
      if (!(control instanceof HTMLButtonElement) || control.disabled || control.getAttribute('aria-disabled') === 'true') return null
      control.focus()
      return document.activeElement === control ? control : null
    `, [element])
    if (focused === null) throw new Error(`WebDriver could not focus ${text ?? selector} for keyboard activation`)
    const id = encodeURIComponent(elementReference.parse(focused)[elementKey])
    await this.request(`/element/${id}/value`, 'POST', { text: '\uE00D' })
  }

  private async sendTouch(element: ReturnType<typeof referenceFor>, label: string) {
    let point: unknown = null
    for (let attempt = 0; attempt < 10 && point === null; attempt++) {
      if (attempt > 0) await pause(100)
      point = await this.script(`
        const element = arguments[0]
        element.scrollIntoView({ block: 'center', inline: 'nearest' })
        const rect = element.getBoundingClientRect()
        const left = Math.max(0, rect.left)
        const right = Math.min(document.documentElement.clientWidth, rect.right)
        const top = Math.max(0, rect.top)
        const bottom = Math.min(document.documentElement.clientHeight, rect.bottom)
        if (right <= left || bottom <= top) return null
        const x = Math.floor((left + right) / 2)
        const y = Math.floor((top + bottom) / 2)
        return element.contains(document.elementFromPoint(x, y)) ? { x, y } : null
      `, [element])
    }
    if (point === null) throw new Error(`WebDriver could not tap ${label}`)
    const { x, y } = viewportPoint.parse(point)
    try {
      await this.request('/actions', 'POST', { actions: [{
        type: 'pointer', id: 'finger', parameters: { pointerType: 'touch' }, actions: [
          { type: 'pointerMove', origin: 'viewport', duration: 0, x, y },
          { type: 'pointerDown', button: 0 },
          { type: 'pause', duration: 50 },
          { type: 'pointerUp', button: 0 },
        ],
      }] })
      return true
    } catch (error) {
      if (!(error instanceof WebDriverCommandError) || error.driverCode !== 'not implemented') throw error
      return false
    }
  }

  async fill(selector: string, text: string, label?: string) {
    if (this.input === 'iphone') {
      return this.fillCharacters(selector, text, label, { focusBeforeInput: true })
    }
    const target = await this.element(selector, label, Boolean(label))
    await this.request(target + '/clear', 'POST', {})
    await this.request(target + '/value', 'POST', { text })
  }

  async chooseCombobox(label: string, option: string) {
    const combobox = 'input[role="combobox"]'
    if (this.input !== 'iphone') {
      await this.fill(combobox, option, label)
      await this.click('[role="option"]', option)
      return
    }
    const editable = `${combobox}:enabled:not([readonly])`
    await this.fillCharacters(editable, option, label, { focusBeforeInput: true })
    const open = await this.element(`${editable}[aria-expanded="true"]`, label, true)
    await this.request(open + '/value', 'POST', { text: '\uE015' })
    const active = await this.script(`
      const input = arguments[0]
      const list = document.getElementById(input.getAttribute('aria-controls') ?? '')
      const option = document.getElementById(input.getAttribute('aria-activedescendant') ?? '')
      if (document.activeElement !== input || !option || !list?.contains(option) ||
        option.getAttribute('role') !== 'option' || option.getAttribute('aria-disabled') === 'true') return null
      return option.textContent.trim()
    `, [referenceFor(open)])
    if (active !== option) throw new Error(`WebDriver did not activate the expected option for ${label}`)
    await this.request(open + '/value', 'POST', { text: '\uE007' })
    const committed = await this.element(`${editable}[aria-expanded="false"]`, label, true)
    if (await this.script('return arguments[0].value', [referenceFor(committed)]) !== option) {
      throw new Error(`WebDriver did not commit the option for ${label}`)
    }
  }

  fillSignInField(selector: string, text: string) {
    return this.fillCharacters(selector, text, undefined, {
      clearOnlyIfPopulated: true,
      wholeTextFirst: this.input !== 'default',
    })
  }

  async fillCharacters(selector: string, text: string, label?: string,
    { wholeTextFirst = this.input === 'iphone', focusBeforeInput = false, clearOnlyIfPopulated = false }: {
      readonly wholeTextFirst?: boolean; readonly focusBeforeInput?: boolean; readonly clearOnlyIfPopulated?: boolean;
    } = {}) {
    const observed: { afterClear: number; afterTyping: number; focused: boolean; connected: boolean; commands: number }[] = []
    for (let attempt = 0; attempt < 2; attempt++) {
      const target = await this.element(selector, label, Boolean(label))
      const element = referenceFor(target)
      const readBeforeClear = clearOnlyIfPopulated && this.input === 'desktop-safari' && attempt === 0
      const empty = readBeforeClear && await this.script("return arguments[0].value === ''", [element]) === true
      if (!empty) {
        try {
          await this.request(target + '/clear', 'POST', {})
        } catch (error) {
          if (this.input !== 'iphone' || !focusBeforeInput || !isMissingResponse(error)) throw error
          process.stderr.write('SafariDriver did not answer the clear command for the iPhone field. The native selection replaces the existing text.\n')
        }
      }
      let afterClear: number | undefined
      if (focusBeforeInput) {
        const prepared = await this.script(`
          const [control, selectRemainingText] = arguments
          control.focus()
          if (document.activeElement !== control) return false
          if (!selectRemainingText) return true
          if (control.value) {
            control.select()
            // Email and number inputs report a null selection. A retry verifies the cleared value instead.
            if (control.selectionStart !== null &&
              (control.selectionStart !== 0 || control.selectionEnd !== control.value.length)) return 'selection failed'
          }
          return control.value.length
        `, this.input === 'iphone' ? [element, true] : [element])
        if (prepared === 'selection failed') throw new Error(`WebDriver could not select existing input for ${label ?? selector}`)
        if (typeof prepared === 'number' && this.input === 'iphone') afterClear = prepared
        else if (prepared !== true) throw new Error(`WebDriver could not focus ${label ?? selector}`)
      }
      if (attempt === 1 && afterClear) {
        await this.request(target + '/value', 'POST', { text: '\uE003' })
        const cleared = await this.script(`
          const [control] = arguments
          return control.isConnected && document.activeElement === control && control.value === ''
        `, [element])
        if (cleared !== true) throw new Error(`WebDriver could not clear ${label ?? selector} before retrying`)
      }
      const wholeText = attempt === 0 ? wholeTextFirst : this.input === 'desktop-safari' && !wholeTextFirst
      const entries = wholeText && text.length > 0 ? [text] : [...text]
      try {
        for (const entry of entries) await this.request(target + '/value', 'POST', { text: entry })
      } catch (error) {
        if (attempt !== 0 || wholeText || this.input !== 'desktop-safari' || !(error instanceof WebDriverCommandError) ||
          error.driverCode !== 'unknown error' || !error.message.includes(String.raw`Invalid character: '\0'`)) throw error
        continue
      }
      if (afterClear === undefined) {
        if (await this.script('return arguments[0].value', [element]) === text) return
        continue
      }
      const readState = async () => textEntryState.parse(await this.script(`
        const [control, expected] = arguments
        return { matches: control.value === expected, length: control.value.length,
          focused: document.activeElement === control, connected: control.isConnected }
      `, [element, text]))
      const waitForValue = async () => {
        const deadline = performance.now() + 1500
        let state = await readState()
        while (!state.matches && state.focused && state.connected) {
          const remaining = deadline - performance.now()
          if (remaining <= 0) break
          await pause(Math.min(remaining, 200))
          state = await readState()
        }
        return state
      }
      let state = await waitForValue()
      let commands = entries.length
      if (state.focused && state.connected && state.length > 0 && state.length < text.length) {
        const missing = [...text.slice(state.length)]
        if (missing.length <= 32 && await this.script(`
          const [control, expected, length] = arguments
          if (!control.isConnected || document.activeElement !== control ||
            control.value !== expected.slice(0, length) || control.selectionStart === null) return false
          control.setSelectionRange(length, length)
          return control.selectionStart === length && control.selectionEnd === length
        `, [element, text, state.length]) === true) {
          for (const character of missing) {
            await this.request(target + '/value', 'POST', { text: character === ' ' ? '\uE00D' : character })
          }
          commands += missing.length
          state = await waitForValue()
        }
      }
      if (attempt === 1 && text.length > 0 && state.length > text.length && state.focused && state.connected) {
        const selected = await this.script(`
          const [control, expected] = arguments
          if (!control.isConnected || document.activeElement !== control ||
            control.selectionStart === null || !control.value.startsWith(expected)) return false
          const extra = control.value.slice(expected.length)
          if (!extra || !expected.repeat(2).startsWith(extra)) return false
          control.setSelectionRange(expected.length, control.value.length)
          return control.selectionStart === expected.length && control.selectionEnd === control.value.length
        `, [element, text])
        if (selected === true) {
          await this.request(target + '/value', 'POST', { text: '\uE003' })
          commands++
          state = await waitForValue()
        }
      }
      if (state.matches) return
      observed.push({ afterClear, afterTyping: state.length, focused: state.focused, connected: state.connected, commands })
    }
    if (observed.length > 0) process.stderr.write(`Incomplete iPhone text entry: ${JSON.stringify(observed)}\n`)
    throw new Error(`WebDriver did not enter the expected input for ${label ?? selector}`)
  }

  async replaceText(selector: string, text: string, label: string) {
    const target = await this.element(selector, label, true)
    await this.script('arguments[0].focus(); arguments[0].select()', [referenceFor(target)])
    await this.request(target + '/value', 'POST', { text })
  }

  async upload(selector: string, path: string) {
    const target = await this.element(selector, undefined, false, false)
    await this.request(target + '/value', 'POST', { text: path })
  }

  async value(selector: string, label: string) {
    const target = await this.element(selector, label, true)
    return this.request(target + '/property/value')
  }

  async element(selector: string, text?: string, labelled = false, visible = true) {
    const deadline = Date.now() + 20_000
    let retried = false
    for (;;) {
      try {
        const value = await this.script(`
          const [selector, text, labelled, visible] = arguments
          const tidy = value => (value ?? '').replace(/\\s+/g, ' ').trim()
          return [...document.querySelectorAll(selector)].find(element => {
            if (visible && (!element.getClientRects().length || getComputedStyle(element).visibility === 'hidden')) return false
            if (text === null) return true
            const label = tidy(element.getAttribute('aria-label'))
            const content = tidy(element.textContent)
            if (!labelled) return label === text || content === text
            const labelledBy = (element.getAttribute('aria-labelledby') ?? '').split(/\\s+/)
              .flatMap(id => document.getElementById(id)?.textContent ?? [])
            return [label, ...labelledBy, ...[...(element.labels ?? [])].map(item => item.textContent)]
              .map(tidy).some(name => name === text || name === text + ' *')
          }) ?? null
        `, [selector, text ?? null, labelled, visible])
        if (value) return '/element/' + encodeURIComponent(elementReference.parse(value)[elementKey])
        await pause(120)
        if (Date.now() >= deadline) break
      } catch (error) {
        if (this.input !== 'desktop-safari' || retried || !isMissingResponse(error)) throw error
        retried = true
        process.stderr.write('SafariDriver did not answer the element lookup. Retrying the lookup once.\n')
      }
    }
    throw new Error(`WebDriver did not find ${selector}${text ? ' named ' + text : ''}`)
  }
}
