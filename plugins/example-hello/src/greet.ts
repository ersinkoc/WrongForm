import { defineFunction } from '@wrongform/plugin-sdk/client'

export function greeting(name: string): string {
  return `Hello, ${name}!`
}

export const helloGreet = defineFunction({
  name: 'hello.greet',
  signature: { params: [{ type: 'string' }], returns: 'string' },
  impl: ([name]) => typeof name === 'string' ? greeting(name) : null,
})
