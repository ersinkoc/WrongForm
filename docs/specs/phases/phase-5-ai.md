# Faz 5 — AI

**Büyüklük:** L · **Önkoşul:** Faz 4 çıkış kapısı (AI iskeleti Faz 2'de kuruldu) · **Çıkış kapısı:** her AI özelliği kendi eval setinde eşiği geçiyor; tenant kotası, maliyet raporu ve PII koruması çalışıyor.

## 0. Hedef

AI'ı builder yardımcısından bütün ürüne yaymak: kağıt/PDF formu dijitale çevirme, doğal dilde kural, öneri linter'ı, çeviri, PDF şablonu üretimi, submission'lardan veri çıkarma/özet/sınıflandırma ve veriye doğal dilde soru sorma. Hepsi ölçülebilir (eval), maliyeti izlenebilir ve kişisel veriyi koruyan biçimde.

## 1. Kapsam

**Dahil:** sağlayıcı katmanının genişletilmesi (vision, özellik bazında model yönlendirme, fallback), `ai-ollama`, `ai-pii-guard`, `aiTools` registry'si, AI thread'leri, yedi özellik (§2.4), kota/maliyet panosu, kendi anahtarını getirme (BYOK), eval altyapısı ve setleri, prompt versiyonlama.

**Hariç:** MCP server (Faz 8), workflow içindeki AI adımları (Faz 6 — bu fazın `classify` çıktısını kullanır).

## 2. Tasarım

### 2.1 Sağlayıcı katmanı genişlemesi

```ts
type AiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; mime: 'image/png' | 'image/jpeg' | 'image/webp'; data: Uint8Array }

interface AiModelInfo { id: string; contextTokens: number; vision: boolean; tools: boolean; jsonSchema: boolean; local: boolean }

interface TenantAiSettings {
  enabled: boolean
  defaultModel: { provider: string; model: string }
  perFeature: Partial<Record<AiFeature, { provider: string; model: string }>>
  fallback?: { provider: string; model: string }
  requireLocalForSubmissionData: boolean    // true: submission verisi işleyen özellikler sadece local: true modellerle
  piiPolicy: 'off' | 'mask' | 'block'
  monthlyTokenLimit?: number                // plan limitinden düşükse bu geçerli
  byok: boolean                             // tenant kendi anahtarını kullanıyor; kota planın 'byokUnlimited' ayarına göre
}

type AiFeature =
  | 'builder.generate' | 'builder.edit' | 'builder.chat' | 'builder.rule' | 'builder.lint' | 'builder.translate'
  | 'digitize' | 'template.generate'
  | 'submission.extract' | 'submission.summarize' | 'submission.classify'
  | 'data.ask'
```

- İlk metin veya araç parçası gelmeden HTTP 408, 429, 5xx veya taşıma zaman aşımı oluşursa yedek model bir kez denenir. Bkz. [ADR 0579](../../adr/0579-transient-ai-failover.md).
- `ai-ollama`: yerel model listesi (`/api/tags`), yetenek ve uzak model denetimi (`/api/show`), metin, görsel ve araç üretimi (`/api/chat`). Bağlantı yalnız kurulumun sabitlediği adres ve IP üzerinde ve bulut özelliği kapalıyken çalışır. Bkz. [ADR 0582](../../adr/0582-local-ollama-transport.md). Sabit araç dizileri Ollama’nın `prefixItems` gösterimine uyarlanır. Bkz. [ADR 0672](../../adr/0672-ollama-fixed-tool-tuples.md). Bağlam sınırını aşan araçlı builder isteği model kapasitesi ve 16.384 token sınırı içinde bir kez yeniden gönderilir. Bkz. [ADR 0680](../../adr/0680-ollama-builder-context-retry.md). Ollama araç kalıbındaki gereksiz eğik çizgi kaçışı, eşleşme korunarak kaldırılır. Bkz. [ADR 0683](../../adr/0683-ollama-tool-pattern-delimiters.md). Görsel üretim isteğinin üst sınırı 240 saniyedir. Metin isteğinin üst sınırı 120 saniyedir. Bkz. [ADR 0649](../../adr/0649-ollama-vision-deadline.md).
- Görsel içeren hazırlanmış isteklerde seçilen modelin güncel sağlayıcı kataloğunda `vision: true` olması gerekir. Kota ayrımı ve üretim çağrısından önce denetlenir. Katalog yalnız model yeteneği için okunur ve 15 saniyeyle sınırlıdır. Bkz. [ADR 0577](../../adr/0577-ai-image-capability-routing.md).
- Kuruluş seçimi, önceki varsayılan `provider` ve `model` alanlarına ek olarak isteğe bağlı `perFeature` kayıtlarını taşır. Bir özellik kayıtlı hedefini kullanır, diğerleri varsayılanı kullanır. Bkz. [ADR 0578](../../adr/0578-feature-model-routing.md).
- Kuruluşun AI ayarlarında varsayılan hedef ve özellik atamaları aynı revizyonla kaydedilir. Her atama etkin sağlayıcı ve model seçer, kaldırıldığında özellik varsayılana döner. Bağlantı denetimi kaydedilmiş ilgili hedef için model listesini ve bildirilen yetenekleri gösterir. Bkz. [ADR 0580](../../adr/0580-feature-model-settings-ui.md).
- Kuruluş yedek hedefi için etkin sağlayıcı ve model seçebilir. Birincil hedef geçici hata verirse yedek hedef kendi yapılandırması, yetenek denetimi ve kota ayrımı ile denenir. Aynı hedef yeniden çağrılmaz. Bkz. [ADR 0581](../../adr/0581-cross-provider-ai-fallback.md).
- OpenAI'ın kendi kataloğu yetenek alanlarını vermediğinde, resmî model belgelerindeki kesin kimlik eşleşmeleri kullanılır. OpenAI uyumlu diğer kataloglar yeteneklerini kendi yanıtlarında bildirir. Paketli OpenAI uyumlu sağlayıcının onaylı uçları uzak hizmettir. Bkz. [ADR 0583](../../adr/0583-native-openai-model-capabilities.md).
- Kuruluş ayarları yedek sağlayıcı ve modeli bağımsız seçer ve kayıtlı yedeğin kataloğunu sınar. Eski hedef, varsayılan sağlayıcı değiştiğinde ayrı yedek olarak taşınır. Bkz. [ADR 0585](../../adr/0585-backup-model-settings-ui.md).
- Her sağlayıcı denemesi `ai_jobs` kaydı taşır. Sunucu kuruluş, istek, özellik, sağlayıcı, model, varsa sürümlü istem kimliği ve başlangıç/bitiş üstverisini saklar. Kota makbuzu aynı kuruluşta işe bağlanır. Bkz. [ADR 0607](../../adr/0607-ai-provider-attempt-records.md).

Ollama, zorunlu form oluşturma ve düzenleme önerilerinde işlem adını argümanlardan önce alan yapılandırılmış yanıt kullanır. Tek boş başlangıç sayfası model için sabit bir başvuru taşır. Yeni alan önerileri etkin tür, sürüm ve ayar şemasıyla sınırlandırılır. Sağlayıcı biçimi, taslak doğrulaması ve kullanıcı incelemesi öncesinde kanonik işlemlere çevrilir. Bkz. [ADR 0692](../../adr/0692-ollama-required-builder-proposal.md), [ADR 0695](../../adr/0695-model-first-page-reference.md), [ADR 0698](../../adr/0698-builder-model-catalog-properties.md) ve [ADR 0700](../../adr/0700-builder-model-field-type-selection.md).

İlk sayfa başlığı ayrı döner. Alanın teknik anahtarı düğüm kimliğinden önce bildirilir. Üretim ve düzenleme yönergeleri 12 sütunlu yerleşim ile WFX koşullarının kanonik biçimini gösterir. Bkz. [ADR 0701](../../adr/0701-builder-initial-page-title.md), [ADR 0702](../../adr/0702-ollama-builder-field-and-layout-instructions.md), [ADR 0703](../../adr/0703-ollama-builder-stable-data-key.md) ve [ADR 0705](../../adr/0705-ollama-builder-generation-rules.md).

Boş form üretim önerisi ek dil kodlarını ayrı alır. Önerilen yeni sayfa ve alanlarda dolu bir çevirinin dili eksikse dil ekleme işlemi de incelemeye eklenir. Bkz. [ADR 0707](../../adr/0707-ollama-builder-additional-languages.md) ve [ADR 0712](../../adr/0712-builder-generated-text-languages.md).

Tek sayfalı boş formda açık oluşturma komutuyla eşleşen düz başlık ilk sayfaya başlık kısmıyla yazılır. Boş sihirbazın yerel model bağlamı, mod bilgisinden yararlanarak dil ekleme işlemini genel listede sunar. QR yönergesi sihirbazda ilgili istekle eklenir. Bkz. [ADR 0714](../../adr/0714-builder-copy-initial-title-from-directive.md) ve [ADR 0715](../../adr/0715-ollama-builder-wizard-context.md).

### 2.2 PII koruması (`ai-pii-guard`)

- `ai.beforeRequest` hook'u: istek içindeki submission değerlerinden `sensitive` alanların ve PII tipli alanların (`email`, `phone`, ülke kimlik numaraları — tip tanımında `pii: true`) değerleri `⟦PII_n⟧` yer tutucularıyla değiştirilir; eşleme istek boyunca bellekte tutulur.
- `ai.afterResponse`: yanıttaki yer tutucular geri yerine konur (sadece sunucu tarafında; istemciye maskesiz veri gitmesi zaten yetki dahilinde).
- `piiPolicy: 'block'`: Hassas değer veya sınıflandırılmamış görsel içeren istek reddedilir (`validation.ai_pii_blocked`).
- `requireLocalForSubmissionData`: `submission.*` ve `data.ask` özelliklerinde `local: false` model seçilmişse istek reddedilir.
- Yerel model zorunluluğu katalogda seçili tam model kimliğinin `local: true` olarak bildirilmesini gerektirir. Sunucu aynı denetimi yedek hedefte de kota ayırmadan önce uygular. Bkz. [ADR 0590](../../adr/0590-submission-ai-local-model-policy.md).
- Builder özellikleri submission verisi içermez (sadece şema), bu yüzden PII korumasından etkilenmez.

- Sunucu korunan yanıt yükünde hassas alanların ve PII bildiren tiplerin yollarını işaretler. Koruyucu yapılandırılmış yükü bu yollar üzerinden işler. Hassas metnin düz yazımını ve önceden serileştirilmiş JSON içindeki kaçışlı yazımını eşleştirir. Ayrım işaretleri ve geri eşleme yalnız istek ömründe kullanılır. Bkz. [ADR 0591](../../adr/0591-response-ai-masking.md) ve [ADR 1634](../../adr/1634-mask-json-escaped-response-text.md).

Maskeleme veya engelleme seçildiğinde sunucu, sağlayıcı çağrısından önce etkin koruyucunun sonucunu doğrular. Sınıflandırılmamış görseller engelleme kipinde reddedilir. Maskeleme kipinde görseller doğrulanmış yerel model gerektirir. Maskeleme eşlemesi yalnız kullanıcıya dönülen tamamlanmış yanıtta kullanılır. Bkz. [ADR 0592](../../adr/0592-response-ai-privacy-boundary.md).

### 2.3 AI araçları ve thread'ler

Eklenti manifestinde bildirdiği AI aracını yalnız kurulum aşamasında kaydeder. Kayıt tam adı, özellik listesi, giriş şeması ve çalıştırıcıyı doğrular. Tenant kataloğu etkin eklentilerin araçlarını sunar. Bkz. [ADR 0584](../../adr/0584-ai-tool-registration.md).

Builder sohbeti taslağı düzenleme yetkisi olan kullanıcıya etkin `builder.chat` araçlarını sunar. Bir yanıt sırasında en çok bir eklenti aracı doğrulanıp çalıştırılır. Araç sonucu modelin devam isteğine eklenir ve form değişiklikleri mevcut öneri onayından geçer. Bkz. [ADR 0588](../../adr/0588-builder-ai-tool-invocation.md).

```ts
interface AiToolDef<Input, Output> {
  name: string                              // 'insert-tr-address' → tam ad 'locale-tr/insert-tr-address'
  description: string
  features: AiFeature[]                     // hangi özelliklerde modele sunulur
  inputSchema: VldSchema<Input>
  run(input: Input, ctx: AiToolContext): Promise<Output>   // builder özelliklerinde Output { ops?: Op[]; note?: string } olabilir
}
```

```sql
core.ai_threads (
  id text PK, tenant_id text NOT NULL, user_id text NOT NULL,
  subject_type text NOT NULL,              -- form | submission | dataset
  subject_id text NOT NULL, feature text NOT NULL,
  revision bigint NOT NULL DEFAULT 1,
  messages jsonb NOT NULL,                 -- [{ role, content, toolCalls?, at }]; en fazla 200 mesaj, eskiler özetlenir
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
)
core.submission_insights (
  id text PK, tenant_id text NOT NULL, submission_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('extract','summary','classification')),
  data jsonb NOT NULL, model text NOT NULL, job_id text NOT NULL,
  response_revision bigint, content_revision bigint, source_file_id text, source_sha256 text,
  applied_at timestamptz, applied_by text, created_at timestamptz NOT NULL DEFAULT now()
)
```

Analiz tablosunda kuruluş RLS’si ve `(tenant_id, submission_id)` yabancı anahtarı bulunur. Kalıcı silme yabancı anahtar üzerinden, anonimleştirme aynı işlemdeki tetikleyiciyle ilgili analizleri kaldırır. Analiz eklenirken yanıt kilitlenir ve anonimleştirilmiş yanıt reddedilir. Arşivleme ve geri alınabilir silme analiz kayıtlarını korur. Bkz. [ADR 0614](../../adr/0614-submission-insight-retention.md).

Sohbet kayıtları kuruluş, kullanıcı ve konuya göre sorgulanır. Revizyon, eşzamanlı yazma denetiminin temelidir. RLS ve uygulama sorgusundaki kapsam birlikte uygulanır. Bkz. [ADR 0589](../../adr/0589-ai-thread-storage.md).

Builder sohbeti kullanıcı ve form için güncel konuşmayı açar. Sunucu geçmişin son altı turunu model bağlamına verir. Bir tur, doğrulanmış terminal olayından önce iki mesajıyla birlikte kaydedilir. Tek seferlik API çağrıları sunucu geçmişi istemeden önceki sözleşmeyle çalışır. Bkz. [ADR 0593](../../adr/0593-persistent-builder-chat.md).

Aynı kullanıcı, aynı formda yeni bir konuşma başlatabilir ve önceki konuşmasına dönebilir. Konuşma seçimi hem okuma hem yeni tur yazımında açıkça belirtilir. Bkz. [ADR 0598](../../adr/0598-builder-conversation-history.md).

Son altı turun öncesinde kalan görüşmeden, yeni soruyla ortak sözcükleri bulunan en çok altı turun kısa alıntıları modele bağlam sağlar. Son altı tur model bağlamında metin olarak kalır. Eski mesajlar kayıtlarında saklanır. Bkz. [ADR 0601](../../adr/0601-builder-history-excerpts.md).

### 2.4 Özellikler

#### a) Kağıttan dijitale (`digitize`)

Girdi: PDF (≤ 20 sayfa), PNG/JPEG/WebP (≤ 10 görüntü) veya DOCX (sadece metin modu; OOXML'den kendi metin çıkarıcımız). PDF ilk olarak yetkili çalışma alanındaki özel kaynak deposuna alınır. Tarama etkinse temiz durumu beklenir. Bkz. [ADR 0642](../../adr/0642-private-digitize-pdf-source.md). PNG, JPEG ve WebP, aynı çalışma alanına ayrı görüntü kaynağı olarak alınır. Bkz. [ADR 0651](../../adr/0651-private-digitize-images.md). Görsel işler birden on sayfaya kadar ayrı dosya kimliğini seçilen sırada işler. Sayfalar durağan, en fazla 8 milyon pikseldir. Görüntü özeti ve kaynak yetkisi model erişiminden önce tekrar doğrulanır. Bkz. [ADR 0652](../../adr/0652-ordered-digitization-image-jobs.md). DOCX yalnız OOXML ana belge metnini, paragrafları ve tablo satırlarını çıkarır. Kaynak arşiv 8 MiB, açılmış ana XML 2 MiB, çıkarılan metin 64 KiB ile sınırlıdır. Belgenin harici kaynakları işlenmez. Durum ve öneri aynı kuyruğu kullanır. Metin, en fazla 8 KiB’lık sıralı bölümler halinde gönderilir. Bölümlerin kutu koordinatı yoktur. Bkz. [ADR 0653](../../adr/0653-docx-digitization-text.md).

Ayrı işçi kurulumunda API, etkin ve güncel Chromium sağlayıcısı için PDF işini mevcut kuyruğa yazabilir. Özel PDF bağlantısı ve raster yetkisi işçidedir. Bkz. [ADR 1595](../../adr/1595-queue-pdf-digitization-from-split-api.md).

1. PDF → `rasterize` (150 dpi). Kaynak 20 sayfayı aşarsa raster oluşmaz. Yalnız uzun kenarı 2000 pikseli aşan sayfalar orantılı küçültülür. Bkz. [ADR 0637](../../adr/0637-digitize-pdf-rasterization-limits.md).
2. Sayfa başına vision çağrısı; `responseFormat` JSON Schema (`toJSONSchema(PageExtraction)`):
   ```ts
   interface PageExtraction {
     title?: string
     sections: Array<{
       title?: string
       items: Array<{
         label: string; hint?: string
         inferredType: 'text' | 'textarea' | 'number' | 'date' | 'email' | 'phone' | 'select' | 'radio' | 'checkboxes' | 'checkbox' | 'signature' | 'file' | 'address' | 'id-number' | 'money' | 'table'
         options?: string[]; required?: boolean
         tableColumns?: string[]                    // inferredType 'table' ise
         bbox?: { x: number; y: number; w: number; h: number }   // 0-1 arası normalize, sayfa koordinatı
         boxes?: number                              // kutucuklu alan ise kutu sayısı
       }>
     }>
   }
   ```
3. Sayfalar birleştirilir (sayfa sınırında bölünen tablolar birleştirilir), `inferredType` tenant'ın tip kataloğuna eşlenir (`id-number` → etkin ülke paketlerindeki kimlik tipleri; birden fazlaysa tenant'ın varsayılan ülkesi), `table` → `display: 'table'` repeat.
4. `builder.generate` döngüsüne "bu çıkarımdan form üret" girdisi olarak verilir → önerilen transaction. Etkin tip planı ve kaynak kökenleri korunur. Boş çıkarım bir form önerisi başlatmaz. Bkz. [ADR 0640](../../adr/0640-digitize-builder-proposal.md).
5. Kaynak PDF ise kullanıcıya "Bu PDF'i baskı şablonu olarak da kullan" seçeneği: `bbox`'lardan `OverlayTemplate.placements` taslağı üretilir (data key eşlemesiyle), Faz 4 yerleşim editöründe açılır.

İş asenkron; ilerleme sayfa sayfa SSE ile gösterilir. Yeni form penceresi PDF, DOCX veya taranmış görüntü seçimini, taramayı, sayfa ilerlemesini ve önizlemeyi gösterir. Görüntüler yüklenmeden önce klavye veya dokunmayla sıralanabilir. Bkz. [ADR 0644](../../adr/0644-digitization-form-creation.md). Hazırlanmış her görüntü ayrı sürümlü isteğe gider. Geçersiz sayfa en çok bir kez yeniden istenir. Görsel model kutuları dört 0–1.000 koordinatıyla bildirir ve sunucu bunları sayfa oranına çevirir. Bkz. [ADR 0646](../../adr/0646-vision-page-geometry.md). İş, kabul edilen sayfaların sırasını korur. Bkz. [ADR 0639](../../adr/0639-digitize-page-model-runner.md).

Sayfa çıkarımı yalnız tanımlı alan tiplerini kabul eder. Kutu genişliği ve yüksekliği pozitiftir; kutu normalleştirilmiş sayfanın içinde kalır. Bölünmüş bir tablo yalnız bitişik sayfaların sınırındaki iki parça aynı tablo etiketini ve aynı sırada boş olmayan sütun başlıklarını taşıyorsa birleştirilir. İki parça farklı açık bölüm başlıkları taşıyorsa ayrı kalır. Çıkarım, eşleşen her kaynak sayfayı ve varsa kutusunu yerleşim için saklar. Bkz. [ADR 0616](../../adr/0616-digitize-page-extractions.md).

Etkin alan katkılarındaki dijitalleştirme üstverisi çıkarılan tipe uygun alan ve sürümü belirler. Birden çok bölgesel adayda kuruluş yerel ayarının açık bölgesi kullanılır. Alanın seçenekleri, sütunları ve kutu kökenleri korunur. Basit alan düz metne düşebilir ve kimlik alanı hassas kalır. Eksik tablo sütunları veya etkin tekrar katkısı açık inceleme bilgisi verir. Bkz. [ADR 0635](../../adr/0635-digitize-active-field-types.md).

#### b) Doğal dilde kural (`builder.rule`)

Kural editöründe "Tarif et" alanı: metin + seçili node bağlamı + `describeForm` → model `{ expression, explanation }` döner → `parse` + `analyzeForm` ile doğrulanır (hata varsa `toRetryMessage` benzeri geri bildirimle en fazla 2 tekrar) → kullanıcıya hem ifade hem **ifadeden geri üretilmiş** açıklama gösterilir (`explainExpression(ast, schema, locale)` — deterministik, AI'sız, kural tabanlı metinleştirme). Kullanıcı onaylayınca `node.set logic.*` op'u.

Görsel düzenleyicinin desteklediği koşullar ve bunların mantıksal grupları Türkçe veya İngilizce açıklanır. Düz alan anahtarları kök kapsamdaki alan etiketine çözülür. Etiket seçili arayüz dilinde yoksa formun varsayılan diline, ardından veri anahtarına dönülür. Aynı etiketle gösterilen alanlarda veri anahtarı da yazılır. Karşılaştırılan metin aynen korunur, mantıksal grupların ve olumsuzlamaların sınırları görünür. Görsel düzenleyici tamamlanan taslağı, ifade sekmesi ise sözdizimi geçerli taslağı açıklar. Desteklenmeyen ifadelerde açıklama bulunmadığı belirtilir; mevcut doğrulama ve kayıt akışı geçerlidir. Açıklayıcı sunucu ve düzenleyici tarafından kullanılabilen ayrı bir engine girişidir. Bkz. [ADR 0608](../../adr/0608-deterministic-rule-explanations.md). Tek bir alanı sabit seçenek listesiyle karşılaştıran `in` ve `not in` koşulları açıklanır. Görsel düzenleyici bunları eşdeğer eşitlik grubu olarak açar. Bkz. [ADR 0658](../../adr/0658-scalar-rule-membership.md).

Kural isteminin ikinci sürümü seçili ayarın hangi durumda doğru olacağını, sayısal sınırların dahil olup olmadığını ve boş değer ile açıkça yanlış değer arasındaki ayrımı WFX örnekleriyle belirtir. Bkz. [ADR 0662](../../adr/0662-precise-builder-rule-prompt.md).

İfade önerisi için istemci kaydedilen taslak revizyonunu, kök kapsamdaki alanı ve düzenlenen mantık ayarını gönderir. Sunucu aynı kuruluşta `ai:use` ile çalışma alanında `forms:edit` ister. İstek başında ve sonuç dönmeden önce taslak revizyonu doğrulanır. Modelin açıklaması istemciye aktarılmaz. Yalnız yeniden açıklanabilen, etkin alan kataloğuyla tip ve bağımlılık denetiminden geçen görünürlük, zorunluluk, etkinlik ve salt okunurluk koşulları yanıtlanır. Bu uç taslağa yazmaz. Bkz. [ADR 0611](../../adr/0611-ai-field-rule-proposals.md).

Düzenleyicide düzenlenebilen her kök alan koşulu için doğal dil iletişim kutusu açılabilir. İletişim kutusu alanı ve ayarı adlandırır, açıklamayı WFX kaynağıyla birlikte gösterir ve ayrı bir onayla tek değişiklik önerir. Üretim iptal edilebilir. Onaya kadar değişen taslak için yeni öneri alınması gerekir. Sunucu kaydı tamamlanınca panel kapanır ve normal geri alma geçmişi güncellenir. Bkz. [ADR 0615](../../adr/0615-builder-rule-review.md).

#### c) Öneri linter'ı (`builder.lint`)

- Kural tabanlı (AI'sız, her zaman açık) lint'ler `builderLints` registry'sinde: etiketsiz alan, 30+ alanlı tek sayfa, PII toplayan formda KVKK/GDPR onayı yok, `round`suz para hesabı, `required` ama `visible` koşulu her zaman false, seçeneği tek olan select, tekrar eden etiketler.
- `core-lints` MVP denetimleri yalnız sayfa ağacında bulunan alanları tarar. Boş etiket ve tekrar eden etiketlerde etkin formun varsayılan etiketi kullanılır. Aynı sayfadaki etiketler çevre boşluğu, yinelenen boşluk, Unicode normalizasyonu ve varsayılan dilde büyük/küçük harf farkı giderilerek karşılaştırılır. Gizli veri alanları etiket ve sayfa uzunluğu denetimine girmez. Sayfada en çok 30 görünür türde alan önerilir; repeat şablonundaki her alan bir kez sayılır. Sabit görünürlük ve zorunluluk yalnız WFX boolean sabitlerinden saptanır. Başka değere izin vermeyen, dinamik kaynağı veya seçeneği süzen ifadesi bulunmayan tek seçenekli standart select için öneri üretilir. Bunlar öneri olarak kalır ve yayımlama doğrulamasını etkilemez. Bkz. [ADR 0609](../../adr/0609-core-builder-lint-rules.md).
- Form editöründeki Öneriler iletişim kutusu, etkin kuruluşa ait `builderLints` katkılarını gerektiğinde yükler ve açık taslağı tarayıcıda inceler. Yeni ve demo kuruluşlarda paketli `core-lints` varsayılan olarak etkinleştirilir. Kullanıcı bir önerinin alanına veya sayfasına gidebilir ve yerel taslak değiştikçe sonuç güncellenir. Eklenti yükleme hatası editörü etkilemez ve yeniden denenebilir. AI erişim izni gerekmez. Bkz. [ADR 0612](../../adr/0612-live-structural-builder-suggestions.md).
- Gizlilik önerisi, sayfa ağacında etkin kalabilen hassas veya katalogda PII olarak işaretli alanları tarar. Formda gösterilebilen ve varsayılan dilde metni olan onay kutusu bulunmazsa ilk hassas alana yönlendirir. Para hesaplama önerisi yalnız para alanındaki veya para gösterimli hesaplanan alandaki geçerli WFX çarpma ve bölmelerini tarar. WFX `round` ve para birimi hassasiyetini uygulayan `money` çağrıları korur. Bkz. [ADR 0617](../../adr/0617-privacy-and-money-builder-suggestions.md).
- AI incelemesi (isteğe bağlı düğme): model, formu kategori bazlı öneriler listesi olarak döner: `{ id, category: 'validation' | 'clarity' | 'privacy' | 'accessibility' | 'structure', severity, message, ops?: Op[] }`. Op içeren öneriler hayalet olarak gösterilir ve tek tek uygulanır. İnceleme en çok 20 öneri döndürür ve kaydedilmiş revizyonu kullanır. Düzenlenebilir öneriler etkin form dilinde yalnız etiketi veya açıklamayı değiştirebilir. WFX interpolasyonları ve bağlantı hedefleri aynı kalır. İzinler ve revizyon yanıt öncesinde tekrar denetlenir. Bkz. [ADR 0633](../../adr/0633-builder-ai-review-proposals.md). Öneriler iletişim kutusunda inceleme açık eylemle başlar. Uygulanabilir satır eski ve önerilen metni gösterir. Onay tek işlem kaydeder, açık taslağın revizyonu değişirse yeni inceleme gerekir. Pencereyi kapatmak devam eden isteği iptal eder. Bkz. [ADR 0634](../../adr/0634-builder-ai-review-control.md).

#### d) Çeviri (`builder.translate`)

- Hedef diller seçilir. Çevrilebilir `Text` değerleri her dil için en çok 20 metin içeren gruplarla modele gönderilir.
- Korunacaklar: `{{ ... }}` interpolasyonları, markdown link hedefleri, tenant sözlüğü (`tenants.settings.ai.glossary: Array<{ source, target, locale }>`).
- Kuruluş AI ayarlarında yöneticiler hedef dil, kaynak terim ve tercih edilen çeviri girer. Dil ve kaynak terim çifti başına tek karşılık bulunur. Model veya sağlayıcı değiştirildiğinde sözlük korunur. İstem yalnız çevrilen kaynakta bulunan ve hedef dile ait terimleri alır. Bkz. [ADR 0625](../../adr/0625-tenant-translation-glossary.md).
- Doğrulama: her çeviride interpolasyon sayısı ve içeriği kaynağınkiyle aynı olmalı; değilse o metin tekrar istenir.
- AI çevirisi doğrulanırken `parseInterpolation` ile ayrılan ifade kaynaklarının ve doğrudan `[metin](hedef)` bağlantı hedeflerinin değerleri ve tekrar sayıları karşılaştırılır. Çeviri sözcük sırasını ve bağlantının görünen metnini değiştirebilir. Hedefin yolu, parametreleri ve parçası aynen kalır. İki hata türü ayrı yeniden deneme bilgisi verir. Bkz. [ADR 0613](../../adr/0613-preserve-translation-tokens.md).
- Dinamik bağlantı hedefindeki WFX bölümü bağlantı taramasından önce ayrıştırılır. İfadenin çevresindeki boşluk farkı serbesttir. Hedefin ifade dışındaki yolu, parametreleri ve parçası aynen kalır. Bkz. [ADR 0627](../../adr/0627-interpolated-link-targets.md).
- Ortak metin taraması varsayılan dildeki dolu metinleri seçer. Şema metinleri yerelleştirme denetiminin ortak yollarından gelir. Eklenti özellikleri yalnız etkin tip ve sürüm kataloğunda yerelleştirilmiş metin veya statik seçenek olarak tanımlandığında eklenir. Seçenek etiketleri ve açıklamaları çevrilebilir; değer, medya, veri kaynağı ve WFX kuralı yerinde kalır. İstek kimlikleri yol dizisinden türetilir. Mevcut hedef çeviriler incelemede karşılaştırma için saklanır. Bkz. [ADR 0618](../../adr/0618-builder-translation-sources.md).
- Model çözümleyicisi bir dil için en çok 20 metni geçici sayısal kimlikleriyle gönderir. UTF-8 sınırını aşan gruplar küçültülür. Yalnız eksik, çakışan veya koruma denetiminden geçmeyen metinler yeniden istenir. Her grupta en çok üç tamamlanmış deneme yapılır. Hedef dile ait sözlük terimi kaynakta tam bir sözcük veya sözcük dizisi olarak geçiyorsa hedefte aynen bulunur. İş taslağa yazmaz ve başarısız grupta kısmi öneri dönmez. Bkz. [ADR 0619](../../adr/0619-builder-translation-model-batches.md). Küçük grup sınırı için bkz. [ADR 0668](../../adr/0668-small-ai-translation-batches.md).
- Çıktı: `node.set ['label', locale]` vb. op'lardan oluşan tek transaction, inceleme ekranıyla (yan yana tablo).
- İnceleme seçimi kayıtlı taslaktan türetilen metin kimliği ve etkin hedef dille bağlanır. Kaynak koruması uygulamadan önce yeniden çalışır. Bir metin grubundaki güncellemeler tek mevcut taslak işlemi altında birleşir. İfade, seçenek değeri, medya ve seçilmeyen diller saklanır. İşlem sayısı taslak protokolü sınırını aşarsa seçim küçültülür. Bkz. [ADR 0622](../../adr/0622-builder-translation-edit-operations.md).
- Çeviri önerisi ucu kaydedilmiş revizyonu ve etkin hedef dilleri alır. İsteğe bağlı metin seçimi aynı taslaktan yeniden çözülür. Yetki ve revizyon her hedef dil başlamadan ve sonuç dönmeden önce denetlenir. Sunucu yalnız doğrulanmış metinleri döndürür ve taslağa yazmaz. Bkz. [ADR 0623](../../adr/0623-builder-translation-proposal-route.md).
- Form ayarlarının Çeviriler sekmesinde yetkili kullanıcı AI çevirisini açabilir. Etkin sayfa veya tüm form, hedef diller ve yalnız eksik metinler seçilebilir. İnceleme her satırda kaynak ve düzenlenebilir öneriyi gösterir. Geçersiz koruma veya değişen revizyon uygulamayı kapatır. Seçilen satırlar tek AI düzenlemesiyle kaydedilir. Bkz. [ADR 0624](../../adr/0624-builder-translation-review.md).

#### e) PDF şablonu üretimi (`template.generate`)

Form + talimat ("antetli, resmi yazı biçiminde, sağ üstte tarih ve sayı") → `DesignedTemplate` JSON (vld şemasından JSON Schema ile) → doğrulama → tasarımcıda önizleme ile açılır.

Öneri sunucusu etkin PDF tasarımcısının gerçek VLD şemasını ve bundan üretilen JSON Schema’yı kullanır. Sağlayıcı çıktısı yeniden VLD ile ayrıştırılır ve şablonun varlık planı okunur. Model yalnız kayıtlı form şeması ve talimatı görür. Kullanılabilir bir gövde gerekir. Keyfi yükleme kimliği yerine vitrin logosu ve form alanı bağlamı kullanılır. Üç geçersiz yanıt öneriyi durdurur. Bkz. [ADR 0628](../../adr/0628-ai-pdf-layout-proposal.md). Yerleşik tasarımcı serbest biçimli eklenti bloklarını içermeyen bir VLD üretim şeması bildirir. Model yanıtı bu şema, tam yerleşim şeması ve varlık planından birlikte geçer. Bkz. [ADR 0632](../../adr/0632-pdf-layout-ai-schema.md). Yerleşik öneri istemi kompakt bir örnek kullanır. Deneme başına çıktı bütçesi 900 tokendir. Bkz. [ADR 0636](../../adr/0636-compact-pdf-generation.md). Öneri şeması metinler için seçili dilin anahtarını ve ayrı bir dolu açılış başlığını ister. Tasarım katkısı başlığı gövdeye yerleştirir. PDF değerlendirmesi çıktı metnini okur. Bkz. [ADR 0638](../../adr/0638-pdf-generation-localized-opening.md). Beşinci istem tasarımın düz metin başlığı, sayfa biçimi, bölümleri ve mevcut alanlarını alır. Tasarım katkısı bunları başlangıç düzeninden gerçek şablona dönüştürür. Boş bölüm yeni sayfa açmaz. Bkz. [ADR 0641](../../adr/0641-pdf-design-outline.md).

PDF tasarımcısı kayıtlı form revizyonu ve seçili belge diliyle öneri alabilir. Kullanıcı kuruluşta AI kullanabilmeli ve çalışma alanında formu okuyup belge yönetebilmelidir. Yanıt öncesinde revizyon, izin ve tasarımcı katkısının güncelliği yeniden denetlenir. Bkz. [ADR 0629](../../adr/0629-form-pdf-template-ai-route.md).

Yetkili kullanıcı PDF tasarımcısında talimat girer ve öneriyi ayrı bir eylemle yeni yerel taslakta açar. Pencere kapanınca üretim iptal edilir. Başka yayımlanmamış düzenlemeler açıksa kullanıcı önce değişim uyarısını onaylar. Yeni taslak normal baskı önizlemesiyle açılır ve yalnız mevcut yayımlama eylemiyle kaydedilir. Bkz. [ADR 0630](../../adr/0630-pdf-designer-ai-review.md).

#### f) Submission AI (`submission.extract|summarize|classify`)

Form başına `settings.ai` yapılandırması (şemaya eklenir, `04 §4`):

```ts
interface FormAiSettings {
  extract?: Array<{ name: string; sourceFileKey: DataKey; targets: Array<{ key: DataKey; instruction?: string }>; autoRun: boolean; autoApply: boolean }>
  summarize?: { sources: DataKey[]; documentSources?: DataKey[]; autoRun: boolean; maxWords: number }
  classify?: { labels: Array<{ key: string; description: string }>; sources: DataKey[]; autoRun: boolean; applyAsTag: boolean }
}
```

- `autoRun`: `submission.created` olayında iş kuyruğa; değilse inbox'ta düğme. Özet ve sınıflandırma işlerinde yalnız kimlikler, tür ve yanıt revizyonu taşınır. Sonuç aynı revizyona bağlı, gerçek model makbuzuyla saklanır. Bkz. [ADR 0716](../../adr/0716-automatic-submission-text-analysis.md).
- **Extract:** kaynak dosya (PDF/görüntü) vision ile işlenir, hedef alanların tip `valueSchema`'sına uyan değerler çıkarılır; sonuç `submission_insights`; `autoApply: false` ise inbox'ta "öneriyi uygula" (admin düzenlemesi olarak kaydedilir, P3-T09 akışı). Otomatik planda her temiz ek ayrı incelenir. Gönderimden sonra taraması tamamlanan dosyalar da özgün yayınla sıraya alınır. Bkz. [ADR 0718](../../adr/0718-automatic-private-document-extraction.md). Otomatik uygulama yalnız doğrulamadan geçen boş ve kilitsiz hedefleri doldurur. Bkz. [ADR 0722](../../adr/0722-apply-automatic-document-suggestions.md).
- **Summarize:** uzun metin cevapları + (varsa) dosya metinleri → `maxWords` özet; inbox detayında gösterilir. Seçilen özel dosya alanlarında yalnız doğrulanmış UTF-8 metin ve DOCX, doğrulanmış yerel modele verilir. Bkz. [ADR 0724](../../adr/0724-local-summary-private-document-text.md).
- **Classify:** tek etiket + güven puanı; `applyAsTag` ise etiket eklenir; Faz 6'da workflow koşullarında `$submission.ai.classification` olarak kullanılabilir. Otomatik etiket, özet ve belge analizinin aynı içerik revizyonunda kullanılmasını engellemez. Yanıt değerleri değişirse önceki içerik sonuçları kullanılmaz. Bkz. [ADR 0720](../../adr/0720-analysis-content-revision-and-tags.md).
- PII koruması (§2.2) bu özelliklerde zorunlu olarak devrededir. Yanıt analizi sunucuda koruma gerektiren kapsamla çalışır. `block` aynen uygulanır. Eski ayar `off` veya eksikse maskeleme kullanılır. Görüntü içeren analiz bu kipte yerel model ister. Bkz. [ADR 0661](../../adr/0661-submission-analysis-required-privacy.md).

Özet ve sınıflandırma için metin çözümleyici bağlı yayındaki yapılandırılmış kök alanları etkin alan tipleriyle eşleştirir. Dolu metin değerleri yalnız korumalı yanıt yükünde iletilir. Hassas veya alan tipi PII bildiren her değer bu yükte işaretlenir. Yanıt verisi 32 KiB ve yapılandırılmış model çıktısı 16 KiB ile sınırlıdır. Özet belirlenen azami kelime sayısını aşamaz. Sınıflandırma tek bir kayıtlı etiket anahtarı ve 0–1 güven puanı döndürür. Bkz. [ADR 0659](../../adr/0659-submission-text-analysis.md).

Belge çıkarımına yalnız hazırlanmış görseller verilir, her sayfa gizlilik denetiminden geçen ayrı model isteğidir. Ayardaki hedef anahtarları yayın ve katalog üstünden çözülür. İlk dilimde VLD şemasından geçen metin, sayı veya boolean önerilir. İki sayfa uyuşmazsa o hedef yeniden yazılmaz ve öneri dışında kalır. Bkz. [ADR 0660](../../adr/0660-submission-document-scalar-extraction.md). Kaynak olarak yalnız seçilen alanın aynı yanıt revizyonuna ait, taramayı geçmiş özel eki açılır. Depodaki dosya özeti raster veya görüntü hazırlığından önce doğrulanır. Bkz. [ADR 0665](../../adr/0665-private-submission-extraction-source.md).

Özet ve sınıflandırma Form ayarları içinden seçilir. Ayar kaydedildiğinde taslağa yazılır ve yayınla yeni yanıtlara uygulanır. Bkz. [ADR 0663](../../adr/0663-form-response-analysis-settings.md). Aynı yüzeyde belge çıkarımı için kaynak, hedef ve kullanıcı onaylı otomasyon seçilir. Bkz. [ADR 0667](../../adr/0667-form-document-extraction-settings.md). Yanıt analizi ayarlarının içerik alanı kayar ve kaydetme işlemi görünür kalır. Bkz. [ADR 0675](../../adr/0675-response-analysis-visible-actions.md).

Manuel analiz özgün yayına ve yanıt revizyonuna bağlıdır. Model ve raster aşamalarından önce ve yanıt dönmeden önce güncel erişim denetlenir. Bkz. [ADR 0669](../../adr/0669-reviewed-submission-analysis-scope.md). Manuel önizleme doğrulanmış sonucu tek HTTP yanıtında verir. Bkz. [ADR 0670](../../adr/0670-manual-submission-analysis-preview.md). Yanıt ayrıntısının Analiz sekmesi sonuçları geçici önizleme olarak gösterir. Bkz. [ADR 0671](../../adr/0671-inbox-response-analysis-panel.md). Analiz sekmesi eski revizyonda yenileme, model hatasında yeniden deneme ve kota ya da veri hatasında ilgili açıklamayı gösterir. Bkz. [ADR 0677](../../adr/0677-analysis-preview-error-recovery.md). Düzenleme yetkisi olan kullanıcı geçici belge önerisini aynı revizyonun normal düzenleyicisinde inceleyebilir. Yazma yalnız düzenleyicinin Kaydet işlemiyle gerçekleşir. Bkz. [ADR 0679](../../adr/0679-review-temporary-extraction-in-response-editor.md).

#### g) Veriye soru sorma (`data.ask`)

```ts
interface AggregateQuery {
  filter?: Cond                                       // Faz 3 sorgu dili
  groupBy?: Array<{ field: QueryField; bucket?: 'day' | 'week' | 'month' | 'year' }>
  metrics: Array<{ op: 'count' | 'sum' | 'avg' | 'min' | 'max' | 'countDistinct'; field?: QueryField; as: string }>
  sort?: Array<{ by: string; dir: 'asc' | 'desc' }>
  limit?: number                                      // ≤ 100
}
```

Toplama sözleşmesi Faz 3 alan ve filtre adlarını kullanır. En çok iki farklı boyut, en çok sekiz metrik ve 1–100 satır ister. Metrik takma adları benzersizdir. Sıralama yalnız sonuçtaki boyut ve metrik adlarını kullanır. `count` alan olmadan satırları sayar. Bkz. [ADR 0600](../../adr/0600-aggregate-query-contract.md).

1. Soru + form alan kataloğu (key, etiket, tip, seçenekler — **değer yok**) → model `{ query: AggregateQuery, chart: 'bar' | 'line' | 'pie' | 'table', title }`.
2. vld doğrulaması + Faz 3 derleyicisinin toplama uzantısıyla SQL; `statement_timeout` 5 sn.
3. Sonuç tablosu (sadece toplu sayılar ve grup etiketleri) modele ikinci çağrıda verilir → kısa yanıt metni.
4. Ham yanıt satırları modele **asla** gönderilmez. 1–2 kayıt içeren grupların etiketleri ve değerleri sonuçtan çıkarılır ve yalnız `suppressed` işareti gösterilir. Alan kullanan metrikte üçten az katkı varsa hücre `null` olur. Bu sürümde eşik her kuruluşta uygulanır. Bkz. [ADR 0602](../../adr/0602-aggregate-disclosure-rules.md).
5. Yanıtlar ekranında yetkili kullanıcı soru iletişim kutusunu açar. Türkçe ve İngilizce örnek sorular düzenlenebilir. Model açıklamasıyla birlikte maskeli tablo ve uygun grafik görünür. Tablo her zaman klavyeyle erişilebilir. Sonucu panoya widget olarak ekleme Faz 8'de yapılır. Bkz. [ADR 0604](../../adr/0604-inbox-aggregate-results.md).

- Sorgu planına isteğin UTC takvim yılı ve günü eklenir. Yıl belirtilmeyen ay veya çeyrek bu yıl içinde değerlendirilir. Belirli bir dönem filtre, dönem başına istenen sonuç gruptur. Yanıt sayısı ölçüsü alan kullanmaz. İstem örnekleri bu ayrımı ve kategori iç değerlerini gösterir. Bkz. [ADR 0621](../../adr/0621-aggregate-calendar-planning.md). Üçüncü istemde güvenli alan kataloğu sayısal ölçü ve gruplama rollerini açıkça bildirir. Bkz. [ADR 0681](../../adr/0681-aggregate-operand-planning.md). Tamamlanmış ilk model yanıtı plan şemasına uymuyorsa güncel yetki ve yayın yeniden denetlenir. Bir sonraki istek yalnız şema düzeltme açıklaması ve önceki güvenli bağlamı alır. Bkz. [ADR 0656](../../adr/0656-aggregate-plan-schema-retry.md).
- İlk plan yalnız güncel katalog alanlarını kullanıyor ve derleyici alan ile işlem veya değer uyumsuzluğu bildiriyorsa aynı tek düzeltme hakkı kullanılabilir. Katalog dışı alanlar hata olarak döner. Düzeltme istemine sabit tür yönergesi ve önceki güvenli bağlam girer. Bkz. [ADR 0687](../../adr/0687-aggregate-catalog-operand-retry.md).
- Modelin plan çıktı şeması güncel katalogdaki alan adlarıyla sınırlanır. Sayısal ölçüler sayısal alan seçer. Kategori boyutunda zaman kovası bulunmaz ve tarih boyutunda kova gerekir. Ortak sorgu doğrulaması ve derleyici dönen planı bağımsız olarak denetler. Bkz. [ADR 0689](../../adr/0689-aggregate-catalog-decoding-schema.md).
- Beşinci istem tek sonuç ile kırılımı ayrı çıktı biçimleriyle ister. Ay, çeyrek veya yıl ayrı bir dönem olarak dönebilir. Sunucu dönemden gönderim zamanı için UTC sınırları üretir. Aynı planda dönem ve ayrı gönderim zamanı filtresi kullanılamaz. Bkz. [ADR 0690](../../adr/0690-aggregate-summary-and-period.md).
- Altıncı istem ölçüyü işlem adıyla, dönemi ayrı takvim alanıyla ister. Bir takvim dönemi seçildiğinde modelin filtre şemasında gönderim zamanı yer almaz. Gönderim zamanı kırılımları ve takvim dışı filtreler desteklenir. Bkz. [ADR 0694](../../adr/0694-model-aggregate-operator-and-calendar-filters.md).
- Açık kırılım ve boş alan soruları ile yayındaki durum adı anıldığında, aynı model planı daha ayrıntılı örnekler alır. Tek istatistikler kısa istemi kullanır. Bkz. [ADR 0696](../../adr/0696-aggregate-plan-guidance-selection.md).

### 2.5 Kota, maliyet, BYOK

- Ölçüm: her çağrının `ai_usage` kaydı; `usage_counters` aylık `ai_tokens` ve `ai_cost_micros`.
- `ai_cost_micros` sayacı kapanan ve fiyatı bilinen makbuzlarla aynı PostgreSQL işlemi içinde güncellenir. Geçiş, önceki makbuzlardan aynı aylık toplamları kurar. Bkz. [ADR 0597](../../adr/0597-monthly-ai-cost-counters.md).
- Kota denetimi çağrıdan önce (tahmini token: prompt token sayısı + `maxOutputTokens`) ve sonra (gerçek).
- Fiyat tablosu: platform admin'in yönettiği JSON; opsiyonel olarak bir model kataloğu URL'sinden (ör. models.wrongstack.com) senkronize edilir.
- Panolar: tenant için özellik/model/gün kırılımlı kullanım; platform için tenant kırılımı.
- Kuruluş kullanım raporu seçilen UTC ayında kapanan sağlayıcı denemelerini özellik, model veya UTC gününe göre gruplar. Raporlanan token ve bilinen maliyet kayıtlarının kapsamı gösterilir. Rapor mevcut aylık kota sayacından ayrı okunur. Bkz. [ADR 0594](../../adr/0594-tenant-ai-usage-report.md).
- Platform kullanım raporu aynı ölçüleri kuruluşlara göre gruplar. Kimliği doğrulanmış platform yöneticisi seçilen ayın toplamını ve sayfalı kuruluş satırlarını görür. Bkz. [ADR 0596](../../adr/0596-platform-ai-usage-report.md).
- BYOK: tenant kendi sağlayıcı anahtarını girerse maliyet raporlanır ama planın `byokUnlimited` ayarına göre kotaya sayılmaz.
- Kotadan muafiyet gerçek sağlayıcı denemesinin kuruluş için şifreli saklanan anahtarı kullanmasına ve planın muafiyeti açmasına bağlıdır. Muafiyet rezervasyonla birlikte saklanır. Bkz. [ADR 0595](../../adr/0595-ai-byok-quota.md).

### 2.6 Prompt yönetimi ve eval

Kaydedilmiş yanıtlarla dijitalleştirme, kural ve çeviri koşuları PostgreSQL CI işinde üç dakika içinde çalışır. JSON ve Markdown raporları ayrı CI çıktısı olarak saklanır. Yanıt sınıflandırma ve alan çıkarımı kayıtlı koşuları kendi üç dakikalık adımında çalışır. İki rapor biçimi de saklanır.

- Prompt'lar `apps/server/src/services/ai/prompts/<feature>/<version>.md` (ön madde: `id`, `version`, `model hints`); sunucu bunları sürüm ve kimlik denetimli yükleyiciden alır. Deneme kaydı `ai_jobs.prompt_id` ve `ai_jobs.prompt_version` alanlarını taşır.
- Builder üretim, düzenleme ve sohbet istemlerinin ilk sürümü paket içinde taşınır. Sunucu özellik kimliğini ve sürümü yüklemeden önce doğrular. Bkz. [ADR 0587](../../adr/0587-versioned-builder-prompts.md).
- `tooling/ai-evals/`: özellik başına veri seti (JSON), koşucu (`pnpm ai-eval --feature digitize --model openai:gpt-x`), metrikler, Markdown + JSON rapor. Kayıtlı yanıtlar (fixture) ile CI'da deterministik regresyon; gerçek model koşuları elle veya gece işi olarak.

- `pnpm ai-eval --feature builder.translate` 300 sentetik form metnini Türkçe, Almanca ve Fransızca için kayıtlı yanıtlarla tam çeviri doğrulamasından geçirir. JSON ve Markdown çıktıları ifade ve bağlantı korunumu ile uzunluk uyarılarını sayar. Çeviri uzunluğu Unicode karakter sayısı ile kaynak metnin yarısından kısa veya bir buçuk katından uzunsa bilgi verir. Bkz. [ADR 0626](../../adr/0626-recorded-translation-evaluation.md). Aynı veriyle `--model ollama:<model>` referans ölçümünü başlatır. Bkz. [ADR 0655](../../adr/0655-translation-reference-evaluation.md).
- `pnpm ai-eval --feature builder.generate` Faz 2'nin 30 kayıtlı form oluşturma vakasını aynı değerlendirme akışında çalıştırır. JSON ve Markdown çıktıları aynı hedef dizine yazılır. Bkz. [ADR 0586](../../adr/0586-recorded-ai-eval-command.md).
- `pnpm ai-eval --feature data.ask` geliştirme PostgreSQL servisi açıkken 60 sentetik vakayı kayıtlı sağlayıcıyla çalıştırır. GitHub CI, bu koşuyu ikinci PostgreSQL parçasında çalıştırır ve JSON ile Markdown raporlarını yükler. Bkz. [ADR 0606](../../adr/0606-data-ask-evaluation.md).
- Kayıtlı ve yerel referans koşularında her sentetik soru kendi PostgreSQL katalog sayacını kullanır. Bir sorunun plan ve açıklama çağrıları bu sayacı paylaşır. Üretimde katalog sınırı kuruluş, API ve işçi süreçleri arasında ortaktır. Bkz. [ADR 1507](../../adr/1507-isolate-catalog-counters-in-aggregate-evaluations.md).
- `pnpm ai-eval --feature data.ask --model ollama:<model>` aynı 60 soruyu gerçek yerel modelle ölçer. Yalnız `127.0.0.1:11434` ve bulut özelliği kapalı Ollama ile çalışır (`OLLAMA_NO_CLOUD=1`, `WRONGFORM_OLLAMA_CLOUD_DISABLED=true`). Katalogdaki model özeti koşu başında ve sonunda eşleşir. Karşılaştırma boyutları, hücreleri ve gizlilik bayrağını ölçer. Başlık, metrik takma adı ve satır sırası eşleşmeyi değiştirmez. Rapor doğruluğu ve sağlayıcı sınırındaki sentetik işaret sayısını birlikte verir. Eşik sağlanmadığında iki rapor üretilir ve komut başarısız döner. CI kayıtlı değerlendirmeyi sürdürür. Bkz. [ADR 0610](../../adr/0610-local-aggregate-reference-evaluation.md). Aynı yerel ölçümde `--resume` tamamlanan HTTP vakalarını gizlilik bulgularıyla birlikte korur. Bkz. [ADR 0676](../../adr/0676-resumable-aggregate-evaluation.md). Başarılı HTTP yanıtında tablo farkının türü değerler olmadan raporlanır. Bkz. [ADR 0684](../../adr/0684-aggregate-evaluation-differences.md).
- `pnpm ai-eval --feature submission.classify` 200 sentetik yanıtı beş kategori için üretim sınıflandırmasından geçirir. `--model ollama:<model>` paketli gizlilik korumasıyla yerel ölçüm yapar. Sonuçta metin yerine vaka kimliği ve eşleşme bulunur. Bkz. [ADR 0664](../../adr/0664-submission-classification-evaluation.md).
- Yerel `builder.rule` ve `submission.classify` ölçümlerinde aynı model ve rapor yolu ile `--resume` kullanılabilir. Tamamlanmış vakaların puanı korunur. Eksik ve sağlayıcı hatalı vakalar yeniden çağrılır. Bkz. [ADR 0673](../../adr/0673-reference-eval-checkpoints.md).
- `pnpm ai-eval --feature submission.extract` 40 doldurulmuş belgeyi sentetik PDF ve taramalarla ölçer. Her belge için üç hedefin doğruluğu sayılır ve model çıktısının içeriği yerine vaka kimliği raporlanır. Bkz. [ADR 0666](../../adr/0666-submission-extraction-evaluation.md). Yerel belge çıkarımı ve çeviri referans koşuları aynı rapor yolu ile `--resume` destekler. Bkz. [ADR 0674](../../adr/0674-resumable-document-and-translation-evals.md).
- CI, kayıtlı değerlendirmenin JSON ve Markdown çıktılarını birlikte yükler ve kayıtlı koşunun başarısını genel doğrulamaya dahil eder. Referans sağlayıcı değerlendirmesi elle çalıştırılır. Bkz. [ADR 0599](../../adr/0599-recorded-ai-eval-ci.md).

Form oluşturma referans koşusu kaydedilmiş `builder.generate` hedefini ölçer. Başlangıç ve bitişte aynı etkin hedef gerekir. Etkin yedek hedefi olan kurulum bu koşuya alınmaz. `pnpm ai-eval --feature builder.generate --model ollama:<model>` 30 üretim ve 30 düzenlemeyi aynı bulutu kapalı yerel modelle ölçer. Üç denemede geçerli öneriler ve beklenen değişiklikler ayrı oranlardır. `--resume` tamamlanan üretim ve düzenleme puanlarını aynı model ve rapor yoluyla geri yükler. Bkz. [ADR 0678](../../adr/0678-resumable-builder-reference.md).

| Özellik | Veri seti | Metrik ve eşik (referans model) |
| --- | --- | --- |
| `builder.generate/edit` | 60 istek | Geçerli çıktı (3 deneme içinde) ≥ %95; beklenen özellik denetimleri ≥ %85 |
| `digitize` | 25 form (PDF + taranmış görüntü; telifsiz, repoda üretilmiş) | Alan bulma F1 ≥ 0,85; tip doğruluğu ≥ %80 |
| `builder.rule` | 80 tarif | Beklenen davranışla eşleşen ifade (değer tabloları üzerinde test) ≥ %90 |
| `builder.translate` | 300 metin × 3 dil | Interpolasyon korunumu %100; uzunluk sapması uyarıları |
| `submission.extract` | 40 belge | Alan doğruluğu ≥ %85 |
| `submission.classify` | 200 metin | Doğruluk ≥ %85 |
| `data.ask` | 60 soru | Doğru sorgu (sonuç eşleşmesi) ≥ %85; ham veri sızıntısı %0 |

## 3. Görevler

### P5-T01 — Sağlayıcı katmanı genişlemesi ve `ai-ollama`
- [x] Durum
- Bağımlılık: Faz 4, P5-T01a, P5-T01b, P5-T01c, P5-T01d1, P5-T01d2, P5-T01d3, P5-T01e, P5-T01f
- Referans: §2.1
- Dosyalar: `apps/server/src/services/ai/{gateway,routing,fallback}.ts`, `plugins/ai-openai`, `plugins/ai-anthropic`, `plugins/ai-ollama`, `apps/admin/src/pages/settings/ai/*`
- İş: görüntü girdisi, özellik bazında model yönlendirme, fallback, model yetenek bilgisi, tenant AI ayar ekranı (özellik başına model seçimi, test düğmesi).
- Kabul kriterleri: Vision desteklemeyen modele görüntü gönderilmez (yönlendirme hatası); fallback testi.
- Doğrulama: Görsel ve özellik yönlendirmesi, ayrı sağlayıcıya yedekleme, kuruluş bağlantı denetimi ve yerel Ollama alt görevlerinde sınandı.

### P5-T01a — Görsel isteği model yeteneğine göre yönlendir
- [x] Durum
- Bağımlılık: Faz 4
- Referans: §2.1, `07 §4.8`, ADR 0271, ADR 0276, ADR 0280, ADR 0577
- Dosyalar: AI gateway ve akış testleri
- Kabul kriterleri: Yalnız görsel içeren istek için model kataloğu okunur. Görsel yeteneği açıkça bulunan model isteği alır. Yeteneği bilinmeyen veya kapalı model için üretim çağrısı ve kota rezervasyonu olmaz. Yedek model de aynı denetimden geçer. İptal ve katalog hatası üretim başlatmaz.
- Doğrulama: Görsel destekli hedef, eksik veya kapalı yetenek, yedek hedef, katalog hatası ve iptal sınandı. 15 gateway testi, 2259 genel test ve altı süre testi geçti.

### P5-T01b — Kuruluşta özellik başına model kaydet ve seç
- [x] Durum
- Bağımlılık: Faz 4
- Referans: §2.1, `07 §4.8`, ADR 0276, ADR 0284, ADR 0578
- Dosyalar: ortak AI sözleşmesi, kuruluş ayar uçları, tenant AI hedef çözümü, SDK ve PostgreSQL testi
- Kabul kriterleri: Etkin sağlayıcı ve model bir AI özelliğine atanır. Üretim doğru sağlayıcı yapılandırmasını yükler. Atanmamış özellik varsayılana döner. Sonradan kapatılan özel sağlayıcı üretim başlatmaz. Eski istemci güncellemesi özellik seçimlerini korur. Bağlantı denetimi isteğe bağlı özelliğin kayıtlı sağlayıcısını kullanır.
- Doğrulama: PostgreSQL üzerinde özellik hedefi, eski istemci güncellemesi, bağlantı denetimi ve kapatılan sağlayıcı sınandı. 2261 genel test ve altı süre testi geçti.

### P5-T01c — Kuruluş ayarlarında özellik modeli seç ve test et
- [x] Durum
- Bağımlılık: P5-T01b
- Referans: §2.1, `07 §4.8`, ADR 0578, ADR 0580
- Dosyalar: kuruluş AI ayarları, İngilizce ve Türkçe çeviriler, PostgreSQL tarayıcı testi
- Kabul kriterleri: Yönetici etkin sağlayıcıdan özellik modeli ekler, kaydeder, kayıtlı hedefe bağlantı denetimi yapar ve atamayı kaldırarak varsayılana döner. Bağlantı sonucu ve model yetenekleri ilgili satırda görünür. Mobil ekranda yatay taşma olmaz. Revizyon çakışmasında yerel düzenleme korunur.
- Doğrulama: PostgreSQL ve Chromium ile özellik ayarlama ve varsayılana dönme, varsayılan bağlantı denetimi, eski istemci ve revizyon çakışması sınandı. 390 piksel yerel demoda yönetici girişi, kaydetme ve yeniden yükleme geçti. Genel doğrulamada 2268 test ve altı süre testi geçti.

### P5-T01d1 — Yedek modeli yalnız geçici sağlayıcı hatasında dene
- [x] Durum
- Bağımlılık: P5-T01a
- Referans: §2.1, `07 §4.8`, ADR 0280, ADR 0579
- Dosyalar: AI gateway, sağlayıcı hata türü, OpenAI ve Anthropic adaptörleri, akış ve sağlayıcı testleri
- Kabul kriterleri: HTTP 408, 429, 5xx ve taşıma zaman aşımında ilk çıktıdan önce en fazla bir yedek deneme yapılır. Kimlik doğrulama, protokol, iptal ve sağlayıcıdan çıktı geldikten sonraki hata yeni üretim başlatmaz. Kullanım her denemede ayrı kapanır.
- Doğrulama: Gateway, OpenAI ve Anthropic için 28 odaklı test geçti. Genel doğrulamada 2268 test ve altı süre testi geçti.

### P5-T01d2 — Ayrı sağlayıcıda yedek hedefi kaydet ve yönlendir
- [x] Durum
- Bağımlılık: P5-T01b, P5-T01d1
- Referans: §2.1, `07 §4.8`, ADR 0579, ADR 0581
- Dosyalar: kuruluş ayarı sözleşmesi ve uçları, AI gateway, tenant sağlayıcı çözümü, istemci SDK, PostgreSQL ve birim testleri
- Kabul kriterleri: Etkin yedek sağlayıcıyla bağlantı denetimi ve geçici hatadan sonraki üretim doğru yapılandırmayı yükler. Yedek devre dışıysa veya birincille aynı hedefse ikinci üretim olmaz. Yedek sağlayıcı görsel desteğini kendi kataloğunda açıkça bildirir. Eski kayıtlar mevcut yedek model davranışını korur.
- Doğrulama: İki PostgreSQL senaryosu ile etkin ve kapalı ayrı sağlayıcı, görsel desteği, ayrı kota kayıtları ve eski istemci sınandı. 22 gateway testi, üç referans ölçüm testi, 2269 genel test ve altı süre testi geçti.

### P5-T01e — Kurulumun yerel Ollama sağlayıcısını bağla
- [x] Durum
- Bağımlılık: P5-T01a
- Referans: §2.1, ADR 0582
- Dosyalar: kurulum yapılandırması, çekirdek taşıma, SDK, Ollama eklentisi, paketleme ve testler
- Kabul kriterleri: Yalnız kurulumun sabitlediği origin ve IP ile yerel model listesi, yetenek denetimi ve üretim çalışır. Bulut modelleri reddedilir. Tenant seçimi ağ hedefini değiştiremez.
- Doğrulama: 37 odaklı test, gerçek loopback HTTP bağlantısında kontrollü katalog ve akış, bulut hedefinin üretim öncesi reddi ve ayrı Compose kurulum doğrulaması geçti. 2287 genel test, altı süre testi ve SDK API denetimi geçti.

### P5-T01f — OpenAI kataloğunda belgelenmiş model yeteneklerini bildir
- [x] Durum
- Bağımlılık: P5-T01a
- Referans: §2.1, ADR 0577, ADR 0583
- Dosyalar: OpenAI sağlayıcı kataloğu ve testleri
- Kabul kriterleri: Yalnız resmî OpenAI origin'inde listelenen, tam kimliği belgelenmiş modellere bağlam ve yetenekler eklenir. Yanıtta gelen yetenek alanları önceliklidir. Uyumlu uçlarda bilinmeyen model desteği tahmin edilmez ve paketli sağlayıcı uzak olarak bildirilir.
- Doğrulama: Dört OpenAI testi kesin model eşleşmesi, uzak katalog verisi ve metadata önceliğini sınadı. Birleşik genel doğrulamada 2269 test ve altı süre testi geçti.

### P5-T01d3 — Yedek sağlayıcıyı kuruluş ayarlarında yönet
- [x] Durum
- Bağımlılık: P5-T01c, P5-T01d2
- Referans: §2.1, `07 §4.8`, ADR 0581, ADR 0585
- Dosyalar: kuruluş AI ayarları, Türkçe ve İngilizce çeviriler, PostgreSQL tarayıcı testi
- Kabul kriterleri: Yönetici yedek sağlayıcı ile model seçimini kaydeder, bağlantısını ayrı sınar ve yedeği kaldırabilir. Eski kayıtlı yedek görünür ve ilgisiz kayıtta korunur. Mobil genişlik, izinler ve revizyon denetimi çalışır.
- Doğrulama: İki PostgreSQL tarayıcı senaryosu geçti. Yönetici ayrı sağlayıcı seçti, kaydetti, bağlantısını sınadı, kaldırdı ve önceki kayıt revizyon çakışmasından sonra korundu. Yerel demoda 390 piksel ve masaüstü görünümü doğrulandı. 2275 genel test ve altı süre testi geçti.

### P5-T01g — Ollama araç dizilerinin ayrıştırılmasını düzelt
- [x] Durum
- Bağımlılık: P5-T01e
- Referans: §2.1, ADR 0672
- Dosyalar: Ollama taşıma protokolü ve sağlayıcı testi
- Kabul kriterleri: Yalnız sabit aralığı öğe sayısına eşit kapalı diziler uyumlu taşınır. Sıralı öğeler, uzunluk sınırları, asıl doğrulama ve şema içindeki örnek değerler korunur.
- Doğrulama: Ollama taşıma ve VLD araç sözleşmesindeki sekiz test geçti. İlk gerçek builder koşusunda 60 aracın tümü HTTP 400 ile dönmüştü. Düzeltilen üretim ayrı ölçülür. [İlk yerel taşıma raporu](../../ai-evals/builder-qwen3-4b-instruct-tool-transport-baseline.md)

### P5-T01h — Araç şemasındaki gerçek değerleri koru
- [x] Durum
- Bağımlılık: P5-T01g
- Referans: §2.1, ADR 0672
- Dosyalar: Ollama araç protokolü ve sağlayıcı testi
- Kabul kriterleri: Bir alt şemadaki sabit dizi uyarlanır. Aynı yapıda bir sabit, örnek veya varsayılan değer korunur.
- Doğrulama: Ollama taşıma ve VLD davranışı için dokuz test geçti. Dört örnek değer anahtarının içeriği korundu.

### P5-T01i — Araçlı builder isteğinde yerel bağlamı yeniden seç
- [x] Durum
- Bağımlılık: P5-T01g
- Referans: §2.1, ADR 0680
- Dosyalar: Ollama sağlayıcısı, taşıma protokolü ve sağlayıcı testleri
- Kabul kriterleri: Yalnız açık bağlam aşımı bir kez yeniden denenir. Girdi ve çıktı payı korunur. Kapasite ve 16.384 token sınırına uyulur. İptal ve ilgisiz HTTP hatası yeni isteğe yol açmaz.
- Doğrulama: Sağlayıcı ve araç sözleşmesindeki 13 test geçti. Girdi sınırı nedeniyle reddedilen 60 isteğin gerçek model kalite koşusu yeniden açıldı.

### P5-T01j — Yerel araç kalıplarında eğik çizgiyi koru
- [x] Durum
- Bağımlılık: P5-T01h
- Referans: §2.1, ADR 0683
- Dosyalar: Ollama araç bağdaştırıcısı ve sağlayıcı testi
- Kabul kriterleri: Ollama’nın reddettiği eğik çizgi kaçışı eşdeğer kalıpla giderilir. Tek ve çift kaçışların eşleşmesi ile kaynak şema korunur.
- Doğrulama: 14 sağlayıcı ve VLD araç testi geçti. Normal, kaçışlı ve gerçek ters eğik çizgili kalıpların eşleşmesi korundu.

### P5-T01k — Yerel zorunlu form önerisinde işlem adını önce seç
- [x] Durum
- Bağımlılık: P5-T01i, P5-T01j
- Referans: §2.1, §2.4, ADR 0692
- Dosyalar: Ollama öneri biçimi, taşıma protokolü ve sağlayıcı testleri
- Kabul kriterleri: Yalnız `builder.generate` ve `builder.edit` için açıkça seçilen `propose_changes` aracı yapılandırılmış öneri biçimini kullanır. İşlemler mevcut taslak doğrulamasına tek öneri olarak ulaşır. Geçersiz ve yarım yanıtlar uygulanmaz. Sohbet, iptal ve bağlam sınırı davranışları çalışır.
- Doğrulama: Yerel sağlayıcının yapılandırılmış önerisi, gerçek PostgreSQL akışı dahil 38 odaklı testten geçti. Kayıtlı 60 vakanın raporu değişmedi. Tam doğrulamada 2.510 genel ve altı süre testi geçti.

### P5-T02 — `ai-pii-guard`
- [x] Durum
- Bağımlılık: P5-T01, P5-T02a, P5-T02b1, P5-T02b2, P5-T02b1a
- Referans: §2.2
- Dosyalar: `plugins/ai-pii-guard/*`
- İş: maskeleme/geri koyma, politika modları, yerel model zorunluluğu.
- Kabul kriterleri: Sahte sağlayıcının aldığı istek gövdesinde test PII değerlerinden hiçbiri yok (mask modunda); block modunda istek reddedilir.

### P5-T02a — Yanıt verisi işleyen AI özelliklerinde yerel model zorunluluğunu uygula
- [x] Durum
- Bağımlılık: P5-T01
- Referans: §2.2, `07 §4.8`, ADR 0590
- Dosyalar: kuruluş ayarı sözleşmesi ve ekranı, gateway ve tenant hedef çözümü, istemci SDK, birim ve PostgreSQL testleri
- Kabul kriterleri: Kuruluş yöneticisi yerel model zorunluluğunu kaydedebilir. Yanıt özelliklerinde yerel olduğu bildirilmeyen birincil ve yedek hedefe üretim isteği gönderilmez ve kota ayrılmaz. Builder isteği aynı hedefle çalışır. Eski istemci güncellemesi ayarı korur.
- Doğrulama: 24 gateway testi, PostgreSQL üzerinde yerel ve uzak yönlendirme, yedek hedef ve önceki istemci uyumu, 390 piksel Chromium üzerinde kuruluş ayarı geçti. 2289 genel test ve altı süre testi geçti.

### P5-T02b1 — Yapılandırılmış yanıt değerlerini maskele ve geri eşle
- [x] Durum
- Bağımlılık: P5-T01
- Referans: §2.2, ADR 0591
- Dosyalar: `ai-pii-guard` maskeleme ve geri eşleme kodu, birim testleri
- Kabul kriterleri: İşaretli iç içe değerler ile aynen yinelenen metinler yer tutucuyla değiştirilir. Boş değerler kalır. Önceden yükte bulunan işaretler eşlemeyle çakışmaz. Tam yer tutucu özgün JSON türüyle geri gelir.
- Doğrulama: Üç maskeleme birim testi geçti. İç içe değer, yinelenen metin, boş değer, işaret çakışması ve özgün JSON türünün geri gelmesi sınandı.

### P5-T02b1a — JSON içine yazılmış hassas metin kopyalarını maskele

- [x] Durum
- Bağımlılık: P5-T02b1, P5-T02b2
- Referans: §2.2, ADR 0591, ADR 0592, ADR 1634, ASVS 1.2.9
- Dosyalar: yanıt veri koruyucusu, birim ve paketli eklenti senaryoları
- Kabul kriterleri: Hassas metnin düz yazımı ve serileştirilmiş JSON içindeki kaçışlı yazımı aynı istekte maskelenir. Düzenli ifade karakterleri birebir eşleşir. Yapılandırılmış metin geçerli JSON olarak kalır. Geri eşleme düz metni özgün değeriyle, JSON metnini geçerli kaçışla döndürür. Birincil ve yedek sağlayıcı aynı maskeleme kapsamını alır.
- Doğrulama: Düzeltmeden önce JSON içindeki kopya ve JSON ayraçları için eklenen ayrı sınamalar başarısız oldu. Sonrasında beş maskeleme testi geçti. PostgreSQL üzerinde paketli koruyucu, birincil ve yedek sağlayıcı çağrılarında aynı JSON kopyasını maskeledi.

### P5-T02b2 — Kuruluşun maskeleme ve engelleme ilkesini model sınırında uygula
- [x] Durum
- Bağımlılık: P5-T01, P5-T02a, P5-T02b1
- Referans: §2.2, `06 §5`, `07 §4.8`, ADR 0592
- Dosyalar: koruyucu eklenti, AI gateway, kuruluş ayarları, SDK, dağıtım ve PostgreSQL akış testleri
- Kabul kriterleri: Etkin koruyucu ile model yalnız temizlenmiş yanıt yükünü alır. Koruyucu veya güvenilir kapsam eksikse model çağrılmaz. Engelleme ve yerel görsel koşulu uygulanır. Çıktıda yalnız o isteğin işaretleri açılır. Eski istemci güncellemeleri kipi korur.
- Doğrulama: 28 gateway ve maskeleme testi, PostgreSQL üzerinde paketli koruyucu, birincil ve yedek isteğin içeriği, görsel koşulları ve Chromium ayar kaydı doğrulandı. 2293 genel test ve altı süre testi geçti.

### P5-T03 — AI araçları, thread'ler, prompt yönetimi
- [x] Durum
- Bağımlılık: P5-T01, P5-T03a, P5-T03b, P5-T03c1, P5-T03d1, P5-T03d2, P5-T03d3, P5-T03d4, P5-T03d5, P5-T03e
- Referans: §2.3, §2.6
- Dosyalar: `apps/server/src/services/ai/{tools,threads,prompts}.ts`, migration (ai_threads, submission_insights)
- İş: `aiTools` registry'si ve modele sunulması, thread saklama ve özetleme, prompt dosya formatı ve yükleyici, builder sohbetinin thread'e taşınması.
- Kabul kriterleri: Bir eklentinin kaydettiği araç builder sohbetinde çağrılabilir (example-hello'ya araç eklenerek test).
- Doğrulama: P5-T03a–e kapsamında üretim sohbeti etkin örnek eklenti aracını çağırdı, kuruluş kapsamlı geçmişi yeniden açtı ve muhatap sağlayıcı denemesini istem sürümüyle ilişkilendirdi.

### P5-T03a — AI araçlarını kurulumda tipli olarak kaydet
- [x] Durum
- Bağımlılık: P2-T16a
- Referans: §2.3, `06 §4`, ADR 0584
- Dosyalar: Kernel katkı kataloğu, eklenti sunucu bağlamı ve testleri
- Kabul kriterleri: Manifestte bildirilen araç kurulumda geçerli isim, özellikler, vld şeması ve çalıştırıcıyla kabul edilir. Tenant kataloğunda yalnız etkin eklentinin nitelikli adı döner. Kurulum kapanınca yeni kayıt reddedilir. Geçersiz tanım kaydı oluşturmaz.
- Doğrulama: 15 bağlam testi geçti. Geçersiz tanım, kuruluş izolasyonu, kurulum kısıtı ve yeniden yükleme sınandı. 2271 genel test ve altı süre testi geçti.

### P5-T03b — Builder sohbetinden etkin eklenti aracını çağır
- [x] Durum
- Bağımlılık: P5-T03a, P2-T17c
- Referans: §2.3, `06 §4`, `07 §4.8`, ADR 0588
- Dosyalar: builder AI döngüsü, araç kataloğu ve çalıştırma, builder sohbet rotası, example-hello ve akış testleri
- Kabul kriterleri: Etkin example-hello aracı sohbet modeline sunulur, doğrulanmış giriş ile bir kez çalışır ve sonuçtan sohbet yanıtı üretilir. Devre dışı, yetkisiz veya geçersiz çağrı çalışmaz. İptal ve aşım güvenli biçimde sonlanır.
- Doğrulama: 15 odaklı test ve gerçek PostgreSQL sohbet akışı geçti. Örnek araç kaydı, düzenleme izni, tek çağrı, doğrulanmış argüman, iptal ve çıktı sınırı sınandı. 2278 genel test ve altı süre testi geçti.

### P5-T03c1 — Builder sistem istemlerini sürümlü dosyalardan yükle
- [x] Durum
- Bağımlılık: P2-T17d
- Referans: §2.6, ADR 0587
- Dosyalar: builder AI döngüsü, istem dosyaları, yükleyici, sunucu paketleme ve testleri
- Kabul kriterleri: Üretim, düzenleme ve sohbet mevcut istem metnini sürümlü dosyadan alır. Dosya başlığı özellik kimliği ve sürümüyle eşleşmelidir. Derlenen sunucu aynı dosyaları içerir ve mevcut 30 değerlendirme senaryosu geçerli kalır.
- Doğrulama: Dört istem testi ve toplam 13 odaklı builder testi geçti. 30 kayıtlı vaka uygulandı. Gerçek PostgreSQL builder akışı ve demo konteynerindeki üç istem dosyası doğrulandı. 2275 genel test ve altı süre testi geçti.

### P5-T03d1 — AI sohbet kayıtlarını kuruluş kapsamlı tabloda sakla
- [x] Durum
- Bağımlılık: P2-T17c
- Referans: §2.3, `03 §8`, ADR 0589
- Dosyalar: çekirdek migration, Drizzle şeması, PostgreSQL izolasyon ve sınır testleri
- Kabul kriterleri: Kuruluş ve kullanıcı kapsamı ile sohbet kaydı saklanabilir. Başka kuruluşun erişimi engellenir. Geçersiz konu, revizyon veya 200 mesajı aşan kayıt reddedilir. Uygulama yalnız mesaj ve revizyon alanlarını günceller.
- Doğrulama: PostgreSQL RLS, sütun izinleri, revision ve mesaj sınırı ile Drizzle ve migration eşleşmesi 11 odaklı testte doğrulandı. 2289 genel test ve altı süre testi geçti.

### P5-T03d2 — Builder sohbeti için sunucu geçmişini aç ve tamamlanmış turu kaydet
- [x] Durum
- Bağımlılık: P5-T03d1
- Referans: §2.3, `07 §4.8`, ADR 0593
- Dosyalar: builder AI uçları, sohbet kaydı, ortak sözleşme, gerçek PostgreSQL akış testi
- Kabul kriterleri: Yalnız yetkili kullanıcı kendi form sohbetini okuyabilir. Sunucu geçmişi model bağlamında kullanır ve yalnız başarılı turu kalıcılaştırır. Eski revizyon ya da eşzamanlı kayıt bir ikinci tur yazmaz. Eski istemci tek seferlik sohbetini sürdürebilir.
- Doğrulama: Canlı PostgreSQL akışı geçmiş izolasyonunu, iptal ve sağlayıcı hatasını, aynı revizyonla iki eşzamanlı yazıyı ve eski istemciyi doğruladı. 2296 genel test ve altı süre testi geçti.

### P5-T03d3 — Form editöründe kayıtlı AI konuşmasını yeniden aç
- [x] Durum
- Bağımlılık: P5-T03d2
- Referans: §2.3, `07 §4.8`, ADR 0593
- Dosyalar: istemci SDK, builder sohbeti, yönetim uygulaması, tarayıcı akış testi
- Kabul kriterleri: Konuşma sayfa yenilenince geri gelir. Aynı formu başka kullanıcı açtığında kendi konuşması görünür. Eşzamanlı görüşme güncellemesi yeni geçmişi yüklemeyi sağlar. Form önerilerinin mevcut incelemesi korunur.
- Doğrulama: Üretim ve Vite Chromium senaryolarında yenileme, taslak mesajı koruma, eski revizyon ve öneri inceleme akışı geçti. 36 SDK ve sözleşme testi geçti.

### P5-T03d4 — Form editöründe yeni ve önceki AI konuşmaları arasında geçiş yap
- [x] Durum
- Bağımlılık: P5-T03d3
- Referans: §2.3, `07 §4.8`, ADR 0598
- Dosyalar: sohbet uçları ve kaydı, istemci SDK, editör konuşma seçicisi, PostgreSQL ve Chromium testleri
- Kabul kriterleri: Yeni konuşma önceki turu korur. Aynı kullanıcı eski konuşmayı açıp devam edebilir. Form, kullanıcı veya kuruluş dışındaki konuşma kimlikleri erişim sağlamaz. Birden çok yeni konuşma isteği boş konuşmayı çoğaltmaz.
- Doğrulama: Canlı PostgreSQL üzerinde eşzamanlı boş konuşma açma, eski görüşmeyi sürdürme ve kullanıcı sınırı doğrulandı. Üretim ve Vite Chromium senaryolarında yeni görüşme ve geçmişe dönüş geçti. 2296 genel test ve altı süre testi geçti.

### P5-T03d5 — Eski görüşme bağlamını kısa alıntılarla modele ver
- [x] Durum
- Bağımlılık: P5-T03d4
- Referans: §2.3, `07 §4.8`, ADR 0601
- Dosyalar: builder sohbet bağlamı, sürümlü sohbet istemi ve testler
- Kabul kriterleri: Uzun görüşme eski ve ilgili turlardan en çok altı kısa çifti bağlama katar. En son altı tur okunabilir sırayı korur. Kayıtlı mesajlar değişmez. Kısa görüşmeler önceki bağlamla çalışır.
- Doğrulama: Altı odaklı bağlam ve istem testiyle gerçek PostgreSQL sohbet testi geçti. 2324 genel test ve altı süre testi geçti.

### P5-T03e — Sağlayıcı denemelerini istem sürümüyle ilişkilendir
- [x] Durum
- Bağımlılık: P5-T01, P5-T03c1, P5-T11c
- Referans: §2.1, §2.6, `03 §8`, ADR 0607
- Dosyalar: çekirdek migration, Drizzle şeması, AI kota ve istem üstverisi, PostgreSQL testleri
- İş: Kota ayrımıyla aynı işlemde sağlayıcı denemesini yaz. Builder ve toplama istemlerinin sürümünü kaydet. Tamamlanma, hata ve iptal durumunu hesaplaşmayla birlikte kapat.
- Kabul kriterleri: Yedek model ayrı kayıt alır ve aynı istekle ilişkilidir. Kuruluş dışındaki işe başvuru kurulamaz. Eski kota makbuzları korunur. İstem metni, anahtarlar, form yanıtı veya model cevabı iş tablosunda tutulmaz.
- Doğrulama: 2338 genel, altı süre, dört gerçek PostgreSQL testi ve çekirdek RLS denetimi geçti. 60 kayıtlı toplama sorusu yeni deneme tablosuyla aynı sonuçları verdi.

### P5-T04 — Eval altyapısı
- [x] Durum
- Bağımlılık: P5-T01, P5-T04a, P5-T04b, P5-T11e
- Referans: §2.6
- Dosyalar: `tooling/ai-evals/*`
- İş: koşucu, fixture kaydı/oynatma, metrik kütüphanesi, rapor üretimi, CI entegrasyonu (fixture modu), Faz 2 builder eval setinin taşınması.
- Kabul kriterleri: Fixture modunda koşu deterministik ve < 2 dk.
- Doğrulama: Builder ve yanıt toplamaları aynı komutla ayrı kayıtlı modlara ayrılır. Her iki veri setinin çift koşusunda raporlar birebir eşleşti. Yerel koşular iki dakikadan kısa sürdü.

### P5-T04a — Kayıtlı form oluşturma değerlendirmesini komuttan çalıştır
- [x] Durum
- Bağımlılık: P2-T17g
- Referans: §2.6, ADR 0586
- Dosyalar: `tooling/ai-evals/`, kök komut kaydı, builder değerlendirme artefaktı
- Kabul kriterleri: Komut mevcut 30 vakayı çalıştırır, JSON ve Markdown sonuçları yazar. Kayıtlı çalıştırma sağlayıcı ağına başvurmaz. Başarısız vaka sayıları iki çıktıda eşleşir.
- Doğrulama: 30 senaryo hem JSON hem Markdown üretti. İlk denemede 23, üç denemede 28 eşleşme kaydedildi. Sahte referans ayarlarına rağmen kayıtlı koşu ağ ölçümü yapmadı. 2271 genel test ve altı süre testi geçti.

### P5-T04b — Kayıtlı builder değerlendirmesini CI doğrulamasına bağla
- [x] Durum
- Bağımlılık: P5-T04a
- Referans: §2.6, ADR 0599
- Dosyalar: CI işi ve kayıtlı değerlendirme artefaktı testi
- Kabul kriterleri: CI kayıtlı komutu çalıştırır, değerlendirme adımı iki dakika ile sınırlıdır ve iki rapor birlikte yüklenir. Kayıtlı iş başarısız olursa genel doğrulama da başarısız olur. Referans sağlayıcı bağlantısı kayıtlı koşuda kullanılmaz.
- Doğrulama: Actionlint geçti. Art arda iki kayıtlı koşunun JSON ve Markdown çıktıları birebir eşleşti. 30 vaka içinde ilk denemede 23, üç deneme içinde 28 eşleşme ölçüldü.

### P5-T04c1 — 30 mevcut form düzenlemesini kayıtlı akışta ölç
- [x] Durum
- Bağımlılık: P5-T04a, P2-T17d
- Referans: §2.6, ADR 0657
- Dosyalar: düzenleme vaka seti, üretim öneri döngüsü, kayıtlı rapor ve davranış testi
- Kabul kriterleri: 30 Türkçe ve İngilizce düzenleme vakası gerçek öneri doğrulamasından geçer. Her vaka istenen değişiklikle birlikte mevcut taslağın geri kalanını doğrular. Önceki 30 üretim vakasının sonuçları korunur.
- Doğrulama: 30 düzenlemeden 25’i ilk denemede, tamamı üç deneme içinde beklenen taslağı verdi. Önceki 30 üretim vakasının kayıtlı sonuçları korundu.

### P5-T04c2 — Üretim ve düzenleme için 60 gerçek model isteğini ölç
- [x] Durum
- Bağımlılık: P5-T04c1, P5-T01
- Referans: §2.6, ADR 0657
- Dosyalar: PostgreSQL referans koşusu, AI değerlendirme komutu ve sonuç raporu
- Kabul kriterleri: 30 üretim ve 30 düzenlemede geçerli çıktı ile beklenen davranış ayrı ayrı ölçülür. Aynı seçili referans model ve özellik denetimleriyle eşikler raporlanır.
- Araç uyarlamasından sonraki ölçümde 60 istek ayrıştırma aşamasını geçti. Ollama 4.096 token bağlam sınırı nedeniyle her isteği üretimden önce reddetti. [Bağlam raporu](../../ai-evals/builder-qwen3-4b-instruct-context-baseline.md)
- Yapılandırılmış araç koşusunda 60 vaka tamamlandı. 52 geçerli öneri ve 41 tam eşleşme ölçüldü. Üretimde 27 geçerli ve 16 tam eşleşme vardı. Düzenlemede 25 geçerli önerinin tamamı eşleşti; çıktı QR ayarına ilişkin beş öneri reddedildi. 57 geçerli ve 51 tam eşleşme eşikleri açık kalır. [Yapılandırılmış öneri raporu](../../ai-evals/builder-qwen3-4b-instruct-structured.md)
- Dil ve çıktı QR düzeltmeleriyle 60 vakada 57 geçerli öneri ve 49 tam eşleşme ölçüldü. 30 düzenlemenin tamamı ilk denemede eşleşti. Üretimde 27 geçerli ve 19 tam eşleşme vardı. Geçerlilik eşiği karşılandı; tam eşleşme hedefi 51 vaka. [Dil ve QR ölçümü](../../ai-evals/builder-qwen3-4b-instruct-languages-and-qr.md)
- Sihirbaz ve başlık düzeltmeleriyle 60 vakada 58 geçerli öneri (%96,7) ve 53 tam eşleşme (%88,3) ölçüldü. Üretimde 28 geçerli ve 23 tam eşleşme vardı. 30 düzenlemenin tamamı ilk denemede eşleşti. İki eşik de karşılandı. [Yerel model raporu](../../ai-evals/builder-qwen3-4b-instruct-wizard-and-headings.md)

### P5-T04g — Kural ve sınıflandırma değerlendirmelerini kesintiden sonra sürdür
- [x] Durum
- Bağımlılık: P5-T04b, P5-T06c, P5-T10e1
- Referans: §2.6, ADR 0673
- Dosyalar: PostgreSQL kural ve sınıflandırma değerlendirmeleri, ortak ara kayıt ve değerlendirme CLI’sı
- Kabul kriterleri: Model ve veri seti eşleştiğinde tamamlanan vakalar yeniden çalışmaz. Model, istem veya veri seti değişikliği reddedilir. Kayıtlı sonuçların biçimi korunur. Ara kayıtlar yalnız puanlama verisini taşır.
- Doğrulama: Ara kayıt uyumluluğu ve gerçek PostgreSQL koşuları geçti. Kayıtlı sonuçlar 80/80 ve 200/200 eşleşti.

### P5-T04h — Belge çıkarımı ve çeviri referans ölçümlerini sürdür
- [x] Durum
- Bağımlılık: P5-T04g, P5-T08j, P5-T10h1
- Referans: §2.6, ADR 0674
- Dosyalar: belge çıkarımı ve çeviri PostgreSQL referans koşuları, değerlendirme CLI’sı
- Kabul kriterleri: Kesintiden sonra tamamlanmış belge ve çeviri gruplarının puanları ile sağlayıcı çağrı sayıları korunur. Başarısız sağlayıcı istekleri yeniden çalışır. Kayıtlı koşular aynı sonuçları üretir. Ara dosyalar yalnız ölçüm verisi taşır.
- Doğrulama: Ara kayıt testi, gerçek PostgreSQL ve Chromium belge koşusu ile 900 satırlık kayıtlı çeviri koşusu geçti.

### P5-T04i — Yanıt toplamalarının referans ölçümünü sürdür
- [x] Durum
- Bağımlılık: P5-T04g, P5-T11f
- Referans: §2.6, ADR 0676
- Dosyalar: yanıt toplamalarının PostgreSQL değerlendirmesi, değerlendirme CLI’sı ve rapor sözleşmesi
- Kabul kriterleri: Tamamlanmış vakaların puan, HTTP sonucu ve gizlilik bulgusu kesintiden sonra aynı kalır. Ara kayıtlara soru, plan, tablo veya açıklama içeriği girmez. Kayıtlı koşu aynı raporu üretir.
- Doğrulama: Altı odaklı test geçti. PostgreSQL üzerinde 60/60 eşleşme ve sıfır gizlilik izi kaydedildi. Kayıtlı JSON önceki koşuyla birebir eşleşti.

### P5-T04j — Yerel form üretimi ve düzenleme ölçümünü sürdür
- [x] Durum
- Bağımlılık: P5-T04c1, P5-T04g, P5-T01g
- Referans: §2.6, ADR 0678
- Dosyalar: builder değerlendirmesinin yerel koşusu, rapor sözleşmesi ve değerlendirme CLI’sı
- Kabul kriterleri: Tamamlanmış üretim ve düzenleme puanları ile deneme sayıları korunur. Kullanılamayan sağlayıcı vakası tekrar çağrılır. Rapor biçimi ve kayıtlı CI koşusu aynı kalır.
- Doğrulama: On bir değerlendirme ve ara kayıt testi geçti. Kayıtlı koşu 30 üretim ve 30 düzenleme vakasını yeniden üretti.

### P5-T04j1 — Builder ara kaydını öneri doğrulaması ve sağlayıcı seçimine bağla
- [x] Durum
- Bağımlılık: P5-T04j
- Referans: §2.6, ADR 0678
- Dosyalar: yerel builder referans koşusu ve ara kayıt testi
- Kabul kriterleri: Ollama sağlayıcısının istek seçimi veya builder öneri şeması ve kimlik çözümleyicisi değişirse önceki puanlar yüklenmez. İstemle birlikte birden çok kaynak ayrı ayrı doğrulanır. Aynı kaynaklarla oluşturulan puanlar geri yüklenir.
- Doğrulama: Dört odaklı test geçti. Kayıtlı 30 üretim ve 30 düzenlemenin JSON raporu önceki koşuyla bayt düzeyinde eşleşti. `pnpm verify --maxWorkers=2` ile 2.483 genel test ve altı süre testi geçti.

### P5-T04k — Boş form üretiminde ilk sayfa başvurusunu sabitle
- [x] Durum
- Bağımlılık: P5-T04j1
- Referans: §2.1, §2.6, ADR 0695
- Dosyalar: builder model bağlamı, öneri kimlik çözümleyicisi ve testler
- Kabul kriterleri: Yalnız tek boş sayfayla başlayan üretimde model sabit bir sayfa başvurusu görür ve model şeması mevcut sayfa için yalnız bu başvuruyu sunar. Ekleme, sayfa ayarı ve ilerleme hedefi gerçek sayfaya çözülür. Başlıklardaki metin ve mevcut düzenleme kimlikleri korunur.
- Doğrulama: Gerçek başlangıç kimliğine çözülen ekleme ve başlık işlemleri sınandı. Yerel modelin üç üretim örneği ilk denemede geçerli öneri döndürdü.

### P5-T04l — Model düzeltmesine alan ve yapı hata ayrıntısını ekle
- [x] Durum
- Bağımlılık: P5-T04j1
- Referans: §2.1, §2.6, ADR 0697
- Dosyalar: builder öneri döngüsü ve doğrulama testi
- Kabul kriterleri: Yeni alanın geçersiz ayarı VLD düzeltme metnine girer. Yapısal hata kodu ve yolu kısa biçimde gönderilir. Kaydetme ve deneme sınırı aynı kalır.
- Doğrulama: Öneri döngüsü ve PostgreSQL akışında 10 hedef test geçti. 30 üretim ve 30 düzenlemenin kayıtlı raporu önceki çıktıyla bayt düzeyinde eşleşti. `pnpm verify --maxWorkers=2` ile 2.494 genel test ve altı süre testi geçti.

### P5-T04n — Modelin düz metin önerisinde diğer çevirileri koru
- [x] Durum
- Bağımlılık: P5-T04j1
- Referans: §2.1, §2.6, ADR 0699
- Dosyalar: builder öneri döngüsü, uygun dil çözümleme ve testler
- Kabul kriterleri: Etiket, sayfa başlığı ve diğer yerelleştirilebilir alanlarda düz metin etkin dile yazılır. Diğer diller korunur. İstek dili etkin değilse varsayılan dil kullanılır. İlk kez eklenen metin, gerektiğinde varsayılan dilde de aynı değerle başlatılır. Açık dil haritası normal işlem olarak kalır.
- Doğrulama: Düz metin kullanan gerçek model etiket düzenlemesi ilk denemede eşleşti. 13 odaklı ve PostgreSQL testi geçti. 60 kayıtlı vaka önceki raporla birebir eşleşti. `pnpm verify --maxWorkers=2` ile 2.497 genel test ve altı süre testi geçti.

### P5-T04m — Yeni alan önerisinde etkin katkının ayar şemasını kullan
- [x] Durum
- Bağımlılık: P5-T04j1
- Referans: §2.1, §2.6, ADR 0698
- Dosyalar: builder model kataloğu, öneri şeması ve testler
- Kabul kriterleri: Yalnız etkin tip ve sürümler model şemasında sunulur. Bağımsız ayar şeması geçersiz anahtarları engeller. Başvurulu ayarlarda mevcut doğrulama korunur.
- Doğrulama: Etkin katkıların tür, sürüm ve ayar şemaları birim testlerinde sınandı. Gerçek yerel model altı örneğin tamamında ilk denemede geçerli öneri döndürdü.

### P5-T04o — Yeni alanın tipini ayarlardan önce seç
- [x] Durum
- Bağımlılık: P5-T04j1
- Referans: §2.1, §2.6, ADR 0700
- Dosyalar: builder model kataloğu, Ollama öneri biçimi ve testler
- Kabul kriterleri: Alan önerisi tip seçimini ayar nesnesinden ayırır. Model, kullanılabilir alanın yerelleştirilmiş adını görür. Kanonik node ve eklenti doğrulaması korunur.
- Doğrulama: Türkçe kısa ve uzun metin alanları gerçek modelde doğru tipe döndü. Altı örneğin ikisi beklenen taslakla tam eşleşti. Başlık ve kural doğruluğu P5-T04c2 kapsamında ölçülmeye devam ediyor.

### P5-T04p — Boş formun ilk sayfa başlığını açıkça iste
- [x] Durum
- Bağımlılık: P5-T04j1
- Referans: §2.1, §2.6, ADR 0701
- Dosyalar: Ollama öneri biçimi ve testleri
- Kabul kriterleri: Tek sayfalı boş formda model başlığı ayrı döndürür. Başlık istenmediğinde boş kalabilir. Metin yalnız mevcut ilk sayfa için standart başlık işlemine çevrilir.
- Doğrulama: Başlığın kanonik sayfaya dönüşümü sınandı. Yerel model dokuz üretim örneğinin tamamında ilk denemede geçerli öneri ve yedisinde tam eşleşme döndürdü.

### P5-T04r — Yerel modelin veri anahtarı ve düzenleme yollarını açıklığa kavuştur
- [x] Durum
- Bağımlılık: P5-T04j1
- Referans: §2.1, §2.6, ADR 0702
- Dosyalar: Ollama öneri yönergesi ve odaklı sağlayıcı testi
- Kabul kriterleri: Yönerge açık veri anahtarlarını aynen kullanmayı, yeni alanı istenen sayfaya bağlamayı, sütun genişliğini 12 sütun üzerinden ve koşullu görünürlüğü WFX olarak yazmayı belirtir.
- Doğrulama: Yerel model sütun, görünürlük, etiket, zorunluluk ve sayfa başlığı düzenlemelerinin beşini ilk denemede doğru uyguladı.

### P5-T04s — Veri anahtarını modelin düğüm kimliğinden önce al
- [x] Durum
- Bağımlılık: P5-T04j1
- Referans: §2.1, §2.6, ADR 0703
- Dosyalar: Ollama öneri şeması ve sağlayıcı testi
- Kabul kriterleri: Etkin alan şeması veri anahtarını düğüm kimliğinden ayrı bildirir. Kanonik alan ayarı ve diğer işlemler kendi biçimlerini korur.
- Doğrulama: Türkçe üretim örneğinde alan etiketleri ve açık teknik anahtarlar ilk denemede tam eşleşti. Eklenti ayar nesnesindeki aynı adlar sağlayıcı testinde korundu.

### P5-T04u — Üretilen alanda WFX kuralını ve sütun genişliğini açıkla
- [x] Durum
- Bağımlılık: P5-T04j1
- Referans: §2.1, §2.6, ADR 0705
- Dosyalar: Ollama öneri yönergesi ve odaklı sağlayıcı testi
- Kabul kriterleri: Yönerge yeni alanda WFX kök başvurusu, koşullu ayar ve 12 sütunlu yerleşim biçimini gösterir. Mevcut doğrulama ve kullanıcı onayı korunur.
- Doğrulama: Dört koşullu üretim örneği gerçek modelde ilk denemede tam eşleşti. 39 odaklı ve PostgreSQL testi geçti, 60 kayıtlı vaka birebir aynı raporu verdi. Tam doğrulamada 2.511 genel ve altı süre testi geçti.

### P5-T04z — Çıktı QR ayarının kanonik yolunu göster
- [x] Durum
- Bağımlılık: P5-T01k
- Referans: §2.1, §2.6, ADR 0710
- Dosyalar: Ollama öneri yönergesi ve sağlayıcı testi
- Kabul kriterleri: Oluşturma ve düzenleme yönergelerinde çıktı QR ayarının yolu ve boolean biçimi açıklanır. İşlem normal form önerisi olarak uygulanır.
- Doğrulama: Dört yerel örnek ilk denemede eşleşti. Yeni formda çıktı QR ayarı ve mevcut İngilizce ve Türkçe formlarda QR değişikliği doğrulandı. 17 sağlayıcı, 2.511 genel ve altı süre testi geçti. 60 kayıtlı vaka birebir aynı raporu verdi.

### P5-T04w — Modelin ek form dillerini önceden uygula
- [x] Durum
- Bağımlılık: P5-T04k
- Referans: §2.1, §2.6, ADR 0707
- Dosyalar: Ollama öneri şeması ve sağlayıcı testi
- Kabul kriterleri: Yalnız boş form üretiminde istenen ek diller ayrı döner ve diğer işlemlerden önce mevcut dil ekleme işlemlerine dönüştürülür.
- Doğrulama: Yerel sağlayıcıda ve gerçek iki dilli form üretiminde ek dil işlemi doğrulandı. Dört odaklı model örneğinin tamamı ilk denemede eşleşti.

### P5-T04ab — Yeni formdaki çevirilerin dillerini öneriye dahil et
- [x] Durum
- Bağımlılık: P5-T04k
- Referans: §2.1, §2.6, ADR 0712
- Dosyalar: builder öneri döngüsü, dil tamamlama yardımcı işlevi ve testler
- Kabul kriterleri: Boş form üretiminde önerilen sayfa ve alan çevirileri, eksik diller için incelenebilir `form.locale.add` işlemleri ekler. Varsayılan dil ve işlem sınırı korunur.
- Doğrulama: Ek dil sırası, dolu metin katkıları, düzenleme kapsamı ve işlem sınırı odaklı testler ile doğrulandı. 60 kayıtlı vaka birebir aynı raporu verdi. Tam doğrulamada 2.520 genel ve altı süre testi geçti.

### P5-T04ad — Açık oluşturma komutundaki başlığı göster
- [x] Durum
- Bağımlılık: P5-T04p
- Referans: §2.1, §2.6, ADR 0714
- Dosyalar: builder üretim başlığı ve öneri testi
- Kabul kriterleri: İngilizce ve Türkçe açık oluşturma komutunun kendisi önerildiğinde ilk sayfada yalnız başlık kısmı görünür. Alıntılanan başlıklar ve çok sayfalı üretimler aynı davranışı korur.
- Doğrulama: Dört gerçek yerel örnekte iki başlık kaynaklı tam eşleşme eksiği giderildi. Üçüncü başlık da doğru döndü. Başlık akışının 21 odaklı testi geçti.

### P5-T04ae — Sihirbaz üretiminde öneri bağlamını daralt
- [x] Durum
- Bağımlılık: P5-T04k, P5-T04z
- Referans: §2.1, §2.6, ADR 0715
- Dosyalar: builder araç tanımı, Ollama öneri yönergesi ve odaklı sağlayıcı testi
- Kabul kriterleri: Sihirbaz modu mevcut dil ekleme işlemini kullanır. İstek QR kodundan söz ettiğinde çıktı ayar biçimi açıkça gösterilir.
- Doğrulama: Üç odaklı gerçek sihirbaz örneğinde iki tam eşleşme geri kazanıldı ve reddedilen örnek geçerli öneriye döndü. 45 odaklı, 2.525 genel ve altı süre testi geçti. 60 kayıtlı vaka birebir aynı raporu verdi.

### P5-T05 — Kağıttan dijitale
- [x] Durum
- Bağımlılık: P5-T03, P5-T04
- Referans: §2.4.a
- Dosyalar: `apps/server/src/services/ai/digitize/*`, `apps/admin/src/pages/forms/digitize-dialog.tsx`, `tooling/ai-evals/datasets/digitize/*`
- İş: dosya hazırlama (rasterize, ölçekleme, DOCX metin çıkarıcı), sayfa çıkarımı, birleştirme, tip eşleme, form üretimi, overlay taslağı, ilerleme SSE'si, eval seti.
- Kabul kriterleri: Eval eşikleri (§2.6 tablosu); overlay taslağı Faz 4 editöründe açılır.
- Doğrulama: PDF, sıralı tarama ve DOCX taslak oluşturma akışları ile PDF yerleşim editörü doğrulandı. Referans veri kümesi %92,5 alan F1 ve %87,2 tip doğruluğu verdi. [Referans raporu](../../ai-evals/digitize-qwen3-vl-4b-instruct.md)

### P5-T05a — Sayfa çıkarımını doğrula ve bitişik tablo parçalarını birleştir
- [x] Durum
- Bağımlılık: P5-T01a
- Referans: §2.4.a, `phase-4 §2.4`, ADR 0616
- Dosyalar: `apps/server/src/services/ai/digitize/{page-extraction,page-extraction.test}.ts`
- İş: model çıktı şemasını ve örtüşen tablo parçalarının birleştirme kurallarını tanımla. Sayfa ve kutu kökenini sakla.
- Kabul kriterleri: Sayfa dışı ve sıfır ölçülü kutular reddedilir. Bitişik, aynı etiket ve sütunlara sahip tablo parçaları tek alan olur. Belirsiz eşleşmeler ayrı kalır. Alan ve sayfa sırası korunur.
- Doğrulama: Üç odaklı çıkarım testi ve TypeScript denetimi geçti. 2391 genel ve altı süre testi geçti.

### P5-T05b — Çıkarılan alanları etkin eklenti tiplerine eşle
- [x] Durum
- Bağımlılık: P5-T05a
- Referans: §2.4.a, `06 §3.2`, ADR 0635
- Dosyalar: eklenti alan üstverisi, standart ve bölgesel alan katkıları, sayfa çıkarımı eşleyicisi
- Kabul kriterleri: Yalnız etkin tip ve sürüm önerilir. Varsayılan bölge birden çok kimlik tipini ayırır. Belirsiz kimlik metin alanında hassas kalır. Seçenek, tablo sütunu ve kutular kaybolmaz. Geçerli tablo tekrar tipinde tablo görünümünü alır. Eksik tip ve boş liste kullanıcı incelemesi gerektirir.
- Doğrulama: Beş odaklı test etkin sürüm, bölgesel seçim, hassas metin, tablo sürdürme ve kaynak kutularını doğruladı. Sunucu, SDK ve eklenti tip denetimleri geçti.

### P5-T05c — PDF rasterında sayfa ve görüntü boyutunu sınırla
- [x] Durum
- Bağımlılık: P5-T05a, P4-T05b
- Referans: §2.4.a, `phase-4 §2.2`, ADR 0637
- Dosyalar: özel renderer raster sözleşmesi, SDK ve çekirdek renderer taşıması, Chromium ve Poppler testi
- Kabul kriterleri: Kaynak PDF sınırı piksel üretiminden önce uygulanır. 150 dpi çıkış küçültülürken uzun kenar en çok 2.000 piksel olur. Küçük raster büyütülmez. Mevcut sıra, fiziksel ölçüler ve varsayılan çözünürlük korunur.
- Doğrulama: Altı çekirdek ve yerel Chromium/Poppler testi kaynak sayfası sınırını, değişmeyen A4 rasterını ve 2.000 piksele inen Legal sayfasını doğruladı.

### P5-T05d — Hazırlanmış görüntülerden form yapısını çıkar
- [x] Durum
- Bağımlılık: P5-T01a, P5-T05a
- Referans: §2.4.a, ADR 0639
- Dosyalar: sürümlü sayfa istemi, görsel sayfa çözümleyici ve odaklı testler
- Kabul kriterleri: Her sayfa aynı gateway ve ayrı model isteğiyle işlenir. VLD ve çıktı bayt sınırı uygulanır. Geçersiz sayfa bir kez yeniden istenir, ardından iş durur. Başarılı sayfalar sırayla bildirilir. İptal edilen iş yeni model çağrısı yapmaz.
- Doğrulama: Sekiz odaklı test başarılı sayfa sırası, yalnız başarısız sayfanın yeniden denenmesi, bayt sınırı ve iptali doğruladı.

### P5-T05d2 — Görsel modelin alan türlerini ve kutularını açıkça iste
- [x] Durum
- Bağımlılık: P5-T05d
- Referans: §2.4.a, ADR 0646
- Dosyalar: sürümlü görsel istem, sayfa yanıt şeması ve yerel değerlendirme
- Kabul kriterleri: Başlık alan sayılmaz. Belirli türler kendi etiketini taşır. Kutular 0–1.000 arasında sol, üst, sağ ve alt noktalarla alınır. Geçersiz kutu yeniden istenir. Sürüm mevcut alan planına ve kaynak kökenlerine çevrilir.
- Doğrulama: 13 odaklı ve PostgreSQL testi geçti. 1.052 piksel sentetik PDF sayfası gerçek kuruluş sağlayıcısı üzerinden yerel Qwen3-VL ile 69,3 sn içinde okundu. Altı alan doğru tipe ve kutuya sahipti. Bu koşu 25 örneklik eşik değerlendirmesinden ayrıdır.

### P5-T05d3 — Tam çözünürlükte yerel görsel yanıtına süre ver
- [x] Durum
- Bağımlılık: P5-T05d2, P5-T05h
- Referans: §2.1, §2.4.a, ADR 0649
- Dosyalar: Ollama taşıma zaman sınırı, iş kuyruğu sınırı ve test
- Kabul kriterleri: Görsel istek 240 saniye, metin 120 saniye ile sınırlıdır. 150 dpi kaynak çözünürlüğü korunur. İptal, adres eşlemesi ve izinli uçlar korunur.
- Doğrulama: Dört taşıma testi geçti. 120 saniyede süreye takılan 150 dpi sentetik A4 sayfası yeni sınırla tekrar okundu ve altı alan doğru tiplerle döndü.

### P5-T05e — PDF çıkarımını form önerisine dönüştür
- [x] Durum
- Bağımlılık: P5-T05b, P5-T05c, P5-T05d, P5-T04a
- Referans: §2.4.a, ADR 0640
- Dosyalar: PDF hazırlama, alan planı ile form üretim döngüsünü bağlayan servis ve odaklı testler
- Kabul kriterleri: Kaynak PDF 150 dpi, 20 sayfa ve 2.000 piksel sınırından geçer. Çıkarım tek form planında kaynak konumlarıyla kalır. Model mevcut form üretim döngüsünde denetlenen değişiklikler önerir. Üretim taslak kaydetmez ve boş çıkarım form modeline gönderilmez.
- Doğrulama: On bir odaklı test PDF sınırları, köken eşlemesi, boş çıktı ve kontrollerden geçen kayıtsız form önerisini doğruladı.

### P5-T05f — Kağıt PDF kaynağını özel çalışma alanına yükle
- [x] Durum
- Bağımlılık: P5-T05c, P3-T05, P3-T06b
- Referans: §2.4.a, `07 §4.8`, ADR 0642
- Dosyalar: özel dijitalleştirme PDF kaynak ucu ve gerçek PostgreSQL testi
- Kabul kriterleri: Yalnız AI ve form oluşturma yetkisi olan kimlik kendi alanına PDF yükler. Aynı anahtar aynı dosyayı döndürür. Başka çalışma alanının veya kirli dosyanın baytları okunmaz. Yanıt özel depo anahtarını içermez.
- Doğrulama: Gerçek PostgreSQL üzerinde izin, idempotency, çalışma alanı kapsamı, karantina ve temiz kaynak bütünlüğü doğrulandı. Sunucu ve Postgres paketlerinin tip ve lint denetimleri geçti.

### P5-T05g — Dijitalleştirme işini ve kuyruk isteğini birlikte kaydet
- [x] Durum
- Bağımlılık: P5-T05f
- Referans: §2.4.a, `03 §8`, ADR 0643
- Dosyalar: iş tablosu, kuyruk olayı ve kapsamlı PostgreSQL testi
- Kabul kriterleri: Yalnız temiz kaynakla ve aynı çalışma alanı içinde iş açılır. İş kaydı ile kuyruk olayı aynı transaction'dadır. Yalnız isteği yapan etkin kimlik işi okuyabilir. Önceki çalışan denemesinin ilerlemesi yeni denemeyi değiştiremez.
- Doğrulama: Gerçek PostgreSQL üzerinde geri alma, tenant izolasyonu, iş sahibi, kaynak taraması ve iki denemenin ilerleme sınırı doğrulandı. Çekirdek, sunucu ve Postgres tip ve lint denetimleri geçti.

### P5-T05h — PDF dijitalleştirmeyi arka planda çalıştır
- [x] Durum
- Bağımlılık: P5-T05e, P5-T05g
- Referans: §2.4.a, `03 §8`, ADR 0643
- Dosyalar: dijitalleştirme işçisi, kuyruk kaydı ve PostgreSQL testi
- Kabul kriterleri: PDF etkin renderer ile hazırlanır. Sayfa ilerlemesi sırayla saklanır. Kaynak ve yetki yeni model çağrısından ve sonuç yazımından önce doğrulanır. Geçersiz sonuç bir hata kodu bırakır. Form taslağı oluşturulmaz.
- Doğrulama: Gerçek PostgreSQL ve pg-boss ile iki sayfa, sayfa sırası, hazır öneri ve ikinci model çağrısından önce yetkinin geri alınması doğrulandı. On üç odaklı ve entegrasyon testi ile tip ve lint denetimleri geçti.

### P5-T05i — Dijitalleştirme işini HTTP ve ilerleme akışına bağla
- [x] Durum
- Bağımlılık: P5-T05h
- Referans: §2.4.a, `07 §4.8`, ADR 0643
- Dosyalar: oluşturma, durum ve SSE uçları ile yönetim istemcisi
- Kabul kriterleri: İlk kabul idempotenttir. Sayfa ilerlemesi yeniden bağlantıda okunur ve yetki tekrar doğrulanır. Son öneri yalnız başarılı işte okunur. Ham kaynak, sağlayıcı çıktısı ve depolama anahtarı API yanıtına girmez.
- Doğrulama: Gerçek PostgreSQL ve yönetim SDK’sı üzerinde ilk kabul, idempotency, canlı ilerleme, yeniden bağlantı ve açık akışta yetki iptali doğrulandı. 38 odaklı ve entegrasyon testi ile tip ve lint denetimleri geçti.

### P5-T05ia — Ayrı API sürecinden PDF dijitalleştirme işini kuyruğa al

- [x] Durum
- Bağımlılık: P5-T05i, P7-T14hb
- Referans: §2.4.a, `07 §4.8`, ADR 1594, ADR 1595
- Dosyalar: PDF sağlayıcı denetimi, dijitalleştirme rotası ve PostgreSQL işçi provası
- Kabul kriterleri: Renderer taşıması olmayan API, yapılandırılmış işçi için aynı kuruluş ve çalışma alanındaki temiz PDF'yi kuyruğa alır. İşçi sayfaları işler ve salt öneri döndürür. Etkin olmayan PDF sağlayıcısı reddedilir. Görsel ve DOCX işleri renderer gerektirmez.
- Doğrulama: Paylaşımlı ve atanmış PostgreSQL hedeflerinde işçi iki sayfayı işledi, ilerlemeyi yayımladı ve taslak yazmadan öneri döndürdü. Ayrı API senaryosu yerel renderer olmadan kabulü, yeniden oynatmayı ve devre dışı sağlayıcı reddini sınadı. On PostgreSQL testi ile paketlenmiş ve Vite ortamlarındaki altı PDF, tarama ve DOCX Chromium akışı geçti.

### P5-T05j — Yeni form ekranından PDF yükle ve öneriyi incele
- [x] Durum
- Bağımlılık: P5-T05i, P2-T17d2
- Referans: §2.4.a, `07 §4.8`, ADR 0644
- Dosyalar: yönetim form oluşturma ekranı, PDF seçim paneli, ortak öneri önizlemesi ve Chromium akışı
- Kabul kriterleri: PDF klavye ile veya sürükleyerek seçilir. Tarama ve sayfa ilerlemesi görünür. Aynı kullanıcı ve çalışma alanı aynı sekmeden yarım kalan işe dönebilir. Önizleme hazır olduğunda kullanıcı mevcut onaylı form oluşturma yoluyla taslağı açabilir.
- Doğrulama: Dört Chromium akışı üretim ve Vite modunda geçti. PDF yükleme ve form oluşturma gerçek PostgreSQL üzerinde çalıştı. Kayıtlı model yanıtıyla 390 piksel görünümde sayfa ilerlemesi, pencereden çıkma ve aynı işe dönme doğrulandı.

### P5-T05k — İncelenen PDF işini oluşturulan taslağa bağla
- [x] Durum
- Bağımlılık: P5-T05j
- Referans: §2.4.a, `03 §8`, `07 §4.4`, ADR 0645
- Dosyalar: iş ve form bağlantısı, form oluşturma ucu, yönetim istemcisi ve PostgreSQL testleri
- Kabul kriterleri: Yalnız işi başlatan yetkili kimlik aynı çalışma alanında hazır öneriyi açar. İstemci iş kimliğini iletir. Eşzamanlı tekrar aynı formu döndürür ve bağlantı ilk taslakla birlikte yazılır.
- Doğrulama: Eşzamanlı iki kabul aynı formu döndürdü. Başka çalışma alanı kaynağı kullanamadı. Gerçek PostgreSQL üzerinde form işlemi, kaynak bağlantısı, migration ve dört Chromium akışı geçti.

### P5-T05l — Kaynak kutularını özel PDF yerleşim taslağına dönüştür
- [x] Durum
- Bağımlılık: P5-T05l1, P5-T05l2, P5-T05l3
- Referans: §2.4.a, `phase-4 §2.4`
- Dosyalar: PDF yerleşim taslağına geçiş ucu, belge tasarımcısı ve Chromium testi
- Kabul kriterleri: İş sahibi aynı formda belge yönetim izniyle kaynağı kopyalar. Eşleşen, basılabilir alanların kutuları fiziksel sayfa ölçülerine çevrilir. Belirsiz veya hassas bağlantılar elle incelenir. Düzenleyici yayımlanmamış yerleşimi açar.

### P5-T05l1 — Doğrulanan PDF kutularını basılabilir alanlara bağla
- [x] Durum
- Bağımlılık: P5-T05k
- Referans: §2.4.a, `phase-4 §2.4`, ADR 0647
- Dosyalar: PDF yerleşim adayları ve sayfa geometrisi testleri
- Kabul kriterleri: Yalnız tekil etiket ve tip eşleşmesi sabit alan kimliği üzerinden güncel taslağa bağlanır. Kaynağın görünür sayfa ölçüleri kullanılır. Hassas, gizli, tekrarlı veya belirsiz alanlar otomatik bağ almaz.
- Doğrulama: İki odaklı test görünür sayfa ölçüleri, onay alanı, değişen anahtar, tekrarlı etiket, hassas ve yeni alanların ayrımını doğruladı. Sunucu tip ve lint denetimi geçti.

### P5-T05l2 — Dijitalleştirilen PDF'yi belge taslağına özel kaynak olarak kopyala
- [x] Durum
- Bağımlılık: P5-T05l1, P4-T08m5c
- Referans: §2.4.a, `07 §4.7`, ADR 0648
- Dosyalar: kapsamlı PDF kaynak bağlantısı, yönetim ucu, SDK ve gerçek PostgreSQL testi
- Kabul kriterleri: Yalnız işi başlatan yetkili belge yöneticisi, aynı form revizyonu için kaynağı kopyalar. Tekrar aynı özel dosyayı döndürür. Kaynak baytları ya da depo anahtarı API yanıtına girmez.
- Doğrulama: Gerçek PostgreSQL üzerinde belge yetkisi, revizyon çakışması, eşzamanlı tek kopya, kaynak bütünlüğü ve şablonun yayımlanmaması doğrulandı. 11 test ve tip/lint denetimi geçti.

### P5-T05l3 — Belge düzenleyicisinde taranmış yerleşimi aç
- [x] Durum
- Bağımlılık: P5-T05l2
- Referans: §2.4.a, `phase-4 §2.4`, ADR 0648
- Dosyalar: PDF yerleşim çalışma alanı ve Chromium testi
- Kabul kriterleri: Kullanıcı önerilen alan kutularını mevcut PDF'de görür. Yerel düzenlemeler ve yayımlanmış şablon kullanıcı eylemi olmadan değiştirilmez.
- Doğrulama: Üç Chromium akışı geçti. Tarama kutusu açıldı, yerel kutu hareketi tekrar açmada korundu ve belge şablonu yayımlanmadı. Yönetim tip ve lint denetimi geçti.

### P5-T05m — Dijitalleştirme için 25 sentetik form üret ve ölç
- [x] Durum
- Bağımlılık: P5-T05d3
- Referans: §2.4.a, §2.6, ADR 0650
- Dosyalar: PDF ve görüntü veri seti, alan eşleme puanı ve değerlendirme komutu
- Kabul kriterleri: 25 form kendi sentetik kaynaklarından yeniden üretilebilir. Alan F1 ve tip doğruluğu gerçek seçili modelde ölçülür. Kayıtlı koşu ağ sağlayıcısına bağlanmadan puanlama ve yanıt doğrulamasını çalıştırır.
- Doğrulama: Kayıtlı koşu 25 dosya ve 126 etiketle geçti. Qwen3-VL 4B referans koşusu 126 alandan 117’sini buldu ve 102’sini doğru tiple eşledi. Zaman sınırına ulaşan bir PDF, kaçırılan beş alan olarak metriğe dahil edildi. `--resume` aynı model ve girdi sürümüyle başarılı sonuçları korur. [Referans raporu](../../ai-evals/digitize-qwen3-vl-4b-instruct.md)

### P5-T05n1 — Tarama görüntüsünü özel çalışma alanına al
- [x] Durum
- Bağımlılık: P5-T05f
- Referans: §2.4.a, `07 §4.8`, ADR 0651
- Dosyalar: özel PNG, JPEG ve WebP yükleme uçları, SDK ve PostgreSQL testi
- Kabul kriterleri: Yalnız yetkili kimlik 8 MiB'a kadar görüntü yükler. Dosya türü doğrulanır, görsel üstverisi temizlenir ve tarama uygulanır. Aynı alan ve anahtarla aynı yükleme önceki kimliği döndürür.
- Doğrulama: Gerçek PostgreSQL ve HTTP akışında yeni PNG üstveriden arındırıldı, tekrar istek aynı kimliği döndürdü, tür uyuşmazlığı ve farklı çalışma alanı reddedildi. Tip ve lint denetimi geçti.

### P5-T05n2 — On görüntüyü seçilen sırada dijitalleştir
- [x] Durum
- Bağımlılık: P5-T05n3, P5-T05n4
- Referans: §2.4.a, ADR 0651, ADR 0652
- Kabul kriterleri: En çok 10 temiz görüntü ve seçilen sıra korunur. Başka çalışma alanının görüntüsü okunmaz. Görsel iş PDF renderer beklemeden ilerler.

### P5-T05n3 — Sıralı görüntü işini API ve işçiye bağla
- [x] Durum
- Bağımlılık: P5-T05n1, P5-T05i
- Referans: §2.4.a, `03 §8`, `07 §4.8`, ADR 0652
- Dosyalar: iş girdisi, sıralı kaynak kayıtları, işçi, SDK ve PostgreSQL testi
- Kabul kriterleri: 1–10 durağan görüntü kabul edilir. Sayfa sırası model isteği ve ilerlemede korunur. Çalışma alanı, izin ve temiz durum her kaynak için doğrulanır. PDF işleri önceki girdisini korur.
- Doğrulama: PostgreSQL ve pg-boss ile ters sıradaki WebP ve PNG aynı sırada ulaştı. PDF renderer kapalıyken iş taslak üretti. Yabancı çalışma alanı, yinelenen kimlik ve iş sırasında yeniden karantinaya giren sayfa reddedildi. 13 PostgreSQL ve şema testi geçti.

### P5-T05n4 — Yeni form penceresinde tarama sayfalarını sırala
- [x] Durum
- Bağımlılık: P5-T05n3, P5-T05j
- Referans: §2.4.a, ADR 0652
- Dosyalar: yeni form penceresi, iş oturumu, yerelleştirme ve Chromium testi
- Kabul kriterleri: Kullanıcı görüntü ekler, sayfa sırasını değiştirir, tarama ve iş ilerlemesini görür ve öneriyi taslak olarak açar. Dar ekranda sayfa sırası klavye ve dokunmayla yönetilebilir.
- Doğrulama: Dört Chromium akışı 390 pikselde üretim ve Vite ortamlarında geçti. On bir sayfa reddedildi. Sayfa kaldırma dokunmayla, yer değiştirme klavyeyle yapıldı. Son sıra özel yükleme ve iş girdisine ulaştı, yeniden açılan işten düzenlenebilir taslak oluşturuldu.

### P5-T05o1 — DOCX ana metnini sınırlı OOXML okuyucuyla çıkar
- [x] Durum
- Bağımlılık: P5-T05a
- Referans: §2.4.a, ADR 0653
- Dosyalar: ortak ZIP dizini okuyucusu, DOCX arşiv ve metin çıkarıcısı, Node testleri
- Kabul kriterleri: Standart ve katı WordprocessingML ana belge XML’i okunur. Görünür paragraflar, sekmeler, satır sonları ve tablo sütunları sırayı korur. Sınırları aşan veya bozuk dosya reddedilir.
- Doğrulama: Standart ve katı WordprocessingML, sıkıştırılmış ve depolanmış girdiler, Türkçe metin ve tablo sırası doğrulandı. DOCX ve mevcut dosya türü okuyucusunda 21 Node testi, tip ve lint denetimi geçti.

### P5-T05o2 — Özel DOCX kaynağını metin tabanlı dijitalleştirme işine bağla
- [x] Durum
- Bağımlılık: P5-T05o1, P5-T05n3
- Referans: §2.4.a, ADR 0653
- Dosyalar: özel DOCX yükleme, sıralı metin çıkarımı, işçi, SDK ve PostgreSQL testi
- Kabul kriterleri: Güncel çalışma alanı izni ve temiz dosya doğrulanır. Modele yalnız sınırlandırılmış metin gider. PDF renderer ve görsel model gerekmez. Öneri var olan iş ve taslak akışından kabul edilir.
- Doğrulama: Gerçek PostgreSQL ve pg-boss ile özel DOCX yüklemesi, çalışma alanı sınırı, düz metin model girdisi, geometrisiz öneri ve taslağa geçiş geçti. PDF renderer kapalıydı. Toplam 49 Node, PostgreSQL, ZIP ve şema testi geçti.

### P5-T05o3 — Yeni form penceresinden DOCX taslağı oluştur
- [x] Durum
- Bağımlılık: P5-T05o2, P5-T05n4
- Referans: §2.4.a, ADR 0653
- Dosyalar: yeni form penceresi, yerelleştirme, Chromium testi
- Kabul kriterleri: Tek DOCX seçilir, güvenlik taraması ile inceleme durumu görünür ve öneri form düzenleyicide açılır.
- Doğrulama: PDF, sıralı tarama ve DOCX için altı Chromium akışı üretim ve Vite ortamlarında geçti. DOCX isteği özel yüklemeden önizlemeye, ardından düzenlenebilir taslağa geçti. Form adı öneri hazır olduğunda açıldı.

### P5-T06 — Doğal dilde kural ve ifade açıklayıcı
- [x] Durum
- Bağımlılık: P5-T03
- Referans: §2.4.b
- Dosyalar: `packages/engine/src/explain-text/*` (deterministik metinleştirici, `tr` ve `en`), `apps/server/src/services/ai/rule.ts`, `packages/builder-react/src/logic/describe-rule.tsx`
- İş: kural üretimi, doğrulama döngüsü, ifadeden metne açıklayıcı.
- Kabul kriterleri: Açıklayıcı görsel alt kümedeki tüm ifadeler için anlamlı cümle üretir (snapshot testleri); eval eşiği.
- Doğrulama: Görsel kural açıklamaları iki dilde sınandı. Qwen3 4B ikinci istemle 77/80 (%96,25) davranış eşleşmesi verdi ve %90 referans eşiğini geçti.

### P5-T06a — Görsel kuralları düzenlerken Türkçe ve İngilizce açıkla
- [x] Durum
- Bağımlılık: P2-T10
- Referans: §2.4.b, `05 §3`, `phase-2 §2.3`, ADR 0608
- Dosyalar: `packages/engine/{package.json,src/explain-text/*}`, `packages/builder-core/src/{index.ts,client/visual-rule.ts}`, `packages/builder-react/src/{builder.tsx,rule-panel.tsx,visual-rule-form.tsx,logic/rule-explanation.tsx}`, `apps/admin/locales/{en,tr}.json`, `packages/postgres/src/builder-editor.integration.test.ts`
- İş: mevcut WFX AST'sini kural özeti olarak göster. Görsel koşul henüz tamamlanmadıysa özet gösterme; metin taslağı için desteklenmeyen geçerli ifadeyi işaretle.
- Kabul kriterleri: karşılaştırmalar, üyelik, boşluk denetimi ve iç içe mantık iki dilde açıklanır; görünürlük kuralı kaydedilmeden önce ve ifade sekmesinde değişirken Chromium'da güncellenir; runtime engine gzip sınırı korunur.
- Doğrulama: İki dilde 18 senaryo Node ve Chromium'da geçti. Gerçek PostgreSQL üzerinde üretim ve Vite editöründe iki tarayıcı akışı geçti. Engine 24927 bayt gzip.

### P5-T06b — Kaydedilmiş form taslağı için AI kural önerisi döndür
- [x] Durum
- Bağımlılık: P5-T06a, P5-T03c1, P5-T03e
- Referans: §2.4.b, `07 §4.8`, ADR 0611
- Dosyalar: `packages/schema/src/{ai-rule,index}.ts`, `packages/{kernel,sdk-js}/src/index.ts`, `packages/builder-core/src/client/visual-rule.ts`, `apps/server/src/services/ai/{builder-routes,rule,rule.test,prompts/builder.rule/1.md}`, `packages/postgres/src/builder-ai.integration.test.ts`, `docs/specs/07-api.md`
- İş: doğrulanmış tek WFX koşulu ve sunucudan üretilen açıklamayı yetkili uçtan dön. Geçersiz model önerisi için iki düzeltme hakkı ver.
- Kabul kriterleri: Hatalı veya döngüsel koşul kaydedilmez. Üç geçersiz model çıktısı sonunda deneme durur. Yetkisiz ve eski revizyonlar modeli çağırmaz. Eşzamanlı taslak değişikliği eskimiş öneriyi döndürmez. Kabul edilen çıktı istemciye bir öneri olarak kalır.
- Doğrulama: Üç odaklı model döngüsü ve gerçek PostgreSQL HTTP akışı geçti. 2382 genel test ve altı süre testi geçti.

### P5-T06c — Kuralı tarif et, incele ve açıkça uygula
- [x] Durum
- Bağımlılık: P5-T06b
- Referans: §2.4.b, ADR 0615
- Dosyalar: builder rule paneli ve `logic/describe-rule.tsx`, ortak AI kural işlem üreticisi, yönetim istemcisi ve yerelleştirme, builder Chromium testleri
- İş: mevcut mantık ayarında tarif, WFX önizleme ve ayrı uygulama adımı sağla. Taslak revizyonu değişince onayı kapat.
- Kabul kriterleri: Yalnız yetkili kullanıcı doğal dil işlevini görür. Öneri kaydetmeden okunabilir ve eski öneri uygulanamaz. Kabul sonrası bir `source: ai` işlemi yazılır ve geri alınabilir.
- Doğrulama: Gerçek PostgreSQL üzerinde üretim ve Vite kipinde iki Chromium akışı önizleme, eski revizyon koruması ve geri almayı doğruladı. 2391 genel ve altı süre testi geçti.

### P5-T06d — 80 kural tarifini beklenen davranışla ölç
- [x] Durum
- Bağımlılık: P5-T06b, P5-T06c, P5-T04a
- Referans: §2.4.b, §2.6, ADR 0654
- Dosyalar: Türkçe ve İngilizce kural vakaları, WFX doğruluk tablosu, değerlendirme komutu ve rapor
- Kabul kriterleri: 80 tarif aynı üretim kural akışından geçer. Her koşul, eşik, karşı örnek ve varsa boş değer için beklenen davranışı taşımalıdır. Aynı davranışı veren farklı ifadeler kabul edilir. Kayıtlı koşu gerçek model puanı olarak raporlanmaz.
- Doğrulama: Üretim kural akışından geçen 80 kayıtlı önerinin tamamı beklenen davranışı verdi. İlk Qwen3 4B yerel koşusu 58/80 (%72,5) davranış eşleşmesi verdi. Beklenen eşik %90. Gerçek PostgreSQL üzerindeki ikinci koşuda 77/80 (%96,25) eşleşerek eşiği geçti. [İlk model raporu](../../ai-evals/builder-rule-qwen3-4b-instruct-v1.md) ve [ikinci istem raporu](../../ai-evals/builder-rule-qwen3-4b-instruct-v2.md).

### P5-T06e — Sabit seçenek üyeliğini açıklayıp görsel kurala aç
- [x] Durum
- Bağımlılık: P5-T06a, P5-T06b
- Referans: §2.4.b, ADR 0658
- Dosyalar: engine açıklayıcı, görsel kural okuyucusu, AI kural doğrulama testi
- Kabul kriterleri: Alanın bir sabit listedeki değerlerden biri olup olmadığı iki dilde açıklanır. Görsel kurala dönüştürme boş ve sınır değerlerin davranışını korur. Dinamik değerler ve açıklanamayan listeler mevcut denetimden geçmez.
- Doğrulama: Engine, görsel kural okuyucusu ve üretim öneri doğrulamasındaki 50 test geçti.

### P5-T06f — Kural isteminde kesin sınırları ve boş yanıtları açıkla
- [x] Durum
- Bağımlılık: P5-T06b, P5-T06e
- Referans: §2.4.b, ADR 0662
- Dosyalar: sürümlü kural istemi, sunucu kural servisi ve istem denetimi
- Kabul kriterleri: Üretim ikinci istemi kullanır ve denemede sürümü bildirir. İstem dahil ve hariç sınırları, tek değer üyeliğini, `false` ile boş değer farkını ve aralık dışı koşulunu açıkça örnekler. Mevcut AST denetimi değişmez.
- Doğrulama: Dört sunucu testi ve 80 kayıtlı davranış vakası geçti. JSON ve Markdown istem sürümünü kaydetti.

### P5-T07 — Öneri linter'ı
- [x] Durum
- Bağımlılık: P5-T03
- Referans: §2.4.c
- Dosyalar: `plugins/core-lints/*` (kural tabanlı), `apps/server/src/services/ai/lint.ts`, `packages/builder-react/src/lint-panel/*`
- İş: kural tabanlı lint'ler, AI incelemesi, öneri paneli ve hayalet uygulama.
- Kabul kriterleri: Her kural tabanlı lint için olumlu/olumsuz test.
- Doğrulama: P5-T07a–e kapsamında her yerel denetimin olumlu ve olumsuz vakaları, açık taslağın güncellenmesi ve model önerisinin ayrı onayla uygulanması doğrulandı.

### P5-T07a — Standart form önerilerini builder eklentisinde kaydet
- [x] Durum
- Bağımlılık: P2-T10
- Referans: §2.4.c, `04 §7`, `06 §4`, ADR 0609
- Dosyalar: `plugins/core-lints/*`, `pnpm-lock.yaml`
- İş: eksik etiket, tekrar eden etiket, uzun sayfa, sabit gizli zorunlu alan ve tek seçenekli statik select için SDK kayıtlarını oluştur. Editörde yükleme, ek denetimler ve model incelemesi sonraki alt görevlerdedir.
- Kabul kriterleri: Her katkı olumlu ve olumsuz şemalarda beklenen önerileri verir. Geçersiz ara taslaklar, varsayılmayan diller ve dinamik seçenekler yanlış öneri üretmez. Paket builder girdisiyle yapım ve manifest denetiminden geçer.
- Doğrulama: Beş odaklı öneri testi, paket yapımı ve manifest denetimi geçti. 2379 genel ve altı süre testi geçti.

### P5-T07b — Yapısal önerileri açık form taslağında göster
- [x] Durum
- Bağımlılık: P5-T07a
- Referans: §2.4.c, `07 §4.4`, ADR 0612
- Dosyalar: builder kataloğu ve doğrulanmış eklenti girdileri, admin builder yükleyicisi, `packages/builder-react/src/lint-panel/*`, standart dağıtım ve Chromium entegrasyon testleri
- İş: doğrulanmış ve etkin builder lint paketlerini form editöründe yükle. Yerel taslak için önerileri Türkçe ve İngilizce göster. Alan ve sayfa hedeflerini mevcut editör gezinmesine bağla.
- Kabul kriterleri: Etkin kuruluşun önerileri gerçek Chromium akışında görülür, alan etiketinin düzenlenmesiyle kaybolur ve yayın doğrulaması değişmez. Hatalı veya kapalı bir eklenti editörün açılışını engellemez. Model isteği gönderilmez.
- Doğrulama: Gerçek PostgreSQL üzerinde üretim ve Vite kipinde iki Chromium akışı yeniden denemeyi, canlı taslağı, yetkiyi ve yayın denetiminden bağımsızlığı doğruladı. Yeni kuruluş varsayılanı gerçek PostgreSQL ile sınandı. 2391 genel ve altı süre testi geçti.

### P5-T07c — Gizlilik ve para hesabı için yerel önerileri tamamla
- [x] Durum
- Bağımlılık: P5-T07b
- Referans: §2.4.c, `05 §5`, `06 §4`, ADR 0617
- Dosyalar: `plugins/core-lints/src/builder*`, SDK builder lint sözleşmesi, editör katalog bağlantısı
- Kabul kriterleri: Hassas alan işareti ile etkin tip ve sürümün PII işareti tanınır. Kullanılamayan onay kutusu öneriyi kaldırmaz. Geçerli onay metni yeterlidir. Yuvarlanmayan çarpma ve bölmeler para hesabında öneri verir. Korunan hesap, basit değer ve ayrıştırılamayan ara taslak öneri üretmez.
- Doğrulama: Yedi eklenti testi ve paket uygunluk denetimi geçti. Gerçek PostgreSQL üzerinde üretim ve Vite kipinde iki Chromium akışı katalog PII işareti ile onay kutusunu doğruladı. 2397 genel ve altı süre testi geçti.

### P5-T07d — Kaydedilmiş formu AI ile incele
- [x] Durum
- Bağımlılık: P5-T03e, P5-T07c
- Referans: §2.4.c, `07 §4.8`, ADR 0633
- Dosyalar: sürümlü inceleme istemi, VLD sözleşmesi, sunucu çözümleyici ve HTTP rotası, SDK
- Kabul kriterleri: Yalnız yetkili kullanıcı doğru revizyon ve etkin dille modeli çağırır. Geçersiz alan ve koruma denetimi uygulanamayan öneri yazamaz. Yinelenen öneri tek görünür. Yanıt taslak veya yayımlanmış sürüm oluşturmaz.
- Doğrulama: Gerçek PostgreSQL üzerinde izin, kuruluş sınırı, dil, eşzamanlı revizyon, yinelenen öneri, WFX koruması ve yazılmayan taslak doğrulandı.

### P5-T07e — Form incelemesini editörde karşılaştır ve uygula
- [x] Durum
- Bağımlılık: P5-T07d
- Referans: §2.4.c, ADR 0634
- Dosyalar: öneri iletişim kutusu, yönetim istemcisi, Türkçe ve İngilizce metinler, Chromium
- Kabul kriterleri: Yalnız yetkili kullanıcı isteği başlatır. Öneri gelmesi taslağı değiştirmez. Tek satır önizlenip açık eylemle uygulanır. Eski revizyon ve kaydedilmemiş taslak uygulamayı engeller. Geri alma kayıtlı metni getirir. 390 pikselde düzen taşmaz.
- Doğrulama: Dört gerçek PostgreSQL ve Chromium senaryosu üretim ve Vite kipinde izin, seçili metni önizleme, eski revizyon, kayıt, 390 piksel düzen ve geri almayı doğruladı.

### P5-T08 — Çeviri
- [x] Durum
- Bağımlılık: P5-T03
- Referans: §2.4.d
- Dosyalar: `apps/server/src/services/ai/translate.ts`, `packages/builder-react/src/translation/ai-translate.tsx`, sözlük ayar ekranı
- İş: toplama, gruplama, koruma kuralları, doğrulama, inceleme ekranı, sözlük.
- Kabul kriterleri: Interpolasyon korunumu %100 (eval).
- Doğrulama: P5-T08i yerel modelde 900 çeviride %100 ifade ve bağlantı hedefi korunumu sağladı.

### P5-T08a — Çeviri önerisinde ifade ve bağlantı hedeflerini doğrula
- [x] Durum
- Bağımlılık: P2-T10
- Referans: §2.4.d, `04 §2`, ADR 0613
- Dosyalar: `packages/builder-core/src/ai/{translation-text,translation-text.test,index}.ts`
- İş: Çeviri döngüsünün yeniden deneme bilgisi ve önizleme denetimi için deterministik karşılaştırmayı paylaş.
- Kabul kriterleri: Birden çok ve yinelenen interpolasyonlar, tırnaklı WFX ve Markdown bağlantı hedefleri korunur. Dil gereği sıralama değişebilir. Yeni, kayıp veya değişen öğe kendi hatasını verir.
- Doğrulama: Üçer odaklı test Node ve Chromium’da geçti. 2391 genel ve altı süre testi geçti.

### P5-T08b — Formun çevrilebilir metinlerini ortak kaynaktan çıkar
- [x] Durum
- Bağımlılık: P5-T08a
- Referans: §2.4.d, `04 §2, §4–5`, ADR 0618
- Dosyalar: `packages/schema/src/checks/*`, `packages/builder-core/src/ai/translation-sources*.ts`
- Kabul kriterleri: Sayfa, alan, doğrulama, seçenek, onay, baskı ve durum metinleri deterministik yol ve kaynakla bulunur. Sadece etkin katalogdaki belirtilen tip/sürüm katkıları eklenir. Boş, veri veya ifade değerleri dışarıda kalır. Varsayılan dil ve hedef dil değerleri ayrı kalır. Mevcut yerelleştirme tanıları korunur.
- Doğrulama: Yapısal doğrulama ve metin taraması Node ve Chromium’da toplam 18 odaklı testten geçti. 2397 genel ve altı süre testi geçti.

### P5-T08c — Model çevirisinde metinleri grupla ve hatalı satırları yeniden iste
- [x] Durum
- Bağımlılık: P5-T08b, P5-T03e
- Referans: §2.4.d, ADR 0613, ADR 0619
- Dosyalar: `apps/server/src/services/ai/{translate,translate.test,prompts/builder.translate/1.md}`
- Kabul kriterleri: 101 satır birden fazla istek doğurur. Kayıp veya yinelenen kimlik, bozuk interpolasyon, bağlantı hedefi ve hedef dildeki sözlük terimi için yalnız ilgili satır yeniden istenir. Yabancı kimliklerden değer üretilmez. Üç geçersiz deneme tam işlemi durdurur. İptal ve sağlayıcı hatası korunur.
- Doğrulama: Üç odaklı testte 101 satır, yeniden deneme, sözlük ve iptal sınandı. TypeScript, lint, 2406 genel ve altı süre testi geçti.

### P5-T08d — Onaylanan çeviri satırlarından taslak işlemlerini oluştur
- [x] Durum
- Bağımlılık: P5-T08b, P5-T08c
- Referans: §2.4.d, `phase-2 §2.1`, ADR 0622
- Dosyalar: `packages/builder-core/src/ai/translation-operations*.ts`
- Kabul kriterleri: Yalnız bizzat seçilen ve geçerli keşif kimliğine sahip satırlar yazılır. Bozuk interpolasyon, bağlantı, yabancı kimlik, yapılandırılmamış dil ve yinelenen satır reddedilir. Aynı alanın farklı dilleri tek düzenleme olarak kalır. Seçenek değerleri, bildirim tetikleri ve seçilmeyen diller korunur. 128 işlem sınırı geçilemez.
- Doğrulama: Üç odaklı senaryo seçim, kaynak koruması ve 128 işlem sınırını doğruladı. Node ve Chromium dahil 2406 genel ve altı süre testi geçti.

### P5-T08e — Kaydedilmiş taslak için çeviri önerisini HTTP ve SDK'da aç
- [x] Durum
- Bağımlılık: P5-T08c, P5-T08d
- Referans: §2.4.d, `07 §4.8`, ADR 0623
- Dosyalar: çeviri önerisi HTTP işleyicisi, paylaşılan VLD sözleşmesi, SDK, gerçek PostgreSQL testi
- Kabul kriterleri: Yalnız aynı kuruluşta AI kullanabilen çalışma alanı editörü isteyebilir. Bilinmeyen kimlik ve hedef dil model çağırmaz. Eşzamanlı taslak değişikliğinde öneri reddedilir. Geçerli yanıt açık revizyona bağlı kalır ve taslak kaydı oluşturmaz.
- Doğrulama: Gerçek PostgreSQL üzerinde izin, çalışma alanı, bilinmeyen kaynak, revizyon çakışması ve kayıtsız öneri doğrulandı.

### P5-T08f — Editörde çevirileri karşılaştır ve seçerek uygula
- [x] Durum
- Bağımlılık: P5-T08e, P2-T08bc
- Referans: §2.4.d, ADR 0624
- Dosyalar: builder dil ayarları ve AI çeviri paneli, yönetim istemcisi, iki dilde metinler, Chromium
- Kabul kriterleri: Yalnız yetkili kullanıcı seçenekleri görür. Öneri almadan kayıt oluşmaz. Kaynak ve düzenlenebilir öneri yan yana görünür, 390 pikselde alt alta yerleşir. Geçersiz veya eski öneri uygulanamaz. Yalnız seçilen geçerli metinler tek AI işlemi olur ve normal geri alma ile döner.
- Doğrulama: Üretim ve Vite kiplerinde PostgreSQL ile Chromium iki başarılı akışta masaüstü ve 390 piksel düzeni, seçim, çakışma ve geri almayı doğruladı.
- Tarayıcı sınaması öneri öncesi revizyonu hedef dil PostgreSQL'e kaydedildikten sonra okur. Uygulama sonrasında kaydedilen AI revizyonunu bekler.

### P5-T08g — Kuruluş çeviri sözlüğünü yönet
- [x] Durum
- Bağımlılık: P5-T08e, P5-T12a
- Referans: §2.4.d, `07 §4.8`, ADR 0625
- Dosyalar: kuruluş AI ayarları HTTP şeması ve SDK, yönetim sözlük düzenleyicisi, PostgreSQL testi
- Kabul kriterleri: Yalnız kuruluş yöneticisi sözlüğü yazar. ETag çakışması önceki ayarları korur. Yinelenen veya geçersiz terimler reddedilir. Model ve sağlayıcı seçimini güncellemek veya kapatmak sözlüğü silmez. İstemci sözlük değişikliklerini aynı ayar kaydından okur.
- Doğrulama: Üç PostgreSQL senaryosu sözlük yönetimini doğruladı. Bunlardan biri 390 pikselde Chromium üzerinden ayarları düzenledi.

### P5-T08h — 300 metin ve üç dil için kayıtlı çeviri değerlendirmesi
- [x] Durum
- Bağımlılık: P5-T04, P5-T08c
- Referans: §2.6, ADR 0626
- Dosyalar: çeviri sentetik veri seti, kayıtlı koşucu ve rapor, AI değerlendirme komutu
- Kabul kriterleri: 300 farklı kaynak metnin üç hedef dilde 900 satırı işlenir. İfade ve bağlantı korunumu ile uzunluk uyarıları iki çıktı biçiminde eşleşir. Sağlayıcı ağına başvurulmaz. İki koşu byte düzeyinde aynı raporları üretir.
- Doğrulama: Her koşuda 900 satır ve dokuz kayıtlı istek işlendi. İki JSON ve iki Markdown çıktısı eşleşti, ifade ve bağlantı korunumu %100. Ortak doğrulamada 2408 genel ve altı süre testi geçti.

### P5-T08i — Üç dilde 900 çeviriyi referans modelde ölç
- [x] Durum
- Bağımlılık: P5-T08h, P5-T01
- Referans: §2.6, ADR 0655
- Dosyalar: ortak sentetik çeviri seti, özel model koşusu, değerlendirme komutu ve rapor
- Kabul kriterleri: 300 kaynak metin üç hedef dil için üretim çeviri doğrulamasından geçer. Eksik satırlar başarı sayılmaz. Rapor model özetini, gelen satırları, ifade ve bağlantı korunumunu ve uzunluk uyarılarını gösterir. Kayıtlı koşunun sonuç biçimi korunur.

- Ara doğrulama: İlk 100 satırlık gruplarla yerel referansta dokuz sağlayıcı çağrısı da süreyi doldurdu ve 900 metinde yanıt alınamadı. 20 satırlık yeni grup ayrı ölçülür. [İlk yerel model raporu](../../ai-evals/builder-translate-qwen3-4b-instruct-100-row-baseline.md)
- Doğrulama: Gerçek PostgreSQL ve yerel Qwen3 4B, 20 metne kadar gruplarla 60 çağrıda 900/900 çeviri üretti. Tüm WFX ifadeleri ve bağlantı hedefleri korundu. Türkçe grupta bir uzunluk uyarısı kaydedildi. [Yerel model raporu](../../ai-evals/builder-translate-qwen3-4b-instruct-20-row-reference.md)

### P5-T08j — Yerel çeviri üretimini küçük gruplara böl
- [x] Durum
- Bağımlılık: P5-T08c
- Referans: §2.4.d, §2.6, ADR 0668
- Dosyalar: çeviri üretim servisi, test ve referans raporu
- Kabul kriterleri: Her model çağrısı en fazla 20 kaynak satır taşır. Girdi sırası ve koruma kuralları aynı kalır. Referans koşusu üretimle aynı grup boyutunu raporlar.
- Doğrulama: Çeviri gruplaması ve raporu dört testten geçti. Kayıtlı 900 çeviride ifade ve bağlantı koruması sağlandı.

### P5-T09 — PDF şablonu üretimi
- [x] Durum
- Bağımlılık: P5-T03e, P5-T09a, P5-T09b, P5-T09c, P5-T09d
- Referans: §2.4.e, `phase-4 §2.4`
- Dosyalar: `apps/server/src/services/ai/template.ts`, `plugins/pdf-designer/src/builder/ai-generate.tsx`
- İş: üretim, doğrulama, tasarımcıda açma.
- Kabul kriterleri: 10 talimatlık sette üretilen şablonların tamamı şemadan geçer ve render olur.
- Doğrulama: Kayıtlı ve yerel Qwen3 4B koşularındaki onar talimatın tamamı Chromium PDF ve okunabilir metin üretti. Canlı demoda öneri ayrı taslak olarak yayımlandı.

### P5-T09a — Etkin PDF tasarım şemasından düzen öner
- [x] Durum
- Bağımlılık: P5-T03c1, P5-T03e, P4-T06j
- Referans: §2.4.e, `phase-4 §2.4`, ADR 0628
- Dosyalar: `apps/server/src/services/ai/{template,template.test,prompts/template.generate/1.md}`
- Kabul kriterleri: Model etkin eklentinin JSON Schema açıklamasını görür. Geçersiz yerleşim, boş gövde ve tanınmayan yükleme kimliği öneri olamaz. Yalnız tamamlanmış geçersiz çağrı yeniden denenir. Taslak ve şablon kaydı üretilmez.
- Doğrulama: İki odaklı senaryo kayıtlı katkının şemasını, yeniden denemeyi, boş gövdeyi ve iptali doğruladı.

### P5-T09b — Kaydedilmiş formdan PDF önerisini HTTP ve SDK'da aç
- [x] Durum
- Bağımlılık: P5-T09a, P4-T07a
- Referans: §2.4.e, `07 §4.8`, ADR 0629
- Dosyalar: PDF öneri HTTP rotası, SDK ve gerçek PostgreSQL testi
- Kabul kriterleri: Kuruluş ve çalışma alanı izinleri olmadan model çağrılmaz. Yanlış revizyon, etkin olmayan PDF katkısı ve formda bulunmayan dil reddedilir. Geçerli öneri mevcut belge önizleme işleyicisinde render olur ve şablon sürümü oluşturmaz.
- Doğrulama: İki gerçek PostgreSQL belge senaryosu geçti. Yetki, dil, revizyon ve etkin katkı denetimleri modelden önce çalıştı. Öneri gerçek belge önizleme işleyicisinden geçti ve kayıt oluşturmadı.

### P5-T09c — PDF tasarımcısında AI önerisini yeni taslakta aç
- [x] Durum
- Bağımlılık: P5-T09b
- Referans: §2.4.e, ADR 0630
- Dosyalar: PDF tasarımcısı, AI talimat iletişim kutusu, Chromium
- Kabul kriterleri: Yalnız yetkili kullanıcı AI iletişim kutusunu açar. Üretim iptal edilebilir ve öneri açılana kadar tasarım değişmez. Öneri yeni önizlemede görünür ve yalnız yayımlama eylemi bir şablon kaydeder. Eski yayımlanan sürüm değişmez. Mobilde taşma ve klavye odağı kaybı olmaz.
- Doğrulama: 390 piksel Chromium testi iptal ve klavye odağını doğruladı. Paketli demo ayrı bir düzeni gerçek Chromium ile önizleyip yayımladı ve önceki sürümü korudu. Ortak doğrulamada 2414 genel ve altı süre testi geçti.

### P5-T09d — On PDF tasarım talimatını üretim ve baskıda değerlendir
- [x] Durum
- Bağımlılık: P5-T09a, P5-T09b
- Referans: §2.4.e, §2.6, ADR 0631
- Dosyalar: PDF düzen değerlendirmesi, sentetik talimatlar, değerlendirme komutu
- Kabul kriterleri: On PDF önerisi gerçek katkı ve veritabanı üzerinden şemadan geçer. Chromium her önerinin PDF dosyasını, en az bir görüntülenebilir sayfasını ve okunabilir metnini üretir. Kayıtlı ve gerçek model sonuçları farklı raporlanır. Referans çıktısı başarısız vakaları belirtir.
- Doğrulama: `pnpm ai-eval --feature template.generate` 10 kayıtlı PDF üretti. Yerel Qwen3 4B ölçümünde 10 gerçek öneri okunabilir PDF verdi. Birleşik komutta kayıtlı toplama ve çeviri JSON raporları önceki çıktılarla aynı kaldı.

### P5-T10 — Submission AI
- [x] Durum
- Bağımlılık: P5-T02, P5-T03
- Referans: §2.4.f
- Dosyalar: `packages/schema` (FormAiSettings), `apps/server/src/services/ai/submission/*`, `apps/admin/src/pages/inbox/ai-panel.tsx`, builder'da form AI ayarları
- İş: üç özellik, otomatik çalıştırma, öneri uygulama, inbox paneli.
- Kabul kriterleri: Eval eşikleri; `autoApply: false` iken değerler değişmez.

### P5-T10a — Yanıt metninden özet ve sınıflandırma üret
- [x] Durum
- Bağımlılık: P5-T02, P5-T03
- Referans: §2.2, §2.4.f, ADR 0659
- Dosyalar: `apps/server/src/services/ai/submission/`, özet ve sınıflandırma istemleri
- Kabul kriterleri: Yalnız yayında yapılandırılan, tipi etkin ve dolu olan metinler korumalı yüke girer. Hassas alan işaretleri korunur. Tamamlanmamış, taşan veya tür ve ayar sınırlarını aşan yanıt reddedilir. Geçerli sonuç tek etiket veya kelime sınırına uyan özet döndürür.
- Doğrulama: Yapılandırılmış giriş ve sonuç denetimlerinin üç testi, sunucu typecheck ve lint geçti.

### P5-T10b — Belge görüntüsünden basit alan önerisi üret
- [x] Durum
- Bağımlılık: P5-T02, P5-T03
- Referans: §2.2, §2.4.f, ADR 0660
- Dosyalar: `apps/server/src/services/ai/submission/`, belge çıkarım istemi
- Kabul kriterleri: Birden 20’ye kadar hazırlanmış sayfa sırasıyla işlenir. Yalnız yayında belirtilen kök hedefler ve katkı şemasına uyan metin, sayı ve boolean değerleri önerilir. Bilinmeyen hedef veya bozuk yanıt işi reddeder. Birbiriyle çelişen sayfaların değeri önerilmez.
- Doğrulama: Metin ve belge yolunun altı testi, sunucu typecheck ve lint geçti.

### P5-T10c — Yanıt analizinde gizlilik korumasını zorunlu uygula
- [x] Durum
- Bağımlılık: P5-T10a, P5-T10b
- Referans: §2.2, §2.4.f, ADR 0661
- Dosyalar: AI geçidi, kuruluş modeli, yanıt analiz servisleri ve PostgreSQL kanıtı
- Kabul kriterleri: Ana ve yedek sağlayıcılar gizli değerleri düz metin olarak almaz. `off` ve eksik ayar yeni analizde maskeleme kullanır, `block` hassas girdiyi durdurur. Görsel analiz için açık yerellik bildirimi gerekir. Koruyucu eksikse sağlayıcı çağrılmaz.
- Doğrulama: Paketli koruyucunun gerçek PostgreSQL senaryosu dahil 34 test ve sunucu typecheck ve lint geçti.

### P5-T10d — Form ayarlarında özet ve sınıflandırmayı yapılandır
- [x] Durum
- Bağımlılık: P5-T10a
- Referans: §2.4.f, ADR 0663
- Dosyalar: builder form ayarları ve tarayıcı testi, admin Türkçe ve İngilizce dizgiler
- Kabul kriterleri: Etkin kök metin alanları seçilebilir. Özet sınırı ve sınıflandırma etiketleri doğrulanır. İki özellik ayrı açılıp kapatılır. Otomatik çalıştırma ve etiket ekleme kullanıcı seçimidir. Diğer ayarlar mevcut taslakta yerinde kalır.
- Doğrulama: Ayar panelinde 390 piksel ekran, kaydetme ve eşzamanlı değiştirme dahil yedi Chromium testi geçti.

### P5-T10e1 — 200 yanıt için sınıflandırma koşusunu kur
- [x] Durum
- Bağımlılık: P5-T04, P5-T10c
- Referans: §2.4.f, §2.6, ADR 0664
- Dosyalar: `tooling/ai-evals/`, PostgreSQL üretim akışı ve yerel referans koşusu
- Kabul kriterleri: 200 vaka Türkçe ve İngilizce, beş kategoriye eşit dağılır. İki koşu türü ayrı kimlikle raporlanır. Eksik ve hatalı çıktılar başarı sayılmaz. Rapor ham yanıtları taşımaz.
- Doğrulama: Kayıtlı modellerin 200 sonucu beklenen kategoriyle eşleşti. İsteğe bağlı yerel kip için paketli koruyucunun yüklenmesi sınandı.

### P5-T10e2 — 200 sınıflandırmayı gerçek modelde ölç
- [x] Durum
- Bağımlılık: P5-T10e1
- Referans: §2.6, ADR 0664
- Kabul kriterleri: Yerel referans koşusu 200 vakanın en az %85’ini doğru sınıflandırır. Model özeti ve JSON ile Markdown raporu kaydedilir.
- Doğrulama: Gerçek PostgreSQL ve yerel Qwen3 4B, 200 yanıtın 177’sini doğru sınıflandırdı (%88,5) ve %85 eşiğini geçti. Ürün kategorisi 25/40 eşleşti. [Yerel model raporu](../../ai-evals/submission-classify-qwen3-4b-instruct.md)

### P5-T10h1 — 40 belge için alan çıkarımı koşusunu kur
- [x] Durum
- Bağımlılık: P5-T04, P5-T10c
- Referans: §2.4.f, §2.6, ADR 0666
- Dosyalar: sentetik belge veri seti, PostgreSQL çıkarım koşusu ve rapor
- Kabul kriterleri: 40 doldurulmuş belgeyi PDF ve tarama olarak üret. Hedef alanları gerçek üretim çözümleyicisinden geçir. Kayıtlı ve referans sonuçları ayrı kimlik, model ve istem sürümüyle raporla.
- Doğrulama: Dört dil ve kaynak grubunun her biri 30/30 doğrulandı. Kayıtlı koşu toplam 120/120 hedef verdi. Sunucu ve PostgreSQL paketlerinin typecheck ve lint kontrolleri geçti.

### P5-T10h2 — 40 belgede gerçek model alan doğruluğunu ölç
- [x] Durum
- Bağımlılık: P5-T10h1
- Referans: §2.6, ADR 0666
- Kabul kriterleri: Yerel görsel model en az %85 alan doğruluğuna ulaşır. Başarısız belgeler ve kaçırılan alanlar toplamda yer alır.
- Doğrulama: Gerçek PostgreSQL ve yerel Qwen3-VL 4B, 40 sentetik belgede 120/120 hedef alanı doğru çıkardı. Türkçe ve İngilizce PDF ile tarama gruplarının her biri 30/30 eşleşti. Yerel model sunucusu kesintisinden sonra ölçüm 27 doğrulanmış vakadan sürdü. [Yerel model raporu](../../ai-evals/submission-extract-qwen3-vl-4b-instruct.md)

### P5-T10f — Belge analizinde yanıtın özel ekini çöz
- [x] Durum
- Bağımlılık: P5-T10b
- Referans: §2.4.f, ADR 0665
- Dosyalar: yanıt belgesi kaynak okuyucu ve testleri
- Kabul kriterleri: Yalnız aynı kuruluş, çalışma alanı ve yanıt revizyonundaki seçili alanın temiz eki kabul edilir. Depolama özeti doğrulanır. PDF raster sınırları ve tek, durağan görüntü sınırı korunur.
- Doğrulama: Kuruluş RLS, eski revizyon, ayrı dosya, tarama ve anonimleştirilmiş yanıt yalıtımı dahil dokuz test geçti.

### P5-T10g — Türetilmiş yanıt analizinin saklama yaşam döngüsü
- [x] Durum
- Bağımlılık: P5-T10c
- Referans: §2.3, §2.4.f, ADR 0614
- Dosyalar: çekirdek migration, yanıt saklama ve GDPR erasure PostgreSQL testleri
- Kabul kriterleri: Kalıcı silme ve anonimleştirmede aynı kuruluş ve yanıtın analiz kayıtları tek işlemde kaldırılır. Anonimleştirilen yanıta geç sonuç yazılamaz. Arşivleme, geri alınabilir silme ve içeriksiz model deneme kayıtları korunur.
- Doğrulama: Gerçek PostgreSQL üzerinde zamanlı saklama, GDPR anonimleştirme, işlem geri alma, kuruluş yalıtımı, arşiv ve geri alınabilir silme denetimleri geçti.

### P5-T10i — Form ayarlarında belge çıkarım planı düzenle
- [x] Durum
- Bağımlılık: P5-T10b, P5-T10d
- Referans: §2.4.f, ADR 0667
- Dosyalar: builder yanıt analizi ayarları, Türkçe ve İngilizce dizgiler, tarayıcı testi
- Kabul kriterleri: Yalnız etkin kök dosya alanı kaynak olabilir. Basit hedefler ve isteğe bağlı talimatlar kaydedilir. Yeni planda otomatik çalışma ve uygulama kapalıdır. Diğer analiz ayarları ve eşzamanlı düzenleme koruması çalışır.
- Doğrulama: Kaynak, hedef, talimat, varsayılan inceleme ve mevcut ayarları koruma dahil sekiz Chromium testi geçti.

### P5-T10j — Manuel yanıt analizinin erişim ve revizyonunu doğrula
- [x] Durum
- Bağımlılık: P5-T10c, P5-T10f
- Referans: §2.4.f, ADR 0669
- Dosyalar: yanıt analizinin sunucu hazırlayıcısı ve PostgreSQL testi
- Kabul kriterleri: AI ve çalışma alanı yanıt izni gerekir. Yanıtın özgün yayını ve etkin kilitli eklentiler kullanılır. Değişen revizyon, ek veya yetki modelden önce ve sonuçta reddedilir. Bu dilim kalıcı kayıt oluşturmaz.
- Doğrulama: Özgün yayının seçimi, yetki ve revizyon değişikliğinde sonucun reddi gerçek PostgreSQL üzerinde geçti.

### P5-T10k — Manuel yanıt analizi önizlemesini HTTP üzerinden aç
- [x] Durum
- Bağımlılık: P5-T10j
- Referans: §2.4.f, `07-api.md`, ADR 0670
- Dosyalar: yanıt analizinin HTTP rotası, yönetim SDK’sı ve paylaşılan VLD sözleşmesi
- Kabul kriterleri: Etkin yanıt ETag’i ve okuma ile AI yetkileri gerekir. Geçerli sonuç tür ve içerik denetiminden sonra `no-store` JSON döner. Yanıt ve etiketler değiştirilmez.
- Doğrulama: Kimliksiz istek, eski ETag, no-store başarısı ve SDK istek başlıkları dahil 37 test geçti.

### P5-T10l — Manuel analizi yanıt ayrıntısında göster
- [x] Durum
- Bağımlılık: P5-T10k
- Referans: §2.4.f, ADR 0671
- Dosyalar: gelen kutusu analiz paneli, Türkçe ve İngilizce dizgiler ve tarayıcı testi
- Kabul kriterleri: Yalnız yetkili kullanıcı yayın ayarındaki özet, sınıflandırma veya temiz ek çıkarımını çalıştırır. Sonuç geçici önizleme olarak görünür. Ayrılma iptali ve eski revizyon yeniden yüklemesi çalışır.
- Doğrulama: 390 piksel ekranda eski ETag, seçili temiz belge, sonuç görüntüleme ve kapatırken iptal dahil 13 tarayıcı testi geçti.

### P5-T10m — Yanıt analizi ayarlarında işlemleri görünür tut
- [x] Durum
- Bağımlılık: P5-T10d, P5-T10i
- Referans: §2.4.f, ADR 0675
- Dosyalar: builder form ayarları ve Chromium testi
- Kabul kriterleri: 390 piksel genişlikte uzun ayarlarda yalnız içerik kayar. Kaydet ve Kapat görünür kalır. Klavyeyle dolaşım ve ayarların kaydedilmesi çalışır.
- Doğrulama: Dört Chromium testi geçti. 390 × 590 pikselde içerik kaydıktan sonra Kaydet düğmesi aynı konumda kaldı ve kaydetme işlemi tamamlandı.

### P5-T10n — Analiz hatalarında kullanılabilir işlemi göster
- [x] Durum
- Bağımlılık: P5-T10l
- Referans: §2.4.f, ADR 0677
- Dosyalar: gelen kutusu analiz paneli, Türkçe ve İngilizce dizgiler, tarayıcı testi
- Kabul kriterleri: Yalnız eski revizyonda yenileme gerekir. Model hatasından sonra aynı analiz tekrar çalıştırılabilir. Kota ve geçersiz veri anlamlı hata metniyle açıklanır.
- Doğrulama: 13 Chromium testi geçti. 390 pikselde eski revizyon, model hatası, kota ve geçersiz veri ayrı davranışlarla sınandı.

### P5-T10o — Geçici belge önerilerini yanıt düzenleyicisine aktar
- [x] Durum
- Bağımlılık: P5-T10l, P5-T10n
- Referans: §2.4.f, ADR 0679
- Dosyalar: gelen kutusu analiz ve yanıt düzenleyicisi, Türkçe ve İngilizce dizgiler, tarayıcı testi
- Kabul kriterleri: Yalnız düzenleme yetkisi olan kullanıcı öneriyi aynı yanıt revizyonu için inceleyebilir. Kilitli, gizli ve devre dışı alanlar korunur. İstek yalnız kullanıcı normal düzenleyicide Kaydet’e bastığında gönderilir.
- Doğrulama: 18 Chromium testi geçti. 390 pikselde düzenleme yetkisi, yeni ETag, kilitli ve gizli alanlar ve yalnız Kaydet’te gönderilen güncelleme sınandı.

### P5-T10p — Manuel özeti yerel Ollama ile doğrula
- [x] Durum
- Bağımlılık: P5-T10c, P5-T10k
- Referans: §2.4.f, §4, ADR 0670
- Dosyalar: `packages/postgres/src/submission-analysis.integration.test.ts`
- Kabul kriterleri: Sentetik bir yanıtın yayımlanmış özet ayarıyla, PostgreSQL oturumu ve gerçek yerel model üzerinden `no-store` önizleme döner. Konu ve kelime sınırı doğrulanır. Seçilmeyen metin sonuçta görünmez. Yanıt değerleri ve revizyonu korunur.
- Doğrulama: Bulut erişimi kapalı Ollama ve Qwen3 4B ile HTTP önizlemesi geçti. Aynı koşuda erişim ve revizyon regresyonu doğrulandı.

### P5-T10q — Otomatik özet ve sınıflandırmayı kuyruğa al ve sakla
- [x] Durum
- Bağımlılık: P5-T10g, P5-T10a
- Referans: §2.3, §2.4.f, ADR 0716
- Dosyalar: yanıt analizi işçisi, sunucu işçi kurulumu, migration ve PostgreSQL testi
- Kabul kriterleri: Yalnız özgün yayında otomatik çalışması seçilen metin analizleri yeni yanıt olayından çalışır. Kişisel yanıt verisi kuyruk yüküne girmez. Eski revizyon, arşiv, geri alınabilir silme ve anonimleştirme sağlayıcı çağrısını veya geç sonucu engeller. Tekrarlanan iş aynı içgörüyü tekrar yazmaz. Geçerli sonuç yanıt revizyonu ve gerçek model makbuzuyla saklanır.
- Doğrulama: PostgreSQL ve pg-boss ile yinelenen olay, eski revizyon ve yalnız kimlik taşıyan iş yükü sınandı. Yerel Qwen3 4B gerçek özet ve sınıflandırma sonuçlarını ayrı tamamlanmış model makbuzlarına bağladı.

### P5-T10r — Otomatik metin analizi sonuçlarını yanıt ayrıntısında göster
- [x] Durum
- Bağımlılık: P5-T10q, P5-T10l
- Referans: §2.4.f, `07-api.md`, ADR 0717
- Dosyalar: analiz okuma rotası, yönetim SDK’sı, inbox analiz paneli ve PostgreSQL ile Chromium testleri
- Kabul kriterleri: Yalnız AI ve çalışma alanı okuma yetkileriyle, güncel yanıta ait en yeni özet ve sınıflandırma gösterilir. Eski revizyon ve yetkisiz yanıt reddedilir. Geçici önizleme ayrı kullanılabilir. Mobil ekranda uzun özet taşmaz ve sonuçlar Yenile ile güncellenir.
- Doğrulama: PostgreSQL ile eski revizyon, yetki ve en yeni sonuç denetimleri geçti. Chromium’da 390 pikselde otomatik sonuçların yenilenmesi, uzun özet, eski revizyon ve geçici önizleme dahil 15 test geçti.

### P5-T10s — Temiz yanıt eklerinden otomatik alan önerisi sakla
- [x] Durum
- Bağımlılık: P5-T10f, P5-T10g, P5-T10q
- Referans: §2.4.f, ADR 0665, ADR 0718
- Dosyalar: otomatik analiz planlayıcı ve işçisi, belge kaynağı, migration ve PostgreSQL testi
- Kabul kriterleri: Yalnız yayında otomatik seçilen ve aynı yanıta ait doğrulanmış ek işlenir. Gönderimden sonra temizlenen ek de sıraya alınır. Aynı işlem iki olaydan tekrarlanmaz. İşe belge veya yanıt gövdesi girmez. Kaynak değiştiğinde sonuç uygulanmaz. Geçerli öneri kaynak eki ve özgün revizyonla saklanır.
- Doğrulama: PostgreSQL ile tarama sonrası planlama, yinelenen olay, işlem sırasında değişen ek, seçili kaynak ve model makbuzu doğrulandı. Dört dosyada 14 odaklı test geçti.

### P5-T10t — Saklanan belge önerisini normal yanıt düzenleyicisinde incele
- [x] Durum
- Bağımlılık: P5-T10s, P5-T10o
- Referans: §2.4.f, `07-api.md`, ADR 0719
- Dosyalar: geçerli belge önerisi rotası, yönetim SDK’sı, inbox analiz ve yanıt düzenleyicisi ile testler
- Kabul kriterleri: Yalnız aynı revizyon, plan, temiz ek ve dosya özetiyle eşleşen kayıt görüntülenir. Düzenleme yetkisi olan kullanıcı öneriyi mevcut yanıt düzenleyicisine aktarır. Yalnız Kaydet yanıtı değiştirir. Modeli yeniden çalıştırma ve geçici önizleme ayrı kullanılabilir.
- Doğrulama: PostgreSQL’de erişim, yanlış ek, eski revizyon ve değişen dosya özeti sınandı. 390 piksel Chromium koşusunda kayıtlı öneri, geçici önizleme ve düzenleme erişimi dahil 15 test geçti.

### P5-T10u — Otomatik sınıflandırma etiketini güvenli biçimde ekle
- [x] Durum
- Bağımlılık: P5-T10q, P5-T10s
- Referans: §2.3, §2.4.f, ADR 0720
- Dosyalar: yanıt içerik revizyonu migration’ı, otomatik analiz çalıştırıcısı, sonuç okuma rotası ve PostgreSQL testleri
- Kabul kriterleri: Yalnız yayında otomatik etiket seçilmişse geçerli sınıflandırma bir kez sistem etiketi ekler. Etiket sınırı, mevcut etiketler ve yanıt izinleri korunur. Durum veya etiket değişikliği bekleyen içerik analizini bozmaz. Değişen içerik, eski işi ve öneriyi geçersiz kılar. Eski istemcilerin ETag denetimi sürer.
- Doğrulama: PostgreSQL’de seçili otomatik etiket, tek olay, eski iş uyumluluğu, içerik değişikliği ve etiket sonrasında bekleyen özet dahil 15 odaklı test geçti.

### P5-T10v — Seçili belge önerisini yalnız boş hedeflere otomatik uygula
- [x] Durum
- Bağımlılık: P5-T10t, P5-T10u
- Referans: §2.4.f, `06-plugin-sdk.md §6`, ADR 0722
- Dosyalar: otomatik belge analizi, ortak yanıt doğrulaması, event sözleşmesi ve PostgreSQL testi
- Kabul kriterleri: Yalnız yayında otomatik uygulama seçiliyse, etkin ve boş hedefler mevcut motor denetimleriyle yazılır. Kilitli, dolu, gizli ve başka alanlara dokunulmaz. Ek veya içerik değişirse otomatik yazma durur. Öneri ve standart değişiklik olayı aynı işlemde saklanır.
- Doğrulama: PostgreSQL’de uygulama açık ve kapalı olarak sınandı. Dolu ve gizli hedefler korunurken boş alan ve sistem olayı aynı işlemde yazıldı.

### P5-T10w — Özet için seçili özel dosyaların metnini kullan
- [x] Durum
- Bağımlılık: P5-T10c, P5-T10p, P5-T10q, P5-T10f
- Referans: §2.2, §2.4.f, ADR 0724
- Dosyalar: özet ayarları, özel metin kaynağı, AI geçidi, manuel ve otomatik özet ile testler
- Kabul kriterleri: Yalnız yayında seçilen, aynı yanıta ait ve dosya özeti doğrulanan temiz DOCX veya UTF-8 metin okunur. Ek metni yalnız doğrulanmış yerel modele gider. Engelleme kipi model çağrısından önce reddeder. Normal alan maskelemesi çalışır. Değişen dosya veya yanıt sonucu geçersiz kılar.
- Doğrulama: PostgreSQL ve bulut erişimi kapalı Qwen3 4B ile aynı özel metin eki hem HTTP hem otomatik özette kullanıldı. Engelleme ve uzak ana veya yedek hedef denemelerinde çağrı yapılmadı. 390 pikselde belge alanı seçimi doğrulandı.

### P5-T11 — Veriye soru sorma
- [x] Durum
- Bağımlılık: P5-T02, P5-T11a, P5-T11b, P5-T11c, P5-T11d, P5-T11e
- Referans: §2.4.g
- Dosyalar: `packages/schema/src/aggregate.ts`, `apps/server/src/services/submissions/aggregate-compiler.ts`, `apps/server/src/services/ai/ask.ts`, `apps/admin/src/pages/inbox/ask-panel.tsx`
- İş: toplama dili ve derleyicisi, iki aşamalı çağrı, küçük grup maskesi, grafik çizimi (kendi SVG grafik bileşenlerimiz `packages/ui/src/charts/*`: bar, line, pie, table).
- Kabul kriterleri: Eval eşikleri; sahte sağlayıcının aldığı isteklerde hiçbir ham değer yok (otomatik denetim).
- Doğrulama: Yerel model 60 soruda %90 tablo doğruluğu ve %100 ölçü eşleşmesi verdi. Tüm istekler HTTP 200 döndürdü. Ham veri işareti kaydedilmedi. %85 doğruluk ve sıfır gizlilik işareti eşikleri sağlandı. [Birlikte ölçülen altıncı ve yedinci istem raporu](../../ai-evals/aggregate-qwen3-4b-instruct-plan-v6-v7.md)

### P5-T11a — Yanıt toplamaları için tipli sorgu sözleşmesi kur
- [x] Durum
- Bağımlılık: P5-T02
- Referans: §2.4.g, `07 §4.8`, ADR 0600
- Dosyalar: `packages/schema/src/aggregate.ts` ve sözleşme testleri
- Kabul kriterleri: Faz 3 filtresi aynı denetimden geçer. Boyut, metrik ve sınır kısıtları uygulanır. Sonuçta bulunmayan veya belirsiz sıralama alanları reddedilir. Satır sayımı alan istemez. Diğer metrikler alan ister.
- Doğrulama: 13 odaklı test filtre, uç değer, belirsiz adlar ve model girdisine çevrilen JSON Schema başvurularını sınadı. 2322 genel test ve altı süre testi geçti.

### P5-T11b — Toplama planını yanıt kapsamıyla sınırla
- [x] Durum
- Bağımlılık: P5-T11a
- Referans: §2.4.g, `07 §4.8`, ADR 0602
- Dosyalar: `apps/server/src/services/submissions/{aggregate-catalog,aggregate-compiler,query-compiler}.ts` ve testleri
- İş: Faz 3 filtre derleyicisini paylaş. Kuruluş, form, çalışma alanı ve güncel yayın kapsamını sunucu belirler. Form alanı kullanılan sorgular güncel yayındaki yanıtlarla sınırlıdır. Silinmiş ve anonimleştirilmiş yanıtları dışla.
- Kabul kriterleri: Yalnız izinli tarih, sayı, boolean ve sonlu kategoriler kullanılabilir. Kişisel, analitikten hariç ve metin alanları reddedilir. Tarih boyutları UTC'de gruplanır. Bilinmeyen kategori değerleri açığa çıkmaz. Küçük grup ve metrik maskesi sıralama ve sınırdan önce işler. PostgreSQL testi kapsama ve ifşa sınırlarını doğrular.
- Doğrulama: 35 odaklı sözleşme ve derleyici testi geçti. PostgreSQL üzerinde çalışma alanı, yayın, geçersiz değer, küçük grup ve boş metrik sınırları doğrulandı. 2334 genel test ve altı süre testi geçti.

### P5-T11c — Soru, toplama ve açıklama için kuruluş API’sini bağla
- [x] Durum
- Bağımlılık: P5-T11b
- Referans: §2.4.g, `07 §4.8`, ADR 0603
- Dosyalar: `apps/server/src/services/ai/ask.ts`, sürümlü istemler, kuruluş sunucu rotası, ortak HTTP sözleşmesi ve PostgreSQL testi
- İş: Çalışma alanı yetkisini doğrula, sınırlı katalogla sorgu önerisi al, yayımlanmış form kapsamında hesapla ve maskeli sonuçla açıklama üret.
- Kabul kriterleri: Yalnız yetkili kullanıcı ilk modele ulaşır. İlk çağrıda yanıt değeri ve ikinci çağrıda ham plan veya gizlenen grup bulunmaz. Plan doğrulaması başarısızsa SQL ve açıklama çalışmaz. Yayın veya çalışma alanı değiştiğinde eski sonuç verilmez. İki çağrı da kuruluşun AI ayarı, kotası ve kişisel veri korumasından geçer.
- Doğrulama: Gerçek PostgreSQL üzerinde iki model aşaması, çalışma alanı ve AI izni, yerel model koşulu, kota kullanımı, gizli değerler ve yayın değişikliği sınandı. 2334 genel test ve altı süre testi geçti.

### P5-T11d — Yanıt ekranında soru ve erişilebilir grafik göster
- [x] Durum
- Bağımlılık: P5-T11c
- Referans: §2.4.g, `07 §4.8`, ADR 0604
- Dosyalar: kuruluş SDK'sı, `apps/admin/src/pages/inbox/ask-panel.tsx`, `packages/ui/src/charts/*`, Türkçe ve İngilizce çeviriler, tarayıcı testleri
- İş: Radix iletişim kutusu, soru gönderimi, iptal ve hata geri bildirimi. Açıklama, grafik ve tabloyu formun bağlamında göster.
- Kabul kriterleri: Soru iletişim kutusu yetkili yanıt ekranından klavyeyle açılır. Kapanınca gönderim iptal edilir ve odak tetikleyiciye döner. 390 pikselde yatay sayfa taşması olmadan tablo ve uygun grafik görüntülenir. Gizlenen gruplar için tek durum mesajı gösterilir. İki boyut, eksik metrik veya uygunsuz grafik verisinde tablo kullanılabilir.
- Doğrulama: 390 piksel Chromium üzerinde soru, grafik, tablo, iptal ve odak geri dönüşü sınandı. 21 odaklı tarayıcı testi, 2336 genel test ve altı süre testi geçti.

### P5-T11e — Yanıt sorularını sentetik veride değerlendir
- [x] Durum
- Bağımlılık: P5-T11c, P5-T04b
- Referans: §2.4.g, §2.6, ADR 0606
- Dosyalar: `tooling/ai-evals`, PostgreSQL değerlendirmesi, sentetik form verisi ve kayıtlı planlar, CI
- İş: Veriye soru sorma için 60 Türkçe ve İngilizce örnek hazırla. Kayıtlı planı normal sunucu akışında gerçek PostgreSQL verisine uygula. Satırları beklenen hücrelerle karşılaştır ve model sınırında sentetik özel değerleri denetle.
- Kabul kriterleri: Kayıtlı değerlendirme yeniden oynatılabilir. Örtülü gruplar, seçili yayın, tarih dilimi, sayısal metrikler ve boş değerler sınanır. JSON ve Markdown raporları modeli, modu ve eşikleri ayırır. Gerçek referans modeli yoksa skor ölçülmedi olarak görünür.
- Doğrulama: 60 kayıtlı soru gerçek PostgreSQL sonuçlarıyla eşleşti. Gönderilen isteklerde özel denetim izi bulunmadı. İki koşunun JSON ve Markdown çıktıları birebir eşleşti. 2338 genel test ve altı süre testi geçti.

### P5-T11f — Yerel modelle yanıt toplama doğruluğunu ölç
- [x] Durum
- Bağımlılık: P5-T11e, P5-T01e
- Referans: §2.4.g, §2.6, ADR 0582, ADR 0610
- Dosyalar: `tooling/ai-evals/{cli,aggregate-report,report.test}.ts`, `packages/postgres/src/{ask-recorded-eval.integration.test,ask-eval-matching,ask-eval-matching.test}.ts`
- İş: mevcut sentetik PostgreSQL vakalarını Ollama'nın gerçek sağlayıcısı ve onaylı loopback bağlantısıyla çalıştır. Performansı kayıtlı moddan ayrı raporla.
- Kabul kriterleri: 60 vaka için gerçek plan ve açıklama çağrıları ölçülür. Yüzde 85 doğruluk ve sıfır ham işaret eşiği iki çıktıya yazılır. Eşik karşılanmazsa raporlar kalır ve komut hata durumuyla biter. Kayıtlı koşu değişmeden kalır.
- Doğrulama: Gerçek PostgreSQL ve yerel Qwen3 4B ile 60 soru tamamlandı. Yüzde 85 eşiği karşılanmadığında iki rapor korunarak komut hata verdi. İki kayıtlı koşu daha önceki 60/60 raporla byte düzeyinde eşleşti.

### P5-T11g — Toplam sorgularında takvim ve yanıt sayısı planını netleştir
- [x] Durum
- Bağımlılık: P5-T11e
- Referans: §2.4.g, §2.6, ADR 0621
- Dosyalar: `apps/server/src/services/ai/ask.ts`, `prompts/data.ask/plan/2.md`, gerçek model değerlendirmesi
- Kabul kriterleri: Yıl belirsizliği UTC takvim bağlamıyla çözülür. Belirli tarih aralığı yeni bir boyut oluşturmaz. Yanıt sayısı dolu veya benzersiz alan değeri sayısı yerine alan belirtilmeyen count kullanır. Kayıtlı eşleşmeler ve koruma kontrolleri değişmez.
- Doğrulama: İkinci istem sürümünün 60 vakalık yerel koşusu 10 doğru tablo ve sıfır gizlilik işareti verdi. Önceki sürüm 0 doğru tablo üretti. Yanlış ölçüler ve gruplama vakaları açık. Tek plan düzeltmeli sonraki koşuda 13/60 tablo eşleşti. 45 istek başarıyla döndü, 15 plan alan ve ölçü denetiminde reddedildi. Gizlilik işareti sıfır kaldı. [Gerçek model raporu](../../ai-evals/aggregate-qwen3-4b-instruct-plan-retry.md)
- Güncel doğrulama: Alan belirtilmeyen yanıt sayımı ve UTC takvimi gerçek model koşusunda ölçüldü. 60 ölçünün tamamı doğru seçildi. Altı tablo farkı açıkça kırılım isteyen sorulardaydı. Kayıtlı sonuçlar ve gizlilik denetimi eşleşti. [Birlikte ölçülen altıncı ve yedinci istem raporu](../../ai-evals/aggregate-qwen3-4b-instruct-plan-v6-v7.md)

### P5-T11h — Tamamlanmış bozuk planı modelde bir kez düzelt
- [x] Durum
- Bağımlılık: P5-T11e
- Referans: §2.4.g, ADR 0656
- Dosyalar: toplama planı akışı, HTTP ve PostgreSQL kabul testi
- Kabul kriterleri: Yalnız tamamlanmış geçersiz plan bir kez düzeltilir. Ara yayın veya yetki değişirse düzeltme durur. İzin verilmeyen alanı isteyen geçerli plan ve sağlayıcı hatası mevcut durumu korur. SQL ve açıklama yalnız onaylanmış planla ilerler.
- Doğrulama: Gerçek PostgreSQL ve HTTP akışında tek düzeltme, bozuk yanıtın dışarı gönderilmemesi, yayın değişiminde durma ve yetkisiz alanın yeniden denenmemesi geçti. 60 kayıtlı soru aynı tabloyu, sıfır veri işaretiyle üretti.

### P5-T11i — Toplama modeline izinli alan rollerini açıkla
- [x] Durum
- Bağımlılık: P5-T11h, P5-T04i
- Referans: §2.4.g, §2.6, ADR 0681
- Dosyalar: sürümlü toplama istemi, korumalı katalog ve PostgreSQL kabul testi
- Kabul kriterleri: Sayısal ölçü, kategori ve takvim boyutu izinli alanlarla açıklanır. Kişisel alan veya ham değer gönderilmez. Üçüncü istem sürümü kaydedilir. 60 kayıtlı vaka ve önceki gizlilik denetimi geçer.
- Doğrulama: 12 odaklı ve PostgreSQL testi geçti. 60 kayıtlı soru aynı tabloyu ve sıfır kişisel veri izini üretti. Gerçek model koşusu ayrıca ölçülür.
- Yerel ölçüm: Üçüncü istem Qwen3 4B ile 60 soruda 10 doğru tablo ve 22 plan reddi verdi. Birleşik gizlilik işareti, üç çağrılı soruda kataloğu inceleyen eski ölçümden geldi. P5-T11l açıklama tablosuna göre ölçer. [Üçüncü istem raporu](../../ai-evals/aggregate-qwen3-4b-instruct-plan-v3.md)

### P5-T11j — Toplama ölçümünde tablo farkının türünü göster
- [x] Durum
- Bağımlılık: P5-T04i, P5-T11i
- Referans: §2.6, ADR 0684
- Dosyalar: toplama karşılaştırıcısı, PostgreSQL değerlendirmesi ve rapor
- Kabul kriterleri: Boyut, ölçü, satır, hücre ve bastırma farkları aynı eşleşme kararını koruyarak ayrı görünür. Rapor veya ara kayıtta ham değer bulunmaz. Önceki raporlar ve kayıtlı koşu desteklenir.
- Doğrulama: Yedi rapor ve PostgreSQL testi geçti. 60 kayıtlı soru aynı tabloyu ve sıfır veri izini verdi. Önceki kayıtlı JSON birebir korundu.

### P5-T11k — İzinli alan için uyumsuz toplama işlemini bir kez düzelt
- [x] Durum
- Bağımlılık: P5-T11h, P5-T11i
- Referans: §2.4.g, ADR 0687
- Dosyalar: toplama soru rotası ve PostgreSQL kabul testi
- Kabul kriterleri: Yalnız izinli alanlardan oluşan plan derleyici tür denetiminde reddedildiğinde sabit yönergeyle tek model düzeltmesi yapılabilir. Şema ve derleyici hataları aynı düzeltme hakkını paylaşır. Her iki denemede güncel yetki ve yayın doğrulanır. Katalog dışı alan farklı bir uyumsuzlukla aynı planda olsa da ilk denemede reddedilir. Hatalı plan ve ham yanıt düzeltme isteğine girmez.
- Doğrulama: PostgreSQL testinde izinli plan düzeltildi, karma plan ilk denemede reddedildi ve biçim hatasından sonra üçüncü çağrı yapılmadı. 60 kayıtlı soru aynı tabloyu, iki çağrıyı ve sıfır veri işaretini korudu. `pnpm verify --maxWorkers=2` ile 2.476 genel test ve altı süre testi geçti.

### P5-T11l — Gizlilik ölçümünde sonuç tablosunu model isteğinden ayır
- [x] Durum
- Bağımlılık: P5-T11h, P5-T11j
- Referans: §2.4.g, §2.6, ADR 0688
- Dosyalar: toplama değerlendirmesi ve gizlilik işareti testi
- Kabul kriterleri: Ham veri işaretleri bütün sağlayıcı çağrılarında aranır. Bastırılan grup etiketi yalnız açıklamaya gönderilen sonuç tablosunda aranır. Katalog, düzeltme ve soru metnindeki grup etiketi tablo sızıntısı olarak sayılmaz. Üç çağrılı koşu da sınanır.
- Doğrulama: Düzeltme ve açıklama çağrıları ayrı sınandı. 60 kayıtlı sorunun JSON raporu birebir eşleşti. `pnpm verify --maxWorkers=2` ile 2.478 genel test ve altı süre testi geçti.

### P5-T11m — Toplama modeli için katalogla sınırlı çıktı şeması üret
- [x] Durum
- Bağımlılık: P5-T11i, P5-T11k
- Referans: §2.4.g, §2.6, ADR 0689
- Dosyalar: ortak sorgu şeması, model plan istemi ve PostgreSQL kabul testi
- Kabul kriterleri: Model çıktı şeması izinli filtre alanlarını, sayısal ölçüleri, kategori boyutlarını ve tarih kovalarını VLD ile tanımlar. Katalog dışı alan adı şema tanımında görünmez. Ortak API sözleşmesi ve derleyicinin uygunluk kontrolleri korunur. Kayıtlı sorgular ve gizlilik testleri geçer.
- Doğrulama: 33 hedef test ve 60 kayıtlı PostgreSQL sorusu geçti. Temiz Docker kurulumunda tarayıcıdan giriş ve yeniden başlatma doğrulandı. `pnpm verify --maxWorkers=2` ile 2.480 genel test ve altı süre testi geçti. SDK API raporu eşleşti.
- Yerel ölçüm: Dördüncü istem 60 soruda 50 tablo döndürdü. Dokuz tablo eşleşti ve gizlilik işareti görülmedi. 30 tablo farklı boyutlar kullandı. [Dördüncü istem raporu](../../ai-evals/aggregate-qwen3-4b-instruct-plan-v4.md)

### P5-T11n — Tek sonuç, kırılım ve takvim dönemini model planında ayır
- [x] Durum
- Bağımlılık: P5-T11m
- Referans: §2.4.g, §2.6, ADR 0690
- Dosyalar: sürümlü model istemi, toplama modeli şeması, UTC dönem çözümleyici ve testler
- Kabul kriterleri: Tek sonuç boyut listesi içermez. Kırılım en az bir boyut seçer. Model tarafından seçilen ay, çeyrek ve yıl doğru UTC sınırlarına dönüştürülür. Yıl verilmezse isteğin UTC yılı kullanılır. Çakışan gönderim zamanı filtreleri çalıştırılmaz. İzin, yayın ve gizlilik kontrolleri uygulanır.
- Doğrulama: 35 hedef test ve 60 kayıtlı PostgreSQL sorusu geçti. Artık yıl, çeyrek geçişi ve ayın son mikrosaniyelerine yakın gönderim doğrulandı. Temiz Docker kurulumunda tarayıcıdan giriş ve yeniden başlatma çalıştı. `pnpm verify --maxWorkers=2` ile 2.482 genel test ve altı süre testi geçti. SDK API raporu eşleşti.
- Yerel ölçüm: Beşinci istem 60 sorunun tamamında tablo döndürdü. 19 tablo eşleşti ve gizlilik işareti görülmedi. 15 farklı boyut ve 23 farklı hücre değeri vakası açık kaldı. [Beşinci istem raporu](../../ai-evals/aggregate-qwen3-4b-instruct-plan-v5.md)

### P5-T11o — Değerlendirmede modelin ölçü seçimini karşılaştır
- [x] Durum
- Bağımlılık: P5-T11j, P5-T11l
- Referans: §2.6, ADR 0691
- Dosyalar: yerel toplama değerlendirmesi, ölçü karşılaştırıcısı ve rapor
- Kabul kriterleri: Başarılı HTTP yanıtından önceki kabul edilen model planının ölçü işlemleri ve alanları beklenen planla karşılaştırılır. Takma ad ve sıra farkı ölçüyü değiştirmez. Raporda yalnız eşleşme bilgisi, tablo farkı ve gizlilik sonucu bulunur. Kayıtlı ve önceki raporlar aynı biçimde okunur.
- Doğrulama: Dokuz hedef test geçti. 60 kayıtlı PostgreSQL vakasının önceki JSON raporu bayt düzeyinde aynı kaldı. `pnpm verify --maxWorkers=2` ile 2.483 genel test ve altı süre testi geçti.
- Yerel ölçüm: 60 soruda 59 başarılı HTTP yanıtı, 18 eşleşen tablo ve sıfır gizlilik işareti kaydedildi. Ölçüsü değerlendirilebilen 59 yanıtın 29’u eşleşti. Toplam, ortalama, minimum, maksimum veya farklı değer sayısı isteyen 29 başarılı yanıtta beklenen ölçü seçilmedi. Bir istek HTTP 500 ile sonuçlandı. [Ölçü raporu](../../ai-evals/aggregate-qwen3-4b-instruct-plan-v5-measures.md)

### P5-T11p — Modelde ölçü işlemini ve takvim filtresini ayır
- [x] Durum
- Bağımlılık: P5-T11n, P5-T11o
- Referans: §2.4.g, §2.6, ADR 0694
- Dosyalar: sürümlü model istemi, toplama şeması, HTTP doğrulaması ve değerlendirme
- Kabul kriterleri: Model ölçü işlemini `aggregate` alanında seçer ve `calendar` dönemini ayrı bildirir. Takvim döneminde eşzamanlı `createdAt` filtresi model şemasında sunulmaz. Tarih kırılımları ve takvim dışı tarih filtreleri çalışır. İzin, yayın, küçük grup doğrulaması ve eski kayıtlı ölçüm biçimi korunur.
- Doğrulama: 20 hedef test, SDK API denetimi ve 60 kayıtlı vaka geçti. Kayıtlı JSON önceki sürümle bayt düzeyinde eşleşti. `pnpm verify --maxWorkers=2` ile 2.485 genel test ve altı süre testi geçti. 12 vakalık yerel denemede 10 tablo ve 11 ölçü doğru eşleşti. Gizlilik işareti görülmedi.
- Yerel ölçüm: 60 istek HTTP 200 döndürdü. 37 tablo ve 57 ölçü eşleşti. Toplam, ortalama, minimum, maksimum veya farklı değer isteyen 30 vakanın ölçüsü doğru seçildi. Üç boş alan sayımı, 16 farklı kırılım ve dört gizlilik bastırma farkı açık kaldı. Sağlayıcı girdilerinde gizlilik işareti kaydedilmedi. [Altıncı istem raporu](../../ai-evals/aggregate-qwen3-4b-instruct-plan-v6.md)

### P5-T11q — Toplama isteminin örneklerini soru bağlamına göre seç
- [x] Durum
- Bağımlılık: P5-T11p
- Referans: §2.4.g, §2.6, ADR 0696
- Dosyalar: sürümlü model istemi, istem seçimi, HTTP testi ve değerlendirme
- Kabul kriterleri: Tek sayım ve istatistik kısa istemi kullanır. Açık kırılım, boş alan veya yayındaki durum adı ayrıntılı istemi seçer. İstem sürümü iş kaydına girer. Sorgu doğrulaması, gizlilik ve kayıtlı değerlendirme korunur.
- Doğrulama: 28 hedef test, SDK API denetimi ve 60 kayıtlı vaka geçti. Kayıtlı JSON önceki sürümle bayt düzeyinde eşleşti. `pnpm verify --maxWorkers=2` ile 2.493 genel test ve altı süre testi geçti. 18 vakalık yerel denemede 17 tablo ve 18 ölçü eşleşti. Gizlilik işareti kaydedilmedi.
- Yerel ölçüm: 54/60 tablo ve 60/60 ölçü eşleşti. Altı farklı kırılım sonucu kaydedildi. Tüm HTTP yanıtları başarılıydı ve sağlayıcı girdilerinde gizlilik işareti görülmedi. [Birlikte ölçülen altıncı ve yedinci istem raporu](../../ai-evals/aggregate-qwen3-4b-instruct-plan-v6-v7.md)

### P5-T11r — Toplama değerlendirmesinde katalog sayaçlarını ayır
- [x] Durum
- Bağımlılık: P5-T11q, P7-T16ho
- Referans: §2.6, ADR 1503, ADR 1507
- Dosyalar: `packages/postgres/src/ask-recorded-eval.integration.test.ts`
- Kabul kriterleri: Her sentetik vaka plan ve açıklama çağrıları için aynı PostgreSQL katalog sayacını kullanır. Ardışık vakalar birbirinin bütçesini tüketmez. Kayıtlı koşu 60 eşleşme, her vaka için iki model çağrısı ve sıfır ham veri işareti verir.
- Doğrulama: CI komutu yerel PostgreSQL üzerinde 60 HTTP 200, 60 eşleşme, vaka başına iki model çağrısı ve sıfır ham veri işareti verdi.

### P5-T12 — Kota, maliyet panoları, BYOK
- [x] Durum
- Bağımlılık: P5-T01, P5-T12a, P5-T12b, P5-T12c, P5-T12d
- Referans: §2.5
- Dosyalar: `apps/server/src/services/ai/{quota,pricing-sync}.ts`, `apps/admin/src/pages/settings/ai/usage.tsx`, `apps/admin/src/pages/platform/ai-usage.tsx`
- İş: kota denetimleri, fiyat senkronu, kullanım panoları, BYOK davranışı.
- Kabul kriterleri: Kota aşımında 402 `quota.ai_tokens`; pano sayıları `ai_usage` toplamlarıyla eşleşir.
- Doğrulama: Beş gerçek PostgreSQL testi kota aşımını, kuruluş anahtarı muafiyetini, model fiyatı düzenlemesini ve iki kullanım panosunun makbuz toplamlarını doğruladı. Kurulum fiyat tarifesi ADR 0281 üzerinden yönetilir. Uzak katalog bağlantısı isteğe bağlıdır.

### P5-T12a — Kuruluşun aylık AI kullanım raporunu aç
- [x] Durum
- Bağımlılık: P5-T01
- Referans: §2.5, `07 §4.8`, ADR 0594
- Dosyalar: kuruluş rapor ucu, ortak sözleşme, yönetim ekranı, PostgreSQL ve Chromium testleri
- Kabul kriterleri: Aylık ve kırılım toplamları defterle eşleşir. Açık rezervasyonlar ayrı kalır. Raporlanan ve fiyatlandırılan denemeler görünür. Üye yalnız yetkili kuruluşun raporunu görebilir. Mobilde ay ve kırılım seçilebilir.
- Doğrulama: PostgreSQL üzerinde üç kırılım, UTC tarih, boş ay, satır sınırı ve kuruluş yetkisi doğrulandı. 390 piksel Chromium ekranında ay ve klavye sekmeleriyle aynı veriler görüldü. 2296 genel test ve altı süre testi geçti.
- Yönetim ekranı birincil model alanını yedek ve özellik modelinden ayrı adlandırır.

### P5-T12b — Kuruluş anahtarıyla yapılan çağrının plan muafiyetini uygula
- [x] Durum
- Bağımlılık: P5-T01
- Referans: §2.5, `03 §8`, `07 §4.8`, ADR 0595
- Dosyalar: plan sözleşmesi ve platform düzenleyicisi, AI kota ve sağlayıcı seçimi, migration, PostgreSQL testleri
- Kabul kriterleri: Muaf plan ile doğrulanmış kuruluş anahtarı kota sıfırken çalışır ve maliyet makbuzu yazar. Anahtarsız çağrı ve muaf olmayan plan olağan sınırı uygular. Birincil ve yedek sağlayıcıları kendi anahtarlarına göre değerlendirilir. Eski kayıtlar mevcut kota davranışını korur.
- Doğrulama: PostgreSQL testlerinde plan değişikliği, sıfır kota, yedek sağlayıcı anahtarı ve fiyatlı makbuz sınandı. Platform ayarı üretim Chromium oturumunda açılıp kapatıldı.

### P5-T12c — Platformda kuruluşlara göre aylık AI kullanımını göster
- [x] Durum
- Bağımlılık: P5-T12a
- Referans: §2.5, `07 §4.8`, ADR 0596
- Dosyalar: platform kullanım ucu, ortak sözleşme, yönetim ekranı, PostgreSQL ve Chromium testleri
- Kabul kriterleri: Yalnız doğrulanmış platform oturumu kuruluş toplamlarını görür. Sayfalar aynı ayın genel toplamını korur. Dönem yanlışsa veya başka aydan imleç kullanılırsa istek reddedilir. Satırlar makbuz toplamlarıyla eşleşir.
- Doğrulama: Platform oturum sınırı, başka aya ait imleç, iki kuruluşun ortak toplamı ve 390 piksel Chromium ekranı doğrulandı.

### P5-T12d — Bilinen AI maliyetini aylık sayaca yaz
- [x] Durum
- Bağımlılık: P5-T12b
- Referans: §2.5, `03 §8`, ADR 0597
- Dosyalar: çekirdek migration, gerçek PostgreSQL geçiş ve uzlaştırma testleri
- Kabul kriterleri: Eski ve yeni fiyatlı makbuzlar kuruluş ve UTC ayı bazında tam toplanır. Çift uzlaştırma maliyeti tekrarlamaz. Devam eden ve fiyatı belirsiz denemeler sayacı değiştirmez. Kota muafiyeti maliyet toplamını değiştirmez.
- Doğrulama: Önceki sürümden geçiş, eşzamanlı kapanış, maliyet farkı, kuruluşa göre RLS ve muaf denemenin maliyeti gerçek PostgreSQL üzerinde geçti. Üç görevin birlikte doğrulamasında 2296 genel test ve altı süre testi geçti.

## 4. Çıkış kapısı

- [x] §2.6 tablosundaki tüm eval eşikleri referans modelde sağlanıyor. Raporlar `docs/ai-evals/` altında. Form üretimi ve düzenlemede 58/60 öneri geçerli, 53/60 beklenti eşleşti.
- [x] PII koruma testleri yeşil (P5-T02, P5-T11). Paketli koruyucu ve PostgreSQL akışında yedi test geçti. 60 kayıtlı toplama vakasının tamamı eşleşti ve sağlayıcı sınırında ham veri işareti görülmedi.
- [x] Tenant kotası ve maliyet raporu çalışıyor (P5-T12).
- [x] Tamamen yerel (Ollama) kurulumda builder AI ve submission AI çalışıyor. Form oluşturma ve düzenleme P5-T04c2, yanıt sınıflandırma P5-T10e2, belge çıkarımı P5-T10h2 ve manuel HTTP özeti P5-T10p ile doğrulandı.
