import { expect, test, vi } from 'vitest'
import './browser.js'

test('accepts only current form messages and renders the embed title as text', () => {
  const component = document.createElement('wrongform-form')
  const origin = 'https://forms.example.test'
  const title = 'Feedback <strong>this month</strong>'
  component.setAttribute('mode', 'popup')
  component.setAttribute('src', origin + '/f/fixture/feedback')
  component.setAttribute('title', title)
  const onSubmitted = vi.fn()
  component.addEventListener('wf:submitted', onSubmitted)
  document.body.append(component)
  const dispatch = (source: Window, sender: string, data: unknown) => {
    window.dispatchEvent(new MessageEvent('message', { source, origin: sender, data }))
  }
  const currentFrame = () => component.shadowRoot?.querySelector('iframe')?.contentWindow ?? expect.unreachable('Expected the embed window')

  try {
    const heading = component.shadowRoot?.querySelector('h2')
    expect(heading?.textContent).toBe(title)
    expect(heading?.children).toHaveLength(0)
    const first = currentFrame()
    const receipt = { type: 'wf:submitted', submissionId: 'sub_' + '0'.repeat(26), number: 12 }
    dispatch(window, origin, receipt)
    dispatch(first, 'https://other.example.test', receipt)
    dispatch(first, origin, { ...receipt, number: '12' })
    dispatch(first, origin, { ...receipt, unexpected: true })
    expect(onSubmitted).not.toHaveBeenCalled()

    dispatch(first, origin, receipt)
    dispatch(first, origin, receipt)
    expect(onSubmitted).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ detail: { submissionId: receipt.submissionId, number: 12 } }))

    component.setAttribute('src', origin + '/f/fixture/replacement')
    dispatch(first, origin, { ...receipt, submissionId: 'sub_' + '1'.repeat(26) })
    expect(onSubmitted).toHaveBeenCalledTimes(1)
    dispatch(currentFrame(), origin, receipt)
    expect(onSubmitted).toHaveBeenCalledTimes(2)
  } finally { component.remove() }
})
