import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'

export default defineServer(ctx => {
  const { transport } = ctx.pdfRenderers
  if (!transport) return
  ctx.pdfRenderers.register({
    name: 'chromium', configSchema: v.strictObject({}),
    render: (input, _config, signal) => transport.render(input, signal),
    rasterize: (pdf, options, _config, signal) => transport.rasterize(pdf, options, signal),
  })
})
