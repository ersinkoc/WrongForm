import { definePrint } from '@wrongform/plugin-sdk/client'
import type { PrintContext } from '@wrongform/plugin-sdk/client'

interface HelloPrintProps {
  readonly value: string | null
}

export default definePrint((ctx: { readonly fields: Pick<PrintContext['fields'], 'registerPrinter'> }) => {
  ctx.fields.registerPrinter<HelloPrintProps>('hello', ({ value }) => <span>{value}</span>)
})
