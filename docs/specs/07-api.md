# 07 — HTTP API

## 1. Yüzeyler

| Önek | Kim | Kimlik |
| --- | --- | --- |
| `/api/v1` | Tenant yöneticileri, entegratörler | Oturum cookie'si (`__Host-wf_session`, HttpOnly, SameSite=Lax) veya `Authorization: Bearer wf_live_...` API anahtarı |
| `/api/public/v1` | Formu dolduranlar | Respondent oturum token'ı (`X-WF-Session` header'ı) |
| `/api/platform/v1` | Platform admin | Oturum + `is_platform_admin` + MFA |
| `/api/v1/plugins/<pluginId>/...` | Eklenti route'ları | Route tanımındaki `auth` |
| `/api/v1/realtime` | Admin arayüzü | WebSocket, oturum cookie'si |

Realtime bağlantısı, kurulumda kaydedilen dış erişim adresinin origin'iyle ve etkin kuruluşlu yönetim oturumuyla açılır. Kurulum kaydı yoksa dağıtımın `publicUrl` ayarı kullanılır. Origin her yeni bağlantıda tam eşleşmelidir. Bağlantı kuruluş değişince yeniden kurulur. Taslak okuma ve yazma izinleri HTTP uçlarıyla aynıdır.

Özel veritabanı ataması olan oturum, doğrulanmış hedefteki form değişikliklerine abone olur ve yanıt sayacını aynı hedeften okur. Geçit bildirimleri yalnız o hedefin atanmış kuruluşuna yönlendirir. Üyelik, çalışma alanı ve form izni birincilde doğrulanır. Bkz. [ADR 1028](../adr/1028-subscribe-to-assigned-form-changes.md).

Tenant çözümleme (`/api/v1`): oturumun `active_tenant_id`'si veya API anahtarının tenant'ı. Kullanıcı birden çok tenant'a üyeyse `POST /api/v1/session/switch-tenant` ile değiştirir.

OIDC oturumunda `/api/v1/me` yalnız giriş yapılan kuruluşun üyeliğini döndürür. `POST /api/v1/session/switch-tenant` başka kuruluşu reddeder. TOTP ve passkey hesap yönetimi genel girişle açılır. OIDC oturumunda önceden kayıtlı TOTP ikinci faktör olarak kullanılabilir.

`/api/v1/plugins/<pluginId>/...` rotaları hazır eklentilerin güncel kayıtlarından çözülür. `admin` ve `apiKey` rotaları belirtilen kimlik türünün etkin tenant'ını gerektirir. `public` rotalar anonim istekte platform kapsamında çalışır. Bir tenant çözüldüğünde eklentinin o tenant'ta etkin olması gerekir. `permission` belirtilirse doğrulanmış tenant üyeliğinden veya API anahtarından çözülmüş tenant izni aranır. Tenant'ta kapalı eklenti 404 döner. Eklenti yanıtları önbelleğe alınmaz. `HEAD` için aynı yoldaki açık `HEAD` kaydı, yoksa `GET` kaydı kullanılır.

`POST /api/v1/plugins/mcp/mcp` açık MCP eklentisi ve etkin kuruluş Bearer API anahtarı ile JSON-RPC isteklerini kabul eder. Gövde en fazla 64 KiB, `Accept` ise `application/json` ve `text/event-stream` içerir. MCP 2026-07-28 isteklerinde protokol, yöntem ve varsa araç adı başlıkları gövdeyle eşleşir. Önceki sürümlerin `initialize` çağrıları aynı uçta çalışır. `GET` ve `DELETE` 405 döner. `list_forms` yalnız `forms:read` kapsamıyla görünür ve çağrılır. Araç `{ items, nextCursor }` biçiminde sayfalanmış form üstverisi döndürür. Bkz. [ADR 1383](../adr/1383-mcp-transport.md).

`get_form`, `formId` ve isteğe bağlı `version` ile taslağı veya sabit yayımlanmış sürümü seçer. `includeSchema: true` açıklamaya şema görünümünü ekler. `resources/list` güncel form kaynaklarını sayfalar. `resources/read`, `wrongform://forms/{id}/schema` ve `wrongform://forms/{id}/versions/{v}` adreslerinden aynı izinlerle okur. Hassas olarak işaretlenmiş node'lar çıkarıldığında sonuçta `redacted: true` yer alır. Bkz. [ADR 1384](../adr/1384-mcp-form-resources.md).

`list_form_workspaces` form oluşturulabilen çalışma alanlarını sayfalar. `create_form`, `title`, `workspaceId`, `idempotencyKey` ve şema veya açıklama içeren `source` ister. Açıklama ile oluşturma `ai:use` iznini ve yapılandırılmış Builder AI sağlayıcısını kullanır. `publish_form`, `formId`, `expectedDraftRev`, `idempotencyKey` ve isteğe bağlı `notes` alır. Form taslak olarak oluşturulur. Yayın, belirtilen revizyona uygulanır. Bkz. [ADR 1385](../adr/1385-mcp-form-creation-and-publication.md).

`propose_form_changes`, `formId`, `expectedDraftRev`, `operations` ve isteğe bağlı `label` alır. `apply_form_changes` aynı formu, işlem listesini ve etiketi, önizlemeden gelen `confirmation` ve istemci `idempotencyKey` değeriyle gönderir. Onay, çağrıyı yapan API anahtarına bağlanır ve 30 dakika sonra sona erer. Uygulama yalnız önizlenen revizyon üstünde yapılır. Bkz. [ADR 1386](../adr/1386-confirm-mcp-form-edits.md).

`query_submissions` bir `formId`, isteğe bağlı `Query`, sayfa sınırı ve imleç alır. `get_submission` özgün yayım şeması üzerinden tek yanıtın görülebilir değerlerini döndürür. `aggregate_submissions` bir `formId` ve `AggregateQuery` alır, üçten az kayıt içeren grupları gizler. Üçü için de güncel `submissions:read` gerekir. Bkz. [ADR 1387](../adr/1387-mcp-submission-queries.md).

`get_submission` güncel yanıtın `revisionTag` değerini de verir. `update_submission` için `action: "metadata"`, `submissionId`, `revisionTag` ve `patch` (`status`, `tags`, `assigneeId`) veya `action: "note"`, `submissionId`, `text` ve `idempotencyKey` kullanılır. İkisi de güncel `submissions:edit` ister, not için ayrıca `submissions:comment` gerekir. Bkz. [ADR 1388](../adr/1388-mcp-submission-updates.md).

`generate_document` bir `submissionId`, isteğe bağlı `templateId` ve `idempotencyKey` alır. `submissions:read`, `documents:read` ve `documents:generate` gerekir. REST ile ortak hız sınırı ve tekrar kaydı kullanılır. Sonuç `{ id, status: "queued" }` olur ve iş durumu mevcut `GET /api/v1/document-jobs/:id` ucundan izlenir. Bkz. [ADR 1389](../adr/1389-mcp-response-pdf-jobs.md).

`export_submissions` bir `formId`, `format` (`csv`, `json`, `xlsx`, `zip`) ve `idempotencyKey` alır, formun bütün yanıtları için özel dışa aktarma işini sıralar. `submissions:read` ve `submissions:export` gerekir. REST ile ortak hız sınırı ve tekrar kaydı kullanılır. Sonuç `{ id, status: "queued" }` olur. Durum ve dosya `GET /api/v1/exports/:id` uçlarından aynı anahtarla okunur. Bkz. [ADR 1675](../adr/1675-name-mcp-calls-and-queue-exports.md).

Her kimliği doğrulanmış MCP isteği `mcp.request` olarak denetim kaydına yazılır. Kayıt yöntemi, araç adını ve varsa form, yanıt, görev veya çalışma alanı kimliğini içerir. Tanınmayan adlar `unknown` olur ve istemci metni kayda girmez.

`list_my_tasks` isteğe bağlı `status`, `formId` ve `deadline` filtreleri alır. `complete_task`, `taskId`, `decision` ve isteğe bağlı `comment` ile bir üye görevini tamamlar. İki araç da güncel `submissions:read`, anahtarı oluşturan üyenin aynı kuruluştaki etkin oturum çerezleri ve `X-WF-CSRF` ister. Bkz. [ADR 1390](../adr/1390-mcp-member-workflow-tasks.md).

## 2. Ortak kurallar

Sabit biçimli özel görsel, PDF ve DOCX yüklemelerinde `X-WF-Filename` uzantısı, `Content-Type` ve içerikten saptanan tür aynı biçimi göstermelidir. Uzantı büyük/küçük harfe duyarsızdır. PNG için `.png`, JPEG için `.jpg`, `.jpeg`, `.jpe` ve `.jfif`, WebP için `.webp`, PDF için `.pdf`, DOCX için `.docx` kabul edilir. Desteklenmeyen `Content-Type` için 415 döner. Uzantı veya içerik uyuşmazlığı özel depoya yazımdan önce `422 validation.upload_type` olarak döner. [Yükleme politikası](../security/file-uploads.md) · [ADR 1151](../adr/1151-validate-typed-upload-extensions.md)

- JSON gövde; istek ve yanıt şemaları vld ile tanımlanır (`apps/server/src/api/schemas/*.ts`). OpenAPI 3.1 belgesi bu şemalardan `toJSONSchema()` ile üretilir: `GET /api/v1/openapi.json`.
- Vld şemalarının yerel JSON Pointer referansları OpenAPI belgesindeki şema konumuna bağlanır. Vld’nin `v.json()` birleşimindeki özyinelemeli dizi elemanı ve nesne değeri, birleşimin kendi konumuna işaret eder. Kaynak kimliği olan şemalar kendi `$id` kapsamını korur. Özyinelemeli tanımlarda Vld’nin eski `items` dizisi ve `additionalItems` alanı, 2020-12 `prefixItems` ve `items` biçimine çevrilir. Bkz. [ADR 0426](../adr/0426-embedded-openapi-json-references.md).
- HTTP adaptörü ve OpenAPI belgesi çekirdek API için aynı rota tanımlarını kullanır. Rota şablonları `/api/v1/forms/{formId}` biçimindedir. `X-Request-ID` sunucuda üretilir ve Problem Details içindeki `requestId` ile eşleşir. Bozuk JSON `400 http.invalid_json`, JSON dışı medya türü `415 http.unsupported_media_type`, şema uyuşmazlığı `422 validation.failed` döner.
- OpenAPI her işlemde HTTP adaptörünün kimlik doğrulama kapısını `x-wrongform-authentication` ile gösterir. `required` yönetim kimliği, `platform` platform yöneticisi ve `optional` isteğe bağlı yönetim kimliği anlamına gelir. `none` değerinde ortak adaptör kimlik doğrulaması yapmaz. İşleyicilerin kendi oturum veya bağlantı kanıtları ile kuruluş, rol ve kaynak izinleri ayrıca uygulanır. Bkz. [ADR 1198](../adr/1198-document-http-adapter-authentication-in-openapi.md).
- Ortak JSON okuyucusu gövdeyi UTF-8 olarak çözer. Geçersiz veya yarım UTF-8 dizisi, çekirdek ve şemalı eklenti işleyicilerine ulaşmadan `400 http.invalid_json` döner. Başlangıçtaki UTF-8 BOM kabul edilir. Mevcut bayt sınırları uygulanır. Bkz. [ADR 1170](../adr/1170-require-valid-utf8-in-json-requests.md).
- Ortak JSON okuyucusunun varsayılan gövde sınırı 1 MiB'dir. Açık rota sınırı önceliklidir. Gövde bayt sayısı sınırı geçtiğinde okuyucu akışı iptal eder ve ayrıştırmadan önce `413 http.body_too_large` döndürür. Bkz. [ADR 1640](../adr/1640-bound-default-json-request-bodies.md).
- E-posta giriş onayı, SAML dönüşleri ve katılımcı devam veya düzenleme belgelerinin URL kodlu POST gövdeleri geçerli UTF-8 ve yüzde kaçışı gerektirir. Bozuk kodlama kanıt kullanılmadan `400 http.invalid_form` döndürür. Alan sırası, yinelenen alan denetimi, köken kuralları ve bayt sınırları korunur. Bkz. [ADR 1611](../adr/1611-require-valid-utf8-in-proof-forms.md).
- `GET /healthz` canlı süreçte `200` ve `{ "status": "ok" }` döner. `GET /readyz`, Postgres erişimi, tamamlanmış migration'lar ve kritik eklentiler hazırsa `200` ve `{ "status": "ready" }`, aksi halde `503` ve `{ "status": "not_ready" }` döner. Sağlık yanıtları önbelleğe alınmaz ve kontrol ayrıntıları dışarı açılmaz.
- Node HTTP dinleyicisi TRACE metoduna boş ve önbelleksiz `501` döndürür. Bkz. [ADR 1120](../adr/1120-reject-http-trace.md).
- Hata formatı: RFC 9457 (`02-conventions.md §4`).
- Eşleşen işlemin `403` yanıtı operasyon günlüğünde uyarı, HTTP hata sınırında `5xx` yanıtına dönüşen istisna hata olarak kaydedilir. `400`, `413`, `415` ve `422` istek reddi, `402` iş kuralı reddi ve `429` hız sınırı uyarısı üretir. Kayıt sunucunun ürettiği istek kimliğini, varsa sabit işlem kimliğini ve HTTP durumunu taşır. İstek içeriği ve istisna ayrıntıları kayda girmez. Bkz. [ADR 1143](../adr/1143-correlate-http-security-failures.md) ve [ADR 1603](../adr/1603-correlate-http-guard-rejections.md).
- Oturum cookie'siyle yapılan değişiklik istekleri, oturuma bağlanmış `__Host-wf_csrf` cookie'si ve aynı değerli `X-WF-CSRF` başlığını taşır. Eksik veya uyuşmayan token `403 auth.csrf_invalid` döner. Ön eksiz eski adlar okunmaz. [ADR 1670](../adr/1670-decide-remaining-asvs-items.md)
- `__Host-wf_session` ve `__Host-wf_csrf` cookie'leri `Secure`, `SameSite=Lax` ve `Path=/` taşır. İkisi de host kapsamındadır. Oturum cookie'si ayrıca `HttpOnly` kullanır. Yeni cookie verildiğinde eski çift, çıkışta her iki çift sonlandırılır. Sunucu kayan hareketsizlik süresini Postgres'te tutar ve ilk oturum açılışından itibaren 168 saatlik bir üst sınır uygular. İkinci faktör doğrulaması üst sınırı yeniden başlatmaz. Aynı adlı birden fazla oturum cookie'si kimlik doğrulamaz. Bkz. [ADR 1128](../adr/1128-cap-management-session-lifetime.md) ve [ADR 1177](../adr/1177-prefix-management-session-cookies.md).
- Sayfalama: cursor tabanlı. `?limit=50&cursor=<opaque>`; yanıt `{ items: [...], nextCursor: string | null }`. `limit` en fazla 200.
- Filtreleme: `?filter=<url-encoded JSON>` sadece submissions (`phase-3 §2.7`) ve audit (§4.2) uçlarında.
- Idempotency: `POST` uçları `Idempotency-Key` header'ını kabul eder; 24 saat boyunca aynı anahtar aynı yanıtı döner.
- Ayrı veritabanı hazırlığında içerik tekrar kayıtları kuruluşla birlikte taşınır ve mevcut sona erme zamanını korur. Kuruluş yönetimi kayıtları birincil veritabanını kullanır. Bkz. [ADR 0994](../adr/0994-stage-content-idempotency-records.md).
- Eşzamanlılık: güncellemelerde `If-Match: <etag>`; uyuşmazlıkta `409 conflict.stale`.
- Tenant kimliği gerektiren isteklerde `X-WF-Tenant` verilirse doğrulanmış etkin tenant ile eşleşmelidir. Uyuşmazlık işleyici çağrılmadan `409 conflict.tenant_changed` döner. Başlık oturum kapsamını veya izinleri değiştirmez.
- Hız limiti uygulanan yanıtlar önbelleğe alınmaz ve `RateLimit-Limit`, `RateLimit-Remaining` ve `RateLimit-Reset` başlıklarını taşır. Sonuncusu, pencerede yeni kapasiteye kadar kalan saniyedir. Limit dolduğunda yanıt `429 rate_limited` ve aynı saniye değeriyle `Retry-After` taşır.
- Yetki: her uç bir izin gerektirir (`resource:action`). Tablo §4'te.
- Tek değerli olarak tanımlanan sorgu parametresi bir kez gönderilir. Yinelenen değer `422 validation.failed` döner. İmzalı indirme ve özel protokol uçları, sayıyı kendi hata sözleşmeleriyle denetler. [ADR 1169](../adr/1169-reject-repeated-scalar-query-parameters.md)
- Sorgu doğrulamasını ortak adaptörün üstlendiği işlemlerde sorgu geçerli UTF-8 ve yüzde kaçışı kullanır. Hatalı kodlama, sorgu metnini içermeyen `422 validation.failed` döndürür. Sorgu alanı tekrarlarını işleyiciye devreden işlemler kendi hata sözleşmelerini kullanır. [ADR 1617](../adr/1617-validate-encoding-of-api-queries.md)
- Tarayıcı uygulamaları API'yi aynı origin üzerinden kullanır. Ortak HTTP yanıt politikası, eklenti yanıtları dahil olmak üzere `Access-Control-*` yanıt başlıklarını kaldırır. Yayımlanmış formun iframe izinleri §3'teki CSP politikasıyla belirlenir. [ADR 1159](../adr/1159-own-browser-cors-policy.md)
- HTTP bağdaştırıcısı `/api`, özel dosya yolları, kimlik doğrulanmış işlemler ve cookie veren yanıtlar için `Cache-Control: no-store` uygular. Dosya yanıtlarının `private` niteliği, aralık sözleşmesi ve ETag'i korunur. `no-store` yanıtlarından `Expires`, `CDN-Cache-Control`, `-CDN-Cache-Control` ile biten başlıklar, `Surrogate-Control` ve `X-Accel-Expires` kaldırılır. Genel statik kaynaklar kendi önbellek kurallarını kullanır. [ADR 1182](../adr/1182-own-api-response-cache-policy.md) · [ADR 1274](../adr/1274-ignore-targeted-cache-headers-on-private-responses.md)

`@wrongform/sdk` içindeki `createWrongformClient({ baseUrl, apiKey })` sunucu entegrasyonları için kurulum adresi ve tenant anahtarı alır. Anahtar tenant API’sine bearer başlığıyla gider. Platform ve respondent çağrıları kendi kimlik modelini kullanır. `paginate` cursor döndüren liste metotlarından kayıtları sırayla üretir. `forms` ve `submissions` sorgularında sayfa boyutu `limit` ile ayarlanabilir. Bkz. [ADR 0425](../adr/0425-sdk-tenant-connection.md).

Katılımcı uygulaması `@wrongform/sdk/respondent` girişini kullanır. Bu giriş ve SDK'nın ana girişi aynı `createRespondentClient` ve `WrongformApiError` dışa aktarımlarını kullanır. Katılımcı girişi yönetim istemcisi modülünü yüklemez. [ADR 1506](../adr/1506-isolate-the-respondent-sdk-entry.md)

`pnpm sdk:types <openapi.json> <output.d.ts>` kurulumdan alınan OpenAPI 3.1 JSON belgesini TypeScript deklarasyonuna dönüştürür. `OpenApiOperations` işlem kimliğine, `OpenApiPaths` yol ve metoda, `OpenApiComponents` bileşen adına göre erişim sağlar. Parametre, içerik, başlık ve durum adları HTTP sözleşmesindeki biçimlerini taşır. Şemalardaki yerel JSON Pointer referansları çözülür. Dış şema referansı, eksik hedef ve tekrarlanan işlem kimliği üretimi hata ile durdurur. Şeması bildirilmeyen `application/octet-stream` gövdesi `Blob` olarak üretilir. Bkz. [ADR 0427](../adr/0427-openapi-typescript-client-types.md).

## 3. Tarayıcı (HTML) yolları

| Yol | Ne | Faz |
| --- | --- | --- |
| `/admin/*` | Admin SPA | 1 |
| `/admin/forms/:formId/builder` | Form taslağının görsel düzenleyicisi | 2 |
| `/f/:tenantSlug/:formSlug` | Public form (public link) | 3 |
| `https://<custom-domain>/:formSlug` | Custom domain üzerinden public form | 3 |
| `/l/:token` | Token'lı link (tek kullanımlık, kişiye özel, süreli) | 3 |
| `/r/review#locator.proof` | Devam e-postasının tarafsız onay sayfası | 3 |
| `/r/continue` | Açık onayın aynı kökenli form POST'u özgün yayının belgesini veya yenileme ekranını açar | 3 |
| `/e/review#authorization` | E-posta düzeltme sayfası. Açık onaydan sonra aynı kökenli `POST /e/editor` düzenleyiciyi açar. | 3 |
| `/e/editor` | Yeni makbuzdaki düzenleme düğmesinden veya e-posta onayından gelen aynı kökenli form POST'u özgün yayının düzenleyicisini açar. | 3 |
| `/s/status#trackingToken` | Dolduran için durum takip sayfası. | 6 |
| `/a/review?d=:decision#authorization` | E-postadan onay/red sayfası (GET onay ekranı gösterir, işlem POST ile). | 6 |
| `/v/:verifyCode` | Belge doğrulama sayfası | 4 |
| `/embed.js` | Web component yükleyici | 3 |
| `/_plugins/:id/:version/:entry.js?v=:sha256` | Özet adresli eklenti istemci bundle'ları | 1 |
| `/_modules/:digest/:file` | Ortak tarayıcı modülleri ve parçaları (immutable) | 1 |

Public slug ve token adresleri yönetim oturumu istemez. Bilinmeyen bağlantı 404, bilinen kapalı bağlantı 410, açık bağlantı 200 HTML döner. `GET` ve `HEAD` bağlantı hakkını tüketmez. Kapalı form mesajı yalnız yayımlanmış şemadan alınır. Belgeler önbelleğe alınmaz ve indekslenmez. Bkz. [ADR 0306](../adr/0306-public-link-documents.md). Açık form kurulu runtime dağıtımını `/_runtime/assets/` altından yükler. Nonce'lu import map yayın kilidine bağlıdır. Bkz. [ADR 0316](../adr/0316-public-runtime-shell.md).

Doğrulanmış özel hostname, bağlı tenant'ın `/<form-slug>` ve `/f/<tenant-slug>/<form-slug>` yollarını açar. Yönetim yolları ana kurulum adresine yönlendirilir. Diğer tenant'ların form yolları ve geçersiz hostname'ler 404 döner. Özel host, yalnız o tenant'ın genel bağlantısından dolduran oturumu oluşturur. Dolduran oturumu, yükleme ve imzalı dosya istekleri doğrulanmış hostun tenant'ıyla eşleşir. Özel host için verilen dosya adresi aynı HTTPS origin'inde akıtılır. Bkz. [ADR 0410](../adr/0410-domain-runtime-routing.md).

Genel formun gömülü görünümü `/f/:tenantSlug/:formSlug?wf-embed=1&wf-parent=<encoded-origin>` adresinden açılır. Yalnız açık ve yayımlanmış form, yayımlanan sürümün izin verdiği kaynak için gömülü belge döndürür. Belge [CSP frame-ancestors](https://www.w3.org/TR/CSP3/#directive-frame-ancestors) başlığı ile tarayıcıda çerçeve atalarına izin verir. Bkz. [ADR 0407](../adr/0407-public-form-embed.md).

Gömme bileşeni yalnız etkin iframe ve yapılandırılmış form origin'i ile eşleşen, tanımlı gövde şemasına uyan mesajı işler. Belge ve özel dosya sunumunun tarayıcı sınırları [tarayıcı yanıtları kılavuzunda](../security/browser-responses.md) kayıtlıdır.

`/_plugins` yalnız doğrulanmış `runtime.js`, `builder.js` ve `print.js` paket dosyalarına GET ve HEAD ile hizmet verir. Bilinmeyen kimlik, sürüm, giriş veya özet 404 döner. Import map ve doldurma bootstrap'ı `v` sorgusunda doğrulanan SHA-256 özetini taşır. Üretimde özetli adres değişmez, eski özetsiz adres yeniden doğrulanır. Geliştirme yanıtları önbelleğe alınmaz. Tenant'a özel giriş seçimi belge oluşturulurken yapılır. Bkz. [ADR 0322](../adr/0322-browser-plugin-content-address.md).

`/_modules` GET ve HEAD için açılışta doğrulanan ortak JavaScript dosyalarını sunar. Manifest özeti veya dosya bilinmiyorsa 404 döner. Statik JavaScript ve CSS, tarayıcının kabul ettiği Brotli, gzip veya kimlik temsiliyle döner. `Vary: Accept-Encoding` ve temsil ETag'i uygulanır. Bkz. [ADR 0335](../adr/0335-runtime-asset-delivery.md).

`/admin` aynı origin'deki `/admin/` yoluna 308 ile yönlendirir. `/admin/` ve `/admin/index.html` yönetim SPA'sını açar. `Accept: text/html` taşıyan uzantısız derin bağlantılar aynı shell'i alır. `/admin/assets/` altındaki istekler statik dosya ister. Bilinmeyen dosya 404 döner. HTML yanıtı önbelleğe alınmaz ve import map'i yalnız doğrulanmış yönetim oturumunun etkin tenant'ından `builder` girişleriyle genişler. Düzenleyici belgesi aynı kuralla `runtime` girişlerini de alır.

Yönetim ve `/_runtime/assets/` statik dosya kataloğu JavaScript, CSS, WebAssembly, görsel ve yazı tipi uzantılarını açık bir listeyle kabul eder. Kaynak haritaları, TypeScript kaynakları, tanılama JSON'u ve metin logları derleme dizininde bulunsa bile 404 döner. HTML belgeleri ayrı belge yollarından sunulur. Bkz. [ADR 1186](../adr/1186-limit-packaged-browser-static-file-types.md).

SVG yanıtları, yalnız dosya baytları geçerli UTF-8 ise ve XML bildirimi bu kodlamayla uyumluysa `charset=utf-8` belirtir. Diğer SVG belgeleri kendi XML kodlama bilgileriyle, özgün baytları korunarak sunulur. [ADR 1552](../adr/1552-match-bundled-svg-response-encoding.md)

Düzenleyicide tasarım ve deneme önizlemesi aynı belge içinde çalışır. Tasarım kaydı taslak op uçlarını kullanır. Önizleme değerleri tarayıcı belleğinde tutulur. Dar ekrandaki palet ve alan ayarları erişilebilir dialog olarak açılır. Ekran ölçüsü değiştiğinde ilk eylem media query bildirimini beklemeden geçerli genişliği kullanır. Bkz. [ADR 0315](../adr/0315-editor-live-viewport.md). Bkz. [ADR 0161](../adr/0161-designed-form-workspace.md).

Form detayında Paylaş, bağlantı yönetme izniyle açılan bir dialog'dur. Başarılı yayından sonra editördeki Paylaş eylemi aynı paneli açar. Public adres kopyalanabilir ve yerel QR kodu gösterilebilir. Tokenlı adres yalnız oluşturma sonucu açıkken gösterilir. Bkz. [ADR 0305](../adr/0305-form-share-panel.md).

Yönetim uygulaması `/admin/login`, `/admin/account/security`, `/admin/invitations/accept`, `/admin/settings/general`, `/admin/settings/plugins`, `/admin/settings/audit` ve `/admin/platform/tenants` yollarını tanır. Giriş, geçerli uygulama içi dönüş yolunu korur. Tenant seçimi başarılı olduktan sonra tarayıcı geçerli uygulama yoluna yeni belge isteği yapar. Menü ve sayfa erişimi `/api/v1/me` izinlerinden hesaplanır. Kuruluş girişi `tenant` sorgu parametresiyle bir kuruluşu önceden seçebilir. İş hesabı seçeneği yalnız kuruluş girişinde görünür ve sağlayıcı seçilene kadar tarayıcı kurulum adresinde kalır. Davet kanıtı bağlantı fragment'inden okunur ve yalnız kullanıcının onayından sonra kabul ucuna gönderilir.

Yerel giriş yöntemleri beklenirken veya keşif başarısız olduğunda kuruluş ve kurulum yönetimi arasındaki geçiş ile uygun iş hesabı girişi açık kalır. OIDC ve SAML keşifleri bağımsız çalışır. Hazır sağlayıcılar diğer sonuç beklenmeden seçilebilir. Tekrar deneme yalnız başarısız keşfi yeniler. İş hesabı yönteminin kullanılamadığı bilgisi iki keşif de boş sonuç verdiğinde gösterilir. [ADR 1623](../adr/1623-keep-sign-in-options-available-during-discovery.md)

Kuruluş sağlayıcı seçimi kaldırılırsa veya dönüş hedefi değişirse tarayıcı bekleyen OIDC veya SAML başlatma isteğini iptal eder. Geç gelen yanıt artık gezinme başlatamaz. Yeni sağlayıcı seçimi kendi kuruluşunu ve dönüş hedefini kullanır. [ADR 1624](../adr/1624-cancel-abandoned-work-account-starts.md)

Oturum kapalıyken açılan yönetim bağlantısının yolu, sorgusu ve sayfa işareti korunur. Tarayıcının ürettiği giriş ve kurulum adresleri sayfa işaretini kendi fragment'inde taşır. Giriş yöntemini değiştirmek ve MFA adımına geçmek dönüş adresini korur. Önceki `returnTo` sorgu değerindeki sayfa işareti de okunur. [ADR 1555](../adr/1555-preserve-management-link-fragments-during-sign-in.md)

Yerel giriş, geçerli bağlantı slug'ını güvenli kuruluş dönüş adresine taşır. Oturum açıldıktan sonra hedef yalnız hesabın etkin üyeliklerinden çözülür. Kuruluş farklıysa kullanıcı geçişi onaylar. Üyelik yoksa kuruluş bağlantısı kullanılamıyor ekranı gösterilir. Başarılı seçimden sonra slug ipucu adresten kaldırılır. Hesap ve platform sayfalarına ipucu eklenmez. [ADR 1260](../adr/1260-preserve-local-organization-sign-in-target.md).

Kuruluş seçimi tamamlandığında hedef yol ve sorgu mevcut belgeyle aynıysa tarayıcı hedef sayfa işaretini geçmişin mevcut kaydına yazar ve belgeyi yeniden yükler. Yeni belge güncel oturum profilini ve editör eklenti haritasını kullanır. [ADR 1558](../adr/1558-reload-management-documents-after-organization-selection.md)

İlk yönetici kurulumu açıksa düz giriş sayfası `/admin/setup` yoluna yönlendirir. Kurulum tamamlandıysa veya bu dağıtımda kapalıysa kurulum sayfası girişe döner. Başarılı hesap oluşturma sonrasında kullanıcı normal giriş ve MFA akışını izler.

Yönetim sayfaları ve aynı URL içindeki kimlik adımları geçerli görünümü belirten yerelleştirilmiş bir belge başlığı kullanır. Başlık sayfa, kimlik adımı veya dil değiştiğinde güncellenir. Geçici yükleme görünümünde `WrongForm` başlığı kullanılır. Alt bölüm ve dialog başlıkları geçerli sayfanın belge başlığını korur.

## 4. Uç noktalar

### 4.1 Oturum ve kimlik (Faz 1, Faz 7)

Yönetim giriş yöntemleri, ikinci faktör kapsamı, süreli deneme bütçeleri ve hesap kurtarma yolları [kimlik doğrulama kılavuzunda](../security/authentication.md) birlikte tanımlanır.

Görünür bir yönetim sekmesindeki aynı kökenli yönetim API isteği 401 dönerse, istemci güncel hesabı `/api/v1/me` üzerinden doğrular. Önceki profil sorgusunun sonucu artık kullanılmaz. Profil oturumun sona erdiğini veya yetkinin değiştiğini doğrularsa eski yönetim içeriği gizlenir ve oturum görünümü yenilenir. [ADR 1590](../adr/1590-recheck-visible-management-after-unauthorized-response.md)

Giriş, davet, taslak devamı, onay, takip ve düzeltme kanıtları istek adresinde kabul edilmez. Adres parçası, Bearer başlığı veya istek gövdesi kullanılır. [ADR 1677](../adr/1677-remove-address-credential-links.md).

HTTPS ters vekilden gelen e-posta onayı, kurulumda kayıtlı origin'i yalnız istek aynı host ve portu taşıyorsa kabul eder. İletilen origin başlıkları doğrulamaya katılmaz. Bkz. [ADR 1193](../adr/1193-send-magic-link-proof-outside-addresses.md).

E-posta giriş onayı aynı sekmede adres parçası değiştiğinde önceki form değerlerini temizler. Ortak tarayıcı çerezi için hazırlama istekleri sırayla tamamlanır. Kullanıcı yalnız güncel adres için hazırlanmış formu açıkça gönderebilir. [ADR 1549](../adr/1549-follow-the-current-email-sign-in-link.md)

Yönetim dağıtımı açıkken kurulum adresinin `GET /` yolu herkese açık ana sayfadır. HTML yalnız genel modülleri yükler ve oturumla değişmez. Kuruluş ve kurulum yönetimi bağlantıları mevcut giriş adımlarına yönlenir. Bkz. [ADR 0605](../adr/0605-installation-home.md).

| Metot ve yol | İzin | Açıklama |
| --- | --- | --- |
| `GET /api/v1/setup` | — | `{ required: boolean }`; `?defaults=1` ve kurulum açıksa `publicUrl` da döner |
| `POST /api/v1/setup` | `X-WF-Setup-Key` | `{ email, name, password, publicUrl? }` → 204 |
| `POST /api/v1/auth/login` | — | `{ email, password }` → oturum; MFA gerekiyorsa `{ mfaRequired: true, challengeId }` |
| `POST /api/v1/auth/mfa/verify` | MFA bekleyen hesap cookie'si + CSRF | `{ challengeId, method: 'totp', response }` |
| `POST /api/v1/auth/mfa/totp/setup` | şifreyle açılmış oturum + CSRF | `{ secret, uri, expiresAt }` |
| `POST /api/v1/auth/mfa/totp/confirm` | kurulumu başlatan oturum + CSRF | `{ code }` → `{ recoveryCodes }` ve yenilenen oturum |
| `POST /api/v1/auth/magic-link` | — | `{ email, destination?: "organization" \| "platform", returnTo?: string }` → e-posta teslimi hazırsa hesap durumundan bağımsız 202, teslim kullanılamıyorsa 503 |
| `GET /api/v1/auth/magic-link/review#token` | — | Yeni e-posta bağlantısının tarayıcı onayı. İlk belge isteği token taşımaz. |
| `POST /api/v1/auth/magic-link/prepare` | aynı kökenli form gövdesinde `token` | `{ proof }` ve token özetine bağlı tarayıcı cookie'si. Hesap sorgulamaz veya oturum açmaz. |
| `POST /api/v1/auth/magic-link/confirm` | aynı kökenli gövdede `token`, `proof` ve onay cookie'si | Tek kullanımlık doğrulama, oturum ve 303 yönlendirmesi |
| `POST /api/v1/auth/logout` | oturum + CSRF | Etkin oturumu iptal eder. Geçerli biçimde sunulan oturum artık etkin değilse tekrarlanan istek de 204 döner. İki durumda oturum ve CSRF cookie'lerinin geçerli ve önceki adları sonlandırılır. Eksik kimlik bilgisi ve geçersiz CSRF reddedilir. [ADR 1525](../adr/1525-repeat-confirmed-session-logout.md) |
| `GET /api/v1/auth/providers` | — | Hazır birincil yöntemler (`?tenant=slug`). Geçiş anahtarı açıksa `passkeyOrigin` döner. |
| `POST /api/v1/auth/passkey/options`, `POST /api/v1/auth/passkey` | kanonik WebAuthn origin'i | Keşfedilebilir anahtar seçenekleri ve giriş |
| `POST /api/v1/auth/password-recovery/email` | kurulum kökeni | `{ email }` ile kurtarma bağlantısı ister ve genel 202 döner |
| `POST /api/v1/auth/password-recovery/passkey` | kurulum kökeni | `{ email }` için hesap durumundan bağımsız `{ challenge, options }` ve kurtarma tarayıcısı çerezi |
| `POST /api/v1/auth/password-recovery/email/passkey` | kurulum kökeni ve kurtarma tarayıcısı çerezi | `{ challenge }` ile ek geçiş anahtarı doğrulamasının seçenekleri |
| `POST /api/v1/auth/password-recovery/complete` | kurulum kökeni ve kurtarma tarayıcısı çerezi | `{ method, challenge, newPassword, passkey?, totp? }` ile parola yenileme, oturum iptalleri ve 204 |
| `GET /api/v1/auth/mfa/passkey` | MFA bekleyen hesap cookie'si | Bu oturumda geçiş anahtarının kullanılabilirliği |
| `POST /api/v1/auth/mfa/passkey/options`, `POST /api/v1/auth/mfa/passkey` | parola/e-posta ile açılmış MFA oturumu + CSRF | Hesaba bağlı ikinci faktör seçenekleri ve doğrulama |
| `GET/POST /api/v1/tenant/oidc-providers`, `GET/PATCH /api/v1/tenant/oidc-providers/:id` | `tenant:manage` ve yönetim oturumu | Sağlayıcı yapılandırması ve istemci sırrının değiştirilmesi |
| `POST /api/v1/auth/saml/:providerId/acs`, `GET .../metadata` | — | Faz 7 |
| `GET /api/v1/auth/oidc/providers?tenant=:slug` | anonim | Kuruluşun etkin sağlayıcı adları ve kimlikleri |
| `POST /api/v1/auth/oidc/:id/start` | anonim + kurulum origin'i | `{ tenant, returnTo }` → `{ authorizationUrl }` ve kısa süreli HttpOnly tarayıcı kanıtı |
| `GET /api/v1/auth/oidc/:id/callback` | tarayıcı kanıtı ve OIDC kodu | Kuruluş oturumu cookie'leri ve `303` uygulama yönlendirmesi |
| `GET /api/v1/me` | oturum | Kullanıcı, üyelikler, aktif tenant, çözülmüş izinler |
| `POST /api/v1/session/switch-tenant` | oturum + CSRF | `{ tenantId }` → 204 |
| `GET /api/v1/me/totp` | yönetim oturumu | `{ enrolled: boolean, available: boolean }` |
| `POST /api/v1/me/totp` | yönetim oturumu + CSRF | Kullanıcının kendi TOTP kaydını başlatır |
| `DELETE /api/v1/me/totp` | MFA doğrulanmış yönetim oturumu + CSRF | `{ code }` → `204` ve sona erdirilen yönetim cookie'leri |
| `GET /api/v1/me/passkeys` | yönetim oturumu | Hazır WebAuthn origin'i ve hesabın anahtar özetleri |
| `POST /api/v1/me/passkeys/options`, `POST /api/v1/me/passkeys` | yakın zamanda doğrulanmış yönetim oturumu ve CSRF | Kayıt seçenekleri ve tarayıcı kanıtıyla onay |
| `DELETE /api/v1/me/passkeys/:id` | son 10 dakikada doğrulanmış yönetim oturumu ve CSRF | Hesaba ait anahtarı iptal eder |

E-posta bağlantısı kurulum yönetimine veya kuruluş çalışma alanına dönebilir. Hedef bağlantının sunucu kaydından okunur ve gerektiğinde MFA adımında korunur. Bkz. [ADR 0959](../adr/0959-email-sign-in-destination.md).

OIDC geri dönüşü `__Secure-wf_oidc`, SAML ACS geri dönüşü `__Secure-wf_saml`, SAML portal onayı `__Secure-wf_saml_portal` tarayıcı kanıtını kullanır. Cookie'ler sağlayıcıya özgü uç yoluna bağlıdır ve `Secure` ile `HttpOnly` taşır. OIDC ve portal onayı `SameSite=Lax`, SAML ACS `SameSite=None` kullanır. Ön ekli cookie varsa eski ad okunmaz. Geçişte daha önce açılmış istekler kendi kısa süreleri ve tek kullanım kuralları içinde tamamlanabilir. Bkz. [ADR 1180](../adr/1180-secure-federated-proof-cookie-names.md).

`/api/v1/setup` uçları yalnız kurulum anahtarı dosyası verilen HTTP süreçlerinde kayıtlıdır ve yanıtları önbelleğe alınmaz. GET, `defaults=1` seçildiğinde ve ilk yönetici gerekiyorsa sihirbazda önceden doldurulacak dağıtım origin'ini de verir. POST anahtarı başlıktan doğrular, JSON gövdesini 16 KiB ile sınırlar ve oturum cookie'si üretmez. İstekte `Origin` varsa istek URL'sinin veya dağıtım public URL'sinin origin'iyle eşleşir. Geçersiz origin veya anahtar `403 auth.invalid_setup_key`, var olan yönetici `409 conflict.platform_admin_exists`, başka bir hesaba ait e-posta `409 conflict.platform_admin_email` döner. CLI ile yapılan kurulum da GET sonucunu hemen kapatır.

P1-T24h kapsamında kurulum açıkken `GET /api/v1/setup?defaults=1`, sihirbazdan ayar girilebildiği durumlarda `smtpSetupAvailable: true` döner. `POST /api/v1/setup` isteğe bağlı `smtp: { url, from }` alır. Hazır çekirdek SMTP kanalı ve dağıtım ayarının bulunmaması, bu alanı kabul etmenin koşullarıdır. Sağlayıcı şemasına uymayan veya kullanılamayan SMTP alanı `422` döner. Genel yanıtlar kullanılabilirlik bilgisini ve varsa doğrulama alan yollarını taşır.

Sağlayıcının reddettiği veya bu kurulumda alınamayan SMTP çifti `422 validation.setup_smtp` döner. Ayar, ilk yönetici ve denetim kaydıyla aynı işlemde yazılır. Yanıt SMTP değerlerini içermez.

Sihirbaz SMTP alanlarını `smtpSetupAvailable: true` olduğunda gösterir ve URL'yi maskeler. İki alan da boşsa `smtp` gönderilmez. Yalnız bir alan doluysa sihirbaz isteği durdurur ve iki alanın da doldurulmasını ister.

Sihirbaz POST'ta `publicUrl` alanını gönderir. Değer mutlak bir HTTP(S) origin'idir. Kullanıcı bilgisi, kök dışı yol, sorgu ve fragment reddedilir. Sunucu origin'i kanonik biçimde ilk hesapla birlikte kaydeder. Geçersiz adres `422 validation.failed` döner. Önceki HTTP istemcileri bu alanı göndermeden hesap oluşturabilir ve dağıtım adresi geçerli kalır.

`POST /api/v1/auth/login` başarılı doğrulamada `200` ve `{ mfaRequired: false }` veya `{ mfaRequired: true, challengeId }` döndürür. `challengeId` bekleyen oturumun kimliğidir. HTTP, doğrulanmış girişte oturum ve CSRF cookie'lerini yazar. Geçersiz kimlik `401 auth.invalid_credentials`, kota dolumu `429 rate_limited`, 16 KiB'yi aşan gövde `413 http.body_too_large` döner.

Parola veya geçiş anahtarı girişinden sonra MFA gerekiyorsa yönetim tarayıcısı mevcut belgeyi doğrulama ekranıyla değiştirir. Yeni ekran oturum durumunu yeni cookie ile okur. Geçerli yerel dönüş hedefi ve kuruluş bilgisi korunur. Bkz. [ADR 1528](../adr/1528-reload-the-session-for-local-mfa.md).

`POST /api/v1/auth/passkey/options` hesap tanıtıcısı almadan `{ challenge, options }` döner. `POST /api/v1/auth/passkey` aynı origin'den `{ challenge, response }` alır. Doğrulanan giriş parola girişinin oturum yanıtını ve cookie'lerini kullanır. Hatalı, süresi dolan veya tekrar kullanılan kanıt `401 auth.invalid_credentials` döndürür. Bkz. [ADR 0811](../adr/0811-passkey-primary-sign-in.md).

Parola kurtarma, beş dakika geçerli ayrı bir tarayıcı çerezi ve amaca bağlı kanıt kullanır. E-posta belirteci yalnız bağlantının istemci parçasına yazılır. Başarı güncel hesap MFA kuralları ve parola politikasıyla doğrulanır. HTTP 204 yanıtı kurtarma çerezini temizler ve giriş oturumu oluşturmaz. Geçersiz, yanlış tarayıcıdan gelen veya kullanılmış kanıt aynı `401 auth.invalid_credentials` yanıtını alır. Bkz. [ADR 1185](../adr/1185-recover-local-password-with-existing-factors.md) ve [ADR 1311](../adr/1311-serve-password-recovery-proofs.md).

Giriş ekranı e-posta kurtarma kanıtını aldıktan sonra adres parçasını kaldırır. Aynı sekmede yeni bir kanıt açılınca parola ve ek faktör girdileri temizlenir. Kanıtı kaldırılmış bir geçmiş adresi kurtarma başlangıcını gösterir. Parola seçimi ve açık onay güncel kanıtla yapılır. [ADR 1543](../adr/1543-bind-password-recovery-form-to-the-current-email-link.md)

Parola kurtarma başlangıcında yöntem sorgusu başarısız olursa ekranda yeniden deneme açılır. Yöntemin kullanılamadığı bilgisi yalnız başarılı keşiften sonra gösterilir. Eldeki e-posta kurtarma kanıtıyla doğrulama, yöntem sorgusundan bağımsızdır. İstek beklerken girilen e-posta, parola ve ek faktör değerleri salt okunurdur. Başarısız istekten sonra aynı girdiler düzenlenebilir. [ADR 1626](../adr/1626-make-local-password-recovery-retryable.md)

Yönetim arayüzü kurulum, parola kurtarma ve hesap güvenliğindeki parola girdilerini olduğu gibi alır. Yeni parola uzunluğu Unicode kod noktasıyla ölçülür. Arayüz bilinen asgari uzunluğu ve 1.024 kod noktası üst sınırını gönderimden önce doğrular. Kurtarmada güncel kuruluş politikası yetkili sunucu işleminde uygulanır. [ADR 1573](../adr/1573-preserve-complete-local-password-input.md)

İlk yönetici kurulumu, oturum içinden parola değişikliği ve yetkili kurtarma, yerel bağlam sözcüğüyle tam eşleşen parolaya `422 validation.password_context` döndürür. Eşleştirme verileri yanıta eklenmez. Kurtarma kanıtı geçerlilik süresi içinde yeni parola seçilerek yeniden kullanılabilir. [ADR 1490](../adr/1490-reject-context-specific-local-passwords.md)

Aynı üç işlem, uygulamayla dağıtılan yaygın parola listesindeki değerlere `422 validation.password_common` döndürür. Karşılaştırma NFKC, kenar boşluklarını kaldırma ve küçük harf dönüşümünü kullanır; ağ isteği yapılmaz. Mevcut parolalarla giriş sürer. [ADR 1664](../adr/1664-reject-common-local-passwords.md)

`POST /api/v1/auth/mfa/verify`, `totp` yönteminde şifreyle açılmış oturum ve CSRF kontrolünden sonra altı haneli TOTP veya kurtarma kodu kabul eder. `challengeId` cookie'nin oturumuyla eşleşir. Başarı `200 { mfaRequired: false }` ve yeni oturum cookie'leri döndürür. Geçersiz, adımı dolmuş veya kullanılmış kod `401 auth.invalid_mfa` döner. TOTP kurulumunda, ikinci faktör doğrulamasında ve faktör kaldırmada yalnız PostgreSQL saatinin güncel 30 saniyelik adımı kabul edilir. Kabul edilen adım tekrar kullanılamaz (ADR 1131).

`POST /api/v1/auth/mfa/passkey/options` gövdesinde `{ challengeId }` alır. Geçiş anahtarı onayı `{ challengeId, challenge, response }` alır. Başarı oturumu yeniler ve `{ mfaRequired: false }` döndürür. MFA bekleyen oturumun birincil yöntemi geçiş anahtarıysa ikinci faktör geçiş anahtarı kullanılamaz. Bkz. [ADR 0812](../adr/0812-passkey-second-factor.md).

Eşleşen challenge ve MFA bekleyen oturum için geçiş anahtarı kanıtı reddedilirse doğrulama işlemi geri alınır. Kurulum denetim zincirine oturum kimliği, doğrulama adımı ve yöntem ile `auth.mfa.failed` yazılır. Kanıt ve anahtar verisi kayda girmez. Bkz. [ADR 1144](../adr/1144-audit-passkey-second-factor-rejection.md).

Geçiş anahtarı iptali için sunucu, isteğin oturum belirtecini ve son giriş veya MFA zamanını iptal işlemiyle aynı transaction içinde doğrular. On dakikalık pencere dolduğunda `403 auth.passkey_reauthentication_required` döner. Hesap güvenliği arayüzü kullanıcıyı girişten sonra aynı sayfaya yönlendirir. Bkz. [ADR 1130](../adr/1130-require-recent-sign-in-to-revoke-passkeys.md).

Geçerli yönetim oturumu `POST /api/v1/me/totp` ile de kayıt başlatabilir. Aynı oturum etkin kurulum süresi içinde yeniden istek gönderirse aynı sırrı alır.

Geçiş anahtarı kayıt başlangıcı `{ challenge, options }`, onay ise `{ challenge, label, response }` alır ve `201` ile kayıt özetini döndürür. Listeleme `{ origin, keys }` döndürür. WebAuthn kullanılamadığında `origin` null olur. Anahtar özetinde `id, label, createdAt, lastUsedAt` vardır. Yanıtlar önbelleğe alınmaz. Kayıt ve iptal işlemleri kurulumun WebAuthn origin'ini ve bir hesap kotasını gerektirir. Bkz. [ADR 0809](../adr/0809-passkey-registration-management.md).

Kuruluş OIDC sağlayıcı listesi `limit` ve `cursor` kullanır. Sağlayıcı kaydı `name, issuer, clientId, clientSecret, scopes, trustedOrigins, claimMapping` alır ve etkin olmayan bir kayıt oluşturur. Öğe PATCH isteği `If-Match` ile bu alanları ve `enabled` değerini günceller. Başarılı tekil yanıtlar `ETag` taşır. Yapılandırma yanıtında istemci sırrı bulunmaz. Bkz. [ADR 0818](../adr/0818-tenant-oidc-provider-configuration.md).

Geri çağrı, kimlik belirtecinde yalnız ilgili sağlayıcı ayarındaki `clientId` değerini hedef olarak kabul eder. `aud` dize veya tek öğeli dizidir. `azp` varsa aynı değer olmalıdır. Bkz. [ADR 1487](../adr/1487-bind-oidc-id-tokens-to-the-configured-client.md).

OIDC geri çağrısında HEAD, `405` ve `Allow: GET` döndürür. Fetch Metadata başlıklarından biri gönderilirse `Sec-Fetch-Mode: navigate` ve `Sec-Fetch-Dest: document` birlikte gerekir. Uygun olmayan bağlam `403` döndürür ve durumu tüketmez. Bu başlıkları göndermeyen istemciler aynı tek kullanımlık durum ve tarayıcı kanıtıyla doğrulanır. [ADR 1491](../adr/1491-require-oidc-callback-navigation-context.md)

`GET /api/v1/tenant/oidc-provider-options`, sağlayıcı ayarı yetkisine sahip kuruluş yöneticisine kurulumun giriş origin'ini ve atayabileceği etkin yerel rolleri döndürür. Kuruluş ayarlarında sağlayıcı ekleme ve düzenleme penceresi, rol eşleme kurallarını ve istemci yapılandırmasını aynı formda gösterir. Kuruluşun paylaşılabilir giriş adresi ve sağlayıcı kaydedildikten sonra geri çağrı adresi ekranda bulunur.

Her iki TOTP kurulum ucu yeni veya değiştirilen bekleyen faktörle aynı işlemde `auth.mfa.enrollment_started` platform denetim kaydını yazar. Mevcut bekleyen kurulumun aynı oturuma yeniden verilmesi kayıt sayısını artırmaz.

Hesap güvenliği arayüzü, TOTP kurulum yanıtındaki `uri` değerini tarayıcıda QR koduna dönüştürür. Elle giriş için Base32 anahtarı ve uygulamayı doğrudan açan bağlantı da sunulur. Bkz. [ADR 0132](../adr/0132-totp-enrollment-qr.md).

`GET /api/v1/me/totp` MFA beklemeyen geçerli yönetim oturumunun hesabına ait iki boolean döndürür. `enrolled` MFA politikası için etkin faktörü, `available` hazır TOTP eklentisini bildirir. Yanıt önbelleğe alınmaz. Bekleyen kayıt, sır ve kurtarma kodu verileri yanıta girmez. Bkz. [ADR 0126](../adr/0126-totp-enrollment-status.md).

`GET /api/v1/me/totp?includeRemoval=1` ayrıca `removable` döndürür. Etkin faktör, kaldırmayı destekleyen hazır sağlayıcı ve izin veren kurulum politikası bu değeri `true` yapar. Yönetim ekranı kaldırma formunu bu bilgiyle açar.

Doğrulama uygulamasının durumu yüklenirken parola, geçiş anahtarları ve oturum bölümleri kullanılabilir. Durum yanıtı bu bölümlerin açık pencerelerini veya henüz gönderilmemiş girişlerini sıfırlamaz. Oturum iptali doğrulandığında sekme giriş sayfasına döner. [ADR 1625](../adr/1625-preserve-account-security-while-totp-loads.md)

`DELETE /api/v1/me/totp` kullanılmamış altı haneli güncel TOTP kodunu kabul eder ve mevcut MFA kotasını uygular. Geçersiz ya da kullanılmış kod `401 auth.invalid_mfa`, kurulumun zorunlu MFA kuralı `403 auth.forbidden` döndürür. Başarı hesabın bütün oturumlarını iptal eder ve yönetim ekranını girişe yönlendirir. Bkz. [ADR 0127](../adr/0127-totp-self-service-removal.md).

`GET /api/v1/auth/providers` önbelleğe alınmaz. Parola, e-posta bağlantısı ve geçiş anahtarı hazır çekirdek eklentiye göre listelenir. E-posta bağlantısı için çalışma zamanında doğrulanmış platform bildirim kanalı, geçiş anahtarı için geçerli WebAuthn origin'i gerekir. Geçerli `tenant` slug değerleri aynı kurulum kapsamlı listeyi alır. Uç hesap veya tenant varlığına göre değişmez. Yönetim ekranı listelenen yöntemleri ve tarayıcı kullanılabilirliğini kullanır. MFA bekleyen oturum challenge akışını kullanır. Bkz. [ADR 0125](../adr/0125-auth-provider-discovery.md).

E-posta girişini seçen URL açıldığında başarılı sağlayıcı keşfi bu yöntemi içermiyorsa, yönetim ekranı e-posta girişinin kurulumda kullanılamadığını bildirir ve kullanılabilir giriş seçeneklerini gösterir. Parola ile e-posta arasındaki bağlantı giriş seçenekleriyle birlikte görünür ve seçili kuruluş ile dönüş hedefini taşır. Bkz. [ADR 1184](../adr/1184-explain-unavailable-email-sign-in.md).

Magic link isteği IP başına 50 ve normalize e-posta başına 10 deneme kotasını 15 dakikalık pencerede kullanır. Kota aşımı 429 döner. Bağlantı veritabanındaki üretim anından itibaren en çok on dakika geçerlidir. Eski kayıtlar için ilk on beş dakikalık son tarihten beş dakika çıkarılır. GET onayı süreyi uzatmaz ve onay cookie’si en çok on dakika yaşar. Doğrulama POST'u yönetim cookie'lerini ayarlar. `returnTo` verilirse seçili yönetim alanındaki doğrulanmış yerel yol ve sorgu, varsa sayfa işaretiyle birlikte token kaydına bağlanır. Giriş, kurulum ve davet yolları reddedilir. Yol verilmezse kuruluş için `/admin/`, platform için `/admin/platform` açılır. MFA gerekiyorsa aynı hedef `/admin/login?challengeId=...` yoluna aktarılır. Hedef kuruluş üyeliğini veya yetkileri değiştirmez. Geçersiz, süresi dolmuş veya kullanılmış bağlantılar `401 auth.invalid_magic_link` döner. Bkz. [ADR 1510](../adr/1510-preserve-email-sign-in-destinations.md).

`GET /api/v1/me` 200 ve `{ user: { id, email, name, locale, isPlatformAdmin }, memberships: [{ tenantId, tenantSlug, tenantName, roleId }], activeTenantId, permissions: { tenant, workspaces } }` döner. Yalnız aktif tenant'lardaki aktif üyelikler listelenir. `permissions.tenant` izin dizisidir. `permissions.workspaces` çalışma alanı kimliğini bir izin dizisine eşler. Etkin seçim için üyelik veya izin çözümlemesi yoksa `activeTenantId` null, izinler boş döner. Profil ve tenant değiştirme MFA tamamlanmış veya MFA gerektirmeyen yönetim oturumu ister. Oturum uçlarının yanıtları önbelleğe alınmaz.

Tenant değiştirmek, geçerli bir tenant kimliği ve hedefte aktif üyelik gerektirir. Bilinmeyen, askıya alınmış veya üye olunmayan hedef `403 auth.forbidden` döner. Başarılı seçim sadece isteğin oturumuna yazılır. Çıkış ve tenant seçimi önceki tenant'ın erişimi kaybedildikten sonra da çalışır. Çıkış sırasında MFA bekleyen oturum da kendi CSRF kanıtıyla iptal edilebilir.

#### SAML ile kuruluş girişi

`GET /api/v1/auth/saml/providers?tenant=<slug>` etkin sağlayıcıları listeler. `GET /api/v1/auth/saml/{id}/metadata?tenant=<slug>` uygulamanın SP kimliğini ve ACS adresini `application/samlmetadata+xml; charset=utf-8` olarak döndürür. `POST /api/v1/auth/saml/{id}/start` kuruluş ve güvenli yönetim dönüş adresiyle giriş denemesi oluşturur. `POST /api/v1/auth/saml/{id}/acs` form kodlu `SAMLResponse` ve `RelayState` alanlarını kabul eder. İmzalı assertion, tek kullanımlık tarayıcı kanıtı, doğrulanmış kuruluş alan adı ve yerel rol eşlemesiyle kuruluş oturumu açılır. Bkz. [ADR 0844](../adr/0844-saml-organization-sign-in.md) ve [ADR 1167](../adr/1167-verify-http-utf8-media-types.md).

`GET /api/v1/tenant/saml-providers` ve `GET /api/v1/tenant/saml-providers/{id}` kuruluşun SAML bağlantılarını döndürür. `POST` yeni bağlantıyı kapalı oluşturur. `PATCH` güncel `If-Match` ister. Kayıt etkin imza sertifikalarını, giriş adresini, SAML özniteliklerini ve yerel rol eşlemesini içerir. SP kimliği, ACS adresi ve metadata bağlantısı sağlayıcı ayrıntısından okunabilir. Bkz. [ADR 0845](../adr/0845-saml-provider-management.md).

Sağlayıcı ayrıntısı varsayılan kapalı `portalLoginEnabled` ayarını ve sağlayıcı portalına tanımlanacak `portalCallbackUrl` adresini döndürür. Güncel ETag ile ayar değişir. `POST /api/v1/auth/saml/{id}/portal` imzalı, isteksiz yanıtı alır. Geçerli yanıt, aynı tarayıcıya bağlı kısa ömürlü `/portal/confirm` sayfasına yönlendirir. Sayfa hesap ve kuruluşu gösterir. Aynı kökenli açık onaydan sonra kimlik ve rol denetimiyle oturum kurulur. Bkz. [ADR 0850](../adr/0850-saml-identity-provider-initiated-login.md).

ACS, portal dönüşü ve portal onayının POST isteklerinde Fetch Metadata varsa `Sec-Fetch-Mode: navigate` ve `Sec-Fetch-Dest: document` birlikte gerekir. Uygun olmayan bağlam kanıtlar işlenmeden `403` döndürür. Sağlayıcı farklı bir kökenden sayfa gönderimi yapabilir. Portal onayının mevcut köken denetimi ve üstbilgisiz istemcilerin kimlik kanıtı kuralları geçerlidir. Bkz. [ADR 1608](../adr/1608-require-saml-document-navigation.md).

`POST /api/v1/tenant/saml-provider-metadata` bir `{ source: "xml", xml }` ya da `{ source: "url", url }` isteğinden sağlayıcı ayarı taslağı üretir. Uzak kaynak genel HTTPS adresiyle, yönlendirme izlemeden ve en çok 512 KiB içerikle okunur. Yanıtta `idpEntityId`, `entryPoint` ve `certificates` bulunur. Bkz. [ADR 0847](../adr/0847-saml-identity-provider-metadata.md).

`GET /api/v1/me/sessions` hesabın geçerli oturumlarını sayfalar. Kayıtlar kimlik, yöntem, ilk bağlantı IP'si, kısaltılmış tarayıcı bilgisi, başlangıç, bitiş ve geçerli oturum işaretini taşır. `DELETE /api/v1/me/sessions/{id}` aynı hesabın başka bir oturumunu CSRF denetimiyle iptal eder. Bulunmayan, kapanmış veya başka hesaba ait kayıt için aynı 204 yanıtı verilir. Geçerli oturumu kapatmak için çıkış ucu kullanılır. OIDC ve SAML oturumları yalnız aynı kuruluş, sağlayıcı ve sağlayıcı revizyonundaki kayıtları yönetir. Bkz. [ADR 0852](../adr/0852-account-session-management.md).

Genel yönetim oturumuyla başka bir oturumu kapatmak, son on dakika içinde parola, e-posta bağlantısı, geçiş anahtarı veya yerel ikinci faktörle doğrulama ister. `DELETE /api/v1/me/sessions` aynı CSRF ve doğrulama denetimiyle hesabın tüm etkin oturumlarını, çağıran oturum dahil, tek işlemde iptal eder. Başarıda 204 döner ve oturum cookie'leri temizlenir. Doğrulama eskidiyse `403 auth.session_reauthentication_required` döner. Hesap güvenliği yeniden giriş seçeneği sunar. Kullanıcı eylemi hesap güvenliğinden yeniden onaylar. Bkz. [ADR 1139](../adr/1139-require-recent-authentication-to-close-account-sessions.md).

Kuruluş sağlayıcısının oturumunda aynı on dakikalık pencere, yerel ikinci faktörü veya sağlayıcının doğrulanmış zamanını kullanır. `POST /api/v1/auth/{oidc|saml}/reauthenticate` uçları mevcut oturum ve CSRF kanıtıyla çalışır, etkin sağlayıcıyı oturumdan seçer ve yönlendirme URL'si verir. İmzalı dönüş mevcut hesap, tarayıcı, oturum ve sağlayıcı revizyonuyla eşleştiğinde oturum cookie'leri yenilenir ve Hesap Güvenliği açılır. Tekil ve toplu kapatma aynı kuruluş, sağlayıcı ve revizyondaki oturumları kapsar. Bkz. [ADR 1141](../adr/1141-bind-federated-reauthentication-to-current-session.md).

Hesap Güvenliği, bu tarayıcıyı da kapsayan toplu çıkış onaylandıktan sonra önceki sayfayı ve diğer açık pencereleri gizler. Onay penceresi istek sürerken bekleme durumunu bildirir. Hata olursa yeniden deneme ya da gerekli oturum doğrulaması aynı pencereden başlatılabilir. İptal aynı hesap sayfasına döner. Başarıda içerik giriş ekranı açılana kadar gizli kalır. [ADR 1537](../adr/1537-conceal-management-during-account-session-revocation.md)

`GET /api/v1/me/password` güncel genel yönetim oturumuna `{ available, minLength }` döndürür. `POST /api/v1/me/password` aynı oturum, CSRF kanıtı ve `{ currentPassword, newPassword, revokeOtherSessions? }` ile mevcut yerel parolayı yeniler. İsteğe bağlı boolean `revokeOtherSessions` true olduğunda hesabın diğer oturumları aynı işlemde kapatılır. On beş dakikadaki sınırlar IP başına 50, oturum başına 10 istektir. Başarılı istek 204 döndürür ve isteği yapan oturum korunur. Bkz. [ADR 0950](../adr/0950-change-existing-account-password.md) ve [ADR 1127](../adr/1127-close-other-sessions-on-password-change.md).

`PUT /api/v1/me/password`, parolası olmayan hesaba `{ newPassword, revokeOtherSessions? }` ile ilk yerel parolayı ekler. Genel hesap oturumu, tamamlanmış MFA, CSRF kanıtı ve son on dakikada yapılmış doğrulama gerekir. Eski doğrulama `403 auth.session_reauthentication_required`, mevcut parola `409 conflict.password_exists` döndürür. Sınırlar ve parola politikası `POST` ile ortaktır. Oluşturma mümkünse `GET` yanıtı `canCreate: true` içerir. Hesap güvenliği bu durumda parola oluşturma eylemini gösterir. Davet kabul ekranı parolasız üyeye bu yolu açıklar. [ADR 1681](../adr/1681-create-first-account-password.md)

Parola değişikliğinin JSON gövde sınırı 32 KiB'dir. Mevcut ve yeni parolada en çok 1.024 Unicode kod noktası kabul edilir. JSON kaçışları çözüldükten sonra oturum ve parola politikası aynı şekilde uygulanır. [ADR 1589](../adr/1589-accept-json-escaped-password-changes.md)

Hesap güvenliği kullanılabilir yerel parola yöntemi için değiştirme eylemi açar. Asgari uzunluk güncel hesap durumundan okunur. Sınırlar Unicode kod noktası sayısıyla ölçülür. Onay alanı uygulama arayüzünde değerlendirilir. Diğer oturumları kapatma seçeneği başlangıçta işaretli değildir. Başarılı kayıttan sonra kullanıcı aynı sayfada kalır. Seçenek kullanıldıysa cihaz listesi yenilenir. Bkz. [ADR 0954](../adr/0954-account-password-dialog.md).

`GET /api/v1/tenant/password-policy`, `tenant:manage` yetkili kuruluş kullanıcısına `{ minLength }` ve `ETag` döndürür. `PUT` aynı gövdeyi ve güncel `If-Match` başlığını ister. Yeni asgari değer 8–1.024 Unicode kod noktasıdır. Daha düşük kayıtlı değerler 8 olarak uygulanır. Kurulum sihirbazı ve CLI ilk yerel yönetici için en az 8 kod noktası ister. Parola yenilemede 8 ile etkin kuruluşların asgari değerlerinin en yükseği uygulanır. Bu kural daha önce kaydedilmiş parolanın doğrulanmasını etkilemez. Bkz. [ADR 0955](../adr/0955-tenant-password-minimum.md) ve [ADR 1126](../adr/1126-enforce-new-local-password-floor.md).

Kuruluşun Genel ayarları, diğer erişim ilkelerinin yanında güncel parola uzunluğunu gösterir. Düzenleyici, eşzamanlı değişiklikte sunucunun yeni değerini tekrar yükler. Bkz. [ADR 0956](../adr/0956-tenant-password-setting.md).

Eski ihlal şartı bulunduğunda politika yanıtında `legacyBreachRequirement: true` eklenir. Yönetici bu şartı güncel ETag ile `PUT` gövdesinde `clearLegacyBreachRequirement: true` vererek kaldırabilir. Çevrimdışı uzunluk kuralı uygulanmaya devam eder. Bkz. [ADR 0951](../adr/0951-offline-compromised-password-list.md).

`POST /api/v1/tenant/response-encryption/check` yalnız `tenant:manage` izinli kuruluş oturumuna açıktır ve CSRF kanıtı ister. Yalnız etkin veri anahtarının açılabildiğini sınar. `{ status: "ready", version }`, `{ status: "uninitialized" }` veya `{ status: "unavailable" }` döndürür ve sonucu kuruluş denetimine yazar. Bkz. [ADR 0960](../adr/0960-check-active-response-key.md).

`POST /api/v1/tenant/response-encryption/initialize` aynı yönetici izni ve CSRF kanıtıyla ilk anahtarı birincilde hazırlar. Yanıt `{ status: "ready", version }` biçimindedir. Etkin anahtar zaten varsa aynı sürüm döner. İlk oluşturma denetim kaydı yazar. Bkz. [ADR 1098](../adr/1098-initialize-the-local-response-key.md).

Kuruluşun Genel ayarları bu sınamayı açık bir kullanıcı eylemiyle başlatır ve sonucu ilgili kuruluşun ekranında gösterir. Bkz. [ADR 0961](../adr/0961-response-key-check-setting.md).

`GET /api/v1/tenant/scim-credentials` yalnız `tenant:manage` izinli kuruluş oturumuna kimlik, ad, ön ek, oluşturan ve zaman alanlarını sayfalar. `POST` ad ve isteğe bağlı sona erme zamanıyla anahtar çıkarır. `201` yanıtı kayıt üstverisi ve tam belirteci içerir. Aynı aktör ve kuruluşun aynı `Idempotency-Key` ile yaptığı 24 saatlik tekrar aynı yanıtı alır. `DELETE /api/v1/tenant/scim-credentials/{id}` anahtarı iptal eder. Bkz. [ADR 0853](../adr/0853-scim-credential-management-api.md).

SCIM 2.0 liste istekleri bir tabanlı `startIndex` ve 0–200 sonuç boyutu kullanır. Kullanıcı filtresi `userName eq "<değer>"`; grup filtresi `displayName eq "<değer>"` biçimindedir. İşlem ve alan adı büyük/küçük harfe duyarsızdır. Organizasyonun doğrulanmış e-posta alanına ait `userName` SCIM kullanıcı anahtarıdır. Kullanıcı PATCH, `active`, `displayName` ve `externalId` alanlarını günceller. Grup PATCH, `displayName` ve `members` işlemlerini destekler. Desteklenmeyen ifade ve geçersiz gövde SCIM Error biçimindedir. Bkz. [ADR 0854](../adr/0854-scim-wire-contract.md).

Yönetim uygulaması `/admin/account/security` altında açık oturumları kullanıcı dostu cihaz ve giriş bilgileriyle gösterir. Geçerli oturum işaretlenir. Başka bir oturumu kapatmak için kullanıcı onay verir. Bkz. [ADR 0855](../adr/0855-account-session-ui.md).

Kuruluş yöneticisi Genel ayarların Dizin anahtarları bölümünde SCIM belirteçlerini yönetir. Oluşturma penceresinde tam değer kopyalanabilir. Liste yalnız ön ek ve durum bilgisi gösterir. Bkz. [ADR 0857](../adr/0857-scim-credential-management-ui.md).

`/api/v1/plugins/auth-scim/v2` altında `GET /ServiceProviderConfig`, `GET /ResourceTypes` ve `GET /Schemas` RFC 7644 keşif verilerini döndürür. SCIM hizmet belirteci Bearer başlığıyla iletilir. Yanıt içerik türü `application/scim+json` ve önbellek ilkesi `no-store` olur. Keşif yalnız sunucunun bağladığı kaynakları yayımlar. Bkz. [ADR 0858](../adr/0858-scim-discovery.md).

Kuruluşun ağ listesi boş değilse kimlik gerektiren kuruluş HTTP istekleri ve kuruluş seçimi, güvenilir istemci IP'sinin izin verilen CIDR içinde olmasını ister. Reddedilen istek `403 auth.tenant_network_denied` döndürür. Herkese açık form ve genel hesap erişimi aynı şekilde çalışır. Bkz. [ADR 0865](../adr/0865-tenant-http-network-policy.md).

SCIM `/Users` listesi ve ayrıntısı yalnız hizmet belirtecinin kuruluşunu okur. `POST` yeni kayıt oluşturur ve `201` ile `Location` döndürür. `PUT` tam değişim yapar, kullanıcı adı değişmez. `PATCH` desteklenen alanları değiştirir. `DELETE` üyeliği ve kaynak görünümünü kapatır. Yanıtlar SCIM JSON biçimiyle döner. Bkz. [ADR 0868](../adr/0868-scim-user-http-api.md).

SCIM `/Groups`, aynı hizmet belirteciyle listeleme, ayrıntı, oluşturma, tam değiştirme, PATCH ve kapatma sağlar. Yanıtlarda üyeler aynı kuruluşun SCIM kimlikleri ve kanonik `/Users` bağlantılarıyla gösterilir. Kuruluş dışındaki ve kapalı kaynaklar `404` olur. Geçersiz üye ekleme `400 invalidValue`, çakışan grup adı veya dış kimlik `409 uniqueness` döndürür. Hazır eklenti grup şemasını ve kaynak türünü keşifte sunar. Bkz. [ADR 0872](../adr/0872-scim-group-http-api.md).

OIDC ve SAML, ağ listesini kuruluş giriş başlangıcında ve oturum sağlanırken uygular. Gerçek zaman geçidi doğrulanmış TCP/vekil istemci adresini açılışta tutar ve her işte güncel ağ politikasına göre yeniden denetler. Bkz. [ADR 0869](../adr/0869-tenant-sso-realtime-network-policy.md).

`GET /api/v1/tenant/scim-role-mapping` kuruluşun sıralı dizin eşleme kurallarını ve ETag'ini döndürür. `PUT` güncel `If-Match` ile kuralları değiştirir. Eşleme sabit grup kimliği, yerel rol ve isteğe bağlı çalışma alanı izinlerini kullanır. Bkz. [ADR 0871](../adr/0871-scim-role-mapping-settings.md).

Dizinle yönetilen etkin üyelikte ilk eşleşen etkin SCIM grubu yerel rolü belirler. Grup üyeliği veya kurallar değiştiğinde rol aynı işlemde güncellenir. Uygulanabilir kural yoksa sistem görüntüleyici rolü kullanılır. Yönetimden açıkça başka rol atanınca üyeliğin rolünü yönetici devralır. Bkz. [ADR 0875](../adr/0875-scim-membership-role-sync.md).

`GET /api/v1/tenant/network-policy` güncel etkin `{ ipAllowlist }` ve ETag döndürür. `PUT` aynı gövdeyi ve güncel `If-Match` kabul eder. İki uç da `tenant:manage` yetkili kullanıcı oturumu gerektirir. Boş liste ağ kısıtını kaldırır. Dolu liste isteğin güvenilir istemci IP'sini kapsamıyorsa yazım `422 validation.tenant_network_self_lockout` ile reddedilir. Ağ dışındaki diğer politika alanları korunur. Bkz. [ADR 0873](../adr/0873-tenant-network-settings.md).

Genel kuruluş ayarlarında Yönetim ağları bölümü adres listesi ve mevcut erişim durumunu gösterir. Düzenleme bir satırda bir IPv4 veya IPv6 CIDR alır. Yönetici kendi ağını içermeyen listenin kaydedilemediğini düzenlediği metinle birlikte görür. Bkz. [ADR 0876](../adr/0876-tenant-network-settings-ui.md).

Kuruluşun API anahtarı yaş sınırı etkinse süre belirtilmeyen anahtar oluşturulma anından itibaren bu süreyle sona erer. Bitişin sınırı aşması `422 validation.api_key_expiry` döndürür. Politika mevcut etkin anahtarların bitişini yalnız erkene çeker. Süre daha sonra uzatılsa bile önceki bitiş korunur. Bkz. [ADR 0874](../adr/0874-tenant-api-key-age.md).

İlk geçerli SCIM grup kuralındaki çalışma alanı izinleri kullanıcının mevcut izinlerine eklenir. Kural ya da üyelik değiştiğinde yalnız dizin kaynağından gelen izinler eşitlenir. Doğrudan izin yönetim uçları dizin izinlerini düzenlemez. Bkz. [ADR 0877](../adr/0877-scim-workspace-grants.md).

Dizin eşlemesi için `GET /api/v1/tenant/scim-groups?q&cursor&limit` ve `GET /api/v1/tenant/scim-groups/{id}` etkin grubun sabit kimliğini ve adını sunar. `GET /api/v1/tenant/scim-role-options?cursor&limit` etkin, dizine devredilebilir yerel rollerin kimliğini, anahtarını ve adını sayfalar. Üç uç da kuruluş yönetim oturumu gerektirir. Bkz. [ADR 0878](../adr/0878-scim-provisioning-options.md).

Genel kuruluş ayarlarında Dizin rol eşlemesi, ada göre grup seçme, yerel rol değiştirme, öncelik taşıma ve kural kaldırma işlemlerini sunar. Üstteki ilk etkin kural uygulanır. Rol ve sıra düzenlemeleri mevcut çalışma alanı kurallarını korur. Bkz. [ADR 0881](../adr/0881-scim-role-mapping-editor.md).

Kuruluş yöneticisi `GET /api/v1/tenant/api-key-policy` ile `{ maxDays }` ve ETag alır, `PUT` ile güncel `If-Match` altında değeri değiştirir. `null` yeni anahtarlar için yaş sınırını kaldırır. Önceden kısaltılmış bitişler korunur. API anahtarları ekranı bu etkiyi düzenleme sırasında açıklar ve kayıttan sonra listeyi yeniler. Bkz. [ADR 0879](../adr/0879-tenant-api-key-policy-settings.md).

Etkin sistem sahibi `GET /api/v1/members/{id}/sessions` ile başka bir etkin üyenin seçili kuruluştaki oturumlarını sayfalar. `DELETE /api/v1/members/{id}/sessions/{sessionId}` aynı kapsamdaki oturumu kapatır. Özet, yöntem ve zamanları içerir. Genel hesap, başka kuruluş ve sahibin kendi oturumları bu uçlara girmez. Bkz. [ADR 0880](../adr/0880-tenant-member-session-administration.md).

Etkin sistem sahibi `DELETE /api/v1/members/{id}/sessions` ile seçili üyenin, `DELETE /api/v1/tenant/sessions` ile seçili kuruluştaki diğer etkin üyelerin etkin oturumlarını tek işlemde kapatabilir. Başarı 204 döner. Kapatılan oturum varsa kuruluş denetimine tek kayıt ve kapatılan oturum sayısı yazılır. Kuruluş sahibi kendi oturumlarına Hesap Güvenliği’nden ulaşır. Bkz. [ADR 1142](../adr/1142-end-active-organization-member-sessions.md).

Üyeler ekranında kuruluş sahibi başka bir etkin üyenin Oturumlar düğmesini kullanır. Ekran giriş yöntemini, başlangıç ve bitiş zamanını gösterir. Bir oturumun kapatılması onaydan sonra listeyi yeniler. Bkz. [ADR 0883](../adr/0883-tenant-member-session-ui.md).

Kurulumun genel oturum süresinden kısa kuruluş süresi, ilk oturum açılışından ölçülür. Dolunca yönetim ve kuruluş seçimi `403 auth.tenant_session_expired` döndürür; genel hesap ve diğer üyelikler kullanılabilir. Yeniden giriş aynı kuruluş ve yönetim hedefine döner. Bkz. [ADR 0913](../adr/0913-organization-session-duration.md).

Bir hesap aynı anda birden çok yönetim oturumu açabilir. Yeni giriş için oturum sayısı sınırı yoktur. Normal çıkış mevcut WrongForm oturumunu kapatır. Kimlik sağlayıcısı kendi tarayıcı oturumunun süresini ve kapanışını yönetir. WrongForm süresi dolan ya da sağlayıcı kaydı değişen kuruluş oturumu yeni bir OIDC veya SAML giriş akışı gerektirir. Bkz. [ADR 0821](../adr/0821-tenant-bound-oidc-sessions.md) ve [ADR 0843](../adr/0843-tenant-bound-saml-sessions.md).

Genel hesabın devre dışı bırakılması tüm yönetim oturumlarını iptal eder. Hesap yeniden etkinleştirildiğinde cihazlar yeni giriş yapar. Bkz. [ADR 1137](../adr/1137-revoke-sessions-on-account-disable.md).

Kuruluş yöneticisi `GET /api/v1/tenant/session-policy` ile `{ hours, installationHours }` ve ETag alır. `PUT` güncel `If-Match` ile daha kısa bir saat sayısını veya kurulum varsayılanı için `hours: null` kaydeder. Bkz. [ADR 0915](../adr/0915-organization-session-duration-settings.md).

Kuruluş genel ayarları, `tenant:manage` yetkili kullanıcı oturumu için `GET /api/v1/tenant/retention-policy` üzerinden `{ minimumDays, maximumNewRuleDays }` ve ETag döndürür. Aynı uçta `PUT`, güncel `If-Match` ile `{ minimumDays }` kaydeder. `null`, formun kendi süresinin tek başına uygulanmasını sağlar. Pozitif tam sayı, varsa kurulum üst sınırını aşamaz. Aynı değer tekrar gönderildiğinde ayar ve denetim kaydı değişmez. Bkz. [ADR 0924](../adr/0924-tenant-response-retention-floor.md).

Kuruluş yöneticisi `GET /api/v1/tenant/session-policy/idle` ile `{ minutes }` ve ETag alır. Aynı uçta `PUT`, güncel `If-Match` ile 1–525.600 dakika veya kapalı durum için `minutes: null` kaydeder. Toplam süre kendi ucundan yönetilir. Bkz. [ADR 0920](../adr/0920-organization-idle-timeout-setting.md).

Kuruluşta hareketsizlik süresi ayarlanmışsa son yetkili yönetim etkinliği o kuruluş ve oturum için süreyi uzatır. Süre dolunca aynı yeniden giriş akışı devreye girer. Bkz. [ADR 0917](../adr/0917-tenant-session-idle-timeout.md).

Kuruluşun SSO zorunluluğu etkinse doğrulanmış e-posta alanındaki üyeler, kuruluşu seçerken ve yönetim işlemlerinde o kuruluşa bağlı OIDC veya SAML oturumu kullanır. Yerel oturumla kuruluş seçimi ve korumalı uçlar `403 auth.tenant_sso_required` döndürür. Genel hesap oturumu ve kuruluş listesi kullanılabilir, `/me` ilgili kuruluşu etkin olarak göstermez. Açık gerçek zaman bağlantısı sonraki işlemde aynı kuralı uygular. Bkz. [ADR 0884](../adr/0884-tenant-sso-policy-enforcement.md).

Kuruluş seçimi `auth.tenant_sso_required` ile reddedilirse yönetim arayüzü iş hesabıyla giriş bağlantısı gösterir. Bağlantı kuruluş kodunu ve yerel dönüş hedefini taşır. Giriş ekranı mevcut genel oturum açıkken de bu kuruluşun hazır sağlayıcılarını gösterebilir. Bkz. [ADR 0886](../adr/0886-required-work-sign-in-entry.md).

Kuruluş, platform, hesap, kuruluş seçimi ve tam ekran düzenleyici sayfalarında görünür çıkış düğmesi bulunur. Tam ekran düzenleyici sayfası oturumu kapatmadan önce kullanıcıdan onay alır. Diğer sayfalarda düğme isteği doğrudan başlatır ve açık pencereler dahil önceki içeriği gizleyen bir durum ekranı açar. Başarılı istekten sonra giriş ekranı açılır. Başarısız istekte önceki içerik gizli kalır. Kullanıcı yeniden deneyebilir veya aynı sayfaya ve yerel düzenlemelerine dönebilir. [ADR 1138](../adr/1138-sign-out-from-management-editors.md) · [ADR 1526](../adr/1526-conceal-editor-during-sign-out.md) · [ADR 1536](../adr/1536-conceal-management-during-direct-sign-out.md)

Yönetim istemcisi başarılı oturum kapatma yanıtını aynı kökenin diğer sekmelerine kimlik verisi taşımadan bildirir. Bildirimi alan sekme devam eden profil sorgusunu iptal eder, açık diyaloglar dahil yönetim belgesini gizler ve kabuğu yeniden kurar. Yeni yönetim içeriği olağan profil doğrulamasından sonra gösterilir. Sekme yeniden görünür olduğunda profil doğrulanır. Geçmişten geri yüklenen belge, doğrulama bitene dek açık diyaloglarla birlikte gizli kalır. Oturum, kapsam veya kuruluş ve çalışma alanı izin kümeleri değiştiğinde eski belge gizlenir ve yönetim kabuğu yeniden kurulur. Yalnız izinlerin sırası değiştiğinde mevcut görünüm korunur. [ADR 1155](../adr/1155-revalidate-restored-admin-sessions.md) · [ADR 1183](../adr/1183-conceal-management-after-confirmed-logout.md) · [ADR 1501](../adr/1501-refresh-management-after-permission-changes.md)

Kuruluş yönetim oturumu `GET /api/v1/tenant/sso-policy` ile `{ required, hasVerifiedDomain, hasProvider }` ve ETag alır. `PUT` güncel `If-Match` ile `{ required }` kaydeder. Etkinleştirme doğrulanmış alan ve kullanılabilir hazır OIDC/SAML sağlayıcısı ister. Kurala girecek yerel oturum önce kuruluş sağlayıcısıyla giriş yapmalıdır. Bkz. [ADR 0887](../adr/0887-tenant-sso-policy-settings.md).

Genel ayarlardaki İş hesabı politikası kartı, doğrulanmış alan ve hazır sağlayıcı eksiklerini gösterir. Kurala girecek yerel yöneticiye aynı kuruluş ve ayar ekranına dönen iş hesabı bağlantısı sunar. Bkz. [ADR 0889](../adr/0889-tenant-sso-policy-ui.md).

Betik taslakları seçili kuruluşta `tenant:manage` yetkili kullanıcı oturumu ister. `GET /api/v1/tenant/scripts?cursor&limit` kaynak içermeyen betik özetlerini sayfalar. `POST /api/v1/tenant/scripts` `{ kind, name, source }` ile taslağı ve birinci sürümü oluşturur, özet, ETag ve `Location` döndürür ve `Idempotency-Key` destekler. `GET /api/v1/tenant/scripts/{id}` özet, en yeni kaynak sürümü ve ETag döndürür. Aynı betiğin `/versions?cursor&limit` yolu kaynak içermeyen geçmişi yeni sürümden eskiye sayfalar. `/versions/{version}` ilgili kaynağı döndürür. `POST /versions` güncel `If-Match` ve `{ source }` ile yeni sürüm ekler, özet, ETag ve `Location` döndürür. En yeni kaynakla aynı içerik yeni sürüm oluşturmaz. Arşivli betik düzenlenemez. Kaynak geçerli Unicode olup en fazla 32 KiB UTF-8 içerir. Yanıtlar önbelleğe alınmaz ve denetim olayında kaynak saklanmaz. Bkz. [ADR 0891](../adr/0891-tenant-script-draft-api.md).

Betik yönetimi, kaynak sürümleri ve etkin sürüm işaretini kuruluşun atanmış veritabanından okur ve yazar. Yetki ve denetim birincildedir. Aynı oluşturma isteği atanmış hedefin tekrar kaydını kullanır. Bkz. [ADR 1019](../adr/1019-route-organization-script-management.md).

Etkin MFA politikası, tüm üyeler veya güncel sabit rol anahtarı listesinde bulunan üyeler için izin verilen doğrulanmış yöntemi ister. Birincil kullanıcı doğrulamalı geçiş anahtarı geçiş anahtarı yöntemi olarak kabul edilir. Kurtarma kodu ve yöntemi bilinmeyen eski doğrulama kuruluş kuralını karşılamaz. Kuruluş seçimi ve kapsamlı yönetim istekleri `403 auth.tenant_mfa_required` döndürür, gerçek zaman erişimi kapanır ve genel hesap kullanılabilir kalır. Kurulum varsayılanı isteğe bağlıdır. Bkz. [ADR 0892](../adr/0892-tenant-session-mfa-policy.md).

OIDC ve SAML girişleri başlangıçta tek faktör olarak değerlendirilir. Sağlayıcının beyan ettiği doğrulama yöntemi, gücü veya zamanı yerel MFA kanıtı sağlamaz. Kuruluş gerektiğinde yerel yöntemi ister. Bkz. [ADR 0821](../adr/0821-tenant-bound-oidc-sessions.md) ve [ADR 0843](../adr/0843-tenant-bound-saml-sessions.md).

OIDC dönüşü, SAML ACS ve onaylanmış SAML portal girişi kayıtlı TOTP faktörü olan hesabı yerel MFA adımına yönlendirir. Bekleyen oturum profil ve korumalı yönetim uçlarına erişemez. Kuruluşun izin verdiği TOTP doğrulaması oturum cookie'lerini yeniler ve ilk kuruluş kapsamını korur. Bkz. [ADR 1270](../adr/1270-verify-federated-mfa-with-keycloak.md).

Yönetim arayüzündeki Betikler sayfası tür ve adla taslak oluşturur, JavaScript kaynağını Codeshine ile vurgular ve geçmiş sürümleri salt okunur gösterir. Dolaylı eşzamanlılık hatasından sonra yönetici sunucudaki son sürümü yükleyip kendi metnini düzenlemeye devam edebilir. Bkz. [ADR 0893](../adr/0893-tenant-script-editor.md).

`POST /api/v1/tenant/scripts/preview` seçili kuruluşta `tenant:manage` yetkili kullanıcı oturumu ister. Gövde `{ source, inputJson, locale }` taşır. Kaynak 32 KiB, JSON girdisi 64 KiB ile sınırlıdır. Yanıt `{ ok: true, outputJson }` veya `{ ok: false, code }` biçimindedir. Girdi, kaynak ve çıktı denetim ya da depolamaya yazılmaz. Yönetici dakikada 10, kuruluş dakikada toplam 30 deneme çalıştırabilir. Bkz. [ADR 0894](../adr/0894-tenant-script-test-input.md).

Kuruluş seçimi `auth.tenant_mfa_required` döndürürse kullanıcı, genel oturumu açıkken aynı kuruluş ve yönetim hedefine bağlı yeni giriş başlatabilir. Yönetim arayüzü hazır giriş yöntemlerini ve genel hesap güvenlik ayarlarını sunar. Bu bağlantı kuruluş erişimini yalnız sunucunun doğruladığı oturumla tamamlar. Bkz. [ADR 0895](../adr/0895-tenant-mfa-sign-in-entry.md).

`POST /api/v1/tenant/scripts/{id}/activation` seçili kuruluşta `tenant:manage` yetkili kullanıcı oturumu, güncel `If-Match` ve `{ version }` kabul eder. Etkinleştirilen değişmez sürüm özetin `activeVersion` alanında görünür. Kaynak yalıtılmış çalışma zamanında varsayılan bir fonksiyon sunmalıdır. Denetim fonksiyon gövdesini çağırmaz. Deneme ve doğrulama ortak hız sınırını kullanır. Daha yeni taslak, etkin sürümü korur. Bkz. [ADR 0896](../adr/0896-active-tenant-script-version.md).

`GET /api/v1/tenant/mfa-policy` yönetim oturumuna `{ requirement, methods, availableMethods }` ve ETag döndürür. `PUT` güncel `If-Match` ile `{ requirement, methods }` kabul eder. Etkin kural seçili etkin rol anahtarlarını ve hazır doğrulama yöntemlerini gerektirir. Kapsanan yöneticinin oturumu yeni kuralı karşılamalıdır. Etkin SSO kuralı varken zorunlu MFA TOTP'ye izin verir. SSO etkinleştirilirken de aynı koşul aranır. Bkz. [ADR 0897](../adr/0897-tenant-mfa-settings.md).

Betik editörü oluşturulan son taslak ve etkin sürüm numaralarını birlikte gösterir. Kuruluş yöneticisi son kaydı veya geçmişteki bir sürümü onaylayarak etkinleştirir. Düzenleme alanındaki metin etkinleştirme sırasında korunur. Bkz. [ADR 0898](../adr/0898-tenant-script-activation-ui.md).

`GET /api/v1/tenant/mfa-role-options?cursor&limit` yönetim oturumuna etkin kuruluş rollerinin anahtarı ve görünen adını sayfalar. Genel ayarlar, kuruluş kapsamı ve hazır doğrulama yöntemlerini seçtirir. Kaydeden yönetici yeniden doğrulama isterse aynı kuruluşa ve ayarlara dönüş bağlantısı görünür. Bkz. [ADR 0901](../adr/0901-tenant-mfa-policy-ui.md).

Form veya gönderi kaldırma, ilgili açık saklama kilidinde `409 conflict.legal_hold` döndürür. Form kilidi altındaki gönderileri kapsar. Açık gönderi kilidi ilgili formun da kaldırılmasını engeller. Ret, yetki ve güncel revizyon denetiminden sonra hedef kimliğiyle denetlenir. Bkz. [ADR 0903](../adr/0903-legal-hold-manual-removal.md).

Atanmış bir form veya yanıtın arşivleme veya gizleme işlemi güncel kaydı, revizyonu ve açık kilidi atanmış veritabanında değerlendirir. Üyelik, çalışma alanı yetkileri ve ret denetimi birincilde kalır. Bkz. [ADR 1046](../adr/1046-honor-assigned-legal-holds-during-manual-removal.md).

Kişisel veri silme onayında herhangi bir hedefin veya ait olduğu formun açık saklama kilidi varsa `POST /api/v1/gdpr-requests/{id}/erase` `409 conflict.legal_hold` döndürür ve ret denetlenir. İşçi anonimleştirme ve her özel dosya adımından önce aynı engeli yeniden denetler. Geç gelen kilitte istek başarısız olarak işaretlenir ve bırakmadan sonraki güncel onayla devam edebilir. Bkz. [ADR 0905](../adr/0905-legal-hold-privacy-erasure.md). Anonimleştirme kararı verilirken açılan yeni kilit işlemin bitmesini bekler. Bkz. [ADR 1694](../adr/1694-make-new-holds-wait-for-removal-decisions.md).

Birincildeki gizlilik silme işçisi, anonimleştirme, özel dosya yazımı ve başarısızlık kaydı sırasında kuruluşun ortak veritabanında olduğunu doğrular. Ayrı veritabanına geçmiş bir kuruluş için birincilde kalmış iş dosyaya veya kayda dokunmaz. Bkz. [ADR 1045](../adr/1045-stop-retained-privacy-erasure-jobs-after-assignment.md).

Sunucu gönderim doğrulaması ve onay çıktısı, yayımlanmış formun betik kilidindeki kuruluş fonksiyonlarını kullanır. Kilit fonksiyon adı, kimlik, tamsayı sürüm ve SHA-256 özeti içerir. Kaynak eşleşmezse gönderim `503` döndürür. Bkz. [ADR 0906](../adr/0906-pinned-tenant-functions-on-submit.md).

Yeni gönderim veya düzenleme denemesinde uzak doğrulayıcılar yeniden çalışır. Aynı doğrulayıcı ve eşleşen parametrelerin sonucu yalnız o denemede, onay çıktısı hesaplanırken de kullanılabilir. Tamamlanmış gönderim makbuzunun idempotent tekrarı mevcut kaydı okur. Bkz. [ADR 1272](../adr/1272-scope-remote-validation-results-to-submission-attempt.md).

Gönderim ve yanıt düzenleme, özgün yayının `tenant/<ad>` kilidindeki kuruluş doğrulayıcısını kullanır. Başarısız doğrulama `422`, eksik kaynak veya çalıştırma hatası `503` döndürür. Hata yanıtı betiğin kaynağını, çıktısını veya yanıt değerini içermez. Bkz. [ADR 0929](../adr/0929-synchronous-tenant-validator.md) ve [ADR 0930](../adr/0930-published-tenant-validator-lock.md).

`GET /api/v1/tenant/legal-holds?status&cursor&limit` seçili kuruluşun açık veya bırakılmış kilit özetlerini sayfalar. `POST` `{ subjectType, subjectId, reason }` ile kilit açar, ETag ve `Location` döndürür ve `Idempotency-Key` destekler. `GET /api/v1/tenant/legal-holds/{id}` korumalı gerekçe ve ETag döndürür. `POST /api/v1/tenant/legal-holds/{id}/release` güncel `If-Match` ile aktör ve zamanı bir kez kaydeder. Tüm uçlar `gdpr:manage` yetkili kuruluş kullanıcı oturumu ister. Denetim ve tekrar kaydı gerekçeyi içermez. Yönetim arayüzü bu uçları Gizlilik ayarlarında kullanır; liste gerekçeyi istemez ve bırakma işlemi ayrıntı ekranındaki güncel ETag ile onaylanır. Bkz. [ADR 0907](../adr/0907-tenant-legal-hold-management.md).

Atanmış veritabanı saklama kilidi liste ve ayrıntı okumalarını sunar. Birincil veritabanı etkin kuruluşu, kullanıcı oturumunu ve `gdpr:manage` yetkisini doğrular. Bkz. [ADR 1042](../adr/1042-read-legal-hold-history-on-the-assigned-database.md).

Kilit açma, bırakma ve oluşturma tekrar kaydı aynı atanmış veritabanını kullanır. `legal_hold.created` ve `legal_hold.released` olayları yalnız hedef türü ve kimliğini içerir. Birincil denetim satırı olay kimliğine bağlanır. Bkz. [ADR 1047](../adr/1047-manage-legal-hold-mutations-on-the-assigned-database.md).

Geçerli form oturumunun başlangıç, yeniden açma, dil değiştirme ve devam JSON'u, kilit boş değilse `registry.tenantScripts` altında yalnız bağlanan fonksiyon adını ve kaynak metnini taşır. İlk HTML ve genel yayın künyesi bu kaynağı içermez. Bootstrap eklenti hook'u kaynak demetinden ayrı çalışır. QuickJS-WASM yalnız bu demeti alan formda yüklenir. Bkz. [ADR 0908](../adr/0908-pinned-tenant-functions-in-runtime.md).

Geçerli yanıt düzenleme bağlantısı da aynı kapsamla `tenantScripts` alır. Betik kullanan yayınların seçenek ve düzenleme değerlendirmesi sunucuda aynı kilitten çalışır. Bkz. [ADR 0911](../adr/0911-published-functions-in-response-edit.md).

Yönetim taslak denetimi `POST /api/v1/forms/{id}/check` aynı kuruluşun etkin fonksiyon imzalarını kabul eder. Denetim yanıtı kaynak metni içermez. Bkz. [ADR 0912](../adr/0912-active-script-signatures-in-draft-check.md).

`GET /api/v1/forms/{id}/draft/preview-functions?rev=…` seçili kuruluşta form düzenleme yetkili kullanıcı oturumu ister. Kaydedilen revizyonun yalnız kullanılan etkin fonksiyonlarını `{ rev, scripts: [{ name, source }] }` biçiminde, önbelleksiz döndürür. Değişen revizyon `409` döner. Dar WebAssembly izni yalnız uygun `/admin/forms/{id}/builder/preview` belgesine atanır. Bkz. [ADR 0914](../adr/0914-organization-script-editor-preview-policy.md).

Yönetim denetimi ve önizleme atanmış taslak, blok, veri kümesi, medya ve etkin betikleri kullanır. Yanıt düzenleyicisi atanmış özgün yayındaki betik sürümünü açar. Kuruluş, çalışma alanı, izin ve etkin eklentiler birincilde denetlenir. Bkz. [ADR 1016](../adr/1016-route-builder-checks-and-preview.md).

### 4.2 Tenant yönetimi (Faz 1)

| Metot ve yol | İzin |
| --- | --- |
| `GET/PATCH /api/v1/tenant` | `tenant:read` / `tenant:manage` |
| `GET /api/v1/tenant/usage` | `tenant:read` |
| `GET/POST /api/v1/members`, `GET/PATCH/DELETE /api/v1/members/:id` | `members:manage` |
| `POST /api/v1/invitations/accept` | — (davet kanıtı, Bearer başlığı) |
| `GET/POST /api/v1/roles`, `GET/PATCH/DELETE /api/v1/roles/:id` | `roles:manage` |
| `GET/POST /api/v1/workspaces`, `GET/PATCH/DELETE /api/v1/workspaces/:id` | `workspaces:manage` |
| `GET/POST /api/v1/workspaces/:id/grants`, `GET/PATCH/DELETE /api/v1/workspaces/:id/grants/:grantId` | `workspaces:manage` |
| `GET/POST /api/v1/api-keys`, `DELETE /api/v1/api-keys/:id` | Tenant oturumu ve `apikeys:manage` |
| `GET /api/v1/plugins`, `GET /api/v1/plugins/:id` | `plugins:read` — kurulu eklentiler, tenant'ta etkinlik, config şeması (JSON Schema) |
| `GET /api/v1/admin-pages` | Kuruluş üyesinin yönetim oturumu — `{ tenantId, pages }`. Etkin ve doğrulanmış builder paketi olan, sayfanın kuruluş düzeyindeki yetkisini karşılayan kayıtları döndürür. Her kayıt `pluginId, id, path, title, moduleUrl, nav?` taşır. Yanıt saklanmaz. Bkz. ADR 1431. |
| `PATCH /api/v1/plugins/:id` | `plugins:manage` — `{ enabled, config }` |
| `PUT /api/v1/plugins/:id/secrets/:name` | `plugins:manage` |
| `GET/POST/PATCH/DELETE /api/v1/themes` | `themes:manage` (Faz 3) |
| `GET/POST/DELETE /api/v1/domains`, `POST /domains/:id/verify` | `domains:manage` (Faz 3) |
| `GET /api/v1/audit` | `audit:read` |
| `GET /api/v1/audit/verify` | `audit:read` |

Yönetim uygulaması genel ayarlar ile `/admin/settings/members`, `/admin/settings/roles`, `/admin/settings/workspaces` ve `/admin/settings/api-keys` ekranlarında etkin tenant kimliğini isteğe bağlar. Düzenlemeler açıldığında alınan ETag ile gönderilir. Sürüm uyuşmazlığında sunucudaki değeri yeniden okumak kullanıcı eylemidir. Oluşturulan API anahtarı kapatılana kadar sonuç ekranında gösterilir. Anahtar tarayıcının kalıcı depolamasına yazılmaz.

`GET /api/v1/audit`, etkin tenant'ın denetim kayıtlarını azalan `seq` sırasıyla sayfalar. Öğeler `{ id, seq, occurredAt, actor: { type, id }, action, subject: { type, id }, data, sourceEventId }` biçimindedir. `seq` ondalık metindir. `filter` nesnesinin isteğe bağlı `{ actor: { type?, id? }, action?, from?, to?, subject: { type?, id? } }` alanları birlikte uygulanır. `from` dahil, `to` hariç ISO 8601 zamanıdır. Tarih filtreleri milisaniye hassasiyetini ve `±15:59` aralığındaki UTC farklarını destekler. Geçersiz alanlar veya ters zaman aralığı `422` döner. Devam sayfası aynı filtreyle istenir. Platform denetim kayıtları bu tenant ucunda görünmez. Panel olay kodunu okunur adla gösterir. Kişi, form, rol ve çalışma alanı adlarını bu uçtan değil, üyenin izinli olduğu liste uçlarının ilk sayfalarından alır; bulunamayan kayıt kimliğiyle görünür.

`GET /api/v1/audit/verify` etkin kuruluşun zincirini doğrular. İsteğe bağlı `from` ve `to` pozitif ondalık sıra numarasıdır, iki sınır da dahildir. Belirtilmeyen sınırlar aralığı o yönde açık bırakır. Yanıt `{ from, to, firstBrokenSeq }` biçimindedir. Boş sınırlar ve sorun bulunmadığında ilk sorun sırası `null` döner. Ters aralık ve tekrar edilen sınır `422` döner. Denetim ekranı tek düğmeyle etkin kuruluşun bütün zincirini kontrol eder. Bkz. [ADR 0797](../adr/0797-audit-chain-verification.md).

Yönetim denetim ekranı eylem, aktör türü ve kimliği, kayıt türü ve kimliği ile zaman aralığını birlikte uygular. Tarayıcı saat diliminde girilen değerler ISO 8601 UTC'ye çevrilir. Uygulama veya temizleme, ilk sayfadan başlar. Devam isteği son uygulanan filtreyi taşır. Tenant değişiminde filtre formu başlangıç durumuna döner.

`GET /api/v1/plugins`, kimliğe göre artan sırada `{ items, nextCursor }` döner. Öğeler `{ id, version, status, displayName, description, dependsOn, configuredEnabled, enabled, configSchema, config, secrets }` taşır. `configuredEnabled` saklanan tercihi, `enabled` kurulum ve tüm bağımlılıklar dikkate alındığında etkinliği gösterir. Kaldırılmış bir eklenti, tenant kaydı varsa görünür. `configSchema` yalnız tenant yazımına açık kapsamda JSON Schema'dır, diğer durumda `null` olur. `config` kaydedilmiş tenant girdisidir. Platform ayarları yanıta katılmaz. `secrets` onaylı tenant sırlarının `{ name, label, configured }` metadata'sını taşır.

`PATCH /api/v1/plugins/:id`, `enabled` ve `config` alanlarından en az birini alır ve güncel öğeyi döner. Verilen `config` önceki tenant girdisinin tamamını değiştirir. Sunucu bu girdiyi, varsa platform değerleriyle birleştirip çalışan adayın vld şemasıyla doğrular. Ayarlar eklenti tenant'ta kapalıyken hazırlanabilir. Etkinleştirme geçerli ayarlar, hazır ve onaylı kurulum ile tenant'ta etkin doğrudan ve dolaylı bağımlılıklar gerektirir. Etkin bir bağımlıyı bozacak kapatma `409 conflict.plugin_in_use`, eksik etkin bağımlılık `409 conflict.plugin_dependency`, hazır olmayan kurulum `409 conflict.plugin_unavailable` döner. Kapatma ayarları ve sırları korur. Tekrarlanan aynı etkinlik ve ayar yazımı yeni olay üretmez.

`PUT /api/v1/plugins/:id/secrets/:name`, `{ value }` alır ve `204` döner. Yalnız hazır eklentinin izin verilen tenant sırları yazılabilir. Listede sır içeriği yer almaz. Tenant yazımları ve `plugin.enabled`, `plugin.disabled`, `plugin.config_updated`, `plugin.secret_updated` olayları aynı transaction'da işlenir.

Yazma denetleyicisi kayıtlıysa API önce güncel kuruluş yetkisini ve eklenti kurulumunu doğrular ve mevcut sır kaydını karşılaştırmak üzere okur. Sır doğrulaması yazma transaction'ı dışında yapılır. Kabul edilmeyen değer `422 validation.plugin_secret` döndürür. Kurulum ya da doğrulayıcı değişirse işlem yeniden denenebilir bir çakışma döndürür. Başarılı doğrulama sonrasında yetki tekrar denetlenir. Sadece doğrulama başındaki kayıt hâlâ güncelse sır ile güncelleme olayı birlikte yazılır. Eşzamanlı bir yazma kaydı değiştirdiyse `409 conflict.stale` döner. [ADR 1560](../adr/1560-validate-the-pdf-signing-identity-before-storage.md) · [ADR 1652](../adr/1652-preserve-concurrent-validated-secret-writes.md)

Eklenti ayrıntısı GET ve başarılı PATCH, güncel tenant gösterimi için güçlü `ETag` döndürür. PATCH `If-Match` verilmişse transaction içinde doğrular. Yönetim uygulaması ayrıntıda alınan etiketi gönderir ve eski gösterimde `409 conflict.stale` alır. Yönetim formu JSON Schema'nın basit özellikleri için tipli alanlar, bileşik değerler için JSON girişi gösterir. Tam JSON görünümü de düzenlenebilir. Varsayılanlar ve devralınan değerler açık bir tenant girdisi eklenene kadar saklanmaz. Formda boş bırakılan veya "Varsayılan" seçilen ayar tenant girdisini kaldırır; şema varsayılanı biliniyorsa alanın altında yazar. Boş metin yalnız JSON görünümünden saklanır. Sırlar ayrı formdan yazılır ve yeniden açıldığında giriş boştur.

Eklenti ayarları kaydedildiğinde liste yenilenir. Geç tamamlanan kayıt, aynı eklenti için sonradan açılan ayar penceresini kapatmaz veya yeni form girdilerini sıfırlamaz. Bkz. [ADR 1654](../adr/1654-bind-plugin-save-to-its-editor.md).

`GET /api/v1/tenant`, etkin tenant için `{ id, slug, name, status, planId, createdAt, updatedAt, settings: { locale, timezone, branding: { primary, primaryContrast } } }` döner. Eksik veya geçersiz eski genel ayarlar için `en`, `UTC` ve her renk için `null` döner. `null`, varsayılan tema rengini kullanır.

`PATCH /api/v1/tenant` gövdesi `{ name?, settings?: { locale?, timezone?, branding?: { primary?, primaryContrast? } } }` olur. En az bir alan istenir. Dil BCP 47 etiketi, saat dilimi IANA adı, renkler üç veya altı basamaklı hex ya da `null` olur. Hex değerleri küçük harfe dönüştürülür. Gönderilen alanlar iç içe kısmi güncellenir. Faz 1 genel ayarları dışındaki kalıcı ayarlar korunur. GET ve başarılı PATCH `ETag` döndürür. PATCH bir güçlü `If-Match` ister. Tenant ve platform uçları aynı tenant revizyonunu kullanır. Gerçek değişiklik `tenant.updated` olayıyla aynı transaction'da yazılır.

`GET /api/v1/tenant/usage` `{ planId, planName, limits, usage, storage }` döner. `planName`, planın platformdaki görünen adıdır. `limits`, platform planının altı kota alanını içerir ve `null` sınırsızdır. `usage.members`, aktif üyelerin ve süresi dolmamış davetlerin toplamıdır. `usage.forms`, etkin içerik veritabanındaki kuruluşun silinmemiş form sayısıdır. `usage.submissionsPerMonth`, aynı veritabanındaki geçerli UTC ayının kabul sayısıdır. `storage.retainedBytes` ve `storage.reservedBytes` aynı veritabanından ondalık metin olarak döner. `usage.storageBytes`, saklanan baytları güvenli JSON tamsayısı aralığında sayı olarak, bunun üstünde `null` olarak döndürür. Kuruluşun Genel ayarları kullanım sayılarını, plan sınırlarını ve yanıtların UTC dönemini gösterir. Başka bir ölçümün kaynağı devreye girene kadar karşılık gelen `usage` alanı `null` döner. Üyelik kullanımının plan sınırını aşması mevcut üyelikleri etkilemez. Üç uç da `Cache-Control: no-store` taşır.

Üye listesi kimliğe göre cursor ile sayfalanır ve aktif veya davetli üyelikleri içerir. Üyelik biçimi `{ id, userId, email, name, roleId, status, createdAt }` olur. Profil alanları yalnız etkin tenant'ın bu üyelikleri için okunur. Liste ve ayrıntı yanıtları önbelleğe alınmaz.

`POST /api/v1/members` `{ email, roleId }` alır. E-posta kırpılır ve küçük harfe çevrilir. `201` yanıtı `{ id, roleId, status: 'invited', expiresAt }` olur ve `Idempotency-Key` desteklenir. Rol ve etkin grant kapsamı aktörün doğrudan tenant izinleriyle sınırlıdır. Aktif üye yeniden davet edilirse `409` döner. Yeni davet aynı tenant ve kullanıcıya ait önceki davet bağlantısını geçersiz kılar. Aktif üyelikler ve süresi dolmamış davetler üye kotasında yer tutar. Davet bildirimi `invite` şablonuyla kuyruğa alınır. Yanıtta token gösterilmez.

Bildirim sağlayıcısı yapılandırılmamışsa yeni davet isteği `503 plugin.unavailable` döner. Önceden çıkarılmış geçerli bağlantılar kabul edilebilir. Açık bildirim işleri sağlayıcı geri gelene kadar olay yeniden deneme politikasına tabidir.

`POST /api/v1/invitations/accept` 48 saatlik, tek kullanımlık davet kanıtını `Authorization: Bearer <token>` başlığından tüketir ve `204` döner. Yönetim uygulaması ve JavaScript SDK'sı bu isteği oturum çerezi veya CSRF başlığı olmadan gönderir. İstemci IP'si başına 15 dakikada 50 deneme kabul edilir. Eksik, hatalı, eski veya iptal edilmiş kanıt `404`, doğru bağlantının tenant'ı askıdaysa `403 tenant.suspended`, yeni plan aktif üyeliğe izin vermiyorsa `402 quota.members` döner. Kabul davete bağlı hesabın üyeliğini etkinleştirir. Oturum veya kimlik doğrulama çerezi üretmez. Alıcı normal kimlik akışı ile giriş yapar ve tenant'ı seçer. E-posta bağlantısı yönetim davet sayfasına token'ı fragment olarak taşır. [ADR 1135](../adr/1135-invitation-activation-is-separate-from-sign-in.md) · [ADR 1545](../adr/1545-send-invitation-proofs-in-headers.md)

Aynı sekmede yeni davet bağlantısı açıldığında yönetim ekranı yeni bağlantının onayını gösterir. Önceki bağlantının bekleyen yanıtı yeni ekranı değiştiremez. Kabulün başarılı olduğu güncel bağlantının adres parçası temizlenir. [ADR 1544](../adr/1544-keep-invitation-confirmation-bound-to-the-current-link.md)

Ayrıntı GET ve başarılı PATCH `ETag` döner. PATCH `{ roleId }` ister. PATCH ve DELETE tek güçlü `If-Match` değeri ister. Eski etiket `409 conflict.stale`, başka tenant'taki veya kaldırılmış kayıt `404` döner. Aktörün doğrudan tenant izinleri, mevcut ve hedef rolün izinlerini, bu rollere ve kullanıcıya ait etkin çalışma alanı grant'lerini kapsamalıdır. Son aktif sistem `owner` üyeliğinin rolünü değiştirmek veya üyeliğini kaldırmak `409 conflict.last_owner` döner.

DELETE `204` döner, üyeliği kaldırılmış olarak işaretler, davet token özetini temizler ve bu tenant'ta üyeye doğrudan verilmiş grant'leri ve üyeye ait API anahtarlarını iptal eder. Üyelik değişimi ve ilgili olay aynı transaction'da yazılır. Değişiklik gerçekleştiğinde rol ataması `member.updated`, kaldırma `member.removed` üretir. Kaldırma olayı bağlı erişim iptallerini de temsil eder.

Rol uçları aktif tenant kapsamında çalışır. Liste kimliğe göre cursor ile sayfalanır. Kayıt biçimi `{ id, key, name, permissions, isSystem }` olur. Oluşturma `{ key, name, permissions }` alır ve `201` döner. `key` 2–48 karakterlik küçük harf, rakam ve tire anahtarıdır. Tenant içinde tekildir. Beş sistem rolü anahtarı ayrılmıştır. `Idempotency-Key` başarılı oluşturmayı aktör ve tenant kapsamında 24 saat tekrarlar.

Ayrıntı GET ve başarılı PATCH `ETag` döner. PATCH `{ name?, permissions? }` alır. PATCH ve DELETE tek güçlü `If-Match` değeri ister. Eski etiket `409 conflict.stale` döner. Geçerli sistem rolleri okunabilir. Sistem rolleri değiştirilmek veya arşivlenmek istendiğinde `409 conflict.system_role` döner.

Rol izinleri katalogdaki benzersiz izinlerden seçilir. Aktör yalnız kendi tenant izinlerinin alt kümesini verebilir ve mevcut izinleri bu kapsamda olan rolleri yönetebilir. Aktif veya davetli üyenin rolü ve çalışma alanı yetkisine bağlı roller arşivlenemez. Kullanılmayan özel role DELETE `204` döner ve rolü arşivler. Arşivlenen rol listede görünmez ve anahtarı ayrılmış kalır.

Çalışma alanı listesi `{ id, parentId, name, createdAt }` kayıtlarını döndürür. Oluşturma `{ parentId, name }` ister. PATCH `{ parentId?, name? }` kabul eder. Üst alan aynı tenant'ın etkin ağacında olmalıdır. Kökler yeniden adlandırılabilir ve yerinde kalır. Döngü oluşturan taşıma reddedilir. Silme aktif alt alanı veya grant'i olmayan yaprağı arşivler. Arşivli alanlar listelenmez ve miras yoluna katılmaz.

Grant oluşturma `{ principalType: 'user' | 'role', principalId, permissions }` ister. Hedef, aynı tenant'ta aktif üye veya aktif rol olmalıdır. Her hedef ve alan çifti için yeni aktif grant tekildir. PATCH `{ permissions }` ile aynı atamayı günceller. DELETE atamayı iptal eder. İptal etkin listeden ve izin hesabından çıkar. Grant yönetimi, aktörün doğrudan tenant izinlerinin alt kümesiyle sınırlıdır. Alan oluşturma, taşıma ve arşivlemede etkilenen üst zincirlerdeki grant'ler de aktörün doğrudan izinleri içinde olmalıdır.

Çalışma alanı ve grant listeleri cursor kullanır. Oluşturma uçları `Idempotency-Key` destekler. Yeni grant kimliği `grt_<ulid>` biçimindedir. Eski URL güvenli grant kimlikleri okunabilir. Ayrıntı GET ve başarılı PATCH `ETag` döner. PATCH ve DELETE tek güçlü `If-Match` ister. Arşivlenen alanın ve iptal edilen grant'in geçmiş kaydı korunur.

API anahtarı oluşturma `{ name, scopes, expiresAt? }` alır. Kapsamlar boş olmayan, benzersiz katalog izinleridir ve aktörün doğrudan tenant izinlerinin alt kümesi olmalıdır. `expiresAt` verilirse gelecekteki ISO tarihidir. `201` yanıtı `{ key: { id, name, prefix, scopes, createdBy, createdAt, expiresAt, lastUsedAt, revokedAt }, token }` olur. Token oluşturma yanıtında ve aynı aktörün geçerli idempotent tekrarında gösterilir. Liste cursor kullanır ve yalnız anahtar metadatasını döndürür. İptal `204` döner ve tekrarlanabilir.

Bearer token `wf_live_<base64url-entropy>.<tenantId>` biçimindedir. Tenant kimliği yalnız RLS kapsamını kurar, erişim token özetinin eşleşmesini gerektirir. Bir `Authorization` başlığı verildiğinde başarısız Bearer doğrulaması `401` döner. Doğrulanmış anahtarın kapsamı, aktif sahibinin güncel doğrudan tenant izinleriyle kesişir. Askıya alınmış tenant'ın geçerli anahtarı `403 tenant.suspended` döner. Anahtar yanıtları önbelleğe alınmaz.

#### Google Sheets kuruluş bağlantısı (Faz 8)

Bu uçlar yalnız HTTPS kurulum adresinde, Google OAuth istemci kimliği ve sırrı yapılandırıldığında açılır. Her uç etkin bir `tenant:manage` tarayıcı oturumu gerektirir. OpenAPI sözleşmesi baştan yayımlanır. OAuth ayarı olmadan uçlar 404 döner. Dönüş ve sayfa keşfi yalnız GET ile işlenir.

Varsayılan rollerden kuruluş sahibi `tenant:manage` yetkisine sahiptir. Paketli OpenAPI denetimi dört kuruluş ve iki form ucu için iki kuruluşta beş varsayılan rolün HTTP kanıtını ister (ADR 1469).

- `GET /api/v1/tenant/google-sheets` bağlantı durumunu ve varsa seçili dosyanın `spreadsheetId` değerini verir.
- `POST /api/v1/tenant/google-sheets/authorize`, CSRF kanıtı ve `{ spreadsheetId }` alır, `{ authorizationUrl }` ve beş dakikalık, tarayıcıya bağlı bir çerez döndürür.
- `GET /api/v1/tenant/google-sheets/oauth/callback` Google’ın `state` değerini ve bununla birlikte `code` veya `error=access_denied` alır. Yalnız başlatan tarayıcı oturumu, yönetici ve kuruluş eşleştiğinde tek kullanımlık durumu tüketir. Seçili dosyaya erişim doğrulanınca yenileme belirteci şifreli kaydedilir ve kuruluşun eklentiler sayfasına dönülür. Onay iptali veya sağlayıcı erişim hatası sabit bir durumla eklentiler sayfasına döner ve mevcut bağlantıyı korur.
- `GET /api/v1/tenant/google-sheets/tabs` seçili dosyanın `spreadsheetId`, `title` ve tablo sayfalarının `tabs` üstverisini verir. Erişim belirteci sunucuda yenilenir. Hücreler ve OAuth belirteçleri yanıtlanmaz.

Google Sheets onay dönüşünde Fetch Metadata varsa `Sec-Fetch-Mode: navigate` ve `Sec-Fetch-Dest: document` birlikte gerekir. Uygun olmayan bağlam `403` döndürür ve onay durumunu tüketmez. Başlıksız dönüşlerde aynı yetki ve kanıt denetimleri uygulanır. [ADR 1492](../adr/1492-require-sheets-consent-navigation-context.md)

Eklentiler ekranı, seçili kuruluşta yetkili yöneticiye dosya bağlantısı veya kimliğiyle onayı başlatma ve erişilebilir sekmeleri okuma olanağı verir.

### 4.3 Platform (Faz 1)

| Metot ve yol | Açıklama |
| --- | --- |
| `GET/POST /api/platform/v1/tenants`, `GET/PATCH /api/platform/v1/tenants/:id` | Oluştur, askıya al, etkinleştir, plan değiştir |
| `GET/POST /api/platform/v1/tenants/:id/owner-invitation` | İlk sahip davetinin durumu ve aynı hesaba yeniden gönderim |
| `GET/POST /api/platform/v1/plans`, `GET/PATCH /api/platform/v1/plans/:id` | Planlar ve limitler |
| `GET /api/platform/v1/plugins` | Kurulu eklentiler, durum, hata |
| `POST /api/platform/v1/plugins/:id/approve-permissions` | Yeni izinleri onayla |
| `GET /api/platform/v1/jobs`, `POST /api/platform/v1/jobs/:id/retry` | Kuyruk durumu, dead olay teslimleri |
| `POST /api/platform/v1/sessions/revoke` | Bir hesabın veya tüm hesapların yönetim oturumlarını kapat |
| `POST /api/platform/v1/accounts/reset-factors` | Tüm etkenlerini kaybeden hesabın ikinci etkenlerini kaldır |
| `GET /api/platform/v1/health` | Ayrıntılı sağlık |
| `GET /api/platform/v1/audit-checks` | Son zincir denetimi ve ilk sorun |
| `GET/PATCH /api/platform/v1/ai/pricing` | Model token fiyatları |

Platform uçları etkin tenant seçiminden bağımsız olarak aktif platform yöneticisi, yönetim oturumu ve tamamlanmış MFA ister. Değişiklikler oturuma bağlı CSRF ile doğrulanır.

Platform denetim kontrolü `{ checkedAt, scopes, issueCount, firstIssue }` döndürür. İlk incelemeden önce `checkedAt` ve `firstIssue` boştur. Sorun varsa `firstIssue` kapsam kimliği ve ilk bozuk sırayı taşır. Platform kapsamının kuruluş kimliği `null` olur. Bkz. [ADR 0799](../adr/0799-nightly-audit-chain-checks.md).

- `POST /api/platform/v1/plans` gövdesi `{ id, name, limits }` olur. `id` 2–48 karakterlik küçük harf, rakam, tire ve alt çizgi anahtarıdır. `limits`, `forms`, `members`, `submissionsPerMonth`, `storageBytes`, `aiTokensPerMonth` ve `customDomains` alanlarının her birini içerir. Her sınır negatif olmayan güvenli tam sayı veya sınırsız için `null` alır. Önceden elle oluşturulmuş planlarda tanımlanmamış sınırlar `null` olarak okunur. Yanıt `201 { id, name, limits, createdAt }`.
- `POST /api/platform/v1/tenants` gövdesi `{ slug, name, planId, ownerUserId }` veya `{ slug, name, planId, ownerEmail }` olur. Plan var olmalı ve en az bir üyeye izin vermelidir. Hesap kimliği aktif bir kullanıcı seçer ve etkin sahip üyeliği oluşturur. E-posta aktif bir hesabı eşler ya da yeni bir hesap açar ve 48 saatlik ilk sahip davetini kuyruğa alır. Davet kabul edilene kadar üyelik davetli kalır. Bildirim veya magic link sağlayıcısı yoksa e-posta ile oluşturma `503 plugin.unavailable` döner. Yanıt `201 { id, slug, name, status, planId, createdAt, updatedAt }` olur. Sistem rolleri, sahip üyeliği, `Root` adlı çalışma alanı ve olaylar aynı transaction'da yazılır. Standart `core-fields` eklentisi kuruluysa yeni kuruluşun etkin eklenti tercihi de bu transaction'da oluşturulur.
- `GET /api/platform/v1/tenants/:id/owner-invitation` adres bilgisi içermeyen `{ pending: boolean }` döndürür. İlk sahip kabul etmeden önce, süresi dolmuş davet de bekliyor sayılır. POST aynı hesabın güncel e-posta adresi için yeni token üretir ve 201 ile davet kaydının üstverisini döner. Geçerli bir `Idempotency-Key` aynı üstveriyi tekrarlar. Aktif sahibi olan veya bekleyen ilk daveti bulunmayan tenant `409 conflict.owner_invitation_closed`, askıdaki tenant `403 tenant.suspended` döner. Önceki bağlantı geçersiz kalır.
- Listelemeler kimliğe göre artan sırada `{ items, nextCursor }` döner. Varsayılan sınır 50'dir. Cursor aynı koleksiyonun bir sonraki sayfasını seçer. Yanıtlar önbelleğe alınmaz.
- İki oluşturma ucu `Idempotency-Key` ile aktör ve uç kapsamında başarılı yanıtı 24 saat tekrarlar. Aynı anahtarla farklı bir gövde `409 conflict.idempotency_key` döner. Çakışan tenant slug'ı veya plan kimliği `409` döner. Listelerden ve oluşturma yanıtlarından platform dışındaki oturumlar yararlanamaz.
- Ayrıntı GET ve başarılı PATCH mevcut kaydı `200` ve `ETag` başlığıyla döndürür. PATCH, son ayrıntı yanıtındaki tek güçlü etiketi `If-Match` başlığında ister. OpenAPI her iki başlığı belgeler. Eksik veya biçimi geçersiz başlık `422`, geçerli biçimdeki eski etiket `409 conflict.stale` döner. Aynı değerleri yazan PATCH mevcut etiketi döndürür ve event üretmez.
- Plan PATCH gövdesi `{ name?, limits? }` olur. `limits` yalnız değiştirilecek kota alanlarını içerir. Tenant PATCH gövdesi `{ name?, planId?, status?: 'active' | 'suspended' }` olur. Her PATCH en az bir alan ister. Silinmiş tenant'ın güncellenmesi `409 conflict.tenant_deleted` döner. Plan değişimi mevcut kayıtları korur. Askıya alma tenant izinlerini kapatır. Yeniden etkinleştirme halen geçerli oturumlarla tenant erişimini açar.

Yönetim uygulaması planları `/admin/platform/plans`, tenant'ları `/admin/platform/tenants` yolunda yönetir. Yeni tenant için plan ve ilk sahibin hesap kimliği veya davet e-postası seçilir. Bekleyen ilk sahip daveti kuruluş ayrıntısında yeniden gönderilebilir. Hesap sahibi kendi kimliğini yönetim özetinde görür. Boş bırakılan plan sınırları sınırsız, sıfır ayrı bir sınırdır. Oluşturma formları tekrarda aynı `Idempotency-Key`, düzenleme formları ayrıntıdan alınan `If-Match` başlığını kullanır. Silinmiş tenant'lar listede görünür ve düzenleme eylemi sunmaz.

`GET /api/platform/v1/jobs` `view=queues` (varsayılan) veya `view=dead` alır. Her görünüm `{ view, items, nextCursor }` döndürür ve kendi cursor'ını kullanır. Kuyruklar adlarına göre artan sıralanır. Her kayıt `{ id, paused, queued, deferred, blocked, ready, active, failed, total }` döner. `id` kuyruk adıdır ve sayılar pg-boss'un son izleme ölçümleridir. `dead` görünümü olay teslimlerini kimliğe göre azalan sırada `{ id, eventId, tenantId, consumer, attempt }` üstverisiyle gösterir. İş girdileri, olay zarfları ve hata ayrıntıları yanıta eklenmez.

`POST /api/platform/v1/jobs/:id/retry` gövde istemez. Depodaki dead olay teslimine ilk deneme için yeni nesil açar ve `202` döner. Tek geçiş yapılır. Bilinmeyen veya artık dead olmayan kayıt `404 job.not_found` döner. Durum değişikliği platform kapsamlı `job.retry_requested` olayıyla aynı transaction'da yazılır.

Birincil iş görünümü platform ve kuruluş yönetimi teslimatlarını ve ortak veritabanına atanmış kuruluşların içerik teslimatlarını listeler. Özel veritabanına atanmış içeriğin önceki kopyası listelenmez ve birincilde tekrar zamanlanmaz. Bkz. [ADR 0997](../adr/0997-keep-event-retries-on-the-owning-database.md).

`POST /api/platform/v1/sessions/revoke` gövdesi `{ scope: "user", email }` veya `{ scope: "all" }` olur ve `{ count }` döner. Son on dakika içinde yapılmış giriş veya ikinci etken doğrulaması gerekir; yoksa `403 auth.session_reauthentication_required` döner. Hesap yoksa `404 account.not_found` döner. İsteği yapan oturum açık kalır. Kapsamdaki diğer geçerli oturumlar ve platform denetim kaydı aynı transaction'da yazılır. Bkz. [ADR 1666](../adr/1666-end-sessions-across-the-installation.md).

`POST /api/platform/v1/accounts/reset-factors` gövdesi `{ email, verification }` olur. `verification` kimliğin nasıl doğrulandığını `in-person`, `video-call` veya `known-phone` ile belirtir. Oturum kapatma ucuyla aynı yakın giriş şartı geçerlidir. Yanıt `{ authenticator, passkeys, sessions, emailAvailable }` olur. Etkin hesap yoksa `404 account.not_found`, hesap platform yöneticisiyse `409 conflict.platform_admin_factors` döner. Platform yöneticileri `wrongform reset-account-factors` komutuyla kurtarılır. Bkz. [ADR 1667](../adr/1667-recover-accounts-without-factors.md).

`GET /api/platform/v1/ai/pricing` ETag ile `{ items }` döndürür. Her öğe `provider`, `model`, `inputMicrosPerMillion`, `outputMicrosPerMillion` ve fiyatın kaynak veya platform kaydı olup olmadığını belirten `source` alanlarını taşır. Fiyatlar milyon token başına mikro USD cinsinden ondalık tam sayı dizgesidir. `PATCH`, aynı alanları `source` hariç alır ve güncel `If-Match` ile bir model fiyatı yazar. Güncelleme diğer model kayıtlarını korur. Eski ETag 409 döner. Platform yönetiminde girişler USD / milyon token olarak düzenlenir ve tutarlar tam mikro USD olarak gönderilir. Çakışma sonrası güncel fiyat gözden geçirilirken yazılan değerler pencere içinde kalır. Bkz. [ADR 0281](../adr/0281-model-rate-catalog.md).

`GET /api/platform/v1/health` `/readyz` ile aynı kontrolleri paylaşır. `{ status, checks: { postgres, migrations, criticalPlugins } }` döner. Alanlar `ready` veya `not_ready` değerini alır. Her kontrol hazırsa `200`, aksi halde `503` döner. Kontrol hatalarının metni, bağlantı bilgileri ve yapılandırma değerleri yayımlanmaz. Platform iş ve sağlık yanıtları önbelleğe alınmaz.

`GET /api/platform/v1/plugins` kimliğe göre artan sırada `{ items, nextCursor }` döner. Öğeler `{ id, packageName, version, trust, status, error, candidate, displayName, description, requestedPermissions, approvedPermissions }` biçimindedir. `displayName` ve `description` manifestteki dil metinleridir, doğrulanmamış kayıtta boş nesnedir. `error` sabit durum kodudur. `candidate` doğrulanmış manifest özetidir ve doğrulanmamış kayıtta `null` olur. Platform onayı, aday başarıyla açılınca kalıcı `approvedPermissions` listesine aktarılır.

`POST /api/platform/v1/plugins/:id/approve-permissions` `{ candidate }` alır. Yalnız yeni izin bekleyen, doğrulanmış güncel adayın tam bildirim listesi onaylanabilir. Aday değişirse `409 conflict.stale`, onay bekleyen izin yoksa `409 conflict.plugin_not_pending` döner. Başarı `202 { restartRequired: true }` ve aynı transaction'da `plugin.permissions_approved` olayı üretir. Sonraki açılış, kilit ve paket bütünlüğünü tekrar doğrulayıp onaylı adayı çalıştırır.

`/admin/platform/plugins` eklentinin adını, kimliğini, kurulum durumunu ve sabit hata kodunun açıklamasını gösterir. İzin ayrıntısında onaylı, istenen ve yeni izinler görünür. Onay eylemi yalnız izin bekleyen aday için görünür ve ayrıntıda incelenen aday özetini gönderir. Onay sonrası yeniden başlatma gereksinimi gösterilir.

`/admin/platform/jobs` sağlık kontrollerini ve iki ayrı sekmede kuyruk sayaçları ile kalıcı teslim hatalarını gösterir. Ayrıntılı sağlık yanıtı `200` veya `503` durumunda okunur. Kuyruk görünümü bütün sayfaları okur, önce açık işi olan veya duraklatılmış kuyrukları gösterir ve ada göre arama sunar. Teslim görünümü kendi cursor'ıyla sayfalanır. Yeniden deneme isteği, seçilen teslim kimliğinin gösterildiği onay penceresinden yapılır. Başarılı istekten sonra teslim listesi yenilenir ve yeniden denemenin planlandığı gösterilir.

### 4.4 Formlar ve builder (Faz 2)

| Metot ve yol | İzin | Açıklama |
| --- | --- | --- |
| `GET /api/v1/forms` | `forms:read` | `?workspaceId&status&q`. `q` değeri, başlık ve slug içinde büyük-küçük harf duyarsız, düz metin olarak aranır. |
| `POST /api/v1/forms` | `forms:create` | `{ title, workspaceId, from?: { templateId } \| { blank: true } \| { importSchema } \| { aiProposal } \| { digitizeJobId } }` |
| `GET /api/v1/forms/workspace-options` | `forms:create` | Etkin hedef çalışma alanları `{ items: [{ id, name }], nextCursor }` |
| `GET /api/v1/forms/readable-workspaces` | `forms:read` | Okunabilir etkin konumlar `{ items: [{ id, name, parentId }], nextCursor }` |
| `GET /api/v1/forms/:id` | `forms:read` | Meta + `draftRev` |
| `PATCH /api/v1/forms/:id` | `forms:edit` | Başlık, slug, workspace, tema |
| `DELETE /api/v1/forms/:id` | `forms:delete` | Yumuşak silme |
| `GET /api/v1/forms/:id/media` | `forms:read` | Formun çalışma alanındaki temiz görseller, `?cursor&limit`, `{ items: FileRef[], nextCursor }` |
| `POST /api/v1/forms/:id/media` | `forms:edit` | En çok 8 MiB PNG, JPEG veya WebP gövdesi, `X-WF-Filename` UTF-8 yüzde kodlanmış dosya adı, isteğe bağlı `Idempotency-Key`. `201`, `{ file: FileRef, status }`. |
| `GET /api/v1/forms/:id/media/:fileId/url` | `forms:read` | Aynı çalışma alanındaki temiz görselin baytlarını `X-WF-Media-Transport: stream` ile döndürür. Başlıksız istek imzalı `{ url, expiresAt }` alır. |
| `GET /api/v1/forms/:id/draft` | `forms:read` | `{ schema, rev }` |
| `POST /api/v1/forms/:id/ops` | `forms:edit` | `{ baseRev, tx: { txId, source, label?, mode?, ops } }` → `{ rev, applied, transformed, rejected }` (realtime yoksa HTTP yolu) |
| `GET /api/v1/forms/:id/ops?sinceRev=` | `forms:read` | Kaçırılan op'lar |
| `POST /api/v1/forms/:id/check` | `forms:read` | Yayın öncesi denetim sonucu, çalışma alanındaki görsel referansları ve etkin tenant veri seti bağları |
| `POST /api/v1/forms/:id/publish` | `forms:publish` | `{ notes?, expectedDraftRev? }` → yeni FormVersion |
| `GET /api/v1/forms/:id/versions`, `/versions/:vid` | `forms:read` | Sayfalı sürüm özeti ve değişmez sürüm ayrıntısı |
| `GET /api/v1/forms/:id/versions/:a/diff/:b` | `forms:read` | İki yayımlanmış sürümün alan, sayfa ve ayar farkları |
| `POST /api/v1/forms/:id/restore` | `forms:read` ve `forms:edit` | `{ versionId, expectedDraftRev }` → `{ rev, restored }` |
| `POST /api/v1/forms/:id/duplicate` | Kaynakta `forms:read`, hedefte `forms:create` | `{ title, workspaceId }` ile kayıtlı taslaktan yeni form |
| `GET/POST /api/v1/forms/:id/comments`, `PATCH /api/v1/forms/:id/comments/:cid` | `forms:read` / `forms:comment` | Yorum dizileri ve çözüm durumu |
| `GET/POST /api/v1/blocks` | `blocks:manage` | Etkin blok özetleri ve yeni blok |
| `GET/PATCH/DELETE /api/v1/blocks/:id` | `blocks:manage` | Fragment sürümü, güncelleme ve arşiv |
| `GET /api/v1/templates` | `forms:read` | Etkin oturum diline göre sistem ve tenant şablon özetleri |
| `GET /api/v1/templates/:id` | `forms:read` | Okunabilir şablon özeti ve form şeması |
| `GET /api/v1/registry` | `forms:read` | Tenant'ta etkin alan tipleri, validator'lar, fonksiyonlar, bloklar ve varsa `lintPlugins`; düzenleme izni olan üyeye etkin panel paketleri `panelPlugins` (ADR 1429) |

Form listesi, form üstverisi ve çalışma alanı ile tema seçenekleri birincildeki yetki denetiminden sonra kuruluşun atanmış veritabanından okunur. Özel veritabanının doğrulaması başarısız olursa istek `503 db.tenant_target_unavailable` döner. Bkz. [ADR 0993](../adr/0993-route-tenant-content-by-canonical-placement.md).

Oluşturma ve kopyalama, birincildeki planın `forms` sınırını kuruluşun etkin içerik veritabanındaki silinmemiş formlara uygular. Son hakkı eşzamanlı isteklerden biri kullanabilir. Kapasite kalmadığında yeni form isteyen istek `402 quota.forms` döner. İdempotent cevaplar ve daha önce uygulanmış sayısallaştırma sonucu ek yer kullanmaz. Silme işlemi tamamlandığında yer açılır. Bkz. [ADR 1174](../adr/1174-limit-organization-forms.md).

`PATCH /api/v1/forms/:id` yetkiyi ve çalışma alanının etkinliğini birincilde, `If-Match` etiketini ve güncellenen başvuruları atanmış veritabanında denetler. Başarılı istek yeni ETag döndürür. Eski etiket `409 conflict.stale`, doğrulanamayan özel hedef `503 db.tenant_target_unavailable` döner. Bkz. [ADR 1000](../adr/1000-route-form-metadata-updates.md).

`GET` taslak, işlem geçmişi, yayımlanmış sürüm listesi, sürüm ayrıntısı ve sürüm farkı aynı kuruluş atamasını kullanır. Çalışma alanı yetkisi her form için uygulanır. İşlem geçmişinde boşluk varsa tam taslağı yeniden istemek için `409 conflict.resync_required` döner. Bkz. [ADR 0995](../adr/0995-route-builder-history-reads.md).

`GET /api/v1/forms/:id/comments` ilgili formun kök yorumlarını sayfalar. `parentId` verilirse yalnız o kökün yanıtları döner. `POST` `{ body, anchor?: { nodeId } | { pageId } | null }` veya `{ body, parentId }` alır. Metin kırpıldıktan sonra 1–8.000 karakterdir. Form erişimi ve `forms:comment` yetkisi birlikte denetlenir. Kökün bağlamı canlı taslakta bulunmalıdır. Yanıt kökün kayıtlı bağlamını alır. Oluşturma `Idempotency-Key` destekler.

Okuma yetkili `GET /api/v1/forms/:id/comments/counts`, `{ total, nodes }` döndürür. Yalnız açık kök yorumlar sayılır. `nodes` alan kimliklerine göre sayı taşır. Gövde ve yazar bilgisi bu yanıta girmez. Bkz. [ADR 0258](../adr/0258-builder-comment-panel.md).

Yanıtlar `{ id, parentId, anchor, anchorUnavailable, authorId, authorName, body, resolvedAt, createdAt }` biçimindedir. `PATCH` kök için `{ resolved: boolean }` alır. Zaten aynı durumdaysa mevcut kayıt döner. Bağlamı kaldırılmış yorumlar listede görünür. Oluşturma ve çözüm değişiklikleri `form.comment_changed` outbox olayında yalnız yorum kimliğini taşır.

Yorum dizileri, sayaçlar ve bağlam için atanmış form taslağı kullanılır. Birincil kuruluş üyeliğini, çalışma alanını, yorum yetkisini ve yazar adlarını doğrular. Bkz. [ADR 1027](../adr/1027-route-form-comment-threads.md).

Blok listesi etkin kayıtları kimliğe göre sayfalar. `POST` `{ name, description?, fragment }` ile sürüm 1'i oluşturur ve `Idempotency-Key` destekler. Ad kırpıldıktan sonra 1–120, açıklama en çok 1.000 karakterdir. `GET /:id?version=N` seçilen fragment sürümünü güncel blok özetiyle birlikte döndürür. Varsayılan güncel sürümdür. Yanıtın `version` alanı dönen fragment'ın sürümüdür. `currentVersion` son sürümü bildirir.

`PATCH` en az bir `name`, `description` veya `fragment` alanı alır, güncel `If-Match` ile yeni sürüm yazar. `DELETE` güncel `If-Match` ile arşivler ve 204 döner. Eski ETag `409 conflict.stale` döndürür. Arşivlenen blok kimlik üzerinden okunabilir. Ekleme kataloğu ve etkin liste arşivlenen kayıtları içermez. Bkz. [ADR 0263](../adr/0263-versioned-tenant-blocks.md).

Blok kitaplığı, sürümler ve oluşturma istekleri form düzenleyicisinin kullandığı atanmış veritabanındadır. Birincil kuruluş üyeliğini ve `blocks:manage` iznini doğrular. Bkz. [ADR 1025](../adr/1025-route-reusable-form-blocks.md).

Şablon listesi kimliğe göre sayfalıdır. `locale` verilirse sistem şablonunun dili bu tercihten seçilir. Varsayılan, oturum dilinin birincil dilidir. Türkçe dışındaki sistem dili tercihlerinde İngilizce kullanılır. Tenant şablonları kendi diliyle görünür. `workspaceId` ile o etkin çalışma alanında `forms:read`, verilmezse okunabilir en az bir etkin çalışma alanı veya tenant düzeyinde `forms:read` gerekir. Ayrıntı aynı erişim kuralıyla şemayı döndürür. Sistem dışındaki şablon başka tenant'a aitse 404 döner. Bkz. [ADR 0265](../adr/0265-system-template-gallery.md).

Kuruluş şablonları atanmış veritabanından, sistem şablonları ve çalışma alanı yetkisi birincilden okunur. Galeri, iki kaynağı kimliğe göre tek bir sayfa ve devam işaretiyle sunar. Bkz. [ADR 1023](../adr/1023-route-form-template-gallery.md).

Geri yükleme yetkili sürümün farkını tek taslak işlemi olarak yazar. `expectedDraftRev` güncel değilse `409 conflict.stale` döner. İstek `Idempotency-Key` destekler. Aynı şemaya dönüş `restored: false` üretir. Mevcut yayın değişmez. Bkz. [ADR 0261](../adr/0261-atomic-version-restore.md).

Yönetim sürüm karşılaştırması iki yetkili sürüm ayrıntısından salt okunur önizleme oluşturur. Sağ ve sol görünüm kendi kayıtlı şemasını ve sayfa seçimini kullanır. Bkz. [ADR 0259](../adr/0259-readonly-version-previews.md).

Form meta verisi `{ id, workspaceId, slug, title, status, draftRev, currentVersionId, themeId, createdBy, createdAt, updatedAt }` biçimindedir. Liste yalnız okunabilir etkin çalışma alanlarındaki silinmemiş formları, kimliğe göre sayfalayarak döndürür. Belirli bir çalışma alanı filtresi açıkça yetkilendirilir. `q` başlık ve slug içinde büyük/küçük harften bağımsız düz metin arar. Aynı tenant içinde yetersiz çalışma alanı yetkisi 403, form bulunamadığında 404 döner.

Liste satırları ayrıca `currentVersion: number | null` taşır. Numara kaydın `currentVersionId` ile gösterdiği aynı tenant ve forma ait sürümden gelir. Yönetim form ayrıntısındaki arşiv onayı `forms:delete` izni ister. Eski ETag ile `409 conflict.stale` döndüğünde kullanıcı ayrıntıyı yeniler ve işlemi tekrar onaylar. Başarıda etkin listeye döner. Bkz. [ADR 0275](../adr/0275-form-library-publication-archive.md).

Çalışma alanı seçenekleri, kullanıcının form oluşturabileceği etkin çalışma alanlarını kimliğe göre sayfalar. Tenant genelinde veya alan kapsamındaki `forms:create` izni geçerlidir. Kimlik ve görünen ad dışında alan ayrıntısı sunulmaz. Kapsamı olmayan istek 403 döner. Oluşturma sırasında izin yeniden doğrulanır.

Okunabilir çalışma alanları aynı tenant ve `forms:read` kapsamıyla kimliğe göre sayfalanır. Ebeveyn yalnız aynı erişim kapsamında etkinse `parentId` taşır. Bir alan seçildiğinde liste o alanın formlarını arama ve durum koşullarıyla birlikte getirir. Bkz. [ADR 0272](../adr/0272-form-library-workspaces.md). Yönetim kütüphanesi geniş ekranda çalışma alanı ağacını sonuçların yanında, dar ekranda seçiciyi üstte gösterir. Dar tablonun düzenleme tarihi form adı altında yer alır. Bkz. [ADR 0285](../adr/0285-form-library-responsive-layout.md).

1.000 etkin formu bulunan tenant için gerçek HTTP ve PostgreSQL kabul testi, ısınma isteğinden sonra her liste ve okunabilir çalışma alanı sayfasının 300 ms altında tamamlanmasını bekler. Cursor sayfaları aynı izin ve etkin sorgu filtreleriyle okunur. Bkz. [ADR 0277](../adr/0277-form-library-http-budget.md).

Çalışma alanıyla filtrelenen bir liste, yetkiyi sorgudan önce denetler. Birincilde sonuç veren sorgunun etkin çalışma alanı eşleşmesi yeterlidir. Boş sayfa çalışma alanı yoksa 404 verir. Ayrı veritabanından okurken çalışma alanının etkinliği birincilde doğrulanır. Bkz. [ADR 1026](../adr/1026-use-form-page-workspace-evidence.md).

`POST` boş şemayı oturum diliyle başlatır. Şablon sistem kapsamından veya aynı tenant'tan seçilir. İçe aktarılan ve şablondan gelen şemaların yapısı doğrulanır. Oluşturma 201 döner ve `Idempotency-Key` destekler. Boşlukları kırpılmış başlık 1–200 karakterdir ve ilk slug'ı oluşturur. Çakışmada yeni formun kimlik son eki kullanılır. Slug tenant içinde tektir ve başlık değiştiğinde korunur. Kullanımda olan bir slug seçildiğinde API `409 conflict.form_slug` döner.

Meta veri `GET`, `POST` ve `PATCH` yanıtları ETag taşır. `PATCH` ve `DELETE` güncel `If-Match` ister. Taşımada eski ve yeni çalışma alanında `forms:edit` aranır. `themeId: null` tema bağlantısını kaldırır. Silme `archived` durumu ve `deleted_at` yazar, sonra 204 döner. İçinde silinmemiş form bulunan çalışma alanı arşivlenemez.

Çalışma alanı seçicileri birincil kayıtları gösterir. Form oluşturma, kopyalama ve taşıma, hedef çalışma alanının etkinliğini birincilde kilitler ve gereken etkin üst alan kayıtlarını aynı içerik işlemi içinde atanmış veritabanına ekler. Çalışma alanı arşivi, etkin formu atanmış veritabanında arar. Bkz. [ADR 1029](../adr/1029-use-primary-workspaces-in-assigned-forms.md).

`GET /api/v1/forms/:id/ops?sinceRev=<rev>`, `{ rev, items: [{ rev, txId, opId, op }] }` döndürür. Liste artan sıra ve tam işlem gruplarıyla gelir. İleri, eski veya eksik geçmiş için istemci `409 conflict.resync_required` sonrasında `GET /draft` ile güncel şemayı çeker.

İsteğe bağlı geçmiş temizliği aynı yeniden eşitleme davranışını kullanır. Silinen bir op'un kimliği aynı form içinde ayrılmış kalır. Aynı işlem kimliğiyle ilk makbuz yeniden okunabilir.

`POST /api/v1/forms/:id/ops` en çok 1 MiB ve 128 op kabul eder. İşlem ve op kimlikleri 1–128 karakterlik ASCII kimliklerdir. HTTP kaynağı `user`, `ai`, `mcp` veya `import` olabilir. Aktör doğrulanmış oturumdan veya anahtardan gelir. `200` yanıtında `applied` kaydedilen `{ rev, txId, opId, op }` satırlarını, `transformed` değişen op kimliklerini taşır. Tekrar silme op'u boş geçebilir. Dönüşümde bir op reddedilirse `applied` boş kalır ve `rejected` reddi `{ opId, code, path? }` olarak bildirir. Ret veya boş kabul revizyonu ilerletmez. Hook veto kodu hata yanıtı olarak korunur.

`form.locale.add` güncel kullanılabilir dil listesinin sonuna geçerli bir dil etiketi ekler. Karşılaştırma ASCII büyük/küçük harften bağımsızdır. Kullanılabilir dil için ikinci ekleme boş kabul edilir. Bkz. [ADR 0203](../adr/0203-add-form-languages.md).

Aynı aktör ve aynı işlem girdisi `txId` ile ilk makbuzu tekrar alır. İsteğe bağlı `Idempotency-Key` ilk gönderimde ilgili makbuza bağlanır. Sonraki gönderim anahtarı atlayabilir veya aynı anahtarı iletebilir. Kimliğin veya anahtarın farklı bir işlem için tekrar kullanılması 409 döner.

İsteğe bağlı işlem etiketi en fazla 200 Unicode kod noktasıdır. Düzenleyici etiketi kuyruğa eklerken ortak protokol sınırına indirir ve Unicode geçerliliğini korur. Alan verisi özgün haliyle gönderilir. Bkz. [ADR 0166](../adr/0166-limit-draft-action-labels.md).

Geri al ve yinele grupları `mode: 'compensation'` taşır. Sunucu erişilebilir geçmişte eski bir `baseRev` gördüğünde `200` ile `applied: []` ve `rejected` içinde ilk op için `revision_changed` döndürür. Hook grup içeriğini değiştirirse `compensation_modified` döner. Ret makbuzu da tekrar gönderimde aynı sonucu verir. Güncel revizyonda oluşturulacak yeni deneme yeni bir `txId` kullanır.

Bağlı blok güncellemesi gibi revizyona bağlı kullanıcı onayları `mode: 'exact'` kullanır. Aynı revizyon ve replay koşulları uygulanır. Hook içeriği değiştirirse `transaction_modified` ret makbuzu döner. Biçim HTTP ve realtime işlem yolunda ortaktır. Bkz. [ADR 0268](../adr/0268-exact-draft-revision.md).

`GET /api/v1/registry` yanıtı `{ fields, validators, functions, blocks }` biçimindedir. Alanlar `id, kind, version, category, icon, label, propsSchema, defaultProps, ai` ve eklenti tanımladıysa `pii`, validator'lar `id, kind, paramsSchema, messageKey?`, fonksiyonlar `id, name, signature` taşır. Fonksiyon imzasında dönüş tipi parametrelere göre hesaplanıyorsa `returns: "unknown"` döner. Blok `id, source, label, description?, category?, version?, fragment` taşır. Tenant bloklarında güncel sürüm seçilir. Kuruluşun etkin alan doğrulayıcıları `source: "tenant"` ve `tenant/<ad>` kimliğiyle listelenir. Düzenleyici parametreleri JSON nesnesi ve hata mesajını seçili dildeki metin olarak kaydeder. Katalog betik kaynağı taşımaz. Tenant kapsamı `forms:read` ister. `?workspaceId=` ile katalog açıldığında aynı izin etkin çalışma alanı kapsamında çözülür.

Form kütüphanesi satırları detay bağlantısına ek olarak çalışma alanında yetkiye uygun düzenleyici bağlantısı sunar. Oluşturma bildirimi aynı bağlantıyı içerir. Bkz. [ADR 0162](../adr/0162-open-editor-from-form-library.md).

Yeni form dialogu yerel WrongForm JSON şemasını içe aktarabilir. Dosya boyutu, şema ve yapı doğrulanır. Geçerli dosya mevcut `POST /api/v1/forms` isteğinin `from.importSchema` alanına yazılır. 1 MiB sınırı tam istek gövdesine uygulanır. Sonuç seçili çalışma alanında düzenlenebilir taslaktır. Bkz. [ADR 0196](../adr/0196-import-form-json.md).

AI önerisinin kabulünde `from.aiProposal`, üretim olayındaki `base` ve `transaction` alanlarını taşır. `base` dil, mod ve başlangıç sayfası kimliğidir. `transaction` kaynağı `ai`, taban revizyonu 0 olur. Hedef çalışma alanında `forms:create` ve kuruluşta `ai:use` gerekir. Sunucu geçerli katalog, WFX ve hook sonucunu yeniden denetler. Form, işlem ve ters işlem satırları aynı transaction içinde yazılır. Onay değişirse veya doğrulama başarısız olursa form oluşmaz. Aynı yaratma isteği ve idempotency anahtarı tek form üretir. Yeni form dialogu, dil ve mod ile istem girilmesini, hazırlığın iptalini ve kayıttan önce gerçek alan önizlemesini sağlar. Onay başarılı olduğunda düzenleyici açılır. Bkz. [ADR 0291](../adr/0291-create-form-from-ai.md).

Dijitalleştirme işinin kabulünde `from.digitizeJobId` kullanılır. Sunucu aynı kuruluş, çalışma alanı ve işi başlatan kimliğe ait hazır öneriyi güncel yetkilerle tekrar okur. Taslak ve kaynak bağlantısı aynı transaction'da saklanır. Önceden uygulanmış iş, aynı alanda okunabilir formu döndürür. Bkz. [ADR 0645](../adr/0645-digitize-form-source-link.md).

Çoğaltma, kaynak formun kayıtlı taslak şemasını seçili hedefe kopyalar. Yanıt 201 ve yeni, sıfır revizyonlu taslağın ETag'idir. Başarılı istek aynı aktör ve `Idempotency-Key` ile tekrar okunabilir. Bkz. [ADR 0197](../adr/0197-duplicate-form-draft.md).

`POST /api/v1/forms/:id/check` kayıtlı taslağın güncel sürümünü okur ve `{ rev, valid, issues }` döndürür. Her sorun `code, severity, path` ve varsa `message, start, end, cycle` taşır. Uyarılarla birlikte `valid: true` dönebilir. Yayın hook'u, yayın işlemi sırasında çalışır.

Kurulum `WRONGFORM_MAINTENANCE_RESPONSE_RETENTION_MAX_DAYS` belirlediğinde ön denetim ve yayın aynı üst sınırı uygular. Aşan gün sayısı `settings.retention.afterDays` yolunda `retention.installation_limit` hatası verir. Daha önce yayımlanmış sürümlerin saklama süresi korunur.

`POST /api/v1/forms/:id/publish`, etkin çalışma alanında taslak veya yayımlanmış formun kayıtlı revizyonunu sürümler. Başarılı istek 201 ve `{ id, formId, version, draftRev, schema, schemaHash, pluginLock, notes, publishedBy, publishedAt, warnings }` döndürür. `notes` girilmediyse `null`, girildiyse en fazla 2.000 karakterdir. Gönderilen `expectedDraftRev` kayıtlı revizyonla uyuşmuyorsa 409 döner. Başarısız denetimde 422 ve RFC 9457 `issues` alanı döner. Yayımlanan sürüm, kullanılan etkin kuruluş fonksiyonlarını ve alan doğrulayıcılarını kimlik, sürüm ve kaynak özeti ile sabitler. Yayın JSON yanıtı ve `form.published` olayı betik kaynağı taşımaz. Aynı aktörün aynı istek ve `Idempotency-Key` birleşimi ilk sürüm yanıtını tekrar döndürür. Bkz. [ADR 0168](../adr/0168-atomic-form-publication.md).

Sürüm listesi, form kapsamına bağlı cursor ile yeni sürümden eskiye sıralanır. Her öğe `{ id, formId, version, draftRev, notes, publishedBy, publishedAt, current }` taşır. Tek sürüm yanıtında `schema, schemaHash, pluginLock` da bulunur. Sürüm başka bir forma aitse 404 döner. Bkz. [ADR 0170](../adr/0170-visible-form-version-history.md).

Yan yana sürüm önizlemeleri doğrulanmış modül haritasındaki girdileri her sürümün kendi `pluginLock` değerine göre seçer. Yerleşik eklentinin aynı ana sürümdeki daha yeni hâli de eşleşir. [ADR 1678](../adr/1678-run-publications-on-compatible-built-in-plugins.md). Gereken modülü bulunamayan kart, durum bildirimi gösterir. Yapısal karşılaştırma erişilebilir kalır. [ADR 1591](../adr/1591-use-publication-locks-in-version-previews.md)

Karşılaştırma yanıtı `{ before, after, changes: { nodes, pages, settings } }` biçimindedir. `before` ve `after` sürüm numaralarıdır. Alan ve sayfa değişiklikleri `id, kind, moved, paths, label?` taşır. `kind` değeri `added`, `removed` veya `changed` olabilir. Alanın veri anahtarı varsa `key` eklenir. Sayfa için `position` son sürümdeki, kaldırılan sayfalarda ise ilk sürümdeki bir tabanlı sıra numarasıdır. `paths` ve ayarlar, metin anahtarı veya sıfır tabanlı dizi indeksi içeren şema yollarıdır. İki sürüm de aynı okunabilir forma ait olmalıdır. Bkz. [ADR 0201](../adr/0201-compare-published-forms.md).

#### Google Sheets form eşlemesi (Faz 8)

`GET /api/v1/forms/{id}/google-sheets` ayarları, güncel yayımı, bağlı dosya kimliğini ve sıralanabilir üst seviye form alanlarını ETag ile döndürür. Bu uç ve eşlemeyi yazan uç, kuruluş yöneticisi tarayıcı oturumu ile form çalışma alanında yanıt okuma ve dışa aktarma yetkisi ister. Hassas alanlar ve tekrarlar eşleme listesine alınmaz.

`PUT /api/v1/forms/{id}/google-sheets`, CSRF ve `If-Match` ile `{ enabled: true, sheetId, fieldIds }` alır. Sıralı alan kimlikleri B sütunundan başlar ve A sütunu yanıt kimliğine ayrılır. Sunucu seçili kuruluş dosyasındaki sekmeyi ve sütun genişliğini Google’dan doğrular. Eşleme güncel yayıma ve doğrulanan bağlantı revizyonuna bağlanır. Değişmeyen eşlemeyi doğrulamak sıradaki aktarım işlerini iptal etmez. `{ enabled: false }` mevcut eşlemeyi saklayarak aktarımı duraklatır.

Bağlantı veya yayım değişince kayıt ekranda kalır ve etkinlik bilgisi kapanır. Yönetici form ayrıntılarındaki Google Sheets penceresinde sekmeyi seçer, alanları sütun sırasına dizer ve yeniden doğrulayıp kaydeder. Sürüm çakışmasında güncel ayarları yükleyebilir.

### 4.5 Linkler, doldurma (Faz 3)

| Metot ve yol | İzin / kimlik | Açıklama |
| --- | --- | --- |
| `GET/POST /api/v1/forms/:id/links`, `PATCH/DELETE /api/v1/forms/:id/links/:lid` | Formun çalışma alanında `links:manage` | Liste, ilk token adresi, güncel ETag ile güncelleme ve iptal |
| `POST /api/v1/forms/:id/links/bulk` | `links:manage` | Kişiye özel toplu link (CSV/JSON alıcı listesi) |
| `POST /api/public/v1/sessions` | — | `{ link: { slug, tenantSlug } \| { token }, locale?, prefill?, pow?: PowSolution }` → `{ sessionToken, bootstrap }` |
| `GET /api/public/v1/sessions/:id` | session | Bootstrap'ı yeniden al (resume). Analitik izni varsa `analyticsEnabled: true` içerir. |
| `PATCH /api/public/v1/sessions/:id/locale` | session | `{ locale }` → aynı yayının ve taslağın seçilen dilde bootstrap'ı (200) |
| `PUT /api/public/v1/sessions/:id/draft` | session | `{ values, pageId }` (otomatik kayıt, 2 sn debounce) |
| `POST /api/public/v1/sessions/:id/events` | session Bearer | `{ events }` → gövdesiz 204. Yalnız `analytics` eklentisi hazırken açıktır. [ADR 1368](../adr/1368-store-respondent-analytics-in-tenant-content.md) |
| `POST /api/public/v1/sessions/:id/resume-link` | session | `{ email }` → devam bağlantısı e-postası (204) |
| `POST /api/public/v1/sessions/resume` | tek kullanımlık kanıt | `{ token }` → `{ sessionToken, bootstrap }` (200) |
| `POST /api/public/v1/sessions/resume/refresh` | e-posta kurtarma tanıtıcısı | `{ locator }` → kayıtlı alıcıya yeni kanıt isteği (204) |
| `POST /api/public/v1/sessions/:id/verify/:channel/start` | session | `{ value }` → e-posta veya telefon doğrulama kodu (204) |
| `POST /api/public/v1/sessions/:id/verify/:channel/check` | session | `{ code }` → doğrulanmış değer ve alan kilidi (200) |
| `POST /api/public/v1/sessions/:id/remote-validate` | session | `{ validatorId, path, params }` → `{ status: "done", valid, data, messageKey? }` (200) |
| `POST /api/public/v1/sessions/:id/data-sources/:pluginId/:sourceName` | session | `{ path, params }` → `Option[]` (200) |
| `POST /api/public/v1/sessions/:id/data-sources/core/dataset` | session | `{ path, q, values }` → `Option[]` (200) |
| `POST /api/public/v1/uploads`, `HEAD/PATCH/DELETE /api/public/v1/uploads/:id` | session | tus 1.0 oluşturma, konum sorgulama, ekleme ve iptal |
| `OPTIONS /api/public/v1/uploads` | — | tus sürümü, uzantılar ve azami dosya boyutu |
| `GET /api/public/v1/sessions/:id/attachments/:fileId/url` | session | Oturumun kendi `clean` eki için `{ url, expiresAt }`. `?disposition=inline` izinli türlerde önizleme ister. |
| `GET /api/public/v1/sessions/:id/media/:fileId/url` | session | Sabitlenmiş yayındaki veya atanmış temadaki temiz görsel. `X-WF-Media-Transport: stream` görselin baytlarını döndürür. Önceki istemciler imzalı `{ url, expiresAt }` alır. [ADR 1195](../adr/1195-stream-published-respondent-images-with-session-proof.md) |
| `DELETE /api/public/v1/sessions/:id/attachments/:fileId` | session | Taslağın tamamlanmış ekini çıkarır (204). Bkz. [ADR 0344](../adr/0344-remove-respondent-attachments.md). |
| `POST /api/public/v1/sessions/:id/submit` | session | `{ values, visitedPages, honeypot?, clientDurationMs, paymentIntentId? }` → `{ submissionId, number, confirmation, editToken?, pdfUrl? }` (200). Alan hataları `422` ile döner. Ödeme ekranından gelen katılımcı cevaplarını düzeltip aynı ödeme kimliğiyle yeniden doğrulamayı isteyebilir. |
| `GET /api/public/v1/response-edit` | düzenleme kanıtı | Özgün yayında düzenleme bağlamı, son kullanma tarihi ve `ETag` |
| `POST /api/public/v1/response-edit/authorize` | kısa e-posta kanıtı | `{ editToken }` (200) |
| `POST /api/public/v1/response-edit/refresh` | düzeltme tanıtıcısı | özgün doğrulanmış alıcıya yenileme isteği (204) |
| `PUT /api/public/v1/response-edit` | token ve `If-Match` | `{ values }` → `{ updatedAt }` ve güncel `ETag` |
| `POST /api/public/v1/response-edit/options` | token ve `If-Match` | `{ path, q, values }` → özgün yayındaki dinamik alan seçenekleri |
| `POST /api/public/v1/response-edit/remote-validate` | token ve `If-Match` | `{ path, validatorId, values }` → özgün yayındaki etkin uzak kuralın sonucu |
| `GET /api/public/v1/pow/challenge` | `?tenantSlug&slug` veya link bearer kanıtı | Koruması etkin güncel yayın için `{ challenge, difficulty, expiresAt, sig }`. Oturum başlangıcı `pow` içinde aynı alanları ve `nonce` değerini alır. Geçersiz veya kullanılmış kanıt `422` döner. |

Gönderim onayı kökten başlayan yolu kurulum adresinde çözer. Mutlak adreste kurulum origin'i, isteğin doğrulanmış kuruluş origin'i veya kurulumun `security.confirmationRedirectOrigins` listesinde yer alan tam HTTPS origin kabul edilir. Geçersiz hedef yayımlanmış varsayılan metne döner. Varsayılan da yönlendirmeyse yerleşik yerelleştirilmiş metin kullanılır. Saklanmış yönlendirme makbuz tekrarında güncel kuralla denetlenir. İzni kaldırılmış hedef, aynı yanıt kimliği ve sıra numarasıyla yerleşik metne döner. Bkz. [ADR 1178](../adr/1178-allowlist-public-confirmation-redirects.md).

Birincildeki planın `submissionsPerMonth` sınırı, etkin içerik veritabanındaki UTC ayı sayacına uygulanır. Kotayı aşan yeni bir gönderim `402 quota.submissions` döndürür ve kalıcı kayıt oluşturmaz. Doldurma arayüzü formun geçici olarak yeni yanıt alamadığını bildirir ve girilen değerleri ekranda tutar. Önceden kabul edilmiş bir isteğin makbuzu geçerli tekrar süresinde yeniden alınabilir. Bkz. [ADR 1173](../adr/1173-limit-monthly-submissions.md).

Katılımcı ekleri ve yönetimden eklenen form, tema, PDF ve sayısallaştırma kaynakları aynı kuruluş depolama sınırını kullanır. `402 quota.storage`, yeni dosya için yeterli kapasite bulunmadığında döner. Başlatılan aktarım bildirilen boyutu son kullanma tarihine kadar ayırır. Geçerli aktarım plan düşürüldükten sonra da tamamlanabilir ve rezervasyon doğrulanmış dosya boyutuna dönüşür. Başarılı yönetim yüklemesi aynı idempotency anahtarıyla yeniden alınabilir. Bkz. [ADR 1175](../adr/1175-limit-organization-storage.md).

Üretilen PDF, belge paketi, yanıt dışa aktarımı ve kişisel veri paketi aynı kotayı kullanır. Kapasite yetersizse iş başarısız olur ve yeni dosya indirmeye açılmaz. Yanıt dışa aktarımında hata kodu `quota.storage` olarak kaydedilir. Daha önce hazır olan çıktılar aynı bağlantılarla erişilebilir. Bkz. [ADR 1175](../adr/1175-limit-organization-storage.md).

Katılımcı oturumunun JSON kaydında sabit doğrulayıcılar `registry.tenantValidatorScripts` alanında, katılımcı düzenleme bağlamında ise `tenantValidatorScripts` alanında bulunur. Bu kaynaklar yalnız ilgili oturumun veya düzenleme bağlantısının özgün yayımından alınır. Kaynak ilk HTML içinde bulunmaz. Belge, özgün yayımda en az bir geçerli betik bulunduğunda QuickJS için WebAssembly izni alır. Bkz. [ADR 0909](../adr/0909-published-script-runtime-csp.md) ve [ADR 0930](../adr/0930-published-tenant-validator-lock.md).

Devam e-postası tanıtıcı ve kanıtı yalnız tarayıcı parçasında taşır. İlk belge, tarayıcı diline göre onay gösterir. Açık devam isteği kanıtı aynı kökenli POST gövdesinde gönderir. Özgün yayının belgesi, geçerli kanıtı mevcut JSON takas ucuna gövdede gönderir ve özgün taslak dilini kullanır. Yenileme ekranı yalnız tanıtıcıyı alır. Bkz. [ADR 1192](../adr/1192-send-draft-resume-proof-outside-addresses.md).

Düzenleme istemcisi `/api/public/v1/response-edit` ailesine `Authorization: Bearer` başlığında gerekli kanıtı gönderir. `POST /e/editor` aynı kökenden form gövdesinde geçerli düzenleyici kanıtı alır, yayının belgesini açar ve yanıtı kaydetmez. Belge özgün yayın betik içeriyorsa mevcut WebAssembly iznini alır. Gönderim makbuzundaki düzenleme düğmesi `editToken` değerini bu form gövdesinde taşır. [ADR 1190](../adr/1190-send-response-correction-proofs-outside-addresses.md) · [ADR 1191](../adr/1191-open-receipt-editor-with-form-post.md).

Düzenleme bağlamı yayına sabit uzak doğrulayıcı kimliklerini `remoteValidators` alanında taşır. Sunucu alan yolunu, kilitleri, güncel değerleri ve yayın ifadelerini kullanarak doğrulayıcının girdisini hesaplar. Düzenleme ucu özgün katılımcı oturumunun kanıtını istemez. Geçersiz düzenleme kanıtı `401`, eski revizyon `409`, etkin olmayan veya eşleşmeyen kural `404` döndürür.

Eski bir yayının hassas cevapları değer düzenlemesinde yeniden kaydedildiğinde etkin kuruluş anahtarıyla mühürlenir. Açık projeksiyonda bulunmayan, alıcı kanıtı olmayan e-posta liste metadata'sına yazılmaz. Yönetim, iş akışı ve katılımcı düzenlemeleri aynı mühürleme adımını kullanır. Bkz. [ADR 0834](../adr/0834-seal-legacy-response-edits.md).

Şifreli yanıtı düzenleme bağlantısı kullanıldığında sunucu geçerli bağlantıyı ve varsa revizyonu doğruladıktan sonra özgün yayındaki değerleri açar. Her açma, aktör ve yanıt kimliğiyle denetim kaydı üretir. Düzenlenen hassas alanlar aynı işlemde etkin veri anahtarıyla şifrelenir. Değişiklik zaman çizelgesi hassas değerleri maskeler. Bkz. [ADR 0826](../adr/0826-protected-respondent-edits.md).

Düzeltme talebi oluşturulurken yönetim ve iş akışı özgün yayın şemasını ve kilitli alanları okur. Şifreli yanıt değerlerini açma gereksinimi, bağlantının geçerli kanıtla kullanıldığı aşamada başlar. Bkz. [ADR 0827](../adr/0827-correction-publication-scope.md).

Ekip düzeltme bağlantısında bağlam `correction: { note, fieldKeys }` taşır. Alan anahtarları özgün yayındaki kapsamı gösterir. Rota güncel değerlerle özgün yayın üzerinden yeniden hesaplanır. Katılımcı kapsam dışı değer veya katkı isteğinde bulunursa `422 validation.correction_scope` döner. Alan seçilmiş istekte kapsam dışı türetilmiş değişiklik aynı şekilde reddedilir. Başarılı `PUT` düzeltmeyi atomik tamamlar. Süresi biten ve tamamlanan bağlantılar `401` döndürür. Akış kaynaklı istek bağlı inceleme görevi açıkken geçerlidir. Düzenleme, görev kararı ve akış girdisi atomik tamamlanır. Bkz. [ADR 0768](../adr/0768-workflow-review-corrections.md).

Atanmış yanıtta düzenleme bağlantısı içerik hedefindeki açık pencereyi ve özgün yayını doğrular. Yeni makbuzdaki bağlantının birincil dizinde yalnız ayrı yönlendirme özeti saklanır. Önceki bağlantılar korunur. Çalışma alanı, hassas açma ve denetim birincilden çözülür. Bkz. [ADR 1083](../adr/1083-edit-responses-on-the-assigned-target.md).

Yeni gönderim hassas cevapları etkin kuruluş anahtarıyla şifreleyip açık değer projeksiyonuyla aynı işlemde kaydeder. Korumalı e-posta alanının içerik kopyası liste metadata'sına yazılmaz. Doğrulanmış iletişim kanalı ve saklanmış makbuz teslim adresi mevcut işlevlerini korur. Bkz. [ADR 0833](../adr/0833-seal-new-submissions.md).

Gönderim öncesi kanca ve `submission.created` olayı aynı güvenli değer projeksiyonunu kullanır. Hassas cevaplar ve hassas dosya referansları `"[encrypted]"` işareti taşır. Sunucunun doğrulama ve dosya bağlama işlemleri özgün kanonik yanıt üzerinden sürer. Hassas makbuz adresi olay yerine gönderimle bağlantılı şifreli bir alanda saklanır. Makbuz işçisi gönderim sırasında bu adresi kullanır ve açmayı denetler. Bkz. [ADR 0829](../adr/0829-protected-submission-event-values.md).

Onay mesajı isteğe bağlı `results: { label, value, title?, text? }[]` taşır, bunlar alanların gönderimden sonra gösterdiği sonuçlardır.

`POST /api/public/v1/sessions/{id}/clock` açık sayfayı (`pageId`, özet ekranında `null`) kaydeder ve sunucu saatine göre `{ formMs, pageMs }` döndürür. Sınır yoksa değer `null` olur. Süresi dolan ve `block` kullanan formun gönderimi `409 conflict.time_limit` döndürür. `questionMs` yalnız `trackQuestions` açıkken saklanır.

`POST /api/public/v1/sessions/{id}/map/tile` (`{ z, x, y }`) bir harita görselini, `POST /api/public/v1/sessions/{id}/map/search` (`{ text }`) en çok beş yeri `{ places: { label, latitude, longitude }[] }` olarak döndürür. Yayındaki form haritalı bir alan içermiyorsa veya kurulumda sağlayıcı yoksa `404`, sağlayıcı yanıt vermezse `503` döner. Oturum yanıtı bu formlarda `map: { attribution, maxZoom, search }` taşır. Koordinat ve arama metni erişim kaydına düşmesin diye istek gövdesindedir.

Gönderim gövdesi en çok 1 MiB JSON'dur. Sunucu yayın rotasını ve süreyi yeniden hesaplar. `visitedPages` ve `clientDurationMs` kayıt kabulünü belirlemez. Gönderim IP başına 10 dakikada en çok 20 istek alır. Yayımlanmış zorunlu iletişim doğrulaması ve alan hataları `422` ile ilgili alan yoluna döner. Bkz. [ADR 0365](../adr/0365-respondent-submit-validation.md). Geçerli oturumun aynı `Idempotency-Key` ve aynı isteği, ilk makbuzu 24 saat içinde tekrar alabilir. İlk kabul bağlantı kotasını doldurmuşsa mevcut makbuza erişim korunur. Başka içerikle aynı anahtar `409` döndürür. Hassas alanı olan yayının kalıcı tekrar makbuzu, kuruluş ve katılımcı oturumu kapsamında şifrelenir. Geçerli katılımcının makbuz gösterimi ve eski makbuzların yeniden okunması korunur. Bkz. [ADR 0368](../adr/0368-submit-receipt-replay.md). Başarılı gönderimden sonra aynı oturumun `PUT /draft` isteği `409 conflict.respondent_submitted` döndürür. Bkz. [ADR 0360](../adr/0360-completed-submission-draft-removal.md).

Tus dosya uzunluğunu `Upload-Length`, parça konumunu `Upload-Offset` başlığıyla taşır. Oluşturma `Upload-Metadata` içindeki `fieldKey`, `name` ve isteğe bağlı `mime`, `size`, `path` değerlerini kullanır. İkili parça tipi `application/offset+octet-stream` olur. Bkz. [ADR 0339](../adr/0339-tus-request-contract.md).

Aktarım konumu başarılı `HEAD` ve `PATCH` yanıtlarının `Upload-Offset` başlığındadır. `HEAD` ayrıca uzunluğu döndürür. Geçerli konumdan farklı istek için `409`, bilinen ama süresi dolan ya da iptal edilen aktarım için `410`, oturuma ait olmayan aktarım için `404` kullanılır. Yanıtlar önbelleğe alınmaz. Bkz. [ADR 0340](../adr/0340-respondent-tus-transfer.md).

Tamamlanan kabul veya karantina durumunda `X-WF-File-Id`, `X-WF-File-Type`, `X-WF-File-Size` ve `X-WF-File-Status` döner. `Upload-Length` istemcinin özgün bayt boyutudur ve metaveri temizliğiyle değişmez. Tür, alan veya kanca reddi `422` döndürür ve `HEAD` üzerinde `X-WF-File-Status: rejected` olarak görünür. Bkz. [ADR 0341](../adr/0341-complete-private-respondent-uploads.md). Tarama bekleyen dosya `X-WF-File-Scan: pending` taşır. İmza ve çizim aynı oturumla `HEAD` çağrısından terminal sonucu alır. Bkz. [ADR 0358](../adr/0358-capture-scan-feedback.md).

Atanmış dosyanın karantina durumu, tarama işi ve takip olayı içerik hedefinde tutulur. Şifreli dosya yalnız birincildeki geçerli anahtar sürümüyle çözülebilir. Tarama servisine iletilen akışta mevcut boyut ve özet doğrulaması uygulanır. Bkz. [ADR 1064](../adr/1064-scan-assigned-private-files.md).

İmza ve çizim yüklemelerinde isteğe bağlı `replaceFileId` aynı oturum ve alanın dosyasını gösterir. Yeni PNG kabul edilince önceki kayıt aynı işlemde değiştirilir. Bkz. [ADR 0347](../adr/0347-captured-field-upload-replacement.md).

Uzak doğrulama, oturumun yayınında alan yoluna bağlı bir kuralı ve sabitlenen eklenti sürümünü ister. Bağlanmamış kural `404`, geçersiz parametre `422`, erişilemeyen katkı `503` döndürür. Erişim sınırı IP başına 240/dk ve oturum başına 60/dk. Yanıt saklanmaz. Bkz. [ADR 0328](../adr/0328-respondent-remote-validator-api.md).

Eklenti seçenekleri alan yolundaki `optionsSource` kimliğiyle eşleşmelidir. Bilinmeyen bağ `404`, geçersiz parametre `422`, erişilemeyen katkı `503` döndürür. Uzak doğrulama ile ortak hız sınırı uygulanır. Bkz. [ADR 0329](../adr/0329-respondent-data-source-api.md).

Dataset araması görünür ve etkin yayın alanının seçtiği etkin tenant veri setini kullanır. `q` en çok 100 karakterlik etiket önekidir ve `values` formun aday değerleridir. Dolduranın kilitli değerleri oturumdan alınır. `filter` aynı engine kurallarını kullanır. Güncel filtreye uyan seçimler arama sonuçlarının önünde döner. Sonuçta yalnız değer ve yerelleştirilmiş etiket bulunur. Yanıt 1.000 seçenek ve 256 KiB ile sınırlıdır. Hız limiti eklenti seçenekleriyle ortaktır. Yanıt saklanmaz. Bkz. [ADR 0415](../adr/0415-dataset-option-search.md).

Gönderimde dataset seçimi, güncel etkin sürüm ve sunucunun yeniden hesapladığı `filter` ile denetlenir. Geçersiz seçim kendi alanında `422 validation.dataset_option` döndürür. Veri seti doğrulama sırasında değişirse işlem `409 conflict.submission_stale` döndürür. Bkz. [ADR 0415](../adr/0415-dataset-option-search.md).

Dil değişikliği geçerli bearer ve oturuma bağlı yayındaki bir dil etiketi gerektirir. Eşleşmeyen dil `422 validation.respondent_locale` döndürür. Bkz. [ADR 0327](../adr/0327-respondent-language.md).

Yönetim link listesi varsayılan public bağlantı ve ardından en yeni tokenlı bağlantılarla başlar. Public adres listede kopyalanabilir. Tokenlı adres yalnız ilk başarılı oluşturma yanıtında verilir. `Idempotency-Key` tekrarında aynı kayıt ve boş adres döner. `PATCH` ve `DELETE` güncel satır ETag'ini ister. Public bağlantı duraklatılabilir. İptal edilen tokenlı bağlantı yeniden açılamaz. Bkz. [ADR 0304](../adr/0304-form-link-management.md).

Toplu istek JSON `recipients` veya RFC 4180 `csv` metni, isteğe bağlı kullanım aralığı/sınırı ve `sendEmail` alır. Bir grupta en çok 200 benzersiz alıcı, e-posta seçilirse 20 alıcı vardır. İlk yanıttaki `items` her oluşturulan kaydı, adresi ve teslim durumunu taşır. Tekrarda adres boş, teslim durumu `replayed` olur. Bağlantılar kurulumda kaydedilen public origin'i kullanır. Bkz. [ADR 0307](../adr/0307-bulk-personal-form-links.md). Yönetim paneli sonucu `email,name,url,delivery` sütunlarıyla indirir. Bkz. [ADR 0308](../adr/0308-download-personal-form-links.md).

Anonim başlangıç `201` ile yeni oturum kanıtı ve sürüme bağlı bootstrap döndürür. Kapalı bağlantı `410 link.closed`, bilinmeyen bağlantı `404`, işlem sırasında değişen yayın `409 conflict.form_version` döndürür. IP ve bağlantı hız limiti uygulanır. Bkz. [ADR 0312](../adr/0312-public-session-bootstrap.md). Runtime belgesi `X-WF-Form-Version` ile okuduğu sürümü bildirir. Fark durumunda yeni oturum açılmaz.

Mevcut oturum `Authorization: Bearer rs_…` ile açılır. Yol kimliği kanıtla aynı olmalıdır. Hatalı veya süresi bitmiş kanıt `401`, artık kapalı bağlantı `410` döner. İlk yayın sürümü, bağlam ve varsa mevcut taslak korunur. Bkz. [ADR 0313](../adr/0313-read-respondent-session.md).

Taslak kaydı aynı oturum kanıtı ve yayımlanan formun devam ayarını ister. Yalnız geçerli sayfa ve düzenlenebilir alanlar kaydedilir. İlk kilitli değerler korunur. Başarılı kayıt `204` döner. Bkz. [ADR 0314](../adr/0314-save-respondent-draft.md).

Hassas alan içeren bir yayının taslak değerleri PostgreSQL'de kuruluş anahtarıyla şifrelenir. Geçerli oturum veya devam bağlantısı aynı taslağı açar. Eski kayıtlar okunabilir ve sonraki kayıtta yeni biçime geçer. Bkz. [ADR 0919](../adr/0919-respondent-draft-encryption.md).

Devam bağlantısı kaydedilmiş taslağı olan, e-posta devamı etkin oturuma gönderilir. Kurulumun yayın adresi kullanılır. Gönderimler IP, oturum ve alıcı başına sınırlıdır. Yeni bağlantı öncekinin yerini alır. Onay isteği, oturum süresi içinde ve en çok on dakika geçerli olan kanıtı tek işlemde tüketir, oturum bearer kanıtını yeniler ve ilk yayındaki taslağı açar. Kurtarma isteği yalnız tanıtıcıyı alır ve kayıtlı alıcıya yeni kanıt gönderebilir. GET, HEAD ve kurtarma yanıtı taslak içeriğini veya alıcıyı döndürmez. Bkz. [ADR 1133](../adr/1133-expire-respondent-email-authorization.md).

Doğrulama isteği yayımlanmış üst düzey alan için e-posta adresi veya E.164 biçiminde telefon alır. İlgili kanal hazırsa başlangıç `204` döner. Başarılı kontrol `{ fieldKey, value, verified }` döndürür ve sonraki taslak yazmaları bu alanı korur. Aynı alan yeniden doğrulanamaz. Beş hatalı kod hakkı oturum boyunca ortaktır. Oturumda hak kalmadığında `429 respondent.verification_attempts_exhausted` döner. Bkz. [ADR 0323](../adr/0323-respondent-verification.md).

Atanmış temanın geçerli `custom_css` kaydı bootstrap yanıtında `theme.customCss` olarak taşınır. Runtime, form kapsamına alınmış stili belgenin CSP nonce değeriyle uygular. Tema CSS'i veritabanındaki atanmış tema kaydından gelir. Bkz. [ADR 0398](../adr/0398-published-form-theme-css.md).

Atanmış temanın seçilmiş ve temiz görselleri bootstrap yanıtında `theme.media.logoFileId` ve `theme.media.backgroundFileId` alanlarıyla iletilir. Mevcut oturum medyası yolu yalnız atanmış temanın bu dosyalarına imzalı bağlantı verebilir. Tema medyası değiştiğinde yeni form açılışı atamayı yeniden okur. Bkz. [ADR 0405](../adr/0405-private-theme-media.md).

Telefon başlangıcı için kurulumun SMS kanalı gerekir. Sağlayıcı isteği kabul ettiğinde `204` döner. Sağlayıcı isteği reddederse başlangıç `503` döner ve o denemenin kodu kapatılır. Kullanıcı tamamlanmamış doğrulamayı mevcut gönderim kotası içinde yeniden başlatabilir. Bkz. [ADR 0391](../adr/0391-sms-notification-channels.md).

#### 4.5.1 Kuruluş temaları

| Metot ve yol | Davranış |
| --- | --- |
| `GET /api/v1/themes` | `themes:manage` — `limit`, `cursor` ve isteğe bağlı `archived=true` ile liste |
| `POST /api/v1/themes` | `themes:manage` — `{ name, tokens, customCss }` alır, `201` ve `ETag` döndürür |
| `GET /api/v1/themes/{id}` | `themes:manage` — düzenlenebilir tema kaydı ve `ETag` |
| `PATCH /api/v1/themes/{id}` | `themes:manage` — güncel `If-Match` ile ad, token, CSS veya `archived: false` |
| `DELETE /api/v1/themes/{id}` | `themes:manage` — güncel `If-Match` ile geri alınabilir arşivleme |
| `POST /api/v1/themes/validate-css` | `themes:manage` — `{ css }` alır ve doğrulanmış `{ css }` döndürür |
| `POST /api/v1/themes/{id}/media` | `themes:manage` — `X-WF-Filename` ve PNG, JPEG veya WebP içeriğiyle özel görsel yükler |
| `GET /api/v1/themes/{id}/media` | `themes:manage` — temiz tema görsellerini sayfalar |
| `GET /api/v1/themes/{id}/media/{fileId}/url` | `themes:manage` — temiz tema görselinin baytlarını `X-WF-Media-Transport: stream` ile döndürür. Başlıksız istek imzalı `{ url, expiresAt }` alır. |
| `GET /api/v1/forms/{id}/theme-options` | Form için `forms:edit` — etkin tema seçenekleri, sayfalama ve mevcut `selected` kayıt |
| `PATCH /api/v1/forms/{id}` | Form için `forms:edit` — `themeId` ile etkin tema seçimi veya `null` ile kuruluş varsayılanı |

Yönetim SDK'sı form ve tema önizlemelerinde akışı ister. Sunucu geçerli kuruluş ve kaynak iznini denetler. Akış, özel dosya önbellek politikasını ve tek bayt aralığını destekler. Bkz. [ADR 1231](../adr/1231-stream-management-image-previews.md).

Tema kaydında `customCss` düzenlenebilir kaynak metnidir. Geçersiz CSS `422 validation.theme_css` ve güvenli konum bilgisi döndürür. Yeni yazımlar açık/koyu paleti, yazı tipi, yoğunluk, köşe yarıçapı ve renkli arka planla yerleşimi doğrular. Eski kayıtlar okunabilir. Bkz. [ADR 0400](../adr/0400-theme-record-management.md).

Özel tema görselleri en fazla 8 MiB yüklenebilir. Mevcut tema `logoFileId` veya `tokens.layout.background: { kind: 'image', value: fileId }` ile kendisine ait temiz görseli seçer. Logo için `null`, arka plan için görselsiz yerleşim seçimi kaldırır. Bkz. [ADR 0405](../adr/0405-private-theme-media.md).

Atanmış kuruluşun tema kayıtları, yükleme olayları ve tekrar makbuzları form içeriğinin veritabanındadır. Üye izni, etkin çalışma alanı, yükleme kancaları ve imzalı bağlantının kurulum adresi birincilde çözülür. Bkz. [ADR 1072](../adr/1072-manage-assigned-form-themes.md).

#### 4.5.2 Kuruluş alan adları

| Metot ve yol | Davranış |
| --- | --- |
| `GET /api/v1/domains` | `domains:manage` — `limit`, `cursor` ve isteğe bağlı `archived=true` |
| `POST /api/v1/domains` | `domains:manage` — `{ hostname }` ile doğrulanmayı bekleyen alan adını kaydeder |
| `GET /api/v1/domains/{id}` | `domains:manage` — alan adı, doğrulama kanıtı ve revizyon ETag'i |
| `PATCH /api/v1/domains/{id}` | `domains:manage` — güncel `If-Match` ile `{ archived: false }` göndererek yeniden doğrulamaya açar |
| `POST /api/v1/domains/{id}/verify` | `domains:manage` — `If-Match` ile `{ method: 'dns' \| 'http' }` seçer ve güncel sahiplik kanıtını doğrular |
| `DELETE /api/v1/domains/{id}` | `domains:manage` — güncel `If-Match` ile kaydı arşivler |

Oluşturma idempotenttir ve `201` ile kaydı döndürür. Liste doğrulama kanıtı içermez. Etkin alan adı için başka tenant kaydı `409 conflict.domain_hostname`, plan sınırı `402 quota.custom_domains` döndürür. Bkz. [ADR 0406](../adr/0406-tenant-domain-registration.md).

Doğrulama, doğru kanıtı bulduğunda güncel ETag'i döndürür ve `verifiedAt` alanını kaydeder. Gönderilen kanıt bulunamadığında `422 validation.domain_proof`, işlem sırasında revizyon değişirse `409 conflict.stale` döner. TLS durumu ayrı tutulur.

Caddy izin sorgusu `GET /api/internal/tls/allowed?domain=<hostname>` yalnız özel TLS dinleyicisinde vardır. İç ağdan gelen doğrulanmış ve etkin alan adı isteği gövdesiz `200`, diğerleri gövdesiz `404` alır. Sorgu, sertifika durumunu güncellemez. Bkz. [ADR 0409](../adr/0409-private-tls-permission-listener.md).

`POST /api/public/v1/sessions/:id/payments/quote` oturumun Bearer kanıtıyla `{ values }` alır. Sunucu, oturumun sabit yayınında gönderim yolundaki tek etkin ödeme alanını değerlendirir ve `{ fieldId, fieldPath, provider, amountMinor, currency, mode, description }` döndürür. Geçersiz fiyat veya alan seçimi 422, kullanılamayan katkı 503 verir. Bkz. [ADR 1392](../adr/1392-bind-form-payment-quotes.md).

`POST /api/public/v1/sessions/:id/payments/intent` aynı kanıt ve değerleri alır. Başarıda `{ paymentIntentId, client, expiresAt, quote }` döndürür ve önbelleğe alınmaz. Sunucu fiyatı doğrulanmış yanıtlardan hesaplar. Sağlayıcı alıcı bilgisi istiyorsa gerekli etkin alanların eksikliği veya sağlayıcı biçimine uymaması rezervasyondan önce 422 döndürür. Yayın denetimi sağlayıcının istediği her eşlemeyi hassas, tekrarsız metin alanına bağlamayı gerektirir. Bkz. [ADR 1453](../adr/1453-author-checkout-field-mappings-in-the-builder.md). Aynı fiyatta alıcı değiştiğinde eski rezervasyon ikinci checkout açmaz ve değişen yanıt için ödeme kanıtı sayılmaz. Fiyat ve checkout yanıtlarında alıcı bilgisi yer almaz. Bkz. [ADR 1450](../adr/1450-bind-checkout-data-to-published-form-fields.md). Eşzamanlı işlem veya uzlaştırma gerektiren kayıt 409 döndürür. Tek denemelik sağlayıcıda yerel olarak tamamlanamayan rezervasyon aynı fiyat için yeniden oluşturulmaz. Bkz. [ADR 1448](../adr/1448-preserve-single-attempt-payment-reservations.md). `POST /api/public/v1/sessions/:id/submit` etkin ödeme alanı için `paymentIntentId` ister. Yanıt, yalnız aynı oturum ve fiyat için tam tutar doğrulandığında kaydedilir. Eksik ya da uyuşmayan kanıt 402 döndürür. `GET /payments/checkout/return` katılımcıyı özgün form sekmesine yönlendiren sabit bilgi sayfasıdır. Aynı yolun `POST` isteği yalnız sorgusuz GET adresine `303` döndürür. İstek gövdesi ve sorgu, ödeme doğrulamasını etkilemez ve yanıta aktarılmaz. Bkz. [ADR 1451](../adr/1451-accept-browser-checkout-post-returns.md). Bkz. [ADR 1396](../adr/1396-keep-respondent-checkout-in-the-form-session.md).

Checkout hazırlama ve ödeme doğrulaması sırasında `422 validation.payment_checkout_data`, düzeltilebilir etkin alıcı alanları için standart `issues` yollarını döndürür. Yol, yayımlanmış form alanının anahtarıdır. Sağlayıcı anahtarları, değerler ve ham doğrulama metni yanıta girmez. Eşlemesi olmayan hata genel 422 olarak kalır. Bkz. [ADR 1650](../adr/1650-focus-checkout-preparation-issues.md).

Checkout hazırlama ucu `409 conflict.payment_pending` döndürürse katılımcı aynı oturum ve cevaplarla hazırlamayı açıkça yineleyebilir. Hazırlama ucu güncel doğrulamayı ve rezervasyon kurallarını her seferinde uygular. Değişen cevaplar normal gönderim doğrulamasından geçer. `409 conflict.payment_unavailable` ayrı uzlaştırma durumudur. Bkz. [ADR 1651](../adr/1651-resume-pending-checkout-preparation.md).

Ödeme bağlantısının `expiresAt` süresi dolduğunda aynı kaydın checkout bağlantısı yeniden verilmez. Özgün katılımcı oturumu geçerliyse gönderim, tamamlanmış yerel ödeme kaydının durumunu sağlayıcıdan sorgular. Yalnız aynı oturum, form yayını, hesap, tutar, para birimi ve ödeme kipine uyan doğrulama kabul edilir. Kayıt yanıtla aynı işlemde bir kez kullanılır. Bkz. [ADR 1531](../adr/1531-verify-paid-checkout-after-link-expiry.md).

Özgün oturumda `POST /api/public/v1/sessions/:id/payments/intent` isteği `recoverCompleted: true` ile tamamlanmış bir ödeme arayabilir. Bağlantı süresi dolmuşsa sunucu eşleşen, tüketilmemiş kaydı ve güncel sağlayıcı sonucunu doğrular. Başarıda aynı `paymentIntentId` ve `client: { kind: 'verify' }` döner. İstemci adres veya sır almaz; yanıt normal gönderim isteğiyle doğrulanarak kaydedilir. Bekleyen veya uyuşmayan süresi dolmuş kayıt için 409 davranışı geçerlidir. Bkz. [ADR 1532](../adr/1532-recover-completed-checkout-in-the-original-session.md).

`POST /api/public/v1/payments/:tenantId/:provider/webhook` etkin sağlayıcının imzalı JSON isteğini kabul eder. Geçersiz doğrulama 401, başarılı işlem, tekrar veya yok sayılan bildirim 204 döndürür. Sağlayıcı geçici olarak okunamıyorsa 503 döner. Bildirim sonucu, eşleşen kuruluş ve ödeme kaydının atanmış veritabanında kaydedilir. Bkz. [ADR 1397](../adr/1397-verify-stripe-payment-notifications.md).

`payment-iyzico` için bildirim `X-IYZ-SIGNATURE-V3` taşır. İmzalı checkout sonucu henüz başarıyı kesinleştirmediyse başarı bildirimi 503 döndürür. Form yanıtının kaydı, katılımcı oturumundaki gönderim isteğiyle yapılır. Bkz. [ADR 1454](../adr/1454-verify-iyzico-hosted-payment-notifications.md).

`POST /api/v1/submissions/:id/payment/refunds` etkin yönetim oturumu, kuruluş düzeyinde `tenant:manage` ve çalışma alanında `submissions:read` ister. `Idempotency-Key` zorunludur. `{ amountMinor: null }` doğrulanmış kalan tutarı, pozitif bir tam sayı kısmi tutarı iade eder. Yanıt `{ refundId, amountMinor, currency, status }` döndürür. `pending` durumunda aynı anahtar ve gövdeyle tekrar çağrı güncel sonucu alır. Uyuşmayan anahtar, tutar veya tamamlanmamış başka işlem 409 döndürür. Tek denemelik iade rezervasyonu sağlayıcıda belirsiz kalırsa, aynı ve farklı anahtarlar için ek iade oluşturma engellenir. Bkz. [ADR 1448](../adr/1448-preserve-single-attempt-payment-reservations.md). Bkz. [ADR 1398](../adr/1398-reserve-administrator-refunds.md).

İade ve sağlayıcı bildirimi, ödemenin yapıldığı yayının kayıtlı eklenti sürümünü de kabul eder. Bu yalnız kurulu yerleşik eklenti o sürümdeki yayınlara hizmet edebiliyorsa geçerlidir. Hesap bağı değişmişse işlem reddedilir. Bkz. [ADR 1678](../adr/1678-run-publications-on-compatible-built-in-plugins.md).

`POST /api/v1/submissions/:id/payment/refunds/:refundId/refresh` aynı yönetim yetkilerini ve boş JSON nesnesini ister. Kaydedilmiş sağlayıcı iadesini özgün hesap üzerinden okur ve aynı makbuzu döndürür. Sonuçlanan kayıtlar doğrudan döner. Desteklenen tek denemelik rezervasyon özgün iade referansıyla sorgulanabilir. Kesin sonuç bulunmadığında 409 döner ve rezervasyon korunur. Yanıt ayrıntısındaki bir iade girdisi bu durum sorgusunu göstermek için isteğe bağlı `canCheck: true` taşıyabilir. Bkz. [ADR 1400](../adr/1400-confirm-inbox-refunds.md) ve [ADR 1456](../adr/1456-reconcile-single-attempt-refunds.md).

iyzico iadesinde doğrulanan bakiye, sağlayıcı panelinden yapılmış iadeleri de içerir. Tutarsız bir sağlayıcı kaydıyla iade oluşturulamaz. Refund V2 sonucu kesinleşmezse aynı ödeme için açık rezervasyon korunur. Bkz. [ADR 1455](../adr/1455-connect-iyzico-administrator-refunds.md).

### 4.6 Submission'lar (Faz 3)

`GET /api/v1/forms/:id/submissions` için `includePaymentStatus=true` satırlara `paymentStatus`, sayfaya `hasPayments` ekler. `paymentStatus=none|authorized|captured|partially_refunded|refunded` sonucu sayfalamadan önce süzer, aynı alanları ekler ve imleci seçilen ödeme durumuna bağlar. Durum, yanıt detayındaki kayıtlı ödeme hesabıyla aynıdır. Bkz. [ADR 1401](../adr/1401-filter-inbox-payment-status.md).

Aynı uçta `includeOptions=true`, yayında sabit seçeneği olan seçim alanlarının `fields` tanımına `options: [{ value, label }]` ekler. Veri kaynağından gelen seçenekler eklenmez. Parametre verilmezse yanıt biçimi değişmez. Pano bileşeni ucu aynı parametreyi `saved-view` kolonları için kabul eder.

`GET /api/v1/submissions/:id`, doğrulanmış ödeme bağlıysa `payment` alanı döndürür. Alan tahsilat veya provizyon durumunu, tutar ve para birimini, toplam onaylanmış iadeyi ve açık kayıt öncelikli en son 20 iade isteğini içerir. Okuma, yanıtın çalışma alanı yetkisiyle atanmış veritabanında yapılır. Sağlayıcı çağrısı yapmaz. ETag yanıt düzenleme revizyonunu temsil eder. Bkz. [ADR 1399](../adr/1399-show-recorded-response-payments.md).

Yanıt düzenleyicisi atanmış özgün yayımı, yanıt değerlerini ve sabit veri seçeneklerini kullanır. Durum, atama, etiket, değer ve zaman çizelgesi aynı hedef işleminde yazılır. Atanacak üyeler, etkin eklentiler, şifreleme ve hassas okuma denetimi birincilden çözülür. Bkz. [ADR 1017](../adr/1017-route-managed-response-edits.md).

Atama ve notta söz etme seçimleri atanmış form veya yanıtın çalışma alanını bulur. Birincil, etkin çalışma alanı ile okuyabilen üye adlarını doğrular. Bkz. [ADR 1022](../adr/1022-route-inbox-member-pickers.md).

Kayıtlı görünümlerin sorgusu, kişisel sahipliği, değişiklik revizyonu ve oluşturma tekrar kaydı atanmış form veritabanındadır. Birincil veritabanı güncel kullanıcı izinlerini ve etkin çalışma alanı ile eklentileri doğrular, görünüm kaldırma olayını kuruluşun denetim zincirine bağlar. Bkz. [ADR 1043](../adr/1043-manage-saved-views-on-the-assigned-database.md).

Tamamlanmış gizlilik arşivinin imzalı bağlantısı ve indirme ucu atanmış istek ile dosyayı kullanır. Birincil her istekte güncel kuruluş ve korumalı yanıt izinlerini doğrular. Bkz. [ADR 1048](../adr/1048-read-privacy-archives-on-the-assigned-database.md).

| Metot ve yol | İzin |
| --- | --- |
| `GET /api/v1/forms/:id/submissions` | `submissions:read` — `?filter&sort&cursor&view` |
| `GET /api/v1/submissions/:id` | `submissions:read` — değerler, meta, dosyalar, olaylar, belgeler |
| `GET /api/v1/submissions/:id/edit-context` | `submissions:read` ve `submissions:edit` — özgün yayın, değerler, kilitler, runtime paketleri ve `ETag`, düzeltme için `correction.verifiedRecipient` ve yayımlanmış düzenlenebilir alanlar |
| `POST /api/v1/submissions/:id/edit-options` | Aynı izinler ve `If-Match` — `{ path, q, values }` için yayımdaki etkin alanın seçenekleri |
| `GET /api/v1/submissions/:id/notifications` | `submissions:read` — alındı e-postası ve ekip teslim özeti |
| `GET/PATCH /api/v1/tenant/notifications/smtp` | `plugins:manage` — form e-postalarının SMTP ayarı |
| `PATCH /api/v1/submissions/:id` | `submissions:edit` ve `If-Match` — `{ values?, status?, assigneeId?, tags? }` |
| `POST /api/v1/submissions/:id/notes` | `submissions:comment` — `{ text }`, `Idempotency-Key`, `201 { id, createdAt }` |
| `POST /api/v1/submissions/:id/request-changes` | `submissions:edit`, `If-Match` ve `Idempotency-Key` — `{ note, fieldKeys: string[] \| null }` → `201 { id, createdAt, expiresAt }` |
| `POST /api/v1/submissions/bulk` | `submissions:edit` — `{ ids \| filter, action, params }` |
| `GET /api/v1/forms/:id/submissions/assignees` | `submissions:edit` — etkin ve atanabilir üyeler |
| `GET /api/v1/forms/:id/inbox-actions` | `submissions:read` — etkin ve izinli eylemler |
| `POST /api/v1/forms/:id/inbox-actions/:pluginId/:actionName` | `submissions:read` ve eylemin izni — `{ ids, mode, params }` |
| `DELETE /api/v1/submissions/:id` | Çalışma alanında `submissions:delete` ve güncel `If-Match` — yanıtı gizler, `204` |
| `GET /api/v1/forms/:id/views`, `GET /api/v1/forms/:id/views/:viewId` | `submissions:read` — kişisel ve paylaşılan görünümler |
| `POST /api/v1/forms/:id/views`, `PATCH /api/v1/forms/:id/views/:viewId` | Kişisel görünüm için `submissions:read`, paylaşılan görünüm için `submissions:edit` |
| `DELETE /api/v1/forms/:id/views/:viewId` | `submissions:read` ve güncel `If-Match` — kişisel görünümün sahibi veya paylaşılan görünüm için `submissions:edit`, `204` |
| `POST /api/v1/forms/:id/exports` | `submissions:read` ve `submissions:export` — `{ format, filter?, columns?, ids?, repeat?, bom?, includeFiles?, transformer? }`, `202`. Dönüştürücü seçildiyse isteğe kuruluş betiğinin etkin sürümü sabitlenir. |
| `GET /api/v1/forms/:id/exports` | Aynı izinler — isteyen kimliğin iş geçmişi, etkin biçimler, varsa etkin `transformers` listesi, `cursor`, `limit`. Dönüştürücüler yalnız `{ id, name }` taşır. |
| `GET /api/v1/exports/:id` | Aynı izinler — kendi işinin durumu |
| `GET /api/v1/exports/:id/url` | Aynı izinler — hazır dosya için beş dakikalık `{ url, expiresAt }` |
| `GET /api/v1/exports/:id/download` | Aynı izinler ve `exp`, `sig` — özel dosya gövdesi, tek `bytes` aralığı. Hazır CSV çıktıları `text/csv; charset=utf-8` taşır. [ADR 1165](../adr/1165-declare-utf8-csv-exports.md) |
| `GET/HEAD /api/v1/exports/:id/content` | Aynı güncel izinler ve isteyen kimlik — hazır, süresi dolmamış özel dosya. Varsa tek `tenant` değeri etkin kuruluşla eşleşir. GET aynı dosya başlıklarını ve tek `bytes` aralığını sunar. HEAD yalnız üstveri döndürür. [ADR 1197](../adr/1197-stream-response-exports-with-live-authorization.md) |
| `GET/POST /api/v1/forms/:id/export-schedules` | `submissions:read` ve `submissions:export` ile kullanıcı oturumu, sahibin programları |
| `GET/PATCH /api/v1/forms/:id/export-schedules/:scheduleId` | Aynı izinler ve program sahibi. PATCH için `If-Match` |
| `GET /api/v1/forms/:id/export-schedules/recipients` | Aynı izinler ve kullanıcı oturumu, etkin ve iki izne de sahip üyeler |
| `GET /api/v1/files/:id/url` | Formun çalışma alanında `submissions:read` — gönderi ekine beş dakikalık `{ url, expiresAt }`, isteğe bağlı `?disposition=inline` |
| `GET/HEAD /files/:id?exp&sig` | İmzalı adres — güncel `clean` dosya, `GET` için tek `bytes` aralığı |
| `GET /api/v1/gdpr-requests` | Kuruluş `gdpr:manage` — `?cursor&limit`, talep kayıtları |
| `POST /api/v1/gdpr-requests` | Kuruluş `gdpr:manage` — `{ kind, email }`, `Idempotency-Key` ile `201` talep kaydı |
| `POST /api/v1/gdpr-requests/:id/prepare` | Kuruluş `gdpr:manage` — kayıtlı erişim isteğini işleme alır, `202` güncel durum |
| `GET /api/v1/gdpr-requests/:id/erase-scope` | Kullanıcı oturumu ve kuruluş `gdpr:manage` — `{ count, resume }` ve kapsam `ETag` başlığı |
| `POST /api/v1/gdpr-requests/:id/erase` | Aynı yetki ve güncel `If-Match` — onaylanan kapsamı kuyruğa alır, `202` güncel durum |
| `GET /api/v1/gdpr-requests/:id/url` | Kuruluş `gdpr:manage` — hazır paket için en fazla beş dakikalık `{ url, expiresAt }` |
| `GET /api/v1/gdpr-requests/:id/download` | Güncel kuruluş `gdpr:manage`, `exp` ve `sig` — özel ZIP gövdesi, tek `bytes` aralığı |
| `GET/HEAD /api/v1/gdpr-requests/:id/content` | Güncel kuruluş `gdpr:manage` ve arşivin korumalı çalışma alanlarında güncel hassas okuma izni. ZIP akışı veya dosya üstverisi. İsteğe bağlı `tenant` etkin kuruluşla eşleşir. |
| `GET/POST/PATCH/DELETE /api/v1/webhooks`, endpoint altındaki teslim geçmişi ve yeniden gönderme | `webhooks:manage` |
| `GET /api/v1/datasets` ve `GET /api/v1/datasets/{id}` | `datasets:manage` — listede `cursor`, `limit`, `archived` |
| `POST /api/v1/datasets` | `datasets:manage` — `{ key, name, columns, rowKeyColumn }` |
| `PATCH/DELETE /api/v1/datasets/{id}` | `datasets:manage` — `If-Match` ile değiştir, arşivle veya `archived: false` ile geri aç |
| `GET /api/v1/datasets/{id}/rows` | `datasets:manage` — etkin sürümün `{ version, items, nextCursor }` sayfası |
| `PUT /api/v1/datasets/{id}/rows?mode=replace\|upsert` | `datasets:manage` — `If-Match` ile CSV veya JSON etkin satır sürümünü güncelle |

Kapsam hesabı korumalı e-posta alanlarını kuruluş anahtarına bağlı HMAC özetiyle eşler. Bu adımda alan değerleri açılmaz. Anonimleştirme hem şifreli değeri hem eşleme özetini temizler. Bkz. [ADR 0831](../adr/0831-protected-email-privacy-matching.md).

Korumalı yanıt içeren gizlilik arşivi, kapsanan her çalışma alanında `submissions:read_sensitive` izni ister. Arşiv hazırlanırken korumalı yanıt kimlikleri denetlenir. İşlem sonunda çalışma alanı kapsamı kaydedilir. İndirme bağlantısı oluşturulurken ve kullanılırken güncel izin tekrar doğrulanır. Bkz. [ADR 0832](../adr/0832-protected-privacy-archives.md).

Kişisel veri talep kaydı `id`, `kind`, `status`, `createdAt` ve `completedAt` taşır. İlk durum `recorded` değeridir. E-posta ve şifreli değer yönetim yanıtı veya olay yüküne girmez. Aynı idempotency anahtarı aynı normalleştirilmiş adres ve tür için aynı kaydı döndürür.

Tamamlanan erişim paketinin indirme adresi API ile aynı origin’de ve yalnız ilgili talebin rotasındadır. Her indirme güncel kuruluş yetkisini, özel dosya ilişkisini, imzayı ve tamamlanmadan başlayan yedi günlük erişim penceresini denetler. Geçersiz veya süresi bitmiş paket `404` döner. İndirme ve bağlantı yanıtları özel ve önbelleksizdir. Bkz. [ADR 0465](../adr/0465-authorized-privacy-download.md).

Atanmış kuruluşta kişisel veri talebi ve erişim arşivi güncel içerik hedefinde tutulur. Şifreli adres ve işlem anahtarının ayırdığı kimlik birincilden çözülür. Arşiv işi birincil izinleri, anahtarları, atamayı ve hedefin güncel silme revizyonunu denetler. İndirme ve arşiv süresi mevcut kuralları korur. Bkz. [ADR 1082](../adr/1082-export-assigned-privacy-archives.md).

Atanmış veri silme isteği güncel kapsamı, revizyonu ve hukukî kilidi içerik hedefinde doğrular. Birincil yetkili üye ve şifreli adres kapsamı bağlar. Yanıt temizliği hedefte tamamlandıktan sonra adres kopyası birincilden ve onaylı dosyaların baytları özel depodan kaldırılır. Bkz. [ADR 1086](../adr/1086-erase-assigned-response-data.md).

Kuruluş panelindeki `/admin/settings/privacy` sayfası kuruluş kapsamındaki `gdpr:manage` yetkisiyle açılır. Erişim ve silme talepleri kaydedilebilir. Geçmiş, e-posta adresini göstermeden talep türünü, zamanını, referansını ve durumunu listeler. Erişim işlemi buradan başlatılır ve tamamlandığında ZIP indirilebilir. Silme talebi inceleme kaydı olarak görünür. Bkz. [ADR 0466](../adr/0466-organization-privacy-ui.md).

Gizlilik ekranı `content` adresinde önce HEAD ile kullanılabilirliği denetler, ardından tarayıcının yerel indirmesini başlatır. GET isteği kuruluşu, güncel izinleri, arşiv kaydını, dosya bağı ve süresini yeniden doğrular. Tek bayt aralığı desteklenir. SDK, yeni uçta yalnız `404 http.not_found` alınırsa eski imzalı indirmeye döner. Bkz. [ADR 1222](../adr/1222-stream-privacy-archives-with-live-authorization.md).

Betikli yanıt için `/admin/forms/:formId/submissions/:id/edit` özel yönetim belgesidir. Kuruluş oturumu, yanıtın çalışma alanında `submissions:read` ve `submissions:edit` ister. Korunan yanıt için `submissions:read_sensitive` da gerektirir. İlk HTML kaynak veya yanıt değeri taşımaz. `GET /api/v1/forms/:formId/submissions/:id/edit-functions?version=:versionId`, aynı kökenli yetkili kullanıcı isteğinde `{ versionId, scripts }` döndürür ve sonucu önbelleğe aldırmaz. Yanıtın sürüm kimliği değişmişse 409 döner. `scripts` yalnız ilgili yayının `script_lock` içindeki fonksiyon sürümlerini içerir. Bkz. [ADR 0914](../adr/0914-organization-script-editor-preview-policy.md). `edit-context?scriptStatus=1` yalnız betikli özgün yayınlar için `usesTenantScripts: true` taşır. Yönetim arayüzü bu işaretle özel belgeye geçiş sunar. Yetkili `edit-functions` ve `draft/preview-functions` yanıtları, alan doğrulayıcısı kullanıldığında `validatorScripts` alanını ekler. Taslak yalnız kayıtlı revizyonda kullanılan etkin doğrulayıcıyı, yanıt düzenleyicisi özgün yayımın kilitli sürümünü alır.

Düzeltme isteği, yanıtın gönderim sırasında doğrulanan e-postasıyla sınırlıdır. E-postadaki tanıtıcı ve tek kullanımlık kanıt noktayla ayrılır ve `/e/review` adresinin tarayıcı parçasında taşınır. Açık onay kanıtı düzenleme yetkisine çevirir. İkisi için de üst sınır on dakikadır. Salt tanıtıcı, özgün doğrulanmış alıcıya yeniden gönderim ister. [ADR 1134](../adr/1134-scope-emailed-task-authorization.md). Not 1–2.000 karakterdir. Alan listesi 1–200 farklı yayımlanmış düzenlenebilir üst düzey anahtar ya da tüm alanları ifade eden `null` değerini alır. Teslim kuyruklanır. Adres ve düzenleme kanıtı yanıtta bulunmaz. Aynı anahtar ve gövde tek istek oluşturur. Geçerli alıcı yoksa `409 conflict.correction_recipient` döner.

Taslak devamı ve e-posta düzeltme onayları aynı belge içinde güncel adres parçasına bağlıdır. Parça değiştiğinde önceki onay durumu kapanır. Bekleyen düzeltme isteği eski düzenleyiciye yönlendiremez. Devam veya düzeltme yalnız güncel bağlantıda açık onaydan sonra gönderilir. [ADR 1542](../adr/1542-keep-respondent-review-confirmation-bound-to-the-address.md)

Atanmış yanıtta yönetim ve akış düzeltme isteğini yanıtın hedefinde kaydeder. Tüketici aynı hedeften geçerli isteği ve özgün alıcıyı seçer. Çalışma alanı, alıcı anahtarı ve posta ayarı birincilden çözülür. Bkz. [ADR 1084](../adr/1084-deliver-assigned-response-corrections.md).

Hassas doğrulanmış alıcı düzeltme isteği için kullanılabilir. Yönetim ve iş akışı yalnız eşleşen ziyaretçi oturumunda doğrulama kaydı bulunduğunu kullanır. Teslim işçisi e-posta değerini aynı kuruluş, yayın ve oturum kapsamında açar ve gönderimin kimlik özetiyle eşleştirir. Düzeltme makbuzu, olay ve denetim kaydı adres taşımaz. Bkz. [ADR 0926](../adr/0926-protect-verified-respondent-contact.md).

Kuruluş panelinde veri setleri `/admin/settings/datasets` yolunda görünür. Oluşturma, kolon ve satır kimliği tanımlamayı içerir. İlk yüklemeden sonra ad düzenlenebilir. Arşiv ve geri açma güncel revizyonu kullanır. Satırlar sekmesi etkin sürümü gösterir, CSV ve JSON dosyasını kip seçimiyle yükler ve başarıda sayfayı yeniler. [ADR 0416](../adr/0416-dataset-management-ui.md).

Veri kümesi yönetimi üyeliği ve `datasets:manage` iznini birincilde doğrular. Ayarlar, satır sürümleri, istek tekrarları ve olaylar form seçenekleriyle aynı atanmış veritabanındadır. Bkz. [ADR 1021](../adr/1021-route-organization-datasets.md).

Dataset kolonları `{ key, label, type }` biçimindedir. `type` değeri `string`, `number`, `boolean` veya `date` olabilir. Dataset anahtarı oluşturulduktan sonra sabittir. Kolonlar ve satır anahtarı ilk satır sürümü oluşturulana kadar düzenlenebilir. Arşivleme satırları korur. Bkz. [ADR 0411](../adr/0411-dataset-versions.md). Satır yüklemesinin `Content-Type` değeri `text/csv` veya `application/json` olabilir. Gövde en fazla 20 MiB UTF-8 veri taşır. Gövde ve yükleme modu aynı idempotency anahtarıyla tekrar gönderilebilir. Eski etkin sürümün sayfalama imleci `409 conflict.dataset_version` alır. Bkz. [ADR 0414](../adr/0414-atomic-dataset-import.md).

Yanıt listesi `filter`, `sort` ve `columns` sorgu parametrelerinde JSON alır. Formun başlığı, yanıt özeti, seçilen kolonların sınırlı önizleme değerleri, son kullanılan yayın alan kataloğu ve `nextCursor` ile döner. İmleç, form ve geçerli filtre ve sıralama bağlamındaki son yanıtı işaret eder. Bkz. [ADR 0372](../adr/0372-submission-inbox-pages.md).

Yanıt listesi `latestNumber` ile okuma başlangıcındaki son form sıra numarasını bildirir ve bu noktaya kadar olan yanıtları kapsar. Yetkili oturum `/api/v1/realtime` üzerinde `{ t: 'watchResponses', formId }` gönderebilir. Sunucu aynı form için `{ t: 'responsesChanged', formId, latestNumber }` ile başlangıç ve güncel sıra numarasını iletir. Her bağlantı aynı anda bir formun yanıtlarını izler. Bkz. [ADR 0383](../adr/0383-inbox-live-responses.md).

Dışa aktarma isteği `{ id, status: 'queued' }` döndürür. `Idempotency-Key` ile kabul edilen tekrar istek aynı kimliği verir. `ids` ve `filter` birlikte kullanılabilir, yanıt her iki seçimi de karşılar. `repeat: 'tables'` ZIP ve XLSX için, `includeFiles` ZIP için geçerlidir. Durum sonucu `{ id, formId, format, status, processedCount, rowCount, failureCode, createdAt, completedAt, expiresAt }` alanlarını taşır. Liste aynı durum nesnelerini ve `nextCursor`, `formats` alanlarını döndürür. Kullanılabilir biçimler etkin depoya, biçim eklentisine ve form yayınına bağlıdır. Dosya adresi aynı origin'e aittir ve indirmede isteyen kimliği, güncel form izinleri, imza ve dosya süresi denetlenir. Bkz. [ADR 0440](../adr/0440-response-export-api.md).

Anlık dışa aktarma POST ucu, tüm form ve biçimleri kapsayan kuruluş ve kimlik başına 10 dakikada 12 istek kabul eder. Tekrarlar aynı bütçeye dahildir. Sınır aşıldığında `429 rate_limited` ve saniye cinsinden `Retry-After` döner. İş durumu, indirme ve zamanlanmış dışa aktarma ayrı akışlarını kullanır. Bkz. [ADR 1485](../adr/1485-bound-manual-response-export-requests.md).

JS SDK, 429 yanıtındaki geçerli saniye değerini `WrongformApiError.retryAfterSeconds` olarak taşır. Gelen kutusu açık dışa aktarma penceresinde yerel yeniden deneme saatini gösterir. Saat geldiğinde kullanıcı kalan seçeneklerle yeniden gönderebilir. Girdi aynıysa işlem anahtarı korunur. Bkz. [ADR 1486](../adr/1486-show-the-export-retry-time.md).

İsteğe bağlı çıktı temizliği, süresi dolan hazır çıktıyı güncel veritabanı atamasında doğrular ve iş geçmişini saklar. Atanmış hedefin dosya durumu ve denetim olayı aynı işlemde yazılır. Denetim birincil zincire işlenir. Bkz. [ADR 0444](../adr/0444-expired-export-object-cleanup.md) ve [ADR 1075](../adr/1075-prune-expired-exports-on-assigned-databases.md).

Atanmış kuruluşun anlık dışa aktarma isteği, denemesi, tamamlanma olayı ve özel dosya kaydı yanıtların veritabanında tutulur. Birincil kuruluş, çalışma alanı, izin ve etkin biçimleri doğrular. Sürüm, dönüşüm betiği, yanıt ve arındırma geçmişi hedefte okunur. Atama değişiminden sonra eski iş durum veya çıktı yayımlayamaz. Bkz. [ADR 1070](../adr/1070-export-responses-on-assigned-databases.md).

Gelen kutusundaki Dışa aktar denetimi geçerli filtreyi veya seçili yanıtları ve isteğe bağlı görünen kolonları taşır. Dialog etkin biçimleri, iş geçmişini, işlenen yanıt sayısını ve hazır dosya bağlantısını sunar. `/admin/forms/:id/submissions?export=:exportId` formun ilgili işini açar. Bkz. [ADR 0441](../adr/0441-inbox-export-controls.md). Hazır iş, gelen kutusunda açık oturuma bildirilir. Etkin e-posta kanalı bulunan isteyen kullanıcının hesap adresine aynı iş bağlantısı iletilir. Bkz. [ADR 0442](../adr/0442-export-ready-notices.md).

Atanmış dışa aktarma tamamlanınca e-posta tüketicisi paketi ve formu aynı hedeften okur. Etkin isteyen hesap, çalışma alanı, izin, kuruluş adı ve e-posta kanalı birincilden çözülür. E-posta, gelen kutusundaki işe gider. Bkz. [ADR 1073](../adr/1073-notify-assigned-export-requesters.md).

Program oluşturma `{ name, cron, timeZone, format, query, recipientIds, enabled }` alır. `enabled` belirtilmezse program etkin başlar. `query` manuel export ile aynı sorgu seçeneklerini kabul eder. Sabit yanıt kimlikleri bu sorguda kullanılamaz. Alıcı dizini `q`, `cursor` ve `limit` ile `{ id, name }` kayıtlarını sayfalar. Etkin program `nextAt` verir. Program sonucu ayrıca `id`, `formId`, `lastRunAt`, `lastQueuedCount`, `lastFailureCode`, `revision`, `createdAt` ve `updatedAt` alanlarını taşır. Oluşturma `Idempotency-Key` ile tekrar edilebilir. Kayıt GET, POST ve PATCH yanıtları `ETag` döndürür. PATCH en az bir ayar alır. Programı durdurmak `nextAt` değerini kaldırır, geçmişi korur. Etkinleştirme ve zaman ayarı değişikliği bir sonraki çalışmayı hesaplar. Bkz. [ADR 0446](../adr/0446-export-schedule-api.md).

Atanmış kuruluşun dışa aktarma programı formun veritabanında saklanır. Program sahibi, alıcı ve çalışma alanı birincilden doğrulanır. Atanmış kuyruk zamanı geldiğinde programı ve alıcılara ait işleri aynı işlemde ilerletir. Birincil işçi, taşınmış programın eski kopyasını atlar. Bkz. [ADR 1074](../adr/1074-schedule-exports-on-assigned-databases.md).

Zamanlanmış bir çalışmanın tüm yetkili alıcıları için, kuruluşun kuyruktaki ve çalışan dışa aktarma işleriyle birlikte en fazla 100 işlik yer gerekir. Yer yoksa sonraki çalışma zamanı ve son çalışma bilgileri korunur. İşçi sonraki turda aynı programı güncel yetkilerle tekrar değerlendirir. [ADR 1493](../adr/1493-defer-scheduled-exports-when-backlogged.md)

Gelen kutusunun Dışa aktar penceresinde Programlar sekmesi, geçerli filtreyle yeni program oluşturur. Günlük, haftalık veya gelişmiş tekrar denetimi tarih ve saat dilimini alır. Aynı panelde alıcı arama, programı düzenleme, durdurma ve sonraki çalışma zamanı bulunur. Seçili yanıtlarla açılan pencere anlık çıktıyı sunar. Bkz. [ADR 0447](../adr/0447-inbox-schedule-controls.md).

Yanıt ayrıntısı gönderinin yayımlandığı form şemasını, değerleri, metadata, ek durumları ve zaman çizelgesiyle döner. `limit` ve `cursor` olay sayfasına uygulanır. Sonraki olay sayfası `nextEventCursor` ile alınır. Dosya bağlantısı mevcut imzalı bağlantı ucundan istenir. Bkz. [ADR 0373](../adr/0373-submission-detail-snapshot.md).

Çalışma alanında `submissions:read_sensitive` olmayan okuyucu yanıt ayrıntısında açık değerleri ve hassas alanlar için `••••` yer tutucusunu alır. Yayında hassas alan varsa `sensitiveValuesHidden` etkin döner. Yayında hassas e-posta alanı varsa `respondentEmail` boş döner. Yayında hassas ek alanı varsa listede yalnız açık alanlara bağlı ekler görünür. İzinli okumada hassas bölümün gösterimi `submission.sensitive_read` denetim kaydını oluşturur. Bkz. [ADR 0807](../adr/0807-sensitive-response-detail.md).

Hassas alan işareti ve korumalı saklama bölümü olmayan eski yanıt ayrıntıları, özgün yayında artık tanımı bulunmayan kayıtlı değerleri de döndürür.

`GET /api/v1/files/{fileId}/url` özgün yayında hassas ek alanı varsa ve dosya açık alan değeriyle eşleşmiyorsa `submissions:read_sensitive` izni ister. Eksik izin `404` döndürür. Hassas bağlantı uygulama üzerinden kısa süreli akış açar. Bağlantı isteği `submission.sensitive_file_grant` olarak kaydedilir. Yetkisiz ayrıntı okuyucusunda ilgili tarama olayının dosya kimliği gizlenir. Bkz. [ADR 0810](../adr/0810-sensitive-attachment-grants.md).

`GET /api/v1/files/{fileId}/download` gönderim eki için güncel oturum veya kapsamlı API anahtarı, çalışma alanı ve hassas okuma izinlerini yeniden doğrular. İsteğe bağlı `tenant` seçili kuruluşla eşleşmelidir. Varsayılan ek olarak indirmedir. `disposition=inline` yalnız izinli türlerde önizleme açar. `HEAD` aynı erişimi ve depo üstverisini denetler. Yönetim arayüzü önce `HEAD` ile erişimi denetler, ardından tarayıcının yerel indirmesini kullanır. Hassas GET isteğinin erişim izni, akış açılmadan denetim zincirine yazılır. Önceki imzalı bağlantılar mevcut süre ve erişim kurallarıyla çalışır. Bkz. [ADR 1196](../adr/1196-stream-management-attachments-with-live-authorization.md).

Genel dosya alanındaki SVG türü veya SVG uzantısı taşıyan ekler için yeni katılımcı ve yönetim bağlantıları uygulamanın imzalı adresini kullanır. Uygulama bu ekleri `application/octet-stream` olarak indirmeye sunar. Bkz. [ADR 1633](../adr/1633-deliver-svg-attachments-as-opaque-downloads.md). Karakter kümesi belirtilmemiş `text/*` ve XML türündeki yüklemeler de aynı yolu izler. Bkz. [ADR 1668](../adr/1668-deliver-unverified-text-as-opaque-bytes.md).

Uygulama üzerinden sunulan özel indirmelerde, üstveri okunurken veya akış açılırken oluşan genel bağımlılık hatası önbelleksiz `503 plugin.unavailable` döndürür. Bulunmayan nesne `404` döndürür. Bkz. [ADR 1309](../adr/1309-report-private-download-storage-outages.md).

Yeni hassas eklerin kanonik baytları kuruluş anahtarıyla şifrelenir. Katılımcı ve yönetim bağlantıları içeriği sunucudan verir. Şifreli aktarımda tam dosya sunulur. Tarama ve yetkili gizlilik arşivi doğrulanmış özgün baytları okur. Bkz. [ADR 0839](../adr/0839-protected-respondent-attachments.md).

Gelen kutusu ve toplu seçimler bir formun tüm yayınlarındaki hassas alan anahtarlarını sorgu kataloğundan çıkarır. Hassas e-posta içeren bir formda toplu `respondentEmail` sütunu da gizlenir. Hassas kolon seçimi atlanır, filtre ve sıralama isteği `422` döndürür. Bkz. [ADR 0813](../adr/0813-historical-sensitive-response-queries.md).

Yanıt ayrıntısı satırın kalıcı revizyonuna bağlı `ETag` döndürür. Bkz. [ADR 0451](../adr/0451-response-revision-counter.md). Tekil metadata PATCH güncel `If-Match` ile `{ id, status, assigneeId, tags, updatedAt }` ve yeni `ETag` döndürür. Atama için `null` atamayı kaldırır. `tags` alanı benzersiz etiketlerin tamamını taşır. Değişiklik olmadan aynı revizyon döner. Bkz. [ADR 0448](../adr/0448-single-response-metadata.md).

Gelen kutusunun yanıt ayrıntısındaki Yanıt ayarları sekmesi çalışma alanında düzenleme izni olan kullanıcıya açılır. Durum, atama ve etiketler aynı kayıtta değiştirilebilir. Başarılı kayıt listeyi ve işlem geçmişini yeniler. Bkz. [ADR 0449](../adr/0449-response-metadata-controls.md).

PATCH içindeki `values` üst düzey form alanlarını mevcut yanıtla birleştirir. Sunucu gönderinin yayın sürümüne göre doğrular. Başarıda metadata ve güncel `ETag` döner. Alan değişiklikleri geçmişe yazılır. Hassas alanların önceki ve sonraki değerleri maskelenir. Bkz. [ADR 0453](../adr/0453-admin-response-value-edit.md).

Özgün yayın hassas alan içeriyorsa yönetim düzenleme bağlamı, düzenleme seçenekleri, `values` yaması ve ekip görevinden değer değiştirme ayrıca `submissions:read_sensitive` ister. İzin güncel çalışma alanında denetlenir. Durum, atama ve etiketler mevcut metadata yoluyla düzenlenir. Bkz. [ADR 0814](../adr/0814-protected-response-edit-access.md).

Yönetim değer düzenleyicisi, şifreli bir yanıt açıldığında özgün yayın alanlarını döndürür ve hassas okuma denetimi yazar. Başarılı `values` yaması korumalı satırı etkin kuruluş anahtarıyla yeniden şifreler. Bkz. [ADR 0819](../adr/0819-managed-sealed-response-edits.md).

Yanıt notu düz metin kabul eder. Başındaki ve sonundaki boşluklar temizlendikten sonra metin 1 ile 4.000 karakter arasındadır. Yorum izni olan ekip üyesi Geçmiş sekmesinden not ekler. Not, yetkili yanıt okuyucularının zaman çizelgesinde gösterilir. Bkz. [ADR 0452](../adr/0452-response-notes.md).

`GET /api/v1/submissions/:id/notes/mentions?q=` yalnız yanıtı okuyup yorumlayabilen üyenin seçebileceği etkin yanıt okuyucularını listeler. Not gövdesindeki isteğe bağlı `mentionUserIds` en fazla on üyeyi seçer. Geçersiz hedef notla birlikte reddedilir. Uygulama bildirimi `note_mentioned` türüyle form, yanıt ve not kimliği taşır. Bildirim bağlantısı yanıtın Geçmiş sekmesini açar. Bkz. [ADR 0783](../adr/0783-response-note-mentions.md). Atanmış hedefte not, tekrar kaydı, olay ve seçilen etkin uygulama bildirimleri tek içerik işlemiyle kaydedilir. Çalışma alanı, izin ve alıcı tercihi birincilde doğrulanır. Bkz. [ADR 1103](../adr/1103-save-notes-and-mentions-on-the-assigned-database.md).

Düzenleme bağlamı `{ form, values, session, lockedKeys, linkContext, verified, plugins }` ve `ETag` döndürür. `form` özgün yayını, `session` zaman ve dil bağlamını taşır. Yönetim çekmecesi bu bağlamla yayın bileşenlerini açar ve sunucunun alan hatalarını gösterir. Bkz. [ADR 0454](../adr/0454-response-value-editor.md).

Atanmış kuruluşun bildirim özeti, yanıtın bulunduğu veritabanındaki olay ve teslim kayıtlarını kullanır. Etkin çalışma alanı ve güncel üyelik birincilde denetlenir. Bkz. [ADR 1032](../adr/1032-read-response-deliveries-at-their-source.md).

Atanmış kuruluşun ekip e-postası, yayımlanmış alıcı ayarını ve yanıtı içerik veritabanından okur. Teslimde etkin üyelik, yanıt yetkisi, çalışma alanı ve SMTP ayarı birincilden doğrulanır. Kuyruk ve teslim olayları içerik veritabanında kalır. Bkz. [ADR 1039](../adr/1039-use-primary-authority-for-team-email.md).

Atanmış kuruluşun alındı e-postası, korumalı alıcıyı ve özgün yayını içerik veritabanından okur. Alıcı okuma denetimi, etkin çalışma alanı, marka, kurulum adresi ve SMTP ayarı birincil veritabanını kullanır. Bkz. [ADR 1041](../adr/1041-use-primary-authority-for-response-receipts.md).

Bildirim özeti `{ receipt, team }` döner. `receipt` tek teslim durumu veya `null`, `team` durum başına `{ status, count }` dizisidir. Durumlar `queued`, `retry_wait`, `sent`, `skipped`, `dead` ve önceki teslimler için `finished` olabilir. Bkz. [ADR 0388](../adr/0388-submission-notification-summary.md).

SMTP ayarı GET yanıtında `{ mode, relay, from, username, hasPassword }` ve `ETag` döner. PATCH güncel `If-Match` ile `{ mode: 'platform' }` veya `{ mode: 'tenant', relay, from, username?, password? }` kabul eder. Parola SMTP adresi ve kullanıcı adına bağlanır. Bkz. [ADR 0389](../adr/0389-tenant-smtp-routing.md).

Kuruluşun Bildirimler sayfası platform ve kuruluş SMTP seçeneklerini gösterir. Kuruluş seçeneğinde sunucu, gönderen ve varsa kullanıcı adı girilir. Aynı sunucu ve kullanıcı için saklanan parola boş bırakıldığında yeniden kullanılır. Eski revizyonla kaydetme durumunda kullanıcı güncel ayarı yükleyebilir. Bir kaydetme veya yeniden yükleme sonrasında parola alanı boş açılır. Yönetim kabuğu, dil ve kuruluş seçimini belge başlığı bölgesinde sunar.

Toplu işlem `formId`, `ids` veya `filter`, `action` ve `params` taşır. Durum, atama ve etiket güncellemeleri en çok 200 eşleşen yanıta tek işlemde uygulanır. Sonuç `matched` ve `updated` sayılarını döner. Bkz. [ADR 0377](../adr/0377-submission-bulk-metadata.md).

Atanmış formda toplu durum, etiket ve atama işlemi aynı hedefteki yanıtları kilitler ve günceller. Üye, çalışma alanı, atama ve etkin alan eklentileri birincilden çözülür. Yanıt geçmişi ve olaylar hedefte kaydedilir. Bkz. [ADR 1076](../adr/1076-update-assigned-responses-in-bulk.md).

Atanabilir üyeler uç noktası, formun çalışma alanında yanıt okuyabilen etkin üyelerin `id` ve `name` alanlarını listeler. İsteğe bağlı `q` ada göre arar, `limit` ve `cursor` sayfalar. Liste ile atama aynı uygunluk koşulunu kullanır. Bkz. [ADR 0382](../adr/0382-inbox-assignee-picker.md).

Eklenti eylem kataloğu `pluginId`, `name`, yerelleştirilmiş `label`, `icon`, `scope` ve varsa `paramsSchema` döndürür. Arayüz kapsamı uygun eylemleri seçim çubuğunda ve ayrıntı çekmecesinde sunar. Çalıştırma sonucu isteğe bağlı yerelleştirilmiş `message` taşır. Bkz. [ADR 0384](../adr/0384-inbox-plugin-action-controls.md).

Atanmış formun gelen kutusu eklenti eylemi, seçili yanıtların güncel içerik hedefindeki form kapsamını doğrular. Çalışma alanı, izin ve etkin eklenti birincilden okunur. Bkz. [ADR 1077](../adr/1077-run-assigned-inbox-actions.md).

Görünüm `{ name, visibility, query }` ile oluşturulur. PATCH isteği güncel `If-Match` ile değişen alanları gönderir. Yanıt listesinde `view` görünümün sorgusunu kullanır. İstekle gönderilen `filter`, `sort` veya `columns` aynı ayarın görünüm değerini değiştirir. Bkz. [ADR 0376](../adr/0376-inbox-saved-views.md).

### 4.7 Belgeler (Faz 4)

Yerleşik PDF tasarımı ilk yayında ve yeni sürümde bütün dillerdeki WFX kaynaklarını ayrıştırır. Hatalı sözdizimi `422 validation.document_template` döndürür ve sürüm yazılmaz. Yönetim okuması eski tanımı düzeltme için açabilir. Bkz. [ADR 1641](../adr/1641-validate-wfx-before-pdf-template-publication.md).

Yönetilen şablon oluşturma ve sürüm yayımlama girdileri isteğe bağlı `sign: { provider, reason, visible? }` alanını kabul eder. `visible`, bir tabanlı `page` ve PDF noktası cinsinden `rect: { xPt, yPt, wPt, hPt }` taşır. Sürüm güncellemesinde alanı atlamak mevcut seçimi korur; `null` yeni sürümü imzasız yayımlar. İmzalı şablon detayı seçimi döndürür. Bkz. [ADR 1403](../adr/1403-version-document-signing-policy.md).

Belge işinin durumu, imzalama kimliğinin kullanılamadığı başarısız işlerde isteğe bağlı `failureCode: "signing_identity_unavailable"` döndürür. Kod yalnız aynı işi isteyen ve yanıta erişimi devam eden yönetim aktörüne açıklanır. Sertifika ve sağlayıcı hata ayrıntıları yanıta eklenmez. [ADR 1564](../adr/1564-explain-unavailable-document-signing-identities.md)

| Metot ve yol | İzin |
| --- | --- |
| `GET /api/v1/document-templates` | `documents:manage` — `formId?`, `kind?` ve `status?` (`active` veya `archived`), sayfalı tasarım listesi |
| `POST /api/v1/document-templates` | `documents:manage` — `{ formId?, kind?, name, definition }`, ilk sürüm, `Idempotency-Key` |
| `GET /api/v1/document-templates/:id` | `documents:manage` — güncel tanım ve `ETag` |
| `PATCH /api/v1/document-templates/:id` | `documents:manage` — `{ name, definition }` ve `If-Match` ile yeni sürüm |
| `DELETE /api/v1/document-templates/:id` | `documents:manage` — güncel `If-Match` ile geri alınabilir arşiv, `204` |
| `POST /api/v1/document-templates/:id/restore` | `documents:manage` — güncel `If-Match` ile etkinleştirir, güncel tanım ve `ETag` |
| `POST /api/v1/document-templates/:id/preview` | `documents:manage` ve `forms:read` — `{ formId?, locale?, submissionId? \| sampleValues? }` → özel `application/pdf`. Ortak şablonda form bağlamı gerekir. Yanıt seçeneği ayrıca `submissions:read` ve `documents:read` ister. |
| `POST /api/v1/forms/:id/draft/print-preview` | `forms:read` — `{ rev, locale?, sampleValues?, definition?, layout?, submissionId? }` → `{ rev, pages }`. Çalışma kopyası için ayrıca `documents:manage`. `submissionId` yalnız `definition` ile ve `sampleValues` olmadan, aynı formda `submissions:read` ile `documents:read` izinleriyle kullanılır. |
| `GET /api/v1/forms/:id/draft/pdf-elements` | `forms:read` ve `documents:manage` — etkin PDF öğeleri ve JSON varsayılanları |
| `GET /api/v1/forms/:id/draft/signing-providers` | `forms:read` ve `documents:manage` — kuruluşta etkin ve kurulumda güncel imza sağlayıcısı adları |
| `GET /api/v1/forms/:id/draft/digitized-overlay` | `forms:read` — aynı kaynağın güncel kimlik ve belge izinleriyle açılıp açılamadığı |
| `POST /api/v1/forms/:id/draft/digitized-overlay` | İş sahibi, `ai:use`, `forms:create`, `forms:read` ve `documents:manage` — `{ rev }` ile özel kaynak ve yerleşim adayları |
| `GET /api/v1/forms/:id/draft/pdf-sources` | `forms:read` ve `documents:manage` — formun özel PDF kaynakları, sayfalı |
| `POST /api/v1/forms/:id/draft/pdf-sources` | `forms:read` ve `documents:manage` — `application/pdf`, `X-WF-Filename`, `Idempotency-Key`, en çok 20 MiB |
| `GET /api/v1/forms/:id/draft/pdf-sources/:fileId` | `forms:read` ve `documents:manage` — kaynak durumu, temiz PDF için sayfalar ve AcroForm bilgisi |
| `GET /api/v1/forms/:id/draft/pdf-sources/:fileId/pages/:page` | `forms:read` ve `documents:manage` — sıfır tabanlı kaynak sayfası, 120 DPI özel PNG |
| `GET /api/v1/forms/:id/draft/print-templates` | `forms:read` — form için kullanılabilen otomatik ve tasarlanmış şablonlar, ayrıca belge yönetim yetkisiyle formun yayımlanmış yerleşim şablonları |
| `POST /api/v1/submissions/:id/documents` | `submissions:read`, `documents:generate`, `documents:read` — `{ templateId? }`, `Idempotency-Key`, `202 { id, status: 'queued' }` |
| `GET /api/public/v1/sessions/:id/receipts/:submissionId/document` | Kabul eden yanıt oturumu — `queued`, `failed` veya `ready` ve bir saatlik imza. `X-WF-Receipt-Transport: header` seçilirse imza adresin tarayıcı parçasındadır. |
| `GET /api/public/v1/sessions/:id/receipts/:submissionId/document/download` | Aynı oturum belirteci ve `X-WF-Receipt-Grant` başlığında `exp=…&sig=…` veya eski sorgu çifti — `application/pdf` |

Güncel SDK, makbuz PDF’sinin imzasını sabit indirme adresine başlıkta iletir. Başlık ve sorgu imzaları aynı istekte reddedilir. Eski istemciler imzalı sorgu kullanmaya devam edebilir. Bkz. [ADR 1194](../adr/1194-send-receipt-download-grants-in-headers.md).
| `GET /api/v1/document-jobs/:id` | `submissions:read` ve `documents:read` — isteyen kimlik için `{ id, status }` |
| `GET /api/v1/submissions/:id/documents` | `submissions:read` ve `documents:read` — sayfalı belge listesi |
| `POST /api/v1/documents/bulk` | `submissions:read`, `documents:read`, `documents:generate` — `{ formId, submissionIds \| filter, templateId?, merge }`, `Idempotency-Key`, `202 { id, status: 'queued', total }` |
| `GET /api/v1/document-batches/:id` | İşin güncel yetkili isteyeni — `{ id, formId, status, total, completed }` |
| `GET /api/v1/document-batches/:id/url`, `GET /api/v1/document-batches/:id/download` | İşin güncel yetkili isteyeni — beş dakikalık imzalı bağlantı ve özel PDF veya ZIP |
| `GET/HEAD /api/v1/document-batches/:id/content` | İşin güncel yetkili isteyeni — PDF veya ZIP akışı ya da üstveri. İsteğe bağlı `tenant` etkin kuruluşla eşleşir. |
| `GET /api/v1/documents/:id` | `submissions:read` ve `documents:read` — belge üstverisi |
| `GET /api/v1/documents/:id/preview` | `submissions:read` ve `documents:read` — arşivdeki doğrulanmış PDF’nin 96 DPI özel PNG sayfaları, `{ pages }` |
| `GET /api/v1/documents/:id/url`, `GET /api/v1/documents/:id/download` | `submissions:read` ve `documents:read` — beş dakikalık imzalı bağlantı ve PDF indirme |
| `GET/HEAD /api/v1/documents/:id/content` | `submissions:read` ve `documents:read` — PDF akışı ya da üstveri. İsteğe bağlı `tenant` etkin kuruluşla eşleşir. |
| `POST /api/v1/documents/:id/regenerate` | `submissions:read`, `documents:read`, `documents:generate` — aynı şablon sürümüyle yeni iş, `Idempotency-Key` |
| `POST /api/v1/documents/:id/revoke` | `submissions:read`, `documents:read`, `documents:manage` — `{ reason }` → `{ id, revokedAt }` |
| `GET /api/public/v1/verify/:verifyCode` | — | `{ tenantName, formTitle, submissionNumber, createdAt, sha256, status, logoUrl?, signatureRecordedAt? }` |
| `POST /api/public/v1/verify/:verifyCode/check` | — | `{ sha256 }` → `{ matches, status }` |
| `GET /api/public/v1/verify/:verifyCode/logo?exp=…&sig=…` | 5 dk imza | Aynı formun atanmış temasındaki temiz logo |

Yerleşim işi, form kapsamındaki sürümü ve özel kaynak PDF'ini kullanır. Doğrulama ve özel indirme diğer belge türleriyle aynı uçlarda sunulur. Bkz. [ADR 0554](../adr/0554-overlay-document-jobs.md). Yanıt belge listesinde `generationAvailable`, yayımlanmış formun varsayılan türü ve etkin sağlayıcısıyla belirlenir. Bkz. [ADR 0561](../adr/0561-response-document-generation-availability.md).

Yönetim ekranı tekil ve toplu belgeleri `content` adresinden indirir. Önce HEAD ile kullanılabilirliği denetler. Akış, güncel yetkiyi, iptal durumunu ve toplu işin isteyeniyle geçerli üyelerini GET sırasında tekrar doğrular. SDK, yeni uç yalnız `404 http.not_found` döndürürse eski imzalı indirmeyi kullanır. Bkz. [ADR 1223](../adr/1223-stream-management-documents-with-live-authorization.md).

Birincilde kayıtlı doğrulama koduyla taşınan belge, güncel PDF durumu, özet, form ve logo için atanmış veritabanına bakar. Birincil kuruluşun etkinliğini ve adını sağlar. Bkz. [ADR 1052](../adr/1052-verify-copied-documents-on-the-assigned-database.md).

Doğrulama kodu birincil dizinde tek PDF kimliğine ayrılır. Geçerli kuruluş atamasıyla aynı kimlik ve kodun birlikte bulunması gerekir. Yeni kodlar PDF yayımından önce ayrılır ve tekrar kullanılır. Kod ayrılmış olsa bile yayımlanmamış veya kapsam dışı belge `404` döndürür. Bkz. [ADR 1058](../adr/1058-reserve-document-verification-locations.md).

Birincil PDF işçisi hazırlanma, yayım ve başarısızlık kaydı sırasında kuruluşun ortak veritabanı atamasını doğrular. Atama değişmişse birincilde PDF, özel dosya veya iş sonucu yazılmaz. Bkz. [ADR 1054](../adr/1054-stop-retained-document-jobs-at-the-primary.md).

Atanmış PDF işçisi yanıtı ve sürümlü şablonu kendi hedefinden okur. Etkin kuruluş, çalışma alanı, isteyen kimlik, sağlayıcı ve doğrulama adresi birincilde doğrulanır. Atama kontrolü hazırlanma, yayım ve işin başarısızlık kaydında tekrarlanır. PDF, dosya kaydı, durum ve olay hedefe yazılır. Bkz. [ADR 1063](../adr/1063-render-pdfs-on-assigned-databases.md).

Atanmış kuruluşun belge listesi, ayrıntısı, arşiv önizlemesi ve imzalı indirmesi hedefteki güncel yanıt ve belgeyi okur. Etkin üyelik, çalışma alanı ve PDF sağlayıcısı birincilde çözülür. İptal hedefe uygulanır, denetim birincilde olay kimliğiyle eşleştirilir. İptalden önce verilen indirme bağlantısı tekrar doğrulanır. Bkz. [ADR 1055](../adr/1055-manage-private-documents-on-assigned-databases.md).

Atanmış kuruluşun üretim ve yeniden üretim uçları işi ve idempotency kaydını güncel hedefte açar. İsteyen, durumunu aynı hedeften okur. Etkin sağlayıcı, çalışma alanı, izin ve kuruluş PDF/A ayarı birincilde doğrulanır. Belge listesi bu üretim olanağını bildirir. Bkz. [ADR 1065](../adr/1065-request-pdfs-on-assigned-databases.md).

Atanmış iş akışının PDF adımı belgeyi aynı hedefte kuyruğa alır. Yayımlayan hesabın izinleri ve etkin sağlayıcı birincilde kontrol edilir. Adım, iş sonucunu hedefte okur ve tekrarında aynı belge işine döner. Bkz. [ADR 1067](../adr/1067-queue-assigned-workflow-pdfs.md).

Atanmış kuruluşun toplu PDF isteği, işleri, tekrar kaydını ve olayı yanıtların veritabanına yazar. Paket durumu, kaynak belgeler ve özel arşiv aynı hedeften okunur. Çalışma alanı, izinler, sağlayıcı ve kuruluş PDF/A ayarı birincilde çözülür. İşçi başlarken ve sonucu kaydetmeden önce güncel atamayı doğrular. Bkz. [ADR 1069](../adr/1069-generate-assigned-document-batches.md).

Atanmış katılımcı oturumunun alındı PDF durumu ve özel indirmesi güncel veri hedefini kullanır. Hedefte aynı oturum özeti, süresi, yanıt kapsamı ve iptal edilmemiş dosya kaydı aranır. Birincil kuruluş ve çalışma alanı etkin olmalıdır. Bkz. [ADR 1059](../adr/1059-read-assigned-receipt-pdfs.md).

Atanmış formun katılımcı yanıtı, yayımlanmış alındı PDF seçeneği etkinse işi ve olayı yanıtla aynı veritabanı işleminde açar. Sağlayıcı ve kuruluşun PDF/A ayarı birincilden çözülür. Aynı gönderimin tekrarı mevcut alındı işini kullanır. Bkz. [ADR 1066](../adr/1066-queue-assigned-respondent-receipt-pdfs.md).

Atanmış formun baskı şablonu seçicisi formu ve şablonları güncel içerik hedefinden listeler. Çalışma alanı, izinler ve etkin baskı eklentileri birincil veritabanından denetlenir. Bkz. [ADR 1060](../adr/1060-list-assigned-print-template-options.md).

Atanmış taslağın baskı provası, yayımlanmış şablon provası ve PDF öğesi seçicisi güncel içerik hedefini kullanır. Erişim, çalışma alanı, kuruluş adı ve etkin sağlayıcılar birincilde doğrulanır. Bkz. [ADR 1061](../adr/1061-preview-assigned-form-documents.md).

Yerleşim provası aynı formda belge yönetim izni ister. Yayımlanmış şablon PDF olarak örnek değerlerden veya yetkili kayıtlı yanıttan açılır. Taslak formun atanmış yerleşimi PNG olarak döner. Prova doğrulama kaydı veya belge işi yazmaz. Bkz. [ADR 0556](../adr/0556-overlay-template-previews.md). Taslak uç, yayımlanmamış bir yerleşimi `layout: 'overlay'` ve `definition` ile alır. Kaynağın kapsamı, sayfa ölçüleri ve alanları prova öncesi doğrulanır. Bkz. [ADR 0559](../adr/0559-overlay-draft-proofs.md).

`kind` varsayılanı `designed` olan listeyi ve ilk yayını seçer. `overlay` liste ve yayın için `formId`, formda `forms:read` ve `documents:manage` erişimi ister. Yerleşim sürümü yalnız aynı formun temiz, özeti doğrulanmış PDF kaynağıyla yayımlanır. Kaynağın sayfa ölçüleri ve AcroForm bağları sağlayıcı tarafından denetlenir. Tür ilk yayından sonra sabittir. Arşiv ve sürüm geçişleri güncel ETag'i kullanır. Bkz. [ADR 0553](../adr/0553-versioned-overlay-templates.md).

Atanmış kuruluşun PDF şablonu listesi ve sürüm yönetimi güncel içerik hedefinde çalışır. Birincil çalışma alanı, izin ve sağlayıcı ayarı kaynak olarak kalır. Çakışma ve arşiv denetimi hedefteki ETag'i kullanır. Bkz. [ADR 1062](../adr/1062-manage-assigned-document-templates.md).

Tasarım şablonu yayımlanırken etkin yerleşim eklentisinin tanım şeması uygulanır. Form bağlı kayıtta çalışma alanındaki belge yönetim izni, kuruluş geneli kayıtta kuruluş yetkisi gerekir. Geçersiz ETag güncel sürümü değiştirmez. Yayımlanmış önceki sürümler saklanır. Bkz. [ADR 0520](../adr/0520-designed-template-publication.md).

PDF dijitalleştirme kaynağı yalnız işin açtığı form ve güncel çalışma alanı için belge taslağına alınır. `GET` işlemin kullanılabilirliğini döndürür. `POST` güncel taslak revizyonunu doğrular, aynı özel PDF kopyasını tekrar kullanır ve kutuları fiziksel sayfa ölçüleriyle verir. Belge şablonu yayımlanmaz. Bkz. [ADR 0648](../adr/0648-private-digitized-overlay-draft.md).

Atanmış formda iş ve özel PDF kopyası güncel içerik hedefinde kalır. Çalışma alanı erişimi ve yerleşim sağlayıcısı birincilden çözülür. Bkz. [ADR 1094](../adr/1094-open-digitized-overlays-on-assigned-databases.md).

Form baskı önizlemesi taslağın güncel sürümünü ve örnek yanıtın basılabilir kapsamını kullanır. Formda seçilen şablon uygulanır. Gönderilen tasarım çalışma kopyası için belge yönetim yetkisi ayrıca doğrulanır. Örnek değerler en fazla 32.768 bayt, istek gövdesi en fazla 1 MiB olabilir. Önizleme belge ve yanıt kaydı yazmaz. Bkz. [ADR 0521](../adr/0521-designed-draft-preview.md).

PDF kaynak listesi ve yükleme `fileId`, ad, boyut, tür ve temiz / karantina / reddedilme durumuyla çalışır. Kaynağın ayrıntısında `inspection` yalnız temiz dosyada ve saklanan özet doğrulandığında döner. Alan önerileri form taslağındaki basılabilir kök alanlardan çıkarılır. Kaynağın ham PDF baytları bu uçlarla sunulmaz. Bkz. [ADR 0544](../adr/0544-private-pdf-overlay-source-files.md).

Özel PDF sayfa önizlemesi her yetkili istekte kaynağı özel depodan okur, boyutunu ve özetini doğrular, seçili sayfayı 120 DPI PNG olarak döndürür. Sunucu görüntüyü sonraki istekler için önbelleğe almaz. Yanıt `Cache-Control: no-store` taşır. Bkz. [ADR 1271](../adr/1271-render-private-pdf-previews-per-request.md).

Atanmış formun PDF yerleşim kaynağı dosya kayıtlarını ve tarama olayını içerik hedefinde tutar. Yükleme, inceleme ve özel sayfa provası için çalışma alanı, izin ve etkin sağlayıcı birincilde doğrulanır. Bkz. [ADR 1068](../adr/1068-manage-assigned-pdf-overlay-sources.md).

Kuruluş ayarlarındaki `settings.pdfa` varsayılanı kapalıdır. Yayımlanmış formun `print.pdfa` değeri otomatik PDF için kuruluş seçimini geçersiz kılar. İstek kabul edilirken arşiv kararı iş kaydına yazılır. Bkz. [ADR 0545](../adr/0545-pdfa-job-policy.md).

Belge listesi `{ items, nextCursor, generationAvailable, revocationAvailable }` döndürür. Üretim imkânı için çalışma alanı yetkisi, özel depo ve etkin PDF sağlayıcısı gerekir. Her öğe `{ id, submissionId, templateName, templateVersion, createdAt, revokedAt, downloadable }` taşır. İndirme güncel yanıt kapsamını ve dosyanın bütünlük kaydını yeniden denetler. İmza belge indirme ucuna özeldir. Arındırılan ve silinen yanıtlardaki belge kayıtları yönetim uçlarından sunulmaz. Bkz. [ADR 0481](../adr/0481-private-document-download.md).

Belge listesi, çalışma alanındaki belge yönetim yetkisini `revocationAvailable` olarak bildirir. İptal nedeni `incorrect`, `superseded`, `duplicate` veya `other` olmalıdır. Tekrar aynı iptal zamanını döndürür. İptal ve denetim kaydı aynı işlemde yazılır. Bkz. [ADR 0485](../adr/0485-document-revocation.md).

PDF üretiminde iş kimliği hazır belgenin kimliğidir ve `Location` iş durumunu gösterir. Durum `queued`, `ready` veya `failed` olur. İsteğe özel şablon seçilmezse yanıtın yayımlanmış şemasındaki varsayılan, o da yoksa formun otomatik şablonu seçilir. İş yeni sürüm yayımlansa bile seçildiği otomatik veya tasarlanmış şablon sürümüne bağlı kalır. Bkz. [ADR 0483](../adr/0483-queued-document-render.md) ve [ADR 0519](../adr/0519-designed-pdf-job.md).

Doğrulama uçları kurulum alanında oturumsuz çalışır ve aynı istemci IP kotasını paylaşır (10 dakikada 30 istek). Kod tam 10 büyük Crockford Base32 karakteri, SHA-256 ise 64 küçük onaltılık karakterdir. Durum `valid` veya `revoked` olur. İptal edilen belgenin özeti eşleşebilir ve durum iptal edilmiş olarak kalır. Bilinmeyen veya hatalı kodlar, etkin olmayan tenant'lar ve silinen ya da arındırılan yanıtlar `404` döndürür. Sonuçlar önbelleğe alınmaz. Bkz. [ADR 0500](../adr/0500-public-document-verification.md).

`GET /v/:verifyCode` doğrulama uygulamasını sunar. Üstveri ve sonuç aynı kökenli doğrulama uçlarından okunur. Tarayıcı seçilen PDF üzerinde yerel SHA-256 hesaplar ve `/check` ucuna yalnız özetini gönderir. Arayüz geçerli, iptal edilmiş, bulunamayan, uyuşmayan ve kota bekleyen durumları ayırır. Bkz. [ADR 0501](../adr/0501-document-verification-page.md).

`signatureRecordedAt`, belge işçisinin imzaladığı PDF'nin yayımlanması sırasında kurulumda kaydedilen zamandır. Alan yalnız imza kaydı olan belgelerde bulunur. İptal durumu ve özet karşılaştırması ayrı değerlendirilir. Bkz. [ADR 1409](../adr/1409-record-published-pdf-signatures.md).

Varsa `logoUrl`, aynı kökende beş dakikalık imzalı bir görsel yoludur. İmza doğrulama koduna ve atanmış logonun bütünlük kaydına bağlıdır. Arındırma, tenant askısı, tema veya logo değişikliği bağlantının kullanımını sona erdirir. Bkz. [ADR 0503](../adr/0503-document-verification-logo.md).

Taslak baskı önizlemesi, yetkili kullanıcının belirtilen taslak revizyonunu ve örnek değerlerini otomatik PDF görünümüne dönüştürür. `pages` öğeleri `{ page, widthPt, heightPt, png }` biçimindedir ve PNG Base64 olarak taşınır. Yeni belge veya yanıt yazılmaz. Eski revizyon `409` döndürür. Kuruluş ve kimlik başına beş dakikada 60 istek uygulanır. Bkz. [ADR 0506](../adr/0506-draft-print-raster-preview.md).

Toplu belge isteği tek bir formda 1–1.000 güncel yanıtı numara sırasıyla dondurur. Açık kimlik listesi ile filtre birlikte kullanılamaz. Uygulanmış filtre yanıt listesinin alan sözlüğüyle derlenir. İstek bir şablon sürümünü seçer. Şablon belirtilmezse güncel yayının varsayılanı ya da otomatik yerleşim kullanılır. Her kaynak özgün yanıt revizyonu ve yayımlanmış şemasıyla üretilir. Üretim yetkisi kaldırılırsa veya seçili yanıt iş bitmeden değişirse paket sunulmaz. Paket hazır olduktan sonra kuruluşa, çalışma alanına, isteyene ve bütün dahil kaynakların güncel erişimine bakılır. Çıkarılmış yanıt veya iptal edilmiş kaynak belge varsa paket adresi dosya döndürmez. Bkz. [ADR 0574](../adr/0574-private-batch-document-production.md).

### 4.8 AI (Faz 2, Faz 5)

API ve işçiler, kuruluş başına dört etkin sağlayıcı denemesini birincil veritabanında paylaşır. Aşım normal yanıtta `429 ai.busy`, açık SSE akışında `error` olayı olarak döner. Kuruluşun kendi anahtarını kullanması da bu sınıra tabidir. Sağlayıcı denemesinin süresi en fazla dört dakikadır. Kapatılmamış rezervasyonlar on dakika sonra eşzamanlılık hesabından çıkar. [ADR 1494](../adr/1494-bound-concurrent-ai-provider-attempts.md)

`POST /api/v1/forms/{id}/ai/lint` kaydedilmiş `rev` ve etkin `locale` ile kategorili inceleme önerileri döndürür. Kuruluşta `ai:use` ve çalışma alanında `forms:edit` gerekir. Güncel olmayan revizyon `409 conflict.stale` döndürür. Geçerli düzeltme etkin dilde tek `node.set` etiket veya açıklama işlemidir. Öneriler bu uçta uygulanmaz. Bkz. [ADR 0633](../adr/0633-builder-ai-review-proposals.md).

| Metot ve yol | İzin |
| --- | --- |
| `POST /api/v1/ai/builder/generate` | `ai:use` + çalışma alanında `forms:create`. `{ prompt, locale, workspaceId, mode? }` → SSE. `mode` varsayılanı `single`. |
| `POST /api/v1/forms/:id/ai/edit` | `ai:use` + formda `forms:read` ve `forms:edit`. `{ instruction, selection?: NodeId[] }` → SSE ile öneri. |
| `GET /api/v1/forms/:id/ai/chat` | Kullanıcı oturumu, `ai:use` ve formda `forms:read`. Kullanıcının sohbet mesajları ve ETag. |
| `POST /api/v1/forms/:id/ai/chat` | `ai:use` + formda `forms:read`. `{ message }` + `If-Match` kullanıcı sohbetini sürdürür. Eski çağrılar üstbilgiyi göndermeden isteğe bağlı `history` alanıyla tek seferlik sohbet açabilir. |
| `GET/POST /api/v1/forms/:id/ai/chat/threads` | Kullanıcı oturumu, `ai:use` ve formda `forms:read`. Konuşmaları sayfala veya yeni boş konuşma aç. |
| `POST /api/v1/workspaces/:id/ai/digitize/sources` | `ai:use` + `forms:create` — özel PDF kaynağı |
| `GET /api/v1/workspaces/:id/ai/digitize/sources/:fileId` | `ai:use` + `forms:create` — kaynak tarama durumu |
| `POST /api/v1/workspaces/:id/ai/digitize/images` | `ai:use` + `forms:create` — özel PNG, JPEG veya WebP kaynağı |
| `GET /api/v1/workspaces/:id/ai/digitize/images/:fileId` | `ai:use` + `forms:create` — görsel tarama durumu |
| `POST /api/v1/workspaces/:id/ai/digitize/docx` | `ai:use` + `forms:create` — özel DOCX kaynağı |
| `GET /api/v1/workspaces/:id/ai/digitize/docx/:fileId` | `ai:use` + `forms:create` — DOCX tarama durumu |
| `POST /api/v1/ai/digitize` | `ai:use` + çalışma alanında `forms:create`. `{ workspaceId, fileId, locale, mode? }` PDF işi veya `{ workspaceId, imageIds, locale, mode? }` görüntü işi veya `{ workspaceId, docxId, locale, mode? }` DOCX metin işi. |
| `GET /api/v1/ai/digitize/:id` | Aynı kimlik ve güncel çalışma alanı izinleriyle işin durumu ve varsa öneri. |
| `GET /api/v1/ai/digitize/:id/events` | Aynı kimlik ve izinlerle sayfa ilerlemesi ve son durum SSE akışı. |
| `POST /api/v1/forms/:id/ai/template` | Kuruluşta `ai:use` ve çalışma alanında `forms:read` ile `documents:manage`. `{ rev, locale, instruction }` → `{ rev, definition }`. |
| `POST /api/v1/forms/:id/ai/translate` | Kuruluşta `ai:use` ve çalışma alanında `forms:edit`. `{ rev, targetLocales, sourceIds? }` → `{ rev, rows }`. |
| `POST /api/v1/forms/:id/ai/lint` | `ai:use` + `forms:edit` |
| `POST /api/v1/submissions/:id/ai/:feature` | `ai:use` — `extract` \| `summarize` \| `classify` |
| `POST /api/v1/forms/:id/ai/rule` | Kuruluşta `ai:use` ve çalışma alanında `forms:edit`. `{ nodeId, setting, rev, instruction }` → `{ rev, expression, explanation }`. |
| `POST /api/v1/forms/:id/ai/ask` | Kuruluşta `ai:use` ve formun çalışma alanında `submissions:read` — `{ question }` → `{ title, chart, answer, columns, rows, suppressed, pin? }` |
| `GET /api/v1/ai/jobs/:id` | `ai:use` |
| `GET/PATCH /api/v1/ai/settings` | `tenant:read` ile oku, `tenant:manage` oturumuyla güncelle |
| `POST /api/v1/ai/connection?feature=…` | `tenant:manage` oturumu ile varsayılan veya belirtilen özelliğin kayıtlı model bağlantısını denetle |
| `GET /api/v1/ai/usage` | `tenant:read` |
| `GET /api/v1/ai/usage/report` | `tenant:read`. İsteğe bağlı `period=YYYY-MM` ve `group=feature\|model\|day`. Varsayılanlar geçerli UTC ayı ve `feature`. |
| `GET /api/platform/v1/ai/usage` | Platform yöneticisi. İsteğe bağlı `period=YYYY-MM`, `limit` ve `cursor`. |

Dijitalleştirme kaynağı `Content-Type: application/pdf`, kodlanmış `X-WF-Filename` ve `Idempotency-Key` ile 20 MiB'a kadar PDF alır. Başarılı yükleme `{ fileId, name, mime, size, status }` döndürür. Aynı çalışma alanına aynı anahtarla yapılan aynı istek önceki kaydı alır. Özel depo anahtarı yanıta eklenmez. Bkz. [ADR 0642](../adr/0642-private-digitize-pdf-source.md).

Görüntü kaynağı 8 MiB'a kadar PNG, JPEG veya WebP alır. Özel görüntü yükleme akışı dosya türünü doğrular ve görsel üstverisini temizler. Yanıt dosya kimliği ve tarama durumunu taşır. Bkz. [ADR 0651](../adr/0651-private-digitize-images.md). Görüntü işi aynı çalışma alanına ait 1–10 ayrı temiz dosya kimliğini `imageIds` sırasıyla alır. Durağan sayfalar 8 milyon pikseli aşamaz. PDF işinde gereken özel renderer görüntü işinde kullanılmaz. Bkz. [ADR 0652](../adr/0652-ordered-digitization-image-jobs.md). DOCX kaynağı 8 MiB dosyayı aynı özel tarama akışına alır. Model girdisi doğrulanmış arşivden çıkarılan en fazla 64 KiB metindir. İlerleme 8 KiB’a kadar sıralı metin bölümlerinden oluşur. DOCX sonucu geometri taşımaz. Bkz. [ADR 0653](../adr/0653-docx-digitization-text.md).

Atanmış çalışma alanının PDF, DOCX ve görüntü kaynakları ile tarama durumu güncel içerik veritabanındadır. Yükleme makbuzu ve tarama olayı dosyayla aynı işlemde yazılır. Çalışma alanı ve yetki birincilde doğrulanır. Bkz. [ADR 1093](../adr/1093-store-digitization-sources-on-assigned-databases.md).

DOCX yüklemesi, özel depoya yazmadan önce en fazla 10.000 arşiv girdisini ve 4 MiB merkez dizini kabul eder. Ana XML girdisinin merkez dizinde bildirilen açılmış boyutu en fazla 2 MiB olabilir. Sınır veya merkez dizin uyuşmazlığı `422 validation.upload_type` döner. İşçi bu sınırlarla birlikte yerel başlığı, açılmış boyutu ve CRC değerini de denetler. [ADR 1152](../adr/1152-preflight-docx-extraction-bounds.md)

Dijitalleştirme işi, ilerleme ve öneri kaynağın güncel hedefinde bulunur. İşçi birincil izin ve sağlayıcıyı kullanır, eski atamadan sonuç yayımlamaz. Onayla oluşturulan form aynı hedefte kaydedilir. Bkz. [ADR 1097](../adr/1097-run-digitization-jobs-on-assigned-databases.md).

Dijitalleştirme işi temiz kaynaktan açılır. `Idempotency-Key` ilk kabulün iş kimliğini döndürür ve `Location` durum adresini gösterir. Varsayılan mod `single` olur. Durum `queued`, `running`, `ready` veya `failed` olur. Yanıt artan `revision`, `processedPages` ve sayı bilindiğinde `totalPages` taşır. SSE akışı bağlanırken güncel durumu gönderir. `progress` olayı aynı durum ve ilerleme sayaçlarını taşır. Akış çalışma alanı kapsamını ve oturum ya da API anahtarını yeniden doğrular. Bir bağlantı en çok 25 saniye açık kalır. İstemci yeniden bağlandığında güncel sayfayı alır. Hazır öneri işi başlatan etkin kimliğe durum ucundan verilir. Kuruluş ve kimlik başına beş dakikada 30 iş isteği ve 60 akış bağlantısı kabul edilir. Hata, ham sağlayıcı metni olmadan ürün hata kodu taşır. Bkz. [ADR 0643](../adr/0643-queued-pdf-digitization.md).

PDF önerisi kayıtlı formun etkin belge dilini ve en çok 2.000 karakterlik talimatı alır. Model katkısı ve taslak revizyonu yanıt öncesinde yeniden denetlenir. Doğrulanan `definition` önizleme veya yayınlamadan önce düzenleme için istemciye döner. Bkz. [ADR 0629](../adr/0629-form-pdf-template-ai-route.md).

Çeviri önerisi aynı revizyondan türetilen metin kimlikleri ve formda etkin olan en çok dört hedef dil alır. İstek en çok 512 kaynak metin ve toplam 1.024 çeviri satırı üretir. Yanıt satırları `{ id, locale, text }` biçimindedir. Taslak revizyonu değişirse `409 conflict.stale` döner. Öneri no-store olarak döner ve formun kayıtlı taslağına yazılmaz. Bkz. [ADR 0623](../adr/0623-builder-translation-proposal-route.md).

Kural önerisi tek bir kök alan için `visible`, `required`, `enabled` veya `readonly` koşulu döndürür. Başlangıç ve yanıt öncesinde gönderilen revizyon güncel olmalıdır. Eskimiş revizyon `409 conflict.stale` döndürür. İstem metni en çok 2.000 karakterdir. Sunucu geçerli öneriyi yalnız JSON olarak döndürür. İfade ve deterministik açıklaması yalın metindir. Bkz. [ADR 0611](../adr/0611-ai-field-rule-proposals.md).

Builder üretim, düzenleme ve sohbet uçları izin ve gövde kontrolünden sonra `text/event-stream` açar. Her olayda `event` adı ve aynı `type` alanına sahip tek satır JSON `data` bulunur. `attempt` birden başlayan deneme numarasını, `text` sohbet parçasını, `proposal` normal `source: 'ai'` işlemi ile önizleme şemasını taşır. Üretim önerisinin `base` alanı kabul isteğinde gereken başlangıç taslağını tanımlar. Düzenleme ve sohbet önerisindeki `original`, işlemlerin kurulduğu kaynak şemadır. `done` veya kodlu `error` akışı kapatır. Akış sırasında kota, yapılandırma, sağlayıcı, zaman aşımı ve öneri hatası ham sağlayıcı metni olmadan `error` olarak taşınır. İstek iptali sağlayıcıya iletilir. Mevcut formlarda bağlam kayıtlı taslak revizyonundan alınır. Yönetim SDK’sı kuruluş AI isteklerine `X-WF-Tenant` ekler. Üretim boş şemadan başlar. Akış sırasında form veya işlem satırı yazılmaz.

Atanmış taslaktaki AI önerileri ve geçici sohbet taslak sürümünü içerik hedefinden alır. Birincil kuruluş izinleri, etkin sağlayıcılar ve çeviri sözlüğü uygulanır. Yanıt sunulmadan önce atama ve taslak sürümü tekrar doğrulanır. Bkz. [ADR 1089](../adr/1089-propose-ai-edits-from-assigned-drafts.md).


`POST /api/v1/submissions/{id}/ai/preview` güncel yanıt `If-Match` değerini ve `{ kind: "summary" | "classification" }` veya `{ kind: "extract", name, fileId }` gövdesini alır. Yayımlanmış analiz ayarı, `ai:use` ve çalışma alanında `submissions:read` gerekir. Sonuç `{ kind, data }` olarak `no-store` döner. Değişen revizyon `409 conflict.stale` döndürür. Bu önizleme yanıtı veya etiketleri yazmaz. Bkz. [ADR 0670](../adr/0670-manual-submission-analysis-preview.md).

`GET /api/v1/submissions/{id}/ai/insights` aynı AI ve çalışma alanı yetkilerini ve güncel yanıtın `If-Match` değerini ister. Yanıtın güncel içerik revizyonundaki son otomatik özet ve sınıflandırma, `{ kind, data }` dizisi olarak `no-store` döner. Başka revizyonların ve revizyonu bilinmeyen kayıtların içeriği sunulmaz. Bkz. [ADR 0717](../adr/0717-current-submission-analysis-results.md).

Atanmış yanıtın otomatik özet ve sınıflandırma işi kendi kuyruğunda çalışır. İçerik ve varsa etiket aynı hedefe yazılır. İşçi güncel atamayı, çalışma alanını, etkin alanları ve birincildeki model işini doğrular. Bkz. [ADR 1080](../adr/1080-analyze-assigned-response-text.md).

`GET /api/v1/submissions/{id}/ai/extraction?name={plan}&fileId={id}` güncel yanıtın `If-Match` değerini, AI ve çalışma alanı okuma yetkilerini ister. Yalnız seçili temiz ek ve yayın planı için aynı içerik revizyonuna bağlı otomatik öneriyi `no-store` JSON olarak döndürür. Sonuç henüz yoksa gövde `null` olur. Bkz. [ADR 0719](../adr/0719-review-stored-document-suggestion.md).

Atanmış yanıtta analiz önizlemesi ve saklanan öneriler özgün yayını, güncel yanıtı ve eki içerik hedefinden alır. Çalışma alanı, izin ve etkin sağlayıcılar birincilden çözülür. Önizleme ile cevap arasında atama veya revizyon değişirse önceki sonuç sunulmaz. Bkz. [ADR 1079](../adr/1079-read-assigned-response-analysis.md).

Atanmış yanıtta otomatik belge çıkarımı yanıtın ve temiz eki üreten olayın hedefinde çalışır. Plan aynı ek için tek öneri üretir. Otomatik uygulama mevcut koşulları ve boş alan sınırını korur. Birincil atama, çalışma alanı veya ek değiştiğinde eski sonuç kaydedilmez. Bkz. [ADR 1081](../adr/1081-extract-assigned-response-attachments.md).

Veriye soru ucu yayımlanmış bir forma 1–4.000 karakterlik soru alır. Sonuçta en çok 100 maskelenmiş satır bulunur. Sütunlar `{ key, label, role }` biçimindedir. `role` boyut için `dimension`, metrik için `metric` olur. Hücreler sayı, metin, boolean veya boş değer olabilir. Yanıt önbelleğe alınmaz. İlk model çağrısı soru, dil, isteğin UTC takvimi ve izinli form alanı kataloğuyla bir toplama planı önerir. Yıl belirtilmeyen ay veya çeyrek için isteğin UTC yılı kullanılır. Bkz. [ADR 0621](../adr/0621-aggregate-calendar-planning.md). İkinci çağrı yalnız soru, dil ve maskeli tabloyu alır. Yapılandırılmış katalog ve tablo girdileri ayrı ayrı 65.536 baytla sınırlıdır. Yayın ve çalışma alanı hesaplamadan ve yanıt sunulmadan önce tekrar doğrulanır. Değişen kapsam `409 conflict.stale`, desteklenmeyen derleme planı `422 validation.submission_aggregate` veya `validation.submission_query` döndürür. Bkz. [ADR 0603](../adr/0603-ask-form-aggregates.md).

Atanmış formda soru ucu yayımlanmış şemayı ve maskeli toplamı içerik hedefinden alır. Üye izni, etkin çalışma alanı, eklentiler ve model politikası birincilde çözülür. İstek sırasında yayın veya atama değişirse yanıt başlamadan önce 409 döner. Bkz. [ADR 1078](../adr/1078-ask-about-assigned-form-responses.md).

AI ayarları `selection`, kurulu `providers` ve UTC aylık `usage` döndürür. Her sağlayıcı etkinlik ve bildirilmiş anahtarın mevcut olup olmadığıyla görünür. Kullanım `{ period, usedTokens, limit }` biçimindedir ve `usedTokens` tam sayı dizgesidir. `PATCH`, güncel `If-Match` ile `{ selection, apiKey? }` kabul eder. `selection` etkin katkıyı, modeli ve isteğe bağlı yedek modeli taşır veya AI kapalıyken null olur. Anahtar yazma, eklentide bildirilmiş tenant `api-key` sırrı ve `plugins:manage` ister. Sır ile seçim aynı transaction'da saklanır. Bkz. [ADR 0284](../adr/0284-tenant-ai-settings.md).

AI ayarları aynı ETag ile isteğe bağlı `glossary` döndürür ve kabul eder. Her öğe `{ source, target, locale }` taşır. En çok 100 terim bulunur. Aynı hedef dilde normalleştirilmiş kaynak terim tektir. Sözlük alanı gönderilmediğinde önceki değer korunur. Modeli kapatma sözlüğü kaldırmaz. Bkz. [ADR 0625](../adr/0625-tenant-translation-glossary.md).

Bağlantı denetimi kaydedilen sağlayıcının model listesini en çok 15 saniyede okur. Başarıda `{ models, selectedModelAvailable }` döner. Kapatılmış seçim 409, eksik sağlayıcı ayarı 422, sağlayıcı ile bağlantı sorunu 502 döndürür. Yetkili, geçerli bağlantı denetimleri kuruluş başına kayan bir dakikada 12 çağrı sınırını paylaşır. Varsayılan, özellik ve yedek hedef aynı bütçeyi kullanır. Sınır dolarsa sağlayıcı çağrılmadan `429` ve `Retry-After` döner. Bu denetim token rezervasyonu yapmaz. Yönetimde `/admin/settings/ai` seçimi, aylık kullanımı ve kayıtlı sağlayıcı denetimini birlikte sunar. Farklı yapılandırma gerektiğinde kullanıcı eklenti ayarlarına geçebilir. [ADR 1499](../adr/1499-limit-ai-settings-connection-checks.md)


AI üretimine görsel ekleyen özellikler, hazırlanmış isteğin modelini üretim ve kota ayrımından önce sağlayıcı kataloğuyla denetler. Model görsel desteğini açıkça bildirmiyorsa `validation.ai_model_capability` döner. Katalog okunamadığında `ai.connection_failed` döner. Görsel ve yerel model denetimleri tüm sağlayıcılar ve kopyalar arasında kuruluş başına kayan bir dakikada 60 katalog çağrısı paylaşır. Sınır dolarsa sağlayıcıya ulaşmadan `rate_limited` döner ve bu deneme için token ayrılmaz. Aynı sağlayıcıdaki yedek hedef aynı katalog yanıtını kullanır. [ADR 0577](../adr/0577-ai-image-capability-routing.md) · [ADR 1503](../adr/1503-bound-ai-generation-catalog-lookups.md)

AI seçimi isteğe bağlı `perFeature` içinde tanımlı her özellik için `{ provider, model }` kabul eder. Kayıt yoksa varsayılan hedef kullanılır. Ayar güncellemesinde alanı göndermeyen eski istemciler etkin seçimdeki özellik kayıtlarını korur. Boş nesne bütün özellik kayıtlarını varsayılana çevirir. Bağlantı denetimi `feature` parametresi verilirse aynı hedef çözümünü kullanır. Bkz. [ADR 0578](../adr/0578-feature-model-routing.md).

AI üretiminde ilk metin veya araç parçasından önce HTTP 408, 429, 5xx ve taşıma zaman aşımı yedek denemeye uygundur. Sunucu aynı hazırlanan isteği en fazla bir kez yedek modele iletir ve her denemenin kullanımını ayrı kapatır. Ham sağlayıcı hatası istemciye taşınmaz. Bkz. [ADR 0579](../adr/0579-transient-ai-failover.md).

AI seçimi, kuruluşta etkin bir sağlayıcıya ayrı `fallback: { provider, model }` hedefi atayabilir. Güncellemede bu alanı göndermemek açık hedefi korur, `null` değeri yedek hedefi kaldırır. Eski `fallbackModel` aynı sağlayıcıda kullanılır. Bağlantı denetimi `target=fallback` ile kaydedilmiş yedek hedefi kullanır. `target=fallback` ve `feature` birlikte verilmez. Bkz. [ADR 0581](../adr/0581-cross-provider-ai-fallback.md).

Form düzenleme izni olan builder sohbetinde sunucu, kuruluşta etkin ve `builder.chat` bildiren eklentilerin araçlarını modele sunabilir. Bir sohbet yanıtı en çok bir doğrulanmış eklenti aracı çalıştırır. Sonuç form düzenlemesini doğrudan kaydetmez. Bkz. [ADR 0588](../adr/0588-builder-ai-tool-invocation.md).

Sohbeti okuma uç noktası `{ messages: [{ role, content }] }` döndürür ve konuşma boşken de ETag verir. Kalıcı sohbet çağrısı, güncel ETag'i `If-Match` ile gönderir. Sunucu en çok 12 önceki mesajı model bağlamına alır. Başarılı tur `done` olayından önce saklanır. Güncel olmayan ETag `conflict.stale` döndürür. Üretim sürerken başka bir tur tamamlandıysa aynı kod SSE `error` olayıyla gelir. İptal edilen ve tamamlanamayan turlar yazılmaz. Geçmiş metni ve öneri özeti saklanabilir. Öneri işlemleri mevcut inceleme akışından geçer. Bkz. [ADR 0593](../adr/0593-persistent-builder-chat.md).

`GET/POST /chat?thread=ath_…` kullanıcıya ve forma ait seçili konuşmayı kullanır. `POST` seçilen konuşmanın ETag'ini gerektirir. `GET /chat/threads` ilk sorudan başlık, güncelleme zamanı ve konuşma kimliğini döndürür. Boş konuşmanın başlığı null olur. `POST /chat/threads` yeni boş konuşmanın kaydını döndürür ve mevcut en güncel konuşma zaten boşsa onu kullanır. Bkz. [ADR 0598](../adr/0598-builder-conversation-history.md).

Atanmış formun kayıtlı sohbeti güncel içerik hedefinde durur. Birincil kuruluş üyeliği ve çalışma alanı erişimi her çağrıda değerlendirilir. Yalnız sohbet sahibi yeni konuşma açabilir ve güncel ETag ile yanıt ekleyebilir. Bkz. [ADR 1100](../adr/1100-save-builder-conversations-on-the-assigned-database.md).

Model bağlamı son altı turun yanında eski turlardan sınırlı alıntılar alabilir. Seçim yeni sorudaki sözcüklerle eşleşmeye ve yakınlığa dayanır. Okunan konuşma mesajları ve kaydedilen tur değişmez. Bkz. [ADR 0601](../adr/0601-builder-history-excerpts.md).

AI ayarları isteğe bağlı `privacy.requireLocalForSubmissionData` alanını saklar. Seçim kapalıyken de ayar korunur. İstek bu alanı göndermediğinde önceki yapılandırma geçerlidir. Yerel model gerekli olduğunda kuruluşun yanıt özellikleri katalogda yerel olarak bildirilen modelleri kullanır. Bkz. [ADR 0590](../adr/0590-submission-ai-local-model-policy.md).

Kuruluşun kullanım raporu `period`, `group`, `total`, `rows` ve `truncated` döndürür. Her toplam; kapanan, kullanımı bildirilen ve fiyatlandırılan denemelerin sayıları ile girdi tokenları, çıktı tokenları ve bilinen maliyeti ondalık tamsayı dizgesiyle taşır. Maliyet birimi USD mikrosudur. Ay, rezervasyonun UTC dönemine göre seçilir. Gün başlangıç zamanının UTC tarihidir. Kapanan başarısız ve iptal edilmiş denemeler de sayılır. En fazla 100 kırılım satırı döner ve toplam bütün aya bakar. Bkz. [ADR 0594](../adr/0594-tenant-ai-usage-report.md).

Platform planlarında isteğe bağlı `limits.byokUnlimited` alanı false varsayılır. Etkin olduğunda yalnız kendi kuruluş anahtarıyla çalışan sağlayıcı denemeleri token kotasından muaftır. Model değişirse yedek sağlayıcı için kendi anahtar kapsamı denetlenir. Maliyet ve kullanım makbuza yazılır. Bkz. [ADR 0595](../adr/0595-ai-byok-quota.md).

Yanıt toplama planı `filter`, `groupBy`, `metrics`, `sort` ve `limit` alanlarıyla doğrulanır. Filtre normal yanıt sorgusunun sözleşmesini kullanır. Plan alan türlerini ve erişimi sunucuda ayrıca denetler. Bkz. [ADR 0600](../adr/0600-aggregate-query-contract.md).

Platform kullanım raporu `{ period, total, items, nextCursor }` döndürür. Aynı aylık ölçüleri taşır. `items` seçilen ayda kapanan denemesi olan kuruluşları `id` sırasıyla ve güncel `name` ile verir. Genel toplam, imleçten bağımsız olarak seçilen ayın tamamını kapsar. İmleç seçilen aya bağlıdır. Bkz. [ADR 0596](../adr/0596-platform-ai-usage-report.md).

`privacy.piiPolicy` alanı `off`, `mask` veya `block` alır. Alanı göndermeyen istemci mevcut kipi korur. Yanıt özelliklerinde etkin koruyucu, yapılandırılmış yanıt yükünü model isteği hazırlanırken denetler. Bkz. [ADR 0592](../adr/0592-response-ai-privacy-boundary.md).

### 4.9 Workflow (Faz 6)

Akış adım kataloğu, kuruluşun Slack kanalı hazırsa ve çağıranın kuruluş eklenti yönetimi ile çalışma alanı yanıt okuma yetkileri varsa `slackAvailable: true` döndürür. Slack bildirimli bir akışı yayımlamak aynı koşullara bağlıdır. Eksik Slack kurulumunda yayın `workflow.slack_unavailable` sorununu bildirir (ADR 1381).

| Metot ve yol | İzin |
| --- | --- |
| `GET/POST /api/v1/forms/:id/workflows` | `workflows:manage` |
| `GET /api/v1/forms/:id/workflow-steps` | `workflows:manage` |
| `GET /api/v1/forms/:id/workflow-members` | `workflows:manage` |
| `GET/PUT/DELETE /api/v1/forms/:id/workflows/:wid`, `POST /api/v1/forms/:id/workflows/:wid/publish` | `workflows:manage` |
| `GET/POST /api/v1/submissions/:id/workflow-runs` | `submissions:read` ve `workflows:manage` |
| `GET /api/v1/workflow-runs/:id` | `submissions:read` ve `workflows:manage` |
| `POST /api/v1/workflow-runs/:id/cancel` | `submissions:read` ve `workflows:manage` |
| `GET /api/v1/tasks?mine=true&status=open` | Etkin görev sahibi ve yanıta okuma izni |
| `POST /api/v1/tasks/:id/complete` | Etkin görev sahibi ve yanıta okuma izni |
| `GET /api/v1/tasks/:id/assignees`, `POST /api/v1/tasks/:id/reassign` | `workflows:manage` veya izinli görev sahibi ve yanıta okuma izni |
| `GET /api/public/v1/workflow-action`, `POST /api/public/v1/workflow-action` | kısa onay kanıtı, Bearer başlığı |
| `POST /api/public/v1/workflow-action/refresh` | kurtarma tanıtıcısı, Bearer başlığı |
| `GET /api/public/v1/response-status` | `Authorization: Bearer` başlığında takip kanıtı |
| `POST /api/public/v1/response-status/refresh` | `Authorization: Bearer` başlığında kurtarma tanıtıcısı |
| `GET /api/v1/notifications`, `PATCH /api/v1/notifications/:id` | Etkin alıcı oturumu |

`GET /api/v1/tasks` atanmış veritabanının görevlerini, yanıtlarını ve form adlarını okur. Etkin üye, rol, çalışma alanı ve `submissions:read` birincilde doğrulanır. Filtreler uygulandıktan sonra en yeni 50 görev döner. Uygun form seçenekleri aynı üye kapsamından gelir. Bkz. [ADR 1033](../adr/1033-read-task-inboxes-from-the-assigned-database.md).

Atanmış kuruluşta tek ve toplu görev kararları, varsa izinli yanıt düzenlemesi ve çalışma girdisi yanıtın veritabanındaki aynı işlemde yazılır. Etkin üye, rol, çalışma alanı, eklenti ve korumalı değer yetkileri birincil veritabanından doğrulanır. Bkz. [ADR 1035](../adr/1035-save-member-task-decisions-at-their-source.md).

Görev tamamlamasında korumalı değer düzenlemesi, görev atamasını, izin verilen alanları, güncel revizyonu ve `submissions:read_sensitive` iznini doğrular. Güncelleme ve görev kararı aynı işlemde yazılır. Adım girdisi yalnız yanıtın açık değer projeksiyonunu kullanır. Bkz. [ADR 0828](../adr/0828-protected-workflow-task-edits.md).

`GET /api/v1/forms/{id}/workflows/{workflowId}/versions` ve aynı yolun `/{version}` ayrıntısı `workflows:manage` ister. Liste `version`, `publishedAt` ve `nextCursor` ile en yeniden eskiye sayfalanır. Ayrıntı bu sürümün değişmez `definition` alanını ekler. Bkz. [ADR 0757](../adr/0757-workflow-version-history.md).

`POST /api/v1/tasks/{id}/complete` çağrısına isteğe bağlı `values` eklenebilir. Dolu düzenleme için yanıtın `If-Match` etiketi ve `submissions:edit` izni gerekir. Görevde seçilen alanlar özgün yayın kurallarıyla doğrulanır ve yanıt düzenlemesi kararla aynı işlemde kaydedilir. Görev listesi düzenleme izni olan üyeye `editableKeys` verir. Bkz. [ADR 0759](../adr/0759-workflow-task-response-values.md).

Atanmış kuruluş için yanıt çalıştırmaları, elle başlatılabilir yayınlar ve sabit sürüm ayrıntısı doğrulanmış içerik veritabanından okunur. Etkin çalışma alanı ile iki izin birincil veritabanında doğrulanır. Bkz. [ADR 1031](../adr/1031-read-workflow-runs-from-the-assigned-database.md).

`GET /api/v1/workflow-runs/{id}` kaynak yanıttaki `submissions:read` ve `workflows:manage` izinleriyle tamamlanan ve etkin adımların zaman çizelgesini getirir. Adım adı çalıştırmanın sabit yayınından okunur. Yanıt yalnız adım, zaman, sonuç ve varsa ürün hata kodunu içerir. Bkz. [ADR 0760](../adr/0760-workflow-run-timeline.md).

`POST /api/v1/forms/{id}/workflow-simulation` gövdede taslak `definition`, örnek `values`, `startedAt`, `until`, `autoApprove` ve isteğe bağlı `submissionId` ile `decisions` alır. `workflows:manage` gerekir. Örnek yanıt aynı forma ait olmalı ve `submissions:read` ile açılmalıdır. Yanıt tamamlanan ve bekleyen adımları, en yakın sanal zamanı ve kaydedilmiş simülasyon efektlerini döndürür. Bkz. [ADR 0762](../adr/0762-workflow-draft-simulation.md).

Atanmış kuruluşta elle başlatma, iptal ve yeniden deneme, çalıştırma ve olay kayıtlarını yanıtın veritabanına yazar. Başlatma koşulu kuruluş saat dilimini ve etkin eklentileri birincilden, sabit betik sürümlerini atanmış hedeften alır. Bkz. [ADR 1034](../adr/1034-queue-manual-workflow-controls-at-their-source.md).

`POST /api/v1/workflow-runs/{id}/retry` yanıtın çalışma alanında `submissions:read` ve `workflows:manage` ister. `Idempotency-Key` desteklenir. Uygun tek etkin adım aynı çalışma ve yayınla yeni token alır. Bkz. [ADR 0763](../adr/0763-workflow-failed-step-retry.md).

Yanıt listesinde `workflowStatus` ve `workflowStep` geçici akış filtreleridir. `workflowStep` katalogdaki `{workflowId}:{stepId}` anahtarını alır. `workflows:manage` olan okuyucuya `workflowSteps` seçenekleri döner. İki ölçüt de aynı çalıştırmada sağlanır ve cursor bu ölçütleri kapsar. Bkz. [ADR 0764](../adr/0764-inbox-workflow-filters.md).

İzleme etkin akışlı formun gönderim makbuzu `trackingToken` taşıyabilir. `GET /api/public/v1/response-status` başlıktaki geçerli Bearer kanıtına yanıt numarası, gönderim zamanı ve yerelleştirilebilir güncel durum verir. Aynı alan adındaki `/s/status#trackingToken` sayfası bu veriyi gösterir. [ADR 1189](../adr/1189-send-response-tracking-proof-in-headers.md). İzinli `steps` yalnız adım etiketi, işlem durumu ve zaman içerir. Bkz. [ADR 0766](../adr/0766-public-workflow-timeline.md). Bkz. [ADR 0765](../adr/0765-respondent-tracking-link.md). Etkin alındı e-postası yalnız doğrulanmış alıcıya bu bağlantıyı ekler. Durum bildirimi, özgün yayındaki ve güncel akıştaki başvuru sahibi bildirim ayarları açıksa doğrulanmış alıcıya gider. Hassas alıcı, teslim işçisinde özgün oturumdan ve yanıt kimlik özeti doğrulanarak açılır. Olay adres taşımaz. Bkz. [ADR 0767](../adr/0767-tracking-link-in-receipt-email.md). Açık bir düzeltme isteği için `correctionPending: true`, yalnız çalışma yayınında `showSteps: all` ve adımda `public: true` olduğunda döner. Düzenleme bağlantısı mevcut doğrulanmış e-posta akışında sunulur. Bkz. [ADR 0771](../adr/0771-tracking-correction-notice.md).

Takip, harici onay ve belge doğrulama bağlantılarında sayfa kodu yüklenirken diline uygun durum gösterilir. Kod yüklemesi başarısız olursa ziyaretçi aynı adresi yeniden yükleyebilir. Yenileme bağlantının yolunu, sorgusunu ve adres parçasını korur. [ADR 1540](../adr/1540-recover-respondent-link-page-loading.md)

Takip ve harici onay adreslerinde aynı belge içinde bağlantı kanıtı değiştiğinde ekran güncel parçayı kullanır. Önceki bağlantının ekranı ve bekleyen okumaları kapanır. Açık onay kararları ve yorumlar yeni bağlantıya taşınmaz. Tarayıcı geçmişi bağlantıyı açarken yalnız durum veya karar bilgilerini okur. [ADR 1541](../adr/1541-refresh-public-link-views-on-fragment-navigation.md)

Atanmış yanıtta durum postası güncel yanıt ve akış yayınını hedefte denetler. Birincil anahtar, alıcı kanıtını doğrular. Posta ve takip bağlantısı birincil kurulum ayarını kullanır. Bkz. [ADR 1088](../adr/1088-notify-assigned-respondents-of-status.md).

Yeni tarayıcı makbuzu `locator.proof` biçiminde süre sınırı olmayan bir takip yetkisi taşır. E-posta bağlantısı `locator.expiresAt.proof` biçimindedir. İmzalı süre Unix milisaniyesi olarak yazılır ve en çok on dakikadır. Bir doğrulanmış adrese bağlı eski yalın tanıtıcı yalnız yenileme isteyebilir. Doğrulanmış adresi olmayan eski makbuzlar takipte kullanılabilir. Yenileme ucu Bearer başlığında yalın tanıtıcı ve `{}` gövdesiyle çağrılır, genel `204` döner. Uygun yanıtta yeni kanıt yalnız özgün doğrulanmış adrese gider. İstemci adres seçemez. Uç IP, yanıt ve alıcı başına sınırlıdır. Bkz. [ADR 1136](../adr/1136-scope-emailed-response-tracking.md).

Akış koleksiyonu cursor ile sayfalanır. POST yalnız ad alır ve boş taslağa 201 ile `ETag` döndürür; `Idempotency-Key` desteklenir. GET ayrıntısı güncel taslak ve `ETag` taşır. PUT `{ name, draft }` ile taslağı değiştirir, `If-Match` zorunludur ve eskimiş etiket 409 döner. Taslak kaydı yayımlanmış sürümü değiştirmez. Bkz. [ADR 0736](../adr/0736-workflow-draft-api.md). Yayın POST isteği güncel taslak ETag’i ile gönderilir. Doğrulama hatasında 422 ve konumlu `issues` döner. Başarı yeni sürümü, görünür durumunu ve yeni ETag’i taşır. Bkz. [ADR 0740](../adr/0740-workflow-immutable-publication.md).

Yanıtın akış sekmesi son 50 çalıştırmayı ve başlatılabilir elle çalıştırma seçeneklerini döndürür. POST `{ workflowId }` alır, `Idempotency-Key` destekler ve aynı kuruluş ve çalışma alanındaki uygun yayın için 202 ile `{ id }` döndürür. Bkz. [ADR 0745](../adr/0745-configured-workflow-runtime.md).

`DELETE /api/v1/forms/{id}/workflows/{workflowId}` güncel `If-Match` ile akışı arşivler ve `200` ile yeni durumu ve ETag’i döndürür. Eski etiket `409` döndürür. İlk durum değişikliği içerik işlemi içinde `workflow.archived` olayını kaydeder. Arşivlenmiş akışın taslağı, yayın geçmişi ve var olan çalıştırmaları okunabilir. Yeni çalıştırma, taslak kaydı ve yayın engellenir. Tasarımcı işlemi onayla başlatır. Bkz. [ADR 1220](../adr/1220-archive-workflows-with-history.md).

Görev listesi son 50 açık üye görevini verir ve isteğe bağlı `submissionId` filtresini kabul eder. Karar isteği `{ decision, comment? }` ile 204 döndürür; karar veya yorum kuralı ihlalinde 422 verir. Kapanan adım yeni karar kabul etmez. Yanıt alanı düzenleme desteği ayrı görevde bağlanır. Bkz. [ADR 0747](../adr/0747-workflow-member-decisions.md).

Akış kataloğu adım ve alanlara ek olarak rol adlarını ve güncel form durumlarını verir. `conditionFields` görsel koşul için alan anahtarı, etiket, tür ve varsa statik seçenekleri taşır. `conditionReferences` WFX alan ve etkin işlev başvurularını döndürür. Üye araması `q` ve isteğe bağlı `selected` alır, yanıta erişebilen etkin üyelerin adlarını ve kimliklerini döndürür. Bkz. [ADR 0748](../adr/0748-workflow-authoring-directory.md).

Çalıştırma iptali 202 ile çalışma kimliğini döndürür; yayın iptale izin vermiyorsa 409 verir. Aynı çalıştırmaya ikinci iptal yeni girdi oluşturmaz. Bkz. [ADR 0750](../adr/0750-workflow-run-cancellation.md).

Görev listesi `status=open|completed`, `formId` ve `deadline=soon|none` alır. Varsayılan açık görevlerdir. `soon` önümüzdeki 24 saatteki son tarihleri seçer. Tamamlananda yalnız kararı veren etkin üyenin erişebildiği kaynaklar görünür. Kuruluş görünümünün `forms` seçenekleri, bu durumdaki erişilebilir görevlerden gelir. Bkz. [ADR 0769](../adr/0769-my-task-filters.md).

Hesap sahibi `GET /api/v1/me/notification-preferences` ve `PATCH /api/v1/me/notification-preferences` ile `{ inApp: boolean }` uygulama bildirim tercihini okur ve değiştirir. Oturum zorunludur. Kapalı kanal sonraki görev bildirimlerini atlar. Bkz. [ADR 0775](../adr/0775-workflow-notification-preferences.md). Hesap e-posta tercihi `email` alanıyla okunur ve değişir. PATCH yalnız verilen alanları günceller. Varsayılan e-posta kapalıdır. Bkz. [ADR 0784](../adr/0784-workflow-member-notification-email.md). İsteğe bağlı `dailyDigest` seçeneği e-posta açıkken bir önceki UTC gününün uygun olaylarını 08.00 UTC sonrası tek e-postada toplar. Bkz. [ADR 0786](../adr/0786-workflow-daily-digest.md). Üye e-posta bağlantısındaki kuruluş hedefi, oturum sahibinin üyeliği doğrulandıktan sonra açık oturum geçişi sunar. Bkz. [ADR 0788](../adr/0788-workflow-member-email-destination.md). Üye görev bağlantısı, aynı yanıtın Görevlerim sekmesindeki yetkili açık görevin karar alanını odaklar. Bkz. [ADR 0791](../adr/0791-workflow-task-link.md).

Açık bildirim menüsü realtime bağlantısında `{ t: "watchNotifications" }` ile yenileme sinyaline abone olur. Sunucu aynı kuruluş ve etkin üyeye `{ t: "notificationsChanged" }` gönderir. Menü, veriyi mevcut yetkilendirilmiş okuma ucundan yeniden alır. Bkz. [ADR 0770](../adr/0770-live-workflow-notifications.md).

Görev listesi yayımlanmış onay adımı açıkça izin verdiğinde `canApproveInBatch` alanını verir. `POST /api/v1/tasks/approve-batch` gövdede 1–50 benzersiz `taskIds` alır, aynı kuruluş ve oturumda her görev için olağan onay denetimini uygular ve 204 döner. Uygun olmayan görev varsa işlem geri alınır. Bkz. [ADR 0776](../adr/0776-workflow-bulk-approval.md).

E-postadaki yeni bağlantı `/a/review?d=:decision#authorization` biçimindedir. Parçadaki yetki tanıtıcı ve kanıtı noktayla birleştirir. Tarayıcı bunu `Authorization: Bearer` başlığıyla `GET /api/public/v1/workflow-action` ucuna gönderir. Geçerli kanıt görev başlığını, form ve yanıt numarasını, izinli kararları, yorum kuralını ve istek kanıtını verir. Kanıt en çok on dakika geçerlidir. `POST /api/public/v1/workflow-action` aynı başlık, aynı kaynak kökeni ve `{ decision, comment?, csrf }` ile çalışır. Başarıda 204, kapalı veya süresi bitmiş bağlantıda 404 döner. `POST /api/public/v1/workflow-action/refresh` başlıkta yalnız tanıtıcı alır ve kayıtlı dış onaycıya yeni kanıt ister. [ADR 0778](../adr/0778-external-workflow-action-proof.md) · [ADR 1188](../adr/1188-send-external-approval-proof-in-headers.md). Etkin dış onay bağlamında isteğe bağlı `summary` yalnız yayın tarafından seçilen, hem yanıt yayınında hem güncel yayında özetlenebilir alan etiketlerini ve basit değerlerini taşır. Bkz. [ADR 0780](../adr/0780-workflow-approval-summary.md).

Atanmış dış onay görevinin e-postası yalnız birincildeki yönlendirme özetini ayırır. Kanıt, açık görev, çalışma alanı ve özet yeniden doğrulanır. Geçerli karar, akış girdisi ve olay içerik hedefinde aynı işlemdedir. Bkz. [ADR 1087](../adr/1087-route-assigned-external-approvals.md).

Görev yanıtında kaynak form adı ve yanıt numarası yer alır. Kuruluş görev sayfası aynı listeyi form filtresiz kullanır. Kaynağa dönülen bağlantı form ve yanıt eşleşmesini denetler. Bkz. [ADR 0752](../adr/0752-workflow-task-inbox.md).

Atanmış kuruluşta görev devri ve olay, çalıştırmanın veritabanına yazılır. Görevi devreden kişi ve aday üye için geçerli üyelik, rol ve çalışma alanı izni birincilde denetlenir. Bkz. [ADR 1037](../adr/1037-reassign-workflow-tasks-at-their-source.md).

Görev aktarımı hedef üyeyi `{ userId }` ile seçer ve 204 döndürür. Üye araması `q` ile çalışma alanındaki uygun üyeleri gösterir. Bkz. [ADR 0751](../adr/0751-workflow-task-reassignment.md).

Başarısız akış bildirimi `run_failed` türündedir ve `target` geçerli kaynak form, yanıt ve çalışma kimliğini taşır. Oluşturma sırasında etkin yayın sahibinin kaynak çalışma alanı izinleri ve uygulama kanalı tercihi denetlenir. Bkz. [ADR 0781](../adr/0781-workflow-run-failure-notice.md).

SLA ile oluşturulan görevin alıcısı, kanal açıksa aynı atama olayından `task_escalated` uygulama bildirimini alır. Hedef kaynak form, yanıt ve yeni görev kimliğidir. Bkz. [ADR 0782](../adr/0782-workflow-escalation-notices.md).

Bildirim listesi en yeni 50 erişilebilir kaydı ve toplam okunmamış sayıyı döndürür. PATCH `{ read: true }` kabul eder ve 204 döndürür. Alıcı dışındaki kullanıcı kayıt kimliğiyle değişiklik yapamaz. Bkz. [ADR 0755](../adr/0755-workflow-in-app-notifications.md). Ayrı veritabanına atanan kuruluşta liste ve okundu kaydı güncel içerik hedefindedir. Etkin üyelik ve arşivlenmemiş çalışma alanı birincilde doğrulanır. Okundu sinyali birincilden yayımlanır. Bkz. [ADR 1101](../adr/1101-list-assigned-workflow-notifications.md).

Akış kataloğu, webhook yönetimi yetkisi olan üyeye bu formu kapsayan etkin kayıtlı hedefleri gösterir. Webhook adımı varsayılan gövdede yalnız kaynak yanıt kimliğini yollar. Ağ isteği mevcut imzalı webhook taşımasını kullanır. Bkz. [ADR 0785](../adr/0785-workflow-registered-webhook.md). Yayımlanmış adım alan seçerse, yalnız özgün ve güncel form yayınındaki hassas olmayan tekil alanları aktarır. Bkz. [ADR 0789](../adr/0789-workflow-webhook-selected-fields.md).

Atanmış iş akışının webhook isteği, etkin adımı, kayıtlı hedefi ve seçili yanıt alanlarını içerik veritabanından okur. Etkin çalışma alanı, yayımlayan hesabın izinleri ve imzalama sırrı birincilden çözülür. İşçi adım sonucunu aynı atamaya yazar. Bkz. [ADR 1071](../adr/1071-deliver-assigned-workflow-webhooks.md).

Akış bildirimi adımı, uygulama içi kanaldaki etkin yanıt okuyucularına `workflow_notice` bildirimi verir. Hedef form, yanıt ve çalışma kimliğini taşır. Bkz. [ADR 0787](../adr/0787-workflow-in-app-notify-step.md). E-posta seçildiğinde uygun üyeler için mevcut SMTP işine giriş gerektiren yanıt bağlantısı çıkarılır. Bkz. [ADR 0792](../adr/0792-workflow-member-email-step.md).

Akış sınıflandırma adımı, yanıtın yayımlanmış AI ayarlarını ve güncel içerik revizyonunu kullanır. İş akışına yalnız izinli etiket anahtarı aktarılır. Bkz. [ADR 0790](../adr/0790-workflow-response-classification.md).

Atanmış akışta sınıflandırma, özgün yayın ve güncel yanıtı içerik hedefinde değerlendirir. Yayınlayan aktör ve AI sağlayıcı kapsamı birincilden çözülür. Sonuç yalnız güncel hedefin açık akış girdisine yazılır. Bkz. [ADR 1090](../adr/1090-classify-assigned-workflow-responses.md).

Yayımlanmış akışın takip ayarındaki isteğe bağlı durum e-postası, asıl doğrulanmış yanıt sahibine mevcut takip bağlantısını yollar. Yalnız geçerli ve güncel durum işlenir. Bkz. [ADR 0793](../adr/0793-workflow-respondent-status-email.md).

### 4.10 Analitik (Faz 8)

| Metot ve yol | İzin |
| --- | --- |
| `GET /api/v1/forms/:id/analytics/funnel?from&to&version` | `analytics:read` |
| `GET /api/v1/forms/:id/analytics/fields?from&to&version` | `analytics:read` |
| `GET /api/v1/forms/:id/analytics/responses?version&field` | Formun çalışma alanında `analytics:read` ve `submissions:read` |
| `GET/POST /api/v1/dashboards` | Kuruluş oturumu ve `analytics:manage` |
| `GET /api/v1/dashboards/options?kind=roles\|workspaces` | Kuruluş oturumu ve `analytics:manage` |
| `GET /api/v1/dashboards/widget-types` | Kuruluş oturumu ve `analytics:manage`. Etkin ve doğrulanmış builder girişi olan bileşen türlerini listeler. |
| `GET/PATCH /api/v1/dashboards/:id` | Kuruluş oturumu ve `analytics:manage`. Yazma için pano sahibi ve `If-Match` |
| `GET /api/v1/dashboards/:id/widgets/:widgetId` | Etkin kuruluş oturumu, görünür pano ve `analytics:manage`. Sorgu form kaynağı kullanıyorsa kaynakta `analytics:read` |
| `DELETE /api/v1/dashboards/:id` (planlanan) | `analytics:manage` |
| `GET /api/v1/forms/:id/analytics/workflows` | Formun çalışma alanında `analytics:read` |
| `GET /api/v1/workflows/:id/analytics?version&days` | İş akışının form çalışma alanında `analytics:read` |

Pano listesi görünür özetleri sayfalar. Oluşturma ve güncelleme girdisi tam pano tanımıdır. Tek pano okuması yapılandırmayı ve `ETag` başlığını döndürür. Oluşturma `Idempotency-Key` ile tekrar kullanılabilir. Çalışma alanı ve paylaşım rolleri birincilde doğrulanır (ADR 1412).

Pano hedef seçicisi etkin rol anahtarlarını veya etkin çalışma alanı kimliklerini görünen adlarıyla birincilden sayfalar. Kayıtlar `{ id, name }` biçimindedir (ADR 1413).

Pano bileşeni ucu yalnız kayıtlı yapılandırmayı çalıştırır. İlk yanıt türü `{ kind: 'metric', metric, title, value, from, to }` ile son 30 tamamlanmış UTC gününün sayacıdır. Okunamayan kaynak veya bileşen 404 döner (ADR 1414).

Özel `extension` sonucu `title, summary, data` taşır. Başlık 160, özet 1.000 karakterle sınırlıdır. Tüm sonuç 32 KiB JSON ile sınırlıdır. Pano türü kataloğu `type, pluginId, label, defaultSize, moduleUrl` taşır. Kaynağa erişim mevcut sorgu yetkileriyle kontrol edilir (ADR 1432).

`series` yanıtı aynı dönem için `metric` ve tarih sıralı `points: [{ day, value }]` döndürür. `funnel` yanıtı `totals: { views, starts, submissions }` döndürür. İki yanıt da `title`, `from` ve `to` alanlarını taşır (ADR 1416).

`distribution` yanıtı form adı, alan etiketi, sabit yayın, grafik türü, `multiple` ve `choices: [{ label, count }]` içerir. Kaynakta ayrıca `submissions:read` gerekir. Maske altındaki sayılar `null` kalır (ADR 1417).

`workflow` yanıtı form adını `title` alanında, iş akışı adını `name` alanında ve sabit yayın için dönem ile adım metriklerini iş akışı raporuyla aynı biçimde döndürür. Kaynak iş akışı kayıtlı forma ait olmalıdır (ADR 1419).

`saved-view` yanıtı kayıtlı görünümün adını, kullanılabilir kolonları ve en çok on yanıt önizlemesini döndürür. Pano kapsamı, görünüm sahipliği, form çalışma alanında güncel analitik ve yanıt okuma izinleri uygulanır. Sonuçta fazladan eşleşme olup olmadığı `hasMore` ile bildirilir (ADR 1420).

`ask` yanıtı sabit soruyu, form ve sonuç başlığını, uygun grafik türünü, kolonları ve güncel maskeli toplamları döndürür. `pin` zarfı, soruyu çalıştıran yetkili kuruluş üyesine verilir ve kayıtta yalnız o üye kullanabilir. Okumada görüntüleyenin güncel yetkileri ve kaynak yayın doğrulanır (ADR 1422).

`GET /api/v1/dashboards/{id}/schedule` pano sahibine programı, etkinleştirme olanağını ve sonraki çalışmayı döndürür. `PUT` aynı kaynakta güncel `If-Match` ile programı kaydeder veya duraklatır. `GET .../schedule/recipients` etkin üye ve rolleri `kind` ve ad aramasıyla sayfalar. Görünürlük ve etkin kuruluş üyeliği her kayıtta doğrulanır (ADR 1423). Etkinleştirme geçerli SMTP ayarı gerektirir. PDF biçimi için kuruluşta etkin özel renderer da doğrulanır. Bağlantı teslimi mevcut pano oturumunu ve izin kurallarını kullanır (ADR 1426).

Form hunisi ve alan raporu varsayılan olarak dün biten son 30 UTC gününü okur. `from` ve `to` birlikte verilirse iki sınır da dahildir ve en fazla 366 tamamlanmış günü kapsar. `version` pozitif yayın numarasıdır. Huni sayı, günlük seri, yayın, dil ve cihaz kırılımlarını içerir. Alan ucu sayfa ve alan sayaçlarıyla toplam süreleri döndürür. Her iki uç formun çalışma alanında `analytics:read` ister (ADR 1372).

Seçimli yanıt raporu tek yayımlanmış sürümü okur. `version` verilmezse güncel yayın, `field` verilmezse ilk uygun seçimli alan kullanılır. Yanıt `{ version, fields, distribution }` biçimindedir. Yalnız tanımlı seçenek etiketleri ve maskelenmiş sayılar gönderilir. Kaydedilmiş yanıt bir seçeneğe en fazla bir kez katkı verir. Bu rapora tarih ya da yanıt koşulu uygulanmaz (ADR 1373).

İş akışı raporu bir yayın sürümü seçer. `version` yoksa güncel sürüm kullanılır. `days` son 7, 30 veya 90 günü seçer ve varsayılanı 30'dur. Rapor adım başına biten yürütmeleri, ölçülmüş ortanca ve ortalama süreyi, onay/red sayılarını, SLA pay ve paydasını ve güncel bekleme yaşlarını döndürür (ADR 1374).

## 5. Webhook gönderim formatı

```
POST <webhook.url>
Content-Type: application/json
WF-Webhook-Id: whk_...
WF-Delivery-Id: dlv_...
WF-Event: submission.created
WF-Timestamp: 1764496800
WF-Signature: v1=<hex(HMAC-SHA256(secret, `${timestamp}.${rawBody}`))>

{ ...EventEnvelope }
```

Alıcı 10 sn içinde 2xx dönmelidir. Retry politikası event'lerle aynıdır (`06-plugin-sdk.md §6.2`). `@wrongform/sdk` içindeki `verifyWebhook(rawBody, headers, secret)` eşzamansız boolean döndürür. Ham gövde UTF-8 metin veya bayt olarak verilir. Doğrulama, başlıktaki Unix saniyesinden itibaren her iki yönde en fazla beş dakikalık saat farkını kabul eder. Başarılı doğrulama sonrasında alıcı olay türünü ve tekilleştirme için kullanacağı olay kimliğini imzalanan JSON gövdesinden okur. Bkz. [ADR 0392](../adr/0392-webhook-signature-verification.md).

### 5.1 Webhook uç noktaları

| Metot ve yol | Davranış |
| --- | --- |
| `GET /api/v1/webhooks` | `webhooks:manage` — `limit`, `cursor` ve isteğe bağlı `archived=true` ile liste |
| `POST /api/v1/webhooks` | `webhooks:manage` — `{ name, url, events, formIds }` ile duraklatılmış endpoint oluşturur. `201 { webhook, secret }` ve `ETag` döner. |
| `GET /api/v1/webhooks/{id}` | `webhooks:manage` — sır içermeyen endpoint ve `ETag` |
| `PATCH /api/v1/webhooks/{id}` | `webhooks:manage` — güncel `If-Match` ile ad, URL, olaylar, formlar ve etkinlik durumunu günceller. |
| `DELETE /api/v1/webhooks/{id}` | `webhooks:manage` — güncel `If-Match` ile endpoint'i geri alınabilir biçimde arşivler. |
| `GET /api/v1/webhooks/{id}/deliveries` | `webhooks:manage` — en yeni teslimler önce, `limit` ve `cursor` |
| `GET /api/v1/webhooks/{id}/deliveries/{deliveryId}` | `webhooks:manage` — teslim ve numara sırasındaki deneme özetleri |
| `POST /api/v1/webhooks/{id}/deliveries/{deliveryId}/redeliver` | `webhooks:manage` — sonuçlanan teslim için `Idempotency-Key` destekli `202` |

Teslim ayrıntısı ve yeniden gönderme, seçili kuruluş ve uç nokta kapsamında bir teslim bulunamadığında aynı `404 webhook.delivery.not_found` yanıtını verir. Bkz. [ADR 1228](../adr/1228-verify-default-integration-permissions.md).

`formIds: null` tenant formlarının tamamını seçer. Yeni endpoint'in anahtarı yalnız oluşturma sonucunda ve aynı idempotent isteğin tekrarında döner. Arşivden geri açmak için `status: 'paused'` gönderilir. Etkinleştirme ayrı bir `status: 'active'` değişikliğidir. Bkz. [ADR 0396](../adr/0396-webhook-endpoint-settings.md).

`form.published` olayı form, sürüm ve taslak revizyonunu taşır. Gönderi olaylarının gövdesi form kimliği ve olayına göre yayın sürümü, yanıt numarası, değişen durum, atama varlığı veya etiket sayısını taşır. Dosya olayları form kimliği bulunabiliyorsa onu, MIME türünü ve bayt sayısını taşır. Formla ilişkilendirilemeyen dosya olayları yalnız tenant genelinde abone olan endpoint'lere gider. Aktör kimlikleri ve ham yanıt değerleri gönderilmez. Bkz. [ADR 0397](../adr/0397-webhook-event-projection.md).

Özel ağ webhook'u yalnız kurulumdaki `security.webhookPrivateTargets` listesindeki HTTPS origin ve sabit IP eşleşmesiyle kullanılabilir. Tenant uç noktası aynı origin'in yolunu seçer. DNS başka bir adres döndürürse bağlantı açılmaz. [ADR 0394](../adr/0394-private-webhook-origins.md).

Webhook adresi yalnız `security.webhookPorts` listesindeki portları kullanabilir. Varsayılan liste 443'tür. Özel ağ hedefi kendi origin'indeki portla çalışır. Başka bir port kayıtta ve etkinleştirmede `422 validation.webhook_port` döndürür, worker da bu porta bağlanmaz. [ADR 1676](../adr/1676-limit-webhook-ports.md).

Worker her denemede etkin endpoint, form kapsamı ve planlanan URL'yi yeniden doğrular. `webhook.beforeDeliver` imzalanan olayın izinli `data` alanlarını azaltabilir. İmzalanan zarf ve kalan veri değerleri sabittir. Aynı teslimde denemeler aynı gövdeyi ve yeni zaman damgasını kullanır. Bkz. [ADR 0401](../adr/0401-webhook-delivery-attempts.md).

Özel veritabanı hazırlığında uçlar, teslimatlar ve deneme geçmişi aynı hedef transaction'ında kopyalanabilir. Teslimat kimliği, yeniden teslim ilişkisi, hazırlanmış gövde ve zamanlar korunur. Komut uçlara istek göndermez. Bkz. [ADR 0983](../adr/0983-copy-dedicated-webhook-state.md).

Birincil webhook işçisi ortak veritabanındaki kuruluşların teslimlerini kuyruğa alır ve gönderir. Gönderim sırasında atama kilitli kalır. Atanmış kuruluşun birincilde kalan işi yeni istek veya deneme kaydı oluşturmaz. Bkz. [ADR 1050](../adr/1050-stop-retained-webhook-deliveries-at-the-primary.md).

Atanmış kuruluşun webhook ayarları, seçili formları, teslim geçmişi ve yeniden teslim talepleri güncel hedefte işlenir. Birincil kuruluş üyeliğini, izinleri ve şifrelenmiş imza sırrını tutar. Aynı oluşturma isteği hedefteki kaydı kullanır ve birincildeki anahtarı döndürür. Bkz. [ADR 1056](../adr/1056-manage-webhooks-on-assigned-databases.md).

Atanmış işçi uçları ve olayları hedefte planlar, teslimleri aynı hedefin kuyruğuna alır ve denemeleri orada kaydeder. Gönderim etkin birincil atamayı kilitler, imza sırrını birincilden alır ve mevcut HTTPS hedef kontrollerini kullanır. Duraklatma bildirimleri hedef uç adını ve birincildeki güncel sahipleri kullanır. Bkz. [ADR 1057](../adr/1057-process-webhooks-on-assigned-databases.md).

Yeniden gönderim ayrı teslim kimliği ve `replayOf` bağı alır. Endpoint aynı URL'de ve etkin olmalıdır. Önceki olay kimliği ve gönderimde kullanılmış gövde korunur. Geçmişte deneme durumu, süre ve zaman yer alır. Bkz. [ADR 0403](../adr/0403-webhook-delivery-history.md).

On ardışık nihai `dead` teslim endpoint'i `disabled` durumuna geçirir. Başarılı teslim, hedef URL değişikliği veya yönetici tarafından yeniden etkinleştirme seriyi sıfırlar. Kuruluşun etkin sistem sahiplerine kurulum e-posta kanalıyla bildirim kuyruğa alınır. Bkz. [ADR 0404](../adr/0404-webhook-automatic-pausing.md).

## 6. İzin kataloğu

`forms:read|create|edit|publish|delete|comment`, `blocks:manage`, `links:manage`, `submissions:read|read_sensitive|edit|comment|delete|export`, `documents:read|generate|manage`, `workflows:manage`, `datasets:manage`, `webhooks:manage`, `themes:manage`, `domains:manage`, `members:manage`, `roles:manage`, `workspaces:manage`, `apikeys:manage`, `plugins:read|manage`, `tenant:read|manage`, `audit:read`, `ai:use`, `analytics:read|manage`, `gdpr:manage`.

Sistem rolleri (her tenant'ta otomatik):

| Rol | İzinler |
| --- | --- |
| `owner` | Hepsi |
| `admin` | Hepsi, `tenant:manage` hariç |
| `editor` | `forms:*`, `blocks:manage`, `links:manage`, `documents:manage`, `workflows:manage`, `datasets:manage`, `submissions:read`, `ai:use`, `analytics:read` |
| `reviewer` | `forms:read`, `submissions:read|edit|comment`, `documents:read|generate`, `analytics:read` |
| `viewer` | `forms:read`, `submissions:read`, `analytics:read` |

Tenant rolü izinleri bütün tenant'ta geçerlidir. Bir çalışma alanına bağlı form işleminde, rol izinlerine kullanıcının ve mevcut rolünün o çalışma alanında ve atalarında aldığı grant'ler eklenir. Workspace grant'leri tenant kapsamındaki işlemlere yetki vermez. Yetki adları tam eşleşir. Sistem rolü tablosundaki `forms:*`, katalogdaki form izinlerinin kısaltmasıdır.

Askıya alınmış tenant'a ait doğrulanmış üyenin tenant istekleri `403 tenant.suspended` döner. `/api/v1/me`, çıkış ve tenant seçimi global oturum işlemleridir. Yönetim SPA'sı başka tenant seçebilmek için ortak modüllerle açılabilir.
