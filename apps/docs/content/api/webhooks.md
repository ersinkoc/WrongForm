# Yanıt webhook’larını al

`webhooks:manage` izniyle bir webhook oluştur. Aşağıdaki gövde `POST /api/v1/webhooks` için bir formun yeni yanıt olaylarını seçer. Aynı oluşturma isteği tekrarlandığında aynı `Idempotency-Key` değerini kullan.

```ts
import type { OpenApiOperations } from './wrongform-api.js'

type Create = OpenApiOperations['createTenantWebhook']
const webhook: Create['requestBody']['content']['application/json'] = {
  name: 'Yeni başvurular',
  url: 'https://receiver.example.com/wrongform',
  events: ['submission.created'],
  formIds: ['frm_<form kimliği>'],
}
type Created = Create['responses'][201]['content']['application/json']
```

İlk yanıt `webhook`, imza anahtarı `secret` ve `ETag` başlığı taşır. İmza anahtarını alıcının gizli yapılandırmasına kaydet. Alıcı hazır olduğunda `PATCH /api/v1/webhooks/{id}` ile `{ "status": "active" }` gönder ve `If-Match` başlığında güncel `ETag` değerini kullan.

Alıcı ham gövdeyi `verifyWebhook` ile doğrular ve imzalanan olay kimliğine göre kalıcı olarak tekilleştirir. Tekrarlanan teslim için de 2xx döndürür. Teslim zaman aşımı 10 saniyedir.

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

`enqueueOnce` aynı `event.id` için ikinci bir işlem başlatmadan tamamlanır. Teslim durumlarını yönetim panelinden veya `GET /api/v1/webhooks/{id}/deliveries` üzerinden takip edebilirsin. [Tip üretme kılavuzu](./openapi.md)
