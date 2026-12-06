import { copyFile, mkdir } from 'node:fs/promises'

const target = new URL('../dist/assets/', import.meta.url)
await mkdir(target, { recursive: true })
await copyFile(new URL('../../../assets/icc/sRGB.icc', import.meta.url), new URL('sRGB.icc', target))
