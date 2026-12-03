# Tenant API istemcisi

Formları sunucu tarafında listelemek için kurulum adresini ve kuruluşta oluşturduğun API anahtarını kullan. Aşağıdaki örnek için `forms:read`, `submissions:read` ve `submissions:edit` izinleri gerekir.

```ts
import { createWrongformClient, paginate } from '@wrongform/sdk'

const apiKey = process.env.WRONGFORM_API_KEY
if (!apiKey) throw new Error('Missing WrongForm API key')

const client = createWrongformClient({ baseUrl: 'https://forms.example.com', apiKey })
for await (const form of paginate(cursor => client.forms(cursor))) {
  process.stdout.write(`${form.id} ${form.title}\n`)
}

const formId = 'frm_<seçilen formun kimliği>'
const newResponses = await client.submissions(formId, {
  filter: { field: 'status', op: 'eq', value: 'new' },
  limit: 20,
})
process.stdout.write(`${newResponses.items.length} yanıt\n`)

const submissionId = 'sub_<seçilen yanıtın kimliği>'
await client.updateSubmissions({
  formId,
  ids: [submissionId],
  action: 'setStatus',
  params: { status: 'in_review' },
})
```

`WrongformApiError`, HTTP durumunu, hata kodunu ve varsa sunucunun istek kimliğini verir. `paginate` ilk sayfadan başlar ve sunucudan gelen cursor ile sonraki sayfaları okur. Sonraki sayfa gerekmiyorsa döngüden çık.

Kurulumun HTTP sözleşmesinden TypeScript tipleri üretmek için [OpenAPI kılavuzuna](./openapi.md) bak.

## Seçilen görünümü sil ve yanıtı gizle

Seçilen kayıtları `savedView` ve `submissionRevision` ile yükle. Kullanıcıya güncel kaydı göster ve açık onaydan sonra okuduğun `etag` değerini kullan. Sunucu `409 conflict.stale` döndürürse güncel kaydı tekrar göster ve yeniden onay al.

```ts
import type { WrongformClient } from '@wrongform/sdk'

async function deleteConfirmedView(client: WrongformClient, formId: string, viewId: string, etag: string) {
  await client.deleteSavedView(formId, viewId, etag)
}

async function hideConfirmedResponse(client: WrongformClient, submissionId: string, etag: string) {
  await client.hideSubmission(submissionId, etag)
}
```

Kişisel görünümü yalnız sahibi silebilir. Paylaşılan görünümü silmek için formun çalışma alanında `submissions:read` ve `submissions:edit` gerekir. Yanıtı okuyup gizlemek için `submissions:read` ve `submissions:delete` kullanılır. Görünüm kaydı kalıcı silinir. Gizlenen yanıtın cevapları, ekleri ve geçmişi saklanır.
