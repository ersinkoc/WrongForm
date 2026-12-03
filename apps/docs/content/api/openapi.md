# Kurulumun API tiplerini üret

WrongForm kaynak çalışma alanında, hedef kurulumun OpenAPI belgesinden TypeScript deklarasyonunu üret.

```sh
curl -fsS http://127.0.0.1:4187/api/v1/openapi.json -o wrongform.openapi.json
pnpm sdk:types wrongform.openapi.json wrongform-api.d.ts
```

Aynı belge aynı çıktıyı üretir. `OpenApiOperations` ile işlem kimliğini, `OpenApiPaths` ile metot ve yolu, `OpenApiComponents` ile ortak şemayı seçebilirsin. `responses` içinde HTTP durumuna ve medya türüne göre yanıt tipi bulunur.

```ts
import type { OpenApiOperations, OpenApiPaths } from './wrongform-api.js'

type Forms = OpenApiPaths['/api/v1/forms']['get']
type Responses = OpenApiOperations['listFormSubmissions']
type Update = OpenApiOperations['updateSubmissionsInBulk']

const forms: Forms['parameters']['query'] = { status: 'published', limit: '20' }
const pending: Responses['parameters']['query'] = {
  filter: JSON.stringify({ field: 'status', op: 'eq', value: 'new' }),
  limit: '20',
}
const review: Update['requestBody']['content']['application/json'] = {
  formId: 'frm_<form kimliği>',
  ids: ['sub_<yanıt kimliği>'],
  action: 'setStatus',
  params: { status: 'in_review' },
}
type FormPage = Forms['responses'][200]['content']['application/json']
type UpdateError = Update['responses']['default']['content']['application/problem+json']
```

Sorgu tipleri, HTTP üzerinden taşınan metin değerlerini kullanır. SDK, uygulamadaki form filtresini ve sayfa boyutunu HTTP biçimine çevirir. Sayfalama ve durum güncellemesini [tenant SDK örneğinde](./sdk.md) çalıştırabilirsin.

Tip üretici nesne alanlarını, birlikleri, demetleri ve yerel şema referanslarını işler. Uzunluk, desen ve benzeri değer kuralları sunucuda denetlenir. Bir kurulum güncellemesinden sonra o kurulumun belgesini yeniden indirip tipleri derle.
