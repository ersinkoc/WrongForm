import { renderCheckoutReturn } from '../../http/runtime-html.js'
import type { HttpRoute } from '../../http/route.js'

export const checkoutReturnPath = '/payments/checkout/return'

export const respondentCheckoutReturnRoute: HttpRoute = {
  path: checkoutReturnPath, method: 'get', operationId: 'returnFromRespondentCheckout',
  summary: 'Return to the original form tab after visiting checkout',
  responses: { 200: { description: 'Instructions for returning to the form' } },
  handler: renderCheckoutReturn,
}
