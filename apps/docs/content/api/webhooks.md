# Receive new responses with webhooks

With the `webhooks:manage` permission, send this body to `POST /api/v1/webhooks` to subscribe to new responses for a single form. Reuse the same `Idempotency-Key` if you retry the creation request.

```ts
import type { OpenApiOperations } from './wrongform-api.js'

type Create = OpenApiOperations['createTenantWebhook']
const webhook: Create['requestBody']['content']['application/json'] = {
  name: 'New applications',
  url: 'https://receiver.example.com/wrongform',
  events: ['submission.created'],
  formIds: ['frm_<form-id>'],
}
type Created = Create['responses'][201]['content']['application/json']
```

The creation response contains the `webhook`, its signing `secret`, and an `ETag` header. Store the signing secret in the receiver’s private configuration. When the receiver is ready, send `{ "status": "active" }` to `PATCH /api/v1/webhooks/{id}`, with the current ETag in the `If-Match` header.

Verify the signature against the raw request body before decoding JSON. Record the signed event ID in durable storage so retries cannot start the same work twice. Return a 2xx response for an event you have already accepted. WrongForm waits up to 10 seconds for the receiver.

The example uses `@wrongform/sdk`, which is [not on npm yet](./sdk.md). Without it, verify the two headers yourself:

- `WF-Timestamp` is the Unix time in seconds. Reject a request that is more than five minutes away from your clock.
- `WF-Signature` is `v1=` followed by the hexadecimal HMAC-SHA256 of `<WF-Timestamp>.<raw body>`, with the signing secret as the key. Compare it in constant time.

```ts
import { v } from '@oxog/vld'
import { verifyWebhook } from '@wrongform/sdk'

const submissionCreated = v.object({
  id: v.string().min(1),
  type: v.literal('submission.created'),
  subject: v.object({ type: v.literal('submission'), id: v.string().min(1) }),
  data: v.object({ formId: v.string().min(1) }),
})

export async function receive(
  request: Request,
  secret: string,
  enqueueOnce: (event: v.infer<typeof submissionCreated>) => Promise<void>,
): Promise<Response> {
  const bytes = new Uint8Array(await request.arrayBuffer())
  if (!await verifyWebhook(bytes, request.headers, secret)) {
    return new Response(null, { status: 401 })
  }
  let body: unknown
  try {
    body = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return new Response(null, { status: 400 })
  }
  const parsed = submissionCreated.safeParse(body)
  if (!parsed.success) return new Response(null, { status: 422 })
  await enqueueOnce(parsed.data)
  return new Response(null, { status: 204 })
}
```

Implement `enqueueOnce` with a durable uniqueness constraint on `event.id`. Review delivery attempts in the admin console or through `GET /api/v1/webhooks/{id}/deliveries`. [OpenAPI type generation](./openapi.md)
