export const arithmeticScript = 'export default function (args, ctx) { return { total: ctx.round(args.price * args.units, 2), stay: ctx.dateDiff(args.start, args.end), locale: ctx.locale } }'
export const arithmeticInput = { source: arithmeticScript, locale: 'tr-TR',
  inputJson: '{"price":1.235,"units":2,"start":"2026-03-28","end":"2026-03-30"}' }
export const arithmeticResult = { ok: true, outputJson: '{"total":2.47,"stay":2,"locale":"tr-TR"}' }
