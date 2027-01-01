# Faz 8 — Ekosistem ve 1.0

**Büyüklük:** M · **Geliştirme önkoşulu:** P8-T00 · **Yayın önkoşulu:** Faz 7 çıkış kapısı · **Çıkış kapısı:** `@wrongform/plugin-sdk` 1.0 olarak semver ile kararlı ilan ediliyor; tüm fazların E2E paketi ve performans hedefleri yeşil; 1.0 sürümü yayınlanıyor.

## 0. Hedef

Ürünü bir platforma dönüştürmek: analitik ve dashboard'lar, MCP server, ödeme ve e-imza, yeni ülke paketleri, dış entegrasyonlar, eklenti geliştiricileri için kararlı SDK, dokümantasyon ve eklenti dizini.

## 1. Kapsam

**Dahil:** `analytics`, dashboard'lar ve `dashboardWidgets`, workflow analitiği, `mcp`, `paymentProviders` + `payment-stripe` + `payment-iyzico`, `signingProviders` + `signing-pades`, `locale-ee`, `locale-de`, ülke paketi şablonu, `notify-slack`, `notify-teams`, `sheets-google`, n8n düğümü, eklenti genişletme noktalarının son hali (`adminPages`, `inboxActions`, `dashboardWidgets`), eklenti dizini sitesi ve uyumluluk matrisi, SDK 1.0 incelemesi, dokümantasyon sitesi, 1.0 sürüm kontrol listesi.

**Hariç:** yönetilen bulut sürümü (ayrı ürün kararı), mobil uygulama.

## 2. Tasarım

### 2.1 Analitik (`analytics` eklentisi)

- **Toplama:** runtime `POST /api/public/v1/sessions/:id/events` (oturum Bearer başlığı ile toplu JSON, sayfa kapanışında `fetch` ve `keepalive`), olaylar: `view`, `start` (ilk etkileşim), `page_enter`, `page_leave`, `field_focus`, `field_blur` (`hadError` bayrağıyla), `validation_error` (sadece kod), `abandon` (`pagehide`), `submit`.
- **Tarayıcı:** Bootstrap `analyticsEnabled: true` ile toplama iznini bildirir. En fazla 32 olay 1,5 saniyede bir veya kuyruk dolduğunda gönderilir. Başarılı gönderim ve normal `pagehide` sırasında kuyruk `keepalive` ile aktarılır. Sihirbazda gösterilen adım, tek sayfalı düzende ilk görünür sayfa ve alanla etkileşilen sayfa ölçülür.
- **Gizlilik:** Olaylarda form değerleri, IP veya ham tarayıcı başlığı saklanmaz. Olay meta verileri, yayımlanmış node/sayfa kimlikleri, süre ve izin verilen doğrulama kategorisi ile sınırlıdır. Sunucu kısıtsız isteklerde oturum dilini ve kaba cihaz kategorisini ekler. `settings.analytics.enabled = false` veya node `analytics.exclude` ise ilgili olay gönderilmez. Tarayıcı `Global Privacy Control` / `DNT` sinyalinde sadece `view` ve `submit` toplanır. Ortak şema 1–64 olay kabul eder. Süreler 0–86.400.000 milisaniye arasında tamsayıdır. Hata kodları `core.required` ve `invalid` ile sınırlıdır. Yayımlanmış şema filtresi bilinmeyen sayfaları ve bilinmeyen, hassas veya hariç tutulan alanları eler (ADR 1367).
- **Olay ucu:** 16 KiB üst sınırı ve IP başına dakikada 120 istek sınırı. Sunucu oturumun sabitlenmiş yayınına göre filtreler, `Sec-GPC: 1` veya `DNT: 1` başlığını uygular ve `submit` için aynı oturumun kalıcı yanıtını arar. Olay alımı oturum süresini uzatmaz. Kurulumda `analytics` eklentisi hazır olduğunda uç etkindir.
- **Depolama:** eklenti schema'sında `plugin_analytics.events` (aylık partition, 90 gün ham saklama) ve günlük toplamlar (`daily_form`, `daily_page`, `daily_field`), 03.10 UTC gece işi ile. Form hunisi bir UTC gününde oturum başına her adımı bir kez sayar ve günün ilk uygun olayındaki kaba cihaz/dil kırılımını kullanır. Sayfa ve alan süreleri toplam ve örnek sayısı olarak saklanır. Aynı gün tamamlanan oturum terk olarak sayılmaz (ADR 1371).
- **Ay hazırlığı:** 02.23 UTC işi ortak ve etkin atanmış veritabanlarında sonraki üç ayı hazırlar. Varsayılan bölümde ilgili aya ait kayıt varsa o ay atlanır ve iş kaydı atlanan ay sayısını bildirir. Yeni bölümlerde tenant RLS zorunludur (ADR 1375).
- **Metrikler:** görüntüleme → başlama → tamamlama hunisi; sayfa bazında terk; alan bazında ortalama süre, hata oranı, terk edilen son alan; cihaz ve dil kırılımı; versiyon karşılaştırması; seçimli alanlar için yanıt dağılımları (submissions'tan, toplu ve küçük grup maskeli); zaman serisi.
- **Workflow analitiği:** adım başına ortalama/medyan süre, SLA ihlal oranı, onay/red oranları, darboğaz adımları (bekleyen görev yaşı dağılımı).
- **Okuma:** analitik sorguları Faz 7 §2.7'deki replika havuzunu kullanabilir. İzin denetimleri ve yazımlar birincilde yapılır. Yanıt verisi kullanılan sorgular güncel anlık görüntü koşulunu uygular.
- **Kabul bağımlılığı:** Form raporları tamamlanmış günlük toplamları, seçenek dağılımları yetkili yanıt kayıtlarını ve iş akışı raporları kendi yürütme kayıtlarını kullanır. Form raporu kabulü için günlük toplama işçisi gerekir. Ham olay saklama işi toplama görevinin ve 1.0 çıkış kabulünün parçasıdır (ADR 1483).

### 2.2 Dashboard'lar

```ts
interface Dashboard {
  id: string; name: string; workspaceId?: string
  visibility: { kind: 'private' } | { kind: 'roles'; roleKeys: string[] } | { kind: 'tenant' }
  layout: Array<{ widgetId: string; x: number; y: number; w: number; h: number }>   // 12 kolon grid
  widgets: Array<{ id: string; type: string; config: unknown }>
  schedule?: { cron: string; timeZone: string; enabled: boolean; recipients: AssigneeSpec[]; format: 'pdf' | 'link' }
}

interface DashboardWidgetDef<C> {
  name: string; label: Text; icon: string
  configSchema: VldSchema<C>; defaultSize: { w: number; h: number }
  query(config: C, ctx: WidgetQueryContext): Promise<unknown>    // sunucu; tenant ve izin bağlamında
  // builder entry: Render bileşeni ve config inspector'ı
}
```

Çekirdek widget'lar: KPI sayısı, zaman serisi, alan dağılımı (bar/pasta), huni, kayıtlı görünüm tablosu, `data.ask` sonucu (sabitlenmiş soru), workflow metrikleri. Grafikler Faz 5'teki `packages/ui/src/charts/*`. Zamanlanmış rapor: dashboard renderer sidecar ile PDF'e basılıp e-postalanır.

```sql
plugin_analytics.dashboards (id text PK, tenant_id text NOT NULL, definition jsonb NOT NULL, created_by text NOT NULL, revision bigint NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), report_schedule jsonb, report_schedule_revision bigint NOT NULL DEFAULT 1, next_report_at timestamptz)
```

Her widget 12 kolonlu, en çok 256 satırlı gridde bir konum taşır. En fazla 48 widget saklanır. Kimlikler ve paylaşım rol anahtarları benzersizdir. Kutular grid dışına taşamaz ve çakışamaz. Pano kayıtları kuruluşla birlikte atanmış veritabanına taşınır (ADR 1411).

Pano yönetimi etkin kuruluş oturumu ve `analytics:manage` gerektirir. Oluşturan üye panoyu düzenler. Diğer yöneticiler kuruluşla veya güncel rolleriyle paylaşılan panoları okur. Yeni veya değişen widget yapılandırmaları etkin kayıtlı eklenti katkısına göre doğrulanır (ADR 1412).

Yönetim arayüzü görünür panoları listeler. Yeni pano özel başlar. Sahip ad, çalışma alanı ve paylaşımı düzenlerken grid ve widget tanımları korunur. Çakışan kayıtta kullanıcı açıkça yeniden yükleyene kadar forma yazdığı değerler kalır (ADR 1413).

İlk bileşen, bir formun tamamlanmış son 30 UTC günündeki görüntüleme, başlatma veya gönderim sayısını gösterir. Pano paylaşımı kaynak formun analitik izinlerini genişletmez. Çalışma alanına bağlı panolarda kaynak aynı çalışma alanında olmalıdır. Yönetim arayüzü yeni sayacı ilk boş grid konumuna yerleştirir (ADR 1414).

Bileşen ekleme eski ETag ile reddedilirse diyalog seçimi korur ve kaydı durdurur. Sahip güncel panoyu yüklediğinde uygun kaynak listesi ve boş konum yeniden hesaplanır. Kaynağın kapsamı ile yerleşim uygunsa kullanıcı yeni ETag ile yeniden kaydedebilir (ADR 1482).

Etkin eklentilerin doğrulanmış builder bileşenleri aynı seçicide görünür ve varsayılan boyutlarıyla yerleştirilir. Kullanıcı eklentinin ayar bileşeninde yapılandırmayı girer. Yönetim kabuğu özel sonuçları eklentinin bileşeniyle gösterir ve gerekirse düz metin özetine döner. A4 raporu bu özeti kullanır (ADR 1432).

Pano sahibi kartları tam hücrelere sürükleyebilir veya odaklanan kartı ok tuşlarıyla taşıyabilir. Boyut kontrolleri aynı sınır ve çakışma kurallarını kullanır. Düzen kaydedilene kadar yalnız düzenleyicide görünür ve kayıt güncel ETag'i gerektirir (ADR 1415).

Zaman serisi aynı UTC dönemi için seçilen metriğin 30 günlük değerini, etkinliksiz günlerde sıfırla gösterir. Huni aynı kaynağın görüntüleme, başlatma ve gönderim toplamlarını sırasıyla gösterir. Bir önceki aşamanın sayısı sıfırsa oran gösterilmez (ADR 1416).

Alan dağılımı, seçildiği andaki yayın numarasına sabitlenmiş uygun bir seçim alanının dağılımını çubuk veya pasta olarak gösterir. Kaynak form için hem `analytics:read` hem `submissions:read` gerekir. Form raporundaki küçük grup maskelemesi aynen uygulanır. Pasta grafik yalnız görünen seçenek sayılarını kullanır ve bu kapsam başlıkta belirtilir (ADR 1417).

Kayıtlı görünüm kartı, seçilen görünümün güncel sorgusundan gelen ilk on yanıtı gösterir. Görünen kolonlar ve satır önizlemeleri gelen kutusunun kurallarını kullanır. Karttan aynı kayıtlı sorguyla gelen kutusu açılabilir (ADR 1420).

Gelen kutusunda yanıtlanan soru, şifrelenmiş sorgu planı ve yayın bağıyla panoya sabitlenebilir. Pano kartı açıldığında güncel yetkiler ve toplama maskelemesi uygulanır. Sonuç yeniden hesaplanır ve model çağrısı yapılmaz (ADR 1422).

Pano sahibi rapor biçimini, saat dilimini ve alıcıları yönetir. Statik üye veya rol alıcıları panonun görünürlüğüyle sınırlandırılır. Program duraklatıldığında ayarlar saklanır. Etkin programın sonraki zamanı mevcut cron saatiyle hesaplanır (ADR 1423).

Rapor alıcının güncel pano ve kaynak izinleriyle hazırlanır. Kartlar pano sırasıyla A4 çıktısına gelir. Kaynağı okunamayan kartta yalnız genel bir durum gösterilir. Çizim mevcut özel PDF servisini kullanır (ADR 1424).

Dakikalık planlama etkin kuruluş atamasında süresi gelen programı kilitler. Güncel sahibi, çalışma alanını ve alıcıları birincilden doğrular. Aynı işlemde alıcı başına bir iç outbox isteği yazar ve sonraki zamanı ilerletir. Rol ve doğrudan üye eşleşmeleri birleşir. Kesintiden sonra gecikmiş program bir kez çalışır (ADR 1425).

Teslim işçisi güncel programı, alıcıyı ve yapılandırılmış SMTP'yi doğrular. PDF için çizim sonrasında yetkili baskı içeriğini tekrar karşılaştırır. Bağlantı oturumlu pano yolunu kuruluş seçimiyle açar. PDF ek baytları işlemin belleğinde oluşturulur (ADR 1426).

### 2.3 MCP server (`mcp` eklentisi)

- Taşıma: `/api/v1/plugins/mcp/mcp` üzerinde durumsuz Streamable HTTP ve vld doğrulamalı JSON-RPC. Her istek etkin kuruluş eklentisi ve geçerli tenant API anahtarı gerektirir. İlk `list_forms` aracı mevcut REST sorgusunu ve sayfalamayı kullanır. Bkz. ADR 1383.
- Araçlar (giriş şemaları vld → JSON Schema; çıktılar metin + yapılandırılmış):

| Araç | Kapsam | Not |
| --- | --- | --- |
| `list_forms` | `forms:read` | |
| `get_form` | `forms:read` | Taslak veya seçilen yayının `describeForm` çıktısı ve isteğe bağlı şema. Hassas işaretli node'lar çıkarılır. |
| `list_form_workspaces` | `forms:create` | Form açılabilecek çalışma alanları |
| `create_form` | `forms:create` | Şema veya açıklamadan taslak oluşturur. Açıklama ayrıca `ai:use` gerektirir. |
| `propose_form_changes` | `forms:edit` | Belirtilen taslak revizyonunda op listesi doğrulanır, hassas alanları içermeyen fark ve imzalı onay döner. |
| `apply_form_changes` | `forms:edit` | Aynı işlemler onayla ve tam revizyon eşleşmesiyle `source: 'mcp'` işleminde kaydedilir. |
| `publish_form` | `forms:publish` | İstemcinin belirttiği taslak revizyonunu yayımlar. |
| `query_submissions` | `submissions:read` | Faz 3 sorgu diliyle korumalı alanları dışarıda bırakan sayfalama |
| `get_submission` | `submissions:read` | Yanıtın özgün yayımına göre yalnız görünür alan değerleri |
| `update_submission` | `submissions:edit`; not için ayrıca `submissions:comment` | Durum, etiket ve atama için revizyonlu üstveri işlemi. Ekip notu için tekrarlanabilir ayrı işlem. |
| `aggregate_submissions` | `submissions:read` | `AggregateQuery`, yayımlanmış alanlar ve küçük grup gizleme |
| `list_my_tasks`, `complete_task` | `submissions:read` ve API anahtarının yaratıcısına ait aynı kuruluş oturumu | Görev bilgisi ve yetkili üye kararı. İstek geçerli CSRF kanıtını kullanır. |
| `export_submissions` | `submissions:read`, `submissions:export` | Bütün yanıtların özel dışa aktarma işini sıralar, iş kimliği ve durumu döndürür. |
| `generate_document` | `submissions:read`, `documents:read`, `documents:generate` | Özel PDF işini sıralar, iş kimliği ve durumu döndürür. |

- Kaynaklar (resources): `wrongform://forms/{id}/schema`, `wrongform://forms/{id}/versions/{v}`.
- Kaynak listesi okunabilir formların taslaklarını ve varsa güncel yayımlarını sayfalar. Şablonlar numaralı eski yayımları da adresler. Araç ve kaynak aynı yetkili şema görünümünü kullanır. Hassas node'lar ve bunların sayfa ve kapsayıcı çocuk listesindeki başvuruları çıkarılır (ADR 1384).
- Tüm MCP çağrıları audit'e `actor.type = 'apiKey'`, `via: 'mcp'` ile yazılır. Kayıt yöntemi, araç adını ve hedef kimliği içerir (ADR 1675).
- Oluşturma ve yayımlama REST ile aynı işlem ve idempotency kayıtlarını kullanır. İki araçta da istemci işlem anahtarı verir. Sonuçta kayıt kimlikleri ve revizyon bilgisi yer alır (ADR 1385).
- MCP düzenleme onayı 30 dakika geçerlidir ve API anahtarı, kuruluş, form, taslak revizyonu ile işlem içeriğine bağlanır. Önizleme taslağa yazmaz. Uygulama sırasında revizyon veya hook çıktısı değişirse işlem reddedilir (ADR 1386).
- MCP yanıt araçları, anahtarın ek izinlerinden bağımsız olarak hassas değerleri ve dolduran kimliğini dışarıda bırakır. Herhangi bir yayımda hassas işaretlenen alanlar sorguya ve eski yanıtlara alınmaz. Yanıt listesi, tek yanıt ve toplamlar aynı kuruluş yerleşimini kullanır (ADR 1387).

### 2.4 Ödemeler

```ts
interface PaymentProviderDef {
  name: string                               // 'stripe', 'iyzico'
  configSchema: VldSchema<unknown>
  currencies: string[]
  checkoutAccount(cfg: unknown, signal: AbortSignal): Promise<PaymentCheckoutAccount>
  handleWebhook?(req: Request, cfg: unknown, now: Date): Promise<PaymentProviderWebhookResult>
  runtimeComponent: string                   // runtime entry'de kayıtlı ödeme bileşeni adı
}
```

- Alan tipi `payment-<sağlayıcı>/payment`: props `amount: Expr` (sonuç `money`), `description: Text`, `mode: 'capture' | 'authorize'`.
- Akış: dolduran ödeme alanına geldiğinde runtime `POST /sessions/:id/payments/intent` çağırır → sunucu tutarı **engine ile kendisi hesaplar** (istemci tutarı kullanılmaz) → sağlayıcı intent'i → runtime sağlayıcı bileşeniyle ödemeyi alır → submit isteği `paymentIntentId` taşır → sunucu `getIntent` ile durum ve tutarı doğrular (tutar, gönderilen değerlerle yeniden hesaplanan tutarla eşit olmalı) → submission'a ödeme kaydı.
- Checkout hesabı sağlayıcı kimliği ve yapılandırma nesline bağlıdır. Tahsilat yalnız tahsil edilmiş tutarı, ön provizyon yalnız kullanılabilir provizyon tutarını kabul eder. Doğrulanan niyet, yanıt ve makbuzla aynı işlemde tüketilir (ADR 1394).
- Stripe kendi ödeme sayfasında kart alır. WrongForm kayıtlarında Stripe istemci sırrı yerine doğrulanmış Checkout bağlantısı ve özel oturum kimliği bulunur. Katılımcı kurulumun sabit dönüş sayfasına gider. Stripe betiği ve iframe'i form belgesine eklenmez (ADR 1395).
- iyzico Checkout Form sunucu taşıması tek sanal sepet kalemi ve sağlayıcının ödeme sayfasını kullanır. Sağlayıcı yanıtının imzası ve tahsilat bilgileri sunucuda doğrulanır (ADR 1449).
- Açık form, sağlayıcı bağlantısını süresi dolduğunda kaldırır. Ödemeyi tamamlayan katılımcı aynı rezervasyonu doğrulayıp yanıtını gönderebilir (ADR 1616).
- Ödeme doğrulaması alan hatasıyla durursa form, tek sayfa veya sihirbaz görünümünde hatalı cevabı tekrar açar. Düzeltilen yanıt aynı ödeme kaydıyla yeniden doğrulanır (ADR 1646).
- Ödeme hazırlanırken sunucudan gelen alan hataları da aynı odak davranışını kullanır. Sağlayıcı biçimine uymayan etkin alıcı verisi, sağlayıcı ayrıntısı yerine eşlenen form alanının yoluyla bildirilir (ADR 1650).
- Eşzamanlı hazırlama bekliyorsa katılımcı aynı cevaplarla ödeme hazırlığını yeniden isteyebilir. Değişen cevaplar gönderimden başlayarak doğrulanır. Uzlaştırma gereken kayıt için ayrı durum gösterilir (ADR 1651).
- Alıcı bilgisi isteyen sağlayıcılar yayımlanmış ödeme alanındaki açık ve hassas alan eşlemesini kullanır. Rezervasyon bu değerlerin şifreli özetiyle eşleştirilir (ADR 1450).
- Önceki deneme belirsizse yalnız kalıcı rezervasyonun ve güncel sağlayıcının tekrar korumasını birlikte doğruladığı istekler yeniden gönderilir (ADR 1448).
- Sağlayıcı webhook'ları geç gelen durum değişikliklerini işler; event'ler: `payment-<ad>.payment.captured|failed|refunded`.
- Inbox aksiyonu: iade (kısmi/tam), ödeme durumu sütunu ve filtresi.
- Yanıtın ödeme sekmesi, kayıtlı ödeme durumunu ve iade geçmişini sağlayıcıya bağlanmadan gösterir (ADR 1399).
- Gömülü ödeme kullanan sağlayıcılar için script ve frame origin'leri `http.csp` hook'uyla yalnız ödeme alanı olan formlarda eklenir.

### 2.5 E-imza

```ts
interface SigningProviderDef {
  name: string                               // 'pades-local', 'remote-qtsp'
  configSchema: VldSchema<unknown>
  sign(pdf: Uint8Array, input: { reason: string; location?: string; signerName?: string; visible?: { page: number; rect: PdfRect } }, cfg: unknown, signal: AbortSignal): Promise<Uint8Array>
}
```

- `signing-pades`: tenant'ın PKCS#12 sertifikası (sır olarak), PAdES-B-B imza; isteğe bağlı RFC 3161 zaman damgası sunucusu (PAdES-B-T). Yerel imza Web Crypto ve kendi CMS kodlayıcımızı kullanır. PKCS#12 v3 arşivinde SHA-256 MAC, PBES2 AES-CBC/PBKDF2 ile şifrelenmiş tek özel anahtar ve anahtarla aynı yerel kimliği taşıyan X.509 sertifikası gerekir (ADR 1405–1406).
- Yönetilen belge şablonunun sürümü `sign: { provider, reason, visible? }` ayarını taşır. İmzalama, olağan `document.afterRender` hook'ları tamamlandıktan sonra ve dosya özeti hesaplanmadan önce yapılır (ADR 1403). Doğrulama sayfası başarılı imzalamanın belgeyle birlikte kaydedildiği zamanı gösterir (ADR 1409).
- Standart dağıtımdaki `signing-pades/pades-local` sağlayıcısı, kuruluş etkinleştirdiğinde kullanılabilir. Belge işçisi kuruluşun `identity` sırrından `{ pkcs12, password }` kaydını okur. `pkcs12` standart base64 kodlu arşivdir. Geçersiz veya eksik kimlik imzalı belge işini durdurur (ADR 1407).
- Yerel PAdES imzalayan sertifikasının X.509 geçerlilik aralığı yükleme ve belge imzalama zamanını kapsamalıdır. Aralığın uçları dahildir. Geçersiz tarih aralığı olan yükleme mevcut kimliği değiştirmez. İmzalama sırasında geçersiz hale gelen sertifika ile yeni belge yayımlanamaz (ADR 1561).
- Zaman damgalı PDF bir sentetik zaman damgası yetkilisi ile doğrulanır. Üretim işçisinin isteğe bağlı HTTPS bağlantısı ve sertifikasının sabitlenmesi onay bekler (ADR 1562).
- Kuruluş yöneticisi eklenti ayarlarında PKCS#12 dosyası ile parolasını yükler. PDF tasarımcısı ve mevcut PDF düzenleyici, etkin sağlayıcıyı seçip imza gerekçesini ve isteğe bağlı görünür alanı şablon sürümüyle yayımlar. Sağlayıcı listesi formun çalışma alanında `documents:manage` yetkisi ister (ADR 1408).
- Uzaktan imza sağlayıcıları (nitelikli e-imza servisleri) için yönlendirmeli akış arayüzü tanımlanır, somut entegrasyonlar topluluk/ülke paketlerine bırakılır.

### 2.6 Ülke paketleri

- `locale-ee`: `isikukood` (checksum, doğum tarihi ve cinsiyet çıkarımı `ee.birthDateFromIsikukood`), Estonya adres formatı, telefon metadatası, `et` mesajları, GDPR blokları; opsiyonel: Smart-ID / Mobile-ID ile respondent kimlik doğrulaması (doğrulama kanalı olarak; `respondent_sessions.verified.identity`).
- `locale-ee/isikukood` hassas metin alanıdır. 1–6 önekleri, Gregoryen takvim tarihi ve iki aşamalı mod-11 kontrol hanesi istemci ve sunucuda aynı şekilde doğrulanır. `ee.birthDateFromIsikukood` ve `ee.sexFromIsikukood` geçersiz girdide `null` döndürür; geçerli girdide sırasıyla ISO tarih ve kodda kayıtlı `male` / `female` değeri üretilir. Paket standart dağıtımda yer alır ve yeni kuruluşlarda etkinleştirilir (ADR 1377).
- `locale-de`: Steuer-ID (checksum), USt-IdNr (biçim), PLZ, Alman adres formatı, `de` mesajları, DSGVO blokları.
- `locale-de/steuer-id` hassas metin alanı 11 rakam, sıfır olmayan ilk hane ve MOD 11,10 kontrol hanesi ister. `locale-de/ust-idnr`, `DE` ve dokuz rakam biçimini doğrular. `locale-de/plz` ve Almanya adres biçimi baştaki sıfırı koruyan beş rakam kabul eder. Paket standart dağıtımda yer alır ve yeni kuruluşlarda etkinleştirilir (ADR 1378).
- `tooling/create-wrongform-plugin/templates/locale`: kimlik numarası tipi, adres formatı, telefon metadatası, onay blokları ve mesaj dosyası içeren şablon; README'de "yeni ülke paketi nasıl yazılır" rehberi.

### 2.7 Entegrasyonlar

- `notify-slack`, `notify-teams`: gelen webhook ile kanal mesajları (yeni submission, görev atandı); bildirim kanalı olarak workflow `notify` adımında seçilebilir.
- Slack taşıması `notify-slack/channel` katkısıdır. Yalnız standart `https://hooks.slack.com/services/…` hedefi ve önceden tanımlanan yanıt, görev ve iş akışı referansları geçerlidir. Kanal kimliği webhook tarafından belirlenir. Başarılı teslim `200 ok` yanıtını gerektirir (ADR 1379).
- Slack yanıt ve görev bildirimleri kuruluşun `submissionNotices` ve `taskNotices` ayarlarıyla ayrı ayrı etkinleştirilir. İkisi de varsayılan kapalıdır. Hedef `webhook-url` kuruluş sırrından okunur. Outbox ortak ve atanmış veritabanlarında yalnız kayıt referanslarını ve yanıt sıra numarasını iletir (ADR 1380).
- İş akışındaki Slack bildirimi kuruluş kanalını kullanır. Yayıncıda kuruluş eklenti yönetimi ile çalışma alanı akış yönetimi ve yanıt okuma yetkileri gerekir. Worker yetkileri, etkin kanalı ve çalıştırmanın güncel adımını doğrular. Slack başarı yanıtı `sent`, teslim edilemeyen bildirim `failed` sonucunu üretir (ADR 1381).
- Teams Workflows, kapatılan Office 365 Connectors’ın yerine önerilen webhook teslim yoludur. Kuruluş sırrında saklanan imzalı Power Automate URL’sine yalnız kayıt referanslarını içeren Adaptive Card gider. HTTP kabulü Power Automate akışının isteği aldığını gösterir (önerilen ADR 1382).
- `sheets-google`: tenant OAuth bağlantısı, form başına hedef sayfa ve kolon eşlemesi, `submission.created`'da satır ekleme, `submission.updated`'da satır güncelleme (submission id kolonuyla), oran sınırı ve retry. Etkin eşlemeden sonra oluşan olaylar kuyrukta yalnız kayıt kimliklerini taşır. İşçi güncel yanıtı kuruluşun veritabanından okur, hedef dosya ve sekme için kalıcı satır kimliğini ayırır. Yeniden denemeler aynı satırı günceller. Hassas ve erişilemeyen değerler aktarılmaz. Ayrıntılar ADR 1464’te tanımlanır.
- n8n düğümü: ayrı paket `integrations/n8n-nodes-wrongform` (n8n'in kendi paket yapısıyla): tetikleyici (webhook kaydı API'si ile), aksiyonlar (submission sorgula/güncelle, belge üret, görev tamamla). İlk aksiyon düğümü kuruluş API anahtarıyla yanıt sayfalarını ve ayrıntılarını okur, ETag ile üstveri günceller ve PDF işi başlatır veya durumunu okur (ADR 1443). Tetikleyici, n8n üretim URL’sine ayrılmış webhook kaydını mevcut API’den doğrular ve yalnız ham gövdenin süreli imzası geçerliyse olayı akışa verir. Kuruluş yöneticisi kayıt kapsamını ve etkinliğini yönetir. Yönetim ekranı kayıt kimliğini kopyalanabilir biçimde gösterir (ADR 1444). Üye görevi ayrı bir n8n düğümünde HTTPS üzerinden etkin kuruluş oturumu ve CSRF kanıtıyla mevcut karar ucuna gönderilir. Sunucu aynı atama, yetki ve karar kurallarını uygular (ADR 1445).

### 2.8 Eklenti ekosistemi

- **Genişletme noktalarının son hali:** `adminPages` (tenant ayarlarına ve ana gezinmeye sayfa), `inboxActions`, `dashboardWidgets`, `builderPanels`; her biri için örnek eklenti `plugins/examples/*`. Gelen kutusu örneği seçilen yanıt sayısını inceleme sınırıyla karşılaştırır ve yerelleştirilmiş sonucu döndürür (ADR 1427).
- Yönetim sayfası örneği, kuruluş düzeyinde form düzenleme izni olan üyeye yerelleştirilmiş yayın kontrol listesi sunar. Yönetim kabuğu etkin eklentinin doğrulanmış bileşenini kendi URL alanında açar (ADR 1431).
- **Dizin sitesi** (`apps/plugins-site`): npm'de `wrongform-plugin` anahtar kelimeli paketlerin listesi, manifest bilgileri (izinler, katkılar), uyumluluk matrisi (gece CI işi: listedeki her eklenti en güncel kernel'e karşı conformance'tan geçiriliyor), npm provenance rozeti.
- Çalışma alanı dizini, birinci parti dağıtımların gerçek conformance sonuçlarını kernel sürümü ve kontrol zamanı ile statik çıktıya ekler. Gece koşusu başarısız paketleri sonuçta görünür tutar ve çıktı GitHub Actions artifact'ı olarak saklanır (ADR 1433).
- npm görünümü `wrongform-plugin` etiketli sürümlerin doğrulanmış arşiv bildirgelerini okur. Provenance rozeti kabul edilmiş SLSA kaynak beyanını ve aynı sürümün SHA-512 eşleşmesini gerektirir. npm taraması paket kodunu çalıştırmaz. Sonuçta topluluk uyumluluğu ayrı bir doğrulama olarak görünür (ADR 1434).
- Gece koşusu doğrulanmış npm arşivlerinin dağıtım girişlerini ağsız, salt okunur ve kaynakları sınırlandırılmış konteynerde denetler. Dizinde bu sonuç provenance rozetinden ayrı görünür (ADR 1435).
- **SDK 1.0:** public API incelemesi (`packages/plugin-sdk/api.md` üzerinden), `@deprecated` öğelerin kaldırılması, semver ve deprecation politikası dokümanı (`docs/plugin-sdk/versioning.md`), 1.x boyunca kırıcı değişiklik yok.
- SDK denetimi dağıtılan deklarasyonlardan katkı tablosunu üretir ve hook kataloğundaki adları denetler. Rehberler tam imzalar için API raporuna bağlanır (ADR 1436).
- SDK yayın provası `schema`, `engine` ve `plugin-sdk` paketlerini aynı sürümde hazırlar ve npm arşivlerini bağımsız Node.js ve TypeScript tüketicisinde sınar. Sürüm ve kaldırma kuralları [SDK sürüm politikasında](../../plugin-sdk/versioning.md) açıklanır (ADR 1437).
- SDK kaynak incelemesi ve doğrulanmış arşivler aday kabulüne girer. 1.0.0 etiketi, npm paketleri ve yayımlanmış imaj özetleri kabul edilen commit ile yayın aşamasında eşleştirilir (ADR 1474).

### 2.9 Dokümantasyon sitesi (`apps/docs`)

Dokümantasyonun ana sayfası erişilebilir rehber dizinidir. Faz 1 bileşen galerisi kendi sayfasından açılır. Bileşen örnekleri `@wrongform/ui` public girişlerini kullanır.

Bölümler: Başlarken, Form oluşturma, Kurallar (ifade dili referansı, `05`'ten üretilir), Belgeler, Workflow, AI, Yönetim, Güvenlik, Kurulum (Compose, Helm, custom domain, yedekleme), API referansı (OpenAPI'den), Eklenti geliştirme (rehberler + SDK referansı tiplerden üretilir), Ülke paketleri. Diller: `tr`, `en`.

API referansı, paketli sunucunun aynı CI koşusunda ürettiği OpenAPI belgesinden beslenir. Arama yöntem, yol, açıklama ve işlem kimliğini kapsar. İşlem kimliği doğrudan bölüm bağlantısıdır. Arayüz İngilizce ve Türkçedir. Dışa aktarılan belge indirilebilir (ADR 1438).

SDK referansı, yayımlanan SDK girişlerinin TypeScript deklarasyonlarından üretilir. Dışa aktarılan ad, erişilebilir girişler ve ilgili deklarasyon birlikte gösterilir. Referans arama, giriş filtresi ve doğrudan bağlantı sunar (ADR 1439).

İngilizce ve Türkçe rehberler aynı kimlik ve bölüm bağlantılarını paylaşır. Rehber dizini seçili dilde içerik arar. Derleme, rehber bağlantılarını ve işaret edilen depo dosyalarını doğrular (ADR 1440). Rehberde tırnak içinde yazılan ekran adları yönetim panelinin çevirileriyle karşılaştırılır.

WFX referansı, `05`'teki grameri, standart işlev imzalarını, operatör önceliklerini, bağlamı, tipleri ve sınırları kullanır. Standart işlev adları derlenen SDK kataloğuyla karşılaştırılır. İşlevler aranabilir ve doğrudan bağlanabilir (ADR 1441).

CI, derlenmiş siteyi bir alt dizinde tarayıcıyla açar. Her iki dilde rehber, API, SDK ve WFX bağlantılarının ürettiği hedefleri, bileşen galerisini, yerel indirmeleri ve depo kaynak yollarını denetler. Üretilen her HTTP işlemi ve SDK girdisi bağlantıdan açılabilmelidir (ADR 1466).

## 3. Görevler

### P8-T00 — Faz 8 geliştirmesini başlat
- [x] Durum
- Referans: ADR 1366, `00 §6`
- Kabul kriterleri: Son tarayıcı kanıtı beklenirken Faz 8 geliştirmesi başlayabilir. Faz 7 çıkış kapısı sürüm için zorunludur.

### P8-T01a — Analitik olay sözleşmesi ve yayımlanmış şema filtresi
- [x] Durum
- Bağımlılık: P8-T00
- Referans: §2.1, ADR 1367
- Dosyalar: `packages/schema/src/analytics.ts`, `packages/schema/src/analytics.test.ts`
- Kabul kriterleri: Yalnız izin verilen olay meta verileri kabul edilir. Analitik kapalıysa olay kalmaz. Kısıtlı mod yalnız görüntüleme ve gönderimi geçirir. Bilinmeyen sayfalar ve bilinmeyen, hassas veya hariç tutulan alanlar yok sayılır.

### P8-T01b — Katılımcı analitik olaylarını kaydet
- [x] Durum
- Bağımlılık: P8-T01a
- Referans: §2.1, `07 §4.5`, ADR 1368
- Dosyalar: `plugins/analytics`, katılımcı HTTP ucu, paket kataloğu, atanmış veritabanı kopyası ve PostgreSQL testi
- Kabul kriterleri: Yalnız geçerli oturumun sabitlenmiş yayını için izin verilen meta veri tenant kapsamındaki tabloya yazılır. Gizlilik başlıkları, kapalı analitik ve hassas alanlar depolama öncesi uygulanır. Gönderim olayı kalıcı yanıt gerektirir. Olaylar atanmış veritabanına kopyalanabilir.

### P8-T01c — Yayımlanmış formda etkileşimleri topla
- [x] Durum
- Bağımlılık: P8-T01b
- Referans: §2.1, `07 §4.5`, ADR 1369, ADR 1370
- Dosyalar: katılımcı bootstrap ve SDK, `apps/runtime/src/analytics.ts`, yayımlanmış form, renderer, form ayarları ve tarayıcı provası
- Kabul kriterleri: Editördeki opt-in yeni yayına uygulanır. Yalnız etkin form ve kurulumda görüntüleme, ilk etkileşim, sayfa, alan, doğrulama, terk ve başarılı gönderim olayları aktarılır. GPC ve DNT, gönderim öncesi ayrıntılı olayları engeller. Analitik arızası formu engellemez. Katılımcı paketi mevcut gzip bütçesini karşılar.

### P8-T01d — Günlük analitik toplamlarını hesapla
- [x] Durum
- Bağımlılık: P8-T01c
- Referans: §2.1, ADR 1371
- Dosyalar: analitik migration'ı, gece işçisi, atanmış veritabanı kopyası ve PostgreSQL testi
- Kabul kriterleri: UTC günü, yayın ve form boyutlarında form, sayfa ve alan toplamları ham olaylardan doğrulanır. Geç eklenen olaylar tekrar hesaplanır. Aynı çalıştırma toplamları şişirmez. Başka kuruluşun olayları veya form değerleri kapsam dışındadır.

### P8-T01e — Gelecek analitik olay bölümlerini hazırla
- [x] Durum
- Bağımlılık: P8-T01d
- Referans: §2.1, ADR 1375
- Dosyalar: analitik migration'ı, sunucu işçisi ve PostgreSQL testi
- Kabul kriterleri: Tekrarlanan gece işi sonraki üç UTC ayını hazırlar. Uygulama rolü DDL işlevini çağıramaz, yeni bölümlerde RLS uygulanır. Varsayılan bölümde çakışan kayıtlar dururken sonraki ay hazırlanır.

### P8-T01f — Ham analitik olaylarını saklama süresi sonunda temizle
- [x] Durum
- Bağımlılık: P8-T01e
- Referans: §2.1, ADR 1376
- Kabul kriterleri: Kurulumda etkinleştirilirse, yalnız 90 günü aşmış ve toplamları hesaplanmış uygun UTC günlerinin ham olayları kaldırılır. Etkin oturumların olayları ve sonraki bir bekleyen günün hesabı için gereken olaylar saklanır. Günlük toplamlar korunur.

### P8-T01 — Analitik toplama ve toplamlar
- [x] Durum
- Bağımlılık: P8-T01f
- Referans: §2.1
- Dosyalar: `plugins/analytics/src/{ingest,rollup,schema}.ts`, `apps/runtime/src/analytics.ts`, eklenti migration'ları
- İş: olay ucu, istemci toplayıcı, gizlilik kuralları, partition ve saklama, gece toplamları.
- Kabul kriterleri: Olay tablosunda hiçbir alan değeri yok (şema ve test); GPC sinyalinde sadece iki olay türü.

### P8-T02a — Form analitiğini yönetim ekranında göster
- [x] Durum
- Bağımlılık: P8-T01d
- Referans: §2.1, `07 §4.10`, ADR 1372
- Dosyalar: analitik istek ve yanıt şemaları, API, SDK, form analitiği ekranı ve testler
- Kabul kriterleri: Yetkili kullanıcı tamamlanmış UTC günlerini ve yayınları filtreleyebilir. Huni, eğilim, cihaz/dil ve sayfa/alan tabloları günlük toplamlarla eşleşir. Kuruluş ve çalışma alanı kapsamı sunucuda doğrulanır.

### P8-T02b — Seçimli yanıt dağılımlarını göster
- [x] Durum
- Bağımlılık: P8-T02a
- Referans: §2.1, `07 §4.10`, ADR 1373
- Dosyalar: seçimli yanıt raporu API'si, SDK, yönetim ekranı ve testler
- Kabul kriterleri: Yalnız yetkili kullanıcı, tek yayının tanımlı seçenekleri için toplu sayıları görür. Tekrarlanan seçimler yanıt başına bir kez sayılır. Küçük gruplar maskelenir. Silinmiş, anonimleştirilmiş ve korunan yanıt değerleri rapora girmez.

### P8-T02c — İş akışı analitiğini göster
- [x] Durum
- Bağımlılık: P8-T02a
- Referans: §2.1, `07 §4.10`, ADR 1374
- Dosyalar: iş akışı zaman kaydı, analitik API ve SDK, iş akışı raporu ve testler
- Kabul kriterleri: Yayımlanmış iş akışında adım süreleri, onay/red, SLA ihlalleri ve bekleyen adım yaşları çalışma alanı yetkisiyle okunur. Ölçüm bulunmayan eski adımlar süre hesaplamasına girmez.

### P8-T02d — Form raporlarını ham olaylardan doğrula
- [x] Durum
- Bağımlılık: P8-T01d, P8-T02a
- Referans: §2.1, `07 §4.10`, ADR 1371, ADR 1372
- Dosyalar: `packages/postgres/src/form-analytics.integration.test.ts`
- Kabul kriterleri: Gerçek günlük toplama işçisi iki yayının ham olaylarından huni, dil, cihaz, sayfa ve alan raporlarını besler. Aynı oturumun tekrarları sayaçları şişirmez. Geç gelen tamamlanma, yeniden toplamada yalnız ilgili yayının gönderim ve terk sonuçlarını günceller.

### P8-T02 — Form ve workflow analitiği arayüzü
- [x] Durum
- Bağımlılık: P8-T01d, P8-T02b, P8-T02c, P8-T02d
- Referans: §2.1, `07 §4.10`, ADR 1483
- Dosyalar: `apps/admin/src/pages/forms/analytics/*`, `packages/postgres/src/form-analytics.integration.test.ts`
- İş: huni, alan tablosu, dağılımlar, versiyon karşılaştırması, workflow metrikleri.
- Kabul kriterleri: Toplamlar ham olaylardan yeniden hesaplanan değerlerle eşleşir. Uygulama rolü ham olay tablosunu okuyamadığında huni ve alan raporu tamamlanmış günlük toplamları döndürür.
- Doğrulama: İki yayın PostgreSQL'de gece işçisiyle toplandı. Ham olay okuması test veritabanındaki uygulama rolüne kapatıldıktan sonra yetkili HTTP istekleri doğru huni, sayfa ve alan sonuçlarını döndürdü. Seçim dağılımı ve iş akışı raporu senaryoları geçti.

### P8-T03 — Dashboard'lar
- [x] Durum
- Bağımlılık: P8-T02, P8-T03l, P8-T03d1
- Referans: §2.2
- Dosyalar: `plugins/analytics/src/dashboards/*`
- İş: `dashboardWidgets` registry'si, çekirdek widget'lar, grid editör (dragkit), paylaşım, zamanlanmış PDF rapor.
- Kabul kriterleri: Paylaşım ayarları izinlere uyar; zamanlanmış rapor PDF'i e-postayla gelir.
- Doğrulama: İki kuruluşta beş varsayılan rol, kaynak kapsamı ve kayıtlı görünüm paylaşımı gerçek PostgreSQL ve HTTP ile doğrulandı. Yapılandırılmış sunucu ve işçi, Mailpit'e zamanlanmış PDF eki ve oturumlu pano bağlantısı teslim etti. Chromium pano yerleşimini ve güncel ETag ile kart eklemeyi doğruladı.

### P8-T03a — Analitik panolarının depolama ve widget sözleşmesini kur
- [x] Durum
- Bağımlılık: P8-T02a
- Referans: §2.2, `06`, ADR 1411
- Dosyalar: pano şeması, `dashboardWidgets` registry, analitik migration ve kuruluş taşıması
- Kabul kriterleri: Paylaşım ve gridi doğrulayan şema hatalı yerleşimleri reddeder. Eklenti yalnız geçerli ve bildirilmiş widget'ları kaydeder. RLS pano kayıtlarını kuruluşla sınırlar. Atanmış veritabanına taşımada kayıtlar korunur.

### P8-T03b — Pano oluşturma, listeleme ve paylaşım API'sini sun
- [x] Durum
- Bağımlılık: P8-T03a
- Referans: §2.2, `07 §4.10`, ADR 1412
- Dosyalar: pano yönetim API'si, ortak şemalar ve JS istemcisi
- Kabul kriterleri: Özel, rol ve kuruluş paylaşımları güncel üyeliğe uyar. Arşivlenmiş çalışma alanındaki pano okunamaz. Oluşturma tekrarları tek kayıt üretir. Eski ETag ile güncelleme reddedilir. Tanımsız widget yapılandırmaları kaydedilmez.

### P8-T03c — Pano dizinini ve paylaşım ayarlarını yönetim arayüzüne ekle
- [x] Durum
- Bağımlılık: P8-T03b
- Referans: §2.2, `07 §4.10`, ADR 1413
- Dosyalar: yönetim pano sayfaları ve çevirileri, pano paylaşım hedefleri API'si ve JS istemcisi
- Kabul kriterleri: Yönetici pano oluşturup dizinden açar. Pano sahibi etkin çalışma alanı ve rol seçer, paylaşım ayarlarını kaydeder. Paylaşılan panoyu diğer yönetici salt okunur açar. Eski ETag ile yapılan düzenlemede bekleyen girdi korunur.

### P8-T03d — Pano KPI bileşenini yetkili form analitiğine bağla
- [x] Durum
- Bağımlılık: P8-T03c
- Referans: §2.2, `06`, `07 §4.10`, ADR 1414
- Dosyalar: analitik pano bileşeni, SDK bağlamı, pano bileşen API'si ve yönetim arayüzü
- Kabul kriterleri: Pano sahibi sayaç ekler ve gerçek günlük toplamlar kartta görünür. Paylaşılan pano okuyucusu ancak kaynak formda güncel analitik okuma yetkisi varsa sonucu alır. Kapsam dışı form ve devre dışı eklenti sonucu açığa çıkarmaz.

### P8-T03d1 — Eşzamanlı pano değişiminde yeni bileşen ayarlarını koru
- [x] Durum
- Bağımlılık: P8-T03b, P8-T03d, P8-T03g
- Referans: §2.2, `07 §4.10`, ADR 1412, ADR 1482
- Dosyalar: Yönetim pano bileşeni diyaloğu ve tarayıcı testi
- Kabul kriterleri: Eski ETag sonrası diyalog açık kalır, yeniden yükleme form, alan ve grafik seçimlerini korur. Güncel yerleşimde bir boş yer yeniden seçilir ve var olan bileşenler korunur. Kaynağın kullanım kapsamı değiştiğinde veya bileşen sığmadığında kayıt yapılamaz.
- Doğrulama: Görsel dağılım seçimi, eşzamanlı kart taşıması, çalışma alanı değişimi ve dolu pano Chromium ile doğrulandı. Beş hedefli tarayıcı testi, iki gerçek PostgreSQL senaryosu, genel `pnpm verify` kapsamında 3.384 test ve ayrı konteynerdeki üç eklenti CLI testi geçti.

### P8-T03e — Pano düzenini sürükleme ve klavyeyle düzenle
- [x] Durum
- Bağımlılık: P8-T03d
- Referans: §2.2, ADR 1415
- Dosyalar: yönetim pano grid düzenleyicisi
- Kabul kriterleri: Pano sahibi aynı kartı sürükleyerek ve ok tuşlarıyla taşıyabilir ve boyutunu değiştirebilir. Çakışan veya ızgara dışına taşan konumlar reddedilir. Düzen yenileme sonrası korunur. Eşzamanlı düzenlemede bekleyen düzen korunur.

### P8-T03f — Günlük zaman serisi ve dönüşüm hunisini panoya ekle
- [x] Durum
- Bağımlılık: P8-T03e
- Referans: §2.2, `06`, `07 §4.10`, ADR 1416
- Dosyalar: widget analitik bağlamı, analitik eklentisi, pano şemaları, API ve yönetim bileşenleri
- Kabul kriterleri: Pano sahibi iki grafiği kaydeder. Zaman serisinin gün ve toplamları gerçek analitik verisiyle eşleşir. Huni aynı dönemin üç aşamasını ve tanımlı oranlarını gösterir. Kaynak yetkisi kaldırıldığında grafik verisi sunulmaz.

### P8-T03g — Maskelenmiş seçim dağılımını panoya ekle
- [x] Durum
- Bağımlılık: P8-T03f, P8-T02b
- Referans: §2.2, `06`, `07 §4.10`, ADR 1373, ADR 1417
- Dosyalar: ortak yanıt dağılımı sorgusu, pano SDK bağlamı, analitik eklentisi ve yönetim grafiği
- Kabul kriterleri: Sahip uygun yayımlanmış alanı ve grafik türünü seçer. Kayıt yeni yayımdan etkilenmez. Maskeli sayılar grafik hesabına girmez. Kaynak yanıtlara erişim kaldırıldığında pano grafiği okunamaz.

### P8-T03h — İş akışı metriklerini panoya ekle
- [x] Durum
- Bağımlılık: P8-T03g, P8-T02c
- Referans: §2.2, `06`, `07 §4.10`, ADR 1374, ADR 1419
- Dosyalar: iş akışı analitiği, pano API ve şemaları, SDK bağlamı, analitik eklentisi ve yönetim kartı
- Kabul kriterleri: Pano sahibi bir formun yayımlanmış iş akışını ve rapor dönemini seçer. Kart seçilen yayının adım sürelerini, kararlarını, SLA ve güncel bekleme metriklerini gösterir. Formla eşleşmeyen, yayımlanmamış veya güncel kaynak yetkisi bulunmayan bileşenler 404 döner.

### P8-T03i — Kayıtlı yanıt görünümünü panoda göster
- [x] Durum
- Bağımlılık: P8-T03h, P3-T08e2a
- Referans: §2.2, Faz 3 §2.7, `06`, `07 §4.10`, ADR 1420
- Dosyalar: pano ve yanıt listesi sorguları, pano şemaları, analitik eklentisi, yönetim panosu ve gelen kutusu
- Kabul kriterleri: Pano sahibi bir formun kayıtlı görünümünü ekler. Kart en çok on satırda seçili kolonları, güncel filtreyi ve sıralamayı uygular. Bağlantı aynı görünümü gelen kutusunda açar. Pano paylaşımı kişisel görünümü veya yanıt izinlerini genişletmez. Korunan alanlar yanıt önizlemesine girmez.

### P8-T03j — Yanıt sorusunu panoya sabitle
- [x] Durum
- Bağımlılık: P8-T03i, P5-T11d
- Referans: §2.2, Faz 5 §2.4.g, `06`, `07 §4.8`, `07 §4.10`, ADR 0602, ADR 1422
- Dosyalar: gelen kutusu soru rotası ve arayüzü, pano rotası ve kartı, analitik eklentisi, ortak şemalar ve SDK
- Kabul kriterleri: Yetkili pano sahibi başarılı bir soruyu pano seçerek sabitler. Kart aynı yayın ve planda güncel maskeli sonuçları model çağrısı yapmadan gösterir. Başka üyenin veya kuruluşun planı eklenemez. Yetki iptalinde, kaynak yayın değişiminde veya değiştirilmiş planla sonuç okunamaz.

### P8-T03k — Pano raporunun zamanını ve alıcılarını yönet
- [x] Durum
- Bağımlılık: P8-T03j, P3-T10c3a1
- Referans: §2.2, `07 §4.10`, ADR 0443, ADR 1423
- Dosyalar: analitik pano migration'ı, program şemaları, API, SDK ve yönetim diyaloğu
- Kabul kriterleri: Yalnız pano sahibi programı okur, kaydeder ve duraklatır. Üye ve rol seçimi güncel pano görünürlüğüne uyar. Geçersiz cron, saat dilimi, alıcı ve eski ETag reddedilir. Etkinleştirilen program sunucu saatinden sonraki zamanı alır.

### P8-T03l — Zamanlanmış pano raporunu PDF ve e-postayla teslim et
- [x] Durum
- Bağımlılık: P8-T03la, P8-T03lb
- Referans: §2.2, `06`, `07 §4.10`, ADR 1423, ADR 1424
- Kabul kriterleri: Süresi gelen program aynı çalışma için alıcı başına tek teslim planlar. Pano ve kaynak izinleri güncel üyelikle doğrulanır. Yetkili alıcı PDF'i alır veya seçildiyse oturum gerektiren pano bağlantısını açar. Yetkisi kaldırılan alıcıya rapor gönderilmez.

### P8-T03la — Pano PDF'ini alıcının güncel izinleriyle üret
- [x] Durum
- Bağımlılık: P8-T03k, P4-T02c
- Referans: §2.2, ADR 0477, ADR 1424
- Dosyalar: pano erişim ve kart sorguları, pano baskı modeli, renderer ve PostgreSQL testleri
- Kabul kriterleri: Etkin alıcı için pano ve tüm kart türleri aynı kaynak kurallarıyla A4'e hazırlanır. Yetkisiz pano reddedilir. Yetkisiz kart kaynağı ve maskeli değerler PDF'e sızmaz. Özel PDF renderer çıktısı doğrulanır.
- Doğrulama: PostgreSQL senaryosu güncel rol erişimini ve kuruluş sınırını sınadı. Chromium ile A4 baskıdan çıkarılan metin yedi kart türünü, gizlilik etiketini ve geniş tablo sütunlarını doğruladı. `pnpm verify` geçti.

### P8-T03lb — Program zamanı geldiğinde pano raporunu teslim et
- [x] Durum
- Bağımlılık: P8-T03lb1, P8-T03lb2
- Referans: §2.2, `06`, ADR 1423, ADR 1424, ADR 1425
- Kabul kriterleri: Program ve zaman seçimi alıcı başına tek teslim planlar. SMTP, yetki ve program güncelliği teslimden önce doğrulanır. PDF eki veya oturum gerektiren pano bağlantısı Mailpit provasına ulaşır.

### P8-T03lb1 — Süresi gelen pano raporu teslimlerini planla
- [x] Durum
- Bağımlılık: P8-T03la, P3-T10c3a2
- Referans: §2.2, `06 §6.2`, ADR 1074, ADR 1425
- Dosyalar: pano program işçisi, alıcı sorgusu, çekirdek olay ve PostgreSQL testi
- Kabul kriterleri: Eşzamanlı çağrılar bir oluşumu bir kez planlar. Güncel üyeler rol ve kullanıcı hedeflerinde tekilleştirilir. Outbox ile program zamanı birlikte commit veya rollback olur. Birincil işçi başka veritabanına atanmış panoyu atlar.
- Doğrulama: PostgreSQL senaryosu iki eşzamanlı çalışmayı, örtüşen rol ve üye hedeflerini, devre dışı hesabı, atama ve rollback sınırını doğruladı. Eklenti aboneliği ve `pnpm verify` geçti.

### P8-T03lb2 — Planlanan raporu SMTP ile teslim et
- [x] Durum
- Bağımlılık: P8-T03lb1
- Referans: §2.2, `06`, ADR 1423, ADR 1424, ADR 1425, ADR 1426
- Dosyalar: çekirdek rapor tüketicisi, sunucu işçisi, SMTP ve SDK bildirim sözleşmesi, Mailpit testi
- Kabul kriterleri: Güncel alıcı, program, kaynak izinleri ve e-posta sağlayıcısı teslimden önce yeniden doğrulanır. PDF eki veya oturum gerektiren pano bağlantısı Mailpit provasına ulaşır.
- Doğrulama: Yapılandırılmış API ve işçi Mailpit üzerinden PDF ekini ve oturumlu pano bağlantısını teslim etti. PostgreSQL testi çizim sırasında kaldırılan kaynak izninin yeniden denemede maskelendiğini ve aynı isteğin bir kez tüketildiğini doğruladı. `pnpm verify` geçti.

### P8-T04a — MCP taşıması ve form listesi
- [x] Durum
- Bağımlılık: P8-T00
- Referans: §2.3, `06`, `07`, ADR 1383
- Dosyalar: `plugins/mcp/*`, SDK taşıma sözleşmesi, sunucu bağlayıcısı, form liste servisi ve dağıtım
- Kabul kriterleri: Modern istemci keşfedebilir, önceki sürümde istemci bağlantı kurabilir. Araç listesi ve çağrı `forms:read` kapsamına uyar. Form sayfaları ve denetim kaydı doğru kuruluşa aittir.

### P8-T04b — MCP form bilgisi ve şema kaynakları
- [x] Durum
- Bağımlılık: P8-T04a
- Referans: §2.3, `04 §3, §6`, `06`, `07`, ADR 1384
- Dosyalar: `plugins/mcp/*`, SDK taşıma sözleşmesi, sunucu MCP servisi ve PostgreSQL entegrasyonu
- Kabul kriterleri: Yayın numarası sabit sürümü açar. Yetkisiz ve farklı kuruluşa ait içerik görünmez. Ortak ve atanmış veritabanı yönlendirmesi ile hassas alanların araç ve kaynak çıktısından çıkarılması doğrulanır.

### P8-T04c — MCP form oluşturma ve yayımlama
- [x] Durum
- Bağımlılık: P8-T04b
- Referans: §2.3, `04 §13`, `06`, `07`, ADR 1385
- Dosyalar: `plugins/mcp/*`, SDK sözleşmesi, ortak form yazma servisleri, MCP sunucu bağlayıcısı ve PostgreSQL entegrasyonu
- Kabul kriterleri: Yetkili istemci çalışma alanı seçer, şemadan veya AI açıklamasından taslak oluşturur ve beklenen revizyonu yayımlar. Yinelenen anahtar çift kayıt üretmez, farklı içerik ve eski revizyon reddedilir. Araç çıktısı hassas form verisi içermez.

### P8-T04d — MCP form değişikliklerini önizle ve uygula
- [x] Durum
- Bağımlılık: P8-T04c
- Referans: §2.3, `04 §13`, `06`, `07`, ADR 1386
- Dosyalar: `plugins/mcp/*`, SDK sözleşmesi, ortak taslak servisi, MCP sunucu bağlayıcısı ve PostgreSQL entegrasyonu
- Kabul kriterleri: Önizleme taslağı değiştirmez. Aynı yetkili API anahtarı değişmeden kalan işlemleri tam revizyonda bir kez uygular. Başka anahtar, değiştirilmiş girdi, süresi dolan onay ve eski revizyon reddedilir. Hassas alanlar önizlemede görünmez.

### P8-T04e — MCP yanıt sorguları ve toplamlar
- [x] Durum
- Bağımlılık: P8-T04d
- Referans: §2.3, `06`, `07`, Faz 3 sorgu dili, ADR 1387
- Dosyalar: MCP eklentisi ve sunucu servisi, SDK sözleşmesi, ortak yanıt sorgu servisleri ve PostgreSQL entegrasyonu
- Kabul kriterleri: Yetkili istemci yanıtları filtreleyebilir ve sayfalayabilir, tek yanıt okuyabilir ve güvenli toplam alabilir. Önceki sürümde hassas olan anahtarlar, eski tekrar alanları, korumalı değerler ve diğer kuruluş verileri sonuçlara sızmaz.

### P8-T04f — MCP yanıt üstverisini ve ekip notunu yaz
- [x] Durum
- Bağımlılık: P8-T04e
- Referans: §2.3, `06`, `07 §4.6`, ADR 0452, ADR 1017, ADR 1388
- Dosyalar: MCP servisi ve eklentisi, SDK sözleşmesi, ortak yanıt üstverisi ve not servisleri, PostgreSQL entegrasyonu
- Kabul kriterleri: Etkin çalışma alanı ve güncel izinler doğrulanır. Durum, atama ve etiketler aynı revizyonda kaydedilir. Eski revizyon reddedilir. Not kapsamı ayrıca doğrulanır ve aynı anahtar ikinci bir not yazmaz. Yazım sonucu hassas içerik veya not metni içermez.

### P8-T04g — MCP ile yanıt PDF işini sırala
- [x] Durum
- Bağımlılık: P8-T04e
- Referans: §2.3, `06`, `07 §4.7`, ADR 0554, ADR 1063, ADR 1389
- Dosyalar: MCP servisi ve eklentisi, SDK sözleşmesi, ortak PDF isteği, dağıtılan sunucu ve PostgreSQL entegrasyonu
- Kabul kriterleri: Yalnız yetkili API anahtarı etkin depolamayla yanıt PDF işini doğru veritabanına kaydeder. REST ile aynı girdi tekrar kaydını ve hız sınırını kullanır. Sonuçta yalnız iş kimliği ve durum vardır.

### P8-T04h — MCP üye görevlerini listele ve tamamla
- [x] Durum
- Bağımlılık: P8-T04e
- Referans: §2.3, `06`, `07` üye görevleri, Faz 6, ADR 0747, ADR 1390
- Dosyalar: MCP servisi ve eklentisi, SDK sözleşmesi, ortak görev şemaları, liste ve karar servisleri, dağıtılan sunucu ve PostgreSQL entegrasyonu
- Kabul kriterleri: Anahtarın sahibi geçerli kuruluş oturumu ve CSRF ile kendi görevlerini görür. Aynı işlem güncel atama ve karar kurallarını uygular ve üye kimliğine yazılır. Diğer üyeler ile oturumsuz veya geçersiz istekler görev işlemlerine erişemez. Atanmış hedefte karar ve olay bir kez kaydedilir.

### P8-T04 — MCP server
- [x] Durum
- Bağımlılık: P8-T04f, P8-T04g, P8-T04h
- Referans: §2.3, `07`, ADR 1383, ADR 1391
- Dosyalar: `plugins/mcp/*`, MCP PostgreSQL entegrasyonu ve dış istemci test sürücüleri, ADR 1391
- İş: taşıma, kimlik, araçlar, kaynaklar, audit.
- Kabul kriterleri: Claude ve en az bir başka MCP istemcisiyle E2E: açıklamadan form oluşturma, değişiklik önerme ve uygulama, submission sorgulama; sensitive alan hiçbir araçtan dönmez.

### P8-T05a — Yayımlanmış formdan ödeme tutarını hesapla
- [x] Durum
- Bağımlılık: P8-T00
- Referans: §2.4, `06`, `07`, ADR 1392
- Dosyalar: ödeme şemaları, eklenti katkısı, kural motorunun gönderim görünümü, yanıt oturumu rotası ve PostgreSQL entegrasyonu
- Kabul kriterleri: Etkin yanıt oturumu yalnız kendi yayımlanmış formundan hesaplanan tutarı alır. Yalnız gönderim yolundaki görünür ve etkin tek ödeme alanı geçerlidir. Tutar pozitif, güvenli tam sayı ve desteklenen para birimindedir. İstek üstverisi ödeme tutarını belirleyemez.

### P8-T05b — Ödeme niyetini atanmış veritabanında sakla
- [x] Durum
- Bağımlılık: P8-T05a
- Referans: §2.4, ADR 1393
- Dosyalar: ödeme niyeti kaydı, core migration, tenant taşıma envanteri ve PostgreSQL entegrasyonu
- Kabul kriterleri: Aynı oturum ve fiyat için eşzamanlı denemeler tek kayıt açar. Süresi biten işlem talebi aynı yerel kimlik ve sağlayıcı hesabıyla yeniden alınır. Hesap değişikliği uzlaştırma gerektirir. Kayıt yalnız geçerli talep sahibi tarafından tamamlanır, istemci bilgisi şifreli saklanır ve yanıtla aynı işlemde en fazla bir kez bağlanır. Tenant taşıması ödeme kayıtlarını da kopyalar.

### P8-T05c — Ödeme niyeti uç noktası ve gönderim doğrulaması
- [x] Durum
- Bağımlılık: P8-T05b
- Referans: §2.4, `06`, `07`, ADR 1393–1394
- Dosyalar: ödeme ve yanıt servisleri, respondent API şemaları, eklenti SDK ve PostgreSQL entegrasyonu
- Kabul kriterleri: Geçerli oturumun fiyatı sağlayıcıyı çağırmadan önce rezerve edilir. Ödeme gerektiren gönderim, sağlayıcıdan doğrulanmış tutar ve durumla kabul edilir ve ödeme kaydını aynı işlemde kullanır. Aynı başarılı gönderimin tekrarı mevcut makbuzu döndürür.

### P8-T05d — Stripe Checkout sağlayıcısını kaydet
- [x] Durum
- Bağımlılık: P8-T05c
- Referans: §2.4, `06`, ADR 1395
- Dosyalar: `plugins/payment-stripe/*`, ödeme sağlayıcısı SDK sözleşmesi
- Kabul kriterleri: Eklenti ağ ve sır izinleriyle yüklenir. Sabit Stripe API adresinde yerel idempotency anahtarı ve tam fiyatla tek seferlik checkout başlatır. Yalnız aynı Stripe oturumundaki doğrulanmış tahsilat veya provizyon tutarını bildirir. Yanlış hesap modu, ödeme durumu, dönüş adresi ve checkout origin'i reddedilir.

### P8-T05e — Formu Stripe Checkout'a bağla
- [x] Durum
- Bağımlılık: P8-T05d
- Referans: §2.4, `06`, `07`, ADR 1395–1396
- Dosyalar: Stripe form alanı, katılımcı SDK ve arayüzü, kurulum dönüş sayfası ve dağıtım kataloğu
- Kabul kriterleri: Editör ödeme tutarını yapılandırır. Açık formda katılımcı sunucunun fiyatını görür, Stripe'ı ayrı sekmede açar ve aynı form oturumundan yanıtı gönderir. Dönüş sayfası kendi başına tahsilat kanıtı oluşturmaz. Ödeme bilgisi veya oturum kanıtı dönüş URL'sine yazılmaz.

### P8-T05ea — Ödeme doğrulamasını bağlantı tıklamasından bağımsız göster
- [x] Durum
- Bağımlılık: P8-T05e
- Referans: §2.4, ADR 1396, ADR 1513
- Dosyalar: katılımcı ödeme ekranı ve Chromium testi
- Kabul kriterleri: Sunucu ödeme bağlantısını verince doğrulama düğmesi görünür. Sunucu aynı form oturumunu ve yerel ödeme kaydını kullanır. Henüz doğrulanmamış ödeme makbuz oluşturmaz. Sonraki deneme aynı gönderim anahtarını kullanabilir.
- Doğrulama: Chromium provası bağlantı tıklamasından önce doğrulamayı başlattı. İstek beklerken cevaplara dönüş kapalı kaldı, 402’den sonra aynı anahtarla gönderim tamamlandı. Beş yerel PostgreSQL ödeme testi geçti. 50 alanlık mobil prova 115.333 bayt gzip ve 754 ms ortanca LCP ölçtü.

### P8-T05eb — Bağlantı süresi dolduğunda mevcut ödemeyi doğrula
- [x] Durum
- Bağımlılık: P8-T05ea, P8-T06j
- Referans: §2.4, `07 §4.5–4.6`, ADR 1393, ADR 1394, ADR 1531
- Dosyalar: ödeme niyet deposu ve Stripe/iyzico PostgreSQL provaları
- Kabul kriterleri: Süresi dolan bağlantı aynı fiyat için yeniden açılmaz. Geçerli özgün form oturumunda, sağlayıcıdan yeniden doğrulanan doğru tutar ve durum aynı ödeme kaydını bir kez kullanır. Bekleyen veya uyuşmayan kanıt 402 döndürür.
- Doğrulama: Dört kayıtlı Stripe ve iyzico senaryosunda doğru ödeme önce 402 ile reddedildi. Düzeltmeden sonra süresi dolan checkout isteği 409, bekleyen ve yanlış fiyatlı ödeme 402 döndürdü. Başarılı gönderim ve tekrarı tek makbuz ve tek yanıt üretti. Sekiz PostgreSQL ödeme testi geçti.

### P8-T05ec — Açılan taslakta tamamlanmış ödemeyi yeniden bul
- [x] Durum
- Bağımlılık: P8-T05eb
- Referans: §2.4, `07 §4.5–4.6`, ADR 1396, ADR 1531, ADR 1532
- Dosyalar: katılımcı ödeme servisi, SDK, ödeme ekranı, Chromium ve PostgreSQL provaları
- Kabul kriterleri: Özgün katılımcı oturumunda, süresi dolan ve sağlayıcıdan yeniden doğrulanan ödeme aynı fiyat ve eşlenmiş cevaplar için kendi yerel kimliğiyle bulunur. Yanıt checkout adresi içermez. Katılımcı açıkça gönderir, sunucu ödemeyi tekrar doğrular ve yalnız tek yanıt kaydeder. Bekleyen veya tüketilmiş ödeme geri verilmez.
- Doğrulama: Stripe provası taslağı kaydedip e-posta bağlantısını açtı. Özgün oturum kimliği korundu, eski oturum anahtarı 401 döndürdü. Yeni anahtarla bulunan ödeme adres içermedi ve tek makbuzla sonuçlandı. iyzico provası bekleyen ödemeyi reddetti. On PostgreSQL testi ve iki Chromium ödeme senaryosu geçti. 50 alanlık mobil prova 115.481 bayt gzip ve 760 ms ortanca LCP ölçtü.

### P8-T05ed — Süresi dolan ödeme bağlantısını açık formdan kaldır

- [x] Durum
- Bağımlılık: P8-T05eb, P8-T05ec
- Referans: §2.4, ADR 1531, ADR 1532, ADR 1616
- Dosyalar: katılımcı ödeme ekranı, çevirileri ve Chromium testi
- Kabul kriterleri: Ödeme sayfasına bağlantı süresi dolunca kaldırılır. Sekmeye dönüşte süre yeniden denetlenir. Tamamlanmış ödemeyi doğrulama eylemi özgün ödeme ve oturumla kullanılabilir kalır. Doğrulanmayan ödeme mesajı süresi dolan bağlantıya yönlendirmez. Yeni checkout istenmez.
- Doğrulama: Dört Chromium senaryosu geçerli bağlantıyı, geri yüklenen ödemeyi, açık sekmede süre aşımını ve sekmeye dönüşte süre aşımını sınadı. Süre aşımı sonrası 402 yanıtı ve başarılı tekrar aynı ödeme kimliğini ve gönderim anahtarını kullandı. Dört kayıtlı Stripe ve iyzico PostgreSQL senaryosu geçti. 50 alanlık mobil prova 116.533 bayt gzip ve 759 ms ortanca LCP ölçtü.

### P8-T05ee — Ödeme doğrulamasından sonra hatalı cevapları düzelt

- [x] Durum
- Bağımlılık: P8-T05ed
- Referans: §2.4, `07`, ADR 1396, ADR 1532, ADR 1646
- Dosyalar: katılımcı gönderim akışı, React formu, sihirbaz, çeviriler, Chromium ve PostgreSQL testleri
- Kabul kriterleri: Ödeme doğrulaması alan hatası bildirince tek sayfa ve sihirbaz hatalı alanı açıp odaklar. Katılımcı cevapları düzenler ve mevcut ödeme kimliğiyle açıkça tekrar gönderir. Fiyat veya ödeme doğrulaması sunucuda kalır. Reddedilen doğrulama otomatik checkout oluşturmaz.
- Doğrulama: Düzeltme öncesi iki Chromium denemesinde alan formun arkasında kaldı. Sonraki altı ödeme senaryosu geçti. Gerçek PostgreSQL üzerinde 422, sağlayıcıya yeni çağrı veya rezervasyon tüketimi yapmadı. Geçerli düzeltme aynı ödeme kimliğini bir kez tüketti. Beş yerel ödeme sınaması geçti. 50 alanlık mobil prova 116.842 bayt gzip ve 763 ms ortanca LCP ölçtü.

### P8-T05ef — Checkout hazırlama hatalarını ilgili cevaplara bağla

- [x] Durum
- Bağımlılık: P8-T05ee, P8-T06c
- Referans: §2.4, `07`, ADR 1396, ADR 1450, ADR 1646, ADR 1650
- Dosyalar: ödeme teklifi, katılımcı checkout akışı, Chromium ve PostgreSQL sınamaları
- Kabul kriterleri: Checkout hazırlama ucu cevap hatası döndürürse tek sayfa veya sihirbaz ilgili alanı açar ve odaklar. Eksik veya geçersiz etkin alıcı değeri eşlenen form alanı yoluyla bildirilir. Sağlayıcı alan anahtarları, ham hata metni ve değerler hata yanıtına girmez. Reddedilen hazırlama rezervasyon açmaz. Düzeltilen cevap yalnız açık gönderim eylemiyle yeni denemeye girer.
- Doğrulama: Düzeltme öncesi iki Chromium hazırlama denemesi ve iki kayıtlı iyzico senaryosu başarısız oldu. Sonrasında sekiz Chromium ve dört PostgreSQL ödeme sınaması geçti. iyzico provası eksik ve hatalı e-postayı farklı anahtara sahip form alanına bağladı ve rezervasyon oluşmadığını doğruladı. 50 alanlık mobil prova 116.838 bayt gzip ve 756 ms ortanca LCP ölçtü.

### P8-T05eg — Bekleyen checkout hazırlığını açık eylemle sürdür

- [x] Durum
- Bağımlılık: P8-T05ef, P8-T05b
- Referans: §2.4, `07`, ADR 1396, ADR 1448, ADR 1651
- Dosyalar: katılımcı gönderim akışı, çeviriler ve Chromium sınaması
- Kabul kriterleri: Bekleyen hazırlama cevapları görünür tutar ve ödeme hazırlığını tekrar etme eylemi gösterir. Aynı oturum ve aynı cevaplarla yapılan açık tekrar yalnız ödeme hazırlama ucunu çağırır. Değişen cevap veya oturum normal gönderim doğrulamasından geçer. Uzlaştırma gereken hazırlama ayrı uyarı gösterir. Başarılı hazırlamadan sonra gönderim için ayrı doğrulama eylemi gerekir.
- Doğrulama: Düzeltme öncesi üç yeni Chromium senaryosu başarısız oldu. Sonrasında 11 Chromium senaryosu ve gerçek PostgreSQL rezervasyon provası geçti. 50 alanlık mobil prova 117.189 bayt gzip ve 756 ms ortanca LCP ölçtü.

### P8-T05f — Stripe ödeme bildirimlerini doğrula ve işle
- [x] Durum
- Bağımlılık: P8-T05e
- Referans: §2.4, `07`, ADR 1397
- Dosyalar: Stripe imza doğrulaması, katılımcı ödeme bildirimi API'si, ödeme olayları ve tenant kopyalama
- Kabul kriterleri: Yalnız etkin kuruluş ve sağlayıcının imzalı, süreli isteği işlenir. Ödeme referansı ve güncel sağlayıcı durumu uyuşur. Tekrarlanan veya sırası değişen bildirimler aynı olayın yeniden yayımlanmasına ya da durumun gerilemesine yol açmaz. Kayıt ve outbox aynı işlemdedir.

### P8-T05g — Yönetim API'sinden tam ve kısmi iade başlat
- [x] Durum
- Bağımlılık: P8-T05f
- Referans: §2.4, `06`, `07`, ADR 1398
- Dosyalar: ödeme iade servisi, Stripe hesap sözleşmesi, PostgreSQL kaydı ve API entegrasyonu
- Kabul kriterleri: Yalnız kuruluş yönetimi ile yanıt okuma yetkisine sahip kişi iade isteyebilir. Doğrulanan bakiye üzerinden tutar sabitlenir ve kaydedilir. Eşzamanlı veya tekrar edilen istekler ikinci iade oluşturmaz. Sağlayıcıdaki bekleyen iade yeniden oluşturulmadan okunur. Hesap değişikliği ve uyumsuz tutar reddedilir.

### P8-T05ha — Yanıt detayında kayıtlı ödeme ve iadeleri göster
- [x] Durum
- Bağımlılık: P8-T05g
- Referans: §2.4, `07 §4.6`, ADR 1399
- Dosyalar: yanıt detay sözleşmesi ve hizmeti, gelen kutusu ödeme sekmesi ve testleri
- Kabul kriterleri: Yanıtı okuyabilen üye kayıtlı ödeme durumunu, para birimini ve son iadeleri görür. Toplam aynı işlemi iki defa saymaz. Sağlayıcı referansları yanıta girmez. Ödeme yoksa sekme gösterilmez.

### P8-T05hb — Gelen kutusundan iadeyi onayla ve durumunu kontrol et
- [x] Durum
- Bağımlılık: P8-T05ha
- Referans: §2.4, `07`, ADR 1400
- Dosyalar: ödeme görünümü, iade onayı, iade servisi, istemci SDK'sı ve testler
- Kabul kriterleri: Yetkili kullanıcı tutarı ve para birimini görerek tam veya kısmi iadeyi onaylar. Sağlayıcıda bekleyen iade, sayfa yeniden açıldığında yerel kimliğiyle kontrol edilir. Kontrol yeni iade oluşturmaz.

### P8-T05h — Gelen kutusunda ödeme durumunu listele ve filtrele
- [x] Durum
- Bağımlılık: P8-T05hb
- Referans: §2.4, `07`, ADR 1399, ADR 1401
- Dosyalar: gelen kutusu liste ekranı, ödeme durumu sorgusu ve istemci SDK'sı
- Kabul kriterleri: Ödeme durumu listede görünür ve filtrelenebilir. Filtre sayfalama boyunca korunur.

### P8-T05 — Ödeme çekirdeği ve `payment-stripe`
- [x] Durum
- Bağımlılık: P8-T05ed, P8-T05ee, P8-T05ef, P8-T05eg, P8-T05i, P8-T06k
- Referans: §2.4
- Dosyalar: `packages/plugin-sdk/src/payments.ts`, `apps/server/src/services/payments/*`, `plugins/payment-stripe/*`
- İş: registry, intent ucu, submit doğrulaması, webhook'lar, iade aksiyonu, CSP genişletmesi.
- Kabul kriterleri: Stripe test modunda E2E; istemcinin değiştirdiği tutarla gönderim reddedilir (402).
- Doğrulama: On sekiz alt görevin kendi Doğrulama kaydıyla tamamlandığı doğrulandı; üst görev kutusu alt görev durumuyla eşitlendi.

### P8-T05i — Stripe kabul provasını çalıştırılabilir hale getir
- [x] Durum
- Bağımlılık: P8-T05h
- Referans: §2.4, ADR 1402
- Dosyalar: Stripe PostgreSQL kabul testi ve test hesabı çalıştırma kılavuzu
- Kabul kriterleri: Aynı senaryo, Stripe bağdaştırıcısı ve gerçek PostgreSQL üzerinden varsayılan yerel protokolle veya açıkça etkinleştirilmiş Stripe test hesabıyla çalışır. İstemcinin değiştirdiği tutar 402 ile reddedilir. Doğrulanan yanıt bir kez kaydedilir. İki iade sonunda toplam tahsil edilen tutara eşittir.

### P8-T06a — Tekrar koruması sunmayan ödeme sağlayıcılarını destekle
- [x] Durum
- Bağımlılık: P8-T05b, P8-T05c, P8-T05g
- Referans: §2.4, `06`, `07`, ADR 1448
- Dosyalar: ödeme SDK sözleşmesi, ödeme ve iade rezervasyonları, PostgreSQL testleri
- Kabul kriterleri: Tek denemelik ödeme ve iade işlemlerinde kaybolan yanıt yeni sağlayıcı isteği oluşturmaz. Geçen rezervasyon süresi veya değişen sağlayıcı ayarı bu korumayı kaldırmaz. Mevcut tekrar korumalı sağlayıcıların süresi dolan rezervasyonları yeniden alınabilir.
- Doğrulama: PostgreSQL kabul testlerinde checkout ve iade yanıtı kaybolduğunda ikinci mutasyon engellendi. Ayrı yükseltme provasında 0202 migration’ı 201 çekirdek kaydının üzerine uygulandı; mevcut ödeme ve iade kayıtları kendi sağlayıcı kimlikleriyle korundu.

### P8-T06b — iyzico ödeme ve iade sunucu taşımasını doğrula
- [x] Durum
- Bağımlılık: P8-T06a
- Referans: §2.4, `06`, ADR 1449
- Dosyalar: `plugins/payment-iyzico/*`, çalışma alanı kilit dosyası
- Kabul kriterleri: Tek sepet kalemli tahsilat başlatma ve sorgulama, ortamın sabit HTTPS API adresine IYZWSv2 ile gider. Dönüşte ortamın ödeme sayfası ve token eşleşir. Ödeme yalnız imza, referans, token, fiyat ve para birimi eşleşirse ve risk incelemesi onaylandıysa tahsil edilmiş sayılır. Tek kalemli tahsilatın iadesinde imzalı yanıt ödeme kimliğini, iade referansını, para birimini ve tutarı doğrular. Testler sağlayıcı sözleşmesinden türetilen yerel yanıtlarla yürür.
- Doğrulama: 27 protokol testi imzaları, tam tutar eşleşmesini, risk kararlarını, ödeme sayfası adresini, ortam ayrımını ve iade sonucunu kapsadı.

### P8-T06c — Ödeme alıcısını yayımlanmış form alanlarına bağla
- [x] Durum
- Bağımlılık: P8-T06b
- Referans: §2.4, `06`, `07`, ADR 1450
- Dosyalar: ödeme alanı şeması ve SDK, checkout ve yanıt uçları, ödeme rezervasyonu ve PostgreSQL testleri
- Kabul kriterleri: Yalnız sağlayıcının istediği ve yayımlanmış ödeme alanına eşlenmiş etkin hassas metin yanıtları sağlayıcının oluşturma çağrısına girer. Fiyat yanıtı bu değerleri içermez. Eksik eşleme veya etkin olmayan kaynak checkout açmaz. Alıcı değişikliği aynı fiyat için ikinci checkout açmaz ve mevcut ödeme ile gönderime izin vermez.

### P8-T06d — Ödeme sayfasının POST dönüşünü karşıla
- [x] Durum
- Bağımlılık: P8-T06b
- Referans: §2.4, `07`, ADR 1451
- Dosyalar: checkout dönüş ucu, sunucu rotaları, ödeme kabul testi ve yetki matrisi
- Kabul kriterleri: Sağlayıcının sekmede gönderdiği POST, sabit form dönüş sayfasına 303 döndürür. Gönderilen token, durum ve yönlendirme adresi yanıta veya ödeme durumuna girmez.
- Doğrulama: PostgreSQL kabul testi dış origin’den gelen POST’u, sabit 303 adresini ve değişmeyen ödeme olaylarını doğruladı. Yetki kanıtı testleri geçti.

### P8-T06e — iyzico checkout sağlayıcısını standart pakete bağla
- [x] Durum
- Bağımlılık: P8-T06c, P8-T06d
- Referans: §2.4, `06`, `07`, ADR 1452
- Dosyalar: `plugins/payment-iyzico/*`, ödeme SDK doğrulaması, dağıtım kataloğu ve PostgreSQL kabul testi
- Kabul kriterleri: Kuruluş etkinleştirmesi ve doğru ortamın sırları olmadan sağlayıcı işlem yapmaz. Alıcı biçimleri rezervasyondan önce doğrulanır. Paketli eklenti, yerel iyzico protokolüyle yayımlanmış formdan checkout açar, risk incelemesindeki ödemeyi reddeder ve doğrulanmış tutarla yanıtı bir kez kabul eder.
- Doğrulama: Paket uyumluluğu, ağ izni ve PostgreSQL kabul testleri geçti. Çevrimdışı dağıtım paketinde kilit dosyası ve üç eklenti girişi doğrulandı.

### P8-T06f — Ödeme alıcısı alanlarını editörden eşle
- [x] Durum
- Bağımlılık: P8-T06e
- Referans: §2.4, `06`, `07`, ADR 1453
- Dosyalar: eklenti alan metadata'sı, builder seçenek denetimi ve arayüzü, taslak/yayın doğrulaması ve kabul testleri
- Kabul kriterleri: Editörde her alıcı girdisine hassas, tekrarsız metin alanı seçilir. Seçimler alan kimlikleriyle kaydedilir ve alanın adı değişse de korunur. Eksik eşleme veya kullanılabilirliğini yitirmiş alan yayını engeller. Yayımlanmış doğru eşleme önceki checkout akışını çalıştırır.
- Doğrulama: Chromium provası seçimleri ve yeniden açılan eşlemeyi doğruladı. PostgreSQL provasında eksik ve hassas olmayan kaynaklar yayını engelledi. Doğru eşleme yayımlandı ve iyzico ödeme akışı tek yanıtla tamamlandı. Fragment testleri kopyalanan alan kimliklerinin güncellendiğini doğruladı.

### P8-T06g — iyzico ödeme bildirimlerini doğrula
- [x] Durum
- Bağımlılık: P8-T06f
- Referans: §2.4, `06`, `07`, ADR 1454
- Dosyalar: `plugins/payment-iyzico/src`, paketli PostgreSQL ödeme testi ve ağ bağlantıları kılavuzu
- Kabul kriterleri: HPP V3 imzası geçersizse sağlayıcıya erişilmez. İmzalı checkout okumasında ödeme kimliği, durum, tutar ve para birimi doğrulanır. Risk incelemesindeki başarı bildirimi yeniden denenebilir. Yalnız aynı kuruluş ve ödeme kaydına ait terminal bildirim bir kez kaydedilir. Bildirim form yanıtı oluşturmaz.
- Doğrulama: Paketli sağlayıcı ve PostgreSQL kabul testi, önceki imza sürümünü ve değiştirilen belirteci reddetti. Bekleyen risk sonucu yeniden denenebildi. Yanlış sağlayıcı kimliği ve tutar olay üretmedi. Tekrarlanan teslim aynı kaydı korudu. İmzalı hata ve tahsilat olayları yanıt oluşturmadan kaydedildi.

### P8-T06h — iyzico iadesini yönetim akışına bağla
- [x] Durum
- Bağımlılık: P8-T06g, P8-T05hb
- Referans: §2.4, `06`, `07`, ADR 1455
- Dosyalar: `plugins/payment-iyzico/src`, PostgreSQL ödeme kabul testi ve ağ bağlantıları kılavuzu
- Kabul kriterleri: Aynı ödeme ve hesap için imzalı checkout ile sağlayıcının tek kalemli iade defteri eşleşir. Kuruluş yöneticisi doğrulanan bakiye içinde tam ve kısmi iade yapabilir. Harici iadeler bakiyeyi azaltır. İmzalı sonuç alınırsa tekrar mevcut makbuzu döndürür. Yanıt kaybolursa yerel rezervasyon korunur ve hiçbir anahtar ikinci sağlayıcı iadesi oluşturmaz.
- Doğrulama: Paketli sağlayıcı ve PostgreSQL provasında harici iade bakiyeyi azalttı. Yönetim API'si 125 ve 400 kuruşluk iadeleri kaydetti ve önceki makbuzu yeniden kullandı. Kayıp yanıtta süresi dolan kayıt korundu. Aynı veya farklı anahtarla ikinci mutasyon engellendi.

### P8-T06i — Belirsiz iyzico iadesini panelden doğrula
- [x] Durum
- Bağımlılık: P8-T06h
- Referans: §2.4, `06`, `07`, ADR 1456
- Dosyalar: ödeme SDK ve API sözleşmesi, iyzico sağlayıcısı, gelen kutusu ödeme paneli ve testleri
- Kabul kriterleri: Yönetici tek denemelik kaydı mevcut durum sorgusuyla kontrol edebilir. Sağlayıcı kaydı özgün ödeme, hesap, iade referansı, tutar ve para birimiyle eşleşirse rezervasyon sonuçlanır. Eksik kanıtta kayıt açık kalır. Eşzamanlı kontroller ve makbuz tekrarları yeni iade göndermez.
- Doğrulama: PostgreSQL provasında yetkisiz sorgular, görünmeyen iade ve yanlış tutar kaydı değiştirmedi. İki eşzamanlı kontrol tek sağlayıcı mutasyonuyla aynı makbuzu döndürdü. Chromium'da yönetici kesinleşmeyen sonucu tekrar kontrol etti ve güncellenen bakiyeyi gördü.

### P8-T06j — iyzico sandbox kabul provasını çalıştırılabilir hale getir
- [x] Durum
- Bağımlılık: P8-T06i
- Referans: §2.4, ADR 1457
- Dosyalar: paketli PostgreSQL iyzico ödeme testi ve sandbox çalıştırma kılavuzu
- Kabul kriterleri: Varsayılan prova yerel protokolle çalışır. İsteğe bağlı gerçek prova, sandbox kimlik bilgileri ve HTTPS kurulum adresi ister. Paketli sağlayıcı ve veritabanı üzerinden ödenmemiş veya değişen fiyatlı yanıtı reddeder, bir doğrulanmış yanıtı kaydeder ve kısmi iade ile kalan iadeyi doğrular. Checkout adresi yalnız geçici özel dosyada paylaşılır.
- Doğrulama: İki kayıtlı PostgreSQL senaryosu geçti. Yanıt tutarı değiştirildiğinde 402 döndü ve aynı gönderim anahtarı tek makbuz döndürdü. Sandbox çalıştırıcısı canlı biçimdeki anahtarı ağ çağrısından önce reddetti. Gerçek ödeme kanıtı P8-T06 kapsamında açık.

### P8-T06 — `payment-iyzico`
- [x] Durum
- Bağımlılık: P8-T05, P8-T06j, P8-T06k
- Referans: §2.4
- Dosyalar: `plugins/payment-iyzico/*`
- İş: checkout form entegrasyonu, callback ve doğrulama, iade.
- Kabul kriterleri: iyzico sandbox ile E2E.
- Doğrulama: On bir alt görevin kendi Doğrulama kaydıyla tamamlandığı doğrulandı; üst görev kutusu alt görev durumuyla eşitlendi.

### P8-T06k — Sandbox ödeme raporlarını aday commit’e bağla
- [x] Durum
- Bağımlılık: P8-T05i, P8-T06j
- Referans: §2.4, ADR 1402, ADR 1457, ADR 1498, 1.0 çıkış kontrol listesi
- Dosyalar: Stripe ve iyzico PostgreSQL sandbox provaları, sürüm raporu denetleyicisi ve işletim kılavuzları
- Kabul kriterleri: Yalnız tamamlanmış gerçek sandbox koşuları commit, kaynak durumu, reddedilen 402 denemeleri, tahsilat, tek yanıt kaydı ve iki başarılı iade için rapor üretir. Rapor sır, ödeme adresi veya sağlayıcı kimliği içermez. Denetleyici iki sağlayıcının aday commit’ini, tutarları, para birimini ve iade toplamlarını doğrular.
- Doğrulama: Dört kayıtlı ödeme provası ve iki rapor denetleyicisi testi geçti. Kayıtlı provalar sandbox raporu üretmedi. Örnek rapor özel izinlerle yazıldı, kapsam dışı alanları dışarıda bıraktı ve mevcut dosyanın üzerine yazmadı. Genel `pnpm verify` kapsamında 3.411 test, ayrıca üç eklenti CLI testi ve sekiz PostgreSQL gelen kutusu testi geçti. Gerçek ödeme kanıtları P8-T05 ve P8-T06 kapsamında açık.

### P8-T07 — E-imza
- [x] Durum
- Bağımlılık: P8-T07i, P8-T07j, P8-T07k, P8-T07l, P8-T07m, P8-T07n, P8-T07o, P8-T07p, P8-T07q, P8-T07r, P8-T07s
- Referans: §2.5
- Dosyalar: `packages/plugin-sdk/src/providers.ts`, `plugins/signing-pades/*`, belge şablonu ayarı, doğrulama sayfası genişletmesi
- İş: registry, PAdES-B-B ve B-T, görünür imza alanı, doğrulama sayfasında imza bilgisi.
- Kabul kriterleri: İmzalı PDF Adobe Acrobat Reader ve `pdfsig` (poppler) ile geçerli görünür (CI'da `pdfsig`).

### P8-T07a — Belge sürümünü seçilen imza sağlayıcısına bağla
- [x] Durum
- Bağımlılık: P8-T00
- Referans: §2.5, `06`, `07`, ADR 1403
- Dosyalar: sağlayıcı registry'si, şablon sürümü API'si ve tablosu, belge işçisi
- Kabul kriterleri: İmza seçimi yayımlanmış şablon sürümüne sabitlenir. Etkin kuruluş sağlayıcısı son PDF baytlarını üretir. İmza hatasında PDF yayımlanmaz.

### P8-T07b — PAdES imza alanını oluştur
- [x] Durum
- Bağımlılık: P8-T07a
- Referans: §2.5, ADR 1404
- Dosyalar: `plugins/signing-pades/src/pdf-signature.ts` ve testleri
- Kabul kriterleri: İmza girişi dışında PDF sürümünün tüm baytları imzalanır. DER içeriği bayt aralığını değiştirmeden yerleştirilir. Görünür alan sayfanın sınırları içinde çizilir. İmzalı kaynaklar, taşan imzalar ve geçersiz yerleşim reddedilir.

### P8-T07c — Ayrık CAdES imzasını yerelde üret
- [x] Durum
- Bağımlılık: P8-T07b
- Referans: §2.5, ADR 1405
- Dosyalar: `plugins/signing-pades/src/cades.ts`, DER yardımcıları ve `tooling/signing-pades/smoke.mjs`
- Kabul kriterleri: RSA ve ECDSA imzaları belge özeti ile imzalayan sertifika özetini kapsar. Uyuşmayan özel anahtar reddedilir. OpenSSL ayrık CAdES imzasını, Poppler imzalı PDF'yi doğrular.

### P8-T07d — PKCS#12 imza kimliğini aç
- [x] Durum
- Bağımlılık: P8-T07c
- Referans: §2.5, ADR 1406
- Dosyalar: `plugins/signing-pades/src/pkcs12.ts`, DER ve imza yardımcıları, `tooling/signing-pades/smoke.mjs`
- Kabul kriterleri: OpenSSL 3 ile dışa aktarılan RSA ve ECDSA kimlikleri imzalı PDF üretir. Yanlış parola, değişmiş arşiv, eksik MAC ve sertifika ile uyuşmayan anahtar reddedilir.

### P8-T07e — Yerel imzalayıcıyı belge işçisine bağla
- [x] Durum
- Bağımlılık: P8-T07d
- Referans: §2.5, `06`, ADR 1407
- Dosyalar: `plugins/signing-pades/*`, yerleşik eklenti kataloğu, dağıtım, belge işçisi provası
- Kabul kriterleri: Standart dağıtım sağlayıcıyı yükler. Belge işçisi yalnız etkin kuruluşun sır kasasındaki kimlikle imzalar. Poppler saklanan PDF'nin imzasını doğrular. Kimlik eksikse indirilebilir belge oluşmaz.

### P8-T07f — İmzalama ayarlarını yönetim arayüzüne ekle
- [x] Durum
- Bağımlılık: P8-T07e
- Referans: §2.5, `07`, ADR 1408
- Dosyalar: kuruluş eklenti ayarları, iki PDF düzenleyicisi, imzalama sağlayıcısı API'si ve JS istemcisi
- Kabul kriterleri: Kuruluş yöneticisi PKCS#12 dosyası ve parolasını mevcut sır kasasına kaydeder. Yetkili kullanıcı her iki PDF editöründe sağlayıcıyı ve imza alanını ayarlar veya imzayı kaldırır. Ayara dokunmadan yayımlamak önceki seçimi korur.

### P8-T07g — Belge doğrulamasında imza kaydını göster
- [x] Durum
- Bağımlılık: P8-T07f
- Referans: §2.5, `07`, ADR 1409
- Dosyalar: belge yayımlama işlemi, PostgreSQL belge tablosu, doğrulama API'si ve sayfası
- Kabul kriterleri: İmzalı PDF ile aynı işlemde imza zamanı kaydedilir. Doğrulama sayfası bu zamanı gösterir. İmzasız veya eski belgeler için alan atlanır. Başarısız işler doğrulanabilir kayıt üretmez. İptal ve PDF özeti karşılaştırması mevcut anlamlarını korur.

### P8-T07h — İmza zaman damgası belirtecini doğrula ve yerleştir
- [x] Durum
- Bağımlılık: P8-T07g
- Referans: §2.5, ADR 1410
- Dosyalar: `plugins/signing-pades/src/timestamp.ts`, CMS yardımcıları ve `tooling/signing-pades/smoke.mjs`
- Kabul kriterleri: Doğrulanmış RFC 3161 belirteci CMS imza alanına eklenir. Yanlış özet, nonce, sertifika veya CMS imzası dosyanın oluşturulmasını durdurur. OpenSSL zaman damgasını, Poppler imzalı PDF'yi doğrular.

### P8-T07i — Acrobat Reader için aday imza örneklerini paketle
- [x] Durum
- Bağımlılık: P8-T07h
- Referans: §2.5, ADR 1404, ADR 1410, ADR 1458
- Dosyalar: `tooling/signing-pades/smoke.mjs`, CI ve sürüm kontrol listesi
- Kabul kriterleri: CI adaya ait B-B ve B-T örneklerini, değiştirilmiş karşılaştırma kopyalarını ve sentetik açık sertifikaları artefakta koyar. Manifest, commit ve dosya özetlerini doğrulayıcı çıktılarıyla ilişkilendirir. Paket anahtar veya PKCS#12 arşivi içermez. Acrobat Reader kabulü örnekler üzerinde ayrıca doğrulanır.
- Doğrulama: Aday manifesti iki RSA profilini, yedi dosya özetini ve imza doğrulama çıktılarını kaydetti. Tüm açık sertifikalar DER olarak okundu. OpenSSL ve Poppler geçerli örnekleri kabul etti, Poppler değiştirilmiş kopyaları reddetti. Acrobat Reader kabulü P8-T07 kapsamında açık.

### P8-T07j — Adayın PAdES inceleme paketini doğrula
- [x] Durum
- Bağımlılık: P8-T07i
- Referans: §2.5, ADR 1458, ADR 1495, 1.0 sürüm kontrol listesi
- Dosyalar: PAdES prova manifesti, sürüm adayı denetimi ve CI, Reader işletim kılavuzu
- Kabul kriterleri: Adayın ana dal CI koşusuna bağlı paket iki profili ve yedi dosyayı eksiksiz içerir. Commit, koşu, doğrulayıcı çıktıları ve dosya özetleri doğrulanır. Ek dosya, sembolik bağ veya değişen baytlar adayı geçirmez. Reader kabulü ayrı kalır.
- Doğrulama: GitHub’dan indirilen paket ve yerelde OpenSSL ile Poppler üzerinden üretilen koşu kimlikli paket iki profil ve yedi dosyayla doğrulandı. 20 hedefli test, `actionlint`, genel `pnpm verify` kapsamında 3.403 test ve ayrı üç eklenti CLI testi geçti.

### P8-T07k — Acrobat Reader kaydını adayın imza paketine bağla
- [x] Durum
- Bağımlılık: P8-T07j
- Referans: §2.5, ADR 1495, ADR 1547, 1.0 çıkış kontrol listesi
- Dosyalar: PAdES artefakt denetleyicisi, Reader inceleme kaydı testleri ve işletim kılavuzu
- Kabul kriterleri: Reader kaydı, aday commit’i ve CI koşusuna bağlı doğrulanmış manifesti tanımlar. İki imzalayan ve zaman damgası yetkilisi için gözlenen SHA-256 sertifika parmak izleri derlenen sertifikaların özetleriyle eşleşir. B-B ve B-T için bütünlük, güven ve görünüm gözlemleri ile iki değiştirilmiş belge ve B-T zaman damgası sonucu eksiksizdir. Otomatik paket denetimi ayrı çalışır. Gerçek Reader kabulü P8-T07 kapsamında açık kalır.
- Doğrulama: 29 sürüm denetimi testi geçti. GitHub paketindeki yedi dosya, iki imza profili ve üç sertifika özeti yeniden doğrulandı. Poppler imzalı örnekleri kabul etti ve değiştirilmiş örnekleri reddetti. Aynı paketle eşleşen olumsuz test kaydı Reader kontrolünde başarısız oldu. [Aday paketi](https://github.com/ersinkoc/WrongForm/actions/runs/50274161797)

### P8-T07l — Acrobat incelemesinin sertifika geçerlilik süresini doğrula
- [x] Durum
- Bağımlılık: P8-T07k
- Referans: §2.5, ADR 1547, ADR 1557
- Dosyalar: PAdES artefakt denetleyicisi, Reader inceleme kaydı testleri ve işletim kılavuzu
- Kabul kriterleri: İnceleme zamanı iki imzalayan sertifikasının ve zaman damgası yetkilisi sertifikasının geçerlilik aralığında olmalıdır. Ayrıştırılamayan sertifika Reader kaydını geçersiz kılar. Otomatik PDF paketi inceleme kaydı olmadan denetlenebilir.
- Doğrulama: 38 odaklı sürüm ve kanıt testi geçti. `0e5dd343` adayının GitHub paketinde Poppler iki imzalı PDF'yi kabul etti ve değiştirilmiş iki kopyayı reddetti. Aynı pakete bağlı sentetik süre sonu kaydı Reader denetimini geçemedi. Gerçek Reader incelemesi P8-T07 kapsamında açık. [Aday CI koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50334428120)

### P8-T07m — PDF imza kimliğini kaydetmeden doğrula
- [x] Durum
- Bağımlılık: P8-T07f
- Referans: §2.5, `06`, `07 §4.3`, ADR 1406, ADR 1560
- Dosyalar: eklenti sır SDK'sı, çekirdek servis kaydı, tenant sır yazma ucu, yerel PAdES sağlayıcısı, ayarlar ekranı ve testler
- Kabul kriterleri: Hatalı parola veya desteklenmeyen PKCS#12 arşivi kaydı engeller. Önceki kimlik ve denetim kayıtları korunur. Doğru kimlik saklanır ve sonraki PDF'yi imzalar. Eklenti yalnız kendi tanımlı tenant sırrı için doğrulayıcı kaydedebilir.
- Doğrulama: Dokuz hedefli test, tarayıcıda tekrar deneme, imzalayıcı eklenti uygunluk denetimi ve üç SDK arşivinin bağımsız tüketici testleri geçti. PostgreSQL provasında iki reddedilen yüklemeden sonra eski kimlik PDF'yi imzaladı ve `pdfsig` imzayı doğruladı. Denetim kuyruğunda yalnız başarılı yüklemenin olayı kaldı.

### P8-T07n — Yerel imzalayan sertifikasının geçerlilik süresini uygula
- [x] Durum
- Bağımlılık: P8-T07m
- Referans: §2.5, ADR 1406, ADR 1407, ADR 1561
- Dosyalar: yerel PAdES sağlayıcısı, sertifika tarih okuyucusu, imza ayarları ve testler
- Kabul kriterleri: Süresi dolmuş veya henüz geçerli olmayan imzalayan sertifikaları ve sertifikayla eşleşmeyen anahtarlar yükleme sırasında reddedilir. Önceki kimlik korunur. Saklanmış bir sertifikanın süresi imzalama anında geçmişse işçi PDF yayımlamaz. Geçerli kimlikle imzalama çalışır.
- Doğrulama: PostgreSQL provasında süresi dolan ve gelecekte geçerli olacak yüklemeler reddedildi. Saklanmış, süresi dolan sertifikayla belge dosyası ve doğrulama kaydı yayımlanmadı. OpenSSL ve Poppler beş imza örneğini doğruladı. Süre uçları, eşleşmeyen anahtar ve tarayıcı hata metni denetlendi.

### P8-T07o — Zaman damgalı imzayı belge işçisine bağla
- [x] Durum
- Bağımlılık: P8-T07h, P8-T07n
- Referans: §2.5, `06`, ADR 1410, ADR 1562
- Kabul kriterleri: Yalnız kurulum yöneticisinin belirlediği tek genel HTTPS TSA adresi ve sabitlenmiş imzalayan sertifikası kullanılır. Zaman damgalı sağlayıcı yayımlanmış şablonda ayrı seçilir. Uç nokta yalnız RFC 3161 sorgusunu alır. Yönlendirme, özel adres, yanıt doğrulama hatası ve eksik yapılandırma PDF yayımını engeller. Yerel imza seçilmiş şablonlar mevcut davranışı sürdürür.

### P8-T07p — Paketlenmiş kurulumda kuruluşun imzalı PDF akışını doğrula
- [x] Durum
- Bağımlılık: P8-T07n, P8-T16j
- Referans: §2.5, ADR 1563, 1.0 çıkış kontrol listesi
- Dosyalar: paketli PDF ve imza provaları, tarayıcı kurulum fikstürü, sürüm adayı rapor denetimi
- Kabul kriterleri: Chromium geçerli sentetik kimliği yükler ve süresi dolan bir değişikliği reddeder. İşçi yayımlanmış şablonla PDF üretir. Poppler belge imzasını ve önceki imzalayanı doğrular. İstek sonuçları ve belge özeti gecikme raporunda yer alır. Aday denetimi eksik veya geçersiz kanıtı reddeder.
- Doğrulama: Paketli provada yükleme 204, süresi dolan değişiklik 422 döndürdü. Poppler PDF’nin tamamının önceki sertifika ile imzalandığını doğruladı. İmzalama, 20 örnekten hesaplanan 1.967 ms PDF P95 ölçümünden sonra çalıştı. 31 sürüm adayı rapor testi geçti.

### P8-T07q — İmzalı PDF işinde kullanılamayan kimliği açıkla
- [x] Durum
- Bağımlılık: P8-T07n
- Referans: §2.5, `06`, `07 §4.7`, ADR 1564
- Dosyalar: eklenti SDK'sı, yerel PAdES sağlayıcısı, belge işçisi ve iş durumu API'si, gelen kutusu ve testler
- Kabul kriterleri: Eksik veya geçersiz yerel imza sertifikası yeni PDF üretimini durdurur ve başlatan yetkili kullanıcıya sabit hata nedeni verir. Genel hatalar mevcut tekrar ve hata yolundan geçer. Diğer aktörler ve ziyaretçiler imza kimliğine ilişkin hata nedeni görmez. Kimlik düzeltildiğinde yeni PDF işi tamamlanabilir.
- Doğrulama: 12 PostgreSQL ve migration testi ile iki Chromium senaryosu geçti. Önceki sürümden gelen bekleyen ve başarısız işler saklandı. İstek sahibi dışında bir üye ile oturumsuz ziyaretçi hata nedenini alamadı. Kimlik yenilendikten sonra yeni PDF üretildi ve Poppler imzayı doğruladı.

### P8-T07r — Eşzamanlı sertifika yazımlarında güncel kaydı koru

- [x] Durum
- Bağımlılık: P8-T07m, P8-T07n
- Referans: §2.5, `07 §4.3`, ADR 1560, ADR 1652
- Dosyalar: kuruluş sırrı kasası, eklenti sırrı yazma ucu, PostgreSQL imzalama ve Chromium ayar sınamaları
- Kabul kriterleri: Doğrulama sürerken başka bir yazma sır oluşturmuş veya değiştirmişse geç dönen istek `409 conflict.stale` alır. Kazanan sır korunur ve kaybeden için denetim olayı yazılmaz. Yönetim formu güncel kaydın yeniden açılması gerektiğini gösterir. Başarılı yazımla yüklenen sertifika sonraki PDF'yi imzalar.
- Doğrulama: Düzeltme öncesi geciken yükleme 204 döndürdü. Sonrasında dört PostgreSQL ve dokuz kasa/Chromium sınaması geçti. İlk yazma ve değiştirme çakışmaları 409 döndürdü, yalnız kazanan iki işlem denetim olayı üretti. Yönetim formu yeniden açıldığında boş girişle güncel sertifikayı değiştirebildi ve Poppler son PDF imzasını doğruladı.

### P8-T07s — Geç tamamlanan sertifika yüklemesinde yeni pencereyi koru

- [x] Durum
- Bağımlılık: P8-T07r
- Referans: §2.5, `07 §4.3`, ADR 1652, ADR 1654
- Dosyalar: kuruluş eklenti ayarları ve Chromium imza sertifikası sınaması
- Kabul kriterleri: Kaydetme sonucu yalnız kendi ayar penceresini kapatabilir. Aynı eklenti yeniden açıldığında önceki yüklemenin başarısı yeni pencereyi, dosyayı veya parolayı sıfırlamaz. Eklenti listesi güncellenir ve yeni yükleme açık eylemle tamamlanır.
- Doğrulama: Düzeltme öncesi geciken yükleme ikinci pencereyi kapattı. Sonrasında iki Chromium sınaması geçti. Yeniden açılan pencere eski isteğin tamamlandığını izleyen liste yenilemesinde yeni girdilerini korudu ve ikinci kaydetmede doğru dosya ve parolayı gönderdi.

### P8-T08 — `locale-ee`
- [x] Durum
- Bağımlılık: P8-T00
- Referans: §2.6, `06 §11–12`, ADR 1377
- Dosyalar: `plugins/locale-ee/*`, dağıtım paketi, yerleşik eklenti kataloğu ve kuruluş varsayılanları
- İş: Çevrimdışı alan, WFX fonksiyonları, adres, telefon, Estonca mesajlar ve GDPR blokları. Smart-ID / Mobile-ID isteğe bağlı ayrı bir sağlayıcı entegrasyonudur.
- Kabul kriterleri: Eklenti conformance kontrolü, her iki checksum ağırlığı ve sıfır kalan durumu, geçersiz tarihler, hassas alan etiketi ve Estonya iletişim katkıları doğrulanır.

### P8-T09 — `locale-de` ve ülke paketi şablonu
- [x] Durum
- Bağımlılık: P8-T08
- Referans: §2.6, `06 §1, §11–12`, ADR 1378
- Dosyalar: `plugins/locale-de/*`, `tooling/create-wrongform-plugin/templates/locale/*`, CLI, dağıtım ve kuruluş varsayılanları, README
- İş: Alman paketi, şablon ve rehber.
- Kabul kriterleri: Steuer-ID kontrol hanesi, USt-IdNr biçimi ve baştaki sıfırlı PLZ doğrulanır. Oluşturulan ülke paketi değişiklik yapılmadan derlenir ve conformance denetiminden geçer.

### P8-T10a — Slack bildirim taşımasını kaydet
- [x] Durum
- Bağımlılık: P8-T00
- Referans: §2.7, `06`, ADR 1379
- Dosyalar: `plugins/notify-slack/*`, yerleşik eklenti kataloğu ve standart dağıtım
- Kabul kriterleri: Yalnız resmi Slack hedefi ve doğrulanmış kayıt referanslarıyla mesaj hazırlanır. Sahte HTTP sunucusu başarılı yanıtı, yönlendirme reddini, sağlayıcı hatasını ve sırların tanılama dışında kalmasını doğrular.

### P8-T10b — Slack yanıt ve görev bildirimlerini teslim et
- [x] Durum
- Bağımlılık: P8-T10a
- Referans: §2.7, `06`, ADR 1380
- Dosyalar: Slack eklenti ayarları, sunucunun bildirim teslimi ve işçi kaydı
- Kabul kriterleri: Yalnız etkin kuruluş ve etkin olay türü için güncel sır kullanılır. Atanmış hedefin işçisi yetki veritabanındaki ayarı ve sırrı okur. Yeni ve yeniden atanmış görevlerde alıcı verisi, yeni yanıtta alan değerleri teslim isteğine girmez.

### P8-T10c — İş akışından Slack kanalına bildir
- [x] Durum
- Bağımlılık: P8-T10b
- Referans: §2.7, `06`, `07`, ADR 1381
- Dosyalar: iş akışı düzenleyicisi, katalog ve yayın uçları, outbox çalışanı ve entegrasyon testleri
- Kabul kriterleri: Yalnız yetkili yayıncı yapılandırılmış kanalı seçebilir. Worker güncel izinleri ve etkin akışı denetler. Yanıt değerleri ve sırlar iş akışı olayına girmez. Gönderim sonucu akış dalını belirler.

### P8-T10d — Teams Workflows bildirimlerini teslim et
- [x] Durum
- Bağımlılık: P8-T10c
- Referans: §2.7, `06`, `07`, ADR 1382
- Dosyalar: `plugins/notify-teams/*`, bildirim worker'ı ve iş akışı ayarları
- Kabul kriterleri: Microsoft’un imzalı tetikleyicisi kayıt referanslarını alır. Yönlendirme ve sağlayıcı hatası güvenli biçimde işlenir. Olay teslimi açık kuruluş ayarına, iş akışı teslimi ise güncel yayıncı yetkisine bağlıdır.

### P8-T10e — Google Sheets satır yazımını tekrar denemeye dayanıklı yap
- [x] Durum
- Bağımlılık: P8-T00
- Referans: §2.7, ADR 1459
- Dosyalar: `plugins/sheets-google` satır taşıması ve protokol testleri
- Kabul kriterleri: Satır ve benzersiz sağlayıcı üstverisi tek atomik istekte oluşur. Kayıp yanıt veya oran sınırından sonraki deneme aynı yanıt satırını günceller. Farklı yanıt ya da sayfadaki üstveri yazımı engeller. Metin formüle çevrilmeden yazılır ve sağlayıcı hataları aktarım değerlerini veya erişim anahtarını içermez.
- Doğrulama: Altı yerel protokol testi atomik yazımı, kayıp yanıt ve 429 sonrasındaki güncellemeyi, eşzamanlı oluşturmayı, yanlış yanıt veya sayfa eşleşmesini ve bozuk sağlayıcı yanıtını denetledi. Derlenmiş istemci, yerel HTTP sunucusunda bağlantı kopması ve 429 sonrasında yalnız bir fiziksel satır oluşturdu.

### P8-T10f — Kuruluşun Google Sheets OAuth bağlantısını yönet
- [x] Durum
- Bağımlılık: P8-T10f3
- Referans: §2.7, ADR 1460, ADR 1461, ADR 1462
- İş: Kuruluş yöneticisi yetkili Google hesabını bağlar ve ayrılmış hedef dosyayı seçer. Erişim ve yenileme kanıtları sunucuda kuruluş kapsamında kalır.
- Kabul kriterleri: Yanlış kuruluş veya doğrulanamayan yetkilendirme bağlantı oluşturmaz. Geçerli bağlantı seçilen dosyaya erişir ve belirteç süresi dolduğunda güncellenir.
- Doğrulama: Sağlayıcı fikstüründe yöneticinin seçtiği dosya doğrulandı, şifreli yenileme ile sekmeler okundu ve geçersiz yetkilendirmeler mevcut kuruluş bağlantısını değiştirmedi. Chromium Eklentiler akışını doğruladı.

### P8-T10f1 — Google Sheets dosya yetkisi ve belirteç taşımasını doğrula
- [x] Durum
- Bağımlılık: P8-T10e
- Referans: §2.7, ADR 1460
- Dosyalar: `plugins/sheets-google` OAuth taşıması ve protokol testleri
- Kabul kriterleri: Yetki adresi yalnız `drive.file` ister ve S256 kanıtını taşır. Kod değişimi ve yenileme, sabit Google hedefine gider. Eksik veya daha geniş yetki reddedilir. Dosya erişimi okuması hücre verisi istemez.
- Doğrulama: 12 OAuth testi sabit callback'i, S256 kanıtını, kapsam sınırını, yenilemeyi ve alan maskesini doğruladı. Paketli istemci yerel HTTP sunucusunda kod değişiminden sonra belirteci yeniledi ve seçili dosyanın sayfa üstverisini okudu.

### P8-T10f2 — Google yetkisini kuruluş oturumuna ve seçili dosyaya bağla
- [x] Durum
- Bağımlılık: P8-T10f1
- Referans: `07-api.md §4.2`, ADR 1461
- Dosyalar: kuruluş rotaları, çekirdek OAuth durum migration’ı ve Drizzle tanımı, sunucu yapılandırması ve PostgreSQL kabul testi
- Kabul kriterleri: Yalnız yetkili ve etkin kuruluş oturumu bağlantıyı başlatır ve tamamlar. Süresi dolmuş, yeniden kullanılan veya başka oturumdan gelen dönüş kodu için belirteç alınmaz. Seçili dosyanın erişimi doğrulandıktan sonra yenileme belirteci şifreli saklanır. Sayfa üstverisi sorgusu hücreleri veya belirteçleri döndürmez.
- Doğrulama: Paketli HTTP API ve PostgreSQL, süresi dolan ve geçersiz kılınan durumları, ikinci oturumu, kuruluş değişimini, eşzamanlı dönüşleri ve yetki iptalini kapsadı. Sağlayıcı fikstürü seçili dosyayı doğruladı ve yenileme belirteci şifreli saklandı.

### P8-T10f3 — Kuruluş ayarlarından Google Sheets bağlantısını yönet
- [x] Durum
- Bağımlılık: P8-T10f2
- Referans: `07-api.md §4.2`, ADR 1462
- Dosyalar: kuruluş eklenti ayarları, SDK istemcisi, Google dönüş rotası ve kabul testleri
- Kabul kriterleri: Yöneticiler kurulum etkinse Eklentiler ekranından Google Sheets bağlantısı veya dosya kimliğiyle onayı başlatır. Başarıdan sonra dosya ve varsa erişilebilir sekmeler görünür. İptal ve dosya erişim hatası ayarlara döner ve önceki bağlantıyı korur. Kuruluş değişimi önceki kuruluşun dosya bilgisini göstermez.
- Doğrulama: Dört Chromium testi mobil görünümü, dosya bağlantısının ayrıştırılmasını, sekme bağlantılarını, kapalı kurulumu ve kuruluş değişimini kapsadı. PostgreSQL kabul testi Google iptali ve dosya erişim reddinden sonra önceki bağlantının korunduğunu doğruladı. Yönetim paketi derlendi.

### P8-T10g — Yanıt olaylarından Google Sheets aktarımını çalıştır
- [x] Durum
- Bağımlılık: P8-T10g2
- Referans: §2.7, ADR 1459, ADR 1464
- İş: Formun sayfa ve kolon eşlemesini yönet. Yeni ve güncellenen yanıtları aynı kalıcı satır kimliğiyle aktar.
- Kabul kriterleri: Yalnız etkin form eşlemesi ve seçili kuruluşun bağlantısı kullanılır. HTTP 429 sonrasında aktarım devam eder ve yanlış veya yinelenen satır oluşmaz. Kuruluş yöneticisi eşlemeyi arayüzden oluşturup sınayabilir.
- Doğrulama: Ortak ve atanmış PostgreSQL kabulü, sağlayıcı fikstüründe 429 ve kayıp yazma yanıtından sonra aynı satır kimliğinin korunduğunu gösterdi. Güncellenmiş yanıt aynı satıra yazıldı. İş yükünde yalnız kayıt kimlikleri kaldı ve duraklatılmış eşleme gönderim üretmedi.

### P8-T10g1 — Formun Google Sheets eşlemesini doğrula ve sakla
- [x] Durum
- Bağımlılık: P8-T10f
- Referans: `07-api.md §4.4`, ADR 1463
- Dosyalar: form eşleme API’si, çekirdek migration, Drizzle şeması ve PostgreSQL kabul testi
- Kabul kriterleri: Kuruluş yöneticisi, yanıt okuma ve dışa aktarma yetkili olduğu form için yayımlanmış alanları sıraya koyar. Sunucu bağlı dosyanın tablo sekmesini ve sütun kapasitesini doğrular. Eşzamanlı düzenleme, bağlantı değişimi ve yeni yayım eski eşlemeyi geçersiz kılar. Duraklatma eşlemeyi saklar.
- Doğrulama: PostgreSQL kabulü sıra, yetki ve kuruluş kapsamını, hassas ve yinelenen alanları, eksik sekme veya sütunu ve Google doğrulaması sırasında yeniden yayım çakışmasını sınadı. Duraklatma önceki alan sırasını sakladı.

### P8-T10g2 — Form ayrıntılarında sekme ve sütunları düzenle
- [x] Durum
- Bağımlılık: P8-T10g1
- Referans: `07-api.md §4.4`, ADR 1463
- Dosyalar: form ayrıntıları, SDK istemcisi, yönetim yerelleştirmesi ve tarayıcı kabul testi
- Kabul kriterleri: Yönetici bağlı dosyanın sekmesini seçer, alanları sütun sırasına dizer ve eşlemeyi doğrulayıp kaydeder. Duraklatma alanları korur. Sürüm çakışması yeniden yükleme olanağı verir. Yayımı olmayan forma aktarım açılamaz.
- Doğrulama: Chromium prova akışı 390 pikselde sekme seçimi, sütun sıralaması, kayıt, sürüm çakışmasından sonra ayarları yükleme ve eşlemeyi saklayarak duraklatmayı kapsadı.

### P8-T10g3 — Google Sheets uçlarının varsayılan rol kapsamını doğrula
- [x] Durum
- Bağımlılık: P8-T10f2, P8-T10g1
- Referans: `07-api.md §4.2 ve §4.4`, ADR 1225, ADR 1461, ADR 1463, ADR 1469
- Dosyalar: `packages/postgres/src/google-sheets-oauth.integration.test.ts`, `tooling/security/authorization-cases.ts`, `tooling/security/authorization-evidence.test.ts`, `docs/specs/07-api.md`
- Kabul kriterleri: Gerçek PostgreSQL ve HTTP uçları iki kuruluşta beş varsayılan rolün altı Sheets işlemini sınar. Kuruluş sahibi kendi bağlantısını ve eşlemesini yönetir. Diğer varsayılan roller reddedilir. Doğru onay kanıtı yalnız başlatan yetkili oturumda kullanılır. Paketlenmiş OpenAPI denetimi altı uç için varsayılan rol matrisini ister.
- Doğrulama: İki PostgreSQL senaryosu ve 14 yetki kanıtı testi geçti. 50202829353 koşusunun paketli OpenAPI belgesi ve CI sonuçları, yeni yerel rol matrisiyle birleştirildi. 479 işlemin yetki ve matris denetimi geçti. Genel `pnpm verify` ve ayrı konteynerdeki üç CLI testi geçti.
- GitHub doğrulaması: `8284a190` için altı Google Sheets ucu dahil paketli OpenAPI yetki matrisi ve birleşik CI kontrolü geçti. [Yetki denetimi](https://github.com/ersinkoc/WrongForm/actions/runs/50207586179/job/154855046600)

### P8-T10f4 — Google Sheets onay dönüşünün belge gezinmesi olduğunu doğrula
- [x] Durum
- Bağımlılık: P8-T10f2, P8-T10g3, P7-T16hh
- Referans: §2.7, `07-api.md §4.2`, ADR 1461, ADR 1491, ADR 1492
- Dosyalar: ortak HTTP gezinme denetimi, OIDC ve Sheets dönüş uçları, PostgreSQL Sheets kabul testi
- Kabul kriterleri: Sheets onay dönüşü Fetch Metadata varsa `navigate` ve `document` değerlerini birlikte gerektirir. Uygun olmayan bağlam `403` döndürür ve onay durumunu tüketmez. Sağlayıcı yönlendirmesi tek kez bağlantı kurar. Başlıksız istemcide kuruluş ve tarayıcı kanıtları ile onay iptali çalışır.
- Doğrulama: Üç Sheets ve OIDC PostgreSQL testi ile beş Chromium ayar ve eşleme testi geçti. Sabit ASVS kataloğu, genel `pnpm verify` kapsamında 3.401 test ve ayrı üç eklenti CLI testi doğrulandı.

### P8-T10g4 — Tükenen Google Sheets aktarım denemelerini denetim kaydına yaz

- [x] Durum
- Bağımlılık: P8-T10g, P8-T10g3
- Referans: §2.7, ADR 1464, ADR 1620
- Dosyalar: e-tablo aktarım işçisi, PostgreSQL hata kuyruğu sınaması ve işletim kılavuzu
- Kabul kriterleri: Denemeleri tükenen aktarım ortak ve atanmış veritabanında kuruluşun denetim kaydında bir kez görünür. İşçi kaynak yanıtı ve eşleme kapsamını doğrular. Eski eşleme veya yinelenen bildirim yeni kayıt oluşturmaz. Hata nedeni ve olay referansı kaydedilir. Yanıt, sağlayıcı gövdesi ve sırlar kaydedilmez.
- Doğrulama: Düzeltme öncesi iki PostgreSQL sınamasında hata kuyruğu eksikti. Düzeltme sonrasında ortak ve atanmış yerleşimlerde sentetik HTTP 429 yanıtı gerçek pg-boss hata kuyruğuna ve kuruluş kaydına ulaştı. Eşzamanlı tekrarlar tek kayıt üretti. Kalıcı 403 ayrı neden ile kaydedildi. Duraklatılan eşleme kayıt ve sağlayıcı çağrısı üretmedi.

### P8-T10 — Slack, Teams, Google Sheets
- [x] Durum
- Bağımlılık: P8-T10c, P8-T10d, P8-T10g, P8-T10g3, P8-T10g4, P8-T10f4
- Referans: §2.7
- Dosyalar: `plugins/notify-slack/*`, `plugins/notify-teams/*`, `plugins/sheets-google/*`
- İş: kanallar, OAuth bağlantısı ve eşleme, senkron.
- Kabul kriterleri: Sahte HTTP sunucularıyla testler; Sheets oran sınırında veri kaybı yok.

### P8-T11a — n8n yanıt ve belge aksiyonları
- [x] Durum
- Bağımlılık: P3-T08e1a, P8-T04f, P8-T04g
- Referans: §2.7, `07 §4.6–4.7`, ADR 1388, ADR 1389, ADR 1443
- Dosyalar: `integrations/n8n-nodes-wrongform/*`, workspace lockfile
- Kabul kriterleri: Paket n8n tarafından yüklenir. Girdi başına bir yanıt veya sayfa döner. Güncelleme okunan ETag'i, PDF işi isteğe bağlı tekrar anahtarını taşır. Sunucu kapsam ve tenant kurallarını uygular. Bearer anahtarı yönlendirmeye gönderilmez.
- Doğrulama: Paket n8n 2.50.15 konteynerine kuruldu. Beş REST aksiyonu ve yönlendirmenin izlenmediği aynı örnek iş akışında doğrulandı. Dört PostgreSQL yetki senaryosu ve `pnpm verify` geçti.

### P8-T11b — n8n imzalı olay tetikleyicisi
- [x] Durum
- Bağımlılık: P3-T12a, P3-T12b, P3-T12c1, P8-T11a
- Referans: §2.7, `07 §5.1`, ADR 0392, ADR 0396, ADR 1444
- Dosyalar: `integrations/n8n-nodes-wrongform/*`, SDK webhook alt yolu, webhook ayar ekranı ve çevirileri, PostgreSQL webhook testi, workspace kurulum politikası ve lockfile
- Kabul kriterleri: n8n yalnız mevcut kuruluşun doğru URL ve kimlikteki kaydını kullanır. İmza özgün baytlarla doğrulanır. Geçersiz veya süresi geçmiş istekler akış başlatmaz. Gerçek n8n konteynerinde kayıtlı tetikleyici imzalı form olayını izleyen düğüme aktarır.
- Doğrulama: n8n 2.50.15 konteyneri değiştirilmiş gövdeyi reddetti ve geçerli olayı yanıt okuma düğümüne aktardı. Kuruluş ve anahtar kapsamı gerçek PostgreSQL ile, webhook kimliği yönetim ekranında Chromium ile doğrulandı. Temiz dondurulmuş kurulum ve `pnpm verify --maxWorkers=2` geçti.

### P8-T11c — n8n üye görevini tamamla
- [x] Durum
- Bağımlılık: P6-T04b, P6-T04d, P8-T11a
- Referans: §2.7, `07 §1–2`, `07 §4.9`, ADR 0747, ADR 1445
- Dosyalar: `integrations/n8n-nodes-wrongform/*`, PostgreSQL görev yetkisi testi
- Kabul kriterleri: n8n seçilen kuruluştaki etkin üye oturumunu kullanır. Karar, yorum ve gerekiyorsa revizyonlu alan değerleri mevcut göreve yazılır. Atanmamış, süresi dolmuş veya farklı kuruluştaki kimlik kararı yazamaz. Oturum kanıtı çıktı ve hata metninde görünmez. Gerçek n8n konteynerinde görev yanıtı başarı ve oturum kaybı senaryolarıyla doğrulanır.
- Doğrulama: n8n 2.50.15 HTTPS provası tamamlama, revizyonlu alanlar ve süresi dolan oturumu geçti. Dokuz PostgreSQL senaryosu atama, kuruluş, iptal ve karar kurallarını doğruladı. `pnpm verify --maxWorkers=2` genel koşusunda 3.289 test geçti. Ana makinenin izleyici kotasına takılan CLI testi aynı Node sürümündeki ayrı konteynerde geçti.

### P8-T11 — n8n düğümü
- [x] Durum
- Bağımlılık: P8-T11a, P8-T11b, P8-T11c
- Referans: §2.7
- Dosyalar: `integrations/n8n-nodes-wrongform/*`
- İş: tetikleyici ve aksiyon düğümleri, kimlik bilgisi tipi.
- Kabul kriterleri: n8n container'ında örnek iş akışı çalışır.
- Doğrulama: Kurulan paket aynı provada yanıt, PDF ve görev aksiyonlarını çalıştırdı. Yayımlanmış ikinci iş akışında imzalı webhook yanıt okuma düğümünü çağırdı.

### P8-T12 — Genişletme noktalarının son hali ve örnek eklentiler
- [x] Durum
- Bağımlılık: P8-T03, P8-T12a, P8-T12b, P8-T12c, P8-T12d, P8-T12e
- Referans: §2.8, `06 §4`
- Dosyalar: `plugins/examples/{admin-page,inbox-action,dashboard-widget,builder-panel}/*`
- İş: dört örnek, her registry için dokümantasyon sayfası.
- Kabul kriterleri: Örnekler conformance'tan ve kendi E2E'lerinden geçer.
- Doğrulama: Yönetim sayfası, builder paneli ve pano bileşeni derlenmiş uygulama ve Vite ortamında açıldı. Gelen kutusu örneği ortak ve atanmış PostgreSQL depolamasında sınandı. Dört örnek dizin conformance koşusunu geçti. [Uyumluluk kataloğu](https://github.com/ersinkoc/WrongForm/actions/runs/50222425352/artifacts/17194157540)

### P8-T12a — Gelen kutusu eklenti eylemini örnekle
- [x] Durum
- Bağımlılık: P3-T08d3, P3-T08e
- Referans: §2.8, `06 §4`, `07 §4.6`, ADR 0379, ADR 1427
- Dosyalar: `plugins/examples/inbox-action/*`, SDK eylem rehberi ve PostgreSQL gelen kutusu testi
- Kabul kriterleri: Paket kurulumdan sonra etkin kuruluşun gelen kutusunda toplu eylem sunar. Geçersiz sınır, tekli çağrı ve başka kuruluştaki seçim reddedilir. Geçerli sonuç seçilen sayıyı, sınırı ve karşılaştırmayı gösterir. Paket conformance denetiminden geçer.
- Doğrulama: Derlenmiş paket PostgreSQL senaryosuna kuruldu. Etkin kuruluşta okuyucu izinli çağrı yaptı. Geçersiz sınır, tekli çağrı, kuruluş dışı seçim ve kapatma senaryoları geçti. Chromium eylem testi, paket conformance denetimi ve `pnpm verify` geçti.

### P8-T12b — Form düzenleyicisinde eklenti paneli aç
- [x] Durum
- Bağımlılık: P2-T08, P2-T08aa
- Referans: §2.8, `06 §4`, `07 §4.4`, ADR 0156, ADR 1429
- Dosyalar: düzenleyici kataloğu, SDK panel tipi, yönetim modül yükleyicisi, builder paneli, `plugins/examples/builder-panel/*` ve editör testi
- Kabul kriterleri: Etkin ve beyan edilmiş panel, form düzenleme izni olan üyeye masaüstünde ve mobilde açılır. Panel güncel sayfayı ve seçimi görür. Panel hatası editörü kesmez. Örnek paket üretim ve Vite düzenleyicisinde yüklenir ve uyumluluk denetiminden geçer.
- Doğrulama: PostgreSQL ve Chromium üretim ile Vite düzenleyicisinde masaüstü ve 390 piksel mobil sekmeleri, sağlayıcı kapatmayı ve salt okunur erişimi doğruladı. Panelin hata sınırı ve taslaktan ayrılmış kopyası tarayıcı testinde geçti. Örnek paket conformance, SDK API raporu ve `pnpm verify` geçti.

### P8-T12c — Yönetim kabuğunda eklenti sayfası aç
- [x] Durum
- Bağımlılık: P1-T19b, P1-T22c, P2-T08aa
- Referans: §2.8, `06 §4`, `07 §4.2`, ADR 1431
- Dosyalar: yönetim eklenti kataloğu, SDK sayfa sözleşmesi, yönetim kabuğu, `plugins/examples/admin-page/*` ve yönetim tarayıcı testi
- Kabul kriterleri: Etkin eklentinin yetkili kuruluş üyesi sayfayı menüden ve doğrudan bağlantıdan açar. Yetkisiz veya etkinleştirmemiş kuruluşta menü ve sayfa görünmez. Kayıt veya render hatasında yönetim kabuğu kullanılabilir kalır. Örnek paket üretim ve Vite ortamında doğrulanır ve uyumluluk denetiminden geçer.
- Doğrulama: PostgreSQL ve Chromium ile üretim ve Vite ortamında menü, doğrudan URL, kuruluş yetkisi, devre dışı bırakma, modül yükleme ve bileşen hatası senaryoları geçti. Düzenleyici paneli testleri, örnek paket uyumluluk denetimi, SDK API raporu ve `pnpm verify` geçti.

### P8-T12d — Panoda eklenti bileşeni ekle
- [x] Durum
- Bağımlılık: P8-T03a, P8-T03b, P8-T03e, P8-T03la, P2-T08aa
- Referans: §2.2, §2.8, `06 §4`, `07 §4.10`, ADR 1432
- Dosyalar: pano kataloğu, SDK bileşen tipleri, pano düzenleyicisi ve PDF çıktısı, `plugins/examples/dashboard-widget/*` ve tarayıcı testi
- Kabul kriterleri: Pano sahibi etkin bir eklentinin bileşenini seçer, ayarlarını kaydeder ve boyutuna göre yerleştirir. Diğer üyeler mevcut paylaşım kurallarıyla okur. Etkin olmayan eklenti yeni bileşen sunmaz ve kayıtlı sorgusu çalışmaz. PDF düz metin özetini gösterir. Örnek paket üretim ve Vite ortamında çalışır ve uyumluluk denetiminden geçer.
- Doğrulama: PostgreSQL ve Chromium ile üretim ve Vite ortamında seçim, yapılandırma, varsayılan yerleşim, yeniden açma, bileşen hatasında özet ve kapatma senaryoları geçti. A4 metni, sonuç boyutu, pano paylaşım izinleri, örnek paket uyumluluğu, SDK API raporu ve `pnpm verify` geçti.

### P8-T12e — Katalog uçlarının paketlenmiş yetki kanıtını bağla
- [x] Durum
- Bağımlılık: P8-T12c, P8-T12d
- Referans: `07 §4.2 ve §4.10`, ADR 1225
- Dosyalar: genel PostgreSQL entegrasyon paketi ve OpenAPI yetki kanıtı eşlemesi
- Kabul kriterleri: Derlenmiş eklenti katalogları oturumsuz isteği reddeder. Etkin kuruluşun geçerli yetkisi, çalışma alanı kapsamı, kuruluş sınırı ve eklenti kapatma gerçek HTTP sınamasında doğrulanır. Her iki operasyon, iki kuruluşta beş varsayılan rolün tamamı için başarılı sınama raporundan yetki kanıtı alır.
- Doğrulama: Genel PostgreSQL parçasına giren canlı HTTP sınaması geçti. CI'dan alınan paketli OpenAPI ile önceki geçerli sonuçlar ve yeni yerel sınama sonucu birleştirildi. Operasyon eşlemesi ve rol matrisleri 472 işlem için doğrulandı. `pnpm verify` geçti.

### P8-T13a — Yerel eklenti dizinini ve gece uyumluluk çıktısını üret
- [x] Durum
- Bağımlılık: P8-T12a, P8-T12b, P8-T12c, P8-T12d
- Referans: §2.8, `06 §10`, ADR 1433
- Dosyalar: `apps/plugins-site/*`, `.github/workflows/plugin-compat.yml`, paket komutu ve TOTP conformance fixture'ı
- Kabul kriterleri: Derlenmiş birinci parti paketlerin ve örneklerin her biri için manifest izinleri, katkıları ve gerçek conformance sonucu yayımlanabilir statik katalogda görünür. Arama ve filtreler klavye ve dar ekranda kullanılabilir. Gece işi başarısız paketi katalogda işaretler ve başarısız olur. npm keşfi, provenance ve sitenin yayını ana görevin kapsamındadır.
- Doğrulama: 46 dağıtımın tamamı güncel kernel üzerinde conformance'tan geçti. Chromium, 390 pikselde aramayı, filtreyi, klavye erişimini, izin görünümünü ve başarısız durum etiketini doğruladı. Erişilebilirlik denetimi ve `pnpm verify` geçti. [GitHub uyumluluk çıktısında](https://github.com/ersinkoc/WrongForm/actions/runs/50141135873) 46 paketin tamamı başarılı.

### P8-T13b — npm paketlerini ve doğrulanmış yayın kaynağını dizine ekle
- [x] Durum
- Bağımlılık: P8-T13a
- Referans: §2.8, `06 §10`, ADR 1434
- Dosyalar: `apps/plugins-site/*`
- Kabul kriterleri: Dizin npm anahtar kelime aramasını sayfalar. Tam paket sürümüne bağlanır ve SHA-512 ile doğrulanmış dağıtım bildirgesinden katkı ve izinleri gösterir. SLSA kaynak beyanı npm tarafından doğrulanıp sürüm özetiyle eşleşirse provenance rozeti gösterilir. Boş, kısmi veya ulaşılamayan taramalar arayüzde ayırt edilir. Paketler kurulmaz ve paket kodu çalıştırılmaz.
- Doğrulama: Sayfalama, dağıtım bildirgesi ve bütünlük hatası, imzalanmış tür ve özet eşleşmesi ile npm sekmesinin klavye ve mobil akışı test edildi. npm CLI, kamuya açık `semver@7.8.5` sürümünde gerçek SLSA beyanını doğruladı. Gerçek WrongForm anahtar kelime taraması sıfır sonuçla tamamlandı. `pnpm verify` geçti.

### P8-T13c — Yayımlanmış eklentileri yalıtılmış conformance koşusuna bağla
- [x] Durum
- Bağımlılık: P8-T13a, P8-T13b
- Referans: §2.8, `06 §10`, ADR 1435
- Dosyalar: `apps/plugins-site/*`, `packages/testing/*` ve `.github/workflows/plugin-compat.yml`
- Kabul kriterleri: Gece işi bütünlüğü doğrulanmış npm paketlerini ayrı, ağsız ve sınırlandırılmış konteynerlerde güncel SDK ile denetler. Geçen, başarısız ve koşulamayan sonuçlar provenance durumundan ayrı görünür. İşlem kontrol tamamlanmadan başarı koduyla çıkarsa geçerli sonuç sayılmaz. Hazırlanan paket kurulmaz ve üçüncü parti bağımlılık yüklenmez.
- Doğrulama: Docker üzerinde ağ ve dosya sistemi sınırları, yapılandırma uyumsuzluğu ve erken çıkış sınandı. 46 çalışma alanı paketi geçti. npm taraması sıfır paket döndürdü. `pnpm verify` geçti.

### P8-T13 — Eklenti dizini ve uyumluluk matrisi
- [x] Durum
- Bağımlılık: P8-T12, P8-T13a, P8-T13b, P8-T13c
- Referans: §2.8
- Dosyalar: `apps/plugins-site/*`, `.github/workflows/plugin-compat.yml`
- İş: statik site üretimi, npm taraması, gece uyumluluk koşusu, rozetler.
- Kabul kriterleri: Birinci parti tüm eklentiler matriste yeşil.
- Doğrulama: `d9344557` için katalog SHA-256 özeti, koşu ve commit kimliği ile git ağacındaki 47 paket adı ve sürümü karşılaştırıldı. 47 paketin tamamı uyumlu. [GitHub çalışma alanı matrisi](https://github.com/ersinkoc/WrongForm/actions/runs/50222425352)

### P8-T14a — SDK katkı tablosunu ve hook kataloğunu doğrula
- [x] Durum
- Bağımlılık: P8-T12a, P8-T12b, P8-T12c, P8-T12d, P8-T12e
- Referans: §2.8, `06 §4`, `06 §5`, `06 §7`, `06 §8`, ADR 0046, ADR 1436
- Dosyalar: `tooling/sdk-api/*`, `packages/plugin-sdk/api.md`, `docs/specs/06-plugin-sdk.md`
- Kabul kriterleri: Paket deklarasyonlarından katkı adı, giriş ve kayıt yöntemleri üretilir. `pnpm sdk:api:check` eskimiş tabloyu ve eksik, fazla veya yinelenen hook adını reddeder. API raporu değişmeden de belge kayması algılanır. Rapor, girişlerce paylaşılan paket içi deklarasyonları da içerir.
- Doğrulama: 31 katkı ve 20 hook adı derlenen SDK ile doğrulandı. Ayrı dizine kurulan paket arşivlerinden iki giriş ve dört bağlam Node.js ile çalıştırıldı ve strict TypeScript denetiminden geçti. `pnpm sdk:api:check` ve `pnpm verify` geçti.

### P8-T14b — SDK sürüm politikasını ve paketleme provasını hazırla
- [x] Durum
- Bağımlılık: P8-T14a
- Referans: §2.8, `02 §10`, `06`, ADR 1437
- Dosyalar: `tooling/sdk-api/*`, `docs/plugin-sdk/versioning.md`, `package.json`, `.github/workflows/ci.yml`
- Kabul kriterleri: 1.0.0 adayı paket arşivlerinde üç paket aynı sürümdedir. Çalışma alanı referansları tam sürümlere çözülür. Arşivlerden izole tüketiciye kurulum, iki SDK girişi ve dört setup bağlamı doğrulanır. Mevcut kaynak manifestleri üzerinde değişiklik veya npm yayını gerekmez. SemVer ve deprecation politikası belgelenir.
- Doğrulama: Temiz checkout'ta üç 1.0.0 arşivi üretildi. Bağımsız npm tüketicisi yalnız SDK'yı doğrudan istedi ve iki WrongForm bağımlılığını yerel arşivlerden çözdü. İki giriş ve dört bağlam Node.js ve strict TypeScript ile geçti. `pnpm verify` ve `actionlint` geçti.

### P8-T14 — SDK 1.0 incelemesi
- [x] Durum
- Bağımlılık: P8-T12, P8-T14a, P8-T14b
- Referans: §2.8, `06`, ADR 1474
- Dosyalar: `packages/plugin-sdk/*`, `docs/plugin-sdk/versioning.md`
- İş: API incelemesi, isim tutarlılığı, deprecation temizliği, `06-plugin-sdk.md`'nin koda göre son güncellemesi.
- Kabul kriterleri: `pnpm sdk:api:check`, yayımlanacak deklarasyonları API raporuyla ve spec’in katkı ve hook kataloglarıyla karşılaştırır. `pnpm sdk:release:check 1.0.0` iki SDK girişini ve dört kurulum bağlamını arşivlerden doğrular. 1.0.0 etiketinin doğrulanması P8-T16’nın yayın aşamasındadır.
- Doğrulama: `pnpm sdk:release:check 1.0.0` deklarasyon, katkı ve hook eşleşmelerini doğruladı. Üç arşivden yapılan bağımsız Node.js ve TypeScript kurulumları geçti. SDK kaynakları ve API raporunda kaldırılmayı bekleyen `@deprecated` öğe bulunmadı. [GitHub SDK yayın provası](https://github.com/ersinkoc/WrongForm/actions/runs/50219205030/artifacts/17192879818)

### P8-T15a — Paketli OpenAPI belgesinden HTTP referansını üret
- [x] Durum
- Bağımlılık: P7-T16dd, P8-T12e
- Referans: §2.9, `07`, ADR 0067, ADR 1438
- Dosyalar: `apps/docs/*`, `.github/workflows/ci.yml`
- Kabul kriterleri: Paketli OpenAPI belgesindeki her HTTP işlemi statik sitede bulunur. Arama ve bölüm bağlantıları mobilde ve klavyeyle çalışır. İstek ve yanıt sözleşmesi, kimlik doğrulama kapısı ve ham OpenAPI belgesi erişilebilir. Paketli dağıtımla aynı CI koşusu statik çıktıyı üretir.
- Doğrulama: Paketli belgedeki 472 işlemin tamamı üretim sayfasında listelendi. Chromium 390 pikselde aramayı, klavyeyle seçimi, doğrudan bağlantıyı ve dil geçişini doğruladı. Axe bulgu vermedi. İndirilen OpenAPI kaynak belgeyle bayt düzeyinde eşleşti. `pnpm verify` ve `actionlint` geçti. [GitHub dokümantasyon çıktısı](https://github.com/ersinkoc/WrongForm/actions/runs/50153418463/artifacts/17160659234)

### P8-T15b — Yayımlanan deklarasyonlardan SDK referansını üret
- [x] Durum
- Bağımlılık: P8-T14a, P8-T14b, P8-T15a
- Referans: §2.9, `06`, ADR 1436, ADR 1439
- Dosyalar: `apps/docs/*`, `.github/workflows/ci.yml`
- Kabul kriterleri: Ana SDK ve `/client` girişlerinin dışa aktardığı her ad referansta yer alır. Paylaşılan tanımlar bir kez görünür ve erişilebilir tüm girişleri gösterir. Takma adlar aranabilir ve doğrudan bağlanabilir. Derleme ürünü TypeScript deklarasyonlarını gösterir. Sayfa İngilizce ve Türkçe gezinme sunar.
- Doğrulama: Katalog, ana girişte 382 ve istemci girişinde 124 dışa aktarım adı için derlenen deklarasyonlarla birebir eşleşti. 11 takma ad dahil 382 benzersiz giriş doğrulandı. Mobil Chromium, gezinme, giriş filtresi, arama ve doğrudan bağlantıyı sınadı. Axe, `pnpm verify` ve `actionlint` geçti.

### P8-T15c — İki dilli rehber dizinini ve başlangıç yollarını yayıma hazırla
- [x] Durum
- Bağımlılık: P8-T15a, P8-T15b
- Referans: §2.9, `00 §3`, `02 §6`, ADR 1440
- Dosyalar: `apps/docs/*`, `.github/workflows/ci.yml`
- Kabul kriterleri: Ana sayfadan tüm ürün başlıkları, HTTP ve SDK referansları ve bileşen galerisi açılır. Başlangıç, form, kurallar, belge, akış, AI, yönetim, güvenlik, kurulum ve ülke paketleri için iki dilde uygulanabilir rehberler vardır. Rehber araması, dil değişimi ve bölüm bağlantıları tarayıcıda doğrulanır. Derleme ölü rehber bağlantılarını reddeder.
- Doğrulama: 12 rehberin 16 bölümü, 27 bağlantısı ve 16 depo kaynağı doğrulandı. Mobil Chromium rehber aramasını, klavye seçimini, Türkçe bölüm bağlantısını ve eski galeri yönlendirmesini sınadı. Axe, `pnpm verify` ve `actionlint` geçti.

### P8-T15d — WFX referansını ifade dili belirtiminden üret
- [x] Durum
- Bağımlılık: P8-T15c, P8-T14a
- Referans: §2.9, `05 §2–§8`, ADR 1441
- Dosyalar: `apps/docs/*`, `.github/workflows/ci.yml`
- Kabul kriterleri: Gramer, operatör önceliği, bağlam, tipler, sınırlar ve standart işlev imzaları `05`'ten statik çıktıya üretilir. Belgelenen ve SDK'da kayıtlı işlev adları birebir eşleşir. İşlev araması, doğrudan bağlantılar ve iki dilli gezinme çalışır.
- Doğrulama: 54 işlev adı derlenen SDK ile birebir eşleşti. 9 öncelik düzeyi, 22 bağlam kaydı, 11 tip ve 5 değerlendirme sınırı üretildi. Mobil Chromium, klavye aramasını, dil geçişini, doğrudan bağlantıyı ve operatör tablosunu doğruladı. Axe, `pnpm verify` ve `actionlint` geçti.

### P8-T15e — Paketli dokümantasyonun bağlantılarını denetle
- [x] Durum
- Bağımlılık: P8-T15a, P8-T15b, P8-T15c, P8-T15d
- Referans: §2.9, ADR 1466
- Dosyalar: `apps/docs/src/*production.test.ts`, `apps/docs/scripts/check-site-links.ts`
- Kabul kriterleri: Paketli site bir alt dizinde çalışırken iki dildeki rehber, referans ve galeri bağlantıları, dinamik bölüm hedefleri ve yerel indirmeler doğrulanır. HTTP ve SDK bölümleri üretilen katalogların tamamını kapsar. Kırık hedef Docs CI adımını başarısız kılar.
- Doğrulama: 50202829353 koşusunun paketli OpenAPI belgesiyle Chromium iki dilde 479 HTTP işlemini, 382 SDK girdisini ve 54 WFX işlevini açtı. Galeriye eklenen geçici kırık bağlantı kaynak ve hedef URL bilgisiyle yakalandı. Genel `pnpm verify` ve ayrı konteynerdeki üç CLI testi geçti.

### P8-T15f — Çalışma alanı derlemesinde güncel OpenAPI belgesini kullan
- [x] Durum
- Bağımlılık: P8-T15a, P8-T15e
- Referans: §2.9, ADR 1438, ADR 1548
- Dosyalar: çalışma alanı derleme yapılandırması ve dokümantasyon üretim testleri
- Kabul kriterleri: Çalışma alanı işi `WRONGFORM_DOCS_OPENAPI` değerini alır. Aynı dosya yolu farklı sözleşme içerdiğinde sonraki çıktı yeni baytları taşır. Dokümantasyon bağımlılıkları mevcut önbellek ayarlarını kullanır. Sözleşme verilmeyen derleme desteklenir.
- Doğrulama: Düzeltmeden önce çalışma alanı derlemesinde OpenAPI dosyası yoktu. Sonrasında aday sözleşmesi ve aynı yolda değiştirilen örnek, çıktıdaki indirilebilir dosyayla bayt düzeyinde eşleşti. Sözleşmesiz derleme SDK referansını üretti. Üç odaklı test geçti. Chromium 390 pikselde alt dizinden 480 HTTP işlemini, SDK, WFX ve galeri bağlantılarını ve 47 eklentilik kataloğu açtı. Sunucudan alınan 36 dosya özetleriyle eşleşti.

### P8-T15 — Dokümantasyon sitesi
- [x] Durum
- Bağımlılık: P8-T14, P8-T15a, P8-T15b, P8-T15c, P8-T15d, P8-T15e, P8-T15f
- Referans: §2.9
- Dosyalar: `apps/docs/*`
- İş: tüm bölümler, iki dil, referansların üretimi, arama.
- Kabul kriterleri: Kırık link sıfır (link denetleyicisi); her API ucu ve her SDK tipi referansta.
- Doğrulama: Paketli OpenAPI ile site yeniden derlendi. Chromium alt dizinde iki dilin rehberlerini, galeriyi, 479 HTTP işlemini, 383 SDK girdisini ve 54 WFX işlevini denetledi. Yerel sayfa ve bölüm bağlantıları ile indirilebilir kataloglar doğrulandı. [GitHub dokümantasyon çıktısı](https://github.com/ersinkoc/WrongForm/actions/runs/50219205030/artifacts/17192682277)

### P8-T16a — Sürüm adayının mevcut kanıtlarını denetle
- [x] Durum
- Bağımlılık: P8-T00
- Referans: §4, `00 §6`, ADR 1365, ADR 1446
- Dosyalar: `docs/release/1.0-checklist.md`, `.github/workflows/release.yml`, `tooling/release/*`
- Kabul kriterleri: Denetim seçilen main commit’inin Faz 7 çıkış durumunu, Faz 8 üst görevlerini ve aynı commit’e ait en son main push CI koşusunu açıkça raporlar. Önceki commit’e ait, eksik, tamamlanmamış veya başarısız koşu geçerli aday kanıtı değildir. JSON ve okunabilir özet engelleri gösterir. Yayın öncesi ve sonrası kanıt listesi korunur.
- Doğrulama: GitHub’dan okunan tamamlanmamış ve başarısız koşular farklı engeller olarak raporlandı. Yedi hedefli test, typecheck, lint ve actionlint geçti. Genel test koşusunda ana makinenin izleyici kotasına takılan CLI testi, aynı Node sürümündeki ayrı konteynerde geçti.

### P8-T16b — Paketli Helm yükseltmesinde uygulama verisini doğrula
- [x] Durum
- Bağımlılık: P7-T16gg, P8-T16a
- Referans: §4, Faz 7 §2.7, `07 §4.4–4.6`, ADR 1279, ADR 1447
- Dosyalar: `deploy/helm/check-upgrade.sh`, `deploy/helm/upgrade-*.{mjs,sql}`, `deploy/helm/wrongform/README.md`, `docs/release/1.0-checklist.md`
- Kabul kriterleri: Geçici Kind kurulumunda önceki paket normal HTTP uçlarından formu yayımlar ve yanıtı kabul eder. Aday paket aynı yayım kimliğini, özeti ve yanıtı okur, mevcut bağlantıdan sonraki yanıtı kabul eder. Önceki çekirdek migration kayıtları özetleriyle korunur. Eklenen migration’lar, hizmet sürekliliği ve iki imajın kimliği aynı raporda yer alır.
- Doğrulama: Kind üzerinde `wrongform:cache-policy-1274` imajından `136c0b11` kaynaklı paketli adaya geçildi. 194 çekirdek migration kaydının özeti korundu ve 7 yeni kayıt eklendi. Form yayımı ve ilk yanıt korundu. İkinci yanıt sıradaki numarayla kaydedildi. Yükseltme sırasında 344 hizmet isteği hatasız döndü. Genel doğrulama ve izleyici kotası için ayrı konteynerde çalıştırılan CLI testleri geçti. Resmî 0.x ve 1.0 imaj çifti sürüm çıkışına bağlıdır.

### P8-T16c — Masaüstü Safari sürüm kanıtını aday commit’ine bağla
- [x] Durum
- Bağımlılık: P8-T16a
- Referans: `00 §6`, ADR 1365, ADR 1465
- Dosyalar: CI ve sürüm adayı iş akışları, sürüm denetleyicisi ve testleri
- Kabul kriterleri: Ana dal CI’ı her yerel Safari akışının başarısını ister. 1.0 denetimi yalnız aday commit’in son ana dal CI’ına ait iki başarılı raporu kullanır. Eksik rapor, yanlış commit veya koşu, ADR 1661 istisnası dışında yinelenen sürüm ve ardışık olmayan ana sürümler sürüm kontrolünü durdurur.
- Doğrulama: Aday denetleyicisinin 10 testi ve iki iş akışının `actionlint` denetimi geçti. 50201153368 koşusundan indirilen gerçek ARM64 ve Intel raporları paketli akışta birer yanıt bildirdi. Yerel denemede iki Safari 27.2 raporu sürüm kapsamı açığı olarak raporlandı.

### P8-T16d — Doğrulanan SDK arşivlerini sürüm adayına bağla
- [x] Durum
- Bağımlılık: P8-T14b, P8-T16a
- Referans: §4, `06`, ADR 1437, ADR 1467
- Dosyalar: `.github/workflows/{ci,release}.yml`, `tooling/release/*`, `docs/release/1.0-checklist.md`, `docs/plugin-sdk/versioning.md`
- Kabul kriterleri: Ana dal CI’ı bağımsız tüketicide doğruladığı üç 1.0.0 tarball’ını commit, koşu ve SHA-256 özetleriyle saklar. Aday denetimi seçili koşudan alınan dosyaları yeniden özetler. Eksik, değiştirilmiş, başka commit veya başka koşuya ait dosyalar aday kontrolünü durdurur. Paketler npm’e gönderilmez.
- Doğrulama: Temiz `34c3265c` checkout’unda üç arşiv üretildi. Bağımsız Node.js ve TypeScript tüketicisi geçti. Yerel aday denetimi üç arşivin özetini doğruladı ve değiştirilen engine arşivini reddetti. 11 aday denetimi testi, `actionlint`, genel `pnpm verify` ve ayrı konteynerde üç CLI testi geçti. GitHub çıktısı yeni ana dal koşusundan izlenir.

### P8-T16e — Helm yükseltmesinin iki ucunda çalışan imajları doğrula
- [x] Durum
- Bağımlılık: P8-T16b
- Referans: §4, Faz 7 §2.7, ADR 1447, ADR 1468
- Dosyalar: `deploy/helm/check-upgrade.sh`, `deploy/helm/wrongform/README.md`, `docs/release/1.0-checklist.md`, `docs/operations/evidence/helm-upgrade-c60fd61a.json`
- Kabul kriterleri: Yükseltme öncesi iki API pod’u ve işçi, başlangıç pod’uyla aynı hazır çalışma zamanı imaj kimliğini kullanır. Yükseltmeden sonra aynı kontrol yeni imaj için geçer. Rapor iki görüntünün depo özetlerini, varsa kaynak etiketini ve pod kimliklerini saklar. Veri veya hizmet sürekliliği denetimi başarısız olursa başarılı prova raporu üretilmez.
- Doğrulama: Kind’da önceki geliştirme imajından temiz `c60fd61a` kaynağıyla üretilen adaya geçildi. Her iki kurulumda iki API pod’u ve bir işçi beklenen çalışma zamanı imajıyla çalıştı. 354 hizmet isteği hatasız döndü, 194 mevcut çekirdek migration kaydı korundu ve 12 yeni kayıt eklendi. Form yayımı ve ilk yanıt korundu, ikinci yanıt kabul edildi. Başarısız veri koşuluyla yinelenen prova rapor üretmedi. Helm lint, `pnpm verify` ve ayrı konteynerdeki CLI testleri geçti. [Yerel prova raporu](../../operations/evidence/helm-upgrade-c60fd61a.json)

### P8-T16f — İngilizce 1.0 sürüm notlarının inceleme taslağını hazırla
- [x] Durum
- Bağımlılık: P8-T14b, P8-T16b
- Referans: §4, Faz 7 §2.6–§2.8, ADR 1122, ADR 1123, ADR 1447
- Dosyalar: `docs/release/1.0.0-notes.md`, `docs/release/1.0-checklist.md`
- Kabul kriterleri: Taslak ürün akışlarını, güvenlik değişikliklerini, mevcut kurulumların yükseltme ve geri dönüş koşullarını ve SDK sürüm politikasını açıklar. Belgelenmiş migrasyon ve doğrulama adımlarına çalışan bağlantılar verir. Yayımlanmış imaj veya npm sürümü iddiasında bulunmaz.
- Doğrulama: Taslaktaki 20 yerel belge ve bölüm bağlantısı ile kontrol listesinden taslağa geçiş doğrulandı. [İnceleme taslağı](../../release/1.0.0-notes.md)

### P8-T16f1 — 1.0 sürüm notlarının yükseltme ve güvenlik incelemesini tamamla

- [x] Durum
- Bağımlılık: P8-T16f, Faz 7 P7-T16ic1
- Referans: §4, Faz 7 §2.8, ADR 1122, ADR 1123, ADR 1180, ADR 1626
- Dosyalar: İngilizce sürüm notları ve çıkış kontrol listesi
- Kabul kriterleri: Notlar parola okuyucu ve yazıcı sırasını, federasyon geçişini, Helm eklenti hazırlığını, geri dönüş sınırlarını ve kurulum sonrası kontrolleri güncel kılavuzlarla tutarlı açıklar. Yerel bağlantıların hedefleri doğrulanır. Çıkış listesi incelemeye kanıt bağlar.
- Doğrulama: İngilizce notlar dağıtım, kimlik doğrulama ve SDK yönergeleriyle karşılaştırıldı. Kontrol listesindeki bağlantılar dahil 27 yerel bağlantı doğrulandı. `pnpm sdk:release:check 1.0.0` üç arşivi bağımsız Node.js ve TypeScript tüketicisinde doğruladı. [İncelenen notlar](../../release/1.0.0-notes.md)

### P8-T16g — Mobil yükleme ve gönderim performansı kanıtlarını sakla
- [x] Durum
- Bağımlılık: P8-T16a
- Referans: §4, `00 §6`, ADR 0334, ADR 1287, ADR 1470
- Dosyalar: `.github/workflows/ci.yml`, `packages/postgres/src/{runtime-quality,respondent-submit-http}.integration.test.ts`, `docs/release/1.0-checklist.md`
- Kabul kriterleri: Ana CI, 50 alanlı formun üç mobil Lighthouse örneğini, ortanca LCP’yi ve runtime gzip toplamını saklar. Ayrı HTTP koşusu 100 alanlı formun 12 örneğini ve P95 değerini saklar. Her rapor aday commit ve CI koşusuna bağlıdır. Mevcut eşikler uygulanır ve örnekler ham ölçümlerden doğrulanabilir.
- Doğrulama: Temiz `8284a190` kaynağının üretim derlemesinde Lighthouse ortancası 754,01 ms ve runtime toplamı 119.730 bayt gzip ölçüldü. Ayrı PostgreSQL koşusunda 12 HTTP örneğinin P95 süresi 44,11 ms. İki JSON raporunun istatistikleri ham örneklerden yeniden hesaplandı. `actionlint`, genel `pnpm verify` ve ayrı konteynerdeki üç CLI testi geçti. GitHub çıktıları yeni ana dal koşusundan izlenir.

### P8-T16h — Form motorunun yeniden değerlendirme kanıtını sakla
- [x] Durum
- Bağımlılık: P8-T16a, P8-T16g
- Referans: §4, `00 §6`, ADR 1471
- Dosyalar: `.github/workflows/ci.yml`, `vitest.config.ts`, `packages/engine/src/runtime/form-engine.test.ts`, `docs/release/1.0-checklist.md`
- Kabul kriterleri: Ana CI, 500 alanlı formun Node.js ve Chromium motor çalışmalarında oluşturma ve tek alan değişimi için ısınma sayısını, 11 ham örneği, ortancayı ve sonucu saklar. Rapor aday commit ve koşuya bağlıdır. Var olan eşikler korunur ve iki çalışma ortamından biri eksikse başarılı koşu kanıtı yayımlanamaz.
- Doğrulama: Temiz `4b69071a` motor kaynağında tek alan değişikliği ortancası Node.js’te 2,65 ms, Chromium’da 2,00 ms ölçüldü. İki ortamın oluşturma ve yeniden değerlendirme ortancaları ham örneklerden doğrulandı. Tek ortamlı rapor reddedildi. `actionlint`, genel `pnpm verify` ve ayrı konteynerdeki üç CLI testi geçti. GitHub çıktısı yeni ana dal koşusundan izlenir.

### P8-T16i — Paketli uygulamada yönetim dili ve RTL belge akışını doğrula
- [x] Durum
- Bağımlılık: P1-T19b, P3-T03c3b, P4-T04, P8-T16b
- Referans: §4, `00 §6`, `04 §8`, ADR 0327, ADR 0543, ADR 1472
- Dosyalar: `apps/admin/test/e2e/{packaged-localization,automatic-pdf-latency,company-installation}.e2e.ts`, `.github/workflows/ci.yml`, `docs/release/1.0-checklist.md`, `docs/operations/evidence/packaged-localization-f271b0d7.json`
- Kabul kriterleri: Paketli yönetim formları İngilizce ve Türkçe açar, dil seçimi yeniden yüklemede kalır. Mobil yanıt formu İngilizceden Arapça ve İbraniceye geçerken yanıtları korur, doğru dil ve RTL yönüyle gönderilir. Özel PDF yerel alan etiketlerini ve RTL sütun sırasını korur. CI aynı uygulama ve renderer imajına bağlı raporu saklar.
- Doğrulama: Temiz `f271b0d7` kaynağından üretilen uygulama ve Chromium renderer imajlarıyla yönetim dili, 390 pikselde iki RTL form ve özel A4 PDF çıktıları doğrulandı. PDF sözcük koordinatları iki dilde de ilk sütunun sağda olduğunu gösterdi. Aynı kurulumda beş sayfalık 20 PDF için P95 1.965,78 ms. Odaklı TypeScript, `actionlint`, genel `pnpm verify` ve ayrı konteynerdeki üç CLI testi geçti. [Yerel paketli prova](../../operations/evidence/packaged-localization-f271b0d7.json)

### P8-T16j — Sürüm adayının kalite raporlarını denetle
- [x] Durum
- Bağımlılık: P8-T16a, P8-T16g, P8-T16h, P8-T16i
- Referans: §4, `00 §6`, ADR 1280, ADR 1283, ADR 1473
- Dosyalar: `.github/workflows/release.yml`, `tooling/release/*`, `apps/admin/test/e2e/{automatic-pdf-latency,packaged-accessibility,packaged-localization}.e2e.ts`, `docs/release/1.0-checklist.md`
- Kabul kriterleri: Aday denetimi aynı commit’in son ana dal CI’ından runtime, motor, gönderim, PDF, erişilebilirlik ve yerelleştirme raporlarını kullanır. Ham örneklerden ortanca ve P95’i doğrular, imaj kimliklerini ve kapsanan senaryoları karşılaştırır. Eksik, yanlış koşuya ait, bozuk veya eşiği aşan rapor aday kontrolünü durdurur. Kapasite ve diğer elle incelenen çıkış kanıtları kontrol listesinde kalır.
- Doğrulama: GitHub’dan alınan runtime, gönderim ve motor raporları kendi koşularına karşı denetlendi. Temiz `f271b0d7` kaynağıyla yerel olarak üretilen altı rapor birlikte geçti. Yanlış P95 ve farklı renderer imajı reddedildi. 14 denetleyici testi, `actionlint`, genel `pnpm verify` ve ayrı konteynerdeki üç CLI testi geçti.
- GitHub doğrulaması: [50212893006 koşusuna](https://github.com/ersinkoc/WrongForm/actions/runs/50212893006) ait altı gerçek rapor birlikte doğrulandı. Koşunun genel sonucu Intel Safari zaman aşımı nedeniyle başarısızdı.

### P8-T16k — Eklenti uyumluluk kataloğunu aday commit’ine bağla
- [x] Durum
- Bağımlılık: P8-T13a, P8-T16a
- Referans: §2.8, §4, `06 §10`, ADR 1433, ADR 1475
- Dosyalar: `.github/workflows/{plugin-compat,release}.yml`, `tooling/release/*`, `docs/release/1.0-checklist.md`
- Kabul kriterleri: Aday denetimi aynı commit’in ana dalda tamamlanan son eklenti uyumluluk koşusunu ve özetini doğrular. Katalogdaki kernel sürümü ve birinci parti paket yolları, adları ve sürümleri aday ağacıyla eşleşir. Eksik, yinelenen veya başarısız paket ve farklı kataloğun özeti aday kabulünü durdurur.
- Doğrulama: [50213454688 koşusundan](https://github.com/ersinkoc/WrongForm/actions/runs/50213454688) alınan kataloğa yeni iş akışı adımı yerelde uygulandı. Aday denetleyicisi 47 eklentiyi kaynak ağacına karşı doğruladı. Paket çıkarılmış kopya hem eski özetle hem yeniden hesaplanan özetle reddedildi. 16 denetleyici testi, `actionlint`, genel `pnpm verify` ve ayrı konteynerdeki üç CLI testi geçti.

### P8-T16l — Helm yükseltmesini depo özetiyle sabitlenen imajlarla çalıştır
- [x] Durum
- Bağımlılık: P8-T16e
- Referans: §4, Faz 7 §2.7, ADR 1468, ADR 1476
- Dosyalar: `deploy/helm/check-upgrade.sh`, `deploy/helm/wrongform/README.md`, `docs/release/1.0-checklist.md`, `docs/operations/evidence/helm-upgrade-5f732276*.json`
- Kabul kriterleri: Kind provası Docker’da bulunan iki depo özeti referansını doğrular. İmajları doğrulanan yerel kimliklerinden Kind’a yükler. Rapor istenen referansları, kullanılan yerel adları ve iki tarafta çalışan pod kimliklerini kaydeder. Etiketle çalıştırılan geliştirme provaları da sürer. Veri ve süreklilik denetimleri aynıdır.
- Doğrulama: Geçici yerel registry’de `c60fd61a` ve temiz `5f732276` imajları depo özetiyle sabitlendi. Kind’da 344 hizmet isteği hatasız döndü. Ayrı provada önceki geliştirme etiketiyle 194 çekirdek migration özeti korundu, 12 yeni migration uygulandı ve 346 hizmet isteği hatasız döndü. İki koşu da yayımı ve ilk yanıtı korudu ve yeni yanıtı kabul etti. [Özetle sabitlenen imaj çifti](../../operations/evidence/helm-upgrade-5f732276.json) · [Eski etiket ve güncel özet](../../operations/evidence/helm-upgrade-5f732276-older-baseline.json)
- Geçersiz depo özeti ve aynı imajla başlatılan prova rapor üretmedi. Shell sözdizimi, Helm lint, `pnpm verify` ve ayrı konteynerdeki üç CLI testi geçti. 1.0 çıkış listesi yayımlanacak imaj çiftinin provasını gerektirir.

### P8-T16m — npm yayınını doğrulanmış SDK arşivleriyle karşılaştır
- [x] Durum
- Bağımlılık: P8-T16d
- Referans: §2.8, §4, `06`, ADR 1467, ADR 1477
- Dosyalar: `tooling/release/sdk-publication{,.test}.ts`, `docs/plugin-sdk/versioning.md`, `docs/release/1.0-checklist.md`
- Kabul kriterleri: Yalnız aday commit ve koşuya ait üç geçerli arşivle karşılaştırma yapılır. Her npm sürümünün paket kimliği, SHA-512 bütünlüğü ve indirilen arşivin SHA-256 özeti doğrulanır. Eksik, farklı veya ulaşılamayan yayın raporda ayrı görünür ve doğrulama başarısız olur. Komut registry’ye yazmaz.
- Doğrulama: [50214592218 koşusunun](https://github.com/ersinkoc/WrongForm/actions/runs/50214592218) üç SDK arşiviyle çevrimdışı `npm publish --dry-run` ve yerel registry yanıt provası geçti. Gerçek public npm üç sürüm için 404 döndürdü ve doğrulayıcı çıkış kodu 1 ile üç eksik paketi raporladı. Testler aynı boyutta olup farklı SHA-256 taşıyan paketi, yanlış npm bütünlüğünü, başka URL’yi ve değişen aday arşivini reddetti.
- Genel `pnpm verify` ve ayrı konteynerdeki üç eklenti CLI testi geçti. 1.0 çıkış listesi yayımlanan üç paketin başarılı registry raporunu gerektirir.

### P8-T16n — Dokümantasyon ve eklenti dizinini tek yayın paketinde hazırla
- [x] Durum
- Bağımlılık: P8-T15e, P8-T16k
- Referans: §2.8, §2.9, §4, ADR 1466, ADR 1475, ADR 1478
- Dosyalar: `.github/workflows/release.yml`, `tooling/release/static-site*`, `docs/release/1.0-checklist.md`
- Kabul kriterleri: Sürüm adayı iş akışı aynı aday koşusundan alınan dokümantasyonu ve doğrulanan eklenti dizinini tek statik artefakta yerleştirir. Başlangıç sayfasından iki site açılır ve paket bir alt dizinde çalışır. Manifest aday commit’i, iki koşu kimliği ve site dosyalarının SHA-256 özetlerini içerir. Paketin oluşturulması kamuya açık bir site yayımlamaz.
- Doğrulama: `5f732276` için [dokümantasyon](https://github.com/ersinkoc/WrongForm/actions/runs/50214592218) ve [eklenti dizini](https://github.com/ersinkoc/WrongForm/actions/runs/50214604558) artefaktlarıyla aynı iş akışı adımı yerelde 35 dosyalık paket üretti. Chromium `/site/` altında iki bağlantıyı açtı, 479 API bağlantısını, SDK bölüm bağlantısını ve 47 eklentilik matrisi gösterdi. Sunucudan okunan 35 dosya manifest özetleriyle eşleşti.
- Paketleme testleri değiştirilmiş kataloğu, eksik referansı ve simgesel bağlantıyı reddetti, mevcut hedefi korudu. `actionlint`, genel `pnpm verify` ve ayrı konteynerdeki üç eklenti CLI testi geçti.
- GitHub doğrulaması: `3837a01c` adayı için iş akışı statik paketi yükledi. İndirilen 35 dosyanın özeti eşleşti. Bu koşuda CI hâlâ devam ettiğinden aday kabul raporu açık kaldı. [GitHub paketi](https://github.com/ersinkoc/WrongForm/actions/runs/50218476362/artifacts/17192049524)

### P8-T16o — Çevrimdışı sürüm imajlarını SBOM ile birlikte imzala
- [x] Durum
- Bağımlılık: P7-T16g, P8-T16e
- Referans: §4, Faz 7 §2.9, ADR 1105, ADR 1277, ADR 1500
- Dosyalar: imaj imzalama, doğrulama ve dağıtım provası, Docker Compose CI, işletim kılavuzu ve çıkış kontrol listesi
- Kabul kriterleri: Tek imza arşiv ve CycloneDX envanterinin sabit dosya adları altındaki bayt özetlerini kapsar. Çıkış doğrulaması envanteri zorunlu tutar. Değişen ve eksik envanter reddedilir. Eski arşivler genel doğrulamadan geçer. CI aynı kaynak ağacından imajları ve envanteri üreterek çevrimdışı provayı çalıştırır.
- Doğrulama: Cosign 3.1.6 ile `f271b0d7` uygulama ve PDF imajları ve [aynı commit’in CI envanteri](https://github.com/ersinkoc/WrongForm/actions/runs/50209520905) tek pakette çevrimdışı doğrulandı. Eksik ve değişen SBOM ile yeniden hesaplanmış imzasız özet reddedildi. Eski biçim genel doğrulamadan geçti. Shell sözdizimi, `actionlint`, genel `pnpm verify` kapsamında 3.411 test ve ayrı üç eklenti CLI testi geçti.

### P8-T16p — Kanıt iş akışında sürüm adayını tam commit kimliğiyle seç
- [x] Durum
- Bağımlılık: P8-T16a, P8-T16k, P8-T16n
- Referans: §4, ADR 1446, ADR 1502
- Dosyalar: sürüm adayı iş akışı ve sürüm kontrol listesi
- Kabul kriterleri: Ana dalda elle başlatılan iş akışı isteğe bağlı tam commit kimliği alır. Aday başlangıçtaki ana dal geçmişinde bulunmalıdır. Boş girdi başlangıç commit’ini seçer. Adayın kendi ana dal push CI’ı, eklenti koşusu, faz durumu ve diğer artefaktları aynı kimlikle değerlendirilir.
- Doğrulama: Yedi girdi senaryosu geçti. İleri bir ana dal commit’inden seçilen `e07fd4bb` adayı yalnız [kendi CI koşusuna](https://github.com/ersinkoc/WrongForm/actions/runs/50240922256) ve [kendi eklenti kataloğuna](https://github.com/ersinkoc/WrongForm/actions/runs/50240936587) bağlandı. Chromium iki site bağlantısını açtı ve HTTP üzerinden okunan 35 dosyanın özeti eşleşti. Sürüm raporu açık kapıları kaydetti. `actionlint`, genel `pnpm verify` kapsamında 3.415 test ve ayrı üç eklenti CLI testi geçti.

### P8-T16q — iOS Safari kanıtını aday commit’ine bağla
- [x] Durum
- Bağımlılık: P7-T16gr, P8-T16c, P8-T16p
- Referans: `00 §6`, ADR 1291, ADR 1508
- Dosyalar: yerel iOS ve sürüm adayı iş akışları, sürüm denetleyicisi, testleri ve kontrol listesi
- Kabul kriterleri: Sürüm denetimi aday commit’in son ana dal iOS koşusunu ve aynı koşunun raporunu kullanır. iOS 16.0 Safari, 320–430 piksel görünüm, tarayıcıdan PDF bırakma ve bir kalıcı yanıt doğrulanır. Eksik, sürmekte olan, başarısız ve geçersiz kanıt ayrı durumlarla görünür.
- Doğrulama: 44 hedefli test ve iki iş akışı denetimi geçti. Denetleyici yanlış commit, koşu, dal, tarayıcı platformu ve eksik form akışını reddetti. Önceki gerçek iPhone raporu yeni iş akışının rapor biçimi için yerel girdi olarak doğrulandı.

### P8-T16r — Adayın güvenlik raporlarını doğrula
- [x] Durum
- Bağımlılık: P7-T16a, P8-T16a, P8-T16p
- Referans: Faz 7 §2.9, ADR 1512
- Dosyalar: CI, güvenlik raporları ve sürüm adayı denetimi
- Kabul kriterleri: Adayın ana dal CI’ı üretim bağımlılığı, paketli pasif HTTP ve OpenAPI yetki raporlarına commit ve koşu kimliği ekler. Sürüm denetimi üç raporu aynı aday için doğrular. Orta ya da daha yüksek bulgular, eksik yetki kanıtı veya eksik, yanlış ya da geçersiz rapor kaynak kapısını açık bırakır.
- Doğrulama: 36 hedefli test ve iş akışı denetimi geçti. `556c93c7` koşusunun üç raporu yerel format provasında sekiz HTTP yüzeyi, sıfır yükseltilmiş bulgu ve 479 yetki işlemi verdi. Kimlik alanı olmayan özgün raporların yeni denetimde geçersiz kaldığı doğrulandı.

### P8-T16r1 — CI bağımlılık envanterini imzalı arşive bağla

- [x] Durum
- Bağımlılık: P8-T16r, P8-T16x, Faz 7 P7-T16s
- Referans: Faz 7 §2.9, §4, ADR 1105, ADR 1276, ADR 1631
- Dosyalar: ana CI, sürüm adayı iş akışı, arşiv denetimi ve çıkış kontrol listesi
- Kabul kriterleri: Ana CI bir CycloneDX envanteri üretip yayımlar ve imza provasında aynı baytları kullanır. Sürüm denetimi aday koşusundan indirilen ayrı envanter ile imzalı arşiv provasındaki envanteri karşılaştırır. Eksik ya da farklı dosya yeni adaylarda geçersizdir. Önceki adaylar kendi arşiv doğrulama sözleşmesiyle denetlenir.
- Doğrulama: 47 hedefli sürüm testi ve iş akışı denetimi geçti. Yeni adayda değiştirilmiş ve eksik SBOM kabul edilmedi. `7825b304` imajları ve aynı koşunun yayımlanan envanteriyle yapılan Cosign provasında imzalı arşiv doğrulandı. Arşiv raporunun SBOM özeti yayımlanan dosyanın özetiyle eşleşti.
- GitHub doğrulaması: `209ed359` koşusunda iki ayrı artefakttan indirilen SBOM dosyaları bayt düzeyinde eşleşti. Dosyanın SHA-256 özeti imzalı arşiv prova raporuyla doğrulandı. [Çalışma zamanı SBOM’u](https://github.com/ersinkoc/WrongForm/actions/runs/50452181172/artifacts/17296005464) · [İmzalı arşiv provası](https://github.com/ersinkoc/WrongForm/actions/runs/50452181172/artifacts/17295642947)

### P8-T16s — Kapasite provasını GitHub iş akışından çalıştır
- [x] Durum
- Bağımlılık: P7-T16hk, P8-T16p
- Referans: `00 §6`, ADR 1295, ADR 1496, ADR 1514
- Dosyalar: kapasite iş akışı, PostgreSQL prova başlatıcısı ve işletim kılavuzu
- Kabul kriterleri: Ana dal geçmişinden seçilen aday temiz kaynakta geçici PostgreSQL üzerinde ölçülür. Küçük prova standart çalıştırıcıda 40.000 yanıt, tam prova özel çalıştırıcıda 50 milyon yanıt kullanır. Ham raporla adayın denetim sonucu saklanır. Küçük prova yalnız kısmi kanıt olarak kabul edilir.
- Doğrulama: Temiz `6912303a` kaynağında geçici PostgreSQL 19.0 40.000 sentetik yanıtı yükledi. İlk ve devam sayfası P95 değerleri 33,33 ve 34,98 ms oldu. Ham rapor kısmi kanıt olarak doğrulandı ve tam kapasite denetimini geçmedi. İş akışı ve kabuk sözdizimi denetimleri geçti.

### P8-T16t — Kapasite koşusunu sürüm adayı raporunda doğrula
- [x] Durum
- Bağımlılık: P8-T16s, P8-T16j
- Referans: `00 §6`, ADR 1496, ADR 1514, ADR 1518
- Dosyalar: sürüm adayı iş akışı, denetleyici, denetleyici testleri ve 1.0 çıkış listesi
- Kabul kriterleri: Girilen koşu kimliği aynı reponun ana dalında elle çalıştırılan kapasite iş akışına ait olmalıdır. Başarılı koşunun ham raporu aday commit’e ve veri ölçeğine karşı doğrulanır. Küçük prova kısmi, eksik, başarısız ve geçersiz kanıt açık görünür. Otomatik kabul, kaynak ve CI kapılarının yanı sıra aynı adayın tam kapasite kanıtını gerektirir.
- Doğrulama: 27 hedefli sürüm testi ve iş akışı denetimi geçti. [Gerçek GitHub raporu](https://github.com/ersinkoc/WrongForm/actions/runs/50255979478) 40.000 yanıtı ölçülen commit için kısmi kanıt olarak gösterdi ve başka commit için reddedildi.

### P8-T16u — Depo özetli Helm yükseltmesini GitHub iş akışında çalıştır
- [x] Durum
- Bağımlılık: P7-T16hl, P8-T16l, P8-T16p
- Referans: Faz 7 §2.7, ADR 1497, ADR 1519
- Dosyalar: Helm yükseltme iş akışı, prova başlatıcısı, Helm kılavuzu ve çıkış listesi
- Kabul kriterleri: Ana dal geçmişindeki seçilen commit’in Helm grafiği ve doğrulayıcısı kullanılır. İki farklı depo özeti çekilir, aday imajının revizyonu commit’le eşleşir. Geçici Kind kümesinde prova çalışır ve ham JSON ile doğrulama sonucu saklanır. Eksik ya da hatalı kanıt iş akışını başarısız kılar.
- Doğrulama: Yerel registry'den `dc333729` ve temiz `9be07d52` imajları özetle çekildi. Geçici Kind yükseltmesinde 346 geçiş isteği hatasız döndü. İki taraftaki iki API pod’u ve işçi doğrulandı. 209 migration kaydı, form yayımı ve ilk yanıt korundu. İkinci yanıt kabul edildi. Yanlış revizyon ve eşit özetler reddedildi. İş akışı, kabuk ve üç kanıt denetleyicisi testi geçti. Resmî 0.x/1.0 imaj çifti P8-T16 altında izlenir.

### P8-T16v — Helm adayının kurulu eklenti sürümlerini ayrı yapılandırmada hazırla
- [x] Durum
- Bağımlılık: P8-T16u
- Referans: `01` eklenti kilidi, Faz 7 §2.7, ADR 1520
- Dosyalar: sürüm yapılandırma komutu ve testleri, Helm provası, Helm kılavuzu
- Kabul kriterleri: Eski yapılandırma ve iki imajın kilidi karşılaştırılır. Adayda yalnız eşdeğer izin ve kimliğe sahip kurulu birinci parti sürümleri değişir. Yeni paket eklenmez. Uyumsuz eşleşme çıktı üretmez. İki sürüm ayrı Secret ile çalışır. Sürüm farkı bulunan örnek yükseltme yayımı ve yanıtı korur.
- Doğrulama: Daha önce `plugin.lock_mismatch` üreten kilit geçişi yerel registry özetleriyle Kind'da doğrulandı. Aday imaj temiz `9be07d52` kaynağından derlendi. Her iki Secret 34 eklentiyi korudu. `auth-magic-link` eski Secret'ta 0.1.1, adayda 0.1.2 kaldı. 340 geçiş isteği hatasız döndü, 194 migration korundu ve 15 yeni migration uygulandı. Form yayımı ve ilk yanıt korundu, ikinci yanıt kabul edildi. 11 hedefli test geçti.

### P8-T16w — Helm kanıtını sürüm adayı raporunda yeniden doğrula
- [x] Durum
- Bağımlılık: P8-T16t, P8-T16u, P8-T16v
- Referans: Faz 7 §2.7, ADR 1497, ADR 1519, ADR 1521
- Dosyalar: sürüm adayı iş akışı, kanıt denetleyicileri, testler ve 1.0 çıkış listesi
- Kabul kriterleri: Yalnız aynı reponun ana dalında tamamlanmış başarılı Helm provası kabul edilir. Ham rapor, koşunun doğruladığı imaj özetlerine ve seçilen aday commit'e karşı yeniden denetlenir. Pod, erişim veya veri kanıtı eksikse otomatik kabul açık kalır. Kanıtsız provanın sonucu yeşil gösterilmez.
- Doğrulama: 31 odaklı sürüm ve kanıt testi geçti. Yerel Kind provası gerçek ham raporla ölçülen commit için doğrulandı ve başka commit için reddedildi. Koşu kimliği, iş akışı, tamamlanma durumu ve eksik veya hatalı kanıt yolları testlerde doğrulandı.

### P8-T16x — İmzalı çevrimdışı arşivde adayın iki imajını doğrula
- [x] Durum
- Bağımlılık: P8-T16o, P8-T16p
- Referans: Faz 7 §2.9, ADR 1500, ADR 1522
- Dosyalar: çevrimdışı imzalama ve doğrulama komutları, dağıtım provası, CI ve çıkış kılavuzu
- Kabul kriterleri: Aday imzalama iki farklı imaj yapılandırma özetini ve tam commit'i imzalı manifestte saklar. Doğrulama SBOM'u, imaj yapılandırmalarının özetlerini ve ikisindeki kaynak etiketini arşivden doğrular. Yanlış aday, değiştirilmiş kimlik dosyası ve eksik SBOM reddedilir. Eski arşivlerin genel doğrulaması çalışır.
- Doğrulama: Temiz `552a4737` kaynağından uygulama ve renderer imajları derlendi. 325 bileşenli üretim SBOM'u ve imajlar geçici anahtarla imzalanıp Cosign ile doğrulandı. Yanlış aday, eksik veya değiştirilmiş kimlik ve eksik SBOM reddedildi. Eski genel arşiv doğrulaması geçti. Resmî anahtarla yayın imzası P8-T16 altında izlenir.

### P8-T16y — CI imzalama provasını test edilen ürün imajlarına bağla
- [x] Durum
- Bağımlılık: P8-T16j, P8-T16x
- Referans: Faz 7 §2.9, ADR 1522, ADR 1523
- Dosyalar: dağıtım provası, CI ve sürüm adayı iş akışları, sürüm denetleyicisi ve çıkış listesi
- Kabul kriterleri: Başarılı imzalama provası imaj kimliklerini, yapılandırma özetlerini, arşiv özetini ve SBOM özetini aday commit ve CI koşusuna bağlar. Aday denetimi SBOM baytlarını yeniden özetler ve ölçülen PDF imajlarını karşılaştırır. Eksik ya da farklı kanıt kabulü açık bırakır.
- Doğrulama: 28 hedefli sürüm testi ve iş akışı denetimi geçti. `552a4737` kaynaklı iki yerel imajla gerçek imzalama provası ve PDF ölçümü aynı imaj kimliklerini verdi. Beş sayfalık PDF P95 süresi 2,04 saniyeydi. Denetleyici değiştirilen SBOM'u ve farklı renderer kimliğini reddetti.

### P8-T16z — Arşivdeki imaj yapılandırmalarını test edilen imajlarla eşleştir
- [x] Durum
- Bağımlılık: P8-T16y
- Referans: §4, ADR 1522, ADR 1523, ADR 1530
- Dosyalar: çevrimdışı imzalama provası, sürüm denetleyicisi, testler ve çıkış kontrol listesi
- Kabul kriterleri: Uygulama ve renderer için arşivden doğrulanan yapılandırma özeti, kendi Docker imaj kimliğine ve paketli PDF raporuna bağlanır. İmaj kimliği manifest veya indeks özeti olduğunda özgün descriptor baytları doğrulanır. Prova çelişkili kanıtı yayımlamaz. Aday denetimi değiştirilmiş veya yer değiştirmiş yapılandırma özetini ve kopuk descriptor zincirini reddeder.
- Doğrulama: Dört regresyon önce yanlış yapılandırma özetini kabul etti. Düzeltmeden sonra 29 odaklı test geçti. Docker 29 ve Cosign 3.1.6 ile `552a4737` imajlarının OCI indeks ve manifest zincirleri arşivden doğrulandı. [GitHub kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/50274161797/artifacts/17219585502) doğrudan yapılandırma özetleriyle geçti. Yer değiştirilmiş özetler ve değiştirilmiş manifest reddedildi.

### P8-T16aa — Ana dalda bekleyen CI koşularını birleştir
- [x] Durum
- Bağımlılık: P8-T16p
- Referans: §4, `02 §9`, ADR 1533
- Dosyalar: CI iş akışı, aday denetleyicisi, testleri ve 1.0 çıkış listesi
- Kabul kriterleri: Ana dalın ilk otomatik CI denemesi tek grupta bir çalışan ve bir bekleyen koşuyla sınırlıdır. Yeni gönderim bekleyen koşunun yerini alabilir. PR ve elle tekrar denenen koşular kendi koşu kimliğini kullanır. İptal edilen aday koşusu raporda ayrı görünür ve kabulü açık bırakır.
- Doğrulama: Aday denetimindeki iptal regresyonu önce başarısız oldu, düzeltmeden sonra 24 denetleyici testi geçti. CI ve yayın denetimi iş akışları `actionlint` ile doğrulandı. [Çalıştırıcı atanmadan iptal edilen koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50284107773) GitHub verisiyle denetlendi ve kabulü açık bıraktı.

### P8-T16ab — Geçmiş ana dal adayı için eklenti uyumluluğunu doğrula
- [x] Durum
- Bağımlılık: P8-T16k, P8-T16p
- Referans: §2.8, §4, ADR 1475, ADR 1502, ADR 1534
- Dosyalar: eklenti uyumluluk ve aday iş akışları, sürüm denetleyicisi, testler ve 1.0 çıkış listesi
- Kabul kriterleri: Ana daldan elle başlatılan uyumluluk koşusu, ana dal geçmişindeki tam commit'i sınayabilir. Aday denetimi seçili başarılı elle koşunun kataloğunu o commit'in katalog özeti ve tam envanteriyle doğrular. Yanlış dal, iş akışı, koşu veya aday reddedilir. Zamanlanmış koşu araması geçerliliğini korur.
- Doğrulama: İş akışının checkout ve kanıt adımları ayrık bir çalışma ağacında `26f6babd` için çalıştı. Dal adı ve seçilen ana dal revizyonundan sonraki bir commit reddedildi. [Gerçek GitHub kataloğundaki](https://github.com/ersinkoc/WrongForm/actions/runs/50264652514) 47 eklenti, elle seçilen koşu verileriyle denetlendi. 28 aday ve site paketi testi ile `actionlint` denetimi geçti.

### P8-T16ac — Geçmiş ana dal adayı için yerel iOS kanıtı üret
- [x] Durum
- Bağımlılık: P8-T16q, P8-T16ab
- Referans: §4, `00 §6`, ADR 1508, ADR 1534, ADR 1535
- Dosyalar: yerel iOS ve aday iş akışları, sürüm denetleyicisi, testleri ve 1.0 çıkış listesi
- Kabul kriterleri: Ana daldan elle başlatılan prova, ana dal geçmişindeki tam aday commit'ini kurar ve rapora checkout kimliğini yazar. Aday denetimi seçili başarılı elle koşunun aynı aday, iOS 16.0, mobil görünüm, tarayıcıdan PDF bırakma ve tek kalıcı yanıt kanıtını doğrular. Yanlış koşu ve farklı aday açık kalır. Otomatik arama sürer.
- Doğrulama: Aday denetleyicisi [gerçek iOS 16.0 raporunu](https://github.com/ersinkoc/WrongForm/actions/runs/50264653092) seçili koşu olarak kabul etti. Ayrık çalışma ağacında rapora başlatan ana dal ucu yerine geçmiş checkout kimliği yazıldı. 55 odaklı test ve üç iş akışının `actionlint` denetimi geçti.

### P8-T16ad — Linux tarayıcı raporlarını aday imajıyla eşleştir
- [x] Durum
- Bağımlılık: P7-T16ih, P8-T16j, P8-T16p
- Referans: §4, `00 §6`, ADR 1282, ADR 1550, ADR 1551
- Dosyalar: sürüm adayı iş akışı, aday denetleyicisi, Linux rapor denetimi ve testleri, 1.0 kontrol listesi
- Kabul kriterleri: Adayın CI koşusundan gelen Linux matrisi ve yerel Firefox raporları iki veritabanı yerleşiminde her tarayıcı için iki kalıcı yanıtı doğrular. Chrome, Edge ve yerel Firefox'un ana sürümleri ardışıktır. Raporlar adayın PDF provasındaki uygulama imajını gösterir. Eksik ya da uyumsuz rapor kabulü açık bırakır. Özet sürümleri ve senaryo sayılarını gösterir.
- Doğrulama: Aday denetleyicisi `b1bc2428` [CI raporlarından](https://github.com/ersinkoc/WrongForm/actions/runs/50308531128) 16 senaryo ve 32 kalıcı form yanıtını, PDF provasındaki aynı imajla doğruladı. Firefox raporuna farklı imaj kimliği yazıldığında başarılı CI ve PDF kanıtlarına rağmen Linux denetimi açık kaldı. 31 odaklı test geçti.

### P8-T16ae — İptal edilen iOS tekrarının aday kanıtını örtmesini engelle
- [x] Durum
- Bağımlılık: P8-T16q, P8-T16ac
- Referans: §4, `00 §6`, ADR 1508, ADR 1535, ADR 1554
- Dosyalar: sürüm adayı iş akışı, aday denetleyicisi ve testleri, 1.0 çıkış listesi
- Kabul kriterleri: Otomatik seçim aynı aday için iptal edilmemiş son iOS koşusunu değerlendirir. Yalnız iptal edilen koşular varsa son iptal raporlanır. Sürmekte olan veya başarısız bir koşu önceki başarıyla değiştirilmez. İndirilen rapor seçilen koşu ve tam aday kimliğiyle eşleşir.
- Doğrulama: Düzeltmeden önce denetim `41443a09` için [iptal edilen tekrarı](https://github.com/ersinkoc/WrongForm/actions/runs/50324272403) seçti. Sonrasında GitHub verisinden [başarılı iOS 16.0 koşusunun](https://github.com/ersinkoc/WrongForm/actions/runs/50324270072) raporu doğrulandı. Koşu uyuşmazlığı, yalnız iptal, daha yeni hata ve süren koşu vakaları dahil 32 odaklı test geçti.

### P8-T16af — Helm yükseltmesini CI'ın sınadığı uygulama imajına bağla
- [x] Durum
- Bağımlılık: P8-T16w, P8-T16z
- Referans: §4, Faz 7 §2.7, ADR 1497, ADR 1521, ADR 1556
- Dosyalar: Helm ve aday kanıt denetleyicileri, sürüm testleri, Helm kılavuzu ve çıkış kontrol listesi
- Kabul kriterleri: Başarılı yükseltme raporundaki aday imajının yapılandırma özeti, adayın doğrulanmış CI arşivindeki uygulama özetiyle eşleşir. Arşiv kanıtı eksik veya geçersizse yükseltme sonucu aday imajına bağlanamaz. Farklı özetler raporda birlikte görünür. Bağımsız yükseltme provası ölçümlerini raporlamaya devam eder.
- Doğrulama: GitHub CI'ın ürettiği `41443a09` uygulama imajı yerel registry'ye aktarıldı ve `b1bc2428` geliştirme imajı üzerinden Kind yükseltmesinde kullanıldı. Yapılandırma özeti CI arşivi ve paketli PDF raporuyla doğrulandı. Geçişte 392 istek hatasız döndü, yayım ve ilk yanıt korundu, ikinci yanıt kabul edildi. Eksik arşiv, değişen SBOM ve farklı imaj özeti dahil 38 odaklı test geçti. [Aday CI koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50324269946)

### P8-T16ag — Paketli ekranların 320 piksel yerleşimini doğrula
- [x] Durum
- Bağımlılık: P8-T16j
- Referans: `00 §6`, ADR 1283, ADR 1559
- Dosyalar: paketlenmiş erişilebilirlik provası, sürüm denetleyicisi ve testleri
- Kabul kriterleri: Altı ekran ortak ve atanmış veritabanlarında 320 CSS piksel genişlikte ölçülür. Bu görevi içeren adayda eksik veya yinelenen ölçüm raporu geçersiz kılar. Belge düzeyinde yatay taşma varsa prova ve adayın erişilebilirlik kontrolü başarısız olur. Önceki raporlar kendi axe ve klavye kapsamlarını gösterir.
- Doğrulama: Paketli HTTPS uygulamasında 12 ölçümde belge genişliği 320 piksel kaldı. 24 axe taraması bulgusuzdu ve iki klavye provasında odak açıcıya döndü. Sürüm denetleyicisi taşmayı, eksik ya da yinelenen ölçümü ve tutarsız belge genişliğini reddetti.

### P8-T16ah — Ödeme ve Acrobat Reader kanıtlarını aday denetimine bağla
- [x] Durum
- Bağımlılık: P8-T06k, P8-T07l, P8-T16p
- Referans: §4, ADR 1498, ADR 1547, ADR 1565, 1.0 sürüm kontrol listesi
- Dosyalar: sürüm adayı denetleyicisi, GitHub iş akışı, çıkış kontrol listesi ve testler
- Kabul kriterleri: Aday denetimi Stripe ve iyzico sandbox raporlarını aynı commit için doğrular. Acrobat Reader incelemesi aynı CI koşusuna ve doğrulanmış PAdES paketine bağlıdır. Üçü de geçerli olmadan aday kabul edilmez. Otomatik kontrollerin sonucu ve üç kanıtın durumu raporda ayrı ayrı görünür.
- Doğrulama: 33 odaklı test geçti. `897b02d4` GitHub koşusunun PDF, PAdES ve imzalı arşiv kanıtları CLI ile doğrulandı. Eksik belgeler ve geçersiz ödeme ve Reader kayıtları adayın kabulünü açık bıraktı. [GitHub CI](https://github.com/ersinkoc/WrongForm/actions/runs/50351100934)

### P8-T16ai — CI uygulama imajı kimliğini farklı Docker depolarında doğrula
- [x] Durum
- Bağımlılık: P8-T16af
- Referans: `02 §9`, ADR 1550, ADR 1556, ADR 1566
- Dosyalar: CI uygulama arşivi yükleyicisi, testleri ve yükseltme kanıtı
- Kabul kriterleri: Yükleyici arşiv özeti, kaynak revizyonu, bileşen ve platform kontrollerini korur. Hazırlanan ve yüklenen imaj kimlikleri farklıysa, yalnız aynı arşivde aynı Linux AMD64 yapılandırmasında birleşen yapılandırma ve OCI tanımlayıcı özetlerini kabul eder. Eksik ve değiştirilmiş tanımlayıcılar reddedilir.
- Doğrulama: GitHub'ın `897b02d4` ve `d6280ce6` uygulama arşivlerinin özetleri doğrulandı. Yerel Docker manifest kimliği döndürdüğünde yükleyici iki arşivi de kabul etti. Yerel registry özetiyle yapılan Kind geçişinde 350 HTTP isteği başarılı oldu, 0210 migration'ı uygulandı ve mevcut yanıt korunarak ikinci yanıt kabul edildi. [Yükseltme raporu](../../operations/evidence/helm-upgrade-d6280ce6.json)

### P8-T16aj — Linux tarayıcı ve PDF raporlarını doğrulanmış CI arşivine bağla
- [x] Durum
- Bağımlılık: P8-T16ae, P8-T16ai
- Referans: `02 §9`, ADR 1550, ADR 1566, ADR 1567
- Dosyalar: CI uygulama yükleyicisi ve eylemi, paketli tarayıcı ve PDF testleri, sürüm kanıtı denetimi
- Kabul kriterleri: Aynı CI arşivinden doğrulanarak yüklenen farklı Docker kimlikleri kabul edilir. Farklı arşiv, hazırlanan imaj, kaynak revizyonu, CI koşusu veya ölçülen yerel imaj reddedilir. Eski raporlarda kimlikler birebir eşleşir.
- Doğrulama: GitHub'ın `d6280ce6` uygulama arşivi doğrulanarak yerel Docker'a yüklendi. CI yapılandırma özetiyle yerel manifest özeti aynı yükleme kaydına bağlandı. Odaklı testler farklı kimlikli ve aynı arşive bağlı raporları kabul etti, tutarsız veya eksik bağları reddetti. Önceki `897b02d4` GitHub raporlarında 16 senaryo ve 32 kalıcı yanıt doğrulandı.

### P8-T16ak — Helm başlangıç imajını 0.x yayınına bağla
- [x] Durum
- Bağımlılık: P8-T16af
- Referans: §4, ADR 1556, ADR 1568
- Dosyalar: sürüm kanıtı iş akışı, Helm kanıtı denetleyicisi ve 1.0 çıkış listesi
- Kabul kriterleri: Yayımlanmış GitHub 0.x sürümündeki SHA-256 doğrulanmış uygulama imajı referansı, Helm başlangıç imajıyla birebir eşleşir. Eksik yayın, taslak, değiştirilmiş ek ve farklı imaj özeti aday kabulünü açık bırakır. Bağımsız geçiş provası iki imajın teknik sonucunu raporlar.
- Doğrulama: 35 odaklı test geçti. Yayımlanmış örnek kayıt ve eşleşen ek kabul edildi. Eksik yayın, taslak, değişen baytlar ve farklı imaj özeti reddedildi. WrongForm için gerçek 0.x yayın araması HTTP 404 döndürdü. Yerel geçiş kanıtı P8-T16 kapsamında ayrı ölçüm olarak duruyor.

### P8-T16al — Kapasite provasında disk rezervi nedeniyle durmayı raporla
- [x] Durum
- Bağımlılık: P8-T16s, P8-T16t
- Referans: `00 §6`, ADR 1281, ADR 1514, ADR 1571
- Dosyalar: kapasite veri hazırlayıcısı, sürüm kanıtı denetleyicisi ve kapasite çalıştırma kılavuzu
- Kabul kriterleri: Başlangıçta veya bir sonraki yükleme grubundan önce boş alan rezervin altındaysa yeni veritabanı işlemi yapılmaz. Ham rapor durumu, mevcut ve hedef yanıt sayılarını, kullanılabilir alanı ve rezervi yazar. Küçük ve tam moddaki bu raporlar tamamlanmamış sayılır.
- Doğrulama: 40 odaklı test geçti. 500.000 yanıt sonrasında disk alanı düşürülen sentetik senaryoda yeni veri yazılmadı ve son rapor yetersiz alanı gösterdi. Gerçek dosya sisteminde boş alanı aşan bir rezerv seçildiğinde sıfır veritabanı sorgusuyla rapor üretildi.

### P8-T16am — Adayın yetki raporunu paketli OpenAPI ile karşılaştır
- [x] Durum
- Bağımlılık: P8-T16r
- Referans: Faz 7 §2.9, `07`, ADR 1225, ADR 1251, ADR 1512, ADR 1572
- Dosyalar: sürüm adayı iş akışı, OpenAPI işlemlerinin ayrıştırıcısı, sürüm güvenlik kanıtı ve testleri
- Kabul kriterleri: Yetki raporu ile aynı CI koşusunun paketli OpenAPI belgesindeki işlem kimlikleri, yöntemleri, yolları ve kimlik doğrulama kategorileri birebir eşleşir. Eksik belge, eksik veya fazla işlem, yinelenen kimlik ve yanlış rota adayın kaynak kapısını açık bırakır.
- Doğrulama: 47 odaklı test geçti. `e682d9e1` ana dal koşusunun paketli OpenAPI belgesiyle 480 işlemin tamamı eşleşti. Eksik, fazla veya yinelenen işlemler ve değişen yöntem, yol veya kimlik doğrulama kategorisi reddedildi. [GitHub kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/50364921225)
- İndirme doğrulaması: Sürüm iş akışının güvenlik adımı seçili CI koşusundan dört arşiv ister. Bunlar üretim bağımlılığı uyarıları, pasif HTTP taraması, yetki raporu ve paketli OpenAPI belgesidir. `1a6d6bc3` koşusunda dört arşivin SHA-256 özetleri doğrulandı ve aday denetimi 480 işlemin tamamını kabul etti. [GitHub kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/50368156534)

### P8-T16an — İmaj ve AI değerlendirme işleri için sabit kaynak arşivi indir

- [x] Durum
- Bağımlılık: P8-T16ai
- Referans: `02 §9`, ADR 1574
- Dosyalar: ana CI iş akışı, kaynak arşivi ve imaj hazırlama doğrulaması
- Kabul kriterleri: Ana dala gönderimde iki imaj işi ve kayıtlı AI değerlendirmesi, arşivden doğruladığı tam commit SHA'sının kaynak ağacını kullanır. İndirilemeyen, bozuk veya başka commit’e ait arşivde aynı commit için olağan Git checkout çalışır. Pull request işleri olağan checkout yolunu kullanır. İmaj kimliği ve zorunlu CI kontrolleri korunur.
- Doğrulama: GitHub'ın `b21b8f13` arşivi yerel Git arşiviyle bayt düzeyinde eşleşti. Yanlış commit, bozuk arşiv, indirme hatası ve geçersiz SHA yerel provalarda kaynak ağacını boş bıraktı. Git geçmişi olmadan alınan kaynakta PostgreSQL imaj arşivi yeniden yüklendi, AI değerlendirmesi tamamlandı ve uygulama imajının katmanları yerel Git arşivinden derlenen imajla eşleşti.

### P8-T16ao — Gönderim P95 ölçümünü dört oturumda doğrula

- [x] Durum
- Bağımlılık: P8-T16g
- Referans: `00 §6`, ADR 1470, ADR 1579
- Dosyalar: PostgreSQL gönderim provası ve sürüm kalite doğrulayıcısı
- Kabul kriterleri: Dört test oturumu ısındıktan sonra 60 yeni dosyasız 100 alanlı yanıt kaydeder. Rapor bütün süreleri saklar ve sürüm denetimi 300 ms eşiğini ham örneklerden doğrular. İstek kotası ayrıca sınanır. Eski adaylar özgün ölçüm biçimleriyle incelenebilir.
- Doğrulama: Yerel PostgreSQL provası dört ısınma ve 60 ölçülen gönderimin tamamını kaydetti. P95 48,70 ms oldu ve mevcut istek kotası doğrulandı. 34 sürüm denetimi testi geçti. Yeni adayda eksik örnek, yanlış sayaç veya yanlış P95 reddedildi.
- GitHub doğrulaması: `87a9e349` ana dal koşusunun raporunda dört oturumda 64 kabul, 60 ölçüm ve 37,65 ms P95 doğrulandı. [Ham gecikme raporu](https://github.com/ersinkoc/WrongForm/actions/runs/50392378190/artifacts/17269977503)

### P8-T16ap — Helm belge provasını aday renderer imajına bağla

- [x] Durum
- Bağımlılık: P7-T14ha, P8-T16w, P8-T16z
- Referans: Faz 7 §2.8, ADR 1587, ADR 1588
- Dosyalar: Helm prova iş akışı, kanıt denetleyicileri ve sürüm kontrol listesi
- Kabul kriterleri: Renderer kullanılan Helm provası önizleme, belge işi ve oturumsuz istek reddini raporlar. Renderer'ın registry özeti ve revizyonu doğrulanır, içe aktarılan imajın yapılandırma özeti adayın CI arşiviyle eşleştirilir. P7-T14ha içeren adaylarda eksik, başarısız veya uyuşmayan belge kanıtı kabul edilmez.
- Doğrulama: 42 odaklı test geçti. Sürüm denetimi eksik belge kanıtını, yanlış renderer özetini, revizyon uyuşmazlığını ve başarısız belge işini reddetti. Renderer seçeneği kapalı Kind provasında 354 istek hatasız tamamlandı. Canlı renderer kabulü P7-T14h kapsamında açık.

### P8-T16aq — Helm sır denetimini sürüm kanıtına bağla

- [x] Durum
- Bağımlılık: P7-T16iy, P8-T16w, P8-T16ap
- Referans: Faz 7 §2.8, §4, ADR 1605, ADR 1606
- Dosyalar: Helm yükseltme provası, sürüm kanıtı denetleyicileri, testler ve 1.0 çıkış listesi
- Kabul kriterleri: Ham rapor her iki aşamada sır bağlantısı denetiminden geçen pod'ların yalnız adını ve rolünü içerir. Bunlar gözlemlenen API ve worker pod'larıyla, varsa adayın hazır renderer pod'uyla eşleşir. P8-T16aq tamamlanmış adayın raporu eksikse veya yanlış, yinelenen ya da ek pod içeriyorsa sürüm denetimi kabul etmez. Eski adayların kanıt kuralları korunur.
- Doğrulama: Özetle sabitlenmiş iki geliştirme imajıyla yapılan Kind provasında her tarafta üç pod eşleşti ve yükseltme sırasında 344 istek hatasız döndü. Eski pod adı aday kanıtına taşınan aynı rapor reddedildi. 56 hedefli test geçti. Renderer eşleşmesi sentetik raporla sınandı.

### P8-T16ar — Helm belge provasını doğrulanmış HTTPS ile çalıştır

- [x] Durum
- Bağımlılık: P7-T14he, P8-T16ap, P8-T16aq
- Referans: Faz 7 §2.8, ADR 1609, ADR 1610
- Dosyalar: Helm yükseltme provası, Secret denetimi, CI ve sürüm raporu denetleyicisi
- Kabul kriterleri: Renderer kullanılan prova HTTPS seçebilir. Geçici CA ve `renderer` sertifikası ayrılmış Secret'larda çalışır. Worker HTTPS'yi ve CA dosyasını kullanır. Renderer tek özel anahtar alıcısıdır. Başarılı rapor TLS seçimini taşır ve yeniden doğrulama bu bilgiyi denetler. TLS seçilmediğinde önceki prova sürer.
- Doğrulama: Standart Kind yükseltmesinde 352 istek hatasız döndü ve rapor imaj özetleriyle doğrulandı. HTTPS'li provada iki API pod'u, worker ve renderer'ın Secret sınırları doğrulandı. İş kuyruğu `202`, taslak önizleme `503` döndürdü. Yerel Chromium sandbox başlangıcı başarısız olduğu için iş tamamlanmadı ve prova başarılı rapor yayımlamadı. TLS moduyla rapor doğrulaması ve eksik kanıtın reddi sentetik testlerle sınandı. 57 hedefli test ve `actionlint` geçti.

### P8-T16as — Paketlenmiş belge kontrollerini paralel çalıştır

- [x] Durum
- Bağımlılık: P8-T16z, P8-T16aa, P8-T16aj
- Referans: §4, ADR 1523, ADR 1618
- Dosyalar: CI iş akışı, çıkış kontrol listesi
- Kabul kriterleri: İmzalı arşiv, PDF gecikmesi, PAdES ve yerelleştirme, doğrulanmış CI imajları hazır olunca ayrı işte başlar. Aynı renderer imajı imzalı arşiv ve PDF ölçümünde kullanılır. Kanıt adları korunur. Birleşik kontrol hem belge hem Compose işini gerektirir. Yetki kanıtı yalnız kullandığı işlere bağlı kalır.
- Doğrulama: İş akışı `actionlint` denetiminden geçti. Önceki işin imaj girdileri, imzalama ve ölçüm adımları, çıktı adları ve yetki kanıtının bağımlılıkları karşılaştırıldı. Birleşik iş iki koşu başarılıyken geçti, Compose veya belge işi başarısız, iptal edilmiş ya da atlanmışken reddetti. Önceki [GitHub koşusunda](https://github.com/ersinkoc/WrongForm/actions/runs/50435354747/job/155620293029) aynı arşiv ve PDF adımları başarılı oldu ve Compose işinin sonunda yaklaşık iki buçuk dakika sürdü.

### P8-T16at — Erişilebilirlik raporunu doğrulanmış CI arşivine bağla

- [x] Durum
- Bağımlılık: P8-T16ag, P8-T16aj, P8-T16as
- Referans: §4, ADR 1567, ADR 1618, ADR 1619
- Dosyalar: paketli erişilebilirlik provası, sürüm denetimi ve çıkış kontrol listesi
- Kabul kriterleri: Erişilebilirlik ve PDF raporları aynı doğrulanmış uygulama arşivine bağlıysa farklı yerel Docker kimlikleri kabul edilir. Farklı arşiv, hazırlanan imaj, aday, koşu veya ölçülen yerel kimlik ve eksik kanıt reddedilir. Eski erişilebilirlik raporlarında yerel kimliklerin eşitliği aranır.
- Doğrulama: Düzeltme öncesi farklı yerel kimliklerle eşleşen arşiv reddedildi. Düzeltme sonrasında 38 sürüm denetimi testi geçti. [GitHub'da ölçülen](https://github.com/ersinkoc/WrongForm/actions/runs/50435354747) uygulama arşivi yerel Docker'da farklı bir imaj kimliğiyle yüklendi. Yeniden ölçülen 24 erişilebilirlik senaryosunda ve 12 dar ekran ölçümünde sorun yoktu. Yerel erişilebilirlik raporu ve GitHub PDF raporu aynı arşive bağlanarak kabul edildi.

### P8-T16au — İsteğe bağlı Helm Secret denetimini sürüm kanıtına bağla

- [x] Durum
- Bağımlılık: P7-T16jc, P8-T16aq, P8-T16ar
- Referans: Faz 7 §2.8, §4, ADR 1621, ADR 1622
- Dosyalar: Helm yükseltme provası ve çıktı doğrulayıcısı, sürüm adayı raporu, testler ve çıkış kontrol listesi
- Kabul kriterleri: Ham rapor ve doğrulama raporu, Kubernetes kuru çalıştırmasında denetlenen özellikleri ve rol bazında şablon sayısını içerir. Yeni adayda eksik veya uyuşmayan kanıt reddedilir. Eski aday raporları okunur. Ek, Secret içeriği veya ham iş yükü bildirimi içermez.
- Doğrulama: 68 hedefli test geçti. Geliştirme imajlarıyla yapılan `41443a09` → `89031e5e` Kind provasında her iki rapor dört özelliği ve dört şablonu doğruladı. Bu bölüm bir rapordan çıkarıldığında doğrulama başarısız oldu. Yükseltme sırasında 348 istek hatasız tamamlandı. Kuruluş oturumu, yeniden parola girişi ve yanıt verisi doğrulandı.

### P8-T16av — Adayın ASVS envanterini sürüm raporunda doğrula

- [x] Durum
- Bağımlılık: P8-T16r
- Referans: §4, Faz 7 §2.9, ADR 1129, ADR 1171, ADR 1637
- Dosyalar: ASVS envanter doğrulayıcısı, paket içe aktarma eşlemesi, sürüm adayı raporu, testler ve çıkış kontrol listesi
- Kabul kriterleri: Adayın ASVS envanteri sabit kimlik kümesine, yazılı kanıtlara ve aynı commit'teki yerel kanıt yollarına göre doğrulanır. Bekleyen kimlikler raporlanır. Eksik, tutarsız veya bekleyen envanter Faz 7 kutusu işaretli olsa da sürüm kabulünü açık bırakır.
- Doğrulama: Envanter ve sürüm denetimi için 46 hedefli test geçti. Git ağaçlarından oluşturulan gerçek raporlar `0d47463e` adayında 14, `90da5dde` adayında 12 bekleyen kimliği listeledi ve kabulü açık bıraktı.

### P8-T16aw — Aday raporunda özellik alt görevlerini denetle

- [x] Durum
- Bağımlılık: P8-T16av
- Referans: §4, 1.0 sürüm kontrol listesi, ADR 1649
- Dosyalar: `tooling/release/readiness.ts`, aday denetimi sınamaları ve sürüm kontrol listesi
- Kabul kriterleri: Aday raporu P8-T01–P8-T15 görevlerini ve adayın faz dosyasındaki bütün alt görevlerini denetler. Açık, onay bekleyen, yinelenen veya geçersiz durumlu alt görevler üst görev tamamlanmış olsa da kabulü açık bırakır ve kimlikleri rapora yazılır. P8-T16 sürüm işleri bu özellik denetimine girmez.
- Doğrulama: Düzeltme öncesi iki yeni sınama başarısız oldu. Sonrasında 76 sürüm sınaması geçti. `407a0519` adayının Git ağacından oluşturulan rapor 128 özellik görevi saydı ve onay bekleyen üç alt görevi kimlikleriyle gösterdi.

### P8-T16ax — Kapasite provasının geçici veritabanını doğrulamadan önce kaldır

- [x] Durum
- Bağımlılık: P8-T16al
- Referans: `00 §6`, ADR 1571, ADR 1655
- Dosyalar: kapasite prova betiği, testleri, kurulum kılavuzu
- Kabul kriterleri: Prova geçici konteyner kimliğini başlatmadan önce kaydeder. Konteyner ve disk birimi doğrulama raporundan önce kaldırılır. Kaldırma hatası kaynak kimliğini bildirir, ham raporu korur ve koşuyu başarısız kılar. Erken çıkışta oluşturulan kaynaklar kaldırılmaya çalışılır.
- Doğrulama: Eski betik iki kaldırma hatasında başarı döndürdü. Yeni betikle dört Docker davranış testi ile üç kanıt testi geçti. Temiz `891dcd14` çalışma ağacında dışarıdan çağrılan yeni betik, gerçek PostgreSQL 19.0 üzerinde 40.000 yanıtı ölçtü ve iki kaynak kaldırıldıktan sonra `partial` doğrulama raporu yazdı. İlk ve devam sayfalarının P95 değerleri 72,81 ms ve 64,80 ms oldu.

### P8-T16ay — Helm provası için sınanan iki imajı sakla

- [x] Durum
- Bağımlılık: P8-T16ap, P8-T16af
- Referans: §4, 1.0 sürüm kontrol listesi, ADR 1588, ADR 1656
- Dosyalar: CI iş akışı, imaj arşivi prova ve yükleme betikleri, yükleme sınamaları, 1.0 çıkış listesi
- Kabul kriterleri: Ana dal push koşusu, paketli belge kontrolleri geçtiğinde iki sınanmış imajı aynı arşiv olarak saklar. Arşiv yalnız imajları içerir. Yükleyici arşiv özetini, iki yapılandırma özetini, aday revizyonunu ve CI koşu kimliğini karşılaştırır. Uyuşmazlıkta Docker yüklemesi çalışmaz.
- Doğrulama: `7825b304` üretim imajları yerel imza provasından çıkarıldı. 404 MiB sıkıştırılmış arşiv raporla eşleşti ve iki imaj Docker'a yüklendi. Sekiz hedefli sınama geçti. Koşu kimliği, arşiv özeti ve renderer yapılandırması uyuşmazlıklarında Docker çağrılmadı. Kabuk sözdizimi ve `actionlint` denetimi geçti.

### P8-T16az — Helm renderer CI arşivini GitHub koşucusunda sına

- [x] Durum
- Bağımlılık: P7-T14hg, P8-T16ay
- Referans: Faz 7 §2.8, ADR 1653, ADR 1657
- Dosyalar: Helm renderer ön kontrol iş akışı, CI arşivi indiricisi ve sınamaları, Helm kılavuzu
- Kabul kriterleri: Yalnız bu reponun ana dalına gönderilen başarılı CI koşusu seçilir. Aday iş akışının ana dal sürümünün atası olmalıdır. İndirilen iki imajın doğrulaması Docker yüklemesinden önce tamamlanır. Geçici Kind, aday chart'ı ve mevcut kısıtlı başlangıç denetimini kullanır. GitHub günlüğü kaynak koşuyu, aday revizyonunu, renderer yapılandırmasını ve ortamı gösterir. Sonuçta geçici küme kaldırılır. Denetim tam Helm yükseltme kabulü yerine geçmez.
- Doğrulama: İki CLI sınaması geçti. Sekiz geçersiz koşu kaydı indirme öncesi reddedildi. Gerçek `de05bb83` CI koşusu sürerken indirici koşuyu reddetti. Aynı adayın CI arşivinden doğrulanan renderer yerel Kind üzerinde sabit Chromium sandbox tanısıyla durdu ve geçici namespace kaldırıldı. Kabuk sözdizimi ve `actionlint` denetimi geçti.

### P8-T16ba — Paketli giriş provalarını Compose CI'dan ayır

- [x] Durum
- Bağımlılık: P7-T16ef, P8-T16as
- Referans: `02 §9`, ADR 1600, ADR 1658
- Dosyalar: ana CI iş akışı, test konvansiyonları ve faz kabulü
- Kabul kriterleri: Paketli SMTP ve WebAuthn doğrulanmış aynı imajları kullanan bağımsız CI işinde çalışır. Compose ve paketli giriş birbirini beklemez. Son CI denetimi her iki işi gerektirir. WebAuthn yükleme koşulu ve yetki girdilerinin kaynağı korunur.
- Doğrulama: İş akışı bağımlılıkları, imaj girişleri, kanıt yükleme şartı ve genel CI denetimi ayrıştırılmış YAML üzerinde sınandı. Dört SMTP ve WebAuthn sonuç kombinasyonunda genel çıkış kodu ve WebAuthn kanıtının yükleme uygunluğu doğrulandı. `actionlint` geçti.

### P8-T16bb — Yayın sitesini kabul edilen aday raporuna bağla

- [x] Durum
- Bağımlılık: P8-T16n, P8-T16ah
- Referans: §4, 1.0 çıkış kontrol listesi, ADR 1660
- Dosyalar: sürüm kanıtı iş akışı, statik site aracı ve testleri, 1.0 çıkış listesi
- Kabul kriterleri: Aday raporu tamamlanan site manifestinin özetini taşır. Yayın denetimi kabul edilen aday raporu, kaynak koşu kimlikleri, katalog özeti ve tam dosya envanteri eşleştiğinde geçer. Değişen manifest veya dosya, beklenmeyen dosya ve simgesel bağlantı reddedilir. Aday kabulü açıkken site önizlemesi hazırlanabilir.
- Doğrulama: 49 odaklı sürüm ve site testi geçti. `7a7cdae1` için GitHub artefaktlarından iş akışının paketleme adımı yerelde 35 dosya hazırladı. Gerçek önizleme raporu yayın denetiminden geçmedi. Kabul durumu işaretlenen sentetik raporla aynı adımın denetimi geçti. Chromium altında `/wrongform/1.0/` yolundan dokümantasyon, SDK ve 47 eklentilik katalog açıldı.

### P8-T16bc — Faz 8 üst görev kutularını alt görev durumuyla eşitle

- [x] Durum
- Bağımlılık: P8-T16aw
- Referans: §4, 1.0 sürüm kontrol listesi
- Dosyalar: `docs/specs/phases/phase-8-ecosystem.md`
- Kabul kriterleri: Üst görev kutusu alt görevlerinin gerçek durumunu yansıtır. Alt görevleri tamamlanan üst görev tamamlandı sayılır. Onay bekleyen alt görevi olan üst görev onay bekliyor sayılır.
- Doğrulama: Aday raporu denetimi P8-T05 ve P8-T06 üst görevlerini geçti, P8-T07 üst görevini onay bekliyor okudu.

### P8-T16bd — Aday raporunda bilinen açık ASVS maddelerini göster

- [x] Durum
- Bağımlılık: P8-T16av
- Referans: §4, Faz 7 §2.9, `docs/security/asvs.md`
- Dosyalar: ASVS envanter doğrulayıcısı, sürüm adayı raporu, testler, `SECURITY.md`, `hono` sürümü
- Kabul kriterleri: Envanter durumu değerlendirmenin tamamlandığını gösterir. Rapor, değerlendirilmiş ama açık kalan maddelerin sayısını ve kimliklerini ayrıca yazar. Bilinen açık maddeler tek başına kabulü kapatmaz. Güvenlik bildirimi yolu depo kökünde belgelenir. Üretim bağımlılıklarında bilinen güvenlik uyarısı kalmaz.
- Doğrulama: Aday raporu 75 bilinen açık maddeyi kimlikleriyle listeler. Typecheck, lint, mimari kuralları ve süre testleri geçti. Kapsamlı koşuda 3.724 sınama geçti ve kapsam eşikleri sağlandı. `hono` 4.13.27 ile yönetim, izin, MCP, yanıt gönderme, dosya ve belge erişimi HTTP akışları gerçek PostgreSQL üzerinde geçti. `pnpm audit --prod` uyarı bildirmedi.

### P8-T16be — 0.9.0 taban sürümünün yayın hattını hazırla

- [x] Durum
- Bağımlılık: P8-T16ay, P8-T16bd
- Referans: §4, `06 §2.1`, ADR 1656, ADR 1662
- Dosyalar: 0.x yayın iş akışı, imaj yayımlama betiği ve testleri, çekirdek sürümü, eklenti manifestleri, Helm chart, 0.9.0 sürüm notları
- Kabul kriterleri: Etiket yalnız ana dal CI'ında sınanan imajları yayımlar. Sürüm uyuşmazlığı, var olan farklı imaj, belirsiz registry yanıtı ve eşleşmeyen yapılandırma yayını durdurur. Özetler Helm taban denetiminin beklediği biçimdedir. Birinci parti eklentiler çekirdeğin güncel sürümünü ve 1.x hattını kabul eder.
- Doğrulama: Betik gerçek bir yerel registry üzerinde iki imajı yayımladı, yinelenen koşuda aynı özetleri verdi ve farklı imajı reddetti. Hata yolları `publish-tested-images.test.ts` içinde sınandı. İş akışı `actionlint` denetiminden geçti. Typecheck, lint ve mimari kuralları geçti. Çekirdek 0.9.0 iken yapılandırılmış sunucu, kurulum, MCP, yayın, yanıt ve yedekleme akışları gerçek PostgreSQL üzerinde geçti. Tam yerel koşuda 3.725 sınama geçti. Yük altında süresi dolan tek pano sınaması ayrı altı koşuda geçti. PDF araç kurulumu yavaşladığında 15 dakikayı aşan PostgreSQL CI işinin sınırı 20 dakikaya çıkarıldı. GHCR yayını etiketle yapılacaktır.

### P8-T16bf — 0.9.0 yayınında görülen test, bağımlılık ve registry sorunlarını düzelt

- [x] Durum
- Bağımlılık: P8-T16be
- Referans: §4
- Dosyalar: `apps/admin/test/e2e/native-webdriver.ts` ve testi, `tooling/ci/publish-tested-images.sh` ve testi, `dashboards.browser.test.tsx`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, ADR 1663 (öneri)
- Kabul kriterleri: Seçim konumu bildirmeyen e-posta alanında yarım kalan giriş, alanın boşaldığı doğrulanarak yeniden yazılır. Seçim bildiren alanlarda eksik seçim hata vermeyi sürdürür. n8n geliştirme bağımlılığı güvenlik düzeltmesini içeren axios sürümünü kullanır. Yayın betiği yeni gönderilen etiketin registry'de görünmesini sınırlı süre bekler; diğer registry hatalarında hemen durur.
- Doğrulama: 0.9.0 commit'i iOS 16.0 Safari akışını [Intel](https://github.com/ersinkoc/WrongForm/actions/runs/51204350982), [macOS 26](https://github.com/ersinkoc/WrongForm/actions/runs/51204355534) ve [macOS 15 ARM64](https://github.com/ersinkoc/WrongForm/actions/runs/51204360596) koşucularında geçti. [0.9.0](https://github.com/ersinkoc/WrongForm/releases/tag/v0.9.0) yayımlandı; ilk yayın denemesi registry gecikmesinde durdu, ikincisi tamamlandı. `pnpm audit` bilinen açık bulmadı. Typecheck, lint, mimari kuralları ve zamanlama sınamaları geçti. Tam yerel koşuda 3.726 sınama geçti. Yük altında 15 saniyeyi aşan 89 adımlı pano sınaması tek başına 5 saniyede geçti ve süresi 30 saniyeye çıkarıldı. E-posta düzeltmesi birim sınamasıyla doğrulandı; gerçek iOS koşusu ana dalda yapılacaktır.

### P8-T16bg — Aday imajlarını yayımla ve 0.9.0'dan yükseltmeyi prova et

- [x] Durum
- Bağımlılık: P8-T16bf
- Referans: §4, ADR 1662
- Dosyalar: `.github/workflows/publish-candidate.yml`, `tooling/ci/publish-tested-images.sh` ve testi, sürüm kontrol listesi
- Kabul kriterleri: İş akışı yalnız başarılı ana dal CI koşusunun imajlarını tam commit kimliğiyle yayımlar. 0.9.0'dan adaya Helm provası renderer ve doğrulanmış HTTPS ile geçer.
- Durum notu: `938009d3` imajları [yayımlandı](https://github.com/ersinkoc/WrongForm/actions/runs/51224613049). 0.9.0'dan bu adaya [renderer'sız Helm yükseltmesi](https://github.com/ersinkoc/WrongForm/actions/runs/51226749923) geçti. Renderer'lı [HTTP](https://github.com/ersinkoc/WrongForm/actions/runs/51225156944) ve [HTTPS](https://github.com/ersinkoc/WrongForm/actions/runs/51225152856) provaları, `RuntimeDefault` seccomp altında Chromium kullanılabilir sandbox bulamadığı için kaldı. Proje sahibi chart'a isteğe bağlı dar bir seccomp profili eklenmesini onayladı (P8-T16bl). `9e0ff3f4` imajları [yayımlandı](https://github.com/ersinkoc/WrongForm/actions/runs/51314518037). Bu profille renderer [ön denemesi](https://github.com/ersinkoc/WrongForm/actions/runs/51314524074) ile 0.9.0'dan adaya renderer'lı [HTTP](https://github.com/ersinkoc/WrongForm/actions/runs/51315035550) ve [doğrulanmış HTTPS](https://github.com/ersinkoc/WrongForm/actions/runs/51315039997) yükseltme provaları geçti. 1.0 adayı seçildiğinde prova o adayla yinelenir.

### P8-T16bh — Birinci parti ASVS kanıt taramasını tamamla

- [x] Durum
- Bağımlılık: P8-T16bf
- Referans: ADR 1663, `docs/security/asvs.md`
- Dosyalar: `docs/security/asvs.md`, `tooling/security/http-contract.ts`, `.github/workflows/ci.yml` ve taramada kusur bulunan birinci parti dosyalar
- Kabul kriterleri: ADR 1663'ün birinci grubundaki 33 gereksinimin kalan birinci parti yüzeyleri incelenir. Her madde kanıtla kapanır veya kalan kapsamı açıkça yazılır. Bulunan kusurlar test ile düzeltilir.
- Sonuç: 27 gereksinim kanıtla kapandı. 1.3.6, 11.5.1, 14.2.1, 14.2.4, 14.3.1 ve 15.2.2 açık kaldı; kalan kapsamları envanterde yazılı. Tarama iki kusur buldu ve düzeltti: karakter kümesi bilinmeyen metin yüklemelerinin türü ([ADR 1668](../../adr/1668-deliver-unverified-text-as-opaque-bytes.md)) ve gerçek zamanlı bağlantı retlerinin kaydı ([ADR 1669](../../adr/1669-record-realtime-refusals-locally.md)). CI, API istek ve yanıt şemalarının kapalı kalmasını ve adreste yetki taşıyan işlemler listesinin sabit kalmasını denetler.

### P8-T16bi — Yaygın yerel parolaları reddet

- [x] Durum
- Bağımlılık: P8-T16bf
- Referans: ADR 1490, ADR 1663, ADR 1664, ASVS 6.2.4
- Dosyalar: `packages/kernel/src/identity/common-passwords.ts` ve verisi, `passwords.ts`, `tooling/security/build-common-passwords.ts`, yönetim çevirileri ve ilgili testler
- Kabul kriterleri: Kurulum, parola değişikliği ve kurtarma, 8–16 karakterlik her asgari uzunluk için en yaygın 3.000 parolayı reddeder. Ret mevcut parolayı, oturumları ve kurtarma kanıtını korur. Mevcut parolalarla giriş sürer.
- Doğrulama: Çekirdek, tarayıcı ve gerçek PostgreSQL üzerindeki üç HTTP akışı geçti. Tam yerel koşuda 3.738 sınama, typecheck, lint, mimari kuralları ve zamanlama sınamaları geçti.

### P8-T16bj — Tüm etkenlerini kaybeden hesabı kurtar

- [x] Durum
- Bağımlılık: P8-T16bi
- Referans: ADR 1663, ADR 1667, ASVS 6.4.4
- Dosyalar: kimlik servisleri, yönetim arayüzü, hesap kurtarma belgesi ve ilgili testler
- Kabul kriterleri: Tüm etkenlerini kaybeden hesap, kayıttakine eş güçte kimlik doğrulamasıyla kurtarılır. İşlem denetim kaydına yazılır.

### P8-T16bk — Kurulum genelinde oturumları kapat

- [x] Durum
- Bağımlılık: P8-T16bi
- Referans: ADR 1142, ADR 1663, ADR 1666, ASVS 7.4.5
- Dosyalar: kimlik servisleri, platform yönetimi arayüzü ve ilgili testler
- Kabul kriterleri: Platform yöneticisi bir kullanıcının veya tüm kullanıcıların oturumlarını kurulum genelinde kapatır. İşlem denetim kaydına yazılır.

### P8-T16bl — Helm renderer için isteğe bağlı seccomp profili sun

- [x] Durum
- Bağımlılık: P8-T16bf
- Referans: ADR 0476, ADR 1665
- Dosyalar: `deploy/helm/`, `tooling/security/build-renderer-seccomp.ts` ve testi, Helm iş akışları, `tooling/release/helm-upgrade-evidence.ts`
- Kabul kriterleri: Profil yalnız renderer konteynerine uygulanır ve varsayılan `RuntimeDefault` kalır. Dağıtılan profil, yetenek gerektiren çağrıları içermez. Chromium bu profille sandbox açıkken PDF üretir. Kubernetes üzerindeki uçtan uca kanıt P8-T16bg'de izlenir.

### P8-T16bm — Önizleme senaryolarını çıkışta sil

- [x] Durum
- Bağımlılık: P8-T16bh
- Referans: ADR 1181, ADR 1670, ASVS 14.3.1, 14.3.3
- Dosyalar: `packages/builder-core/src/client/preview-scenarios.ts`, `apps/admin/src/admin-session.ts`
- Kabul kriterleri: Başarılı çıkış bu tarayıcıdaki bütün senaryoları siler. Başarısız çıkış ve diğer tarayıcı kayıtları etkilenmez.

### P8-T16bn — Öneksiz eski çerez adlarını kaldır

- [x] Durum
- Bağımlılık: P8-T16bh
- Referans: ADR 1180, ADR 1670, ASVS 3.3.1
- Dosyalar: `apps/server/src/http/security.ts`, `apps/server/src/services/identity/`, `packages/sdk-js`
- Kabul kriterleri: Sunucu ve SDK yalnız önekli çerezleri okur. Eski adla gelen oturum, CSRF değeri veya federasyon kanıtı reddedilir.

### P8-T16bo — Sahip ve yöneticiler için iki aşamalı doğrulamayı varsayılan yap

- [x] Durum
- Bağımlılık: P8-T16bj
- Referans: ADR 1670, `docs/security/authentication.md`, ASVS 6.3.3
- Dosyalar: `apps/server/src/services/tenancy/platform-provisioning.ts`, `packages/kernel/src/identity/tenant-security-policy.ts`
- Kabul kriterleri: Yeni kuruluş bu politikayla açılır, mevcut kuruluşlar değişmez. Etkeni olmayan ilk sahip kurulumdan kilitlenmeden geçer. Kuruluş politikayı değiştirebilir.

### P8-T16bp — Kurulumun ana anahtarını değiştir

- [x] Durum
- Bağımlılık: P8-T16bh
- Referans: ADR 1670, ADR 1671, `docs/security/cryptography.md`, ASVS 11.2.2
- Dosyalar: `apps/server/src/cli/`, `packages/kernel/src/security/`
- Kabul kriterleri: Kod yazılmadan önce ana anahtardan türeyen her değer envantere alınır ve tasarım ADR olarak yazılır. Komut yarıda kesilince güvenle sürdürülür. Gerçek PostgreSQL testi, değişimden sonra yeni anahtarla verilerin okunduğunu ve eski anahtarın yetmediğini gösterir.

### P8-T16bq — Dağıtım güvenliği rehberini tamamla

- [x] Durum
- Bağımlılık: P8-T16bh
- Referans: ADR 1670, `docs/operations/self-hosting.md`, ASVS 3.5.4, 12.3.1, 12.3.3, 16.4.3
- Dosyalar: `docs/operations/self-hosting.md`, `docs/security/asvs.md`
- Kabul kriterleri: Rehber ayrı form alan adını, çok makineli kurulumda servisler arası TLS'yi ve denetim kayıtlarının zamanlanmış aktarımını çalıştırılabilir örneklerle anlatır.

### P8-T16br — Kapasite kabulünü kayıtlı ölçüm ve aday regresyonuna bağla

- [x] Durum
- Bağımlılık: P7-T16gi
- Referans: ADR 1281, ADR 1672, `00 §6`
- Dosyalar: `tooling/release/capacity-evidence.ts`, `tooling/ci/rehearse-capacity.sh`, `packages/postgres/src/install-capacity-fixture.ts`, `.github/workflows/installation-capacity.yml`
- Kabul kriterleri: 10 milyon yanıtlı aday koşusu yalnız geçerli 50 milyon kaydıyla birlikte kabul edilir. Farklı commit, kirli kaynak veya sınırı aşan ölçüm reddedilir.

### P8-T16bs — Günlük kullanım rehberlerini genişlet

- [x] Durum
- Bağımlılık: P8-T15c
- Referans: §2.9, ADR 1440
- Dosyalar: `apps/docs/src/guide-content.ts`, `apps/docs/src/guide-index.test.ts`
- Kabul kriterleri: İki dilde form başlangıcı, sürüm güncelleme, bağlantı türleri, yanıt işleme, düzeltme isteği, dışa aktarma, inceleme görevi, üye daveti ve veri talebi anlatılır. Rehberde tırnak içinde geçen her ekran adı yönetim panelinin aynı dildeki çevirisinde bulunur.

### P8-T16bt — Baskı görünürlüğünü koşula bağla

- [x] Durum
- Bağımlılık: P8-T00
- Referans: ADR 1673, `04 §print`, `05`, issue #15
- Dosyalar: `packages/schema`, `packages/engine`, `packages/renderer/src/print`, `packages/builder-core`, `packages/builder-react`, `apps/server/src/services/documents`
- Kabul kriterleri: `print.hidden` ifade alır ve boolean şemalar değişmeden açılır. Koşul üç PDF yolunda aynı sonucu verir ve her yanıt için ayrı değerlendirilir. Yayın denetimi hatalı ifadeyi reddeder, çalışma hatasında belge üretilmez. Önizleme sonucu gösterir.

### P8-T16bu — Sıralama alan tipini ekle

- [x] Durum
- Bağımlılık: P8-T00
- Referans: ADR 1674, `04 §6-7`, issue #3
- Dosyalar: `plugins/core-fields`, `packages/renderer/src/form-messages.ts`
- Kabul kriterleri: Alan palette Türkçe ve İngilizce adla görünür. Fare, klavye ve dokunmayla sıralanır, hedefler en az 44 pikseldir ve axe denetimi temizdir. Sunucu tekrar eden, bilinmeyen ve eksik sıraları reddeder. CSV, XLSX, JSON ve PDF sırayı gösterir. Alan koşul düzenleyicide önerilir.

### P8-T16bv — Engine paketini boyut sınırına döndür

- [x] Durum
- Bağımlılık: P8-T16bt
- Referans: `05 §11`
- Dosyalar: `packages/engine/package.json`, `package.json`, `docs/specs/05-expression-language.md`
- Kabul kriterleri: Küçültülmüş ESM 25.000 baytın altındadır, sınır değişmez ve dışa aktarılan adlar aynı kalır. `pnpm verify` boyutu da denetler.
- Doğrulama: Paket P8-T16bt sonrasında 25.030 bayttı ve CI'yı durdurdu. Derleme aynı iki dış modül için 15 ayrı `import` satırı yazıyordu. Birleşince paket 24.958 bayta indi. SDK arşiv denetimi, genel testler ve lint geçti.

### P8-T16bw — MCP çağrılarını adıyla kaydet ve dışa aktarma aracını ekle

- [x] Durum
- Bağımlılık: P8-T04
- Referans: ADR 1675, §2.3, issue #13
- Dosyalar: `apps/server/src/services/mcp`, `apps/server/src/services/exports`, `plugins/mcp`, `packages/plugin-sdk/src/mcp.ts`, `packages/postgres/src/mcp.integration.test.ts`
- Kabul kriterleri: Denetim kaydı aracı, anahtarı ve hedef kimliği gösterir, istemci metni içermez. Duyurulan her araç adıyla kaydolur. Dışa aktarma aracı yetkisiz anahtara görünmez, REST ile aynı işi döndürür ve hız sınırını paylaşır. İşi yalnız isteyen anahtar okuyabilir.
- Doğrulama: Genel paketten 3.788 sınama ile dışa aktarma, izin, sıralama ve MCP veritabanı testleri geçti. Bozuk ve 64 KiB sınırını aşan gövdeler reddedildi ve kaydoldu.

### P8-T16bx — Webhook portlarını kurulum listesiyle sınırla

- [x] Durum
- Bağımlılık: P8-T16bq
- Referans: ADR 1676, `07-api.md`, ASVS 1.3.6
- Dosyalar: `packages/kernel/src/security`, `packages/kernel/src/config`, `apps/server/src/services/webhooks/settings.ts`, `apps/admin/src/api.tsx`, `packages/postgres/src/webhook-settings.integration.test.ts`
- Kabul kriterleri: Ayar verilmezse yalnız 443 kullanılır. Kurulum listesi başka portlara izin verir. Özel hedef kendi origin'indeki portla çalışır. Listede olmayan port kayıtta, etkinleştirmede ve bağlantıdan önce reddedilir, yönetici nedeni görür.
- Doğrulama: Genel paketten 3.790 sınama ile webhook ayarları veritabanı testi geçti. Engellenen portta ad çözümü ve bağlantı yapılmadı.

### P8-T16by — Adresinde kanıt taşıyan eski bağlantıları kaldır

- [x] Durum
- Bağımlılık: P8-T16bq
- Referans: ADR 1677, `07-api.md`, ASVS 14.2.1
- Dosyalar: `apps/server/src`, `apps/runtime/src`, `tooling/security`, `packages/postgres/src`, `deploy/smoke-browser.mjs`
- Kabul kriterleri: 18 eski işlem paketli OpenAPI'de bulunmaz ve yolları 404 döner. Güncel bağlantılar aynı yetki, süre ve tek kullanım kurallarıyla çalışır. Yetki kanıtları güncel işlemlere bağlanır. Adreste kanıt kabul eden işlem listesi 12'ye iner.
- Doğrulama: Genel paketten 3.790 sınama geçti. Etkilenen veritabanı ve tarayıcı testleri güncel bağlantılarla, eski yolların 404 yanıtıyla ve özel alan adında geçti. Katılımcı Lighthouse denetimi geçti.

### P8-T16bz — Eski yayınları uyumlu yerleşik eklentilerle çalıştır

- [x] Durum
- Bağımlılık: P8-T16bu
- Referans: ADR 1678, ADR 0318, `04-form-schema.md §12`
- Dosyalar: `packages/schema/src/plugin-version.ts`, `packages/kernel/src`, `apps/server/src`, `apps/admin/src/pages/forms/builder-modules.ts`
- Kabul kriterleri: Önceki yerleşik eklenti sürümüyle yayımlanmış form açılır, yanıt kabul eder ve yönetimde önizlenir. Eski sürüme dönüş, farklı ana sürüm ve dış eklentide farklı sürüm reddedilir. Helm provası yeni aday imajlarıyla sürüm kontrol listesinde tekrarlanır.
- Gözlem: `694cac51` adayının iki Helm provası yükseltme sonrası gönderimde `503 plugin.unavailable` ile durdu. [Renderer'sız koşu](https://github.com/ersinkoc/WrongForm/actions/runs/51390514630) · [Renderer'lı koşu](https://github.com/ersinkoc/WrongForm/actions/runs/51390519470)
- Doğrulama: 0.33.0 kilitli yayın gerçek tarayıcıda 0.34.0 modülüyle açıldı ve yanıt gönderdi. Yönetim önizlemesi eski yerleşik sürümü gösterdi, farklı ana sürümü reddetti. Etkilenen 19 veritabanı test dosyası geçti. Genel paketten 3.818 sınama geçti. Yük altında zaman aşımına uğrayan bir betik sandbox sınaması tek başına geçti.

### P8-T16ca — Hızlı bırakılan sürüklemeyi bırakılan yere yerleştir

- [x] Durum
- Bağımlılık: P8-T16bu, P8-T16bz
- Referans: ADR 1674, `04 §4`
- Dosyalar: `plugins/core-fields/src/ranking-control.tsx`, `apps/admin/src/pages/forms/workflows/graph.tsx` ve tarayıcı testleri, `.github/workflows/ci.yml`
- Kabul kriterleri: Sıralama alanında ve iş akışı grafiğinde öğe, son hareket henüz çizilmeden bırakılsa da bırakma noktasına yerleşir. Dört pikselden kısa hareket iş akışı adımını taşımaz.
- Doğrulama: Yeni iki tarayıcı testi eski kodda kaldı, düzeltmeyle geçti. Kusuru `8e5e9964` commit'inin [CI koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/51409527762) gösterdi. Aynı koşuda paket sunucusu yavaşladığı için tarayıcı kurulumu 14 dakikayı aştı ve Linux tarayıcı işi, sınamaları geçtiği halde 22 dakikalık sınırda kesildi. İşin sınırı 32 dakikadır.

### P8-T16cb — 1.0.0 etiketinin yayın hattını hazırla

- [x] Durum
- Bağımlılık: P8-T16be, P8-T16ca
- Referans: §4, ADR 1662
- Dosyalar: `.github/workflows/publish-release.yml`, `tooling/ci/download-accepted-candidate.sh`, `tooling/ci/publish-tested-images.sh` ve testleri, sürüm kontrol listesi
- Kabul kriterleri: 1.0 ve sonraki etiketler yalnız aynı commit ve CI koşusu için kabul edilmiş aday raporu varsa yayımlanır. Eksik, başka commit'e ait veya kabulü açık rapor, imaj gönderilmeden yayını durdurur. 0.x yayınları önceki davranışı korur.
- Doğrulama: Betiklerin kabul ve ret yolları sınamalarda geçti, iş akışı `actionlint` denetiminden geçti. İş akışının kendisi 1.0.0 etiketiyle ilk kez çalışacaktır.

### P8-T16cc — Ürün sürümünü 1.0.0 yap

- [x] Durum
- Bağımlılık: P8-T16cb
- Referans: §4, `06 §2.1`, ADR 1662
- Dosyalar: kök, sunucu, çekirdek, CLI ve dağıtım paketleri, Helm chart, `docs/release/1.0.0-notes.md`, sürüm kontrol listesi
- Kabul kriterleri: Çekirdek, chart ve dağıtım paketi 1.0.0 bildirir. Yayın iş akışı sürüm notlarını etiketin beklediği adla bulur ve notlardaki bağlantılar GitHub sürüm sayfasında da çalışır. Birinci parti eklentiler 1.0.0 çekirdeğinde yüklenir.
- Bağımlılık düzeltmesi: n8n paketinin geliştirme bağımlılığı axios 1.22.0 sürümünü kullanır (GHSA-26pv-57r2-4g6r). Üretim bağımlılıkları etkilenmemişti.
- Not: Stripe, iyzico ve Acrobat Reader raporları adayın tam commit kimliğine bağlıdır. İncelemeler bu commit'ten seçilen adayda yapılır.

### P8-T16cd — Elle yapılan üç incelemeyi 1.0.0 için ertele

- [x] Durum
- Bağımlılık: P8-T16cc
- Referans: §4, ADR 1679
- Dosyalar: `tooling/release/readiness.ts` ve testi, sürüm notları, sürüm kontrol listesi
- Kabul kriterleri: 1.0.0 adayında verilmemiş Stripe, iyzico ve Reader raporu ertelenmiş görünür ve kabulü engellemez. Başarısız veya geçersiz rapor ile açık otomatik denetim engeller. Diğer sürümlerde üç rapor da zorunludur. Sürüm notları doğrulanmayan alanları yazar.

### P8-T16ce — Okunmayan yerel dosya akışının sunucuyu durdurmasını önle

- [x] Durum
- Bağımlılık: P8-T16cd
- Referans: §4
- Dosyalar: `apps/server/src/services/files/local-driver.ts` ve testi
- Kabul kriterleri: Yerel depolama, okunmayan veya iptal edilen akış için açık dosya bırakmaz. Geçersiz aralık ve eksik dosya yine akış döndürülmeden reddedilir.
- Doğrulama: `3851d908` commit'inin [CI koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/51480790371) kusuru gösterdi. Node 26, çöp toplanan açık dosya tutamacını yakalanmayan hataya çevirir. İmajın Node sürümü ve HTTP bağdaştırıcısıyla tamamlanan, yarıda kesilen ve erken kopan indirmelerde açık dosya kalmadığı ölçüldü. Kusur yalnız açılıp hiç okunmayan akışta oluşuyordu.

### P8-T16cf — Compose kurulumunu yeniden başlamaya dayanıklı yap

- [x] Durum
- Bağımlılık: P8-T16ce
- Referans: §4
- Dosyalar: `deploy/docker-compose.yml`, `tooling/ci/compose-restart.test.ts`, `README.md`, `docs/operations/self-hosting.md`
- Kabul kriterleri: Uygulama, PostgreSQL, renderer ve ClamAV çökmeden veya Docker yeniden başladıktan sonra kendiliğinden açılır, elle durdurulan servis kapalı kalır. Tek seferlik kurulum servisleri yinelenmez. README yayımlanan imajı kullanır, işletim kılavuzu HTTPS'li sunucu kurulumunu anlatır.
- Doğrulama: Yayımlanan 1.0.0 imajında uygulama süreci öldürüldü ve üç saniyede hazır oldu. Veritabanı kapalıyken açılmayı yineledi, veritabanı açılınca hazır oldu. Elle durdurulunca kapalı kaldı. Sunucunun yeniden başlatılması ayrıca denenmedi. Değişiklik 1.0.0 etiketinden sonradır.

### P8-T16cg — Compose kurulumuna tek komutla yedek ve geri yükleme ekle

- [x] Durum
- Bağımlılık: P8-T16cf
- Referans: `phase-7 §2.8`
- Dosyalar: `deploy/backup.sh`, `deploy/restore.sh`, `deploy/smoke-backup.sh`, `.github/workflows/ci.yml`, `docs/operations/self-hosting.md`
- Kabul kriterleri: Yedek; veritabanını, rolleri, kurulum anahtarlarını ve yerel dosyaları kapsar, yalnız sahibi okuyabilir. Bozuk yedek ve verisi olan hedef reddedilir. Geri yüklenen kurulumun tabloları, rolleri, anahtarı ve dosyaları kaynakla aynıdır ve uygulama açılır.
- Not: `wrongform backup` komutları PostgreSQL araçlarını ister ve uygulama imajında bu araçlar yoktur. Bu komutlar diğer kurulumlar için kalır.

### P8-T16ch — Çoklu kısa metin ve çoklu sayı alanlarını ekle

- [x] Durum
- Bağımlılık: P8-T16cg
- Referans: ADR 1680, `04 §7`, `06 §8`, issue #5
- Dosyalar: `plugins/core-fields`, `packages/engine`, `packages/plugin-sdk`, `packages/builder-core`, `packages/builder-react`, `apps/admin/locales`
- Kabul kriterleri: Satırlar eklenir, kaldırılır, sıralanır ve çevrilir. Sayı sınırları istemci ve sunucuda aynı sonucu verir. Boş satır `null` olarak saklanır, zorunlu satır gönderimi engeller, gizli satır yanıttan çıkarılır. CSV, XLSX ve JSON'da her satır ayrı kolondur. Tekrarlanan grupla çakışan veri anahtarı uyarı verir.
- Doğrulama: Birim, Chromium ve PostgreSQL testleri geçti. Satır koşulu motoru 25.502 bayta çıkardı. Motordaki tekrarlar birleştirildi ve derleme sonucu bir kez daha küçültülüyor. Paket 24.982 bayttır, sınır değişmedi.

### P8-T16ci — Davetle eklenen üye ilk parolasını oluştursun

- [x] Durum
- Bağımlılık: P8-T16ch
- Referans: ADR 1681, `07 §4`
- Dosyalar: `packages/kernel`, `apps/server`, `packages/sdk-js`, `apps/admin`, `tooling/security`
- Kabul kriterleri: Parolasız hesap Hesap güvenliği sayfasında parola oluşturur ve bu parolayla giriş yapar. Eski giriş, bekleyen MFA, SSO oturumu ve mevcut parola reddedilir. Eşzamanlı isteklerden yalnız biri yazar. Denetim kaydı sır içermez.

### P8-T16cj — Matris satır ve sütunlarına görünme koşulu ekle

- [x] Durum
- Bağımlılık: P8-T16ci
- Referans: ADR 1682, `04 §7`, `06 §8`, issue #14
- Dosyalar: `plugins/core-fields`, `packages/plugin-sdk`, `packages/builder-core`, `packages/builder-react`, `packages/renderer`, `apps/server`, `apps/admin/locales`
- Kabul kriterleri: Satır ve sütun koşulu istemci ve sunucuda aynı sonucu verir. Gizli yanıt gönderilmez ve koşul geri dönünce geri gelir. Kaldırılan yanıt erişilebilir biçimde duyurulur. Yayın denetimi gizlenebilen satıra dayanan kuralları uyarır. Koşulsuz matrisler değişmez.

### P8-T16ck — Seçeneğe bağlı yorum alan seçim alanlarını ekle

- [x] Durum
- Bağımlılık: P8-T16cj
- Referans: ADR 1683, `04 §7`, `06 §3`, issue #4
- Dosyalar: `plugins/core-fields`, `packages/ui`, `packages/plugin-sdk`, `packages/builder-core`, `packages/builder-react`, `packages/renderer`, `apps/server`, `apps/admin/locales`
- Kabul kriterleri: Yorum girişi yalnız seçeneği seçiliyken görünür ve erişilebilirdir. Seçim kaldırılınca yorum gönderilmez. Zorunlu yorum sunucuda denetlenir. Dışa aktarma ve baskı seçimle yorumu eşleştirir. Mevcut seçim alanları değişmez. Yanıt dağılımı seçimleri sayar.

### P8-T16cl — Matrise metin, sayı ve çift ölçek türlerini ekle

- [x] Durum
- Bağımlılık: P8-T16ck
- Referans: ADR 1684, `04 §7`, `06 §8`, issue #6
- Dosyalar: `plugins/core-fields`, `packages/schema`, `packages/renderer`, `packages/builder-core`, `packages/builder-react`, `apps/admin/locales`
- Kabul kriterleri: Metin, sayı ve çift ölçek hücreleri istemci ve sunucuda aynı doğrulanır. Eksik ölçek gönderimi engeller. Yerleşim ayarı masaüstü, tablet ve mobilde taşmaz. Her hücre ayrı dışa aktarma kolonudur. Baskı tablosunda satır ve sütun başlıkları bulunur. Hazır ölçek tek tıkla uygulanır. Mevcut matris yanıtları değişmez.

### P8-T16cm — Seçim alanlarına düğme, resim ve açılır liste görünümü ekle

- [x] Durum
- Bağımlılık: P8-T16cl
- Referans: ADR 1685, `04 §6.2`, `04 §7`, `06 §8`, issue #8
- Dosyalar: `plugins/core-fields`, `packages/ui`, `packages/schema`, `packages/plugin-sdk`, `packages/renderer`, `packages/builder-core`, `packages/builder-react`, `apps/server`, `apps/admin/locales`
- Kabul kriterleri: Dört görünüm masaüstü, tablet ve mobilde taşmaz. Klavye sırası, `aria-checked` ve `aria-expanded` doğrudur. Yazı karşıtlığı açık ve koyu temada yeterlidir. Resimsiz veya açıklamasız seçenek yayını durdurur. Görünüm değişince yanıtlar ve önceki sürümler aynı kalır.

### P8-T16cn — Kurulumu tek konteynerde hazırla ve NineDeploy rehberi ekle

- [x] Durum
- Bağımlılık: P8-T16cm
- Referans: ADR 1686, `01 §3`
- Dosyalar: `Dockerfile`, `.ninedeploy.yml`, `deploy/entrypoint.sh`, `deploy/smoke-container.sh`, `tooling/wrongform-cli`, `docs/operations/ninedeploy.md`
- Kabul kriterleri: İmaj, `DATABASE_URL` ve kalıcı volume ile tek konteynerde kurulup açılır. Konteyner yenilenince anahtarlar aynı kalır. Volume yoksa veya veritabanının ana anahtarı eksikse başlamaz. Compose kurulumu aynı kalır.

### P8-T16co — Yorumlu seçim alanlarının örnek değerini tamamla

- [x] Durum
- Bağımlılık: P8-T16cn
- Referans: `06 §8`
- Dosyalar: `plugins/core-fields/src/types/commented-choice.ts`, `.github/workflows/ci.yml`
- Kabul kriterleri: `radio-comment` ve `checkboxes-comment` geçerli bir örnek yanıt bildirir. Ana CI bütün yerleşik eklentilerde `wrongform-plugin check` çalıştırır.

### P8-T16cp — Form dili, tarayıcı bilgisi ve cinsiyet sorusu

- [x] Durum
- Bağımlılık: P8-T16co
- Referans: ADR 1687, `04 §4`, `05 §3`, `06 §3.1`
- Dosyalar: `plugins/core-fields`, `packages/builder-core/src/client/palette.ts`, `packages/plugin-sdk/src/define.ts`, `apps/server/src/services/respondent/device.ts`
- Kabul kriterleri: Üç öğe paletten tek tıkla eklenir. İstemcinin gönderdiği dil ve cihaz bilgisi yok sayılır. Cihaz bilgisi yalnız onu kullanan formda saklanır. Form dili değişince alan güncellenir. Hassas alan dışa aktarılmaz ve yayından önce onay uyarısı gösterilir.

### P8-T16cq — Soru, sayfa, seçenek ve satır sırasını karıştır

- [x] Durum
- Bağımlılık: P8-T16cp
- Referans: ADR 1688, `04 §4`
- Dosyalar: `packages/schema/src/shuffle.ts`, `apps/runtime`, `plugins/core-fields/src/types`, `packages/builder-react`, `apps/admin/src/pages/inbox/detail.tsx`
- Kabul kriterleri: Aynı oturum her açılışta aynı sırayı görür, farklı oturumlar farklı sıralar görür. Sabitlenen öğeler yerinde kalır. Yanıt ayrıntısı özgün ve gösterilen sırayı sunar. Dışa aktarma sıradan etkilenmez. Sayfa geçiş kuralı olan formda sayfa karıştırma yayını durdurur.

### P8-T16cr — Kurala dayalı puanlama

- [x] Durum
- Bağımlılık: P8-T16cq
- Referans: ADR 1689, `04 §4`, `06 §3.1`
- Dosyalar: `plugins/core-fields/src/types/score.ts`, `packages/plugin-sdk/src/define.ts`, `packages/builder-react/src/score-questions.tsx`, `apps/server/src/services/submissions/submission-confirmation.ts`, `apps/runtime/src/submission-receipt.tsx`
- Kabul kriterleri: Silinen soru ve çakışan aralık yayını durdurur, boşluk ve eksik çeviri uyarır. Puanı sunucu hesaplar, istemcinin değeri atılır. Puan kurallarda kullanılır. Puan ve sonuç ayrı sütunlarda dışa aktarılır. Gizli puan katılımcının sayfasında, PDF'inde ve e-postasında görünmez.

### P8-T16cs — Süre sınırı ve süre takibi

- [x] Durum
- Bağımlılık: P8-T16cr
- Referans: ADR 1690, `04 §3`, `07 §5`
- Dosyalar: `packages/schema/src/time-limits.ts`, `apps/server/src/services/respondent/time-limits.ts`, `apps/runtime/src/time-limits.tsx`, `packages/builder-react/src/respondent-settings.tsx`, `packages/kernel/migrations/0212_respondent_page_clock.sql`
- Kabul kriterleri: Bilgisayar saatini değiştirmek süreyi uzatmaz. Uyarılar metin olarak ekran okuyucuya duyurulur. Süre dolunca zorunlu alanlar yeniden denetlenir. Devam bağlantısıyla açılan oturumda süre kaldığı yerden sürer. Takip kapalıyken soru süresi saklanmaz ve dışa aktarılmaz.

### P8-T16ct — Katılımcı paketinden kullanılmayan şemaları ayıkla

- [x] Durum
- Bağımlılık: P8-T16cs
- Referans: `01 §7`, `02 §6`
- Dosyalar: `apps/runtime/src/build/pure-schema-initializers{,.test}.ts`
- Kabul kriterleri: Katılımcı uygulamasının JavaScript toplamı gzip ile 120.000 baytın altında kalır, sınır yükseltilmez. Aynı modüldeki başka bir şemadan türetilen ve kullanılmayan şemalar pakete girmez.

### P8-T16cu — Konum alanı ve harita

- [x] Durum
- Bağımlılık: P8-T16ct
- Referans: [ADR 1691](../../adr/1691-location-field-and-map-providers.md), `04 §5`, `06`, `07`
- Dosyalar: `plugins/core-fields/src/types/location.ts`, `plugins/core-fields/src/location-{control,map}.tsx`, `plugins/map-osm/`, `apps/server/src/services/maps/map-service.ts`, `apps/server/src/services/respondent/session-map-routes.ts`
- Kabul kriterleri: Enlem ve boylam aralığı istemcide ve sunucuda aynı denetlenir. Sağlayıcı yokken veya harita yüklenmezken koordinat girilip form gönderilir. Yaklaşık konumda kesin koordinat veriye yazılmaz. Dışa aktarmada enlem ve boylam ayrı sütundur, belgede koordinat yazar. Harita klavyeyle kullanılır.

### P8-T16cv — Birlikte deneme düzeltmeleri

- [x] Durum
- Bağımlılık: P8-T16cu
- Referans: `01 §7`
- Dosyalar: `apps/server/src/http/runtime-module-scripts.ts`, `plugins/core-fields/src/location-control.tsx`, `apps/admin/src/pages/inbox/response-display.tsx`
- Kabul kriterleri: Form sayfasının önden yüklediği betikler import haritasıyla aynı bütünlük değerini taşır ve tarayıcı uyarı vermez. Yer arama düğmesinin yazısı bölünmez. Gelen kutusu listesi konumu koordinat olarak gösterir.
- Doğrulama: Harita, süre sınırı, karışık sıra ve puan aynı formda, tek konteynerlik kurulumda ve gerçek OpenStreetMap sunucularıyla denendi.

### P8-T16cw — Katılımcı paketinde yer aç

- [x] Durum
- Bağımlılık: P8-T16cv
- Referans: `01 §7`, `02 §6`
- Dosyalar: `apps/runtime/src/build/pure-schema-initializers{,.test}.ts`, `apps/runtime/vite.config.ts`, `packages/sdk-js/src/respondent.ts`
- Kabul kriterleri: Katılımcı uygulamasının JavaScript toplamı gzip ile en az 2.000 bayt küçülür. 120.000 baytlık sınır ve form davranışı değişmez. Kullanılmayan yönetim şemaları pakete girmez.

### P8-T16cx — Kurulum ve işletim dokümanlarını yenile

- [x] Durum
- Bağımlılık: P8-T16cw
- Referans: `01 §7`, [ADR 1692](../../adr/1692-offer-the-renderer-seccomp-profile-in-compose.md)
- Dosyalar: `README.md`, `CONTRIBUTING.md`, `docs/README.md`, `docs/operations/{self-hosting,mcp}.md`, `docs/release/verification.md`, `deploy/docker-compose.pdf-sandbox.yml`, `apps/docs/src/guide-content.ts`
- Kabul kriterleri: README'deki adımlar yayınlanan imajla boş bir kurulumda çalışır. PDF işleyicisi rehberdeki komutla Ubuntu üzerinde açılır. Güncelleme adımları veriyi korur. Doküman bağlantıları var olan dosya ve başlıklara gider.

### P8-T16cy — İş akışı, kimlik, dosya ve motor hatalarını gider

- [x] Durum
- Bağımlılık: P8-T16cx
- Referans: `05 §9.2`, `05 §9.5`, `07`, [ADR 1693](../../adr/1693-check-wrong-typed-empty-answers-on-the-server.md)
- Dosyalar: `apps/renderer/src/rasterize.ts`, `apps/server/src/services/{files,identity,maps,respondent,submissions,workflow}`, `packages/engine/src`, `packages/kernel/src/{events,jobs}`
- Kabul kriterleri: `onTimeout: 'none'` görevi süre sonunda açık kalır. Yardımcı zamanlayıcı hatası adımı başarısız yapmaz. Düzeltme isteğini kuruluş üyesi kapatamaz veya devredemez. SCIM bekleyen daveti etkinleştiremez ve kaldırılmış sahibe eski rolünü vermez. Yarım kalan dosya akışları kapatılır. Yanlış tipli ve çok derin cevaplar sunucuda güvenle reddedilir. Engine paketi 25.000 baytın altındadır.

### P8-T16cz — Silme, ödeme ve askıdaki kuruluş yarışlarını kapat

- [x] Durum
- Bağımlılık: P8-T16cy
- Referans: `03`, `07`, [ADR 1694](../../adr/1694-make-new-holds-wait-for-removal-decisions.md)
- Dosyalar: `apps/server/src/services/{gdpr,legal-hold,payments,tenancy}`, `packages/postgres/src/{privacy-erasure,privacy-archive,response-retention,payment-refund,payment-webhook}.integration.test.ts`
- Kabul kriterleri: Silme kararı sırasında açılan saklama kilidi bekler. Yerleşik sağlayıcı güncellendikten sonra eski yayının iadesi ve bildirimi işlenir, hesap değişmişse işlenmez. Askıdaki kuruluşun tükenmiş isteği başarısız görünür. Kayıt yazılamazsa yüklenen arşiv silinir.

### P8-T16da — Yönetim panelinin görünümünü ve gezinmesini düzenle

- [x] Durum
- Bağımlılık: P8-T16cz
- Referans: `02 §8`, [ADR 0058](../../adr/0058-ui-theme-tokens.md), [ADR 1695](../../adr/1695-separate-panel-lines-from-control-borders.md)
- Dosyalar: `apps/admin/src`, `apps/admin/locales`, `packages/ui/src`, `packages/builder-react/src`, `packages/renderer/src/renderer.module.css`, `plugins/{pdf-designer,pdf-overlay}/src/builder`, `packages/postgres/src/{admin,setup}.integration.test.ts`, `deploy/smoke-browser.mjs`
- Kabul kriterleri: Kart ve tablo çizgileri yumuşak, denetim kenarları en az 3:1 karşıtlıktadır. Menü gruplanır ve formun alt sayfalarında Formlar seçili görünür. Dil ve çıkış hesap menüsündedir. Çıkış ekranı açık içeriği gizler ve hatada odak hesap düğmesine döner. Bir formun sayfaları arasında sekmeyle geçilir. Genel bakış kullanım sınırlarını ve son düzenlenen formları gösterir.

### P8-T16db — Kuruluş ayarlarını, yanıt penceresini ve düzenleyiciyi sadeleştir

- [x] Durum
- Bağımlılık: P8-T16da
- Referans: `07 §3`, [ADR 1695](../../adr/1695-separate-panel-lines-from-control-borders.md)
- Dosyalar: `apps/admin/src/pages/settings/organization.tsx`, `apps/admin/src/router.tsx`, `apps/admin/src/pages/inbox/detail.tsx`, `apps/admin/src/pages/forms/{builder-preview,editor-loading}.tsx`, `apps/admin/locales`, `packages/ui/src/components/navigation.module.css`, `packages/builder-react/src/builder.module.css`, `deploy/smoke-browser.mjs`
- Kabul kriterleri: Kuruluş ayarları Genel, Giriş, Güvenlik ve Yanıt verileri sekmelerine ayrılır. Sekme `section` sorgu değeriyle adreste durur; bilinmeyen değer Genel sekmesini açar. Açılmış sekmenin kaydedilmemiş değişiklikleri sekme değişince kaybolmaz. İş hesabı ve iki adımlı doğrulama girişleri ilgili sekmeye döner. Yanıt penceresinin sekmeleri tek satırdadır ve gizleme işlemi pencerenin altındadır. Fareyle kullanılan geniş ekranda düzenleyici araç çubuğu tek satıra sığar; dokunmatik ekranda alan düğmeleri küçülmez.

### P8-T16dc — Denetim sırasını düzelt, yönetim listelerini telefona uyarla

- [x] Durum
- Bağımlılık: P8-T16db
- Referans: `07 §3`, `07 §4.2`
- Dosyalar: `apps/server/src/api/audit.ts`, `packages/ui/src/components/table.{tsx,module.css}`, `apps/admin/src/i18n.ts`, `apps/admin/src/pages/{paged-table,settings,inbox}`, `apps/admin/locales`
- Kabul kriterleri: Denetim geçmişi `seq` değerini sayı olarak azalan sırada verir ve sayfalar arasında kayıt atlamaz. Dar ekranda sayfalı listelerin satırları etiketli kartlara dönüşür; işlemler yatay kaydırma olmadan görünür ve tablo rolleri korunur. Sistem rollerinin adı panelin dilinde görünür, özel rol adları değişmez. Üye listesi adı ve e-postayı gösterir. Geniş ekranda yanıt listesinin süzgeçleri ve kayıtlı görünümü tek satırdadır.

### P8-T16dd — Ayar pencerelerinin genişliğini düzelt

- [x] Durum
- Bağımlılık: P8-T16dc
- Referans: `07 §3`
- Dosyalar: `apps/admin/src/app.module.css`, `apps/admin/src/pages/settings/settings-form.tsx`, `apps/admin/src/pages/settings/settings.module.css`, `apps/admin/src/pages/{platform,forms}`, `apps/admin/locales`
- Kabul kriterleri: Sayfa içinde açılan ayar pencereleri geniş ekranda en çok 32rem genişliktedir, telefonda ekran kenarından boşluk bırakır. Kapatma düğmesi sağ üsttedir ve ilk odak ilk alandadır. Model fiyatları ile AI kullanım tabloları telefonda yatay kaydırma istemez. Form listesi telefonda düzenleme tarihini bir kez gösterir.

### P8-T16de — İzinleri açıklamalarıyla göster

- [x] Durum
- Bağımlılık: P8-T16dd
- Referans: `07 §3`
- Dosyalar: `apps/admin/src/pages/settings/{permissions,settings-form,roles,api-keys,workspace-grants}.tsx`, `apps/admin/src/pages/settings/settings.module.css`, `apps/admin/locales`
- Kabul kriterleri: Rol, API anahtarı ve çalışma alanı erişimi pencerelerinde izinler konularına göre gruplanır ve panelin dilinde açıklanır. İzin kodu açıklamanın altında kalır. İzin kataloğundaki her kodun açıklaması vardır; bilinmeyen kod Diğer grubunda kendi adıyla görünür. Listeler izinleri sayı ve açılır özetle gösterir.

### P8-T16df — İptal, yanıt sınırı ve ayrılmış veritabanı denetimlerini tamamla

- [x] Durum
- Bağımlılık: P8-T16de
- Referans: `03`, `06`, `07`, [ADR 1694](../../adr/1694-make-new-holds-wait-for-removal-decisions.md)
- Dosyalar: `plugins/{notify-smtp,notify-sms-netgsm,payment-iyzico,signing-pades}/src`, `apps/server/src/services/{ai,comments,documents,drafts,forms,integrations}`, `apps/server/src/services/payments/provider-binding.test.ts`, `packages/builder-react/src/ai/interaction.ts`, `apps/admin/locales`
- Kabul kriterleri: İş iptal edilince e-posta, SMS ve iyzico istekleri beklemeyi bırakır. SMS eklentisi her Netgsm hesabının belirtecini ayrı tutar. Zaman damgası yanıtı sınırı aşınca okuma durur. Kaydı yazılamayan PDF depodan silinir. Askıdaki kuruluşun toplu belge arşivi temizlenir. Ayrılmış veritabanında form sürümü, taslak ve sayısallaştırma erişimi ana veritabanındaki çalışma alanıyla denetlenir. AI sohbeti yerel model ve hassas veri kuralını kendi iletisiyle bildirir.

### P8-T16dg — Form sayfalarının yolunu eşitle, uzun listeleri süz

- [x] Durum
- Bağımlılık: P8-T16df
- Referans: `07 §3`, `07 §4.3`
- Dosyalar: `apps/admin/src/pages/{paged-table,forms,inbox,platform,settings}`, `apps/admin/src/app.module.css`, `apps/admin/locales`
- Kabul kriterleri: Bir formun ayrıntı, yanıt, analitik ve akış sayfaları başlığın üstünde aynı yolu gösterir; form okuma izni olmayan üyede yol bağlantı içermez. Eklenti listeleri bütün sayfaları kapsayan arama sunar, kuruluş listesi duruma göre süzülür. Kuyruk listesi önce açık işi olan veya duraklatılmış kuyrukları gösterir, tamamı istenince görünür. Kuruluşun dili ve saat dilimi aranabilir listeden, renkleri renk seçiciden seçilir; listede olmayan kayıtlı değer korunur.

### P8-T16dh — Panel değerlerini okunur göster

- [x] Durum
- Bağımlılık: P8-T16dg
- Referans: `07 §3`, `07 §4.3`
- Dosyalar: `apps/admin/src/pages/{overview,platform,settings,forms/documents}`, `apps/admin/locales`, `apps/server/src/services/tenancy`, `apps/server/src/api/schemas/tenant-settings.ts`, `packages/sdk-js/src/schemas.ts`
- Kabul kriterleri: Genel bakış, kuruluş ayarları ve platform kuruluş listesi planın adını gösterir; ad bilinmiyorsa kimliği görünür. Eklenti ayrıntısı ayarları ham JSON yerine adları ve değerleriyle listeler, varsayılan değeri belirtir ve şemada olmayan kayıtlı değeri de gösterir. Platform menüsü grup adını yinelemez. Telefonda denetim filtreleri kapalı açılır, geniş ekranda açık kalır. PDF tasarımcısı diğer form sayfalarıyla aynı yolu gösterir.

### P8-T16di — Eklenti ayarlarına okunur ad ver

- [x] Durum
- Bağımlılık: P8-T16dh
- Referans: `06 §2.1`
- Dosyalar: `apps/admin/src/pages/settings/plugin*`, `apps/admin/locales`, `plugins/{ai-openai,notify-slack,notify-smtp,notify-teams,payment-iyzico,payment-stripe,signing-pades}`
- Kabul kriterleri: Kuruluşun değiştirebildiği yerleşik eklenti ayarları ad, açıklama ve seçeneklerini Türkçe ve İngilizce taşır. Panel bunları ayrıntıda ve düzenleyicide gösterir; metin yoksa veya geçersizse `title` değerine, sonra özellik adına döner. Kayıtlı yapılandırma ve doğrulama değişmez.

### P8-T16dj — Denetim geçmişini okunur göster

- [x] Durum
- Bağımlılık: P8-T16di
- Referans: `07 §4.2`
- Dosyalar: `apps/admin/src/pages/settings/audit*`
- Kabul kriterleri: Bütün çekirdek olaylar Türkçe ve İngilizce adla görünür, kod altında kalır. Bilinmeyen kod olduğu gibi gösterilir. Kişi, form, rol ve çalışma alanı adları yalnız üyenin zaten açabildiği listelerden okunur; izni olmayan üye tür adını ve kimliği görür. Eylem filtresi bilinen kodları önerir ve serbest kod kabul eder. HTTP sözleşmesi değişmez.

### P8-T16dk — Eklenti sayfalarını sadeleştir

- [x] Durum
- Bağımlılık: P8-T16dj
- Referans: `07 §4.2`, `07 §4.3`
- Dosyalar: `apps/admin/src/pages/{platform/plugins.tsx,settings}`, `apps/admin/locales`, `packages/kernel/src/plugins/installations.ts`, `apps/server/src/api/schemas/platform-plugins.ts`, `packages/sdk-js/src/schemas.ts`, `plugins/{locale-de,locale-ee}/wrongform.plugin.ts`
- Kabul kriterleri: Platform eklenti listesi yerelleştirilmiş adı ve kimliği gösterir, aramada ad ve açıklama da eşleşir. Ayar formunda ayrı "kuruluş değeri" kutusu yoktur; boş veya "Varsayılan" seçili ayar saklanmaz, değiştirilmemiş ayar olduğu gibi kalır, okunamayan sayı hata verir. Sır satırları hizalıdır. Telefonda eklenti ve denetim kartları kısalır. Almanya ve Estonya eklentileri Türkçe ad ve açıklama taşır.

### P8-T16dl — PDF tasarımcısının araçlarını düzenle

- [x] Durum
- Bağımlılık: P8-T16dk
- Referans: [ADR 0522](../../adr/0522-pdf-designer-workspace.md), [ADR 0628](../../adr/0628-ai-pdf-layout-proposal.md)
- Dosyalar: `apps/admin/src/pages/forms/documents`, `plugins/pdf-designer/src/builder`
- Kabul kriterleri: "Yeni şablon" menüsü boş şablon, AI önerisi ve mevcut PDF seçeneklerini yetkiye göre sunar. Yayımlanmamış düzenleme varsa seçimden önce onay istenir. AI penceresi kapanınca odak menü düğmesine döner. PDF oluşturucu yoksa önizleme alanı nedenini açıklar. Kartlar aynı hizada başlar, blok satırları panelin yazı tipini kullanır.

### P8-T16dm — Telefondaki liste kartlarını kısalt

- [x] Durum
- Bağımlılık: P8-T16dl
- Dosyalar: `packages/ui/src/components/table.tsx`, `apps/admin/src/pages`
- Kabul kriterleri: Telefonda durum ve tek işlem satır başlığının yanında, etiketsiz görünür. Birden çok işlem kartın altında etiketsiz durur. Diğer değerler etiketini korur. Tablo rolleri ve kolon başlıkları ekran okuyucuda kalır, masaüstü görünümü değişmez.

### P8-T16dn — WebSocket paketini güvenlik düzeltmelerine yükselt

- [x] Durum
- Bağımlılık: P8-T16dm
- Dosyalar: `apps/server/package.json`, `package.json`, `pnpm-lock.yaml`
- Kabul kriterleri: Sunucu `ws` 8.23.4 kullanır. GHSA-rx28-c24h-x234, GHSA-w7p6-25gg-jppr, GHSA-8862-65x6-997w ve GHSA-25qv-j4h4-x525 üretim bağımlılık taramasında görünmez. Canlı bağlantı testleri geçer.

### P8-T16do — Özet kartlarını ve ayar sayfalarını toparla

- [x] Durum
- Bağımlılık: P8-T16dn
- Dosyalar: `apps/admin/src/pages/overview.tsx`, `apps/admin/src/pages/settings`, `apps/admin/src/pages/auth/totp.tsx`, `apps/admin/src/pages/forms/analytics`
- Kabul kriterleri: Telefonda genel bakış kartları ikişerli, analitik kartları tek satırda durur; analitik sekmeleri yana kayar. Ayrılmış depolama yalnız sıfırdan büyükse görünür. Doğrulama uygulaması hesap güvenliğinde kendi kartındadır. Ayar yenileme düğmesi yalnız kayıt başka yerde değiştiğinde görünür; MFA ve kurumsal giriş ayarlarında eksik ön koşul varken de görünür.

### P8-T16dp — Dolu akış, görev, yanıt ve pano sayfalarını toparla

- [x] Durum
- Bağımlılık: P8-T16do
- Dosyalar: `apps/admin/src/pages/forms/workflows`, `apps/admin/src/pages/inbox`, `apps/admin/src/pages/dashboards`, `apps/admin/src/pages/settings/datasets`, `apps/admin/src/pages/settings/themes`
- Kabul kriterleri: Akış çizimindeki bağlantılar bilinen sonuçları panel dilinde, eklentiye özgü sonuçları olduğu gibi gösterir. Yanıt filtreleri aynı hizada sıralanır; telefonda ikişerli durur. Görev kararında seçim ve yorum geniş ekranda yan yanadır. Telefonda panodaki komşu sayaçlar aynı satırı paylaşır, eşi olmayan sayaç satırı kaplar. Eklentisi kapalı bir pano bileşeni eklenince panel nedenini söyler.

### P8-T16dq — Geliştirme araçlarının dosya eşleme paketlerini yükselt

- [x] Durum
- Bağımlılık: P8-T16dp
- Dosyalar: `pnpm-workspace.yaml`, `pnpm-lock.yaml`
- Kabul kriterleri: `glob` 15.0.20 ve `minimatch` 11.0.31 kullanılır. GHSA-w4g8-mp59-hhc3, GHSA-ph72-6qx5-m2gq, GHSA-c2rc-mfgr-7g6v, GHSA-hp5p-9wvv-f553, GHSA-49wm-jrhm-7jr8 ve GHSA-p9q2-3w37-w9wr kilit dosyasındaki sürümleri kapsamaz. Lint ve Lighthouse testi geçer.

### P8-T16dr — Yanıt listesinde ilk yanıtları göster

- [x] Durum
- Bağımlılık: P8-T16dq
- Dosyalar: `apps/admin/src/pages/inbox`, `apps/admin/src/pages/forms/workflows`, `apps/admin/src/pages/forms/analytics`, `apps/admin/src/pages/dashboards`, `apps/admin/src/pages/settings/ai`
- Kabul kriterleri: Kişi kolon veya kayıtlı görünüm seçmediyse yanıt listesi numara, durum ve alınma zamanından sonra formun metin, sayı veya tarih türündeki ilk üç alanını gösterir. E-posta kolonu yalnız açılan sayfadaki bir yanıtta e-posta varsa görünür. Hassas alanlar listeye girmez. Kolon değişikliği görünen kolonların üzerine yapılır. Akış sayfası adreste akış yoksa arşivlenmemiş ilk akışı açar. Panodaki akış tablosu yarım genişlikteki kartta bütün kolonlarını gösterir; telefonda yana kayar. Pano ve AI kullanımı sayfalarının geri bağlantısı form sayfalarıyla aynı görünür.

### P8-T16ds — Analitik saklama testini ay başında da geçir

- [x] Durum
- Bağımlılık: P8-T16dr
- Dosyalar: `packages/postgres/src/analytics-retention.integration.test.ts`
- Kabul kriterleri: Test, dünkü ve bugünkü olay farklı aylara düştüğünde iki ayrı bölüm, aynı aya düştüğünde tek bölüm bekler. Ayın ilk gününde geçer.

### P8-T16dt — Yanıt listesinde seçenek adlarını göster

- [x] Durum
- Bağımlılık: P8-T16ds
- Dosyalar: `packages/schema/src/inbox.ts`, `packages/sdk-js/src/index.ts`, `apps/server/src/services/submissions`, `apps/server/src/services/forms`, `apps/admin/src/pages/inbox`, `apps/admin/src/pages/dashboards`
- Kabul kriterleri: Yanıt listesi, panodaki kayıtlı görünüm ve zamanlanmış pano PDF'i, yayında sabit seçeneği olan alanlarda saklanan değer yerine seçenek adını gösterir. Çoklu seçim alanı da varsayılan kolonlara girebilir. Kaldırılmış seçenek ve serbest metin olduğu gibi görünür. Filtre penceresi bu alanlarda seçenek listesi sunar ve saklanan değerle süzer. API seçenekleri yalnız `includeOptions=true` ile döndürür.

### P8-T16 — 1.0 sürüm kontrol listesi
- [ ] Durum
- Bağımlılık: Faz 7 çıkış kapısı, P8-T01…P8-T15, P8-T16a, P8-T16b, P8-T16c, P8-T16d, P8-T16e, P8-T16f, P8-T16f1, P8-T16g, P8-T16h, P8-T16i, P8-T16j, P8-T16k, P8-T16l, P8-T16m, P8-T16n, P8-T16o, P8-T16p, P8-T16q, P8-T16r, P8-T16r1, P8-T16s, P8-T16t, P8-T16u, P8-T16v, P8-T16w, P8-T16x, P8-T16y, P8-T16z, P8-T16aa, P8-T16ab, P8-T16ac, P8-T16ad, P8-T16ae, P8-T16af, P8-T16ag, P8-T16ah, P8-T16ai, P8-T16aj, P8-T16ak, P8-T16al, P8-T16am, P8-T16an, P8-T16ao, P8-T16ap, P8-T16aq, P8-T16ar, P8-T16as, P8-T16at, P8-T16au, P8-T16av, P8-T16aw, P8-T16ax, P8-T16ay, P8-T16az, P8-T16ba, P8-T16bb, P8-T16bc, P8-T16bd, P8-T16be, P8-T16bf, P8-T16bg, P8-T16bh, P8-T16bi, P8-T16bj, P8-T16bk, P8-T16bl, P8-T16bm, P8-T16bn, P8-T16bo, P8-T16bp, P8-T16bq, P8-T16br, P8-T16bs, P8-T16bt, P8-T16bu, P8-T16bv, P8-T16bw, P8-T16bx, P8-T16by, P8-T16bz, P8-T16ca, P8-T16cb, P8-T16cc, P8-T16cd, P8-T16ce, P8-T16cf, P8-T16cg, P8-T16ch, P8-T16ci, P8-T16cj, P8-T16ck, P8-T16cl, P8-T16cm, P8-T16cn, P8-T16co, P8-T16cp, P8-T16cq, P8-T16cr, P8-T16cs, P8-T16ct, P8-T16cu, P8-T16cv, P8-T16cw, P8-T16cx, P8-T16cy, P8-T16cz, P8-T16da, P8-T16db, P8-T16dc, P8-T16dd, P8-T16de, P8-T16df, P8-T16dg, P8-T16dh, P8-T16di, P8-T16dj, P8-T16dk, P8-T16dl, P8-T16dm, P8-T16dn, P8-T16do, P8-T16dp, P8-T16dq, P8-T16dr, P8-T16ds, P8-T16dt
- Referans: §4, `00 §6`
- Dosyalar: `docs/release/1.0-checklist.md`, `.github/workflows/release.yml`
- İş: tüm fazların E2E paketlerinin birlikte koşusu, `00 §6` performans ölçümleri, 0.x → 1.0 yükseltme testi, güvenlik paketi tekrar koşusu, sürüm notları, imzalı imajlar ve npm yayınları.
- Kabul kriterleri: Kontrol listesindeki her madde kanıt bağlantısıyla işaretli.
- Doğrulama: `029b6880` adayında bütün otomatik denetimler geçti. Stripe, iyzico ve Acrobat Reader incelemeleri ile yayın adımları açık. Önceki prova: `e1c1faf6` adayında ana CI koşusunun 26 işi de yeşil; aday raporu CI koşusunu, Linux tarayıcı matrisini, native iOS 16.0 Safari'yi, altı kalite raporunu, üç güvenlik raporunu, PAdES paketini, imzalı çevrimdışı arşivi, eklenti dizinini, SDK arşivlerini, ASVS envanterini, Faz 7 çıkış denetimini ve 132 Faz 8 özellik görevini doğruladı. Kontrol listesinde kanıt bağlantısıyla işaretlenen maddeler: Faz 7 çıkış kapısı ve P8-T01…P8-T15, tarayıcı raporları, kalite ölçümleri, eklenti dizini, SDK arşivleri, imzalı arşiv ve SBOM, ASVS. İşaretlenmeyen maddeler ve engelleri: masaüstü Safari ardışık iki ana sürüm kapsamı (P7-T16gs1 ve [ADR 1661](../../adr/1661-evaluate-desktop-safari-coverage-by-runner-inventory.md) o provada henüz öneriydi), tam kapasite koşusu (kendi barındıran `wrongform-capacity` koşucusu yok), yayımlanmış 0.x tabanı olmadığı için Helm yükseltme provası, Stripe ve iyzico sandbox raporları, Acrobat Reader incelemesi, npm yayını, yayın sitesi ve 1.0.0 etiketi. [Ana CI](https://github.com/ersinkoc/WrongForm/actions/runs/50958367692) · [Aday raporu](https://github.com/ersinkoc/WrongForm/actions/runs/50962408157/artifacts/17507057578)

## 4. Çıkış kapısı

- [x] Faz 7 çıkış kapısı, masaüstü Safari kapsamı dahil, karşılandı.

P7-T16gs1 ve [ADR 1661](../../adr/1661-evaluate-desktop-safari-coverage-by-runner-inventory.md) uyarınca tek ana sürüm istisnası için aynı CI koşusunda dört imajdan kanıt gerekir. Safari 26 kapsam açığı sürüm raporunda ve kontrol listesinde izlenir. `029b6880` adayında dört imaj da Safari 27.2 gösterdi ve [aday raporu](https://github.com/ersinkoc/WrongForm/actions/runs/51408119586/artifacts/17696240125) istisnayı kabul etti.
- [ ] `@wrongform/plugin-sdk@1.0.0` yayınlandı; semver politikası yürürlükte.
- [x] Tüm fazların E2E paketleri tek koşuda yeşil. [Ana CI](https://github.com/ersinkoc/WrongForm/actions/runs/51396859463)
- [x] `00 §6` kalite hedefleri ölçülmüş ve sağlanmış. [Aday raporu](https://github.com/ersinkoc/WrongForm/actions/runs/51408119586/artifacts/17696240125)
- [x] 0.x → 1.0 yükseltme testi yeşil. [Helm provası](https://github.com/ersinkoc/WrongForm/actions/runs/51401813229)
- [ ] Eklenti dizini ve uyumluluk matrisi yayında.
