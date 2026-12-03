import { copyFile } from 'node:fs/promises'

await copyFile(new URL(import.meta.resolve('@wrongform/embed/browser.js')), new URL('../dist/embed-browser.js', import.meta.url))
