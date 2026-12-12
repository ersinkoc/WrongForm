import { expect, test, vi } from 'vitest'
import { NativePage } from './native-webdriver.js'

function fixture(...values: string[]) {
  const command = vi.fn<ConstructorParameters<typeof NativePage>[0]>().mockResolvedValue(null)
  const page = new NativePage(command)
  const locate = vi.spyOn(page, 'element').mockResolvedValueOnce('/element/first').mockResolvedValueOnce('/element/second')
  const read = vi.spyOn(page, 'script')
  for (const value of values) read.mockResolvedValueOnce(value)
  return { page, command, locate, read }
}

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
