import { cp } from 'node:fs/promises'

await cp(new URL('../src/services/notify/templates/', import.meta.url), new URL('../dist/templates/', import.meta.url), { recursive: true })
