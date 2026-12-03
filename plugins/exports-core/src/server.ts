import { defineServer } from '@wrongform/plugin-sdk'
import { csv } from './csv.js'
import { json } from './json.js'
import { createXlsxFormat } from './xlsx.js'
import { createZipFormat } from './zip.js'

export default defineServer(ctx => {
  ctx.exports.register(csv)
  ctx.exports.register(json)
  ctx.exports.register(createZipFormat(ctx.exports.deflateRaw))
  ctx.exports.register(createXlsxFormat(ctx.exports.deflateRaw))
})
