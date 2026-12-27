# 06 — Plugin SDK

`@wrongform/plugin-sdk` eklenti yazarlarının kullandığı **tek** public API'dir. Birinci parti eklentiler de sadece bunu kullanır. 1.0'a kadar sürüm `0.x`'tir; 1.0'dan sonra semver sıkıdır (Faz 8 çıkış kapısı).

SDK, `@wrongform/schema` ve `@wrongform/engine` ile eş sürümde paketlenir. `pnpm sdk:release:check 1.0.0`, üç arşivi bağımsız bir tüketicide kurup denetler. [SDK sürüm politikası](../plugin-sdk/versioning.md)

`packages/plugin-sdk/api.md`, paket manifestindeki public entry'lerin derlenmiş TypeScript deklarasyonlarından üretilir. `pnpm sdk:api` raporu günceller. CI, `pnpm sdk:api:check` ile raporun, §4 katkı tablosunun ve §5.2 hook adlarının derlenen deklarasyonlarla eşleştiğini denetler. [ADR 1436](../adr/1436-check-the-sdk-spec-against-public-declarations.md)

`@wrongform/plugin-sdk/client` para alanları için `Money`, `moneySchema` ve üç harfli kodun ECMA-402 hassasiyetini veren `currencyFractionDigits` işlevini sunar.

Baskı şablonları `@wrongform/plugin-sdk/client` girişindeki `printSettingsSchema`, `dataKeySchema`, `exprSchema` ve `textSchema` ortak şemalarını kullanabilir. Şablon değerlendiricileri `parseExpression`, `evaluateExpression` ve `EvaluationBudget` ile aynı WFX motorunu kullanabilir.

## 1. Eklenti paketi yapısı

```
plugins/locale-tr/
  package.json                 name: @wrongform/plugin-locale-tr
  wrongform.plugin.ts          manifest (definePlugin)
  src/
    shared/                    izomorfik tanımlar: alan tipleri, validator'lar, fonksiyonlar
      tckn.ts
    server.ts                  defineServer(...)
    runtime.tsx                defineRuntime(...)
    builder.tsx                defineBuilder(...)
    print.tsx                  definePrint(...)
    locales/{en,tr}.json
  migrations/                  0001_init.sql (kendi schema'sı için, opsiyonel)
  test/conformance.test.ts
```

Build (`wrongform-plugin build`, `tooling/create-wrongform-plugin` içinde) şunları üretir: `dist/plugin.json` (manifest + bundle SRI hash'leri), `dist/server.js`, `dist/runtime.js`, `dist/builder.js`, `dist/print.js`. React, SDK, UI ve vld bundle'a dahil edilmez (import map ile paylaşılır).

Paket ESM olmalı ve `package.json` sürümü kaynak manifestteki sürümle eşleşmelidir. `build` yalnız bildirilen girişleri hedefler. Sunucu girişi Node.js ve istemci girişleri tarayıcı için derlenir. Paylaşılan istemci modülleri harici kalır. Node.js, sunucu bundle'ının npm bağımlılıklarını eklenti paketinden çözer. Eklenti girişleri paket dizininde bulunmalı ve her giriş tek bir JavaScript çıktısı üretmelidir. `plugin.json` yeni bundle'ların yayınından sonra yazılır ve `entries` altında istemci girişlerini listeler.

`build` tarayıcı girişlerini üretim çözümleme koşullarıyla küçültür. `build --development` ve dosya izleyen `dev` komutu okunabilir geliştirme çıktısı üretir. Manifest özeti üretilen çıkışa aittir. Bkz. [ADR 0220](../adr/0220-minified-browser-plugin-builds.md).

Yazma kilidi alındığında dağıtım artefaktları aynı `dist` dizininde geçici dosyalar olarak hazırlanır. Hazırlık tamamlanınca bundle'lar ve son olarak manifest kendi adlarına taşınır. Bu sırada `dist` altında yalnız dosya olayları oluşur.

`wrongform-plugin check` kaynak manifest, dağıtım manifesti ve bundle SHA-256 değerlerini eşleştirir. Ardından dağıtım girişlerini gerçek conformance denetiminde çalıştırır.

`wrongform-plugin new <id> --template <field|country|locale|provider|workflow-step>` yeni bir dizin oluşturur. `--directory` üst dizini seçer. WrongForm çalışma alanında `pnpm plugin:new <id>` varsayılan olarak `plugins/` altına yazar ve SDK bağımlılığını workspace üzerinden bağlar. `--directory` bu varsayılanı değiştirebilir. `build`, `check` ve `dev` için `--directory` eklenti kökünü seçer. `check --fixture <dosya>` platform config'i ve şemadan üretilemeyen conformance örneklerini bir JSON nesnesinden okur. `dev` kaynak değişikliğinde bundle ve SRI'ları yeniden üretir. `locale` şablonunda adres ve telefon metadatası, yazar uygun ülke değerlerini doldurduktan sonra kaydedilir.

## 2. Manifest

```ts
// wrongform.plugin.ts
import { definePlugin } from '@wrongform/plugin-sdk'

export default definePlugin({
  id: 'locale-tr',
  version: '0.1.0',
  engine: '>=0.9.0 <2.0.0',
  displayName: { en: 'Türkiye', tr: 'Türkiye' },
  description: { en: 'Turkish identifiers, addresses and phone number formats.', tr: 'Türkiye kimlik, adres ve telefon numarası biçimleri.' },
  author: 'WrongForm',
  license: 'MIT',
  trust: 'core',
  functionsNamespace: 'tr',
  contributes: ['fields', 'validators', 'functions', 'dataSources', 'locales', 'blocks'],
  entries: { server: './src/server.ts', runtime: './src/runtime.tsx', builder: './src/builder.ts' },
})
```

Kernel manifest'i vld ile doğrular. `contributes` ve `permissions` dışındaki bir şeye erişim girişimi `plugin.permission_denied` hatası üretir ve geliştirme modunda eklenti yüklemesini durdurur.

### 2.1 Dağıtım manifesti

`dist/plugin.json`, kaynak manifestten paketleme aşamasında üretilir. `entries` yolları bu dosyaya göre `./server.js`, `./runtime.js`, `./builder.js` ve `./print.js` olarak yazılır. Bundle üretilen her entry için `integrity` içinde aynı anahtarla bir SHA-256 SRI değeri bulunur. `config` varsa vld şemasının `toJSONSchema()` çıktısı taşınır. Çalışma zamanında doğrulama eklentinin vld şemasıyla yapılır.

Konfigürasyon kapsamı bildiren eklentinin sunucu bundle'ı, çalışma zamanı vld şemasını `configSchema` adlı export olarak sunar. Paketleme aracı bunu kaynak manifestteki `config` değerinden sağlar.

Ayarın yönetim panelindeki metni vld `meta` bilgisinde durur. `x-wrongform-label` ve `x-wrongform-help` yerelleştirilmiş ad ve açıklamadır. `x-wrongform-options`, enum değerinin metnini yerelleştirilmiş ada eşler. Üçü de isteğe bağlıdır; panel önce kendi dilini, sonra `en` metnini, sonra `title` ve `description` değerini, en son özellik adını kullanır. Bu anahtarlar doğrulamayı etkilemez.

```ts
mode: v.enum(['test', 'live']).meta({
  title: 'Account mode', 'x-wrongform-label': { en: 'Account mode', tr: 'Hesap modu' },
  'x-wrongform-options': { test: { en: 'Test', tr: 'Test' }, live: { en: 'Live', tr: 'Canlı' } },
}).default('test')
```

`dependsOn`, `permissions`, `contributes` ve `secrets` belirtilmediğinde boş kabul edilir. `configScope` veya sır tanımları yoksa ilgili konfigürasyon kapsamı veya sır erişimi açılmaz. Manifestteki güven seviyesi kurulum kaydıyla eşleştirilir. Eklenti manifesti tek başına yetki veya çekirdek statüsü vermez.

`engine` ve `dependsOn` değerleri npm SemVer aralıklarıdır. Karşılaştırıcılar, tireli aralıklar, `^`, `~`, eksik bileşenler, jokerler ve `||` kullanılabilir. Birleşimin her kolu dolu olmalıdır. Ön sürümler ancak aynı major/minor/patch üçlüsüne ait bir ön sürüm karşılaştırıcısı bulunduğunda eşleşir. Paket sürümü tam SemVer 2.0.0 biçimindedir.

Sunucu girişi varsayılan export olarak `defineServer` tarafından döndürülen setup fonksiyonunu sunar. Kernel, sürüm ve kurulum kontrollerinden sonra modülü bağımlılık sırasıyla değerlendirir.

`definePlugin` kaynak manifestinin TypeScript tipini korur. Derleyici, dağıtım şemasının doğrulama ve bütünlük kontrollerini paketleme ve kernel yükleme sınırında uygular. `defineServer`, `defineRuntime`, `defineBuilder` ve `definePrint` tipli setup fonksiyonunu döndürür. İstemci giriş noktası `@wrongform/plugin-sdk/client`, runtime, builder ve print deklarasyonlarını sunar.

## 3. Tanım yardımcıları (shared)

```ts
import { defineFieldType, defineValidator, defineFunction, defineDataSource, defineRemoteValidator, defineBlock } from '@wrongform/plugin-sdk'
```

### 3.1 Alan tipi

```ts
interface FieldTypeDef<P, V> {
  name: string                              // 'tckn' → tam id 'locale-tr/tckn'
  version: number                           // props şeması kırıcı değişince artar
  kind: 'field' | 'section' | 'repeat' | 'display'
  category: 'basic' | 'choice' | 'date' | 'media' | 'structure' | 'computed' | 'display' | 'locale' | 'payment'
  icon: string                              // @wrongform/ui ikon adı
  label: Text
  propsSchema: VldSchema<P>
  defaultProps: P
  presets?: readonly { name: string; label: Text; help?: Text; props: P; sensitive?: boolean }[] // palette ayrı öğe olarak sunulan hazır ayarlar
  defaultValueExpression?: Expr             // yeni düğümün logic.value değeri
  managedValueExpression?: (props: Props) => string | undefined // kaynak ayarından üretilen WFX ifadesi
  designOnly?: (props: P) => boolean         // true ise tasarım kartı çizilir, form yerleşiminde atlanır
  receipt?: (value: V, props: P, ctx: { locale; defaultLocale }) => { value; title?; text? } | undefined // gönderimden sonra katılımcıya gösterilen sonuç (tekrarlı grup dışında)
  valueSchema?: (props: P) => VldSchema<V>  // kind 'field' için zorunlu
  exprType: ExprType | ((props: P) => ExprType)
  expressions?: Readonly<Record<string, ExprType>>
  normalize?: (raw: unknown, props: P) => V | null      // trim, büyük harf, E.164 vb.
  isEmpty?: (value: V, props: P) => boolean
  validate?: (value: V, props: P, ctx: FieldValidateContext) => Issue[]   // saf, senkron
  check?: (node: Node, schema: FormSchema) => SchemaIssue[]               // yayın öncesi
  migrateProps?: (fromVersion: number, props: unknown) => P
  selection?: (props: P) => { member: string; multiple: boolean; options: readonly Option[] } // değeri kayıt olan seçim alanında seçimin yeri, yanıt dağılımı için
  pii?: boolean                             // true: varsayılan olarak sensitive işaretlenir
  export?: {
    columns: (node: FieldNode, props: P) => Array<{ suffix: string; label: Text }>
    cells: (value: V | undefined, props: P, locale: string) => Array<string | number | boolean | null>
  }
  ai: { description: string; propsHint?: string; examples?: Array<{ prompt: string; props: Partial<P> }> }
}
```

### 3.2 Validator, fonksiyon, veri kaynağı, uzak validator, blok

```ts
interface ValidatorDef<Params> {
  name: string                              // 'tr-iban'
  paramsSchema: VldSchema<Params>
  expressions?: Readonly<Record<string, ExprType>>  // WFX parametre adı ve beklenen sonuç tipi
  scope?: 'repeat'                          // tekrar bağlamı gerekir
  appliesTo: ExprType[] | 'any'
  validate: (value: unknown, params: Params, ctx: ValidateContext) => Issue | null   // saf, senkron
  messageKey: string                        // 'locale-tr.iban.invalid'
  ai: { description: string }
}

interface ExprFunctionDef { /* 05-expression-language.md §6.1 */ }

interface DataSourceDef<Params> {
  name: string                              // 'ilce'
  paramsSchema: VldSchema<Params>
  cacheTtlSeconds: number
  fetch: (params: Params, ctx: DataSourceContext) => Promise<Option[]>   // sunucuda çalışır
  static?: boolean                          // true: sonuç sadece params'a bağlı; runtime CDN önbelleği açılır
}

interface RemoteValidatorDef<Params> {
  name: string                              // 'mernis'
  paramsSchema: VldSchema<Params>
  timeoutMs: number                         // en fazla 10.000
  cacheTtlSeconds: number
  run: (params: Params, ctx: RemoteValidatorContext) => Promise<{ valid: boolean; data?: Record<string, unknown>; messageKey?: string }>
}

interface BlockDef { name: string; label: Text; category: string; fragment: BlockFragment; ai: { description: string } }
```

Paylaşılan tanım yardımcıları vld şemalarının props, değer ve parametre çıktı tiplerini taşır. `kind: 'field'` kaydı değer şemasını gerektirir. İfade fonksiyonu imzası ve alan doğrulama bağlamı engine'in public tiplerinden gelir. Veri kaynağı ve uzak validator çağrıları tenant, dil ve iptal sinyali alır.

`FieldTypeDef.ai.digitize` isteğe bağlı çıkarım tipi ve ISO alpha-2 ülke kodu bildirir. Sunucu bu bilgiyi yalnız etkin katkılardan eşler. Ülke kodu bölgesel adayları ayırır. Tablo eşlemesi tekrar alanında kullanılır. Bkz. [ADR 0635](../adr/0635-digitize-active-field-types.md).

`kind: 'display'` alanının isteğe bağlı `displayPrint(props, locale, defaultLocale)` katkısı, otomatik PDF için doğrulanmış `DisplayPrintBlock` çıktısı verir. Katkı yayın özelliklerini alır. Düz metin, sınırlı paragraf parçaları, başlık seviyesi, not tonu, ayırıcı ve yayın görseli çevrimdışı React yerleşiminde desteklenir. Görsel bloğu opak dosya kimliği, alternatif metin ve mantıksal hizalama taşır. Bkz. [ADR 0490](../adr/0490-static-display-print-blocks.md) ve [ADR 0491](../adr/0491-published-media-in-pdf.md).

`kind: 'field'` için isteğe bağlı sunucu `fieldPrint(value, props, context)` katkısı otomatik PDF'ye düz metin, etiketli tablo satırları veya onay kutusu listesi sağlar. Tablo isteğe bağlı `columns` başlıklarını taşırsa her satır başlık sayısı kadar değer verir ve her değer kendi sütununda basılır. Metin React ile kaçışlanır ve boş metne `showEmpty` uygulanır. Bağlam yanıt dilini, yayının varsayılan dilini, `showEmpty` ve `showAllOptions` seçeneklerini, motorun çözdüğü seçenekleri, bildirilen ifadelerin sonuçlarını (`expressionProps`) ve özgün yayının kilitli yerel alan verisini içerir. `null` sonucu alanı gizler. `undefined` dönen ve katkısı bulunmayan alanlar mevcut `export.cells` yolunu kullanır. Bkz. [ADR 0492](../adr/0492-matrix-print-table.md) ve [ADR 0494](../adr/0494-localized-calendar-dates-in-pdf.md).

İstemci girişi `kind: 'repeat'` katkıları için `repeatPropsSchema` sunar. Motor satır sayısını, satır içi kapsamı ve toplama yolunu yönetir.

Runtime girişinde `fields.registerDisplayRenderer(name, component)`, `kind: 'display'` tanımının bileşenini kaydeder. `DisplayRendererProps` doğrulanmış props, düğüm, görünüm kipi, etkin dil, varsayılan dil ve çeviri işlevini taşır. İçerik bileşeni cevap düzenleme işlevi almaz.

Alan katkısının `textTemplates` dizisi WFX içerebilen `Text` prop adlarını bildirir. Motor bu metinleri düğümün kapsamıyla derler. İçerik çizeri `interpolate(text)` ile aynı kapsamda metin üretebilir ve `parseInterpolation` ile biçimden önce kaynak parçalarını ayırabilir.

Tekrar içindeki doğrulamada `FieldValidationContext.siblingValues?.()` aynı grubun diğer etkin, görünür ve etkinleştirilmiş satırlarındaki aynı alanın değerlerini verir. `scope: 'repeat'` katkılarını inspector ve yayın denetimi tekrar kapsamına bağlar.

## 4. Contribution registry'leri

İşlev adları ilgili girişin `ctx` nesnesindeki katkı özelliğine aittir. `httpRoutes`, `ctx.http.route` üzerinden kaydedilir. Parametre tipleri [API raporundadır](../../packages/plugin-sdk/api.md).

<!-- sdk-registries:start -->
| Katkı | Server | Runtime | Builder | Print |
| --- | --- | --- | --- | --- |
| `fields` | `register` | `register`, `registerDisplayRenderer`, `registerRenderer` | `register`, `registerInspector` | `register`, `registerPrinter` |
| `validators` | `register` | `register` | — | — |
| `functions` | `register` | `register` | — | — |
| `dataSources` | `register` | — | — | — |
| `remoteValidators` | `register` | — | — | — |
| `blocks` | `register` | — | — | — |
| `templates` | `register` | — | — | — |
| `storage` | `register` | — | — | — |
| `antivirus` | `register` | — | — | — |
| `pdfRenderers` | `register` | — | — | — |
| `pdfLayouts` | `register` | — | `registerEditor` | — |
| `pdfOverlays` | `register` | — | `registerAcroFormEditor`, `registerCanvas`, `registerPlacementInspector`, `registerTemplateSerializer` | — |
| `pdfElements` | `register` | — | `register`, `registerInspector` | `register`, `registerRenderer` |
| `exports` | `register` | — | — | — |
| `notifyChannels` | `register` | — | — | — |
| `aiProviders` | `register` | — | — | — |
| `aiTools` | `register` | — | — | — |
| `authProviders` | `register` | — | `register` | — |
| `kmsProviders` | `register` | — | — | — |
| `workflowSteps` | `register` | — | `register` | — |
| `workflowTriggers` | `register` | — | — | — |
| `paymentProviders` | `register` | `register` | — | — |
| `signingProviders` | `register` | — | — | — |
| `mapProviders` | `register` | — | — | — |
| `locales` | `registerAddressFormat`, `registerMessages`, `registerPhoneMeta` | `registerAddressFormat`, `registerMessages`, `registerPhoneMeta` | `registerAddressFormat`, `registerMessages`, `registerPhoneMeta` | — |
| `adminPages` | `register` | — | `register` | — |
| `inboxActions` | `register` | — | `register` | — |
| `dashboardWidgets` | `register` | — | `register` | — |
| `builderPanels` | — | — | `register` | — |
| `builderLints` | — | — | `register` | — |
| `httpRoutes` | `http.route` | — | — | — |
| `jobs` | `define` | — | — | — |
<!-- sdk-registries:end -->

Sağlayıcı davranışları [yanıt ve dosya](phases/phase-3-runtime-submissions.md), [PDF](phases/phase-4-documents-pdf.md), [AI](phases/phase-5-ai.md), [iş akışı](phases/phase-6-workflow.md), [kurumsal kimlik ve anahtar yönetimi](phases/phase-7-enterprise.md) ve [ekosistem](phases/phase-8-ecosystem.md) tasarımlarında açıklanır.

`dashboardWidgets.register` yerelleştirilmiş etiketi, 12 kolonlu grid için varsayılan boyutu, vld yapılandırma şemasını ve sorgu işlevini doğrular. Sorgu doğrulanmış yapılandırmayı alır ve yalnız eklentinin etkin olduğu güncel kuruluş isteğinde çalışır. İptal edilen istek veya kaldırılan eklenti yeni sonuç yayımlayamaz. Bkz. [ADR 1411](../adr/1411-store-analytics-dashboard-layouts.md).

Builder girişindeki `dashboardWidgets.register` aynı yerel adı kullanır. İsteğe bağlı yapılandırma bileşeni `config, locale, disabled, onChange` alır. Görünüm bileşeni `config, data, locale` alır. Özel sorgu `DashboardWidgetReport<Data>` döndürebilir. `title` ve `summary` yönetim görünümünün yedeğinde ve düz metin olarak PDF'te kullanılır. Bkz. [pano bileşeni rehberi](../plugin-sdk/dashboard-widgets.md) ve ADR 1432.

Bir `adminPages` katkısı server ve builder girişlerinde aynı yerel kimliği kullanır. Sunucu kaydı yerelleştirilmiş başlığı, kuruluş düzeyinde gerekli yetkiyi ve isteğe bağlı gezinme etiketini belirler. Yerel yol `/<ad>` veya `/settings/<ad>` biçimindedir. Yönetim kabuğu URL'yi `/admin/extensions/<pluginId>` altında açar ve bileşene `AdminPageProps` ile arayüz dilini verir. Ayar yollarının menü girdisi kuruluş ayarlarında görünür. Bkz. [yönetim sayfası rehberi](../plugin-sdk/admin-pages.md) ve ADR 1431.

Bir `builderPanels` katkısı, `BuilderPanelProps` ile etkin sayfayı, seçili düğümleri, düzenleyici dilini ve taslaktan ayrılmış şema kopyasını okur. Etkin paketin bildirilen `builder` girişi mevcut editör import map'inden yüklenir. Bkz. [panel rehberi](../plugin-sdk/builder-panels.md) ve ADR 1429.

Gelen kutusu eylemi doğrulanmış yanıt kimliklerini ve parametreleri alır. Toplu seçim ve yerelleştirilmiş sonuç için [gelen kutusu eylem rehberi](../plugin-sdk/inbox-actions.md) ile örnek pakete bakın (ADR 1427).

Pano sorgu bağlamındaki `formMetrics(formId)`, görüntüleyen üyenin güncel analitik okuma yetkisini ve varsa panonun çalışma alanını doğrular. Eklentiye form adı, UTC dönem ve üç toplu sayaç döner. Bağlam çağrı tamamlandığında sona erer (ADR 1414).

`formMetrics` her UTC gününün üç sayacını da artan tarihle döndürür. Etkinliksiz günlerde sayaçlar sıfırdır (ADR 1416).

`formChoiceDistribution(formId, version, fieldId)` sabit yayımdaki uygun seçim alanı için hem analitik hem yanıt okuma yetkisini doğrular. Yalnız form adı, alan etiketi ve maskelenmiş dağılımı döndürür (ADR 1417).

`workflowMetrics(formId, workflowId, version, days)` formun analitik okuma yetkisini, pano çalışma alanını ve iş akışının forma ait olduğunu doğrular. Form adını ve sabit yayının toplu raporunu döndürür. Dönem 7, 30 veya 90 gündür (ADR 1419).

Yerleşik kayıtlı görünüm katkısı yapılandırmadaki form ve görünüm kimliklerini döndürür. Pano ucu mevcut gelen kutusu izinleriyle tabloyu uygulamada hazırlar (ADR 1420).

Yerleşik sabit soru katkısı form kimliğini ve şifrelenmiş planı döndürür. Pano ucu planı doğrular, yetkileri yeniden denetler ve maskeli toplamı uygulamada hesaplar (ADR 1422).

Ödeme eklentisi kendi `payment-<sağlayıcı>/payment` alanında `paymentFieldPropsSchema` ve `expressions: { amount: 'money' }` kullanır. Form tutarı motor tarafından hesaplanır. Sunucu aktif alanı sahibi olan eklentinin kayıtlı ödeme sağlayıcısına bağlar. Bkz. [ADR 1392](../adr/1392-bind-form-payment-quotes.md).

`checkoutAccount(config, signal)` yerel yapılandırma ve yetki anlık görüntüsünden `PaymentCheckoutAccount` döndürür. Özel `binding` değeri aynı hesabın aynı yapılandırma neslinde sabittir. `createIntent` yerel `reference` değerini en az 24 saat sağlayıcı idempotency anahtarı olarak kullanır. Sağlayıcı bu güvenceyi sunmuyorsa `PaymentCheckoutAccount.createIsIdempotent: false` bildirir ve `reference` değerini eşleştirme için kullanabilir. `getIntent` tahsilatta elde edilen, provizyonda tahsil edilebilir küçük birim tutarını döndürür. Her iki çağrı da `AbortSignal` alır. Bkz. [ADR 1394](../adr/1394-verify-respondent-payments.md).

Yönlendirmeli sağlayıcılar isteğe bağlı `returnUrl` alanında kurulumun sabit HTTPS dönüş adresini alır. Bu alan tarayıcı isteğinden kopyalanmaz. Sağlayıcı, desteklediğinde webhook ve iade metotlarını kaydeder. Bkz. [ADR 1395](../adr/1395-use-stripe-hosted-checkout.md).

Sağlayıcı isteğe bağlı `PaymentProviderDef.checkoutDataKeys` ile gerekli metin girdilerini ilan eder. Yayınlanan ödeme alanının `checkoutFields` eşlemesi bu anahtarları hassas alan kimliklerine bağlar. `x-wrongform-ui: field-mapping` katkısı, `x-wrongform-fields` altında her anahtar için yerelleştirilmiş bir etiket verir ve editörde her etiket için bir kaynak seçici açar. Bkz. [ADR 1453](../adr/1453-author-checkout-field-mappings-in-the-builder.md). İsteğe bağlı `PaymentProviderDef.checkoutDataSchema` bu metinlerin biçimini rezervasyon açılmadan doğrular. Sunucu yalnız etkin, tekrarsız ve doğrulanmış kaynaklardan gerekli değerleri seçer ve `PaymentIntentInput.checkoutData` ile oluşturma çağrısına taşır. Bkz. [ADR 1450](../adr/1450-bind-checkout-data-to-published-form-fields.md).

iyzico Checkout Form taşıması `PluginNetContext.fetch` üzerinden seçili ortamın sabit API adresine gider. Taşıma kendi imza doğrulamasını uygularken katılımcı verisi ve sır eşlemesini eklenti kaydına bırakır. Bkz. [ADR 1449](../adr/1449-verify-iyzico-hosted-checkout-responses.md).

Ödeme sağlayıcısının `handleWebhook(request, config, now)` metodu ham isteği doğrular. `verified` sonucu teslim ve ödeme kimlikleri, hesap bağı, sağlayıcı kaydı, durum, başlangıç tutarı, olay tutarı ve para birimini taşır. Sunucu aynı kuruluş ve ödeme kaydıyla eşleşen olayları bir kez yazar. `payment.captured`, `payment.failed` ve `payment.refunded` olayları `{ paymentId, submissionId, amountMinor, currency }` taşır. Yanıt henüz kaydedilmediyse `submissionId` değeri `null` olur. İadede `amountMinor` birikimli iade tutarıdır. Bkz. [ADR 1397](../adr/1397-verify-stripe-payment-notifications.md).

iyzico, HPP V3 imzasını etkin ortamın sırrıyla doğrular ve checkout sonucunu imzalı sağlayıcı okumasından alır. Başarı ve hata bildirimleri yalnız sağlayıcı ödeme kimliği ile terminal durum eşleşirse normalize edilir. Onay bekleyen başarı bildirimi yeniden denenebilir. Bkz. [ADR 1454](../adr/1454-verify-iyzico-hosted-payment-notifications.md).

İade desteği olan sağlayıcı `PaymentCheckoutAccount.refunds` altında tahsil edilen ve iade edilen tutarları okur, sabit `reference` ile iade başlatır ve sağlayıcı iade kimliğiyle durumu sorgular. Tüm işlemler aynı hesap ve kimlik bilgisi anlık görüntüsünü kullanır. `PaymentRefunds.createIsIdempotent` varsayılan olarak `true` değerindedir ve en az 24 saat sağlayıcı tekrar koruması gerektirir. `false` bildiren checkout ve iade katkıları bir rezervasyonda en fazla bir oluşturma çağrısı alır. Başarılı okumalar ve makbuz tekrarları korunur. Bkz. [ADR 1448](../adr/1448-preserve-single-attempt-payment-reservations.md) ve [ADR 1398](../adr/1398-reserve-administrator-refunds.md).

iyzico, imzalı checkout sonucunu kuruluş hesabındaki Transaction Details kaydıyla eşleştirir. Tek kalem için başarılı iade kayıtlarını toplar ve sağlayıcının bakiye durumuyla karşılaştırır. Refund V2 isteğindeki yerel referans sağlayıcıda ilişkilendirme içindir. İade her rezervasyon için en fazla bir kez gönderilir. Bkz. [ADR 1455](../adr/1455-connect-iyzico-administrator-refunds.md).

İsteğe bağlı `PaymentRefunds.reconcile(intentId, reference, signal)` tek denemelik rezervasyonun sağlayıcıdaki doğrulanmış başarı kaydını özgün referansla okur. Kesin sonuç bulunmazsa `null` döner. Uygulama özgün hesap bağını, tutarı ve para birimini doğrular. Bu metot iade başlatmaz. Bkz. [ADR 1456](../adr/1456-reconcile-single-attempt-refunds.md).

`SigningProviderDef.sign(pdf, input, config, signal)` son PDF baytlarını üretir. Belge işçisi etkin sağlayıcının kuruluş yapılandırmasını doğrular ve zaman sınırlı iptal sinyali geçirir. Görünür imza dikdörtgeni PDF noktası, sayfa numarası bir tabanlıdır. Bkz. [ADR 1403](../adr/1403-version-document-signing-policy.md).

`BuilderLintDef.run(schema, context?)` isteğe bağlı `context.isPii(type, version)` ile editöre gelen etkin alan kataloğunun tam sürümündeki PII işaretini sorgulayabilir. Önceki tek parametreli katkılar aynı biçimde çalışır.

`workflowSteps.register(def)` bir VLD config şeması, ayrıştırılabilir varsayılan config, kategori, ilan edilen sonuçlar ve `enter` işlevi alır. Akış bağlamı anlık görüntüde ifade değerlendirmesi ve mevcut akış zamanından sabit süre hesabı sağlar. `durationMilliseconds` ve `workflowStepIdSchema` saf motor ile ortak doğrulamayı sağlar. Adımın `canWait` ve `branches(config)` metaverisi yayımlama denetimine girer. Ayrım ve birleşme sonuçları saf motor tarafından işlenir. Builder bileşeni etkin adım yapılandırması ile okunabilir dal ve alan seçenekleri alır ve değişiklikleri konağa verir. Bkz. [ADR 0734](../adr/0734-workflow-step-inspector-contract.md). Bkz. [ADR 0728](../adr/0728-workflow-control-step-context.md).

`storage.createLocal(root)` yalnız sunucunun yerel sürücü fabrikasını bağladığı çekirdek adaptörde vardır. Genel dosya sistemi veya dizin yetkisi vermez. Bkz. [ADR 0333](../adr/0333-local-stream-storage.md).

`antivirus.scanClamAv(stream, endpoint)`, yalnız sunucunun eşlediği çekirdek tarayıcıya verilir. Bağlı işlev ClamAV bayt akışını ve tarama sonucunu kapsar. Bkz. [ADR 0356](../adr/0356-clamav-instream-transport.md).

`pdfRenderers.register(def)` kurulum sırasında bildirilen katkının yapılandırma şemasını ve `render` işlevini denetler. `rasterize` tanımlanırsa işlev olmalıdır. Kuruluş kayıtları etkin eklentiler üzerinden çözülür.

`pdfRenderers.transport` yalnız çekirdek `pdf-chromium` eklentisine ve yapılandırılmış kuruluma verilir. `render(input, signal?)` ile `rasterize(pdf, options, signal?)` etkin kuruluş bağlamında çalışır. Raster seçeneklerindeki `maxSourcePages` belgenin toplam sayfasını sınırlar, `maxDimension` yalnız büyük rasterları küçültür. Bkz. [ADR 0637](../adr/0637-digitize-pdf-rasterization-limits.md). Hedef ve sır sunucunun taşımasına aittir. Bkz. [ADR 0477](../adr/0477-private-pdf-renderer-transport.md).

`pdfLayouts.register(def)` vld şablon şeması, yerel dosya ve doğrulama planı ile çevrimdışı HTML üretim işlevini alır. Plan planlanan yayın varlığı kimliklerini, logo ve doğrulama adresi gereksinimini bildirir. Sunucu yalnız yetkili kapsamı ve önceden doğrulanmış varlıkları HTML üreticisine verir. Builder girişi aynı yerleşim adıyla başlangıç tanımı oluşturucusu ve tipli düzenleyici kaydeder. İsteğe bağlı `prepareGeneration(form)` model önerisinin VLD giriş şemasını ve düzen tanımına dönüştürücüsünü verir. Sunucu giriş, tam tanım ve varlık planını sırayla doğrular. Bkz. [ADR 0632](../adr/0632-pdf-layout-ai-schema.md).

İsteğe bağlı `validatePublication(definition)` ilk yayın ve sonraki sürüm yazımlarında yapısal ayrıştırmadan sonra çalışır. `false` yayımlamayı reddeder. Taslak önizleme ve geçmiş yayınların okunması mevcut tanım şemasıyla çalışır. Bkz. [ADR 1641](../adr/1641-validate-wfx-before-pdf-template-publication.md).

`pdfOverlays.register(def)` kaynak PDF incelemesini, tek sayfalık önizleme hazırlığını, şablon şemasını, özel kaynak ve yazı tipi planını ve ikili PDF üretimini kaydeder. Eklenti kaynak baytlarını, basılabilir kapsamı, doğrulanmış görselleri ve QR kodlayıcısını çağırandan alır. Kayıt yeni dosya sistemi veya ağ yetkisi vermez. Bkz. [ADR 0542](../adr/0542-pdf-overlay-provider-registration.md). `validateSource(definition, bytes, signal)` şablon ölçülerini ve PDF alan bağlarını yetkili kaynakla karşılaştırır. Geçersiz eşleşme false döner. İptal ya da okuyamama hatası çağırana iletilir. Önceki sağlayıcılar bu isteğe bağlı yöntemi bildirmeden üretime devam edebilir. Yayımlama kaynak denetimi gerektirir. Bkz. [ADR 0552](../adr/0552-overlay-template-source-validation.md). Builder girişindeki `registerCanvas(component)`, seçili sayfanın özel rasterını ve fiziksel yerleşimlerini React yüzeyine taşır. Kaynak erişimini ve form düzenlemelerini konak yönetir. Bkz. [ADR 0551](../adr/0551-overlay-placement-canvas.md). Yerleşim denetçisi, seçili kutunun tipli bağını ve taslak şemasını alır. Bkz. [ADR 0555](../adr/0555-overlay-position-bindings.md). `overlayCharacterPitch(rect, boxes)`, sayı veya fiziksel aralık bilgisini PDF puanına çevirir. `registerAcroFormEditor(component)`, yetkili kaynak alanlarını ve onaylanmış bağları düzenleyen bileşeni kaydeder. Bkz. [ADR 0558](../adr/0558-overlay-acroform-editor.md). `registerTemplateSerializer(serializer)`, kaynak kimliği, sayfalar, yerleşimler, yazı tipi ve AcroForm bağlarından yayımlanabilir tanım hazırlar. İsteğe bağlı ikinci dönüştürücü, yayımlanmış tanımı doğrular ve geri yüklenebilir taslağa çevirir. Fiziksel karakter aralığı PDF puanı olarak geri açılır. Bkz. [ADR 0560](../adr/0560-overlay-editor-publication.md) ve [ADR 0562](../adr/0562-reopen-overlay-templates.md).

Bildirim mesajındaki `attachments[].pdf`, konak tarafından hazırlanmış PDF’nin dosya adını ve baytlarını taşır. SMTP alındı e-postasında tek bir PDF’yi `maxEmailPdfBytes` sınırında MIME eki olarak gönderir. Bkz. [ADR 0568](../adr/0568-smtp-prepared-pdf-attachment.md). Pano raporu `preparedPdf` ile saklanan dosya kimliği olmadan hazırlanmış PDF taşır. SMTP bu alanı yalnız `dashboard-report` şablonunda ve aynı boyut sınırında kabul eder (ADR 1426).

Client SDK içindeki `choiceSourceSchema` seçenek kaynağının ortak şemasını verir. `FieldRendererProps.searchDatasetOptions` doldurma ortamının sağladığı isteğe bağlı arama geri çağrısıdır. Denetim sorgu değişikliklerini iletir ve seçenekleri `state.options` içinden okur.

AI sağlayıcısı `listModels(config, signal?)` ile bağlantı denetiminin iptal sinyalini alır. Ağ istekleri aynı sinyali taşır.

Yanıt verisi işleyen yetkili sunucu çağıranı, `AiChatRequest.responseData` içinde yapılandırılmış değerleri ve hassas alan yollarını verir. Alan anahtarları, araç kimlikleri ve araç adları şema tanımlayıcılarıdır. Gerçek yanıt değerlerini bu tanımlayıcılara yerleştirmeyin. Model bağdaştırıcısı ek veriyi işlenmiş mesajlarda alır. Bkz. [ADR 0592](../adr/0592-response-ai-privacy-boundary.md).

`aiProviders.ollama` yalnız yapılandırılmış kurulumun çekirdek Ollama eklentisine verilir. Model listeleme, inceleme ve sohbet işlemleri etkin kuruluş bağlamında çalışır. Origin, IP ve ağ sınırlarını konak belirler. Bkz. [ADR 0582](../adr/0582-local-ollama-transport.md).

`aiTools.register(def)` manifestteki katkıyı kurulum sırasında alır. Araç adı küçük harfle başlar ve küçük harf, sayı veya kısa çizgi içerir. Açıklama, benzersiz AI özellikleri, vld giriş şeması ve çalıştırıcı gerekir. Tam ad `pluginId/name` biçimindedir. Bkz. [ADR 0584](../adr/0584-ai-tool-registration.md).

Registry'ler kernel açılışının 7. adımında dondurulur (`01-architecture.md §4`).

Sunucu kaydı ilgili fazın tipli sağlayıcı sözleşmesini alır. Yapılandırma ve parametre tipleri vld şemasının çıktısından çıkarılır. Export biçimi, anahtarlı sütunlar ve aynı anahtarları taşıyan JSON satırları ile dosya akışları alır. PDF öğesi sunucuda doğrulanmış props, basılabilir WFX kapsamı ve belge metadata’sı taşıyan `PdfElementRenderModel` aracılığıyla HTML üretir. Eklenti varsayılan props değeri yükleme sırasında denetlenir. Tenantın etkin eklentileri tam adla çözülür. Builder ve print entry'leri aynı yerel öğe adına inspector veya baskı bileşeni bağlar. Builder inspector öğenin özelliklerini, belge dilini ve özellik değiştirme geri çağrısını alır. Builder tarafındaki `register` çağrısı, düzenlenen JSON özelliklerini şablona eklemeden önce ayrıştırır. Workflow adımı, doğrulanmış config, run ve submission özeti, zaman ve iptal bağlamıyla çalışır.

Builder panel kaydı sol veya sağ panel alanını ve bileşenini belirtir; linter form şemasını alır. Admin sayfasının sunucu kaydı rota, başlık ve izin taşır. Builder bileşeni `id` ile eşleştirilir. Dashboard widget builder bileşeni sunucu sorgusu çıktısını ve config'i alır. Auth giriş bileşeni, inbox parametre bileşeni ve ödeme bileşeni katkının yerel adına göre kaydedilir. Sunucu callback'leri istemci kayıtlarının parçası değildir.

AI sağlayıcısı HTTP reddini `AiProviderHttpError` ile bildirebilir. Tür, HTTP durumunu taşır. Adaptör, yanıt gövdesini kapatır ve kullanıcıya iletilen hata metninde sağlayıcı gövdesini kullanmaz. Gateway yalnız ilk çıktıdan önce geçici durumlarda yedeğe geçer. Bkz. [ADR 0579](../adr/0579-transient-ai-failover.md).

## 5. Hook'lar

### 5.1 Semantik

```ts
ctx.hooks.on('submission.beforeSave', async (input, h) => {
  if (blocked(input.submission)) h.veto('locale-tr.blocked', 'Bu başvuru kabul edilemez')
  return { submission: { ...input.submission, tags: ['review'] } }
}, { priority: 50 })
```

- Handler'lar `priority` artan sırada (varsayılan 100) çalışır; her biri öncekinin çıktısını alır. `undefined` dönmek girdiyi değiştirmez.
- `h.veto(code, message)` zinciri durdurur; çağıran çekirdek servis işlemi `WfError(code)` ile reddeder.
- Zaman bütçesi: 200 ms üstü uyarı log'u; 2 sn'de zaman aşımı. Zaman aşımı veya exception, hook'un `failMode`'una göre işlenir: `closed` → işlem reddedilir; `open` → handler atlanır, hata log'lanır.
- Hook handler'ı tenant için etkin olmayan bir eklentiye aitse o tenant'ın işlemlerinde çağrılmaz.
- Eşit öncelikte kayıt sırası korunur. Her handler önceki başarılı adımdan kalan durumu alır ve yalnız katalogda belirtilen alanları değiştirebilir. Handler'ın döndürdüğü `issues`, mevcut sorunlara eklenir. Veto alanı değiştirilemeyen hook'larda da kullanılabilir ve hata politikasından bağımsız olarak işlemi durdurur.
- Hook durumu ve dönüş değerleri bağımsız veri kopyaları olarak işlenir. Handler'ın girdi üzerindeki değişiklikleri ancak döndürdüğü izinli alanlar üzerinden uygulanır.
- `h.signal` her handler'ın zaman aşımında iptal edilir. Uyarı ve hata kayıtları hook, eklenti, tenant ve istek kimliklerini taşır. Handler'ın girdisi ve hata metni log'a eklenmez. Tenant bağlamı olmayan işlemlerde yalnız izinli çekirdek eklenti handler'ları çalışır.
- `ctx.hooks.on` setup sırasında ilgili `hooks:<ad>` bildirimi ve kurulum onayı gerektirir. Eklenti başarısız olduğunda, durduğunda veya yenilendiğinde kendi kayıtları kaldırılır.
- `form.ops.beforeApply` girdisindeki `form`, `{ id, workspaceId, draftRev, schema }` taşır. `ops` listesi `{ opId, op }` zarfları içerir. Hook, mevcut kimlikler ve sıra korunarak op gövdelerini güncelleyebilir. Sunucu dönüşü doğrular ve geçersiz sonuç yazımı geri alır.

`export.row` girdisi çıktı kolonu ve ona karşılık gelen JSON hücreleriyle sınırlıdır. `form` nesnesinde `id`, `workspaceId` ve `versionId` bulunur. Ana ve ek tablolardaki hücre dönüşü kolon sayısını korur. Bkz. [ADR 0439](../adr/0439-export-attachments-and-rows.md).

### 5.2 Katalog

<!-- sdk-hooks:start -->
| Hook | Girdi → Çıktı | failMode | Faz |
| --- | --- | --- | --- |
| `form.ops.beforeApply` | `{ form, ops, actor }` → `ops` (op reddi veto ile) | closed | 2 |
| `form.beforePublish` | `{ form, schema, issues }` → `issues` eklenebilir | open | 2 |
| `runtime.bootstrap` | `{ form, version, link, payload }` → `payload` | open | 3 |
| `session.beforeStart` | `{ link, request: { ip, country, userAgent } }` → veto | closed | 3 |
| `submission.beforeValidate` | `{ schema, values, session }` → `values`, ham JSON cevapları | closed | 3 |
| `submission.validate` | `{ schema, values, session, issues }` → `{ issues }` eklenebilir | closed | 3 |
| `submission.beforeSave` | `{ submission }` → `submission.tags` ve `submission.meta.extra` veya veto | closed | 3 |
| `submission.beforeStatusChange` | `{ submission, from, to, actor }` → veto | closed | 3 |
| `file.beforeAccept` | `{ file, owner, sniffedMime }` → `{ action: 'accept' \| 'quarantine' \| 'reject', reason? }` | closed | 3 |
| `export.row` | `{ form, columns, row }` → `row` | open | 3 |
| `webhook.beforeDeliver` | `{ webhook, event, payload }` → `payload` | open | 3 |
| `notify.beforeSend` | `{ channel, message }` → `message` / veto | open | 3 |
| `http.csp` | `{ surface: 'admin' \| 'runtime', directives }` → `directives` | open | 3 |
| `document.beforeRender` | `{ submission, template, model: { options } }` → `model.options` | closed | 4 |
| `document.afterRender` | `{ document, bytes }` → `bytes` | closed | 4 |
| `ai.beforeRequest` | `{ feature, request }` → `request` / veto | closed | 5 |
| `ai.afterResponse` | `{ feature, request, response }` → `response` | open | 5 |
| `workflow.beforeTransition` | `{ run, step, transition, actor }` → veto | closed | 6 |
| `auth.beforeLogin` | `{ user, method, request }` → veto | closed | 7 |
| `audit.redact` | `{ entry }` → `entry` | open | 7 |
<!-- sdk-hooks:end -->

Yeni hook eklemek: bu tabloya satır + `packages/plugin-sdk/src/hooks.ts` içindeki `HookMap` tipine giriş + çekirdek serviste çağrı noktası.

## 6. Event'ler

### 6.1 Zarf

```ts
interface EventEnvelope<T = unknown> {
  id: string                                // evt_...
  type: string                              // 'submission.created'
  version: number                           // payload şema sürümü
  tenantId: string | null
  occurredAt: string                        // ISO
  actor: { type: 'user' | 'respondent' | 'apiKey' | 'system' | 'plugin'; id: string | null }
  subject: { type: string; id: string }
  data: T
  correlationId: string                     // isteğin requestId'si veya üst event'in correlationId'si
  causationId?: string                      // bu event'i tetikleyen event'in id'si
}
```

### 6.2 Teslim semantiği

- Event, iş verisiyle **aynı transaction'da** `core.outbox`'a yazılır (`ctx.events` değil, çekirdek servis `tx.emit(...)` kullanır).
- `tx.emit` işlem bağlamındaki tenant, aktör ve zamanı kullanır. Bir üst event varsa korelasyonu korunur ve üst event kimliği `causationId` olur. Payload yayınlanmadan önce tanımın vld şemasından ve JSON doğrulamasından geçer. Sürüm belirtilmediğinde en yeni tanım kullanılır.
- PostgreSQL bildirimi event kimliğini taşır ve satırı yazan transaction commit edildiğinde teslim edilir.
- Dağıtıcı (`core.outbox.dispatch`) her 1 sn'de ve `NOTIFY wf_outbox` geldiğinde çalışır; her abone için `evt.<consumer>` pg-boss kuyruğuna iş koyar, `dispatched_at`'i işaretler.
- Her tarama en fazla 500 satırı kilitler. pg-boss yazımı ve `dispatched_at` aynı transaction'a aittir. Yerel tüketici adı eklenti kimliğiyle nitelenir. Tek başına `*` tüm türlerle eşleşir. Noktalı desende her `*` tek bir bileşeni karşılar.
- Tenant event'leri yalnız tenant'ta etkin abonelere dağıtılır. Tenant'sız event'leri çekirdek eklentilerin aboneleri alır. `core.dashboard_report_requested` eklenti aboneliklerine dağıtılmaz.
- En az bir kez teslim. SDK, handler'dan önce `core.event_consumptions (consumer, event_id)` kaydını aynı tenant veya platform transaction'ında ayırır. Yalnız kaydı alan teslim handler'ı çalıştırır. Hata veya iptalde kayıt, handler'ın aynı transaction'daki yazımları ve ürettiği event'ler birlikte geri alınır. Dış sistem etkileri için tüketici event kimliğini idempotentlik anahtarı olarak kullanır.
- Handler hatasından sonra yeniden deneme gecikmeleri 5 sn, 30 sn, 2 dk, 10 dk, 1 sa ve dört kez 6 sa olur. Onuncu handler hatasında teslim `dead` olur. Teslim satırı, aynı deneme numarasını taşıyan eşzamanlı işleri seri hale getirir. Her handler, dış transaction içindeki bir savepoint'te çalışır. Savepoint geri alındığında dış transaction deneme kararını kaydeder. Worker iptali veya transaction'ın tamamlanmasını engelleyen altyapı hatası deneme hakkı tüketmez.
- Dağıtıcı, süresi gelen tekrarları pg-boss'a aynı transaction içinde taşır. Platform işlemi, dead teslim için yeni bir nesil açar ve ilk denemeyi kuyruğa hazırlar. Eski nesil işler atlanır. Platform listesine yalnız teslim üstverisi dahil edilir.
- Platform HTTP üzerinden yeniden deneme isteği, yeni nesil kaydıyla aynı transaction'da platform kapsamlı `job.retry_requested` olayı yazar.
- Worker, handler'ı bulunan her tüketici için `evt.<consumer>` kuyruğuna bağlanır. Bir saniyelik tarama kayıtları yeniden okur ve yeni abonelerin kuyruklarını dağıtımdan önce hazırlar. Kapanışta tarama durur ve worker'lar devam eden teslimleri bekler. pg-boss hatalarında payload ve handler hatasının ayrıntıları yer almaz.
- Atanmış hedefin işçisi tüm ilgili teslim kuyruklarını hazırlar ve yalnız atanmış çalışma için doğrulanmış tüketicilere bağlanır. Diğer teslimler aynı hedefin kuyruğunda bekler. Bkz. [ADR 1049](../adr/1049-run-outbox-and-workflow-queues-on-assigned-databases.md).
- Kernel'in süreç içi dinleyicileri, outbox dağıtım transaction'ı commit edildikten sonra event kimliğini, türünü ve tenant'ını alır. Bildirim tam event adına göre ve dağıtımı yapan süreçte gönderilir. Dinleyici hatası kalıcı teslimi etkilemez.
- Aynı subject için sıra garanti **edilmez**; tüketiciler `occurredAt` ve varlık sürümleriyle kendileri karar verir.

### 6.3 Abonelik ve yayın

```ts
ctx.events.on('submission.created', async (evt, e) => { ... }, { consumer: 'notify-new-submission' })
ctx.events.on('submission.*', handler, { consumer: 'analytics-ingest' })
ctx.events.define('payment.captured', 1, v.object({ submissionId: v.string(), amountMinor: v.number() }))  // tam ad: 'payment-stripe.payment.captured'
await ctx.events.emit('payment.captured', { ... }, { subject: { type: 'submission', id } })
```

Eklentiler kendi ad alanlarında event tanımlar ve yayınlar. Kendi ad alanına yönelik onaysız desenler yalnız eklentinin tanımladığı event'leri kapsar. Çekirdek ve diğer eklentilerin event'leri için aynı desenle `events:subscribe:<desen>` izni manifestte bildirilmiş ve kurulumda onaylanmış olmalıdır. Tanım ve abonelik setup'ta yapılır.

`emit` etkin istek veya iş bağlamındaki tenant'ı ve eklenti aktörünü kullanır. `tenantId` verilirse etkin kapsamla eşleşir. Tenant'sız event'i çekirdek eklenti platform bağlamında yayınlayabilir. Handler `tenantId`, `now` ve `signal` alır. Handler çağrısında yayınlar mevcut transaction'ı, korelasyonu ve üst event kimliğini kullanır. Handler tamamlandığında bu transaction erişimi kapanır.

### 6.4 Çekirdek event kataloğu

| Event | Subject | `data` (özet) | Faz |
| --- | --- | --- | --- |
| `tenant.created` / `tenant.updated` / `tenant.suspended` | tenant | `{ slug, planId }` | 1 |
| `member.invited` / `member.joined` / `member.removed` | membership | `{ userId, roleKey }` | 1 |
| `plugin.enabled` / `plugin.disabled` | plugin | `{ pluginId, version }` | 1 |
| `plugin.config_updated` / `plugin.secret_updated` | plugin | `{ pluginId, version }` | 1 |
| `plugin.permissions_approved` | plugin | `{ pluginId, version }` (platform kapsamı) | 1 |
| `member.updated` | membership | `{ userId, roleKey }` | 1 |
| `role.created` / `role.updated` / `role.deleted` | role | `{ key }` | 1 |
| `workspace.created` / `workspace.updated` / `workspace.deleted` / `workspace.grants_changed` | workspace | `{ workspaceId }` | 1 |
| `plan.created` / `plan.updated` | plan | `{ name }` (platform kapsamı) | 1 |
| `ai.pricing_updated` | ai_pricing | `{ provider, model, inputMicrosPerMillion, outputMicrosPerMillion }` (platform kapsamı) | 2 |
| `tenant.ai_settings_updated` | tenant | `{ provider, model }` (AI kapalıysa null) | 2 |
| `apikey.created` / `apikey.revoked` | api_key | `{ prefix }` | 1 |
| `job.retry_requested` | job | `{}` (platform kapsamı) | 1 |
| `account.factors_reset` | user | `{}` (platform kapsamı) | 8 |
| `form.created` / `form.archived` / `form.deleted` | form | `{ title, workspaceId }` | 2 |
| `form.published` | form | `{ versionId, version, schemaHash }` | 2 |
| `link.created` / `link.revoked` | access_link | `{ formId, kind }` | 3 |
| `session.started` | respondent_session | `{ formId, versionId, linkId }` | 3 |
| `draft.saved` | respondent_session | `{ formId, pageId }` | 3 |
| `submission.created` | submission | `{ formId, versionId, number, values, meta }` | 3 |
| `core.notify_team_requested` | submission | `{ deliveryId, ciphertext, keyVersion }` (çekirdek kuyruk) | 3 |
| `core.notify_team_completed` | submission | `{ deliveryId, outcome }` (gönderildi veya atlandı) | 3 |
| `core.notify_receipt_completed` | submission | `{ outcome }` (gönderildi veya atlandı) | 3 |
| `core.notify_correction_requested` | submission | `{ correctionId }` (çekirdek düzeltme teslim kuyruğu) | 3 |
| `core.notify_correction_completed` | submission | `{ correctionId, outcome }` (gönderildi veya atlandı) | 3 |
| `submission.updated` | submission | `{ changedKeys, by: 'respondent' \| 'admin' \| 'system' }` | 3 |
| `submission.status_changed` | submission | `{ from, to }` | 3 |
| `submission.note_added` | submission | `{ noteId }` | 3 |
| `submission.assigned` / `submission.tagged` | submission | `{ assigneeId }` / `{ added, removed }` | 3 |
| `submission.deleted` / `submission.anonymized` | submission | `{ formId }` | 3 |
| `submission.retention_completed` | submission | `{ formId, publicationId, action, afterDays }` | 3 |
| `submission.encryption_rewritten` | submission | `{ submissionIds, keyVersion }` | 7 |
| `saved_view.deleted` | saved_view | `{ formId, visibility }` | 3 |
| `file.uploaded` / `file.scan_requested` / `file.accepted` / `file.rejected` | file | `{ ownerType, ownerId, mime, size }` | 3 |
| `core.export_requested` | export | `{}` | 3 |
| `export.completed` | export | `{ fileId, rowCount }` | 3 |
| `export.output_expired` | export | `{ fileId }` | 7 |
| `export.schedule_created` | export_schedule | `{ enabled }` | 3 |
| `export.schedule_updated` | export_schedule | `{ enabled }` | 3 |
| `export.schedule_fired` | export_schedule | `{ queuedCount, failureCode }` | 3 |
| `core.dashboard_report_requested` | dashboard | `{ userId, dueAt, scheduleRevision }` | 8 |
| `webhook.delivery_failed` | webhook | `{ deliveryId, attempt, status }` | 3 |
| `webhook.redelivery_requested` | webhook | `{ deliveryId, replayOf }` | 3 |
| `webhook.disabled` | webhook | `{ failureStreak: 10 }` | 3 |
| `theme.created` / `theme.updated` / `theme.archived` | theme | `{}` | 3 |
| `domain.created` / `domain.archived` / `domain.restored` | domain | `{}` | 3 |
| `dataset.imported` | dataset | `{ version, rowCount, mode }` | 3 |
| `dataset.created` / `dataset.updated` / `dataset.archived` / `dataset.restored` | dataset | `{}` | 3 |
| `domain.verified` | domain | `{ method: 'dns' \| 'http' }` | 3 |
| `document.generated` | document | `{ submissionId, templateId, fileId, sha256 }` | 4 |
| `document.revoked` | document | `{ reason }` (neden anahtarı) | 4 |
| `core.document_render_requested` | document | `{}` (belge işçisine özel istek) | 4 |
| `core.ai_digitize_requested` | ai_digitize | `{}` (dijitalleştirme işçisine özel istek) | 5 |
| `core.notify_receipt_pdf_requested` | submission | `{ documentId }` (belge işi sonuçlandıktan sonra çekirdek e-posta teslimi) | 4 |
| `core.document_bulk_requested` | document_batch | `{}` (belge paketi işçisine özel istek) | 4 |
| `ai.job.completed` / `ai.job.failed` | ai_job | `{ feature, usage }` | 5 |
| `workflow.run.started` / `workflow.run.completed` / `workflow.run.failed` | workflow_run | `{ submissionId, outcome }` | 6 |
| `workflow.run.status_not_applied` | workflow_run | `{ submissionId, status }` | 6 |
| `workflow.task.created` | workflow_task | `{ runId, stepId }` | 6 |
| `workflow.task.reassigned` | workflow_task | `{ runId, stepId, userId }` | 6 |
| `workflow.task.reminded` | workflow_task | `{ runId, stepId, dueAt }` | 6 |
| `workflow.task.completed` / `workflow.task.escalated` | workflow_task | `{ runId, stepId, decision }` | 6 |
| `core.workflow.step_requested` / `core.workflow.timer_requested` | workflow_run | token ve adım ya da zamanlayıcı kimliği | 6 |
| `workflow.sla.breached` | workflow_task | `{ dueAt }` | 6 |
| `gdpr.request.created` | gdpr_request | `{ kind }` | 3 |
| `core.gdpr.export_requested` | gdpr_request | `{}` (özel çıktı kuyruğu) | 3 |
| `core.gdpr.erase_requested` | gdpr_request | `{}` (onaylanan anonimleştirme kuyruğu) | 3 |
| `gdpr.request.completed` | gdpr_request | `{ kind }` | 3 |
| `legal_hold.created` / `legal_hold.released` | legal_hold | `{ subjectType, subjectId }` (atanmış hedefin denetim olayları) | 7 |

`member.removed`, üyelikle birlikte kaldırılan doğrudan workspace grant'lerini ve iptal edilen tenant API anahtarlarını da temsil eder.

Çekirdek bildirim tüketicisi `member.invited` olayından davet teslimini başlatır. Tüketici çekirdek tarafından kaydedilir ve eklenti etkinliğine bağlanmaz. Eklentilerin abonelik yetkileri normal şekilde denetlenir. Olay, bildirim kuyruğu ve audit yükleri e-posta adresi veya davet bağlantısı taşımaz.

`ctx.audit.captureCoreEvents()` setup sırasında çekirdek kataloğu için kalıcı denetim tüketicisi kaydeder. Tenant eklenti etkinliğinden bağımsız çalışır ve eklentinin kendi tanımladığı olayları almaz. Kernel zarf üstverisini yazar. Saklama kilidi değişikliklerinde şemayla doğrulanmış hedef türü ve kimliği de denetime eklenir. Cephe eklentiye olay yükü, SQL veya ayrı yazım yetkisi açmaz.

`submission.created` payload'ı değerleri içerir; `sensitive` alanlar Faz 7'den itibaren payload'da `"[encrypted]"` olarak yer alır. `submission.beforeSave` kancasının `submission.values` alanı da aynı güvenli projeksiyonu kullanır. Kanca açık alanları, koruma işaretlerini ve tekrar sırasını görür.

## 7. Sunucu bağlamı (`defineServer`)

```ts
import { defineServer } from '@wrongform/plugin-sdk'

export default defineServer(ctx => {
  ctx.lifecycle.onStart(() => ctx.log.info({}, 'Plugin started'))
})
```

`defineServer`, eklenti kurulum işlevinin `ServerContext` parametresini tipler. Genel bağlam ve barındırma servislerinin tam imzaları [API raporunda](../../packages/plugin-sdk/api.md#shared-declarations) bulunur. Katkı ve izin bildirimi, bağlamdaki işlemin çalıştırılabilmesini belirler.

Cephe (facade) arayüzleri ilgili fazın tasarım bölümünde tanımlanır. Tüm cephe çağrıları mevcut tenant bağlamında (iş veya istekten) çalışır; tenant bağlamı yoksa açıkça `ctx.withTenant(tenantId, fn)` gerekir (sadece `trust: core` ve `tenants:iterate` izinli eklentiler).

`ctx.log` alanları ve kısa sabit iletiyi ayrı alır. Kernel `pluginId`, `tenantId` ve `requestId` alanlarını etkin bağlamdan yazar. Bağlam dışındaki tenant ve istek kimlikleri `null` olur. Bilinen hassas anahtarların değerleri ve `{ sensitive: true, value }` ile işaretlenen nesneler yazıcıya gitmeden maskelenir. Şemasında `sensitive: true` olan girdiler için bu işareti kullanın. Hata ve ikili veri alanları maskelenir. Yazıcı seçimini kurulum yapar.

`ctx.http.route` setup sırasında `httpRoutes` katkısı ve kurulumda onaylanmış `http:routes` izniyle çağrılır. Yol eklentinin önekine göre yereldir ve `/` ile başlar. Sabit bileşenler URL'nin ayrılmamış karakterlerini, dinamik bileşenler `{name}` biçimini kullanır. Her parametre adı tekil olmalıdır. `bodySchema` verildiğinde işleyiciye vld ayrıştırma çıktısı iletilir. Şemasız işleyicinin `body` değeri `undefined` olur. İstek bağlamı çözülmüş tenant'ı, parametreleri ve iptal sinyalini taşır. Eklenti gövde okunurken durursa eski şema ve işleyici çalıştırılmaz.

`bodySchema` kullanan HTTP rotalarında geçersiz UTF-8, şema ve işleyici çalıştırılmadan `400 http.invalid_json` döner. Aynı okuyucu JSON gövdesini 1 MiB ile sınırlar ve fazlası için `413 http.body_too_large` döner. Şemasız rotaların ham gövde sözleşmesi devam eder. Bkz. [HTTP API §2](07-api.md#2-ortak-kurallar).

Yerleşik MCP eklentisinin `mcp.streamable-http` servisi `McpTransport` tipini uygular. Sunucu yalnız MCP başlıklarını, boyut sınırı olan gövde okuyucusunu ve geçerli API anahtarının kullanabileceği işlemleri verir. `McpRequestServices.listForms` varsa mevcut form erişim politikasıyla sayfalanmış üstveri döner. Bkz. [ADR 1383](../adr/1383-mcp-transport.md).

`normalizeJsonSchema(schema, path?)`, vld çıktısındaki tuple anahtarlarını JSON Schema 2020-12 biçimine çevirir ve özyinelemeli referansları korur. `path` verilirse yerel referanslar şemanın yerleştirileceği JSON Pointer konumuna bağlanır. MCP araç kataloğu ve OpenAPI aynı işlevi kullanır. Bkz. [ADR 1391](../adr/1391-mcp-client-acceptance.md).

`McpRequestServices.getForm` varsa taslağı veya numaralı yayımı okur. Sonuçta kaynak revizyonu, builder açıklaması ve hassas node'lardan arındırılmış şema vardır. Eklenti özeti ve kaynak içeriğini aynı sonuçtan üretir. Bkz. [ADR 1384](../adr/1384-mcp-form-resources.md).

`McpRequestServices.querySubmissions`, `getSubmission` ve `aggregateSubmissions` güncel yanıt okuma yetkisine bağlıdır. SDK, bu araçlar için çekirdeğin `Query` ve `AggregateQuery` şemalarını dışa aktarır. Yanıt sonuçlarında hassas değerler ve yanıtlayan kimliği yer almaz.

`McpRequestServices.updateSubmission` varsa `submissions:edit` kapsamıyla yanıt üstverisi güncellenir veya ekip notu eklenir. Güncelleme mevcut yanıtın revizyon etiketini, not işlemi ise ek yorum yetkisini ve idempotency anahtarını kullanır.

`McpRequestServices.generateDocument` varsa yetkili API anahtarı PDF işini sıraya alabilir. SDK yayımlanmış şablon kimliği şemasını sağlar. İş sonucunda yalnız kimlik ve sıra durumu bulunur. `McpRequestServices.exportSubmissions` aynı biçimde yanıt dışa aktarma işini sıralar ve `mcpExportFormatSchema` geçerli biçimleri tanımlar.

`McpRequestServices.listMyTasks` ve `completeTask` varsa API anahtarı aynı kuruluşta kendi etkin üye oturumuyla eşleşmiştir. Karar işlemi üye kimliğine yazılır. Görev sonuçları yanıt değerlerini ve karar yorumlarını içermez.

`listFormWorkspaces`, `createForm` ve `publishForm` yalnız ilgili API anahtarı izinlerine göre sağlanır. Yazma işlemleri başarılıysa taslak veya yayın üstverisi döndürür. Beklenen izin, doğrulama ve çakışma hataları sabit hata koduyla döner. Bkz. [ADR 1385](../adr/1385-mcp-form-creation-and-publication.md).

`proposeFormChanges` kaydedilmiş taslak revizyonunda op listesini doğrular ve hassas alanları içermeyen fark ile imzalı onayı döndürür. `applyFormChanges` aynı op listesi ve onay ile tam revizyonu uygular. Sonuçta sadece form kimliği, revizyon ve kaydedilen işlem sayısı vardır. Bkz. [ADR 1386](../adr/1386-confirm-mcp-form-edits.md).

`ctx.exports.register` etkin eklentinin çıktı biçimini kaydeder. `ExportWriteInput` sıralı kolonları, eşzamansız satırları, isteğe bağlı dosyaları, `locale` dilini ve biçimin doğruladığı `options` değerini taşır. Yazıcı hedef akışı kapatır veya hata ile iptal eder. `ctx.exports.deflateRaw` ham Deflate baytlarını hedefin talebine bağlı olarak üretir. Okuma kesildiğinde giriş akışı kapanır. Opsiyonel `tables` akışı, kendi adı, kolonları ve satırları olan ek tablolar taşır. `ExportColumn.format` elektronik tablo için `date` veya `datetime` değerini alabilir. Özel veriye erişim ve kolon seçimi yazıcı çağrılmadan önce çekirdek işinde yapılır. Bkz. [ADR 0428](../adr/0428-streamed-export-formats.md).

`exports-core/zip` varsayılan olarak `responses.csv` ve tekrar tablolarını CSV olarak yazar. `options.tableFormat` değeri `json` olduğunda aynı tablolar `responses.json` ve `.json` tekrar girdileri olarak biçimlenir. Eklenti iki biçimde de dosya akışlarını ZIP girdilerine ekler. Bkz. [ADR 0463](../adr/0463-json-tables-in-zip.md).

İş tanımı setup'ta kısa adla kaydedilir. Kuyruk adı `<pluginId>.<name>` olur. Kuyruğa yazılacak JSON girişi vld ile doğrulanır ve iş çalışırken yeniden doğrulanarak handler'a vld çıktısı verilir. `cron` tanımının şeması boş nesneyi giriş olarak kabul eder. `JobContext`, `id`, `tenantId`, `now` ve `signal` taşır.

`secrets.get`, onaylanmış `secrets` izniyle eklentinin manifestinde tanımlı sırları okur. Platform sırrı her zaman eklentinin platform kaydından okunur ve `tenantId` almaz. Tenant sırrı etkin tenant kapsamını kullanır. İsteğe bağlı `tenantId` bu kapsamla eşleşir. Tanımlı fakat henüz yazılmamış sır `null` döner.

`tenantSecretValidators.register(name, validate)` yalnız kurulum sırasında, onaylanmış `secrets` iznine ve aynı eklentinin manifestinde belirtilen tenant sırrına bağlı olarak kaydedilir. Doğrulayıcı önerilen değeri ve isteğin iptal sinyalini alır. Değeri kabul ederse `true` döndürür. Değer veya hata ayrıntısı yanıta ya da denetim olayına yazılmaz. [ADR 1560](../adr/1560-validate-the-pdf-signing-identity-before-storage.md)

Belge imza sağlayıcısı, mevcut kuruluş kimliği değişmeden imza üretilemeyecekse `SigningIdentityUnavailableError` kullanabilir. Bu hata sabit bir iş durumu nedenine çevrilir ve otomatik tekrar yapılmaz. İptal ve geçici hatalar mevcut iş davranışını kullanır. [ADR 1564](../adr/1564-explain-unavailable-document-signing-identities.md)

`config.platform()` kuruluma verilen eklenti konfigürasyonunu okur. `config.forTenant(tenantId)` etkin tenant kapsamını gerektirir ve her çağrıda PostgreSQL'deki geçerli ayarı okur. `both` kapsamındaki tenant değerleri platform girdisinin üst düzey alanlarını ezer. Her iki görünüm vld ile doğrulanır ve varsayılan değerleri alır. Tenant yazımı doğrulamadan sonra ham JSON girdisini saklar. Bkz. [ADR 1273](../adr/1273-read-tenant-plugin-settings-from-postgres.md).

Tenant etkinliği, saklanan tercihin yanı sıra hazır bir platform kurulumu ve aynı tenant'ta etkin bağımlılık zinciri gerektirir. Sunucu kayıtları, hook, HTTP, istemci paketleri, event ve iş yürütmesi bu etkinliği kullanır. Platform güncellemesi sırasında etkisiz kalan bir tercih korunur. Yönetim olayları ayar ve sır değerlerini taşımaz.

Birinci parti `antiabuse` sunucu girişi `antiabuse.proof` hizmetini kaydeder. `FormProofFactory`, yalnız proof-of-work için türetilen anahtarla imzalama ve doğrulama üretir. Bkz. [ADR 0351](../adr/0351-single-use-form-proof.md).

Özel nesne depolama sürücüsü ileri sıralı `list(prefix)` destekleyebilir. Sunucu, doğrudan ekleme bulunmadığında bu çağrıyla tus aktarım parçalarını okur. Bkz. [ADR 0352](../adr/0352-private-object-storage-staging.md).

`readStorageParts(body, size, partSize)`, depo yazımı için bayt akışını sırayla sabit boyutlu parçalara ayırır. Son parçayı vermeden önce toplam boyutu ve akışın bittiğini doğrular. Tüketim kesilirse okuyucuyu iptal eder. Sıfır boyut, doğrulanmış tek boş parçadır. Bkz. [ADR 0353](../adr/0353-private-s3-storage-driver.md).

`kv` yalnız onaylanmış `storage:own` izni ve etkin tenant bağlamında açılır. Anahtar 1–256 karakter uzunluğundadır ve NUL içermez. Değerler JSON'dur. `set` mevcut değeri ve TTL'yi değiştirir. `setIfAbsent`, yalnız eksik veya süresi bitmiş anahtara tek PostgreSQL yazımıyla yeni değer ve TTL koyar. Eşzamanlı ilk yazımlardan biri `true` döner. Mevcut etkin değer, JSON `null` dahil, korunur ve `false` döner. TTL verilirse pozitif tam saniye olur ve PostgreSQL saatiyle değerlendirilir. Süresi dolmuş veya eksik değeri okumak `null` döner. `delete` yalnız etkin tenant ve eklentinin anahtarını siler.

`jobs` katkısı ile bildirilen ve onaylanan `jobs` izni, eklentiye kendi işlerini kaydetme ve sıraya alma yetkisi verir. İş, çağrının etkin tenant kapsamını taşır. Platform kapsamındaki bir çağrıdan yalnız çekirdek eklenti platform işi oluşturabilir. Eklentinin tenant'taki etkinliği sıraya alırken ve handler çağrısından önce denetlenir. `startAfter` en erken başlama zamanıdır. Aynı tenant, iş adı ve `singletonKey` için sırada, yeniden denemede veya çalışan bir iş varsa `conflict.job_singleton` döner.

Cron UTC'de çalışır. Bir cron tetiklemesi, eklentinin etkin olduğu aktif tenant'lara boş nesne girdisiyle iş dağıtır. Aynı tetiklemenin aynı tenant'a tekrar yazılması iş kimliğiyle tekilleştirilir. İşler en az bir kez teslim edilir. Handler hatası kuyrukta sabit bir mesajla saklanır.

Contribution, servis sağlama ve lifecycle callback kayıtları sunucu entry'sinin setup aşamasında yapılır. `onStart` ve `onStop` callback'leri senkron olabilir veya Promise döndürebilir. Stop sonrasında bağlam ile önceden alınan kayıt ve servis metotları iptal edilir. `adminPages` katkısının kayıt adı `id`'dir. Yerelleştirme girdileri `messages:<locale>`, `address:<country>` ve `phone:<country>` olarak ayrı kaydedilir.

HTTP handler Web Standard `Request`, tenant kimliği, rota parametreleri, iptal sinyali ve `bodySchema` ile doğrulanmış gövde alır. Auth sağlayıcısı aynı rota kayıt arayüzünü kendi auth öneki altında kullanır. SDK erişim tipleri manifestteki izin koşullarını ve ilgili fazda etkinleşen runtime yeteneklerini korur.

Çekirdek servis cepheleri etkin tenant'ı bağlamdan alır. Form cephesi form meta verisini, sayfalanmış listeyi ve yayınlanmış versiyonu okur. Submission cephesi Faz 3 sorgu diliyle sayfalanmış okuma, düzenleme, atama, durum, etiket ve not işlemlerini sunar. Hassas alanlar ve iç depolama anahtarları bu okuma tiplerine dahil edilmez. Dosya cephesi metadata, izinli akış, süreli indirme adresi ve sahibine bağlı akışlı yazım sunar. Belge üretimi kuyruk iş kimliği döndürür. Bildirim cephesi şablon ve alıcıyı alır. AI cephesi, sağlayıcı çağrılarını gateway'deki `chat` akışı üzerinden yapar. Bir servis henüz etkin değilse giriş tipi korunur ve çalışma zamanı erişimi ilgili fazda açılır.

## 8. İstemci bağlamları

Alan tanımının `expressions` haritası hangi prop'ların WFX kaynağı taşıdığını belirtir. Motor bu ifadeleri bildirilen tiple derler ve ilgili örnek için hesaplanan sonuçları doğrulama bağlamındaki `expressionProps` ile istemcideki `NodeState.expressionProps` alanına verir. Değerler alan örneğinin kapsamına bağlıdır. `rows.*.visible` biçimindeki anahtar, `rows` listesindeki her öğenin `visible` ifadesini bildirir ve sonucu `rows.0.visible` adıyla verir. `resolveValue(value, props, expressionProps)` saklanan yanıttan ifadelerin, doğrulamanın ve gönderimin kullandığı etkin yanıtı üretir. `validatesEmpty(props)` doğruysa boş ve isteğe bağlı yanıt da `valueSchema` ve `validate` ile denetlenir. Bkz. [ADR 1680](../adr/1680-labeled-input-rows.md).

Eklenti `Text` alanını `@wrongform/plugin-sdk/client` içindeki `textSchema` ile doğrulayabilir. JSON Schema'da `x-wrongform-ui: localized-text` ile işaretlenen metin haritası yerleşik inspector'da form dilinde düzenlenir. Düzenleme diğer dil kayıtlarını korur.

`x-wrongform-ui: input-rows` işaretli liste, `value` ve `label` taşıyan öğeleri satır olarak düzenler. Öğenin diğer prop'ları satır ayarlarında gösterilir. `description` ve `image` düzenlenmeden korunur. `x-wrongform-scales: true` listeye hazır ölçek düğmelerini ekler.

`x-wrongform-ui: currency-list` işaretli metin dizisi, yerleşik inspector'da arama ve kaldırma denetimleriyle düzenlenir. `x-wrongform-ui: decimal` işaretli metin, ondalık klavye açar ve kesinliği korumak için sunucuya metin olarak gönderilir. `x-wrongform-ui: crop-ratio` işaretli, `{ aspect?: number }` nesnesi kırpma ve oran seçimini gösterir. `x-wrongform-ui: color` işaretli altı basamaklı hex metni renk seçiciyle düzenlenir. `x-wrongform-ui: calendar-date` işaretli gün değeri yerel tarih girdisiyle düzenlenir. `address-country` ve `address-country-list`, etkin adres dağılımlarından ülke seçer. `x-wrongform-ui: validation-predicate` işaretli boolean parametre, `expressions` kaydı boolean ise doğrulama düzenleyicisinde WFX alanıyla düzenlenir.

```ts
// runtime.tsx
export default defineRuntime((ctx: RuntimeContext) => {
  ctx.fields.register(tcknField)                         // shared tanım (valueSchema, validate için)
  ctx.fields.registerRenderer('tckn', TcknInput)
  ctx.validators.register(trIban); ctx.functions.register(isValidTckn)
  ctx.locales.registerMessages('tr', trMessages)
})

// builder.tsx
export default defineBuilder((ctx: BuilderContext) => {
  ctx.palette.add({ type: 'locale-tr/tckn', keywords: ['tc', 'kimlik'], group: 'locale' })
  ctx.fields.registerInspector('tckn', TcknInspector)    // props düzenleme paneli; varsayılan: propsSchema'dan otomatik form
  ctx.builderLints.register(...)
})

// print.tsx
export default definePrint((ctx: PrintContext) => {
  ctx.fields.registerPrinter('tckn', ({ value }) => <span className="mono">{value}</span>)
})
```

`RuntimeContext`, `BuilderContext`, `PrintContext` ve `FieldRendererProps` tiplerinin tam imzaları [API raporunda](../../packages/plugin-sdk/api.md#shared-declarations) bulunur.

Inspector verilmezse builder, `propsSchema`'dan otomatik bir props formu üretir (vld şema yürüyücüsü: string, number, boolean, enum, array of object desteklenir). Printer verilmezse `export.cells` çıktısı metin olarak basılır.

SDK istemci girişi, çekirdek seçeneklerin ortak Vld sözleşmesini `optionSchema` olarak dışa açar. Builder bu seçenek biçimini tanıdığında görünen etiketleri varsayılan dilde düzenler ve mevcut değerler ile diğer dil etiketlerini korur.

Inspector dosya referansı için `fileRefSchema.meta({ 'x-wrongform-ui': 'file-reference' })` işaretini tanır. Kontrol ortak dosya referansı biçimindeki opak kimlik, ad, MIME ve bayt boyutunu düzenler. Bkz. [ADR 0254](../adr/0254-core-inspector-coverage.md).

Renderer'ın alan durumu engine'in public `NodeState` tipini kullanır. Yükleme cephesi `upload(file, { signal?, onProgress? })` ile bir şema dosya referansı döner. İstemci girişinde paylaşılan tanım yardımcıları da bulunur. `retainLocalPreview` seçeneği yerel küçük resim için bir kopya ister. `UploadApi.localPreview?(fileId)` yerel oturumdaki dosyanın Blob'unu verir. `discardLocalPreview?(fileId)` önizleme kopyasını kaldırır. Bu isteğe bağlı yöntemler dosya kimliğinden ağ adresi üretmez. Bkz. [ADR 0245](../adr/0245-image-field.md).
Doldurma yüklemesinde `UploadApi.cancel?(file)` bilinen geçici aktarımı kapatır. `UploadApi.remove?(fileId)` kalıcı eki dolduran taslağından çıkarır. Açık API, aktarım ilerlemesini sunucunun onayladığı baytla verebilir. Bkz. [ADR 0345](../adr/0345-respondent-attachment-progress.md). İmza ve çizimde `upload` seçeneği `replaceFileId`, geçerli alanın önceki dosya kimliğidir. Bkz. [ADR 0347](../adr/0347-captured-field-upload-replacement.md). `waitForScan` tarama bekleyen yüklemede terminal dosya sonucunu bekler. `onScanPending` ilk beklemeyi diyaloga bildirir. Kullanıcı iptali ve 45 saniyelik tarama sınırı iOS Safari 16 üzerinde de uygulanır. Bkz. [ADR 0358](../adr/0358-capture-scan-feedback.md) ve [ADR 1290](../adr/1290-compatible-capture-scan-cancellation.md).


Display bileşeni `localAsset?(fileId)` ile host tarafından verilmiş yerel Blob kopyasını okuyabilir. Görsel bloklarını desteklemek için renderer `UploadApi.localPreview` kaynağını kullanır. Eklenti dosya kimliğinden URL üretmez. Bkz. [ADR 0253](../adr/0253-display-image.md). Alan denetimi, form yazarının seçeneklere koyduğu görselleri isteğe bağlı `loadMedia?(fileId, signal)` ile okur. Host bu yöntemi vermezse denetim `alt` metnini gösterir. Bkz. [ADR 1685](../adr/1685-choice-field-variants.md).

Ortak renderer, `control` ile bağlantısı olan açıklama ve hata özniteliklerini gönderir. Eklenti bunları erişilebilir odaklanabilir denetime uygular. `ids.input` denetimi etiketle bağlar.
Varsa `placeholder`, node metninin formun dil ve kapsamıyla çözümlenmiş değeridir.

Engine'in salt okunur `standardFunctions` kataloğu hem `@wrongform/plugin-sdk` hem `@wrongform/plugin-sdk/client` üzerinden kullanılabilir. `core-functions` kayıt işlevini sunucu ve runtime girişleri arasında paylaşır.

`plugins/example-hello`, `example-hello/hello` alanını ve `hello.greet(name)` fonksiyonunu gösterir. Alan sunucuda ve runtime'da aynı şemayı kullanır. Builder alanı palete ekler, print değeri metin olarak gösterir. Örneğin sunucu katkıları ve izinleri ADR 0077'de tanımlanır.

## 9. İzinler

| İzin | Verdiği |
| --- | --- |
| `hooks:<hookName>` | İlgili hook'a handler eklemek |
| `events:subscribe:<desen>` | Çekirdek event'lere abonelik (`submission.*`) |
| `network:<host>` | `ctx.net.fetch` ile bu host'a erişim (`*.example.com` desteklenir) |
| `storage:own` | Kendi Postgres schema'sı ve `ctx.kv` |
| `forms:read` | Form ve versiyon okuma |
| `submissions:read` / `submissions:write` | Submission okuma / durum, etiket, not yazma |
| `files:read` / `files:write` | Dosya okuma / oluşturma |
| `documents:generate` | PDF üretimi |
| `notify:send` | Bildirim gönderme |
| `ai:invoke` | Tenant AI sağlayıcısını kullanma (kota tenant'tan düşer) |
| `http:routes` | HTTP route eklemek |
| `identity:passwords` | Çekirdek auth sağlayıcısı için e-posta ve şifreyi doğrulamak |
| `identity:totp` | Çekirdek MFA sağlayıcısı için oturuma bağlı TOTP kaydı ve doğrulaması |
| `identity:magic-links` | Çekirdek birincil sağlayıcısı için tek kullanımlık giriş bağlantısı üretme ve doğrulama |
| `jobs` | İş tanımlamak |
| `secrets` | Manifest'te tanımlı sırları okumak ve tanımlı tenant sırlarına doğrulayıcı kaydetmek |
| `audit:capture` | Çekirdek olaylarının denetim kaydını açmak (sadece doğrulanmış ve onaylı `trust: core`) |
| `webhooks:deliver` | Genel HTTPS webhook taşıması (yalnız `webhooks` çekirdek eklentisi) |
| `tenants:iterate` | Tenant bağlamı dışında çalışıp tenant'lar arasında gezinmek (sadece `trust: core`) |

Host izinlerinde küçük harfli DNS adları ve başta tek `*.` kabul edilir. Hook adları ve event desenleri noktayla ayrılan bileşenlerden oluşur. Event desenlerinde `*` tam bir bileşen olarak kullanılabilir. İzin bildirimindeki bir kayıt yetki onayı yerine geçmez.

Platform admin eklentiyi kurarken izin listesini görür ve onaylar. Sürüm güncellemesi yeni izin istiyorsa yeniden onay gerekir.

Kernel, yetkili bir işlem için eklentinin bildirimi ile kurulum kaydındaki onayı birlikte arar.

`ctx.net.fetch` yalnız manifestte bildirilen ve kurulumda onaylanan host'lara HTTP veya HTTPS gönderir. Yıldızlı kapsam ana alanı kapsamaz. DNS sonuçlarının tamamı genel adres olmalıdır. Bağlantı seçilen IP'ye kurulur ve HTTP Host ile TLS adı URL'den korunur. Her yönlendirmede izin ve DNS yeniden kontrol edilir.

`ctx.webhookTransport.post(endpoint, delivery, signal)` tenant bağlamı ister. Yalnız `webhooks` çekirdek eklentisi ve onaylı `webhooks:deliver` izni ile açılır. Belirli bir HTTPS hedefine en fazla 1 MiB JSON gövde ve protokol başlıklarını iletir. Yönlendirme reddedilir. Yanıttan HTTP durumu ve geçen süre döner. Bkz. [ADR 0393](../adr/0393-public-webhook-transport.md).

`ctx.webhookTransport.registerSender(send)` aynı yetkiyle yalnız eklenti kurulumu sırasında kullanılabilir. Kayıt çekirdek worker'a özeldir. Worker göndericiye tenant bağlamında endpoint URL'si, imza sırrı, Unix saniyesi ve değişmez UTF-8 gövdeyi verir. Eklenti, `07 §5` imzasını hesaplayarak `post` ile iletir. Bkz. [ADR 0399](../adr/0399-webhook-sender-plugin.md).

Yönlendirme varsayılan `error` kipinde `network.redirect_denied` hatasıyla reddedilir. `manual` ara cevabı döndürür. Yalnız açıkça verilen `follow` kipi en çok beş yönlendirmeyi izler. Origin değiştiğinde çağıranın başlıkları aktarılmaz. GET'e dönüşen istek gövdesi atılır. Tekrar okunamayan gövdeyle yönlendirme reddedilir. Yanıt en çok 10 MiB olarak okunur ve varsayılan 10 saniyelik zaman sınırı DNS, yönlendirmeler ve okunmayı kapsar. Sıkıştırma istenmez ve sınır taşınan gövde baytlarına uygulanır. Bkz. [ADR 1160](../adr/1160-require-explicit-outbound-redirects.md).

`stream: true` ile yanıt başlıkları geldikten sonra gövde akış olarak okunabilir. Akış aynı toplam bayt sınırını ve zaman aşımını uygular. İstek sinyali, zaman aşımı veya okuyucunun iptali kaynak gövdeyi kapatır. Akış hataları aynı ağ hata kodlarıyla döner. Varsayılan olarak yanıt gövdesi döndürülmeden önce sınır içinde tamamlanır. Bkz. [ADR 0274](../adr/0274-bounded-plugin-response-streams.md).

`readServerEvents(response)` başarılı `text/event-stream` yanıtını UTF-8 olarak ayrıştırır ve `{ type, data }` olayları üretir. Tek bağlantıda çalışır. Erken ayrılan tüketici gövdeyi kapatır.
 `tenants:iterate` yalnız doğrulanmış çekirdek kurulumlarında kullanılabilir.

`AuthProviderDef.password`, birincil sağlayıcının şifre doğrulama girişidir. `ctx.passwords.verify` ile aynı sözleşmeyi taşır ve kullanıcı kimliği veya `null` döndürür. Bu giriş ve cephe, `authProviders` katkısı ve onaylanmış `identity:passwords` izni olan doğrulanmış çekirdek eklentilerine açıktır. Rota kaydeden sağlayıcılar `routes` girişini kullanabilir.

`AuthProviderDef.totp` ve `ctx.totp`, onaylanmış `identity:totp` izni ve `authProviders` katkısı olan doğrulanmış çekirdek MFA sağlayıcılarına açıktır. İşlemler oturum cookie'si ve oturuma bağlı CSRF değerini birlikte doğrular. Başarılı giriş doğrulamasında yenilenen cookie bilgisi döner. İsteğe bağlı `remove` işlemi, güncel TOTP kodunu ve kurulum politikasını doğrulayıp faktörü kaldırır ve hesabın tüm oturumlarını iptal eder.

`AuthProviderDef.magicLink` ve `ctx.magicLinks`, onaylanmış `identity:magic-links` izni ve `authProviders` katkısı olan doğrulanmış birincil sağlayıcılara açıktır. Sağlayıcı iş kuyruğunda e-postayı işler ve bağlantıyı `ctx.notify.send` ile teslim eder. Platform bildirim cephesi, platform kapsamı ve onaylı `notify:send` izni olan çekirdek eklentilerine verilir.

`AuthProviderDef.passkey`, `authProviders` katkısı ve onaylı `identity:passkeys` izni olan doğrulanmış çekirdek eklentilerine açıktır. Sağlayıcı WebAuthn kayıt ve giriş seçeneklerini üretir, kullanıcı doğrulamasıyla imzalı yanıtı denetler ve çekirdeğe açık anahtar veya doğrulama sayacı verir. Bkz. [ADR 0806](../adr/0806-passkey-provider-verification.md).

`AuthProviderDef.saml`, onaylı `identity:saml` iznine ve `authProviders` katkısına sahip doğrulanmış birincil çekirdek sağlayıcısı içindir. SP metadata, giriş yönlendirmesi, istek kimliği ve imzalı assertion sonucunu sağlar. Giriş durumunu ve oturumu sunucu yönetir. Bkz. [ADR 0841](../adr/0841-saml-sp-protocol-provider.md).

`AuthProviderDef.oidc`, onaylı `identity:oidc` izni olan birincil çekirdek sağlayıcısına açılır. Çekirdek sağlayıcı yapılandırmasını ve kapsamlı HTTP taşımasını verir. Eklenti yetkilendirme URL'si üretir ve imzalı kimlik iddialarını doğrular. Bkz. [ADR 0817](../adr/0817-oidc-signed-identity.md).

Yeniden doğrulama isteyen OIDC ve SAML çağrıları sırasıyla `max_age=0` ve `ForceAuthn` kullanır. Sağlayıcı, önceki imza ve istek eşleşmesi kontrollerine ek olarak yalnız sunucunun başlangıç zamanıyla eşleşen imzalı `auth_time` veya `AuthnInstant` değerini `authenticatedAt` olarak döndürür. Pencere beş dakikadır. Başlangıç sınırında saniye hassasiyeti kabul edilir. Bkz. [ADR 1140](../adr/1140-verify-fresh-provider-authentication.md).

Sunucu bileşimi bir çekirdek eklentisinin `notifyChannels` katkısını `platformNotificationChannel` seçeneğinde `eklenti/kanal` tam adı ve ayar nesnesiyle seçebilir. Kernel açılışta katkının hazır olduğunu ve ayar şemasını doğrular. Her teslimde seçili katkı alıcı ve ayar şemalarını uygular. Sağlayıcı platform kapsamını ve iptal sinyalini alır. Dil belirtilmezse `en` kullanılır. Çağrı kanal belirtiyorsa aynı tam adı kullanır.

Sunucuya SMTP ayarı verildiğinde varsayılan seçim `notify-smtp/email` katkısıdır. Eklenti SMTP bağlantısını ve `magic-link`, `invite` ve `form-link` metinlerini yönetir. `export-ready` ve `form-correction` içeriklerini sunucudan hazır alır. Düzeltme şablonu `notify-smtp` 0.7.0 sürümüyle sağlanır.

Çekirdek `platformSmsChannel` seçimini aynı kanal sözleşmesiyle çözer ve platforma `platformSms` cephesini verir. Form telefon doğrulaması bu cepheyi kullanır. Eklentilerin `ctx.notify` cephesi platform e-posta seçimiyle çalışmayı sürdürür. Bkz. [ADR 0391](../adr/0391-sms-notification-channels.md).

`NotifyMessage.content` isteğe bağlı, hazırlanmış `{ subject, text, html }` e-posta içeriği taşır. Sunucu yerleşik form bildirimlerini bu alanla iletir ve `template` adını teslim bağlamında korur. SMTP `form-receipt` ve `form-team` içeriklerini bu alandan aktarır. Bkz. [ADR 0385](../adr/0385-form-email-templates.md).

`notify-slack/channel` sabit `channel` alıcı değerini ve `submission-created`, `task-assigned`, `workflow-notice` şablonlarını kabul eder. Webhook URL’si alıcı veya mesaj verisinin parçası değildir. Sağlayıcı yalnız doğrulanmış kayıt referanslarıyla düz metin oluşturur. Bkz. [ADR 1379](../adr/1379-slack-notification-transport.md).

Slack olay teslimleri etkin eklentiye, ilgili olay ayarına ve kuruluş sırrına bağlıdır. Eklentiler ayarlarında `submissionNotices` ve `taskNotices` ayrı seçeneklerdir. Outbox teslimi yalnız kayıt referanslarıyla çalışır. Bkz. [ADR 1380](../adr/1380-opt-in-to-slack-event-notices.md).

İş akışı düzenleyicisi `WorkflowInspectorProps.slackAvailable` ile Slack kanalının seçilebilirliğini bildirir. Slack bildirim adımı sabit `workflow` şablonunu ve boş üye listesini kullanır. Bkz. [ADR 1381](../adr/1381-deliver-slack-workflow-notices.md).

Ayar kurulumdan sonra kaydedilecekse sunucu bileşimi sabit `config` yerine eşzamansız `resolveConfig` okuyucusu verir. Kernel açılışta katkının hazır olduğunu doğrular. Kullanılabilirlik denetimi ve her teslim güncel ayarı okuyup şemayla doğrular. Okuyucu `undefined` dönerse e-posta teslimi kullanılamaz.

## 10. Plugin test kit (`@wrongform/testing`)

```ts
import { runConformance, createTestKernel } from '@wrongform/testing'
import plugin from '../wrongform.plugin'

runConformance(plugin)                      // vitest describe bloğu üretir
```

Test kiti kaynak manifesti dağıtım biçimine dönüştürür ve kernel'in vld doğrulamasını kullanır. Girişler proje dizinine göre yüklenir. Testler setup fonksiyonlarını doğrudan da verebilir. Kayıt bağlamında izin proxy'si gerçek kernel ile ortaktır. Sunucu, runtime, builder ve print kayıtları ortamlarıyla birlikte tutulur. Uyumluluk denetimi onaylı HTTP rotasını kaydeder. HTTP sağlayıcısı testleri ayrıca `createLocalHttpFixture` ile otomatik kapanan, yerel bir test sunucusu açabilir. Eklenti bu test kitini geliştirme bağımlılığı olarak tanımlar ve yalnız test dosyalarından içe aktarır.

Uyumluluk kontrolleri:

1. Manifest vld şemasından geçer; `engine` aralığı mevcut kernel ile uyumlu.
2. Her alan tipi: `defaultProps` `propsSchema`'dan geçer; `ai.description` boş değil; runtime renderer `fill`, `design`, `readonly` modlarında jsdom'da hatasız render olur; printer render olur; inspector render olur.
3. Her `valueSchema`, tipin `ai.examples` ve test kit'in ürettiği örnek değerleriyle tutarlı.
4. Her fonksiyon ve validator saflık testi: aynı girdi iki kez → aynı çıktı; argümanlar `Object.freeze`'li; `globalThis` anahtarları çağrı öncesi/sonrası aynı; `Date.now`/`Math.random` çağrısı yakalanırsa hata.
5. `migrateProps` her eski sürümden güncel sürüme örnek props'u geçirir.
6. Kullanılan her ctx yeteneği manifest'te bildirilmiş (ctx proxy kaydı).
7. `en` dilinde tüm mesaj anahtarları mevcut.

`checkPlugin(plugin, options)` kontrol sonucunu yapılandırılmış sorun listesi olarak döndürür. `runConformance` aynı sonucu Vitest koşusunda doğrular. Şemadan üretilemeyen değerler ve gerçek eski props örnekleri test seçeneklerinde verilir. Saflık denetimi iki eşdeğer çağrıyı, dondurulmuş girdileri, saat ve rastgelelik erişimini ve global anahtar değişikliğini kontrol eder.

Saflık denetimi, başlangıçtaki global özellik tanımlayıcılarını okurken çalışma zamanının oluşturduğu global anahtarları başlangıç durumuna dahil eder. Eklenti çağrısının eklediği veya sildiği anahtarlar saflık hatası üretir.

Kayıtlı alan bileşeni yerel adıyla paylaşılmış alan tanımından fixture alır. Runtime renderer React ve jsdom ile üç modda mount edilir. Inspector ve printer aynı fixture ile mount edilir. Kontrol her mount'ı kapatır ve DOM global bağlantılarını geri yükler.

`await createTestKernel({ plugins })` kaynak manifestleri ve isteğe bağlı `{ manifest, options }` fixture'larını gerçek sunucu yaşam döngüsüyle başlatır. `options` içindeki giriş fonksiyonu veya paket dizini test tarafından verilir. Sonuç plugin durumunu, registry'leri, servisleri, hook'ları, event ve job kayıtlarını açar. `runForTenant(tenantId, callback)` tenant istek kapsamı açar. `stop()` iş worker'ını ve plugin yaşam döngüsünü kapatır. Fixture'lar varsayılan olarak tüm test tenant'larında etkindir. Bir test kendi `enabledPluginIds` işlevini verebilir.

Kurulu istemci bundle dosyalarına yönelik sunucu testleri, dağıtım manifestini ve kilit dosyasını işleyen `createWrongformKernel` girişini kullanır.

Varsayılan `db: 'memory'` her kernel örneğine ayrı tenant config ve KV saklar. `now` KV süresini ve test isteklerinin saatini kontrol eder. Kalıcı event yayımı ve gerçek PostgreSQL işlemleri için `db: 'postgres'` kullanılır. Bu modda `postgres.database` ve `postgres.installationPool` açıkça verilir. Test kiti gerçek migration'ları uygular. Bağlantıları ve test veritabanını çağıran test yönetir. İş kuyruğu ve sır saklama gereken testler `postgres.jobQueue` ve `postgres.secretKeys` verebilir.

## 11. Yerelleştirme katkıları

```ts
type AddressChoices =
  | { kind: 'list'; options: readonly Option[] }
  | { kind: 'dependent'; parent: string; byValue: Readonly<Record<string, readonly Option[]>> }
interface AddressFormatDef {
  country: string                           // ISO 3166-1 alpha-2
  fields: Array<{ key: 'line1' | 'line2' | 'city' | 'region' | 'postalCode' | string; label: Text; required: boolean; dataSource?: string; pattern?: string; choices?: AddressChoices }>
  printTemplate: string                     // '{line1}\n{line2}\n{postalCode} {city}/{region}'
}
interface PhoneMetaDef { country: string; callingCode: string; nationalPattern: string; example: string; nationalPrefix?: string }
```

Alan normalizasyonu, alan doğrulaması ve React renderer host'un etkin kayıtlardan hazırladığı `fieldData` bağlamını alabilir. Motor bu kaydı WFX'e açmaz. `fieldData.locales` SDK'nın çözümlediği telefon ve adres metadatasını taşır. `addressMetadata(fieldData)` etkin ülke biçimlerini ve katkı eklentisinin kimliğini verir. Bakanlık, belediye veya dağıtım veri kaynakları katkının ayrı sağlayıcısından gelir. Bir ülke için önce etkin `locale-<ülke>` katkısı, sonra `locale-en`, sonra alfabetik eklenti kimliği seçilir. Bkz. [ADR 0223](../adr/0223-field-locale-metadata.md).

`locale-tr/provinces` iki basamaklı il kodlarını, `locale-tr/districts` ise `province` parametresine ait sabit ilçe kodlarını döndürür. İlçe değerinde il kodu bulunduğundan aynı ilçe adı farklı illerde ayrı seçenektir. Kaynaklar paket içindeki JSON’dan çalışır. `locale-tr`, Türkiye adres biçimi ve `+90` telefon planıyla varsayılan İngilizce kayıtların önüne geçer. Bkz. [ADR 0419](../adr/0419-turkish-address-phone-catalog.md).

Varsayılan telefon kataloğu ortak `+1` planındaki bölgeleri ulusal alan kodlarıyla ayırır. ABD ve Kanada mevcut on haneli NANP biçimini kullanır. Bkz. [ADR 0423](../adr/0423-nanp-phone-plans.md).

Çevrimdışı, sürümü kilitli seçenekler `choices` ile adres biçimine eklenebilir. Bağlı seçenek, aynı biçimde kendisinden önce tanımlı bir düz listeye ve geçerli ebeveyn seçenek kodlarına başvurur. Sağlayıcı, bu listeleri varsa ayrı veri kaynağı katkısıyla ortak veriden üretir. Bkz. [ADR 0422](../adr/0422-pinned-address-options.md).

Alan tanımı `pluginDependencies(props, fieldData)` ile kullandığı etkin katkıların eklenti kimliklerini bildirir. Yayın bu kimlikleri sürüm kilidine ekler. `check` alan yoluna bağlı bir kod ve isteğe bağlı mesaj döndürebilir.

Estonya paketi de aynı SDK kayıtlarını kullanır. `locale-ee/isikukood` hassas kişisel kod alanı, `ee.birthDateFromIsikukood` ve `ee.sexFromIsikukood` çevrimdışı WFX fonksiyonlarıdır. `locale-ee/gdpr-notice` ve `locale-ee/gdpr-consent` bağımsız Estonca ve İngilizce uyarlama şablonlarıdır. Bkz. [ADR 1377](../adr/1377-offline-estonian-form-locale.md).

Almanya paketi `locale-de/steuer-id`, `locale-de/ust-idnr` ve `locale-de/plz` alanlarını, Alman adres ve telefon biçimlerini, Almanca mesajları ve bağımsız DSGVO bilgilendirme ile onay şablonlarını kaydeder. Bkz. [ADR 1378](../adr/1378-german-locale-and-locale-scaffold.md).

## 12. Örnek: `locale-tr` sunucu girişi

`locale-tr/tckn` ve `locale-tr/vkn` kişisel veri işaretli metin alanlarıdır. Çevresindeki boşluk kesilir, baştaki sıfırı olan VKN bir metin olarak korunur. TCKN ilk hanesi sıfır olmayan 11 ASCII rakam ve iki kontrol hanesi, VKN 10 ASCII rakam ve bir kontrol hanesi ister. `tr.isValidTckn` ve `tr.isValidVkn` aynı yerel kontrolleri WFX’e açar. `locale-tr/tr-iban` kuralı Türkiye için 26 karakterli ulusal yapıyı ve MOD97-10 kontrolünü uygular. Bu katkılar ağ erişimi olmadan çalışır. Yeni dağıtım kurulumunda eklenti kurulum listesine alınır. Mevcut kurulumun açık `plugins` listesine `locale-tr` eklenir. Kurulduğunda yeni organizasyonlarda varsayılan olarak etkinleşir, mevcut organizasyonlar Eklentiler sayfasından etkinleştirebilir. Bkz. [ADR 0418](../adr/0418-turkish-number-validation.md).

Yerel TCKN kontrolü sayının biçimini doğrular. İsteğe bağlı KPS bağlantısının geliştirilmesi, yetkili kurumun teknik sözleşmesi ve sentetik test erişimi sağlanana kadar ertelendi. Bkz. [ADR 0420](../adr/0420-optional-kps-integration.md).

`locale-tr/kvkk-notice` yalnız bilgilendirme metni, `locale-tr/kvkk-consent` belirli bir işleme amacı için boş başlayan, isteğe bağlı bir kutu ekler. Bloklar bağımsızdır. Düzenleyici, her iki şablonun kuruluşa uyarlanıp bir avukat tarafından incelenmesi gerektiğini gösterir. Bkz. [ADR 0421](../adr/0421-kvkk-form-blocks.md).

```ts
import { defineServer } from '@wrongform/plugin-sdk'
import { districts, provinces } from './address-data.js'
import { registerIdentifiers } from './contributions.js'
import { kvkkConsentBlock, kvkkNoticeBlock } from './kvkk-blocks.js'
import { registerTurkishLocales } from './locales.js'

export default defineServer(ctx => {
  registerIdentifiers(ctx)
  registerTurkishLocales(ctx.locales)
  ctx.dataSources.register(provinces)
  ctx.dataSources.register(districts)
  ctx.blocks.register(kvkkNoticeBlock)
  ctx.blocks.register(kvkkConsentBlock)
})
```

SCIM dizin sağlayıcısı `kind: 'provisioning'` kullanır. Sağlayıcı kaydı yalnız `identity:scim` yetkisi onaylanmış çekirdek eklentilerde açılır. Keşif, sunucunun etkin kaynak kümesini alır. Kullanıcı ve kuruluş verilerine doğrudan erişim vermez. Bkz. [ADR 0858](../adr/0858-scim-discovery.md).

SCIM sağlayıcısının `users` protokolü kullanıcı isteğini tiplendirir ve kurulumun sunduğu kayıtları SCIM JSON biçimine getirir. Girdi hataları SCIM türü ve genel mesaj taşır. Protokol, SQL işlemi veya oturum belirteci almaz. Bkz. [ADR 0864](../adr/0864-scim-user-provider-sdk.md).

SCIM sağlayıcısının `groups` protokolü grup isteğini tiplendirir ve grup üyeleri için ayrı SCIM kullanıcı kimliği ile kanonik kaynak bağlantısı üretir. Bkz. [ADR 0870](../adr/0870-scim-group-provider-sdk.md).
