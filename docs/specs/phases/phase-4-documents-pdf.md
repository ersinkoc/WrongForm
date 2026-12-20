# Faz 4 — Belge ve PDF

**Büyüklük:** L · **Önkoşul:** Faz 3 çıkış kapısı · **Çıkış kapısı:** resmi bir PDF formu birebir basılıyor; otomatik ve tasarlanmış şablonlar A4'te doğru çıkıyor; görsel regresyon testleri yeşil.

## 0. Hedef

Her submission'dan üç yolla belge üretmek: (a) şemadan otomatik A4 çıktı, (b) tasarlanmış şablon, (c) mevcut bir PDF'in üzerine yerleştirme. Her belge hash'lenir, QR ile doğrulanabilir, PDF/A olarak arşivlenebilir.

## 1. Kapsam

**Dahil:** `apps/renderer` sidecar servisi, `pdf-chromium`, `documents` çekirdek servisi, tüm çekirdek tiplerin printer'ları ve otomatik yerleşim, header/footer ve QR, builder'da Baskı görünümü, `pdf-designer` (model + editör), `pdf-overlay` (yükleme, yerleştirme, AcroForm), PDF/A son işlemi, doğrulama sayfası, inbox belge paneli, alındı e-postası eki, toplu üretim ve birleştirme.

**Hariç:** dijital imza (PAdES) sağlayıcıları (Faz 8; entegrasyon noktası `document.afterRender` bu fazda hazır), AI ile şablon üretimi (Faz 5).

## 2. Tasarım

### 2.1 Belge hattı

```
submission + form version + şablon (auto | designed | overlay)
  → PrintModel (çözülmüş değerler, etiketler, biçimlendirilmiş metinler)
  → document.beforeRender hook
  → auto/designed: HTML (React renderToString, print entry'leri)  ──► renderer /pdf
    overlay:        temel PDF + yerleşimler                        ──► pdf-lib ile doldurma
  → (opsiyonel) PDF/A son işlemi
  → document.afterRender hook (filigran, imza)
  → files (owner_type 'document') + documents (sha256, verify_code)
  → document.generated event
```

```ts
interface PrintModel {
  tenant: { name: string; logoUrl?: string }
  form: { title: string; version: number; locale: string }
  submission: { id: string; number: number; createdAt: string; status: string; statusLabel: string }
  schema: FormSchema
  values: FormValues                       // gönderilen değerler (görünmeyenler zaten yok)
  state: FormState                         // engine ile yeniden kurulmuş (görünürlük, hesaplananlar)
  verify?: { code: string; url: string }
  options: { showEmpty: boolean; paper: PrintSettings['paper']; orientation: PrintSettings['orientation']; marginsMm: PrintSettings['marginsMm'] }
}
```

Belge üretimi her zaman bir iştir (`core.documents.render`); API çağrıları senkron beklemek isterse en fazla 20 sn bekler, sonra `202` + iş id'si döner.

Yanıtın modelinde bağlı yayın sürümü ve o sürümün eklenti kilidi kullanılır. Engine değerlendirmesi kaydedilmiş yanıt değerlerini, oturumun zaman sabitini ve bağlamını kullanır. Oturum kaydı yoksa zaman kaynağı yanıtın oluşturulma anıdır. Durum etiketi yayının dil ayarlarıyla çözülür. Sihirbazda ulaşılan sayfalar yeniden hesaplanır. Modeli kurmak için uzak doğrulama veya seçenek çağrısı yapılmaz. Yanıt anonimleştirilmişse belge modeli üretilemez. Bkz. [ADR 0478](../../adr/0478-submission-print-model.md).

Belge işçisi kuruluş bağlamında `document.beforeRender` ile baskı seçeneklerini ve `document.afterRender` ile PDF baytlarını işler. İlk hook yayın şemasına, yanıt değerlerine ve motor durumuna erişmez. Geçersiz sonuç belge kaydına dönüşmez. Dosya, belge ve olay özeti son hook'tan çıkan baytları kullanır. Bkz. [ADR 0484](../../adr/0484-document-render-hooks.md).

Yanıttan üretilen PDF ve yanıtla şablon önizlemesi, yanıtın bağlı olduğu yayının sabit fonksiyonlarını kullanır. Eksik veya başarısız betik belge üretimini durdurur. Bkz. [ADR 0910](../../adr/0910-published-functions-in-response-documents.md).

### 2.2 Renderer sidecar (`apps/renderer`)

Kendi küçük servisimiz; ayrı Docker imajı: Chromium (Playwright'ın sabitlenmiş sürümü), `poppler-utils` (`pdftoppm`), fontlar (Noto Sans, Noto Serif, Noto Sans Mono, Noto Sans Arabic, Noto Sans Hebrew, Noto Sans CJK opsiyonel katman), Node.

| Uç | Girdi | Çıktı |
| --- | --- | --- |
| `POST /pdf` | `{ html, assets: Record<path, base64>, paper, orientation, marginsMm, headerHtml?, firstPageHeaderHtml?, footerHtml?, metadataAt?, timeoutMs }` | `application/pdf` |
| `POST /rasterize` | `{ pdf: base64, pages?: number[], dpi: 72-200 }` | `{ pages: Array<{ page, png: base64, widthPt, heightPt }> }` |
| `GET /healthz` | — | |

- Kimlik: paylaşılan gizli anahtarla `Authorization: Bearer` (sadece iç ağ).
- Chromium havuzu: N tarayıcı bağlamı (varsayılan 4), istek başına yeni sayfa, `page.route('**', ...)` ile **tüm ağ istekleri engellenir**; varlıklar (`assets`, resimler, logolar) istekle birlikte gelir ve `data:` veya bellek içi route ile sunulur. JavaScript kapalı (`javaScriptEnabled: false`) — HTML tamamen sunucuda üretilir.
- Zaman aşımı 30 sn; bellek sınırı aşımında bağlam yeniden başlatılır.
- HTML ve göreli varlık yolları ayrı bir çevrimdışı bağlamda bellekten sunulur. Varlıklar statik görsel, stil ve yazı tipleridir. Üstbilgi ve altbilgide gömülü görseller kullanılır. `/pdf` istek gövdesi en fazla 24 MiB, bekleyen iş sayısı en fazla 64'tür. Bağlam iş sonunda veya zaman aşımında kapatılır. Üretim Chromium sandbox'ı açık çalışır. [ADR 0474](../../adr/0474-isolated-pdf-renderer.md).
- `/rasterize` aynı kimlik ve iş kuyruğu sınırlarını kullanır. En fazla 20 MiB, 50 sayfalık şifresiz PDF kabul eder. Sayfalar birden başlar ve istenen sırayla döner. `pages` verilmezse tüm sayfalar döner. Ölçüler kırpma ve sayfa dönüşü uygulanmış punto boyutlarıdır. İş başına 100 milyon piksel ve toplam 32 MiB PNG sınırı uygulanır.
- Compose, renderer hizmetini isteğe bağlı `pdf` profilinde kendi iç ağına bağlar. Host portu yayımlanmaz. Paylaşılan anahtar dosyadan okunur. Hizmet ayrıcalıksız kullanıcıyla, salt okunur kök dosya sistemi, 1 GiB bellek ve 256 süreç sınırıyla çalışır. Ana makine Chromium sandbox'ı için gerekli kullanıcı ad alanlarını desteklemelidir.
- Başlangıçta Chromium kullanılabilir sandbox bulamadığını bildirirse renderer yalnız sabit bir tanı satırı yazar. Diğer başlatma hataları aşama adıyla bildirilir. Helm ön kontrolü gerçek renderer şablonunu bağımsız sınar. [ADR 1653](../../adr/1653-preflight-the-helm-renderer.md)
- Renderer hazırlığını kaybettiğinde yeni ve sırada bekleyen belge isteklerini işlemeye başlamadan 503 ile reddeder. Başlangıç hatasında günlük yalnız başarısız aşamanın sabit adını belirtir. [ADR 1597](../../adr/1597-reject-unready-renderer-work.md)
- HTTP dinleyicisi açılmadan önce Chromium sabit bir sentetik PDF üretir ve Poppler bu PDF'yi küçük, tek sayfalık PNG'ye dönüştürür. Kontrol on saniye ile sınırlıdır. Başarısızlık ayrı bir PDF veya raster başlangıç aşaması olarak kaydedilir. [ADR 1615](../../adr/1615-verify-pdf-pipeline-before-readiness.md)
- Akışın belge işi yalnız kaynak yanıta bağlanır. Üretim aynı özel depoda gerçekleşir ve akış, işin hazır veya başarısız olmasıyla devam eder. Bkz. [ADR 0774](../../adr/0774-workflow-private-pdf-jobs.md).
- Belge işçisi tek bir özel HTTPS origin'ine erişir. Compose'ta `deploy/docker-compose.pdf.yml` uygulamayı renderer iç ağına bağlar ve `http://renderer:3000` kullanır. Kurulum taşıması özel DNS yanıtını denetler, IP'yi bağlantıya sabitler ve yalnız `/pdf` ile `/rasterize` uçlarına Bearer anahtarı ekler. Bkz. [ADR 0477](../../adr/0477-private-pdf-renderer-transport.md).
- Helm'in isteğe bağlı renderer TLS ayarı, özel işçi taşımasında ve sağlık denetimlerinde `renderer` sertifika adını operatörün CA paketiyle doğrular. Sunucu anahtarı yalnız renderer pod'una bağlanır. Bkz. [ADR 1609](../../adr/1609-enable-verified-renderer-tls-in-helm.md).
- Chromium PDF'inde oluşturma ve değiştirme metaverisi, kaynak yanıtın `metadataAt` olarak verilen UTC oluşturma anına sabitlenir. Tarih taşımayan renderer isteklerinde aynı sabit tarih kullanılır. PDF çıktısı en fazla 32 MiB olabilir. Bkz. [ADR 0479](../../adr/0479-pdf-metadata-time.md).
- İsteğe bağlı raster sınırları kaynağın toplam sayfa sayısını ve PNG uzun kenarını kısıtlar. Küçük rasterlar büyütülmez ve sonuçlar sayfanın özgün fiziksel ölçüsünü taşır. Bkz. [ADR 0637](../../adr/0637-digitize-pdf-rasterization-limits.md).

```ts
interface PdfRendererDef {
  name: string                             // 'chromium'
  configSchema: VldSchema<unknown>          // Sağlayıcının iş ayarları
  render(input: { html: string; assets: Record<string, Uint8Array>; paper: string; orientation: string; marginsMm: Margins; headerHtml?: string; firstPageHeaderHtml?: string; footerHtml?: string; metadataAt?: string }, cfg: unknown): Promise<Uint8Array>
  rasterize?(pdf: Uint8Array, opts: { pages?: number[]; dpi: number }, cfg: unknown): Promise<Array<{ page: number; png: Uint8Array; widthPt: number; heightPt: number }>>
}
```

### 2.3 Otomatik yerleşim

- `packages/renderer/src/print/*`: tarayıcı API'si kullanmayan, `renderToString` ile çalışan bileşenler. Formun sayfaları başlık olarak, section'lar çerçeveli gruplar olarak, alanlar `etiket: değer` çiftleri olarak aynı 12 kolon grid'le basılır (CSS grid, mm tabanlı).
- Otomatik PDF sunucudaki `fieldPrint` ve `displayPrint` katkılarını kullanır. Alan printer'ı içerik sağlamazsa `export.cells` ve genel yerleşim kullanılır. İstemci baskı girişi `definePrint` ile kaydedilir.
- Otomatik çıktı, yanıtın kilitli yayınındaki aynı tip ve sürümden skaler `export.cells` değerlerini alır. Hücreler kendi sırasında ayrı satırlara yazılır. Boş hücreler atlanır, `false` ve `0` korunur. Motorun çözdüğü seçim etiketleri önceliklidir. Bkz. [ADR 0487](../../adr/0487-document-export-cells.md).
- Baskı motoru oturumun saklanan doğrulama kayıtlarını ortak şemayla okur. Eski açık doğrulama değerleri kurallarda kullanılabilir. Şifreli doğrulama kanalı `null` olarak değerlendirilir ve PDF'e eklenmez. [ADR 1317](../../adr/1317-use-public-verified-contacts-in-pdf-replay.md)
- Çekirdek printer'lar: metin (satır kırılımlı), seçim (seçilen etiket; `checkboxes` için tüm seçenekler işaret kutusuyla — ayar: `print.showAllOptions`), matrix tablo, tarih (form diline göre biçim), para (Intl), dosyalar (ad + boyut listesi; resimler küçük resim olarak gömülü), imza ve çizim (SVG/PNG gömülü), adres (ülke `printTemplate`), repeat (`display: 'table'` ise tablo, değilse numaralı bloklar), computed, display tipleri (başlık, paragraf, resim, callout).
- Sunucuda kayıtlı `displayPrint` katkısı, etkin ve görünür içerik düğümünün doğrulanmış statik baskı bloğunu verir. Başlık, paragraf, vurgu kutusu ve ayırıcı yayın sırasına girer. Paragraf yazılmış vurguları ve bağlantı etiketini korur. WFX alanları belgeye değer eklemez. Bkz. [ADR 0490](../../adr/0490-static-display-print-blocks.md).
- İçerik görseli yalnız yanıtın özgün `form_version_media` eşlemesinden ve aynı çalışma alanının özel deposundan okunur. Görsel yayın hizasını ve yerelleştirilmiş alternatif metnini korur. Kullanılamayan varlık için alternatif metin basılır. Bkz. [ADR 0491](../../adr/0491-published-media-in-pdf.md).
- Seçim matrisi iki sütunlu baskı tablosunda satır etiketini ve seçilen sütunların etiketlerini gösterir. Sıra ve etiketler özgün yayından alınır. `showEmpty` açıkken cevapsız satırlar da gösterilir. Bkz. [ADR 0492](../../adr/0492-matrix-print-table.md).
- Takvim tarihi ve tarih aralığı, doldurma denetimiyle aynı Gregoryen biçimlendiriciyi kullanır. Yanıt dili esas alınır ve desteklenmeyen dilde İngilizce biçim kullanılır. Günler UTC'de biçimlenir. Bkz. [ADR 0494](../../adr/0494-localized-calendar-dates-in-pdf.md).
- Saatli tarih alanı yayındaki sabit IANA diliminde veya katılımcı dilimi kaydedilmediğinde UTC'de basılır. Saat, saniye ve UTC farkı görünür. Para alanı tutarı yanıt dilinde ve saklanan para koduyla gösterir. Bkz. [ADR 0495](../../adr/0495-localized-timestamps-and-money-in-pdf.md).
- Adres alanı, özgün yayına kilitli ülke biçiminin `printTemplate` tanımını ve yerel seçim etiketlerini kullanır. Bkz. [ADR 0496](../../adr/0496-regional-addresses-in-pdf.md).
- `print.showAllOptions`, otomatik PDF'deki çoklu onay kutularında yanıtın baskı modelindeki seçenekleri seçili ve seçilmemiş durumlarıyla listeler. Bkz. [ADR 0497](../../adr/0497-automatic-pdf-choice-checklist.md).
- Baskı seçimi, kilitli alan katkısının `designOnly` kuralını değerlendirir. Hesaplanan sayı ve para aynı form denetimiyle biçimlenir. Bkz. [ADR 0498](../../adr/0498-computed-and-design-only-pdf-fields.md).
- Otomatik baskı regresyonu, `04 §14` ve P3-T20 formlarını sentetik yanıtlarla üretir. Linux amd64 renderer imajında 120 DPI sayfa görüntüleri alınır. Her sayfa numarası, boyutu ve görünümü sürümlenen referansla karşılaştırılır. Bkz. [ADR 0493](../../adr/0493-automatic-pdf-visual-references.md).
- Otomatik PDF'de yanıt ekleri ad ve yerelleştirilmiş boyutla görünür. Durağan PNG, JPEG ve WebP küçük resimleri yalnız etkin, baskıya açık ve hassas olarak işaretlenmemiş alanlarda gösterilir. Dosya kaydı aynı yanıtın temiz özel ekiyle, saklanan ad, boyut ve türle eşleşmelidir. Varlıkların bayt sınırları ve biçim kontrolleri [ADR 0488](../../adr/0488-document-attachment-previews.md) ve [ADR 0489](../../adr/0489-jpeg-webp-document-previews.md) ile tanımlanır.
- CSS: `break-inside: avoid` (`keepTogether`), `break-before: page` (`pageBreakBefore`), tablo başlıklarının sayfa başında tekrarı (`thead { display: table-header-group }`), RTL'de `dir="rtl"`.
- Tekrar tablosunda doğrudan çocuklar şema sırasıyla sütun olur. Bir satırda gizli veya devre dışı olan hücre boş kalır. Hiçbir satırda basılabilir içeriği olmayan sütunlar ve tamamen boş satırlar atlanır. `showEmpty` açıkken etkin boş alanlar da hücre olarak yer alır. İç içe gruplar kendi düzenini hücre içinde korur. Bkz. [ADR 0486](../../adr/0486-print-repeat-tables.md).
- Header/footer: Chromium `headerTemplate`/`footerTemplate`; `{{ $page }}`/`{{ $pages }}` → `<span class="pageNumber">`/`<span class="totalPages">`; logo ve form başlığı varsayılan header; doğrulama QR'ı footer'da sağda (`print.showQr`).
- Yapılandırılmış üstbilgi ve altbilgi, yanıt dilindeki tek satır olarak her PDF sayfasına basılır. Yanıt numarası, form başlığı ve sayfa sayaçları ayrıştırılır. Baskı satırı için ilgili kenar boşluğu en az 10 mm olur. Bkz. [ADR 0499](../../adr/0499-automatic-pdf-page-bands.md).

- Varsayılan otomatik üstbilgi başlığı ve atanmış temanın baskıya uygun logosunu her sayfada yineler. Boş şablon üstbilgiyi kapatır. Bkz. [ADR 0504](../../adr/0504-automatic-pdf-brand-header.md).

### 2.4 Tasarlanmış şablonlar (`pdf-designer`)

```ts
interface DesignedTemplate {
  paper: PrintSettings['paper']; orientation: PrintSettings['orientation']; marginsMm: Margins
  styles: { fontFamily: 'sans' | 'serif' | 'mono'; baseSizePt: number; textColor: string; accentColor: string; lineHeight: number }
  header: Block[]; footer: Block[]; body: Block[]
  firstPageHeader?: Block[]                 // ilk sayfa farklıysa (antetli kâğıt)
}

type Block =
  | { type: 'text'; content: Text; align?: 'start' | 'center' | 'end' | 'justify'; style?: TextStyle }   // {{ expr }} interpolasyonu
  | { type: 'heading'; level: 1 | 2 | 3; content: Text }
  | { type: 'field'; key: DataKey; display: 'value' | 'labelValue'; style?: TextStyle }
  | { type: 'fieldsGrid'; keys: DataKey[]; columns: 1 | 2 | 3 }
  | { type: 'image'; source: { fileId: string } | { fieldKey: DataKey } | { tenantLogo: true }; widthMm: number; align?: 'start' | 'center' | 'end' }
  | { type: 'table'; source: { repeatKey: DataKey }; columns: Array<{ header: Text; value: Expr; widthPct: number; align?: 'start' | 'center' | 'end' }>; totals?: Array<{ label: Text; value: Expr }> }
  | { type: 'columns'; widthsPct: number[]; columns: Block[][] }
  | { type: 'conditional'; when: Expr; children: Block[] }
  | { type: 'repeat'; source: { repeatKey: DataKey }; children: Block[] }   // içeride $item
  | { type: 'qr'; content: 'verify' | Expr; sizeMm: number }
  | { type: 'signatureBox'; label: Text; fieldKey?: DataKey; widthMm: number }
  | { type: 'pageBreak' } | { type: 'spacer'; heightMm: number } | { type: 'divider' }
  | { type: `${string}/${string}`; props: Record<string, unknown> }        // eklenti pdfElements
```

- İfadeler engine ile `$submission`, `$form`, `$item`, `$page/$pages` (sadece header/footer) bağlamında değerlendirilir; HTML kaçışı zorunlu.
- Yerleşik tasarımda ilk yayın ve yeni sürümden önce bütün dillerde ve iç bloklarda çalıştırılabilecek WFX kaynakları ayrıştırılır. Sözdizimi hatalı tanım yayına alınmaz. Kayıtlı eski tanımlar düzenleme için okunabilir. Bkz. [ADR 1641](../../adr/1641-validate-wfx-before-pdf-template-publication.md).
- Gövde metni ve başlıklar seçilen dil ve varsayılan dil ile çözülür. Yalnız `text` bloğu WFX interpolasyonu yapar. Alan ve alan ızgarası çağıranın basılabilir alan çözümleyicisinden etiket ve biçimlenmiş yanıt alır. Sütunlar ve tablo genişlikleri şablonda doğrulanan oranda uygulanır. Tablo satırları repeat ile aynı kapsamı, toplamlar tablo bloğunun kendi kapsamını kullanır. Bkz. [ADR 0511](../../adr/0511-designed-template-print-body.md).
- Görsel blokları yalnız belge işi için önceden doğrulanmış çevrimdışı varlıkları kullanır. Sağlanamayan görsel atlanır; imza kutusu etiketi ve çizgisi korunur. QR için `verify` ayrılmış belge adresini, diğer ifadeler dizge sonucunu kullanır. Boş değer QR üretmez. Bkz. [ADR 0512](../../adr/0512-designed-template-media.md).
- İlk sayfaya özel üstbilgi belirtilirse renderer aynı kenar boşluklarıyla birinci sayfayı ayrı basar ve diğer sayfaları olağan çıktıdan aynı sırayla ekler. `$page` ve `$pages` fiziksel PDF sayfalarını sayar. Bkz. [ADR 0513](../../adr/0513-renderer-first-page-header.md).
- Üstbilgi ve altbilgi blokları, baskı gövdesiyle aynı kapsam ve yerel biçimleri kullanır. `text` interpolasyonundaki doğrudan `{{ $page }}` ve `{{ $pages }}` yer tutucuları yalnız bu bantlarda fiziksel sayaçlarla değiştirilir. Bantlar kendilerine ayrılmış fiziksel kenarda kırpılır. Bkz. [ADR 0514](../../adr/0514-designed-template-page-bands.md).
- Etkin PDF öğesi palete varsayılanlarıyla eklenir. Builder girişindeki tam ada bağlı inspector yalnız öğenin özelliklerini değiştirir. Modül veya çizim hatası ilgili öğe denetiminde gösterilir. Bkz. [ADR 0540](../../adr/0540-pdf-element-inspectors-in-designer.md).
- Tasarımcının PDF öğesi kataloğu, aynı formu okuyabilen ve belgelerini yönetebilen kullanıcıya etkin eklentilerin adlarını ve JSON varsayılanlarını verir. Bkz. [ADR 0537](../../adr/0537-pdf-element-editor-catalogue.md).
- Tasarımcı, PDF yerleşim düzenleyicisi ve öğe denetçileri içerik özetli eklenti adresini içe aktarmadan önce HEAD ile doğrular. Geçici erişim hatasında kullanıcı aynı yönetim belgesinde tekrar deneyebilir. [ADR 1592](../../adr/1592-retry-verified-document-builder-modules.md)
- Ad alanlı PDF öğesi tam kayıt adıyla tenantın etkin eklentilerinden çözülür. Prop şeması kayıt varsayılanlarını ve kaydedilmiş şablon props değerlerini doğrular. Öğenin okuyabildiği belge bağlamı basılabilir kapsam, etiketlenmiş metadata ve sayfa ayarlarıyla sınırlıdır. Bkz. [ADR 0515](../../adr/0515-pdf-element-registration.md).
- Koşullarda açılan ve repeat satırlarında basılan eklenti öğeleri sırayla HTML üretir. Çözümleyiciye tam öğe adı, props ve satırın basılabilir kapsamı verilir. Etkin olmayan öğe belgeyi başarılı saydırmaz. Bkz. [ADR 0516](../../adr/0516-designed-template-element-rendering.md).
- Tasarlanmış belgenin alan ve WFX girdisi, yanıtın yayımlanmış kurallarıyla oluşturulan basılabilir alan ağacından türetilir. İç içe satırlarda yalnız o satırın basılabilir alt alanları bulunur. Otomatik PDF alan biçimlendirmesi, tasarlanmış yerleşimce de kullanılır. Bkz. [ADR 0517](../../adr/0517-designed-print-projection.md).
- Sunucudaki `pdfLayouts` kaydı tasarlanmış şablonun tanım şeması, istenen yerel varlık planı ve çevrimdışı HTML üretimini sağlar. Dosya yetkileri, baskı kapsamı ve Chromium taşıması sunucuya aittir. Bkz. [ADR 0518](../../adr/0518-pdf-layout-contribution.md).
- Yanıt belgesi işi en başta seçilen şablon sürümünü yükler. Tasarlanmış sürümde HTML, işin kuruluşunda etkin yerleşim eklentisinden alınır. Dosyalar özgün form yayınına, yanıta veya atanmış temaya göre denetlenir. Bkz. [ADR 0519](../../adr/0519-designed-pdf-job.md).
- Şablon versiyonlanır (`document_template_versions`); belge hangi versiyonla üretildiğini saklar.
- `TextStyle` isteğe bağlı `bold`, `italic`, `sizePt` (6–72) ve `color` (`#RRGGBB`) değerleri taşır. Şablon stilleri RGB renk, 6–72 punto temel yazı boyutu ve 0,8–3 satır aralığı kullanır. İç içe bloklar sekiz katı ve toplam 400 bloğu aşamaz. Sütun ve tablo yüzdeliklerinin toplamı 100'dür. Bkz. [ADR 0509](../../adr/0509-designed-template-validation.md).

```ts
interface PdfElementDef {
  name: string; label: Text; icon: string
  propsSchema: VldSchema<unknown>; defaultProps: unknown
  // server: HTML üretimi; builder: inspector; print entry: React bileşeni (renderToString)
}
```

**Tasarımcı arayüzü:** Blok düzenleyicisi, seçili blok ayarları ve sayfa bantları tek çalışma alanındadır. Bloklar DragKit ile sıralanır ve sütunlara taşınır. Kullanıcı metne şema alanları ve gönderim bilgilerini yer tutucu olarak ekler. Gerçek sayfa önizlemesi geniş ekranda düzenleyicinin yanında, dar ekranda aynı sayfada bir bağlantıyla açılır. Örnek değer ya da kayıtlı yanıt kullanılarak renderer sidecar'dan PDF ve `rasterize` ile sayfa görüntüsü alınır.

- Blok ayarları, seçilen blok türüne göre metin, alan, görsel, imza, tablo, QR ve koşul düzenleyicilerini gösterir. Tekrar grubundaki alanlar o satırdan seçilir. Görsel kütüphanesi yalnız formun ait olduğu çalışma alanındaki baskıya uygun PNG, JPEG ve WebP dosyalarını listeler. WFX girdileri ayrıştırılmadan uygulanmaz. Sütun düzeninde ve tablolarda genişlik değişince kalan genişlik diğer sütunlara orantılı dağıtılır. Bkz. [ADR 0524](../../adr/0524-pdf-block-inspectors.md).

- Metin blokları WFX yer tutucularını imleç konumuna ekler. Sayfa numarası ve toplam sayfa seçenekleri yalnız sayfa bantlarında gösterilir. Tasarımcı, form editöründe kaydedilen yerel örnek yanıtları aynı kullanıcı, kuruluş ve form kapsamında kullanır. Seçilen belge dili metin denetimlerine ve renderer önizlemesine birlikte uygulanır. Bkz. [ADR 0525](../../adr/0525-pdf-variable-and-sample-preview.md).

- Sütun ayarları, dolu ve boş sütunları birlikte gösterir. Bir blok başka sütuna sürüklenebilir veya klavye ile hedef sütuna taşınabilir. Taşıma alt gruplarıyla tek düzenleme olarak uygulanır. Bkz. [ADR 0526](../../adr/0526-pdf-column-block-moves.md).

- Kayıtlı yanıt ile önizleme, açık tasarımı aynı formdan seçilen yanıta uygular. Yanıtın yayımlandığı şema ve eklenti sürümleri kullanılır. Formu, yanıtı ve belgelerini okuma ve tasarımı yönetme izinleri birlikte denetlenir. Bkz. [ADR 0527](../../adr/0527-pdf-preview-submitted-response.md).

- Kâğıt ayarları ilk açılışta boyut ve yön özeti olarak gösterilir. Tasarımcı provası form ayrıntısından başlayıp antetli A4 şablonunun yayınına ve gerçek raster sayfasına kadar etkileşimleri sayar. Bkz. [ADR 0529](../../adr/0529-pdf-designer-usable-print-workspace.md).

- Şablon arşivi geri alınabilir. Arşiv, aktif tasarım kataloğundan çıkarır ve atanmış şablonun sürümleriyle üretilen belgeleri korur. Durum değişiklikleri güncel ETag ister. Bkz. [ADR 0530](../../adr/0530-document-template-archive.md).

- Yayımlanmış tasarımın PDF provası, aynı baskı hazırlığı ile gerçek PDF baytları döner. Ortak şablon için form bağlamı açıkça seçilir. Prova doğrulaması ve depolama kaydı oluşturulmaz. Bkz. [ADR 0532](../../adr/0532-published-document-template-pdf-preview.md).

### 2.5 Mevcut PDF üzerine yerleştirme (`pdf-overlay`)

```ts
interface OverlayTemplate {
  baseFileId: string
  pages: Array<{ index: number; widthPt: number; heightPt: number }>
  placements: Placement[]
  acroForm?: { mapping: Record<string /* PDF alan adı */, Binding>; flatten: boolean }
  font: { family: 'sans' | 'serif' | 'mono'; sizePt: number; color: string }
}
interface Placement {
  id: string; page: number
  rect: { xPt: number; yPt: number; wPt: number; hPt: number }   // sol-alt köken (PDF koordinatı)
  binding: Binding
  align: 'left' | 'center' | 'right'; fit: 'shrink' | 'wrap' | 'clip'
  fontSizePt?: number
  charSpacingPt?: number                   // kutucuklu alanlar (TCKN kutuları) için harf aralığı
}
type Binding =
  | { kind: 'field'; key: DataKey; format?: 'date:dd.MM.yyyy' | 'upper' | 'digits' | string }
  | { kind: 'expr'; expr: Expr }
  | { kind: 'check'; key: DataKey; equals: string | boolean; mark: 'x' | 'check' | 'fill' }
  | { kind: 'image'; key: DataKey }          // imza, fotoğraf
  | { kind: 'qr'; content: 'verify' | Expr }
```

- Yükleme: PDF en fazla 20 MiB, 50 sayfa; şifreli PDF reddedilir; `rasterize` ile istek kapsamında 120 dpi sayfa görüntüleri.
- Geometri: Sayfa indeksleri sıfır tabanlı ve sıralıdır. Dikdörtgen, kırpılmış ve döndürülmüş sayfanın sol alt köşesine göre puan cinsinden tanımlanır ve sayfanın içinde kalır. Her yerleşimin kimliği şablon içinde benzersizdir. İfade bağları geçerli WFX sözdizimi taşır. Bkz. [ADR 0528](../../adr/0528-pdf-overlay-source-geometry.md).
- Yerleşim editörü: sayfa görüntüsü üzerinde dikdörtgen çizme/taşıma/boyutlandırma, ızgaraya yapışma (1 mm), bağlama seçici, kutucuklu alan modu (kutu sayısı ve aralığı verilince `charSpacingPt` hesaplanır), çoklu sayfa. İşaretçi, seçili rasterın piksel boyutundan bağımsız olarak sayfanın fiziksel puanlarına çevrilir. Çizim ve düzenleme 1 mm adım kullanır. Sayfa sınırı taşmayı önler. Bkz. [ADR 0550](../../adr/0550-overlay-editor-physical-geometry.md). Karakter kutuları sayı veya fiziksel aralıkla ayarlanır ve sayfada kılavuz çizgileri gösterilir. Bkz. [ADR 0557](../../adr/0557-overlay-placement-typography.md).
- Basım: Kaynağın görünen kırpma alanı yeni PDF sayfasının çizimi olur. Yerleşim, sayfanın döndürülmüş görünümünden PDF çizim koordinatlarına çevrilir. Kutucuk modu karakterleri tek tek ortalar, yazıyı kutu içine küçültür ve kutu sayısında durur. Bkz. [ADR 0531](../../adr/0531-pdf-overlay-coordinates-and-boxes.md).
- Metin sığdırma: Küçültme açık satırları korur, satırlama sözcükleri bölebilir, kırpma yazı boyutunu korur. Metin her modda yerleşim alanıyla kırpılır. Bkz. [ADR 0535](../../adr/0535-pdf-overlay-text-fit.md).
- Bağ çözümleme: Alan biçimi, kesin eşitliğe bağlı işaret, görsel alan anahtarı ve WFX/QR sonucu basılabilir kapsamdan çözülür. WFX bütün belgede tek bütçe kullanır. Görsel baytları ve doğrulama adresi belge işçisinden gelir. Bkz. [ADR 0536](../../adr/0536-pdf-overlay-bindings.md). Düzenleyici seçili kutunun bağını ve yerel alan biçimini yönetir. Bkz. [ADR 0555](../../adr/0555-overlay-position-bindings.md).
- AcroForm: Alan adı, tür, salt okunur durum ve seçenekler `pdf-lib` ile okunur. Normalleştirilmiş ad ve Levenshtein uzaklığı tek bir eşleme önerisi üretebilir. Kullanıcı onaylar ve doldurma sonrası `flatten` uygulanır. Bkz. [ADR 0534](../../adr/0534-pdf-overlay-acroform-field-suggestions.md). Kaynak çalışma alanında öneri, kullanıcı uygula eylemini seçene kadar eşleme yazmaz. Bkz. [ADR 0558](../../adr/0558-overlay-acroform-editor.md).
- Elle çizim: Metin, vektör işaret, oranı korunan yerel PNG/JPEG görseli ve boşluk çevrili QR, yerleşim sırasıyla sayfa üzerinde basılır. Bkz. [ADR 0539](../../adr/0539-pdf-overlay-manual-drawing.md).
- AcroForm doldurma: Eşlenmiş metin, onay kutusu ve seçim alanları önce tür ve izin açısından doğrulanır. Eşlenmiş boş değer temizlenir. Alan görünümleri güncellenir, sonra sayfa çizimine düzleştirilir. Bkz. [ADR 0538](../../adr/0538-pdf-acroform-fill-and-flatten.md).
- Birleşik çıktı: Saklanan sayfa ölçüleri kaynak PDF ile karşılaştırılır. AcroForm sayfa çizimine işlendiğinde elle yerleşimler aynı basılabilir kapsamdan belge sırasıyla uygulanır. Kutucuklu metinde gömülü glifin gerçek sınırları kullanılır. Bkz. [ADR 0541](../../adr/0541-pdf-overlay-binary-output.md). Belge işçisi seçilen sürümü aynı formun özel kaynağı ve basılabilir yanıt kapsamıyla üretir. Bkz. [ADR 0554](../../adr/0554-overlay-document-jobs.md). Yayımlanmış yerleşim ve formun varsayılan yerleşimi aynı ikili baskı hazırlığıyla prova edilir. Bkz. [ADR 0556](../../adr/0556-overlay-template-previews.md). Yayımlanmamış yerleşim aynı akışta geçici olarak prova edilir. Bkz. [ADR 0559](../../adr/0559-overlay-draft-proofs.md).
- Eklenti kaydı: Kaynak inceleme, doğrulanmış varlık planı ve ikili PDF üretimi sunucu SDK'sındaki `pdfOverlays` katkısıyla çağrılır. Bkz. [ADR 0542](../../adr/0542-pdf-overlay-provider-registration.md). Kaynak denetimi tanımı PDF'in görünür sayfaları ve yazılabilir alanlarıyla karşılaştırır. Bkz. [ADR 0552](../../adr/0552-overlay-template-source-validation.md).
- Özel kaynak: PDF aynı formun özel deposuna kabul edilir. Yönetici kaynak durumunu görür. Sayfa ve AcroForm bilgisi yalnız temiz ve özeti eşleşen kaynaktan çıkarılır. Bkz. [ADR 0544](../../adr/0544-private-pdf-overlay-source-files.md). Yerleşim şablonu aynı formun doğrulanmış kaynağıyla sürümlenir. Bkz. [ADR 0553](../../adr/0553-versioned-overlay-templates.md).
- Önizleme geometrisi: Yalnız seçilen kaynak sayfa, görünür alanı ve fiziksel birimiyle yeni PDF sayfasına aktarılır. Böylece raster ile yerleşim koordinatları aynı ölçüde kalır. Bkz. [ADR 0546](../../adr/0546-overlay-preview-normalization.md).
- Önizleme ucu: İstenen sayfa özel PNG olarak 120 DPI ile verilir. Form ve kuruluş izni, etkin sağlayıcı ve kaynak dosyanın özeti her istekte doğrulanır. Görünüm akışı bulunmayan PDF alanı boş aktarılır. Sayfa görüntüsü sunucuda istekler arasında önbelleğe alınmaz. [ADR 0547](../../adr/0547-private-overlay-page-previews.md) · [ADR 1271](../../adr/1271-render-private-pdf-previews-per-request.md)
- Kaynak çalışma alanı: Belge tasarımcısından yükleme, kaynak ve sayfa seçimi, AcroForm bilgisi ve temiz kaynak için özel PNG açılır. Blok taslağında yayımlanmamış düzenleme varsa görünüm değiştirmeden önce onay istenir. Bkz. [ADR 0549](../../adr/0549-overlay-source-workspace.md). Etkin eklentinin builder girişi seçili sayfada fare, dokunma ve klavye ile yerleşim düzenler. Kaynak ve sayfa değişikliği açık düzenlemeleri korur. Bkz. [ADR 0551](../../adr/0551-overlay-placement-canvas.md). Çalışma alanı, geçerli tanımın ilk ve sonraki sürümlerini yayımlar ve yayımlanmış provayı indirir. Bkz. [ADR 0560](../../adr/0560-overlay-editor-publication.md). Aktif yerleşim şablonları çalışma alanından açılır. Doğrudan bağlantı seçili şablonu ve özel kaynağını yeniden açar. Bkz. [ADR 0562](../../adr/0562-reopen-overlay-templates.md). Çalışma alanında yayımlanmamış tanım, örnek veya yetkili kayıtlı yanıtla sayfalı baskı provasına açılır. Bkz. [ADR 0564](../../adr/0564-overlay-draft-proof-control.md).
- Yazı tipi gömme: Çağıranın sağladığı Noto verisi `pdf-lib` ve `@pdf-lib/fontkit` ile alt küme olarak gömülür. Yazı tipi karakteri kapsamıyorsa çıktı başarıyla tamamlanmış sayılmaz. Bkz. [ADR 0533](../../adr/0533-pdf-overlay-unicode-fonts.md).

### 2.6 PDF/A

- Hedef: PDF/A-2b. Son işlem (pdf-lib): XMP metaverisi (`pdfaid:part=2`, `conformance=B`), sRGB `OutputIntent` (ICC profili paketle gelir), belge bilgi sözlüğü ile XMP tutarlılığı, şifreleme yok.
- Chromium çıktısındaki şeffaflık ve font gömme durumu veraPDF ile CI'da doğrulanır (`P4-T09`). Otomatik yerleşim provası Türkçe ve RTL içerik, çoklu sayfa ve doğrulama QR'ı örneklerini kapsar (ADR 0543). Uyumsuzluk kalırsa ADR yazılır ve `pdfa` bayrağı sadece doğrulanabilen şablon türlerinde etkinleşir.

### 2.7 Doğrulama

- `verify_code`: 10 karakter Crockford base32 (rastgele, ~50 bit), QR içeriği `<publicUrl>/v/<code>`.
- `/v/:code` sayfası: tenant adı ve logosu, form başlığı, submission numarası, belge tarihi, SHA-256, durum (geçerli / iptal edildi). **Kişisel veri gösterilmez.**
- "Elimdeki PDF'i doğrula": tarayıcıda SHA-256 hesaplanır (Web Crypto), sadece hash sunucuya gönderilir → eşleşme sonucu. Dosya yüklenmez.
- İptal: `POST /documents/:id/revoke` (sebep zorunlu, audit).

### 2.8 Kullanım noktaları

- Teşekkür ekranında "PDF indir" (`confirmation.showPdfDownload`): belge varsayılan şablonla üretilir, dolduranın oturumuna 1 saatlik imzalı link. Varsayılan onay mesajının PDF ayarı form düzenleyicisinin Baskı sekmesindedir. Bkz. [ADR 0566](../../adr/0566-editor-receipt-pdf-toggle.md). Gerçek yanıtın kabulüyle iş tek seferde kuyruğa alınır ve o revizyona sabitlenir. Bkz. [ADR 0565](../../adr/0565-respondent-receipt-pdf-job.md). Durum ve indirme, kabul edilen yanıtın sahibi olan oturumla doğrulanır. Bkz. [ADR 0567](../../adr/0567-respondent-receipt-pdf-download.md). Teşekkür ekranı işin durumunu izler ve hazır PDF’yi kullanıcı eylemiyle indirir. Güncel istemci imzayı HTTP başlığında taşır ([ADR 1194](../../adr/1194-send-receipt-download-grants-in-headers.md)). Bkz. [ADR 0570](../../adr/0570-receipt-pdf-control.md).
- Alındı e-postasında PDF eki (`notifications.respondentReceipt.includePdf`). SMTP, hazırlanmış tek PDF ekini 8 MiB sınırında gönderir. Bkz. [ADR 0568](../../adr/0568-smtp-prepared-pdf-attachment.md). Doğrulanmış alıcı için alındı e-postası, belge işi sonuçlanınca gönderilir. Bkz. [ADR 0572](../../adr/0572-verified-receipt-pdf-attachment.md). PDF eki form düzenleyicisinin Bildirimler penceresinden ayarlanır. Bkz. [ADR 0573](../../adr/0573-builder-receipt-pdf-setting.md).
- Inbox detay çekmecesinde belgeler sekmesi: üret, önizle, indir, iptal, yeniden üret. Üretim yeteneği yayımlanmış varsayılan şablon ve etkin sağlayıcıyla belirlenir. Bkz. [ADR 0561](../../adr/0561-response-document-generation-availability.md). Önizleme arşivdeki aynı PDF’nin sayfalarını yetkili kullanıcıya özel görüntüler olarak açar. Bkz. [ADR 0563](../../adr/0563-stored-document-preview.md). Yeniden üretme seçilen belgenin şablon sürümünü yeni bir belge işinde kullanır. Bkz. [ADR 0569](../../adr/0569-regenerate-stored-document.md).
- Toplu üretim: seçili/filtrelenmiş submission'lar için iş; `merge: true` ise pdf-lib ile tek PDF, değilse ZIP. PDF birleştirme her girdiyi ayrı işler ve çıktı çapraz referanslarını geçici özel dosyada tutar. İstek yetkili seçimi ve şablonu dondurur. Çıktı özel depoda saklanır. Bkz. [ADR 0571](../../adr/0571-stream-merged-pdf.md) ve [ADR 0574](../../adr/0574-private-batch-document-production.md). Yanıt listesindeki belge eylemi seçili yanıtları veya uygulanan filtreyi kullanır. Paket durumu sayfa yenilendiğinde geri gelir. Bkz. [ADR 0575](../../adr/0575-inbox-document-batch-controls.md).
- Varsayılan şablon çözümü: `print.defaultTemplateId` → yoksa otomatik yerleşim.
- Ayrı API ve işçi kurulumunda PDF önizlemesini çalıştıran renderer işçiye bağlıdır. Yetki ve veri hazırlama API'de kalır. Kuruluşun aynı içerik veritabanında şifreli ve süreli önizleme verisi kullanılır. HTTP yanıtı mevcut özel PDF veya PNG biçimindedir. [ADR 1585](../../adr/1585-restore-document-previews-on-helm.md)

## 3. Görevler

### P4-T01 — Renderer sidecar
- [x] Durum
- Bağımlılık: Faz 3, P4-T01a, P4-T01b, P4-T01c
- Referans: §2.2
- Dosyalar: `apps/renderer/*`, `deploy/renderer.Dockerfile`, `deploy/docker-compose.yml`
- İş: HTTP servis, Chromium havuzu, ağ engelleme, JS kapalı, varlık enjeksiyonu, `rasterize` (`pdftoppm`), font paketleri, kimlik, sağlık ucu, kaynak limitleri.
- Kabul kriterleri: HTML içindeki dış `<img src="https://...">` yüklenmez (ağ istek sayısı 0); 50 eş zamanlı istek kuyruklanır, bellek sabit.

### P4-T01a — Yalıtılmış Chromium PDF HTTP ucu
- [x] Durum
- Bağımlılık: Faz 3
- Referans: §2.2, `04 §10`, ADR 0474
- Dosyalar: `apps/renderer/*`, çalışma alanı kilidi
- Kabul kriterleri: Yetkili istek A4 PDF üretir. JavaScript ve dış ağ kapalıdır. Göreli varlıklar yalnız ilgili istekten okunur. 50 istek, sınırlı eşzamanlılıkla tamamlanır.
- Doğrulama: Kilitli Chromium ile üç test geçti. Dört etkin iş sınırında 50 PDF üretildi, dış görsel alıcısına sıfır istek ulaştı ve bağlamlar kapandı. Ayrı loopback HTTP provasında sistem Chrome'u sandbox açıkken Türkçe, tek sayfalık A4 üretti. `pnpm verify --maxWorkers=2` ile 2092 test geçti.

### P4-T01b — Raster görüntüleme ve Compose dağıtımı
- [x] Durum
- Bağımlılık: P4-T01b1, P4-T01b2
- Referans: §2.2, ADR 0474
- Dosyalar: `apps/renderer/*`, `deploy/renderer.Dockerfile`, `deploy/docker-compose.yml`
- Kabul kriterleri: Sayfa seçimi ve DPI ile PNG üretilir. İmaj Chromium ve Poppler ile çalışır. İç ağ ve konteyner kaynak sınırları doğrulanır.

### P4-T01b1 — PDF sayfalarını Poppler ile görüntüye dönüştür
- [x] Durum
- Bağımlılık: P4-T01a
- Referans: §2.2, ADR 0474
- Dosyalar: `apps/renderer/*`
- Kabul kriterleri: Yetkili istek, geçerli PDF'nin istenen sayfalarını belirtilen DPI ve sıra ile döndürür. Geçersiz PDF ve sayfa reddedilir. Geçici girdi temizlenir.
- Doğrulama: İki sayfalı PDF, 72 ve 144 DPI'da beklenen PNG boyutlarıyla döndü. Sıra, kimlik doğrulama, geçersiz PDF ve sayfa numarası denetlendi. Prova sonrası geçici giriş dizini kalmadı. Poppler provası etkin `pnpm verify --maxWorkers=2` ile 2094 test geçti.

### P4-T01b2 — Renderer imajını ve iç ağı doğrula
- [x] Durum
- Bağımlılık: P4-T01a
- Referans: §2.2, ADR 0474, ADR 0476
- Dosyalar: `deploy/renderer.Dockerfile`, `deploy/docker-compose.yml`, `deploy/renderer-smoke.sh`
- Kabul kriterleri: İsteğe bağlı Compose hizmeti host'a port açmadan çalışır. Chromium sandbox'ı, Poppler, yazı tipleri ve bellek sınırı doğrulanır.
- Prova: `deploy/renderer-smoke.sh` kendine ait Compose kurulumunda sağlık, ağ ve kaynak sınırlarını kontrol eder. İki turda 50 eşzamanlı PDF isteği çalıştırır ve özel ağ üzerinden PNG alır. Hazır bir imaj `WRONGFORM_RENDERER_IMAGE` ile, geçici prova için onaylanmış yerel seccomp profili `WRONGFORM_RENDERER_SMOKE_SECCOMP_PROFILE` ile seçilebilir.
- Doğrulama: Docker 29.10 amd64 üzerinde ayrı Compose kurulumu onaylı dar profille sağlıklı başladı. Port yayımlanmayan iç ağda 101 PDF ve bir PNG üretildi. Bellek ısınma sonrası 159 MiB, iki yük turundan sonra 186 ve 195 MiB, zirvede 245 MiB ölçüldü. 1 GiB bellek sınırı, 256 süreç, salt okunur kök ve boş capability kümesi doğrulandı. Chromium çıktı sürecinde iç içe PID ad alanları ve iki seccomp filtresi gözlendi. Poppler ve Noto paketleri ayrı imaj provasını geçti.
- Genel doğrulama: `pnpm verify --maxWorkers=2` ile 2093 test geçti.

### P4-T01c — Hazır olmayan renderer'da belge işini başlatma

- [x] Durum
- Bağımlılık: P4-T01a, P4-T01b
- Referans: §2.2, ADR 0474, ADR 1597
- Dosyalar: renderer başlangıcı, HTTP hazırlık denetimi ve testler
- Kabul kriterleri: Kimlik kontrolü önce uygulanır. Hazır olmayan renderer yeni isteği gövdesini okumadan, bekleyen isteği işe başlamadan 503 ile reddeder. Başlangıç günlüklerinde sır veya hata yığını olmadan başarısız aşama görülür.
- Doğrulama: Üç HTTP testi kimlik denetimini, okunmayan gövdeyi ve bekleme sırasında hazırlığını kaybeden iki isteği sınadı. Paketlenmiş imajda dört başlangıç arızası yalnız ilgili aşamayı yazdı. Onaylı geçici Compose profiliyle 101 sandbox'lı PDF ve bir PNG üretildi. Standart Kind çalıştırıcısında renderer günlüğü Chromium sandbox başlangıç hatasını doğruladı.

### P4-T01d — PDF iptal provasına Chromium test süresi tanı

- [x] Durum
- Bağımlılık: P4-T01a, P4-T01c
- Referans: §2.2, ADR 1612
- Dosyalar: gerçek Chromium PDF testi ve faz kanıtı
- Kabul kriterleri: Test 15 saniyelik çalışma payıyla `504` sonucunu, sonraki başarılı PDF yanıtını ve bağlamların kapanmasını doğrular. İstek zaman aşımı, kuyruk sınırı ve sürüm performans eşikleri geçerlidir.
- Doğrulama: GitHub kaynak işi önceki beş saniyelik Vitest sınırına takıldı. Yerelde Chromium ve Poppler ile beş test geçti. İptal edilen istek `504` döndürdü, sonraki yanıt geçerli PDF başlığını taşıdı ve Chromium bağlamı kalmadı. [GitHub kaynak işi](https://github.com/ersinkoc/WrongForm/actions/runs/50430179232/job/155601673163)

### P4-T01e — Renderer hazır olmadan PDF ve PNG üretimini doğrula

- [x] Durum
- Bağımlılık: P4-T01c
- Referans: §2.2, ADR 1615
- Dosyalar: renderer başlangıcı, testleri ve Helm kurulum kılavuzu
- Kabul kriterleri: Sentetik bir PDF ve PNG başarıyla üretildikten sonra dinleyici açılır. Chromium PDF veya Poppler arızası HTTP portunu kapalı tutar, tarayıcıyı kapatır ve yalnız ilgili aşamayı kaydeder.
- Doğrulama: Dört başlangıç testi dinleyici sırasını, Chromium ve Poppler hatalarını ve geçersiz PNG'yi sınadı. Paketli imaj onaylı geçici Compose profiliyle 101 PDF ve bir PNG üretti. Poppler'ın çalıştırılamadığı aynı imaj yalnız raster aşamasını yazıp 1 koduyla çıktı. Standart Kind politikasında Chromium sandbox başlangıcı reddedildi ve Service için hazır uç oluşmadı. Ayrı Helm belge kabulü P7-T14h kapsamında açık.

### P4-T02 — `pdf-chromium` ve belge servisi
- [x] Durum
- Bağımlılık: P4-T01, P4-T02a, P4-T02b, P4-T02c, P4-T02d, P4-T02e, P4-T02f, P4-T02g, P4-T02h, P4-T02i, P4-T02j
- Referans: §2.1, `03 §7`, `07 §4.7`
- Dosyalar: `plugins/pdf-chromium/*`, `apps/server/src/services/documents/*`, migration (document_templates, document_template_versions, documents)
- İş: `pdfRenderers` registry'si, `PrintModel` kurulumu (engine ile durumun yeniden üretilmesi), hook'lar, render işi, dosya ve belge kaydı, verify code, event, API uçları.
- Kabul kriterleri: Aynı submission + şablon versiyonu iki kez üretildiğinde içerik aynı (zaman damgası metaverisi sabitlenir), SHA-256 kaydı doğru.
- Doğrulama: Aynı yanıt ve şablon sürümü için iki belge işi eş baytlar üretti. PostgreSQL kaydındaki ve `document.generated` olayındaki SHA-256, özel depodan indirilen çıktıyla eşleşti.

### P4-T02a — Belge ve şablon sürümü depolaması
- [x] Durum
- Bağımlılık: Faz 3
- Referans: §2.1, `03 §7`, ADR 0475
- Dosyalar: çekirdek migration, Drizzle şema eşlemesi ve PostgreSQL provaları
- Kabul kriterleri: Etkin şablon sürümünün, yanıtın ve özel PDF dosyasının kuruluşu yabancı anahtarlarla korunur. Silinmiş yanıta belge eklenemez. Mevcut yanıt saklama işi belge ilişkisini gerçek tablolarla kaldırır.
- Doğrulama: 65 çekirdek tablo için PostgreSQL migration ve RLS provası geçti. Uygulama rolü aynı kuruluşta şablon, sürüm ve belge ekledi. Geçersiz etkin sürüm, kuruluş dışı temel PDF, yanlış dosya sahibi ve silinmiş yanıt reddedildi. Saklama provası gerçek belge ilişkisini ve özel dosyasını kaldırdı. `pnpm verify --maxWorkers=2` ile 2093 genel test geçti.

### P4-T02b — PDF sağlayıcı kaydını doğrula
- [x] Durum
- Bağımlılık: P4-T02a
- Referans: §2.2, `06 §4`
- Dosyalar: çekirdek katkı kataloğu, eklenti kurulum bağlamı ve testleri
- Kabul kriterleri: Yalnız bildirilen katkı kurulum sırasında PDF sağlayıcısı kaydeder. Kayıt, geçerli yapılandırma şeması ve render işlevi taşır. İsteğe bağlı raster işlevi doğrulanır. Kuruluştaki seçim etkin eklentilerle sınırlıdır.
- Doğrulama: Geçersiz sağlayıcı, bildirimsiz ve geç kayıt reddedildi. Etkin kuruluş sağlayıcıyı seçebildi. `pnpm verify --maxWorkers=2` ile 2094 test geçti.

### P4-T02c — Belge işçisinin özel renderer bağlantısı
- [x] Durum
- Bağımlılık: P4-T01, P4-T02b
- Referans: §2.2, `06 §7`, ADR 0477
- Dosyalar: `plugins/pdf-chromium/*`, sunucu renderer taşıması ve kurulum yapılandırması
- Kabul kriterleri: Bağlantı yalnız sabit kurulum hedefinde PDF üretimi ve rasterizasyonu çalıştırır. İstek iptali aktarılır. Yönlendirme ve özel adres aralığı dışındaki DNS yanıtları reddedilir. Ayar eklentinin veya kuruluşun seçtiği hedeflerden bağımsızdır.
- Doğrulama: Paketlenmiş `pdf-chromium/chromium`, ayrı Compose kurulumunda özel renderer üzerinden bir Türkçe A4 PDF ve ondan 120 DPI PNG üretti. Sağlayıcı yalnız etkin deneme kuruluşunda listelendi. Varsayılan Compose kurulumunda iki tarayıcı yanıtı, iki alındı e-postası, imzalı webhook ve XLSX çıktısı doğrulandı. `pnpm verify --maxWorkers=2` ile 2099 test geçti.

### P4-T02d — Yanıtın baskı modelini kur
- [x] Durum
- Bağımlılık: P4-T02a, P4-T02b
- Referans: §2.1, `03 §5-6`, `04 §5, §8-10, §12`, ADR 0478
- Dosyalar: `apps/server/src/services/documents/print-model*`, `apps/server/src/services/submissions/submission-engine.ts`, sunucu ve çekirdek dışa aktarımları, PostgreSQL yanıt provaları
- Kabul kriterleri: Aynı kaynak model yeniden kurulduğunda kurallar ve sihirbaz rotası aynı sonucu verir. Kuruluş dışındaki, silinmiş ve anonimleştirilmiş yanıtlar alınmaz. Artık bulunmayan bir yayın eklentisi yerine güncel paket seçilmez.
- Doğrulama: Üç model testi ve üç PostgreSQL yanıt testi geçti. Uygulama rolü, ikinci sürüm yayımlandıktan sonra birinci sürümün A4 ayarını okudu. Başka kuruluş, yanlış çalışma alanı ve anonimleştirilmiş yanıt reddedildi.

### P4-T02e — Chromium PDF zaman metaverisini sabitle
- [x] Durum
- Bağımlılık: P4-T01, P4-T02c
- Referans: §2.1-2.2, ADR 0479
- Dosyalar: `apps/renderer/*`, PDF sağlayıcı SDK sözleşmesi ve çekirdek taşıma testi
- Kabul kriterleri: Aynı HTML, kaynak metaveri tarihi ve sayfa ayarları, ayrı Chromium bağlamlarında aynı PDF baytlarını üretir. PDF metaverisinde kaynak tarih yer alır ve çıktı rasterize edilebilir.
- Doğrulama: Paketlenmiş sağlayıcı farklı saniyelerde aynı SHA-256 ile iki Türkçe A4 PDF üretti. Her iki tarih alanı kaynak anını gösterdi ve ilk PDF 120 DPI PNG'ye dönüştürüldü. Ayrı sandbox açık yük provasında 101 PDF ve bir PNG üretildi. Bellek zirvesi 250 MiB oldu.

### P4-T02f — Üretilen PDF'yi özel depoya yayımla
- [x] Durum
- Bağımlılık: P4-T02a, P4-T02d, P4-T02e
- Referans: §2.1, `03 §7`, `06 §6`, ADR 0480
- Dosyalar: `apps/server/src/services/documents/publish-output.ts`, çekirdek olay kataloğu, PostgreSQL belge testleri
- Kabul kriterleri: Yalnız aynı kuruluşun, çalışma alanının ve yanıt revizyonunun geçerli şablon sürümü yayımlanır. İş tekrarında aynı belge ve dosya kimlikleri kullanılır. Özel PDF, dosya kaydı, belge kaydı ve tamamlanma olayı aynı yayımın parçasıdır. Değişen veya anonimleştirilen yanıtla ve eksik depolama çıktısıyla belge açılamaz.
- Doğrulama: PostgreSQL ve yerel özel depo provasındaki eksik çıktı kayda dönüşmedi. Eşzamanlı tekrarlar tek belge, tek dosya ve tek `document.generated` olayı bıraktı. `pnpm verify --maxWorkers=2` ile 2103 test geçti.

### P4-T02g — Yanıt belgeleri için özel indirme uçları
- [x] Durum
- Bağımlılık: P4-T02a
- Referans: §2.1, §2.8, `07 §4.7`, ADR 0481
- Dosyalar: `apps/server/src/services/documents/read-routes.ts`, dosya imzası ve HTTP kaydı, belge erişimi provaları
- Kabul kriterleri: Yalnız etkin yanıtın kuruluş ve çalışma alanı kapsamındaki okuyucu liste, ayrıntı ve indirme alır. İndirmenin imzası, oturum ve güncel izinler doğrulanır. İptal edilen, silinen veya anonimleşen kaynaklara ait dosya sunulmaz.
- Doğrulama: PostgreSQL HTTP provasında PDF ve byte aralığı sunuldu. İmzasız istek, oturumsuz istek, genel dosya ucu, geri alınmış izin, iptal ve anonimleştirme durumları erişim vermedi.

### P4-T02h — Yanıttan otomatik baskı girdisini üret
- [x] Durum
- Bağımlılık: P4-T02c, P4-T02d, P4-T02e
- Referans: §2.1-2.3, `04 §10`, ADR 0482
- Dosyalar: `packages/renderer/src/print/*`, `apps/server/src/services/documents/automatic-print*`, ilgili çalışma alanı tanımları ve CodeGuardian import kuralı
- Kabul kriterleri: Yayımlanmış sayfa ve alan sırası, section düzeni, izinli tekrar satırları, yayın dili ve kâğıt ayarı PDF girdisine yansır. Gizli, pasif, erişilmeyen ve hassas alanlar basılmaz. Kullanıcı metni HTML olarak yorumlanmaz. Kaynağın oluşturma tarihi taşıma girdisine eklenir.
- Doğrulama: Metin kaçışı, etiketler, tekrar satırı ve alan eleme testi geçti. Otomatik yerleşim çıktısı paketlenmiş sağlayıcıyla sandbox açık Chromium üzerinde aynı SHA-256 ile iki Türkçe A4 PDF ve bir PNG üretti.

### P4-T02i — Otomatik PDF isteklerini sıraya al ve çalıştır
- [x] Durum
- Bağımlılık: P4-T02f, P4-T02g, P4-T02h
- Referans: §2.1, §2.8, `03 §7`, `07 §4.7`, ADR 0483
- Dosyalar: çekirdek migration, Drizzle şema eşlemesi, `apps/server/src/services/documents/`, yapılandırılmış sunucu ve PostgreSQL provaları
- Kabul kriterleri: Yetkili oluşturma isteği 202 ile kalıcı iş kimliği döndürür. Aynı idempotency anahtarı aynı işi döndürür. İş yanıt revizyonu ve şablon sürümünü doğrular, PDF'yi özel sağlayıcıdan alır ve hazır durumunu dosya ile aynı işlemde yayımlar. Yetki değişikliği sonucu yayımlatmaz. İş durumuna yanıt kapsamıyla erişilir.
- Doğrulama: Gerçek PostgreSQL ve pg-boss ile istek 202 döndü, tekrar aynı işi aldı ve iş dosyayı hazır yayımladı. Değişen revizyon üretimden önce, geri alınan yetki ise yayım sırasında işi durdurdu. 66 tablo için Drizzle eşlemesi ve kuruluş izolasyonu provası geçti.

### P4-T02j — Üretim öncesi ve sonrası belge hook'ları
- [x] Durum
- Bağımlılık: P4-T02i
- Referans: §2.1, `06 §5`, ADR 0484
- Dosyalar: belge işçisi, SDK hook sözleşmesi ve PostgreSQL iş provaları
- Kabul kriterleri: Yalnız etkin eklentiler hook'a katılır. Baskı seçenekleri doğrulanır ve çıktı baytları sınırlandırılır. Veto ve geçersiz sonuçlar dosya yayımlatmaz. Başarılı PDF özeti, hook'lar sonrası indirilen baytlarla aynıdır.
- Doğrulama: Etkin hook sağlayıcının yönünü değiştirdi, devre dışı hook çalışmadı. Geçersiz kenar boşluğu, veto ve PDF olmayan çıktı yayımlanmadı. Gerçek işçi ve depo provası indirilen baytları ve kaydedilen özeti doğruladı. `pnpm verify --maxWorkers=2` ile 2109 genel test ve 6 süre testi geçti.

### P4-T03 — Printer'lar ve otomatik yerleşim
- [x] Durum
- Bağımlılık: P4-T02, P4-T03a, P4-T03b, P4-T03c, P4-T03d, P4-T03e, P4-T03f, P4-T03g, P4-T03h, P4-T03i, P4-T03j, P4-T03k, P4-T03l, P4-T03m
- Referans: §2.3, `04 §14`, P3-T20, ADR 0493
- Dosyalar: `packages/renderer/src/print/*`, `plugins/core-fields/src/print/*`, `plugins/core-display/src/print.tsx`, `plugins/locale-tr/src/print.tsx`
- İş: yazdırma bileşenleri, grid, section, repeat tablo/blok, dosya ve imza gömme, boş alan politikası, sayfa kırılımları.
- Kabul kriterleri: `04 §14` örneği ve P3-T20 formu için referans PDF'ler üretilir ve görsel regresyon testi kurulur.
- Doğrulama: Dört PDF testi, `04 §14` ve P3-T20 referanslarını gerçek A4 çıktısında karşılaştırdı. Ek alan provasında saat dilimi, tutar, adres, seçim ve hesaplanan değerler doğrulandı. İki PostgreSQL belge testi ile `pnpm verify --maxWorkers=2` geçti.

### P4-T03a — Tekrar gruplarını PDF tablosuna yerleştir
- [x] Durum
- Bağımlılık: P4-T02
- Referans: §2.3, `04 §6.1, §10`, ADR 0486
- Dosyalar: `packages/renderer/src/print/*`, otomatik PDF giriş testi
- Kabul kriterleri: Tablo görünümü şema sırasını ve sayfada tekrarlanabilir başlıkları korur. Kart görünümü mevcut numaralı blokları kullanır. Satır bazındaki kural durumu ve `showEmpty` uygulanır. Hassas, gizli ve devre dışı hücreler metni ya da etiketiyle çıktıya sızmaz.
- Doğrulama: Otomatik baskı testleri sütun hizasını, boş alan seçeneğini ve satır kapsamını doğruladı. Sandbox açık Chrome provasındaki 110 satır dört A4 sayfasına yayıldı. Her sayfada aynı iki başlık, her satır bir kez ve şema sırasıyla yer aldı. Gizli hücre PDF metninde bulunmadı. `pnpm verify --maxWorkers=2` ile 2110 genel test ve 6 süre testi geçti.

### P4-T03b — Alanın dışa aktarma hücrelerini otomatik PDF'de kullan
- [x] Durum
- Bağımlılık: P4-T03a
- Referans: §2.3, `04 §7, §10`, `06 §3.1, §8`, ADR 0482, ADR 0487
- Dosyalar: belge işçisi, otomatik PDF girişi, `packages/renderer/src/print/*`, PostgreSQL işçi provası
- Kabul kriterleri: Nesne biçimli alanın skaler hücreleri basılır. Hücre işlevine özgün yayın özellikleri ve yanıt dili verilir. Tekrarlardaki görünürlük, seçim etiketleri, boş alan ayarı ve hassas alan politikası korunur.
- Doğrulama: PostgreSQL ve pg-boss provasında belge işçisi kilitli alan katkısının hücrelerini kullandı. HTML'de `false` ve `0` korundu. Ham nesne ve hassas alan çıktıdan çıkarıldı. Sandbox açık Chrome provasındaki A4 PDF, çekirdek biçimli metin ve adres alanlarını okunabilir satırlara dönüştürdü. `pnpm verify --maxWorkers=2` ile 2110 genel test ve 6 süre testi geçti.

### P4-T03c — Yanıt eklerini ve PNG küçük resimlerini bas
- [x] Durum
- Bağımlılık: P4-T03b
- Referans: §2.2–2.3, `03 §7`, `04 §7, §9`, ADR 0246, ADR 0477, ADR 0488
- Dosyalar: `packages/renderer/src/print/*`, belge işçisi ve PostgreSQL işçi provası
- Kabul kriterleri: Görünür ekler ad ve boyut taşır. Aynı yanıtın doğrulanmış PNG dosyası çevrimdışı küçük resim olarak PDF'e girer. Gizli, hassas, temiz olmayan, süresi dolan veya başka yanıta ait dosya baytları paylaşılmaz. Aşırı büyük ve desteklenmeyen görüntüler ad ve boyutla basılır.
- Doğrulama: PostgreSQL ve pg-boss provasında depodan yalnız aynı yanıtın temiz ve geçerli PNG eki okundu. Alan seçimi, bütünlük ve görüntü sınırları birim testlerinde doğrulandı. Çevrimdışı Chromium ile üretilen A4 belgede 480 × 268 piksel PNG gömüldü ve ek boyutları Türkçe göründü. `pnpm verify --maxWorkers=2` ile 2113 genel test ve 6 süre testi geçti.

### P4-T03d — JPEG ve WebP eklerini önizle
- [x] Durum
- Bağımlılık: P4-T03c
- Referans: §2.2–2.3, `04 §7, §9`, ADR 0488, ADR 0489
- Dosyalar: belge işçisinin varlık seçimi, görüntü boyutu kontrolleri ve PostgreSQL işçi provası
- Kabul kriterleri: Standart ve progressive JPEG, kayıplı ve kayıpsız durağan WebP ekleri çevrimdışı PDF'de görünür. Uzantı doğrulanan MIME türünden üretilir. Animasyonlu, kayıtlı biçimiyle uyuşmayan veya sınırı aşan görüntüler ad ve boyutla listelenir.
- Doğrulama: Standart ve progressive JPEG, kayıplı, kayıpsız ve şeffaf WebP baytları korundu. PostgreSQL işçisi MIME uyuşmazlığı olan eki depodan okumadı. Chromium A4 provasına PNG, progressive JPEG ve kayıpsız WebP gömüldü. Hareketli ek, ad ve boyut olarak göründü. 16 hedefli test, `pnpm verify --maxWorkers=2` ile 2119 genel test ve 6 süre testi geçti.

### P4-T03e — Formun statik içerik bloklarını bas
- [x] Durum
- Bağımlılık: P4-T03d
- Referans: §2.3, `04 §7`, `06 §3.1`, ADR 0231, ADR 0232, ADR 0490
- Dosyalar: SDK alan katkısı, statik blok şeması, `plugins/core-display/src/print-content.ts`, PDF işçisi, renderer ve provalar
- Kabul kriterleri: Kilitli yayın başlığını, yazılmış paragraf biçimini, not tonunu ve ayırıcıyı form dilinde basar. Görünmeyen, pasif, baskıda gizlenen ve atlanan bloklar çıkmaz. Paragraflarda yanıt interpolasyonu, HTML yorumlama ve bağlantı hedefi oluşmaz.
- Doğrulama: PostgreSQL işçisi özgün sürümde kayıtlı notu yayın sırasıyla bastı. Eklenti ve giriş testleri yerel dil, görünürlük, sürüm, boş paragraf ve metin kaçışını doğruladı. Paketlenmiş `core-display` ve sandbox açık Chromium A4 provasını geçti. Sekiz hedefli test, `pnpm verify --maxWorkers=2` ile 2122 genel test ve 6 süre testi geçti.

### P4-T03f — Özgün yayının içerik görsellerini bas
- [x] Durum
- Bağımlılık: P4-T03e
- Referans: §2.2–2.3, `04 §7`, `06 §3.1`, ADR 0350, ADR 0488, ADR 0489, ADR 0491
- Dosyalar: SDK baskı bloğu, `core-display` katkısı, PDF işçisi, renderer ve PostgreSQL işçi provası
- Kabul kriterleri: Görünür görsel yalnız yanıtın özgün yayınına ve çalışma alanına bağlıysa çevrimdışı PDF'ye gömülür. Hizalama ve alternatif metin korunur. Başka yayındaki, başka çalışma alanındaki, gizli veya farklı sahip türündeki dosyalar içerik görseli olarak okunmaz. Kullanılamayan görselin boş olmayan alternatif metni basılır.
- Doğrulama: PostgreSQL işçisi yalnız özgün ve görünür yayın görselini depodan okudu. Başka yayın, çalışma alanı ve dosya sahipliği provalarında alternatif metin gösterildi. Gizli görsel çıkmadı. Sandbox açık Chromium A4 belgesine 480 × 268 piksellik görüntü editördeki hizasıyla gömüldü. 20 hedefli test, `pnpm verify --maxWorkers=2` ile 2123 genel test ve 6 süre testi geçti.

### P4-T03g — Matris yanıtlarını etiketli tablo olarak bas
- [x] Durum
- Bağımlılık: P4-T03f
- Referans: §2.3, `04 §7`, `06 §3.1`, ADR 0211, ADR 0432, ADR 0492
- Dosyalar: SDK alan katkısı, matris baskı biçimi, otomatik PDF girişi ve renderer
- Kabul kriterleri: Tekli ve çoklu matris yanıtları yerelleştirilmiş yayın etiketleriyle okunur. Boş, gizli ve hassas alanların mevcut baskı kuralları uygulanır. Tablo sayfa genişliğine sığar ve uzun tabloda başlıklar tekrarlanır.
- Doğrulama: Sandbox açık Chromium, 76 matris satırını beş A4 sayfasında yayın sırasıyla bastı. Tablo başlıkları her sayfada tekrarlandı. PostgreSQL dahil 11 hedefli test, `pnpm verify --maxWorkers=2` ile 2126 genel test ve 6 süre testi geçti.

### P4-T03h — Otomatik PDF referanslarını doğrula
- [x] Durum
- Bağımlılık: P4-T03g, P3-T20
- Referans: §2.3, `04 §14`, ADR 0468, ADR 0474, ADR 0478, ADR 0482, ADR 0493
- Dosyalar: `apps/server/test/visual/*`, `apps/renderer/test/render-references.ts`, `deploy/renderer.Dockerfile`, `.github/workflows/ci.yml`, kök komutları
- Kabul kriterleri: İki sentetik form için gerçek Chromium A4 PDF üretir ve Poppler tüm sayfaları görüntüye çevirir. CI sayfa sayısını, boyutları ve piksel farkını denetler. Görünür cevaplar ve içerik basılır, hassas cevaplar çıkarılır. Fark varsa gerçek PNG ve PDF incelenebilir. Test referansa yazmaz.
- Doğrulama: Her form bir A4 sayfası üretti. Yeniden üretilen 994 × 1405 piksel PNG'ler referanslarla bayt düzeyinde eşleşti. Bilerek yanlış referans verilen sayfa %3,80 farkla başarısız oldu. `pnpm test:visual` üç testi, `pnpm verify --maxWorkers=2` 2126 genel test ve 6 süre testini geçti.

### P4-T03i — Takvim tarihlerini otomatik PDF'de yerelleştir
- [x] Durum
- Bağımlılık: P4-T03h, P2-T07a10, P2-T07a16
- Referans: §2.3, `04 §7–§9`, `06 §3.1`, ADR 0193, ADR 0210, ADR 0494
- Dosyalar: SDK ve şema baskı sözleşmesi, ortak takvim biçimlendirmesi, `plugins/core-fields/src/print/calendar.ts`, otomatik PDF ve görsel prova
- Kabul kriterleri: Tek gün ve tarih aralığı form dilindeki doldurma denetimiyle aynı görünür. Sunucu saat dilimi günü değiştirmez. Boş, geçersiz eski ve hassas değerlerin mevcut baskı kuralları korunur. ISO dışa aktarım hücreleri korunur. Görsel referans değişikliği onaydan sonra kaydedilir.
- Doğrulama: A4 metninde `20 Şub 2012` ve `11 Eyl 2016` çıktı. Tarih testleri Honolulu ve Kiritimati saat dilimlerinde geçti. Fark yalnız iki tarih satırında kaldı ve %0,086 ile görsel eşiğin altında ölçüldü. Üç PDF testi, tip ve lint kontrolleri, CodeGuardian ve altı süre testi geçti. `pnpm test --maxWorkers=1` ile 2134 genel test geçti.

### P4-T03j — Saatli tarih ve para tutarlarını otomatik PDF'de yerelleştir
- [x] Durum
- Bağımlılık: P4-T03i, P2-T07a18, P2-T07a20
- Referans: §2.3, `04 §7–§9`, `06 §3.1`, ADR 0212, ADR 0217, ADR 0495
- Dosyalar: SDK dil yardımcısı, `plugins/core-fields/src/print/*`, alan kayıtları, otomatik PDF provası
- Kabul kriterleri: Sabit IANA diliminde tarih, saat, saniye ve UTC farkı doğru basılır. Tekrarlanan yerel saatler UTC farkıyla ayırt edilir. Katılımcı saat dilimi seçeneğinde UTC açıkça gösterilir. Para, yayın dilindeki ayraçları ve kaydedilmiş kodu kullanır. En büyük güvenli alt birim tutarı yuvarlanmaz. Boş, geçersiz eski ve hassas değerlerin baskı kuralları ile ISO ve kesin ondalık dışa aktarım hücreleri korunur.
- Doğrulama: A4 çıktısındaki iki New York saati farklı UTC farklarıyla ayrıldı. Türkçe tutar `1.234,50 TRY` çıktı. 14 hedefli test, dört PDF testi, tip ve lint kontrolleri ile CodeGuardian geçti. `pnpm test --maxWorkers=2` 2138 genel testi geçti. Altı süre testi ayrı koşuda geçti.

### P4-T03k — Otomatik PDF'de ülke adres biçimlerini uygula
- [x] Durum
- Bağımlılık: P4-T03j, P3-T18d1
- Referans: §2.3, `04 §7–§9`, `06 §3.1`, ADR 0249, ADR 0422, ADR 0496
- Dosyalar: SDK baskı modeli ve alan bağlamı, özgün yayın yükleyicisi, `plugins/core-fields/src/print/address.ts`, adres denetimi ve PDF provaları
- Kabul kriterleri: Satırlar kilitli ülke şablonuna göre sıralanır. İl ve ilçenin kayıtlı kodları yanıt dilindeki etiketleriyle gösterilir. Boş, gizli ve hassas alanların mevcut baskı kuralları uygulanır. Şablon veya seçim etiketi eksik olduğunda mevcut adres metni okunabilir olarak korunur.
- Doğrulama: A4 metninde mahalle ve sokak ayrı satırlarda çıktı, ardından `34710 Kadıköy / İstanbul` ve `Türkiye` basıldı. Yedi adres testi ve dört gerçek PDF testi geçti. `pnpm verify --maxWorkers=2` 2140 genel test ve altı süre testini geçti.

### P4-T03l — Otomatik PDF'de seçili ve seçilmemiş onay kutularını göster
- [x] Durum
- Bağımlılık: P4-T03k, P2-T07a
- Referans: §2.3, `04 §7, §10`, `06 §3.1`, ADR 0497
- Dosyalar: baskı şeması ve SDK bağlamı, `plugins/core-fields/src/print/checkboxes.ts`, otomatik renderer ve PDF provaları
- Kabul kriterleri: Bayrak açıkken özgün seçenek sırası ve yerelleştirilmiş etiketler korunur. Yalnız saklanan seçimler işaretlenir. Seçeneksiz eski veya uzak kaynaklı cevap mevcut metin yolundan basılır. Bayrak kapalıyken, boş ve hassas alanlarda mevcut baskı kuralları uygulanır.
- Doğrulama: A4 çıktısında seçili seçenek işaretli kutuyla, seçilmemiş seçenek boş kutuyla basıldı. 22 hedefli test, dört PDF testi ve `pnpm verify --maxWorkers=2` ile 2143 genel test ve altı süre testi geçti.

### P4-T03m — Hesaplanan PDF alanlarını biçimlendir ve gizli türleri çıkar
- [x] Durum
- Bağımlılık: P4-T03j, P4-T03l, P2-T07a
- Referans: §2.3, `04 §7`, `06 §3.1`, ADR 0237, ADR 0251, ADR 0498
- Dosyalar: otomatik baskı seçimi, `plugins/core-fields/src/computed-format.ts`, hesaplanan alan denetimi ve PDF provaları
- Kabul kriterleri: Yalnız tasarımda kullanılan alanın etiketi ve değeri baskıdan çıkarılır, eki baskı için okunmaz. Görünür hesaplanan sayı ve para form diliyle biçimlenir. Diğer hesaplanan cevaplar mevcut metin yolu ve boş alan ayarıyla basılır.
- Doğrulama: A4 metninde hesaplanan toplam `1.234,125` çıktı, gizli tür ve gizli hesap yer almadı. Seçim testi yalnız tasarımda görünen alanın ekini dışarıda bıraktı. Dokuz hedefli test, dört PDF testi, iki PostgreSQL belge testi ve `pnpm verify --maxWorkers=2` ile 2145 genel test ve altı süre testi geçti.

### P4-T04 — Header/footer, sayfa numarası, QR, RTL
- [x] Durum
- Bağımlılık: P4-T03, P4-T04a, P4-T04b, P4-T04c
- Referans: §2.3, §2.7
- Dosyalar: `packages/renderer/src/print/{header-footer,qr}.tsx`, `packages/ui/src/qr.ts` (P3-T01'den)
- İş: şablonlar, numaralandırma, QR footer'ı, Arapça/İbranice test formu.
- Kabul kriterleri: QR telefon kamerasıyla okunabilir boyutta (≥ 18 mm) ve doğru URL'yi içerir (QR çözücü testiyle); RTL PDF referans görüntüsü.

### P4-T04a — Yapılandırılmış üstbilgi, altbilgi ve sayfa sayaçlarını bas
- [x] Durum
- Bağımlılık: P4-T03
- Referans: §2.2–2.3, `04 §10`, ADR 0474, ADR 0499
- Dosyalar: `packages/renderer/src/print/header-footer.tsx`, otomatik PDF girdisi ve gerçek Chromium PDF provaları
- Kabul kriterleri: Üstbilgi ve altbilgi baskı dilinde yinelenir. Chromium her sayfaya gerçek sayfa numarasını ve toplamı yazar. HTML ve bilinmeyen ifadeler düz metin olarak kalır. RTL yönü ve asimetrik yan kenar boşlukları doğru uygulanır. Yer ayrılan satır sayfa içeriğini kapatmaz.
- Doğrulama: Beş A4 sayfasında Türkçe üstbilgi ve 1 / 5 ile 5 / 5 arasındaki sayaçlar ayrıştırıldı. Arapça bantlar asimetrik yan boşluklarla sağdan sola basıldı. 15 hedefli test ve `pnpm verify --maxWorkers=2` ile 2147 genel test ve altı süre testi geçti.

### P4-T04b — Otomatik PDF’ye doğrulama QR’ı ekle
- [x] Durum
- Bağımlılık: P4-T04a, P4-T10b, P4-T10c
- Referans: §2.3, §2.7, `04 §10`, ADR 0502
- Dosyalar: PDF altbilgisi, belge işçisi ve çıktı yayımı, PDF ve PostgreSQL provaları
- Kabul kriterleri: `print.showQr` açıkken her sayfanın sağ altındaki en az 18 mm kare QR, kurulumun `/v/:verifyCode` adresine açılır. PDF'deki kod ve kaydedilen kod aynıdır. Çakışan kod farklı baytların yayımına yol açmaz. QR kapalıyken aynı girdinin baytları korunur.
- Doğrulama: A4 çıktısındaki sağ alt QR'ın koyu alanı 19,5 mm ölçüldü. QR, iki ayrı çözücüyle kurulumun doğrulama adresine çözüldü. Altı PostgreSQL testi kod çakışmasını, özel depoya tek yayımı ve hazır belgenin sorgulanmasını doğruladı. 18 hedefli test, `pnpm verify --maxWorkers=2` ile 2150 genel test ve altı süre testi geçti.

### P4-T04c — Varsayılan PDF üstbilgisinde form başlığını ve logoyu yinele
- [x] Durum
- Bağımlılık: P4-T04a, P4-T10d
- Referans: §2.3, `04 §10`, ADR 0504
- Dosyalar: otomatik baskı üstbilgisi, belge işçisi ve A4 provaları
- Kabul kriterleri: Yayımlanmış özel üstbilgi yoksa her fiziksel sayfada form başlığı ve mevcutsa atanmış temanın baskıya uygun logosu görünür. Açıkça boş üstbilgi kapatır. Üstbilgi kenarları yanıt yönünü izler. Görsel özel depodan doğrulanır ve oluşturucuya gömülü aktarılır.
- Doğrulama: Kullanıcının onayladığı A4 referansı güncel üreticinin çıktısıyla birebir eşleşti. Her fiziksel sayfada başlık ve gömülü logo görüldü. 23 odaklı ve görsel test, bir PostgreSQL testi, 2217 genel test ve altı süre testi geçti.

### P4-T05 — Builder Baskı görünümü
- [x] Durum
- Bağımlılık: P4-T03, P4-T05a, P4-T05b, P4-T05c, P4-T05d
- Referans: §2.3, `04 §10`
- Dosyalar: `packages/builder-react/src/print-view/*`
- İş: Baskı sekmesi (örnek değerlerle A4 önizleme, sayfa görüntüleri), baskı ayarları paneli (kâğıt, yön, kenar boşlukları, header/footer, QR, boş alanlar), node baskı bayraklarının görsel geri bildirimi, varsayılan şablon seçimi.
- Kabul kriterleri: Ayar değişikliği 2 sn içinde önizlemeye yansır (debounce + render).
- Doğrulama: Paketlenmiş editörde A5 değişikliği, hazır Chromium oluşturucusundan gelen gerçek iki sayfa görüntüsüne 587 ms'de yansıdı. Her istekte ayrı oluşturucu konteyneri başlatılan soğuk prova 2709 ms sürdü.

### P4-T05a — Baskı sekmesinde kâğıt ve şablon ayarlarını düzenle
- [x] Durum
- Bağımlılık: P4-T03
- Referans: §2.3, `04 §10`, ADR 0505
- Dosyalar: `packages/builder-react/src/print-view/*`, Builder sekmeleri ve yönetim çevirileri
- Kabul kriterleri: Baskı sekmesinde kâğıt, yön, milimetre kenarları, seçili form dilindeki üst ve alt şablonlar, boş alanlar ve QR düzenlenir. Kâğıt kılavuzu geçerli değişikliği anında gösterir. Taslak işlemleri değişen yaprak yollarına yazar ve salt okunur görünüm düzenleme vermez.
- Doğrulama: Yapılandırılmış kâğıt, üstbilgi ve QR, Chromium’da paketlenmiş editör üzerinden PostgreSQL’e yazıldı. 390 px’te sayfa taşmadan tekrar açıldı. İki bileşen testi ve `pnpm verify --maxWorkers=2` ile 2153 genel test ve altı süre testi geçti.

### P4-T05b — Kaydedilmiş taslaktan gerçek PNG önizlemesi üret
- [x] Durum
- Bağımlılık: P4-T02, P4-T03
- Referans: §2.3, `07 §4.7`, ADR 0506
- Dosyalar: taslak baskı önizleme ucu, belge motoru ve PostgreSQL provaları
- Kabul kriterleri: Yalnız aynı çalışma alanının güncel taslak revizyonu görüntülenir. Örnek değerler form motoru ve baskı süzgecinden geçer. Özel PDF oluşturucu sayfa PNG'lerini döndürür. Belge, dosya, iş veya yanıt kaydı yazılmaz. Eski revizyon 409 döner.
- Doğrulama: Gerçek PostgreSQL üzerinde yetkisiz çalışma alanı ve eski revizyon reddedildi. Önizlemeye sentetik değer girdi, hassas alan çıkarıldı ve belge, dosya, iş ve yanıt sayıları sabit kaldı. İki belge entegrasyon testi ve `pnpm verify --maxWorkers=2` ile 2153 genel test ve altı süre testi geçti.

### P4-T05c — Gerçek sayfaları ve örnek senaryoyu editörde önizle
- [x] Durum
- Bağımlılık: P4-T05a, P4-T05b
- Referans: §2.3, `04 §10`, ADR 0507
- Dosyalar: Builder Baskı sekmesi, admin istemcisi, SDK ve Chromium provaları
- Kabul kriterleri: Kâğıt ayarı kaydedildikten sonra gerçek PNG sayfaları otomatik istenir. Son değişiklikten önceki yanıt önizlemeye uygulanmaz. Çok sayfalı çıktının sayfaları gezilebilir. Kullanıcı kendi kaydettiği örnek senaryoyu seçebilir. İlk sayfa ve yükleme durumu erişilebilir olur.
- Doğrulama: Paketlenmiş editör, kaydedilen örnek senaryoyu ve güncel revizyonu gönderdi. Chromium önceki isteği iptal etti ve ikinci sayfayı çizdi. İki editör entegrasyon testi ve `pnpm verify --maxWorkers=2` ile 2154 genel test ve altı süre testi geçti.

### P4-T05d — Varsayılan şablonu seç ve alan baskı kurallarını göster
- [x] Durum
- Bağımlılık: P4-T05a, P4-T05b
- Referans: §2.3, `04 §10`, `07 §4.7`, ADR 0508
- Dosyalar: Builder Baskı sekmesi, taslak şablon seçenekleri ucu, SDK ve editör testleri
- Kabul kriterleri: Yalnız formun etkin üretim yoluyla desteklenen ve aynı kuruluşa ait şablonları seçilebilir. Otomatik varsayılana dönüş ilgili taslak anahtarını kaldırır. Özel baskı bayrakları form sırasıyla görünür ve seçilen düğüm editörde açılır.
- Doğrulama: PostgreSQL formun ortak ve yerel otomatik şablonlarını iki sayfada verdi. Erişimi olmayan kullanıcı reddedildi. Chromium şablon seçimini, varsayılana dönüşü ve bayrakların form sırasını doğruladı. `pnpm verify --maxWorkers=2` ile 2155 genel test ve altı süre testi geçti.

### P4-T06 — Tasarlanmış şablon modeli ve HTML üretimi
- [x] Durum
- Bağımlılık: P4-T03, P4-T06k
- Referans: §2.4
- Dosyalar: `plugins/pdf-designer/src/{model,evaluate,html}.ts`, `pdfElements` registry'si
- İş: `DesignedTemplate` vld şeması, blok değerlendirme (engine), HTML üretimi, eklenti elemanları.
- Kabul kriterleri: Her blok tipi için referans PDF; `conditional` ve `repeat` engine sonuçlarıyla tutarlı.
- Doğrulama: Standart ve ad alanlı blokların Chromium referansları, medya/QR doğrulaması, RTL kenar bantları ve PostgreSQL belge işi geçti.

### P4-T06a — Tasarlanmış PDF şablon modelini doğrula
- [x] Durum
- Bağımlılık: P4-T03
- Referans: §2.4, `06 §4`, ADR 0509
- Dosyalar: `plugins/pdf-designer/src/model.ts`, vld model provaları ve SDK şema dışa aktarımları
- Kabul kriterleri: Standart blokların tümü ve ad alanlı eklenti bloğu kaydetmeden önce doğrulanır. Geçersiz renk, kâğıt, genişlik ve iç içe blok sınırları reddedilir. Kâğıt, yön ve kenar değerleri ortak form baskı sözleşmesini kullanır.
- Doğrulama: Standart bloklar ve ad alanlı eklenti bloğu üç testte ayrıştırıldı. Geçersiz yerleşim, renk, iç içe blok ve toplam sayı reddedildi. Paket derlemesi, `pnpm sdk:api:check` ve `pnpm verify --maxWorkers=2` ile 2158 genel test ve altı süre testi geçti.

### P4-T06b — Koşullu ve tekrarlı baskı bloklarını WFX ile çöz
- [x] Durum
- Bağımlılık: P4-T06a
- Referans: §2.4, `05 §2, §4`, ADR 0510
- Dosyalar: `plugins/pdf-designer/src/evaluate.ts`, SDK WFX dışa aktarımları ve iç içe belge provaları
- Kabul kriterleri: Yalnız Boolean doğru koşulları açar. Repeat sırası, iç içe `$item`, `$parent` ve `$index` bağlamı ile kök alan kapsamı korunur. Yalnız çağıranın verdiği basılabilir değerler kullanılır. Yapısal genişleme ve WFX değerlendirmesi sınırlıdır.
- Doğrulama: Beş odaklı model ve WFX testi geçti. `pnpm sdk:api:check` ve `pnpm verify --maxWorkers=2` ile 2160 genel test ve altı süre testi geçti.

### P4-T06c — Tasarlanmış belgenin metin, alan ve tablo gövdesini üret
- [x] Durum
- Bağımlılık: P4-T06b
- Referans: §2.4, `05 §2, §4`, ADR 0511
- Dosyalar: `plugins/pdf-designer/src/{html,evaluate}.ts`, `packages/testing/src/pdf-visual.ts`, gövde provaları
- Kabul kriterleri: Metin, başlık, alan, ızgara, tablo, sütun, kesme, ayırıcı ve boşluk kağıt yerleşimine aktarılır. Dizgiler HTML olarak kaçırılır; tablo başlığı sayfa boyunca tekrarlanır. Satır ve toplam ifadeleri uygun kapsamı kullanır. Markdown dönüşümü veya HTML girişi yoktur. Medya ve tekrar eden kenar bantları üst görevin kalan kapsamındadır.
- Doğrulama: A4 Chromium çıktısında 40 satırlı tablonun ikinci sayfasında başlık tekrarlanır, üçüncü sayfası açık sayfa kesmesiyle başlar. Dokuz görsel test, 2162 genel test ve altı süre testi geçti.

### P4-T06d — Tasarlanmış belgenin görsel, imza ve QR bloklarını bas
- [x] Durum
- Bağımlılık: P4-T06c
- Referans: §2.4, §2.7, ADR 0512
- Dosyalar: `plugins/pdf-designer/src/{html,media}.ts`, medya provaları
- Kabul kriterleri: Yalnız yerel ve çağıranın sağladığı görsel varlığı kullanılır. İmza kaynağı yokken etiketli imza çizgisi kalır. Doğrulama QR'ı ayrılmış adresi kodlar. WFX QR bloğu yalnız dizge sonucunu kodlar. QR dört modüllük sessiz alan kullanır.
- Doğrulama: A4 çıktısındaki doğrulama adresi ve WFX malzeme kodu ZBar ile çözüldü. İmza ve boş imza alanı tek sayfalık referansa eklendi. 13 odaklı ve görsel test, 2165 genel test ve altı süre testi geçti.

### P4-T06e — İlk sayfaya özel PDF üstbilgisini renderer'a taşı
- [x] Durum
- Bağımlılık: P4-T02, P4-T06d
- Referans: §2.2, §2.4, `06 §4`, ADR 0513
- Dosyalar: `apps/renderer/src/{contracts,chromium}.ts`, `packages/plugin-sdk/src/providers.ts`, Chromium ve Poppler provaları
- Kabul kriterleri: İlk sayfa özel üstbilgiyi, takip eden sayfalar yinelenen üstbilgiyi kullanır. Sayaçlar özgün toplamı gösterir; sayfa sırası ve içerik korunur. Tek sayfalı belge ve ilk üstbilginin açıkça boş olduğu durum geçerlidir.
- Doğrulama: Chromium ve Poppler ile üç sayfada özgün fiziksel numaralar, iki üstbilgi ve içerik sırası doğrulandı. Tek sayfalı boş antet de geçti. Yedi renderer testi, on görsel test, 2165 genel test ve altı süre testi geçti.

### P4-T06f — Tasarlanmış belgenin kenar bantlarını ve sayaçlarını üret
- [x] Durum
- Bağımlılık: P4-T06e
- Referans: §2.4, ADR 0514
- Dosyalar: `plugins/pdf-designer/src/{html,media}.ts`, baskı bandı provaları
- Kabul kriterleri: Yayımlanan ilk üstbilgi, olağan üstbilgi ve altbilgi ayrı HTML olarak taşınır. Doğrudan sayfa yer tutucuları yerel Chromium sayaçlarıyla basılır. Sağdan sola kenarlar doğru yerleşir. Bantlarda yalnız doğrulanmış yerel görselin gömülü verisi kullanılır.
- Doğrulama: İki A4 Arapça referansı ilk sayfa logosunu, sonraki üstbilgiyi ve doğru sayaçları doğruladı. 17 odaklı ve görsel test, 2166 genel test ve altı süre testi geçti.

### P4-T06g — PDF öğelerini tipli ve doğrulanmış kayıt defterine al
- [x] Durum
- Bağımlılık: P4-T06f
- Referans: §2.4, `06 §4`, ADR 0515
- Dosyalar: `packages/plugin-sdk/src/{client,print,providers}.ts`, `packages/kernel/src/{plugins/context,registry/catalog}.ts`, eklenti kayıt testleri
- Kabul kriterleri: PDF öğesinin varsayılan props değeri eklenti yüklenirken doğrulanır. Render geçersiz props ile çağrılmaz. Tam adlar tenantın etkin eklentilerinden çözülür. Renderer'a verilen model yalnız basılabilir kapsamı ve belge metadata'sını içerir.
- Doğrulama: Kayıt iptali, geçersiz props, aşırı çıktı ve tenant kapsamı SDK ve kernel provalarında doğrulandı. 16 odaklı test, `pnpm sdk:api:check`, 2167 genel test ve altı süre testi geçti.

### P4-T06h — Ad alanlı öğeyi tasarlanmış PDF gövdesine bağla
- [x] Durum
- Bağımlılık: P4-T06g
- Referans: §2.4, ADR 0516
- Dosyalar: `plugins/pdf-designer/src/html.ts`, eklenti öğesi provaları
- Kabul kriterleri: Asenkron öğeler belge sırasıyla çözülür. Repeat içindeki öğe doğru satırı alır. Kapalı koşulda öğe çağrılmaz. Eksik çözümleyici ve fazla uzun HTML başarısız olur. Blok çevrimdışı Chromium PDF çıktısında görünür.
- Doğrulama: Chromium PDF provasında sadece izinli birinci ve üçüncü repeat satırı basıldı. 19 odaklı ve görsel test, 2168 genel test ve altı süre testi geçti.

### P4-T06i — Tasarlanmış baskıya sunucuda izinli alan kapsamını oluştur
- [x] Durum
- Bağımlılık: P4-T06h
- Referans: §2.3–2.4, `05 §2`, ADR 0517
- Dosyalar: `apps/server/src/services/documents/{automatic-print,print-projection}.ts`, `packages/renderer/src/print/*`, alan kapsamı provaları
- Kabul kriterleri: Hassas, gizli, pasif, basılmayan veya atlanan alanlar WFX ve PDF öğesi modellerinden elenir. Üretim yalnız yayımlanmış alan biçimleyicisini ve çözülmüş seçim etiketlerini kullanır. İç satırın gizli alanı kök ya da başka bir satırdan doldurulmaz.
- Doğrulama: Hassas, gizli, pasif ve atlanan değerler ile eklentinin bastırdığı alan kapsam dışı kaldı. Türkçe seçim etiketi ve repeat satırı doğru çözüldü. 24 odaklı ve görsel test, 2170 genel test ve altı süre testi geçti.

### P4-T06j — HTML tabanlı PDF şablonunu SDK katkısı olarak yükle
- [x] Durum
- Bağımlılık: P4-T06i
- Referans: §2.4, `06 §4`, ADR 0518
- Dosyalar: `packages/plugin-sdk/src/*`, `packages/kernel/src/{plugins,registry}/*`, `plugins/pdf-designer/*`, eklenti paketi provaları
- Kabul kriterleri: Tanım, dosya planı ve HTML üretimi tipli bir eklenti kaydından çözülür. Geçersiz tanım ve plan çıktısı reddedilir. Paketlenmiş pdf-designer, örnek şablonu yetkili baskı değerleriyle yükler ve HTML üretir.
- Doğrulama: `pdf-designer` dağıtımı derlendi ve eklenti uygunluk denetimini geçti. Etkin kuruluşta örnek tasarım bilgisi hazırlandı ve HTML üretildi. 18 odaklı test, `pnpm sdk:api:check`, 2172 genel test ve altı süre testi geçti.

### P4-T06j1 — PDF şablonunu yayımlamadan önce WFX kaynaklarını doğrula

- [x] Durum
- Bağımlılık: P4-T06j
- Referans: §2.4, `06`, `07 §4.7`, ADR 0518, ADR 1641, ASVS 1.3.7 ve 1.3.10
- Dosyalar: PDF yerleşim SDK katkısı, kernel bağlayıcısı, yayın API'si, yerleşik PDF eklentisi, testler ve ASVS kanıtı
- Kabul kriterleri: İlk yayın ve yeni sürüm WFX hatasını 422 ile reddeder. Dil, koşul ve iç bloklar denetlenir. Eski tanımlar açılabilir. Basılan cevap değeri tekrar WFX veya biçim dizgesi olarak yorumlanmaz.
- Doğrulama: Dört geçersiz tasarım varlık planı okunurken açıldı ve yayında reddedildi. PostgreSQL yayım provasında POST ve PATCH 422 döndürdü. Başarılı sonraki PATCH sürüm 2'yi oluşturdu. Kernel testi geçersiz tanım ve devre dışı eklenti için yayın kontrolünün çağrılmadığını doğruladı. SDK API raporu denetimi geçti.

### P4-T06k — Yanıt belgesi işinde seçilen tasarlanmış şablonu üret
- [x] Durum
- Bağımlılık: P4-T06j
- Referans: §2.1, §2.4, §2.7–2.8, `07 §4.7`, ADR 0519
- Dosyalar: `apps/server/src/services/documents/*`, PDF eklenti kurulum kayıtları ve PostgreSQL belge provaları
- Kabul kriterleri: Tasarlanmış şablon API üzerinden seçilir ve kuyruktaki kesin sürümle üretilir. Başka kuruluşun şablonu ve desteklenmeyen tür reddedilir. Basılabilir alanlar, doğrulanmış yerel varlıklar ve etkin PDF öğeleri kullanılır. Doğrulama QR'ı üretilen belgenin kaydına açılır.
- Doğrulama: PostgreSQL işinde kuyrukta seçilen birinci sürüm, ikinci sürüm etkinleştikten sonra basıldı. Özgün yayın görseli, doğrulama kaydı ve gizli alanların elenmesi doğrulandı. İki PostgreSQL testi, 2172 genel test ve altı süre testi geçti.

### P4-T07 — Şablon tasarımcısı arayüzü
- [x] Durum
- Bağımlılık: P4-T06, P4-T07f, P4-T07g, P4-T07h, P4-T07i, P4-T07j, P4-T07k, P4-T07l
- Referans: §2.4
- Dosyalar: `plugins/pdf-designer/src/builder/*`, `apps/admin/src/pages/forms/documents/*`
- İş: blok editörü, inspector, yer tutucu seçici, header/footer, canlı önizleme, versiyon yayınlama.
- Kabul kriterleri: E2E: antetli bir "Başvuru belgesi" şablonu sıfırdan 10 dk içinde kurulabilir (kullanılabilirlik betiği: adım sayısı ölçülür).
- Doğrulama: Canlı tasarımcıda 26 etkileşimle A4 antetli belge yayımlandı. 390 piksel mobil görünümde yatay taşma olmadı. Ayrıntı P4-T07i ve P4-T07l2.

### P4-T07a — Tasarım şablonlarını listele ve sürüm olarak yayımla
- [x] Durum
- Bağımlılık: P4-T06
- Referans: §2.4, `07 §4.7`, ADR 0520
- Dosyalar: `apps/server/src/services/documents/document-template-routes.ts`, API şemaları, SDK ve PostgreSQL testleri
- Kabul kriterleri: Yönetici izinli tasarımları listeler, ilk sürümü oluşturur ve güncel ETag ile yeni sürüm yayımlar. Eşzamanlı eski düzenleme reddedilir. Eski sürümler mevcut belgeler için saklanır. Form ve kuruluş kapsamı denetlenir.
- Doğrulama: İki eşzamanlı isteğin biri yeni sürümü oluşturdu, diğeri `409` aldı. İlk sürüm ve idempotent oluşturma korundu. Sekiz PostgreSQL ve şema testi, 2174 genel test ve altı süre testi geçti.

### P4-T07b — Gerçek tasarlanmış PDF önizlemesini form editörüne bağla
- [x] Durum
- Bağımlılık: P4-T07a
- Referans: §2.4, `07 §4.7`, ADR 0521
- Dosyalar: `apps/server/src/services/documents/{draft-preview,draft-template-options,print-assets}.ts`, API şemaları, PostgreSQL önizleme provaları
- Kabul kriterleri: Formun seçili tasarlanmış sürümü ve belge yöneticisinin henüz yayımlamadığı çalışma kopyası gerçek sayfa görüntülerine dönüşür. Örnek yanıt kapsamı, revizyon ve çalışma alanı dosyaları denetlenir. Önizleme kalıcı belge veya yanıt yazmaz.
- Doğrulama: Formun seçili ikinci sürümü ve belge yöneticisinin çalışma kopyası aynı PDF/raster taşımasından geçti. Yetkisiz çalışma kopyası ve başka çalışma alanının görseli reddedildi. Sekiz odaklı test, 2174 genel test ve altı süre testi geçti.

### P4-T07c — Formdan PDF tasarımcısını aç ve taslağı yayımla
- [x] Durum
- Bağımlılık: P4-T07b
- Referans: §2.4, `06 §4`, `07 §4.7`, ADR 0522
- Dosyalar: `plugins/pdf-designer/src/builder/*`, `apps/admin/src/pages/forms/documents/*`, yönetim girişleri ve SDK
- Kabul kriterleri: Belge yönetim yetkisi olan kullanıcı formdan tasarımcısını açar. Başlangıç şablonu, kâğıt ve temel blok düzeni çalışır. Tasarım gerçek sayfa önizlemesiyle doğrulanabilir ve ilk ya da sonraki sürüm olarak yayımlanabilir.
- Doğrulama: Demo kurulumunda gerçek Chromium önizlemesi canvas üzerinde çizildi. İlk sürüm yayımlandı, yenileme sonrası aynı şablon açıldı ve Baskı sekmesinden tasarımcı bağlantısı doğrulandı. Masaüstü ve 390 piksel mobil tarayıcı provaları, eklenti uygunluk denetimi, 2174 genel test ve altı süre testi geçti.

### P4-T07d — PDF bloklarını seç, grupla ve sürükleyerek sırala
- [x] Durum
- Bağımlılık: P4-T07c
- Referans: §2.4, ADR 0523
- Dosyalar: `plugins/pdf-designer/src/builder/*`, blok düzeni ve sürükleme provaları
- Kabul kriterleri: Standart blokların tümü palette vardır. Aynı grup fare veya klavyeyle sıralanabilir. Üstbilgi, altbilgi, koşul, tekrar ve sütun blokları kendi gruplarında düzenlenir. Sıralama sırasında blok özellikleri korunur.
- Doğrulama: Demo tarayıcısında fare sürüklemesi ve klavye taşıması belge dizisini değiştirdi. İkinci sütuna eklenen metin yayımlanan sürümde korundu. Beş odaklı test, eklenti uygunluk denetimi, 2176 genel test ve altı süre testi geçti.

### P4-T07e — PDF bloklarını yerinde biçimlendir ve alanlara bağla
- [x] Durum
- Bağımlılık: P4-T07d
- Referans: §2.4, ADR 0524
- Dosyalar: `plugins/pdf-designer/src/builder/*`, `apps/admin/src/pages/forms/documents/designer.tsx`, builder SDK
- Kabul kriterleri: Standart blokların metin, alan, görsel, QR, imza, tablo, koşul ve sütun özellikleri görsel denetimlerden düzenlenir. WFX girdisi doğrulanır. Tablo ve sütun genişliklerinin toplamı değişikliklerden sonra 100 kalır. Görsel seçici yalnız erişilen çalışma alanı dosyalarını listeler.
- Doğrulama: Gerçek tarayıcıda çalışma alanı görseli, tekrarlayan satırın alanı, geçersiz WFX uyarısı ve oranları korunan tablo yayımlandı. Chromium sayfası görüntülendi. Yedi odaklı test, 2178 genel test ve altı süre testi geçti.

### P4-T07f — Yer tutucular ve örnek yanıtla PDF önizlemesi
- [x] Durum
- Bağımlılık: P4-T07e
- Referans: §2.4, `05 §3`, ADR 0525
- Dosyalar: `plugins/pdf-designer/src/builder/*`, `apps/admin/src/pages/forms/documents/designer.tsx`, builder paketlerinin giriş noktaları
- Kabul kriterleri: Metne form alanı ve gönderim bilgisi imleç konumuna eklenir. Sayfa sayaçları yalnız bantlarda görünür. Aynı kullanıcı, kuruluş ve forma ait kayıtlı örnek yanıt seçilir. Seçilen dil ve örnek değeri gerçek PDF sayfasında görünür, şablon tanımına yazılmaz.
- Doğrulama: Tarayıcıda seçili metin yer tutucuyla değiştirildi, sayfa sayacı yalnız bantta sunuldu, iki dilde metin yayımlandı. Aynı kapsamdaki örneğin seçilmesi Chromium sayfasını değiştirdi. Beş odaklı test, 2180 genel test ve altı süre testi geçti.

### P4-T07g — PDF bloklarını sütunlar arasında taşı
- [x] Durum
- Bağımlılık: P4-T07e
- Referans: §2.4, ADR 0526
- Dosyalar: `plugins/pdf-designer/src/builder/*`
- Kabul kriterleri: Bir blok doğrudan başka bir sütuna sürüklenir veya klavyeyle taşınır. Boş sütun hedef olarak kullanılabilir. Blok içeriği, alt grupları, hedef sırası ve sütun genişlikleri korunur.
- Doğrulama: Tarayıcıda koşul ve alt bloğu boş sütuna sürüklendi. İkinci blok klavye ile aynı sütuna taşındı. Sıra ve genişlikler yayında doğrulandı. 2182 genel test ve altı süre testi geçti.

### P4-T07h — Kaydedilmiş yanıtla PDF tasarımını önizle
- [x] Durum
- Bağımlılık: P4-T07e
- Referans: §2.4, `07 §4.7`, ADR 0527
- Dosyalar: `apps/server/src/services/documents/draft-preview.ts`, `apps/admin/src/pages/forms/documents/*`, ortak API şemaları, PostgreSQL testleri
- Kabul kriterleri: Tasarımcı yetkili olduğu aynı formun yanıtını seçer. Gerçek önizleme basılabilir alanları ve uygun ekleri yayımlanmış form sürümünden alır. Başka formun yanıtı reddedilir. Yanıt, iş veya belge kaydı oluşturulmaz.
- Doğrulama: İki PostgreSQL testinde gerekli izinler, başka formun reddi, temiz yanıt eki ve kayıtsız önizleme denetlendi. Canlı demoda oturumsuz gönderilen yanıt seçilince Chromium sayfası değişti ve seçim kaldırıldı. 2182 genel test ve altı süre testi geçti.

### P4-T07i — İlk ekranda blokları düzenle ve antetli çıktı provası yap
- [x] Durum
- Bağımlılık: P4-T07f, P4-T07g
- Referans: §2.4, ADR 0529
- Dosyalar: `plugins/pdf-designer/src/builder/{layout-editor,block-row}.tsx`, tarayıcı kullanılabilirlik betiği
- Kabul kriterleri: Bloklar ilk ekranda, kâğıt ayarı özet olarak görünür. Form ayrıntılarından başlanarak yayımlanan antetli A4 şablonu gerçek raster önizlemesiyle on dakikadan kısa sürede oluşturulur. Prova eylem sayısını ve süreyi kaydeder.
- Doğrulama: `pnpm test:pdf-designer`, `WRONGFORM_DESIGNER_FORM_URL` ve `WRONGFORM_DESIGNER_AUTH_STATE` ile açılan deneme formunda 26 etkileşimde 2685 ms ölçtü ve bir A4 sayfası üretti. Mobilde 390 px genişlikte yatay taşma olmadı. 2182 genel test ve altı süre testi geçti.

### P4-T07j — Belge şablonlarını arşivle ve geri al
- [x] Durum
- Bağımlılık: P4-T07a
- Referans: §2.4, `07 §4.7`, ADR 0530
- Dosyalar: belge şablonu uçları, `packages/kernel/migrations`, ortak API şemaları, tasarımcı arayüzü, PostgreSQL testleri
- Kabul kriterleri: Tasarımcı şablonu arşive alır ve arşivden geri açar. Güncel ETag ile şablon arşivlenir, etkin listelerde ve yeni seçimlerde görünmez. Belge ve form referansları okunabilir. Geri alma mevcut sürümü tekrar etkinleştirir. Önceki ETag ile eşzamanlı düzenleme reddedilir.
- Doğrulama: Canlı tasarımcıda aynı sürüm arşive alındı ve geri açıldı. İki PostgreSQL testi listeleri ve eski ETag engelini, 10 migration ve şema testi yeni sütunları doğruladı. 2187 genel test ve altı süre testi geçti.

### P4-T07k — Yayımlanmış tasarımın PDF provasını al
- [x] Durum
- Bağımlılık: P4-T07a, P4-T07b, P4-T07h
- Referans: §2.4, `07 §4.7`, ADR 0532
- Dosyalar: belge önizleme uçları, ortak API şemaları, tasarımcı arayüzü, PostgreSQL testleri
- Kabul kriterleri: Yayımlanmış şablon aynı baskı kurallarıyla özel PDF döner. Seçilen yanıt ve form kapsamı doğrulanır. Hiçbir yanıt, belge veya iş oluşturulmaz. Tasarımcı yayımlanmış sürümün provasını indirebilir.
- Doğrulama: Tasarımcıdan indirilen bir A4 provasının anteti ve başlığı dosyada okundu. İki PostgreSQL testi form bağlamını, izinleri, PDF yanıtını ve kayıtsız provayı doğruladı. 2192 genel test ve altı süre testi geçti.

### P4-T07l — Eklentilerin PDF öğelerini tasarımcıda düzenle
- [x] Durum
- Bağımlılık: P4-T06g, P4-T07c, P4-T07l1, P4-T07l2
- Referans: §2.4, `06 §4`
- Dosyalar: PDF öğesi kataloğu, tasarımcı eklenti yükleme ve builder SDK
- Kabul kriterleri: Etkin kuruluşun ad alanlı PDF öğesi varsayılan özellikleriyle eklenir ve kayıtlı inspector ile düzenlenir. Bir eklentinin inspector'ı açılmazsa yerleşik tasarımcı çalışır. Yetkisiz veya etkin olmayan öğeler yeni tasarımda seçilemez.

### P4-T07l1 — Etkin PDF öğesi kataloğunu form kapsamında sun
- [x] Durum
- Bağımlılık: P4-T06g, P4-T07c
- Referans: §2.4, `06 §4`, ADR 0537
- Dosyalar: PDF öğesi katalog ucu, ortak API ve SDK şemaları, PostgreSQL testi
- Kabul kriterleri: Yalnız yetkili form ve kuruluş için etkin eklenti öğeleri döner. Tam ad, yerel etiket ve JSON varsayılan özellikleri doğrulanır.
- Doğrulama: İki PostgreSQL testi form iznini, etkin öğeyi ve etkin olmayan öğe filtresini doğruladı. 2202 genel test ve altı süre testi geçti.

### P4-T07l2 — Etkin PDF öğesini tasarımcı paletine bağla
- [x] Durum
- Bağımlılık: P4-T07l1
- Referans: §2.4, `06 §4`, ADR 0540
- Dosyalar: builder SDK, PDF tasarımcısı ve eklenti yükleme
- Kabul kriterleri: Etkin öğe varsayılan özellikleriyle eklenir ve inspector özelliklerini günceller. Eksik inspector veya başarısız eklenti yüklemesi, yerleşik düzenleyiciyi çalışır bırakır.
- Doğrulama: İki birim testi eklenti adını, yetkili kataloğu ve props şemasını sınadı. Chromium testi çevirili paleti, saklanan özellikleri ve hata sonrası yerleşik editörü doğruladı. 2208 genel test ve altı süre testi geçti.

### P4-T07m — Geçici PDF eklentisi hatasından aynı sayfada dön

- [x] Durum
- Bağımlılık: P4-T07c, P4-T07l, P4-T08j
- Referans: §2.3, ADR 1592
- Dosyalar: yönetim PDF eklenti yükleyicileri ve PostgreSQL tarayıcı provası
- Kabul kriterleri: Erişilemeyen içerik özetli modül içe aktarılmaz. Modül erişilebilir olduğunda tekrar deneme aynı belge içinde tasarımcıyı açar. İsteğe bağlı denetçi hatası temel tasarımcıyı kapatmaz.
- Doğrulama: PostgreSQL ve Chromium ile paketlenmiş ve Vite yönetim uygulamalarında geçici 503 yalnız HEAD isteğini etkiledi, tekrar deneme aynı belgede yeni şablon düğmesini açtı ve yerleşim editörünün de HEAD kullandığı doğrulandı. Dört belge arayüzü testi geçti.

### P4-T08 — Overlay şablonları
- [x] Durum
- Bağımlılık: P4-T02, P4-T08a, P4-T08b, P4-T08c, P4-T08d, P4-T08e, P4-T08f, P4-T08g, P4-T08h, P4-T08i, P4-T08j, P4-T08k, P4-T08l1, P4-T08l2, P4-T08m1, P4-T08m2, P4-T08m3, P4-T08m4a, P4-T08m4b, P4-T08m4c, P4-T08m5a, P4-T08m5b, P4-T08m5c, P4-T08n1, P4-T08n2, P4-T08n3, P4-T08n4, P4-T08n5
- Referans: §2.5
- Dosyalar: `plugins/pdf-overlay/src/{model,fill,acroform,fonts}.ts`, `plugins/pdf-overlay/src/builder/*`
- İş: yükleme ve doğrulama, rasterize, yerleşim editörü, kutucuklu alan modu, AcroForm keşfi ve eşleme önerisi, doldurma ve düzleştirme, font gömme.
- Kabul kriterleri: Test fixture'ı (repoda üretilmiş, telifsiz örnek resmi form PDF'i, kutucuklu TCKN alanıyla) doldurulduğunda karakterler kutulara ±0,5 mm hassasiyetle oturur (rasterize + piksel analizi).
- Doğrulama: Telifsiz iki sayfalı fixture 120 DPI Poppler provasında 11 karakteri ±0,5 mm içinde yerleştirdi. Aynı çıktı seçilebilir Türkçe metni, düzleştirilmiş AcroForm alanını ve QR konumunu doğruladı. Paketlenmiş tarayıcı akışında kaynak yükleme, düzenleme, prova, sürüm yayını ve tekrar açma geçti.

### P4-T08a — PDF yerleşim tanımını ve kaynak sayfa geometrisini doğrula
- [x] Durum
- Bağımlılık: P4-T02
- Referans: §2.5, `02 §8`, ADR 0528
- Dosyalar: `plugins/pdf-overlay/src/{model,source}.ts`, paket girişi ve odaklı testler
- Kabul kriterleri: Gerçek bir PDF'in görünür döndürülmüş sayfa ölçüleri bulunur. Bozuk, şifreli veya sınırı aşan kaynak reddedilir. Geçersiz sayfa indeksi, taşan koordinat ve yinelenen yerleşim kimliği şablon tanımına girmez.
- Doğrulama: Beş odaklı test PDF şifresi, dosya sınırları, kırpma, dönüş ve geçersiz yerleşimleri denetledi. Gerçek Poppler çıktısı 120 DPI ile 1167 × 792 piksel verdi. 2187 genel test ve altı süre testi geçti.

### P4-T08b — Görünür PDF sayfasına karakter kutularını yerleştir
- [x] Durum
- Bağımlılık: P4-T08a
- Referans: §2.5, ADR 0531
- Dosyalar: `plugins/pdf-overlay/src/{canvas,box-text}.ts`, koordinat ve raster ölçüm testleri
- Kabul kriterleri: Kaynak görünümü, boyutu ve dönüşü korunur. Kutucuklu prova, tüm karakterleri fiziksel kutu merkezlerine ±0,5 mm içinde yerleştirir. Fazla karakterler kutu sınırını aşmaz.
- Doğrulama: Döndürülmüş örneğin 120 DPI rasterında 11 rakamın kutu merkezinden en büyük yatay sapması 0,141 mm ve dikey sapması 0,071 mm oldu. 10 odaklı ve görsel test, 2191 genel test ve altı süre testi geçti.

### P4-T08c — Unicode yazı tipi alt kümesi göm
- [x] Durum
- Bağımlılık: P4-T08a
- Referans: §2.5, `02 §8`, ADR 0533
- Dosyalar: `plugins/pdf-overlay/src/fonts.ts`, PDF görsel testleri
- Kabul kriterleri: Noto alt kümesi Türkçe ve kapsanan diğer Unicode metni taşır. PDF'ten metin aynen çıkarılır. Eksik yazı tipi ya da kapsanmayan karakterde belirgin hata alınır.
- Doğrulama: Görsel provada Türkçe, ₺ ve Yunanca metin PDF içinden kayıpsız çıkarıldı. Font listesi gömme, alt küme ve Unicode eşlemesini doğruladı. 12 odaklı ve görsel test, 2192 genel test ve altı süre testi geçti.

### P4-T08d — AcroForm alanlarını ve eşlemeleri keşfet
- [x] Durum
- Bağımlılık: P4-T08a
- Referans: §2.5, `02 §8`, ADR 0534
- Dosyalar: `plugins/pdf-overlay/src/acroform.ts`, odaklı testler
- Kabul kriterleri: Kaynak PDF'in metin, işaret ve seçim alanları tam adlarıyla bulunur. Açık eşleşme önce gelir. Yakın, tek aday önerilir, eşit adaylar ve salt okunur alanlar otomatik öneri almaz.
- Doğrulama: Üç odaklı test gerçek AcroForm alanlarını, kesin ve yakın önerileri ve eşit adayları doğruladı. Birleşik doğrulamada 23 odaklı ve görsel test, 2202 genel test ve altı süre testi geçti.

### P4-T08e — PDF yerleşiminde metni sığdır ve hizala
- [x] Durum
- Bağımlılık: P4-T08b
- Referans: §2.5, ADR 0535
- Dosyalar: `plugins/pdf-overlay/src/text.ts`, metin yerleşim testleri
- Kabul kriterleri: Küçültme genişliğe ve yüksekliğe uyar. Satırlama boşlukları ve uzun sözcükleri işler. Metin sol, orta veya sağa hizalanır ve rasterda dikdörtgenin dışına çıkmaz.
- Doğrulama: Dört odaklı ve görsel test metni ölçtü. Döndürülmüş sayfanın rasterında tüm metin pikselleri yerleşim alanının içinde kaldı. Birleşik doğrulamada 23 odaklı ve görsel test, 2202 genel test ve altı süre testi geçti.

### P4-T08f — PDF yerleşim bağlarını ortak baskı kapsamından çöz
- [x] Durum
- Bağımlılık: P4-T08a
- Referans: §2.5, `05 §3`, ADR 0536
- Dosyalar: `plugins/pdf-overlay/src/bindings.ts`, odaklı testler
- Kabul kriterleri: Alanın yerel metni, seçilen biçim, WFX, koşullu işaret, görsel anahtarı ve doğrulama QR'ı yalnız basılabilir kapsamdan çözülür. Boş, uygunsuz ve bütçeyi aşan sonuçlar güvenli biçimde ele alınır.
- Doğrulama: Dört odaklı test yerel alan biçimini, WFX değerlendirme bütçesini, kesin eşitliği ve QR ile görsel bağlarını doğruladı. Birleşik doğrulamada 23 odaklı ve görsel test, 2202 genel test ve altı süre testi geçti.

### P4-T08g — AcroForm eşlemesini doldur ve sayfaya düzleştir
- [x] Durum
- Bağımlılık: P4-T08c, P4-T08d, P4-T08f
- Referans: §2.5, ADR 0538
- Dosyalar: `plugins/pdf-overlay/src/acroform-fill.ts`, testler
- Kabul kriterleri: Eşlenmiş metin, onay ve seçim PDF alanlarında görünür. Düzleştirmeden sonra metin seçilebilir. Geçersiz bir eşleme önceki alanları değiştirmeden reddedilir.
- Doğrulama: 27 odaklı ve görsel test geçti. Düzleştirilmiş ve taşınmış sayfadan Türkçe metin çıkarıldı. Genel doğrulamada 2205 test ve altı süre testi geçti.

### P4-T08h — PDF üzerine metin, işaret, görsel ve QR çiz
- [x] Durum
- Bağımlılık: P4-T08b, P4-T08e, P4-T08f
- Referans: §2.5, ADR 0539
- Dosyalar: `plugins/pdf-overlay/src/paint.ts`, görsel test
- Kabul kriterleri: Bağlı metin, işaret, yerel görsel ve QR fiziksel sayfaya yerleşir. Görsel oranı korunur ve QR etrafında boşluk bulunur. İptal edilen iş çizimi durdurur.
- Doğrulama: 28 odaklı ve görsel test geçti. Poppler rastrında görselin oranı ve QR çevresindeki boşluk ölçüldü. Genel doğrulamada 2205 test ve altı süre testi geçti.

### P4-T08i — Tek PDF çıktısında AcroForm ve elle yerleşimleri birleştir
- [x] Durum
- Bağımlılık: P4-T08g, P4-T08h
- Referans: §2.5, ADR 0541
- Dosyalar: `plugins/pdf-overlay/src/{model,fill,paint,fonts,box-text}.ts`, paket girişi ve odaklı testler
- Kabul kriterleri: Kaynak ve şablon sayfa ölçüleri uyuşmazsa belge üretilmez. Aynı çıktı seçilebilir AcroForm metnini, döndürülmüş sayfada kutucuk dizisini ve doğrulama QR'ını içerir. Kaynak baytları korunur.
- Doğrulama: İki sayfalı PDF seçilebilir Türkçe metni, QR modüllerini ve 11 kutucuklu rakamı taşıdı. 120 DPI provada en büyük sapma 0,106 mm yatay ve 0,035 mm dikeydi. 30 odaklı ve görsel test, 2209 genel test ve altı süre testi geçti.

### P4-T08j — İkili PDF yerleşim eklentisini dağıtıma kaydet
- [x] Durum
- Bağımlılık: P4-T08i
- Referans: §2.5, `06 §4`, ADR 0542
- Dosyalar: PDF yerleşim SDK sözleşmesi ve kernel kaydı, `plugins/pdf-overlay` sunucu girişi, kurulum paket listesi ve testler
- Kabul kriterleri: Standart kurulum kaynak inceleme ve ikili PDF sağlayıcısını tanır. Geçersiz tanım erişim planına girmez. Kapalı katkı kuruluş için görünmez. Kayıt iptal edilirse inceleme ve üretim durur.
- Doğrulama: Paket uygunluk denetimi ve üç odaklı test geçti. Gerçek PDF alanı ve önerisi kayıtlı katkıdan döndü. Genel doğrulamada 2212 test ve altı süre testi geçti.

### P4-T08k — Özel PDF kaynaklarını form kapsamında al
- [x] Durum
- Bağımlılık: P4-T08j
- Referans: §2.5, `07 §4.7`, ADR 0544
- Dosyalar: PDF kaynak uçları, özel dosya kabulü, ortak sözleşme, JavaScript SDK ve PostgreSQL testi
- Kabul kriterleri: Yetkili kullanıcı PDF yükler, yeniden deneyince aynı kaynak kimliğini alır ve PDF alanlarını görür. Formlar ve kuruluşlar kaynak paylaşmaz. Karantinadaki veya özeti farklı olan dosya incelenmez.
- Doğrulama: Standart yerleşim eklentisiyle PostgreSQL provasında yükleme tekrarı, form ve kuruluş sınırı, hassas ve gizli alan ayrımı, karantina ve SHA-256 uyuşmazlığı doğrulandı. 2214 genel test ve altı süre testi geçti.

### P4-T08l1 — Yerleşim önizleme sayfasının fiziksel ölçüsünü sabitle
- [x] Durum
- Bağımlılık: P4-T08i, P4-T08j
- Referans: §2.5, ADR 0546
- Dosyalar: `plugins/pdf-overlay/src/preview.ts`, sağlayıcı kayıt sözleşmesi ve raster testi
- Kabul kriterleri: Yalnız istenen sayfa aktarılır. Kırpma, dönüş ve özel PDF birimi aynı fiziksel boyutu verir. AcroForm alanının görünen içeriği korunur. İptal ve geçersiz sayfa reddedilir.
- Doğrulama: UserUnit 2 olan kırpılmış ve döndürülmüş kaynak 120 DPI ile 534 × 334 piksel verdi. Seçilen sayfada AcroForm metni korunurken diğer sayfa çıkmadı. Beş odaklı test, 2216 genel test ve altı süre testi geçti.

### P4-T08l2 — Özel PDF sayfası önizlemesini 120 DPI ile sun
- [x] Durum
- Bağımlılık: P4-T08k, P4-T08l1
- Referans: §2.5, `07 §4.7`, ADR 0547
- Dosyalar: PDF kaynak önizleme ucu, SDK PNG istemcisi ve PostgreSQL testi
- Kabul kriterleri: Yalnız yetkili formun temiz PDF sayfası rasterize edilir. İkinci erişim doğrulanmış önbelleği kullanır. Kaynağın kapsamı, özeti, durumu veya sağlayıcısı değişirse önceki raster yetki vermez.
- Doğrulama: PostgreSQL provasında tek raster çağrısı, geçersiz sayfa, sağlayıcı durumu, karantina ve özet değişikliği denetlendi. Altı odaklı ve görsel test, 2217 genel test ve altı süre testi geçti.

### P4-T08m1 — Form tasarımcısında özel kaynak PDF'yi aç
- [x] Durum
- Bağımlılık: P4-T08k, P4-T08l2
- Referans: §2.5, ADR 0549
- Dosyalar: form PDF tasarımcısı, kaynak çalışma alanı, kaynak şeması ve Chromium testi
- Kabul kriterleri: Formun PDF tasarımcısından mevcut PDF görünümüne geçilir. Yetkili kullanıcı yeni PDF yükler veya önceki kaynağı seçer. Temiz kaynakta sayfalar ve AcroForm bilgisi görünür. Karantina durumu açıktır ve sayfa yüklenmez. Yayımlanmamış blok düzenlemeleri görünüm değiştirmeden önce onay ister.
- Doğrulama: Chromium testi AcroForm bilgilerini ve karantina durumunu geçti. Yerel Docker kurulumunda kuruluş editörü giriş yaptı, kaynak yükledi ve iki sayfayı açtı. Düzenlemeden çıkış onayı ve 390 piksel mobil görünüm doğrulandı. Genel doğrulamada 2220 test ve altı süre testi geçti.

### P4-T08m2 — Yerleşim etkileşimlerini fiziksel PDF ölçülerine çevir
- [x] Durum
- Bağımlılık: P4-T08b, P4-T08l2
- Referans: §2.5, ADR 0550
- Dosyalar: `plugins/pdf-overlay/src/builder/geometry.ts` ve odaklı testler
- Kabul kriterleri: Aynı oransal konumdaki işaretçi her tarayıcı ölçeğinde aynı fiziksel PDF koordinatını verir. Çizim, taşıma, yeniden boyutlandırma ve klavye adımları 1 mm ızgarasına uyar. Dikdörtgen sayfanın dışına çıkmaz. İptal edilen veya alanı olmayan çizim yerleşim oluşturmaz.
- Doğrulama: Beş odaklı test ekran ölçeğini, fiziksel ızgarayı ve sayfa sınırlarını doğruladı. Genel doğrulamada 2225 test ve altı süre testi geçti.

### P4-T08m3 — Özel PDF sayfasında yerleşim çiz ve düzenle
- [x] Durum
- Bağımlılık: P4-T08m1, P4-T08m2
- Referans: §2.5, `06 §4`, ADR 0551
- Dosyalar: PDF yerleşim eklentisinin builder girişi, SDK, form kaynak çalışma alanı ve Chromium testi
- Kabul kriterleri: Etkin eklentinin çalışma alanında dikdörtgen çizilir, taşınır ve boyutlandırılır. Klavyeyle aynı düzenlemeler yapılabilir. Sayfa veya kaynak değişikliği düzenlemeleri korur. Yayımlanmamış düzenlemeyle blok tasarımcısına dönüş onay ister.
- Doğrulama: İki Chromium testi işaretçi ve klavye işlemlerini geçti. Standart Compose uygulamasında fareyle çizim, taşıma, boyutlandırma, sayfaya dönüş ve düzenleme onayı çalıştı. 390 piksel mobil görünüm yatay taşmadı. 2230 genel test ve altı süre testi geçti.

### P4-T08m4a — Çizilen kutuyu form alanına veya WFX ifadesine bağla
- [x] Durum
- Bağımlılık: P4-T08m3, P4-T08f
- Referans: §2.5, `06 §4`, ADR 0555
- Dosyalar: yerleşim eklentisinin bağ denetçisi, SDK ve kaynak çalışma alanı, Chromium testi
- Kabul kriterleri: Seçilen kutu alan, koşullu işaret, görsel, WFX ve QR bağlarını alır. Hassas ve baskıdan gizli alanlar seçicide görünmez. Geçersiz WFX kayda girmez. Sayfa veya kaynak değişikliği bağları ve fiziksel konumu korur.
- Doğrulama: Dört Chromium testi alan, işaret, görsel, WFX, QR ve özel kaynak kullanımını denetledi. Compose tarayıcı provasında form alanı ve büyük harf biçimi sayfa değişikliğiyle korundu. 390 piksel mobil görünüm geçti. 2231 genel test ve altı süre testi geçti.

### P4-T08m4b — Hizalama, sığdırma ve karakter kutularını ayarla
- [x] Durum
- Bağımlılık: P4-T08m4a, P4-T08b, P4-T08e
- Referans: §2.5, `06 §4`, ADR 0557
- Dosyalar: yerleşim eklentisinin görünüm denetçisi ve çalışma alanı, SDK, Chromium testi
- Kabul kriterleri: Metin hizası, sığdırma ve isteğe bağlı punto ayarlanır. Karakter kutuları sayı veya milimetre aralığıyla açılır. Fiziksel aralık aynı yerleşimde çizim ve baskı tanımında ortaktır. Sayıya göre açılan kutular genişlik değişince yeniden bölünür.
- Doğrulama: Beş Chromium testi geçti. 11 kutunun fiziksel aralığı yeniden boyutlandırmada 5 mm'den 6 mm'ye çıktı. Sabit 4,5 mm aralık korundu ve genişliği aşan giriş uygulanmadı. 2232 genel test ve altı süre testi geçti.

### P4-T08m4c — PDF'nin doldurulabilir alanlarını açıkça eşle
- [x] Durum
- Bağımlılık: P4-T08m4a, P4-T08d, P4-T08g
- Referans: §2.5, `06 §4`, ADR 0558
- Dosyalar: AcroForm eşleme denetçisi ve çalışma alanı, SDK, Chromium testi
- Kabul kriterleri: Kaynağın yazılabilir alanına form alanı veya uygun WFX bağlanır. Kullanıcı bir öneriyi açıkça uygular ve gerekirse kaldırır. Salt okunur veya desteklenmeyen alanlar düzenlenmez. Sayfalar ve kaynaklar arasında eşleme korunur.
- Doğrulama: Chromium testi öneriyi açıkça onayladı, WFX doğrulamasını ve onay kutusunu geçti. Standart Compose uygulamasında gerçek AcroForm yüklendi, salt okunur alan düzenlenemedi ve kaynak değişiminde eşleme korundu. 390 piksel mobil görünüm, 2233 genel test ve altı süre testi geçti.

### P4-T08m5a — Yerleşim çalışma alanından şablon yayımla
- [x] Durum
- Bağımlılık: P4-T08m4b, P4-T08m4c, P4-T08n2, P4-T08n4
- Referans: §2.5, `06 §4`, `07 §4.7`, ADR 0560
- Dosyalar: yerleşim eklentisinin şablon dönüştürücüsü, kaynak çalışma alanının yayın denetimi ve Chromium testi
- Kabul kriterleri: Kaynak, yerleşim, metin ve AcroForm bağlarından geçerli tanım oluşur. Kullanıcı doğrudan çalışma alanından ilk sürümü veya güncel ETag ile yeni sürümü yayımlar. İstek tekrarında aynı anahtar kullanılır. Yayımlanmış PDF provası indirilebilir. Başarılı yayın sonrası sonradan yapılan düzenlemeler korunur.
- Doğrulama: Standart Compose uygulamasında gerçek PDF ve AcroForm ile ilk sürüm yayımlandı. İkinci sürüm güncel ETag ile yayımlandı ve indirilen PDF'de kutuya bağlanan Türkçe ifade okundu. 390 piksel mobil görünüm, 2236 genel test ve altı süre testi geçti.

### P4-T08m5b — Yayımlanmış PDF yerleşimini tekrar aç
- [x] Durum
- Bağımlılık: P4-T08m5a
- Referans: §2.5, `06 §4`, `07 §4.7`, ADR 0562
- Dosyalar: PDF yerleşim dönüştürücüsü, çalışma alanı, yönlendirme ve Chromium testi
- Kabul kriterleri: Yalnız aynı formun aktif yerleşim şablonları listelenir. Doğrudan bağlantıda son sürüm kendi kaynağı, sayfaları, kutuları, yazı tipi ve AcroForm eşlemeleriyle açılır. Kullanıcı yeni taslağa veya başka şablona geçmeden önce kaydedilmemiş değişikliklerini koruyabilir. Yeni sürüm açılan ETag ile yayımlanır.
- Doğrulama: Standart Compose uygulamasında kataloğa kaydedilen ikinci sürüm masaüstünde yenilemeden ve 390 piksel mobilde doğrudan bağlantıdan açıldı. Özgün PDF, fiziksel kutu ve Acrobat eşlemesi korundu. Chromium regresyonu ETag ile yeni yayını ve düzenleme uyarısını doğruladı. 2238 genel test ve altı süre testi geçti.

### P4-T08m5c — Yayımlamadan önce PDF yerleşimini görsel olarak prova et
- [x] Durum
- Bağımlılık: P4-T08m5b, P4-T08n5
- Referans: §2.5, `07 §4.7`, ADR 0564
- Dosyalar: yerleşim çalışma alanı, baskı provası denetimi ve Chromium testi
- Kabul kriterleri: Kullanıcı geçerli çalışma kopyasının son görünümünü yayımlamadan açar ve sayfaları gezer. Dil, örnek senaryo ve yetkili kayıtlı yanıt aynı form bağlamında seçilir. Yeni kaynak seçimi eski provayı kapatır. Taslak revizyonu değişirse güncel form taslağı yeniden yüklenebilir. Prova sürüm veya belge kaydı yazmaz.
- Doğrulama: Standart Compose uygulaması yayımlanmamış WFX kutusundan iki PNG sayfası üretti. Klavye odağı ve 390 piksel mobil görünüm korundu. Chromium regresyonu kullanıcıya özel senaryoyu ve eski form revizyonu uyarısını doğruladı. 2239 genel test ve altı süre testi geçti.

### P4-T08n1 — Yerleşim tanımını doğrulanmış kaynakla eşleştir
- [x] Durum
- Bağımlılık: P4-T08j, P4-T08k
- Referans: §2.5, `06 §4`, ADR 0552
- Dosyalar: yerleşim sağlayıcısının kaynak denetimi, SDK ve kernel sözleşmesi, odaklı testler
- Kabul kriterleri: Kaynağın kırpılmış ve döndürülmüş sayfa ölçüleri kayıtla tam uyuşur. Kaynağın tanımadığı, salt okunur veya bağ türüne uymayan PDF alanları geçerli sayılmaz. Denetim kaynak baytlarını değiştirmez. İptal ve kayıt iptali sonuç dönmeden uygulanır.
- Doğrulama: Beş odaklı test kaynak ölçüsü, yazılabilir alan, bağ türü, iptal ve önceki sağlayıcı uyumunu doğruladı. Gerçek PDF görsel testinde gömülü metin, QR ve kutu hassasiyeti korundu. 2228 genel test ve altı süre testi geçti.

### P4-T08n2 — Kaynağa bağlı PDF şablonunun sürümünü yayımla
- [x] Durum
- Bağımlılık: P4-T08k, P4-T08n1, P4-T06
- Referans: §2.5, `07 §4.7`, ADR 0553
- Dosyalar: belge şablonu uçları ve sözleşmesi, SDK ve PostgreSQL testi
- Kabul kriterleri: Aynı formun temiz PDF kaynağı ve geçerli tanımıyla sürüm oluşturulur. Geometri, kapsam, özet veya bağ uyuşmazlığı sürüm yazmaz. Güncelleme ve arşiv önceki ETag'i ister. İstek tekrarı ilk yayını tekilleştirir. Mevcut tasarlanmış şablon akışı aynı şekilde açılır.
- Doğrulama: Üç PostgreSQL testi özel kaynak ve PDF şablon uçlarını doğruladı. Yanlış form, farklı kuruluş, hatalı geometri, AcroForm bağı, karantina ve özet uyuşmazlığı sürüm yazmadı. ETag ve önceki tasarlanmış şablon akışı geçti. 2230 genel test ve altı süre testi geçti.

### P4-T08n3 — Seçilen yerleşim sürümünü belge işinde üret
- [x] Durum
- Bağımlılık: P4-T06k, P4-T08n1, P4-T10b
- Referans: §2.5, §2.7–2.8, `07 §4.7`, ADR 0554
- Dosyalar: PDF belge işçisi, ikili baskı hazırlığı, standart dağıtım, PostgreSQL testi
- Kabul kriterleri: İş, aynı forma ait yerleşimin kuyruğa yazılan sürümünü kullanır. Kaynağın kapsamı ve özeti baskı öncesinde doğrulanır. Çıktı seçilebilir metin ve istenirse doğrulama QR'ı taşır. Saklama, imzalı bağlantı ve özet doğrulaması mevcut belge akışından geçer.
- Doğrulama: Dört PostgreSQL testi geçti. Gerçek ikili çıktı kuyruğa yazılan ilk sürümden Türkçe seçilebilir metin ve rasterda QR üretti. Gizli alan basılmadı. Açık doğrulama özeti eşleşti, kaynak baytları korundu ve özet değişikliği üretimi reddetti. 2230 genel test ve altı süre testi geçti.

### P4-T08n4 — Yayımlanmış yerleşimin baskı provasını aç
- [x] Durum
- Bağımlılık: P4-T08n2, P4-T08n3
- Referans: §2.5, §2.8, `07 §4.7`, ADR 0556
- Dosyalar: PDF prova uçları, varsayılan baskı şablonu listesi ve PostgreSQL testi
- Kabul kriterleri: Yayımlanmış yerleşim, örnek veya yetkili kayıtlı yanıttan gerçek PDF verir. Varsayılan yerleşim seçilen form taslağında PNG olarak açılır. Aynı form ve belge yönetim izni gerekir. Prova kalıcı belge, iş veya doğrulama kaydı yazmaz.
- Doğrulama: Üç PostgreSQL testi geçti. Aynı formun kayıtlı yanıtı ve örnek değerler seçilebilir Türkçe PDF verdi. Varsayılan yerleşim PNG olarak rasterize edildi. Belge yönetim izni, form kapsamı ve prova sırasında kayıt oluşmadığı doğrulandı. 2231 genel test ve altı süre testi geçti.

### P4-T08n5 — Yayımlanmamış PDF yerleşimini prova et
- [x] Durum
- Bağımlılık: P4-T08n2, P4-T08n4
- Referans: §2.5, `07 §4.7`, ADR 0559
- Dosyalar: taslak baskı provasının şeması ve hazırlığı, ikili üretim ve PostgreSQL testi
- Kabul kriterleri: Yayımlanmamış ve aynı formun kaynağına bağlı yerleşim, açık tür seçimiyle örnek veya yetkili kayıtlı yanıttan PNG üretir. Geçersiz geometri ve kaynak reddedilir. Eski istek biçimi tasarlanmış yerleşimi kullanır. Şablon ve belge kaydı yazılmaz.
- Doğrulama: PostgreSQL provasında yayımlanmamış WFX çıktısı gerçek PDF'ten PNG'ye geçti. Eksik tanım, yanlış kaynak, ölçü uyuşmazlığı ve iki yanıt kaynağı reddedildi. Önceki sürümler korundu. 2233 genel test ve altı süre testi geçti.

### P4-T09 — PDF/A
- [x] Durum
- Bağımlılık: P4-T02, P4-T09a, P4-T09b, P4-T09c
- Referans: §2.6
- Dosyalar: `apps/server/src/services/documents/pdfa.ts`, `assets/icc/sRGB.icc`, CI işi (veraPDF container)
- İş: son işlem, ayar (tenant ve şablon seviyesinde), veraPDF doğrulaması.
- Kabul kriterleri: Otomatik yerleşim çıktısı veraPDF PDF/A-2b profilinden geçer; geçmeyen tür varsa ADR.

### P4-T09a — Otomatik PDF için arşiv son işlemini doğrula
- [x] Durum
- Bağımlılık: P4-T02
- Referans: §2.6, `02 §8`, ADR 0543
- Dosyalar: `apps/server/src/services/documents/pdfa.ts`, `assets/icc/sRGB.icc`, görsel doğrulama ve CI
- Kabul kriterleri: Standart Chromium çıktısının renk profili ve XMP bilgileri eklenir. Türü bilinmeyen profil reddedilir. Otomatik PDF, veraPDF ile PDF/A-2b doğrulanır ve sayfaları korunur.
- Doğrulama: Görsel CI testine eklenen veraPDF denetiminde altı Chromium örneği uyumlu çıktı. Dokuz görsel test, 2214 genel test ve altı süre testi geçti.

### P4-T09b — PDF/A tercihini üretim isteğine bağla
- [x] Durum
- Bağımlılık: P4-T09a
- Referans: §2.1, §2.6, `04 §10`, `07 §4.7`, ADR 0545
- Dosyalar: sürümlü baskı ayarları, kuruluş ayar API'si, belge iş kaydı, dağıtılan ICC varlığı ve testler
- Kabul kriterleri: Yalnız otomatik PDF kuruluş tercihini veya yayımlanmış formun açık tercihini kullanır. Kuyruğa alınan karar ayar değişince korunur ve yeniden denemede aynıdır. Opt-in arşiv işinde çıktı baytlarını değiştiren kanca belgeyi yayımlatmaz.
- Doğrulama: İlk iş, kuruluş ayarı sonradan kapatıldığında da arşiv PDF üretti. Yayımlanmış formun açık kapatma ayarı üstün geldi. Bir PostgreSQL testi, üç kanca testi, 2216 genel test ve altı süre testi geçti.

### P4-T09c — PDF/A tercihini kuruluş ve baskı ayarlarında düzenle
- [x] Durum
- Bağımlılık: P4-T09b
- Referans: §2.6, `04 §10`, ADR 0548
- Dosyalar: kuruluş ayarı, builder baskı ayarı, Türkçe ve İngilizce metinler, Chromium testleri
- Kabul kriterleri: Kuruluş yöneticisi otomatik arşiv varsayılanını değiştirir. Form editörü otomatik PDF için kuruluş varsayılanını, arşiv veya standart PDF'yi seçer. Kuruluş varsayılanına dönmek formun açık tercihini kaldırır. Tasarlanmış şablonda otomatik PDF denetimi gösterilmez.
- Doğrulama: Beş Chromium testi kuruluş ayarını, revizyon başlığını ve otomatik PDF seçimini doğruladı. 2219 genel test ve altı süre testi geçti.

### P4-T10 — Doğrulama sayfası
- [x] Durum
- Bağımlılık: P4-T02, P4-T10a, P4-T10b, P4-T10c, P4-T10d
- Referans: §2.7, `07 §3, §4.7`
- Dosyalar: `apps/runtime/src/verify/*`, `apps/server/src/services/documents/verify.ts`
- İş: `/v/:code`, hash kontrolü (istemci tarafı SHA-256), iptal durumu, hız limiti (kod tahminine karşı IP başına 30/10 dk).
- Kabul kriterleri: Değiştirilmiş PDF "eşleşmiyor" der; iptal edilmiş belge iptal olarak görünür; sayfada kişisel veri yok (otomatik test: sayfa metninde submission değerleri aranır).

### P4-T10a — Belgeler sekmesinden PDF'yi iptal et
- [x] Durum
- Bağımlılık: P4-T02g, P4-T11a
- Referans: §2.7-2.8, `07 §4.7`, ADR 0485
- Dosyalar: belge yönetim ucu, ortak SDK sözleşmesi, Belgeler sekmesi ve erişim provaları
- Kabul kriterleri: Yetkili kullanıcı neden seçerek belgeyi iptal eder. Daha önce verilmiş imza erişimi keser. Tekrarlanan işlem ilk iptal anını ve tek denetim kaydını korur. Dosya özel depoda arşiv olarak saklanır.
- Doğrulama: Chromium provasında onay için neden seçmek gerekti ve iptalden sonra indirme eylemi kalktı. PostgreSQL provasında çalışma alanı yetkisi uygulandı, eski bağlantı 404 döndü, işlem tekrarı ilk iptal anını ve tek denetim kaydını korudu. Özel PDF yerinde kaldı.

### P4-T10b — Belge kodunu ve özeti oturumsuz doğrula
- [x] Durum
- Bağımlılık: P4-T02, P4-T10a
- Referans: §2.7, `07 §4.7`, ADR 0500
- Dosyalar: `apps/server/src/services/documents/verify.ts`, sunucu rota kaydı, hız limiti alanı ve PostgreSQL belge provası
- Kabul kriterleri: Yalnız izinli belge üstverisi döner. Kod ve özet doğrulaması aynı IP başına 30/10 dk kotasını kullanır. Değiştirilmiş PDF özeti eşleşmez. İptal, arındırma ve tenant askısı anında uygulanır. İstek kesin olarak yalnız SHA-256 özeti içerir.
- Doğrulama: Gerçek PostgreSQL üzerinde izinli üstveri, değiştirilmiş dosya özeti, güncel iptal ve askı durumu doğrulandı. 31. istek aynı IP'de 429 döndü, farklı IP devam edebildi.

### P4-T10c — PDF doğrulama sayfasını sun
- [x] Durum
- Bağımlılık: P4-T10b
- Referans: §2.7, `07 §4.7`, ADR 0501
- Dosyalar: `apps/runtime/src/verify/*`, çalışma zamanı giriş ve HTML rotası
- Kabul kriterleri: Oturumsuz ziyaretçi, üstveriyi ve güncel iptal durumunu Türkçe veya İngilizce görür. Yerel PDF seçimi yalnız SHA-256 gönderir. Eşleşme, farklı dosya ve iptal durumu görsel ve erişilebilir metinle bildirilir. Bilinmeyen kod, ağ ve kota durumları açıklanır.
- Doğrulama: 390 px Chromium provasında oturumsuz sayfa gerçek API ile açıldı. Eşleşme, farklı dosya ve açık sayfada sonradan iptal edilen belge doğrulandı. İki tarayıcı ve iki PostgreSQL testi, `pnpm verify --maxWorkers=2` ile 2149 genel test ve altı süre testi geçti.

### P4-T10d — Doğrulama ekranında atanmış marka logosunu göster
- [x] Durum
- Bağımlılık: P4-T10b, P4-T10c
- Referans: §2.7, `07 §4.7`, ADR 0503
- Dosyalar: belge doğrulama uçları, baskı görseli okuma sınırları, çalışma zamanı doğrulama ekranı ve PostgreSQL provası
- Kabul kriterleri: Yalnız aynı kuruluşta forma atanmış temanın temiz logosu gösterilir. İmza belge koduna ve kayıtlı logo özetine bağlıdır. Eksik, değiştirilmiş, başka kapsamdaki ve süresi dolan imza görsel döndürmez. Marka logosu yoksa ekran kuruluş adını gösterir.
- Doğrulama: Canlı Chromium ekranı PostgreSQL’deki atanmış temanın doğrulanmış PNG’sini gösterdi. İmzasız, değiştirilmiş, başka kapsamdaki ve süresi dolan istekler reddedildi. Tema logosu kaldırılınca eski yol 404 döndü. Üç hedefli test ve `pnpm verify --maxWorkers=2` ile 2151 genel test ve altı süre testi geçti.

### P4-T11 — Kullanım noktaları ve toplu üretim
- [x] Durum
- Bağımlılık: P4-T04, P4-T08, P4-T11a, P4-T11b, P4-T11c, P4-T11d, P4-T11e0, P4-T11e1, P4-T11e2, P4-T11e3, P4-T11f, P4-T11g1, P4-T11g2, P4-T11g3, P4-T11h1, P4-T11h2, P4-T11h3
- Referans: §2.8
- Dosyalar: `apps/admin/src/pages/inbox/documents-tab.tsx`, `apps/runtime/src/confirmation.tsx`, `plugins/notify-smtp` (ek), `apps/server/src/services/documents/bulk.ts`
- İş: teşekkür ekranı indirme, alındı e-postası eki, inbox belge sekmesi, toplu üretim ve birleştirme işi.
- Kabul kriterleri: 1.000 submission'lık toplu birleştirme işi tamamlanır ve bellek sabit kalır (akışlı birleştirme, 100'lük parçalar).
- Doğrulama: 1.000 yanıt PostgreSQL ve standart belge işçisi üzerinden on sayfada işlendi. Üretilen paket 1.000 PDF sayfası içerdi. Ek tampon belleği 25.690.361 baytta kaldı. Aynı birleştirici 262.866.829 baytlık PDF dosyasını da geçti.

### P4-T11a — Yanıt ekranında kayıtlı PDF'leri göster
- [x] Durum
- Bağımlılık: P4-T02g
- Referans: §2.8, `07 §4.7`, ADR 0481
- Dosyalar: `apps/admin/src/pages/inbox/documents-tab.tsx`, yanıt çekmecesi, ortak SDK belge sözleşmesi ve tarayıcı testi
- Kabul kriterleri: Belge okuma izni olan kullanıcı yanıt çekmecesinde sayfalı belge listesini görür. İndirilebilir PDF için imzalı adres kullanıcı eylemi anında alınır. İptal edilen belge durumunu gösterir.
- Doğrulama: Tarayıcıda dokuz yanıt çekmecesi testi geçti. Belge sekmesinde kayıt ve iptal durumu görüldü. İmza isteği yalnız PDF indirme eyleminden sonra gönderildi.

### P4-T11b — Yanıt ekranından otomatik PDF oluştur
- [x] Durum
- Bağımlılık: P4-T02i, P4-T11a
- Referans: §2.8, `07 §4.7`, ADR 0483
- Dosyalar: yanıt belge sekmesi, ortak SDK belge sözleşmesi ve tarayıcı testi
- Kabul kriterleri: Sunucu yetkili kullanıcıya ve etkin sağlayıcıya ait üretim imkânını döndürür. Sekme işi başlatır, bekleme ve hata durumlarını gösterir. Belge hazır olduğunda liste yenilenir ve PDF indirme eylemi kullanılabilir.
- Doğrulama: On Chromium çekmece testi geçti. Paketlenmiş Compose kurulumunda tarayıcıdan form yanıtı gönderildi. Aynı yanıtın Belgeler sekmesinde üretim başlatıldı ve sandbox açık Chromium'un oluşturduğu A4 PDF imzalı adresten, form slug'ı ve yanıt numarasıyla indirildi. `pnpm verify --maxWorkers=2` ile 2106 test geçti.
- Tarayıcı testi işin hazır yanıtını, hazırlık durumunu ve üretim düğmesinin devre dışı olduğunu denetledikten sonra döndürür. Ardından belge listesinin yenilendiğini ve indirme düğmesinin göründüğünü doğrular.

### P4-T11c — Yanıt ekranında varsayılan yerleşimin üretimini aç
- [x] Durum
- Bağımlılık: P4-T11b, P4-T08n3
- Referans: §2.8, `07 §4.7`, ADR 0561
- Dosyalar: yanıt belgesi liste ucu ve PostgreSQL testi
- Kabul kriterleri: Yayımlanmış formun varsayılan yerleşimi için etkin ikili sağlayıcı üretimi açar. Yetki, sağlayıcı veya şablon yoksa düğme açılmaz. HTML belgelerinin önceki sağlayıcı koşulu korunur.
- Doğrulama: Üç PostgreSQL testi, Chromium olmadan varsayılan ikili yerleşim üretimini, sağlayıcı ve rol denetimini, otomatik ve tasarlanmış PDF üretimini doğruladı. 2236 genel test ve altı süre testi geçti.

### P4-T11d — Kayıtlı PDF’yi yanıt çekmecesinde önizle
- [x] Durum
- Bağımlılık: P4-T11a, P4-T11c, P4-T05b
- Referans: §2.8, `07 §4.7`, ADR 0563
- Dosyalar: özel belge okuma ucu, ortak şema ve SDK, yanıt çekmecesi, PostgreSQL ve Chromium testleri
- Kabul kriterleri: Belgeler sekmesinde önizleme eylemi doğrulanmış kayıtlı PDF’nin sayfalarını açar. Yeni belge veya iş oluşturmaz. İptal edilen, başka kapsamdaki ve özeti farklı dosyalar görüntülenmez. Görüntü zaman aşımında deneme ve mevcut PDF indirme eylemi kullanılabilir.
- Doğrulama: Standart Compose uygulaması yanıt için üretilen özel PDF’yi çekmecede PNG olarak açtı. PostgreSQL testlerinde değiştirilmiş dosya ve iş sırasında kaldırılan izin reddedildi. Chromium sayfa gezinmesini, tekrar denemeyi, odak dönüşünü ve ayrı imzalı indirmeyi doğruladı. 2239 genel test ve altı süre testi geçti.

### P4-T11e0 — Varsayılan onay mesajı için PDF indirmeyi ayarla
- [x] Durum
- Bağımlılık: P4-T05a
- Referans: §2.8, `04 §4`, ADR 0566
- Dosyalar: Builder Baskı sekmesi, yönetim çevirileri ve Chromium testi
- Kabul kriterleri: Form editörü varsayılan onay mesajının PDF indirme tercihini Baskı sekmesinden açar veya kapatır. İşlem yalnız ilgili taslak yaprağını değiştirir. Yönlendirme türü ve salt okunur editör değişiklik sunmaz.
- Doğrulama: Standart Compose uygulamasında ayar form sürümüyle yayımlandı. Mobil tarayıcıdan gönderilen yanıt otomatik PDF işi oluşturdu. Beş Chromium ayar testi, 2241 genel test ve altı süre testi geçti.

### P4-T11e1 — Teşekkür PDF’sini kabul edilen yanıttan üret
- [x] Durum
- Bağımlılık: P4-T11b, P4-T08n3
- Referans: §2.8, `04 §4`, ADR 0565
- Dosyalar: yanıt kaydı, belge iş isteği ve işçisi, belge işi göçü, PostgreSQL testi
- Kabul kriterleri: Yayımlanmış onay mesajında PDF seçeneği açıksa başarılı yanıt ve iş aynı işlemde kaydedilir. Tekrarlanan veya spam yanıt ikinci iş açmaz. Sağlayıcı yoksa yanıt alınır. İş doğru oturum, form yayını, kuruluş, yanıt ve değişmemiş revizyonla geçerli varsayılan şablonu üretir. Başka oturum, sona eren oturum veya değişen revizyon üretim yapmaz.
- Doğrulama: Beş PostgreSQL testi başarılı ve tekrarlanan gönderimi, kuyruk ve özel PDF kaydını, farklı veya süresi bitmiş oturumu, değişen yanıtı ve devre dışı sağlayıcıyı doğruladı. 2239 genel test ve altı süre testi geçti.

### P4-T11e2 — Teşekkür PDF’sinin durumunu ve oturuma özel bağlantıyı aç
- [x] Durum
- Bağımlılık: P4-T11e1
- Referans: §2.8, `07 §4.7`, ADR 0567
- Dosyalar: yanıt onayı, özel PDF durum ve indirme uçları, SDK ve PostgreSQL testi
- Kabul kriterleri: Yalnız gerçek işi olan yanıt PDF göstergesi alır. Sahip oturum sıradaki, hazır veya başarısız işi görür. Hazır çıktı bir saatlik imza ve aynı oturum belirteciyle iner. Başka oturum, bozuk veya süresi bitmiş imza, iptal ve anonimleştirme PDF döndürmez.
- Doğrulama: Standart Compose uygulaması anonim yanıtın PDF’sini bir saatlik imza ve aynı oturum belirteciyle indirdi. Dosyada gönderilen Türkçe değer doğrulandı. PostgreSQL ve SDK testleri diğer oturumu, iptali, tekrarı, süresi dolan imzayı ve eski onay kaydını sınadı. 2241 genel test ve altı süre testi geçti.

### P4-T11e3 — Teşekkür ekranından hazır PDF’yi indir
- [x] Durum
- Bağımlılık: P4-T11e0, P4-T11e2
- Referans: §2.8, `07 §4.7`, ADR 0570
- Dosyalar: çalışma zamanı teşekkür ekranı, çeviriler ve Chromium testi
- Kabul kriterleri: Teşekkür ekranı PDF hazırlanıyor durumunu ve hazır indirme eylemini gösterir. PDF kullanıcının eylemiyle aynı oturum belirteciyle iner. Kesilen sorgu tekrar denenebilir. Hazırlanmış işi olmayan formlarda ek eylem gösterilmez.
- Doğrulama: Standart Compose uygulamasında 390 piksel mobil teşekkür ekranı gerçek PDF’yi indirdi ve gönderilen Türkçe değer dosyada okundu. İki Chromium testi, 2245 genel test ve altı süre testi geçti.

### P4-T11f — Seçilen yanıt belgesini aynı şablon sürümünden yeniden üret
- [x] Durum
- Bağımlılık: P4-T11d, P4-T11e1
- Referans: §2.8, `07 §4.7`, ADR 0569
- Dosyalar: belge üretim ucu, ortak SDK, yanıt çekmecesi, PostgreSQL ve Chromium testleri
- Kabul kriterleri: Yetkili kullanıcı seçilen belgenin şablon sürümünü yanıtın güncel revizyonuna uygular. İstek tekrarında aynı iş döner. Başka kapsam veya üretim izni olmadan iş oluşturulmaz. İş sonucu ayrı bir belge olarak listelenir.
- Doğrulama: Standart Compose uygulamasında yanıt çekmecesi ayrı PDF üretti. PostgreSQL testi son şablon sürümü değişse de özgün sürümü seçti ve tekrarlanan isteği tekilleştirdi. On iki Chromium testi, 2245 genel test ve altı süre testi geçti.

### P4-T11g1 — Çok sayıda PDF’yi akışlı birleştir
- [x] Durum
- Bağımlılık: P4-T08, P4-T11b
- Referans: §2.8, `02 §8`, ADR 0571
- Dosyalar: belge toplu birleştirme akışı ve PDF provası
- Kabul kriterleri: Belgeler ve sayfalar verilen sırayı, boyutları ve kaynakları korur. Birleştirme en fazla tek kaynak PDF'nin nesnelerini bellekte tutar. 1.000 girişte çıktı okunur ve bellek büyümesi sınırlı kalır. İptal ve hata geçici dizini temizler.
- Doğrulama: 1.000 giriş birleştirildi. Poppler 262.866.829 baytlık PDF’de 1.000 sayfayı ve son sayfanın metnini okudu. Ek tampon belleği 59.054.633 bayt, ek JavaScript heap kullanımı 3.597.632 bayt olarak ölçüldü. 2247 genel test ve altı süre testi geçti.

### P4-T11g2 — Seçilen yanıtları özel belge paketi olarak üret
- [x] Durum
- Bağımlılık: P4-T11g1
- Referans: §2.8, `07 §4.7`, `06 §4`, ADR 0574
- Dosyalar: `apps/server/src/services/documents/bulk.ts`, belge paketi kayıt ve işçisi, belge paketi API şemaları, ZIP sağlayıcısı, PostgreSQL testi
- Kabul kriterleri: Tek formda 1–1.000 ayrı yanıt ve tek şablon sürümü dondurulur. Seçim ve filtre aynı iş kimliğiyle yinelenebilir. İşçi 100'lük gruplarda mevcut tek yanıt üretimini kullanır. Paket PDF veya ZIP olarak akışla kaydedilir. Yetki, iptal ve yanıt arındırma hazır çıktı için yeniden denetlenir. Bir kaynak başarısız olursa kısmi paket sunulmaz.
- Doğrulama: Standart Compose uygulaması iki yanıttan iki sayfalık PDF ile iki PDF içeren sağlam ZIP üretti. PostgreSQL provasında 1.000 giriş 97.966 ms ve 25.690.361 bayt ek tamponla işlendi. Fazla seçim, iptal ve aktarım sırasında düzenlenen yanıt reddedildi. 14 hedefli test, 2249 genel test ve altı süre testi geçti.

### P4-T11g3 — Yanıtlar ekranından belge paketi oluştur
- [x] Durum
- Bağımlılık: P4-T11g2
- Referans: §2.8, `07 §4.7`, ADR 0574, ADR 0575
- Dosyalar: Inbox toplu eylemler, belge paketi SDK, Chromium ve ölçek provası
- Kabul kriterleri: Yetkili kullanıcı seçili veya filtreyle eşleşen yanıtları tek PDF ya da ZIP olarak ister ve ilerlemeyi görebilir. Hazır özel dosyayı açılan kısa bağlantıyla indirir. Standart işçide 1.000 kaynakla birleştirme sınanır.
- Doğrulama: Standart Compose uygulaması 390 piksel Yanıtlar ekranında iki seçili yanıtı tek PDF olarak indirdi. Sayfa yenilendiğinde aynı iş geri geldi. Masaüstünde durum filtresinden PDF dosyaları içeren sağlam ZIP indi. Üç Chromium testi, 2252 genel test ve altı süre testi geçti.

### P4-T11h1 — SMTP sağlayıcısına hazırlanmış PDF ekini bağla
- [x] Durum
- Bağımlılık: P3-T11b
- Referans: §2.8, `06 §4`, ADR 0568
- Dosyalar: bildirim SDK sözleşmesi, SMTP eklentisi ve eklenti testi
- Kabul kriterleri: Alındı e-postasına hazırlanmış, en çok 8 MiB boyutlu tek PDF eki eklenir. SMTP güvenli dosya adı ve `application/pdf` ile yalnız doğrulanmış baytları alır. Ek içermeyen mesajlar ve mevcut hata temizliği korunur.
- Doğrulama: On SMTP testi geçti. Hazırlanmış PDF’nin baytları ve MIME türü taşıyıcıya ulaştı, güvenli olmayan ad ve büyük ek reddedildi. SDK API raporu, 2245 genel test ve altı süre testi geçti.

### P4-T11h2 — Doğrulanmış alıcıya alındı PDF’sini gönder
- [x] Durum
- Bağımlılık: P4-T11e1, P4-T11e2, P4-T11h1
- Referans: §2.8, `04 §4`, ADR 0572
- Dosyalar: yanıt onayı, PDF işi, bildirim teslimi ve durumu, PostgreSQL testi
- Kabul kriterleri: Yayımlanmış ayar ve oturumun doğruladığı alıcı PDF eki için belge işini açar. E-posta seçeneği onay ekranından bağımsızdır. İki seçenek açıkken tek PDF üretilir. E-posta işin sonucundan sonra bir kez gönderilir. Başarısız veya fazla büyük belge, eksiz alındı mesajıyla sonuçlanır. Doğrulanmamış alıcıya PDF gönderilmez ve sadece e-posta için açılan dosya dolduranın indirme ucundan alınamaz.
- Doğrulama: Standart Compose uygulaması Mailpit ile gerçek e-posta adresi doğrulaması yaptı ve aynı yanıtın PDF’sini MIME ekiyle iletti. İndirilen ekin yanıt metni Poppler ile okundu. Sekiz PostgreSQL testi, 2247 genel test ve altı süre testi geçti.

### P4-T11h3 — Alındı e-postası PDF ekini düzenleyiciden yönet
- [x] Durum
- Bağımlılık: P4-T11h2
- Referans: §2.8, `04 §4`, ADR 0573
- Dosyalar: form düzenleyicisi bildirim penceresi, yönetim çevirileri, Chromium testi
- Kabul kriterleri: Alındı e-postası açıkken PDF eki açılıp kapanır. Ayar, bağımsız yanıt özeti ve ekip tercihleriyle aynı taslak işleminde kaydedilir. Arayüz doğrulanmış adres koşulunu ve ayarın sonraki yayında etkinleşeceğini açıklar.
- Doğrulama: Standart Compose uygulamasında form editörü PDF ekini etkinleştirip yeni sürümü yayımladı. Mobil dolduran posta kutusundaki kodla adresini doğruladı ve aynı yanıtın PDF’si Mailpit’e ulaştı. Üç Chromium testi, 2248 genel test ve altı süre testi geçti.

### P4-T12 — Çıkış kapısı: görsel regresyon
- [x] Durum
- Bağımlılık: P4-T01…P4-T11
- Referans: §4, ADR 0493, ADR 0576
- Dosyalar: `apps/server/test/visual/*`, `apps/renderer/test/render-references.ts`, yerleşim eklentisinin görsel provası, `tooling/png-diff/*`
- İş: otomatik ve tasarlanmış HTML belgeleri ile mevcut PDF üzerine yerleşimi 120 DPI PNG olarak karşılaştır. YIQ renk farkı düşük seviyedeki kenar yumuşatmasını tolere eder. Farklı piksel oranı sayfa başına %0,1’i aşamaz.
- Kabul kriterleri: Otomatik, tasarlanmış, overlay ve RTL referans setleri yeşil. `pnpm visual:update` açık insan onayı verilen tek PNG için çalışır. Onay özeti ve hedef referans doğrulanır.
- Doğrulama: Paketlenmiş ağsız renderer ile 23 görsel PDF testi geçti. Otomatik RTL ve yerleşim çıktıları başlangıç PNG’leriyle bayt düzeyinde eşleşti. CLI testi doğru sayfa ve SHA-256 ile güncellemeyi, uyuşmayan özet ve sayfada reddi doğruladı. 2253 genel test ve altı süre testi geçti.

## 4. Çıkış kapısı

- [x] Resmi PDF fixture'ı birebir dolduruluyor (P4-T08 kriteri).
- [x] Görsel regresyon seti yeşil (P4-T12).
- [x] PDF/A doğrulaması (P4-T09) yeşil veya ADR ile kapsam netleşmiş.
- [x] Doğrulama sayfası kişisel veri sızdırmıyor (P4-T10).
- [x] Renderer sidecar'ı dış ağa istek atmıyor (P4-T01).
