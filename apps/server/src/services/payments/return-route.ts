import { renderCheckoutReturn } from '../../http/runtime-html.js'
import type { HttpRoute } from '../../http/route.js'

export const checkoutReturnPath = '/payments/checkout/return'

export const respondentCheckoutReturnRoute: HttpRoute = {
  path: checkoutReturnPath, method: 'get', operationId: 'returnFromRespondentCheckout',
  summary: 'Return to the original form tab after visiting checkout',
  responses: { 200: { description: 'Instructions for returning to the form' } },
  handler: renderCheckoutReturn,
}

export const postRespondentCheckoutReturnRoute: HttpRoute = {
  path: checkoutReturnPath, method: 'post', operationId: 'returnFromHostedCheckoutPost',
  summary: 'Redirect a browser checkout return to the form instructions',
  responses: { 303: { description: 'Redirect to the checkout return page' } },
  handler: () => new Response(null, { status: 303, headers: {
    Location: checkoutReturnPath, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
  } }),
}
