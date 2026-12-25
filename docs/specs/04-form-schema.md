# 04 — Form şeması

Form şeması, WrongForm'un merkezi veri yapısıdır. Builder onu düzenler, renderer çizer, engine değerlendirir, PDF basar, AI üretir. Tip tanımları `packages/schema/src/types.ts`, vld şemaları `packages/schema/src/validators.ts` altındadır. Bu dosyadaki tipler normatiftir.

## 1. Tasarım ilkeleri

1. **Normalize yapı.** Node'lar `nodes` sözlüğünde tutulur; sayfalar ve container'lar sadece çocuk id listesi taşır. Taşıma, kopyalama ve op uygulama O(1) erişimle yapılır.
2. **Değişmez id, değişebilir anahtar.** `id` (`nd_...`) asla değişmez; `key` (`spouse_name`) veri anahtarıdır ve yayın öncesi değişebilir. Yayınlanmış bir versiyonda var olan bir key'in değiştirilmesi builder'da uyarı üretir (eski veriyle eşleşme kopar).
3. **Tip eklentiye aittir.** Node'un `type` alanı `<pluginId>/<ad>` biçimindedir; `props`'un şekli o tipin `propsSchema`'sı ile doğrulanır.
4. **Mantık ifadedir.** Görünürlük, zorunluluk, hesaplama gibi her dinamik davranış `Expr` (ifade kaynağı string'i) olarak saklanır.
5. **Şema yan etkisizdir.** Şema hiçbir zaman çalıştırılabilir kod (JS) içermez.

## 2. Temel tipler

```ts
type NodeId = `nd_${string}`
type PageId = `pg_${string}`
type DataKey = string            // ^[a-z][a-z0-9_]{0,63}$
type PluginId = string
type NodeType = `${PluginId}/${string}`   // 'core-fields/text', 'locale-tr/tckn'
type Locale = string             // BCP 47: 'tr', 'en', 'de-AT'
type Expr = string               // 05-expression-language.md
type Text = Partial<Record<Locale, string>>   // settings.defaultLocale anahtarı zorunlu
```

`Text` içinde `{{ <expr> }}` interpolasyonu kullanılabilir: `"Merhaba {{ first_name }}"`. Interpolasyon engine tarafından değerlendirilir, sonuç string'e çevrilir, HTML olarak yorumlanmaz.

`parseInterpolation` düz metni ve ifade kaynağını ayrı parçalar olarak verir. İfade içindeki tırnaklı dizgelerde `}}` kapanış sayılmaz. Eşleşmeyen açılış düz metin olarak kalır. `resolveText` istenen dili, ardından varsayılan dili dener. İkisi de eksikse boş dizge döner.

## 3. FormSchema

```ts
interface FormSchema {
  schemaVersion: 1
  settings: FormSettings
  pages: Page[]                          // en az 1; mode 'single' ise sadece 1
  nodes: Record<NodeId, Node>
  variables: Variable[]                  // form seviyesi hesaplanan değerler
  print: PrintSettings
  submit: SubmitSettings
  plugins: Record<PluginId, string>      // şemanın kullandığı eklentiler → semver aralığı; builder otomatik günceller
}

interface Variable {
  name: string                           // ^[a-z][a-z0-9_]{0,63}$, ifadelerde $var.<name>
  value: Expr
}
```

## 4. Ayarlar

```ts
interface FormSettings {
  defaultLocale: Locale
  locales: Locale[]                      // defaultLocale dahil
  mode: 'single' | 'wizard'
  wizard?: {
    progress: 'bar' | 'steps' | 'none'
    allowBack: boolean
    validateOnNext: boolean              // true: sayfa geçişinde o sayfanın alanları doğrulanır
    summaryPage: boolean                 // gönderim öncesi özet sayfası
  }
  saveAndResume: { enabled: boolean; emailLink: boolean; ttlDays: number }   // varsayılan ttl 30
  verification?: {
    email?: { nodeKey: DataKey; requiredBeforeSubmit: boolean }
    phone?: { nodeKey: DataKey; requiredBeforeSubmit: boolean }
  }
  limits: {
    onePer: 'none' | 'session' | 'verifiedEmail' | 'verifiedPhone'
    maxSubmissions?: number
    opensAt?: string                     // ISO
    closesAt?: string
    closedMessage?: Text
  }
  antiAbuse: { pow: 'off' | 'low' | 'high'; honeypot: boolean; minFillSeconds: number }
  timing?: { limitSeconds?: number; onTimeout?: 'submit' | 'flag' | 'block'; warnAt?: number[]; trackQuestions?: boolean }
  statuses: SubmissionStatusDef[]        // varsayılan: new, in_review, closed
  retention?: { afterDays: number; action: 'anonymize' | 'delete' }  // Pozitif güvenli tamsayı, gönderimden itibaren tam UTC günleri. Bkz. ADR 0472.
  themeId?: string
  analytics: { enabled: boolean }
  embed?: { allowedOrigins: string[] }   // boş/yok: herhangi bir HTTP(S) origin
  ai?: FormAiSettings                    // Faz 5: phases/phase-5-ai.md §2.4.f
  notifications?: {
    respondentReceipt?: { enabled: boolean; emailKey?: DataKey; includeAnswers: boolean; includePdf: boolean }   // includePdf Faz 4
    team?: { recipients: Array<{ userId: string } | { roleKey: string } | { email: string }>; includeAnswers: boolean }
  }
}

interface SubmissionStatusDef { key: string; label: Text; color: 'gray' | 'blue' | 'green' | 'amber' | 'red' | 'violet'; final: boolean }

interface SubmitSettings {
  buttonLabel?: Text
  confirmation:
    | { kind: 'message'; title: Text; body: Text; showPdfDownload: boolean; showEditLink: boolean }
    | { kind: 'redirect'; url: Expr }      // kurulum içi yol veya izinli URL, bkz. 07 §4.5
  rules?: Array<{ when: Expr; confirmation: SubmitSettings['confirmation'] }>  // koşullu teşekkür
  editWindowHours?: number               // >0 ise doldurana düzenleme linki verilir
}
```

Alındı e-postası ayarı gönderinin bağlı olduğu yayından okunur. Belirtilen `emailKey` üst düzey e-posta alanını seçer. Alan belirtilmezse saklanan dolduran adresi kullanılır. Yanıtların düz metin kopyası, seçilen adres oturumda doğrulandığında eklenir. Hassas alanlar, bileşik değerler ve dosyalar kopyaya eklenmez. PDF eki tercihi aynı doğrulanmış adres koşulunu kullanır. Belge hazırken sınırı içindeki doğrulanmış çıktı eklenir. Bkz. [ADR 0386](../adr/0386-respondent-receipt-delivery.md) ve [ADR 0572](../adr/0572-verified-receipt-pdf-attachment.md).

Form editöründeki bildirim ayarları taslağa kaydedilir ve sonraki yayında etkinleşir. Yeni formlarda alındı e-postası kapalı, ekip alıcıları boştur. Alıcı listesi açık adresleri ve editörün yönetim izinleriyle okuyabildiği üyeleri ve rolleri içerir. Alıcı listesi boş olduğunda ekip e-postası kuyruğa alınmaz. Alındı e-postasındaki PDF eki bu ekrandan açılıp kapatılır. Ek yalnız doğrulanmış alıcıya hazırlanır. Ardından belge işinin sonucu beklenir. Bkz. [ADR 0573](../adr/0573-builder-receipt-pdf-setting.md). Bkz. [ADR 0390](../adr/0390-builder-email-notifications.md).

`showPdfDownload` açık onay mesajında, gerçek yanıt kabulüyle yanıtlayan oturuma bağlı bir PDF işi oluşturulur. İş kabul edilen yanıt revizyonunu ve o yayının varsayılan şablon sürümünü kullanır. Bkz. [ADR 0565](../adr/0565-respondent-receipt-pdf-job.md).

## 5. Sayfalar ve gezinme

```ts
interface Page {
  id: PageId
  title?: Text
  description?: Text
  children: NodeId[]
  visible?: Expr                         // false ise sayfa atlanır, içindeki alanlar gizli sayılır
  next?: NavRule[]                       // dallanma; sırayla değerlendirilir
}

interface NavRule { when: Expr; goto: PageId | '$submit' }
```

Gezinme algoritması (wizard): mevcut sayfanın `next` kuralları sırayla değerlendirilir, ilk `true` olanın hedefine gidilir. Hiçbiri tutmazsa `pages` dizisinde sonraki **görünür** sayfaya gidilir; yoksa `$submit`. "Geri" düğmesi gerçek ziyaret geçmişini (stack) izler. Ziyaret edilmemiş sayfalardaki alanlar `visible` olsa bile "ulaşılmadı" sayılır ve gönderimde değerleri atılır (`05-expression-language.md §9`).

## 6. Node'lar

```ts
type Node = FieldNode | ContainerNode | DisplayNode

interface NodeBase {
  id: NodeId
  type: NodeType
  typeVersion: number                    // props migrasyonu için; tip tanımındaki version
  label?: Text
  description?: Text
  help?: Text
  props: Record<string, unknown>         // tipin propsSchema'sına göre doğrulanır
  layout: Layout
  logic?: NodeLogic
  print?: NodePrint
  blockRef?: { blockId: string; version: number; detached: boolean; link?: { instanceId: string; sourceNodeId: NodeId } }
}

interface FieldNode extends NodeBase {
  kind: 'field'
  key: DataKey
  placeholder?: Text
  validations?: ValidationRef[]
  sensitive?: boolean                    // PII: log maskesi, export uyarısı, Faz 7'de alan şifreleme
  analytics?: { exclude: boolean }
}

interface ContainerNode extends NodeBase {
  kind: 'section' | 'repeat'
  key?: DataKey                          // repeat için zorunlu, section için yasak
  children: NodeId[]
}

interface DisplayNode extends NodeBase { kind: 'display' }

interface Layout {
  span: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12   // 12 kolonluk grid
  start?: number                         // 1..12, boşsa akışa göre
  newRow?: boolean
}

interface NodeLogic {
  visible?: Expr                         // varsayılan true
  enabled?: Expr                         // varsayılan true; disabled alanın değeri gönderilmez
  required?: Expr | boolean              // varsayılan false
  readonly?: Expr | boolean              // görünür, değeri gönderilir, düzenlenemez
  value?: Expr                           // hesaplanan alan: her değerlendirmede değer bundan gelir
  default?: Expr                         // sadece ilk açılışta (ve repeat yeni öğede) uygulanır
}

interface NodePrint {
  hidden?: boolean
  label?: Text                           // baskıda farklı etiket
  pageBreakBefore?: boolean
  keepTogether?: boolean
}

interface ValidationRef {
  id: string                             // '<pluginId>/<ad>': 'core-validators/min-length', 'locale-tr/tckn'
  params?: Record<string, unknown>       // değer ya da { "$expr": "..." }
  message?: Text                         // boşsa validator'ın varsayılan i18n mesajı
  when?: Expr                            // sadece bu koşulda uygula
}
```

`NodePrint.label` yalnız baskı etiketini değiştirir. Çözümlenen baskı etiketi yoksa veya boşsa aynı dilde çözümlenen normal node etiketi kullanılır. Formun varsayılan dilinde boş bir baskı etiketi kaydı diğer dildeki etiketlerin korunmasına izin verir. Bkz. [ADR 0244](../adr/0244-node-inspector-settings.md).

`core-validators/email-domain` eşleşen e-posta alan adlarını kabul eder. `date-range` başlangıç ve bitişi dahil ederek tek bir takvim tarihini sınırlar. `file-type` izinli MIME türlerini, `file-size` ise tek dosya veya listedeki her dosyanın MiB boyutunu denetler. Bkz. [ADR 0247](../adr/0247-domain-date-file-validators.md).

`core-validators/expr` içindeki `passes` parametresi boolean WFX ifadesi alır. Kural uygulandığında `true` cevabı kabul eder; `false` hata mesajı üretir. `when` doğrulamanın çalışıp çalışmayacağını belirler. Bkz. [ADR 0250](../adr/0250-expression-validator.md).

`core-validators/unique-in-repeat` aynı tekrar örneğinin etkin kardeşlerindeki aynı cevap alanını karşılaştırır. Gizli veya devre dışı cevaplar karşılaştırmaya girmez. Bkz. [ADR 0252](../adr/0252-repeat-uniqueness.md).

`core-validators/min-length` ve `core-validators/max-length` Unicode kod noktalarıyla sayılan `length` alır. `core-validators/min` ve `core-validators/max` dahil sayısal `limit` alır. `core-validators/pattern` sabit, güvenli `pattern` metniyle eşler. Bkz. [ADR 0233](../adr/0233-core-scalar-validators.md).

Uzunluk ve sayı doğrulayıcılarının sınırı sabit sayı veya sayı döndüren `{ "$expr": "..." }` olabilir. İfade sonucu çalışma anında aynı parametre şemasına uymalıdır. Bkz. [ADR 0236](../adr/0236-validation-parameters-from-answers.md).

### 6.1 Repeat

```ts
// type: 'core-fields/repeat', kind: 'repeat'
interface RepeatProps {
  min: number                            // varsayılan 0
  max: number                            // varsayılan 50, üst sınır 500
  count?: Expr                           // verilirse öğe sayısı ifadeden gelir (kullanıcı ekleyip silemez)
  itemLabel?: Text                       // "Çocuk {{ $index + 1 }}"
  addLabel?: Text
  display: 'cards' | 'table'             // 'table': satır eklenebilir tablo görünümü
}
```

Repeat içindeki ifadeler `$item.<key>` ile aynı öğenin değerlerine, `$index` ile sıra numarasına erişir. Dışarıdan repeat'e `children` (dizi) olarak erişilir: `sum(pluck(children, 'age'))`. İç içe repeat desteklenir (maksimum derinlik 3); iç repeat'ten dış öğeye `$parent.<key>` ile erişilir.

`count` ile dinamik alan üretimi: `child_count` sayısı değiştiğinde öğe sayısı ayarlanır. Azalmada fazla öğeler silinmez, "gizli" işaretlenir (kullanıcı geri artırırsa veri geri gelir); gönderimde atılır.

Paletten eklenen grup 0–50 satır ve kart görünümüyle başlar. Düzenleyicide içerik bir örnek satırda seçilir ve yerleştirilir. Alan seçenekleri sınırları, görünümü, satır ve ekleme etiketlerini, varsa satır sayısı ifadesini birlikte doğrular. Satır etiketi kendi satır kapsamını, ekleme etiketi grubun dış kapsamını kullanır. Bkz. [ADR 0229](../adr/0229-configure-repeating-groups.md).

Elle yönetilen grup doldurma sırasında satırları yukarı veya aşağı taşıyabilir. Satırın cevapları birlikte taşınır, `$index` yeni sıraya göre değerlendirilir ve gönderim dizisi yeni sırayı kullanır. Bkz. [ADR 0230](../adr/0230-order-repeating-rows.md).

### 6.2 Seçenekli alanlar

```ts
interface ChoiceProps {
  options?: Option[]
  optionsSource?:
    | { kind: 'static' }
    | { kind: 'dataset'; datasetKey: string; valueColumn: string; labelColumn: string; filter?: Expr }
    | { kind: 'dataSource'; id: string; params: Record<string, Expr> }   // eklenti veri kaynağı, ör. 'locale-tr/ilce' { il: 'il_kodu' }
  optionsFilter?: Expr                   // her seçenek için $option bağlamında; false olan gizlenir
  allowOther?: boolean
  shuffle?: boolean
}
interface Option { value: string; label: Text; description?: Text; image?: string; alt?: Text }   // image: form görselinin dosya kimliği
```

Yayımlanan eklenti seçenek kaynağı, alan yoluna bağlı bir sunucu katkısıdır. Yayın kilidi katkının sahibi olan eklentiyi içerir. Bkz. [ADR 0329](../adr/0329-respondent-data-source-api.md).

Dataset kaynağı `select`, `radio`, `checkboxes` ve `multiselect` alanlarında kullanılabilir. Açılır liste veri seti kaynağında aramayı kendi girişinde gösterir. Tasarım görünümünde veri seti bağlantısı alanın yer tutucusunda görünür. Diğer seçenekli denetimler kendi arama girişini sunar. Statik seçenekli alanlar önceki ayarlarıyla çalışır. [ADR 0415](../adr/0415-dataset-option-search.md).

Dataset `filter` ifadesinde `$row.<kolon>` kullanılır. Dinamik seçenek kaynağı değiştiğinde mevcut değer yeni listede yoksa değer temizlenir ve kullanıcıya bildirilir.

Engine, veri kümesi satırlarını veya eklenti seçeneklerini çağırandan alır. Bekleyen bir kaynak mevcut seçimi korur. Gelen sonuç, alanın güncel isteğiyle eşleştiğinde kaynak listesinde bulunmayan seçimleri kaldırır. Çoklu seçimde kalan geçerli öğeler korunur. `allowOther` açıkken seçim korunur. `optionsFilter` görünür seçenek listesini değiştirir. Runtime güncel olmayan çağrıyı iptal eder ve seçim kaldırılırsa ilgili alanda bildirir. Bkz. [ADR 0332](../adr/0332-runtime-data-source-options.md).

Statik `core-fields/radio` seçenekleri dolu, benzersiz bir değer ve en az bir dolu dil etiketi taşır. Seçilen değer dilden bağımsız kalır. Geniş yerleşimde bir ila dört kolon, dar yerleşimde tek kolon kullanılır. Bkz. [ADR 0186](../adr/0186-static-radio-options.md).

Statik `core-fields/select` aynı tek değer sözleşmesini kullanır. `searchable` açıkken etiketler aranabilir. İsteğe bağlı alanın seçimi temizlenebilir. Bkz. [ADR 0187](../adr/0187-static-select-field.md).

Statik `core-fields/checkboxes` seçilen benzersiz değerleri sırasıyla dizi olarak saklar. Dolu bir değer `minSelected` ve `maxSelected` sınırlarına uyar. İsteğe bağlı seçim boş kalabilir. Bkz. [ADR 0188](../adr/0188-static-checkbox-list.md).

Statik `core-fields/multiselect` aynı değer ve sınır sözleşmesini kompakt açılır listede kullanır. Seçim sırasında liste açık kalır. Kapalı denetim seçilen etiketlerin özetini gösterir. Bkz. [ADR 0191](../adr/0191-multiple-choice-dropdown.md).

`core-fields/radio`, `core-fields/checkboxes` ve `core-fields/select` alanlarında `variant` yalnız görünümü değiştirir. Değer, doğrulama, kurallar ve dışa aktarma aynı kalır. `images` görünümünde statik seçeneklerin her biri temiz bir form görseli (`image`) ve formun ana dilinde dolu bir `alt` metni ister. Eksik olan yayını `form.choice_image_missing` veya `form.choice_alt_missing` hatasıyla durdurur. Yüklenmeyen görselin yerinde `alt` metni görünür. `columns: 1` düğme ve resimlerin satırı doldurmasına izin verir. Bkz. [ADR 1685](../adr/1685-choice-field-variants.md).

Statik `core-fields/ranking` seçenek anahtarlarını tercih sırasıyla saklar. Yanıt boş başlar ve yanıtlayan seçenekleri sıraya ekler. `maxRank` yalnız ilk N tercihi ister. `minRank` yoksa bütün sıralar doldurulur. Dışa aktarmada her sıra ayrı kolondur ve seçenek etiketini taşır. İlk tercih ifadede `first(alan)` ile okunur. Bkz. [ADR 1674](../adr/1674-ranking-field.md).

### 6.3 Gün seçimi

`core-fields/date` bir saat dilimine bağlanmayan `YYYY-MM-DD` değeri saklar. Takvim, form dilinde gösterilen Gregoryen takvimidir ve hafta pazartesi başlar. `disableWeekends` cumartesi ve pazarı seçilemez yapar ve aynı sınır motor doğrulamasında uygulanır. `min` ve `max` WFX ifadeleri geçerli bir tarih döndürdüğünde bu sınırlar dahil olarak uygulanır. Sonucu null olan ifade o tarafta sınır koymaz. Alt sınır üst sınırı geçerse hiçbir tarih seçilemez. Sınır değişince daha önce verilmiş yanıt görünür kalır ve yeniden doğrulanır. Bkz. [ADR 0216](../adr/0216-date-bounds-from-expressions.md). Bkz. [ADR 0193](../adr/0193-date-picker.md).

## 7. Çekirdek tipler kataloğu

`core-fields`, `core-display` eklentilerinin sağladığı tipler. Değer tipleri §9'daki `Value` biçimindedir.

| Tip | Kind | Değer | Önemli props |
| --- | --- | --- | --- |
| `core-fields/text` | field | `string` | `maxLength`, `inputMode`, `mask`, `autocomplete`, `transform: 'none'\|'upper'\|'lower'\|'title'` |
| `core-fields/textarea` | field | `string` | `rows`, `maxLength`, `autoGrow` |
| `core-fields/richtext` | field | `RichDoc` | `marks: ('bold'\|'italic'\|'link'\|'list')[]`, `maxLength` |
| `core-fields/number` | field | `number` | `min`, `max`, `step`, `decimals`, `unit`, `thousandsSeparator` |
| `core-fields/multiple-text` | field | `Record<string, string \| null>` | `rows: { value, label, required, visible?: Expr, maxLength? }[]` |
| `core-fields/multiple-number` | field | `Record<string, number \| null>` | `rows: { value, label, required, visible?: Expr, min?, max?, decimals?, unit? }[]` |
| `core-fields/money` | field | `Money` | `currency`, `currencies`, `min`, `max` |
| `core-fields/email` | field | `string` | `verify: boolean`, `blockDisposable` |
| `core-fields/phone` | field | `string` (E.164) | `defaultCountry`, `countries`, `verify: boolean` |
| `core-fields/url` | field | `string` | `protocols` |
| `core-fields/select` | field | `string` | ChoiceProps, `searchable`, `variant: 'default'\|'buttons'\|'images'` |
| `core-fields/multiselect` | field | `string[]` | ChoiceProps, `minSelected`, `maxSelected` |
| `core-fields/radio` | field | `string` | ChoiceProps, `columns`, `variant: 'default'\|'buttons'\|'images'\|'dropdown'` |
| `core-fields/checkboxes` | field | `string[]` | ChoiceProps, `columns`, `variant` (`radio` ile aynı), `minSelected`, `maxSelected` |
| `core-fields/radio-comment` | field | `{ selected: string; comments: Record<string, string> }` | `choices: (Option & { comment?, commentLabel?: Text })[]`, `comment: 'none'\|'optional'\|'required'`, `commentMaxLength`, `columns` |
| `core-fields/checkboxes-comment` | field | `{ selected: string[]; comments: Record<string, string> }` | `radio-comment` props, `minSelected`, `maxSelected` |
| `core-fields/checkbox` | field | `boolean` | `text: Text` (onay metni; markdown link destekli) |
| `core-fields/toggle` | field | `boolean` | `onLabel`, `offLabel` |
| `core-fields/rating` | field | `number` | `max` (3-10), `icon: 'star'\|'heart'\|'number'` |
| `core-fields/scale` | field | `number` | `min`, `max`, `minLabel`, `maxLabel` (NPS dahil) |
| `core-fields/ranking` | field | `string[]` (ilk öğe en üst tercih) | `options`, `minRank`, `maxRank` |
| `core-fields/matrix` | field | `Record<string, string \| string[]>` | `rows` ve `columns`: `(Option & { visible?: Expr })[]`, `multiple`, `layout: 'rowsFirst'\|'columnsFirst'` |
| `core-fields/matrix-text` | field | `Record<string, Record<string, string>>` | `rows: { value, label, required, visible?: Expr, maxLength? }[]`, `columns: { value, label, visible?: Expr }[]`, `layout` |
| `core-fields/matrix-number` | field | `Record<string, Record<string, number>>` | `rows: { value, label, required, visible?: Expr, min?, max?, decimals?, unit? }[]`, `columns`, `layout` |
| `core-fields/matrix-dual` | field | `Record<string, { first?: string; second?: string }>` | `rows`, `firstTitle`, `firstColumns`, `secondTitle`, `secondColumns` |
| `core-fields/date` | field | `string` (`YYYY-MM-DD`) | `min`, `max` (Expr), `disableWeekends` |
| `core-fields/time` | field | `string` (`HH:mm`) | `min`, `max`, `stepMinutes` |
| `core-fields/datetime` | field | `string` (ISO, tz'li) | `timezone: 'respondent'\|<IANA>` |
| `core-fields/daterange` | field | `{ start: string; end: string }` | `minDays`, `maxDays` |
| `core-fields/file` | field | `FileRef[]` | `accept: string[]`, `maxFiles`, `maxSizeMb` |
| `core-fields/image` | field | `FileRef[]` | `maxFiles`, `maxSizeMb`, `crop: {aspect?}`, `maxDimension` |
| `core-fields/signature` | field | `FileRef \| null` | `penColor`, `requireDrawn: boolean` |
| `core-fields/drawing` | field | `FileRef \| null` | `background: FileRef?`, `width`, `height` |
| `core-fields/address` | field | `Address` | `country` (sabit) veya `countries`; ülke formatı locale paketinden |
| `core-fields/location` | field | `{ latitude, longitude, accuracy? }` | `precision: 'exact'\|'approximate'`, `showMap`, `currentLocation` |
| `core-fields/hidden` | field | `Value` | `source: 'prefill'\|'url'\|'expr'`, `param` |
| `core-fields/language` | field | `string` (dil kodu) | `display: 'text'\|'notice'\|'hidden'` |
| `core-fields/device` | field | `string` | `info: 'name'\|'browser'\|'os'\|'type'`, `display` (`language` ile aynı) |
| `core-fields/score` | field | `number` | `questions: { value, source, points?, cells?, ranges?, multiply? }[]`, `thresholds: { value, label, min, max, feedback? }[]`, `display: 'form'\|'receipt'\|'hidden'` |
| `core-fields/computed` | field | `Value` | `display: 'text'\|'number'\|'money'\|'hidden'`; değer `logic.value`'dan |
| `core-fields/section` | section | — | `collapsible`, `border` |
| `core-fields/repeat` | repeat | `FormValues[]` | §6.1 |
| `core-display/heading` | display | — | `level: 1-4`, `text: Text` |
| `core-display/paragraph` | display | — | `text: Text` (sınırlı markdown + interpolasyon) |
| `core-display/image` | display | — | `fileId?` (opak dosya kimliği), `alt: Text`, `align: 'start'\|'center'\|'end'` |
| `core-display/divider` | display | — | — |
| `core-display/callout` | display | — | `tone: 'info'\|'warning'\|'success'`, `text: Text` |

Ülke paketleri ek tipler getirir (`locale-tr/tckn`, `locale-tr/vkn`, `locale-tr/iban`, `locale-ee/isikukood` ...), ödeme eklentileri `payment-*/payment` tipini.

`core-fields/image` PNG, JPEG ve WebP `FileRef[]` değerleri alır. `maxDimension` en uzun kenarı piksel cinsinden sınırlar, öntanımlı 2048 ve en yüksek 8192'dir. Boş `crop` nesnesi fotoğraf oranını koruyarak kırpma sunar. `crop.aspect` genişlik/yükseklik oranını sabitler. `crop` eksikse kırpma kapalıdır. Tarayıcı seçilen alanı kırpar ve gerekirse boyutu küçültür. Görsel sınırları cevap şemasında dosya türü, adet ve bayt büyüklüğüyle doğrulanır. Bkz. [ADR 0245](../adr/0245-image-field.md).

`core-fields/signature` imza görünümünü PNG `FileRef` olarak saklar. Alan taslağa hassas olarak eklenir. `penColor` altı basamaklı RGB hex rengidir. `requireDrawn` öntanımlı kapalıdır. Bu seçeneğin açılması klavyeyle ad yazma seçeneğini gizler. Kaydetme işlemi başlamadan önce yazı ve çizim yalnız düzenleme yüzeyinde kalır. Bkz. [ADR 0246](../adr/0246-signature-field.md).

`core-fields/drawing` aynı yerel çizim yüzeyini 64–2048 piksel aralığında ayarlanabilen genişlik ve yükseklikle kullanır. Varsayılan boyut 720×360 pikseldir. `background` isteğe bağlı görsel `FileRef`'idir. Oturumda mevcut olan artalan kaydedilen PNG'ye katılır. Bkz. [ADR 0248](../adr/0248-drawing-field.md). Editör, içerik görseli ve çizim artalanını formun çalışma alanındaki özel kütüphaneden seçtirir veya yeni görsel yükletir. Dosya adı, boyutu ve türü sunucudan gelir. Çizim artalanı için tüm `FileRef`, içerik görseli için yalnız dosya kimliği saklanır. Bkz. [ADR 0350](../adr/0350-workspace-form-media.md). Ölçeğin `minLabel` ve `maxLabel` metinleri dil bazında düzenlenebilir. Bkz. [ADR 0254](../adr/0254-core-inspector-coverage.md).

`core-fields/address` etkin locale katkısının bileşenlerine göre şekillenir. Sabit ülke verilirse ülke seçimi gizlenir. İzin listesi boş olduğunda etkin biçimlerin tümü kullanılabilir. Temel `Address` anahtarlarına ek katkı bileşenleri `extra` altında tutulur. Boş, isteğe bağlı bir adres cevap oluşturmaz. Alan taslağa hassas olarak eklenir. Bkz. [ADR 0249](../adr/0249-regional-address-field.md). `useAddressOptions` etkinse locale biçimiyle gelen sabit seçimlerin kodları adres alanına kaydedilir. Önceki sürümlerde bu ayarın yokluğu serbest metni korur. Düzenleyicide yeni adres alanlarında bu ayar açık gelir. Mevcut alanlarda Alan seçenekleri üzerinden açılabilir. İlçe kodu seçilen il koduna göre doğrulanır. Bağlı seçenek, üst seçim değişince yeni listede yoksa temizlenir. Okuma görünümünde kodun karşılığı olan etiket gösterilir. Bkz. [ADR 0422](../adr/0422-pinned-address-options.md).

`core-fields/location` derece cinsinden bir nokta saklar: enlem −90…90, boylam −180…180, isteğe bağlı doğruluk metre. Tam koordinat altı ondalığa yuvarlanır. `approximate` seçiliyse istemci ve sunucu noktayı içinde bulunduğu yaklaşık 1 km² karenin merkezine çevirir ve doğruluğu atar. Aynı karedeki her nokta aynı değeri verir. Harita kurulumun sağlayıcısından gelir. Sağlayıcı yoksa veya harita yüklenmezse koordinat girişi çalışmaya devam eder. Adres metni ayrı bir alandır. Bkz. [ADR 1691](../adr/1691-location-field-and-map-providers.md).

Sıra rastgele olabilir. `settings.shufflePages` sayfaları, `page.shuffle` ve bölümün `props.shuffle` ayarı öğeleri, alanın `props.shuffle` ayarı `options`, `choices` veya `rows` listesini her katılımcı için karıştırır. `pinned: true` olan sayfa, düğüm, seçenek ve satır yerinde kalır. Değerler, kurallar ve dışa aktarma etkilenmez. `shufflePages` sayfa geçiş kurallarıyla birlikte yayımlanamaz. Bkz. [ADR 1688](../adr/1688-respondent-specific-order.md).

`settings.timing = { limitSeconds?, onTimeout?: 'submit' | 'flag' | 'block', warnAt?, trackQuestions? }` formun süresini, `page.timeLimitSeconds` sihirbaz sayfasının süresini sınırlar. Süreler 1-86400 saniyedir. `onTimeout` varsayılanı `submit`, `warnAt` varsayılanı `[60, 30]` olur. Süre sunucu saatiyle ölçülür. Sınır `minFillSeconds` değerinden uzun olmalıdır, `block` ödeme alanıyla yayımlanamaz. Tek sayfa modunda sayfa sınırı uygulanmaz ve uyarı verir. Bkz. [ADR 1690](../adr/1690-time-limits.md).

`core-fields/score` başka soruların yanıtlarından puan toplar. `points` seçenek anahtarına (evet/hayır için `true` ve `false`), `cells` matris satır ve sütununa, `ranges` sayı aralığına puan verir, `multiply` sayıyı çarpar. Gizli veya boş soru puan eklemez. `thresholds` aralıkları iki uçta da kapalıdır. Çakışma ve boş soru listesi yayını durdurur, boşluk ve eksik çeviri uyarır. Dışa aktarmada puan ve sonuç ayrı sütundur. Bkz. [ADR 1689](../adr/1689-score-field.md).

`core-fields/hidden` form yerleşiminden çıkarılır ve değeri `logic.value` üzerinden hesaplanır. `source: 'expr'` tasarımcının WFX ifadesini kullanır. `prefill` ve `url`, `param` anahtarına göre ilgili onaylı bağlantı bağlamını okur. Tasarımdaki kaynak ayarıyla yönetilen formül tek işlem grubunda değişir. Bkz. [ADR 0251](../adr/0251-hidden-field.md).

`core-fields/language` ve `core-fields/device` değerlerini sunucu üretir, istemcinin gönderdiği değer atılır. Dil alanı katılımcı form dilini değiştirince güncellenir. Cihaz alanı `sensitive` başlar. `display: 'notice'` etiketi ve yardım metnini gösterir, değeri göstermez. `hidden` alanı form yerleşiminden çıkarır. Cinsiyet sorusu `core-fields/radio` tipinin palette sunulan hazır ayarıdır. Bkz. [ADR 1687](../adr/1687-session-info-fields-and-presets.md).

Hesaplanan alanın görünümü saklanan değeri değiştirmez. Gizli görünüm, formun yerleşimine eklenmez ve hesaplama diğer alanlara açık kalır. Bkz. [ADR 0237](../adr/0237-computed-field.md).

`core-fields/file` dosya sayısını, dosya başına MiB sınırını ve uzantı veya MIME kabul listesini denetler. Tasarım önizlemesi geçici dosya metadata'sıyla seçim ve kaldırmayı destekler. Bkz. [ADR 0238](../adr/0238-file-field-preview.md).

`core-display/heading` yerelleştirilmiş düz metni seçilen 1–4 başlık seviyesinde çizer. Yeni başlık seviye 2 ile başlar. `core-display/divider` semantik bir yatay çizgidir. İki katkı da cevap anahtarı taşımaz. Bkz. [ADR 0231](../adr/0231-display-heading-and-divider.md).

`core-display/paragraph` düz metin, kalın, italik, satır sonu ve yazılmış HTTP(S) bağlantısı çizer. WFX sonuçları düz metindir, bağlantı adresleri sabittir. `core-display/callout` yerelleştirilmiş düz metni bilgi, uyarı veya başarı tonuyla gösterir. Bkz. [ADR 0232](../adr/0232-display-paragraph-and-callout.md).

`core-fields/section`, çocukların dizilimini koruyan bir bölüm katkısıdır. `border` varsayılan olarak çerçeve gösterir. `collapsible` açılır görünümü etkinleştirir. Açılır bölüm form doldurulurken açık başlar ve çocuk alan hataları düzeltilene kadar görünür kalır. Bölüm çocuk alanların yanıtlarını kendi sayfa kapsamlarında tutar. Bkz. [ADR 0225](../adr/0225-form-sections.md).

`core-fields/richtext` biçimli metni `RichDoc = { blocks: RichBlock[] }` olarak saklar. Blok `{ kind: 'paragraph'; runs: RichRun[] }` veya `{ kind: 'list'; ordered: boolean; items: RichRun[][] }` biçimindedir. Her `RichRun` bir `text`, isteğe bağlı `bold`, `italic` ve mutlak HTTP(S) `href` taşır. Yapıştırılan metin düz yazı olarak girer. Yapılandırılmış `marks` neleri düzenleyip kaydedebileceğini belirler. `maxLength` düz metnin UTF-16 uzunluğudur. Dışa aktarım düz metindir. Bkz. [ADR 0218](../adr/0218-structured-rich-text-field.md).

`core-fields/number` sonlu JSON sayısı saklar. `min` ve `max` dahildir. `step`, `min` verilmişse `min`, aksi halde sıfırdan başlayan pozitif artımdır. `decimals` verildiğinde 0–15 arasındaki ondalık basamak sınırı uygulanır. Basamak ve artım karşılaştırmaları kayan nokta hatası için sayının büyüklüğüne göre tolerans kullanır. `unit` ve `thousandsSeparator` görünümü etkiler. Binlik ayırıcı, odak dışındaki değeri formun diliyle biçimlendirir. Dışa aktarım sayı değerini korur. Bkz. [ADR 0159](../adr/0159-core-number-field.md).

`core-fields/money` ilk aşamada bir üç harfli `currency` koduyla çalışır ve yeni alanlar TRY ile başlar. Tutar form dilinde yazılır ve odaktan çıkınca gruplanır. Para biriminin izin verdiği ondalık basamaklar ortak ECMA-402 kuralından gelir. Yanıt güvenli tamsayı `amountMinor` ve yapılandırılmış büyük harfli `currency` içerir. Dışa aktarım tutarı kesin ondalık metin ve para kodu olarak verir. Bkz. [ADR 0212](../adr/0212-configured-currency-field.md). `currencies` birden çok izinli kod tanımlar. Katılımcı seçtiği kodla aynı ana birim tutarını yazar. Dahil `min` ve `max` her izinli para biriminin ana biriminde tutar sınırıdır. Sınır ondalık metni nokta veya virgülle yazılır. Bkz. [ADR 0219](../adr/0219-money-currency-and-limits.md).

`core-fields/rating` 1'den başlayıp ayarlanan 3–10 üst sınırına kadar tam sayı saklar. Varsayılan üst sınır 5 ve ikon yıldızdır. `core-fields/scale` varsayılan 0–10 aralığında iki uç dahil güvenli tam sayı alır. `minLabel` ve `maxLabel`, alan dilinde `Text` olarak görünür. Radix seçim grubu en fazla 21 puanı gösterir. Daha geniş aralıkta standart sayı denetimi kullanılır. Bkz. [ADR 0160](../adr/0160-core-score-fields.md).

Puan seçimleri yatay başlar ve denetim genişliğine göre bir sonraki sıraya geçer. Yıldız ve kalpte seçilen puana kadar simgeler dolu görünür. Her seçeneğin erişilebilir adı puanını içerir. Bkz. [ADR 0195](../adr/0195-compact-score-controls.md).

`core-fields/email` adresin çevresindeki boşlukları kaldırır ve alan adını küçük harfe çevirir. Yerel bölümün yazımı korunur. Biçim denetimi tarayıcı ve sunucuda ortak tanımdan gelir. Katalogdaki `pii` işareti yeni alanı `sensitive` başlatır. Teslimat doğrulaması ve geçici e-posta politikası ayrı aşamada eklenir. Bkz. [ADR 0198](../adr/0198-core-email-field.md).

Telefon alanının ilk sürümü ülke kodu içeren uluslararası gösterimi kabul eder. Yazım ayırıcıları kaldırılır ve değer `+` ile 2–15 ASCII rakam olarak saklanır. Ülke meta verisiyle ulusal biçim, ülkeler listesi ve doğrulama ayrı katkılarla etkinleştirilir. Bkz. [ADR 0209](../adr/0209-international-phone-field.md). `defaultCountry` ve `countries` etkin locale katkılarından ülke planları seçer. Yerel giriş ulusal öneki çıkarıp arama kodunu ekleyerek E.164'e dönüşür. Ortak biçim denetimi ulusal planı değerlendirir. Varsayılan ülke verilmezse ilk seçili plan kullanılır. Bkz. [ADR 0224](../adr/0224-regional-phone-entry.md).

`core-fields/toggle` açık ve kapalı yanıtları boolean olarak saklar. Yanıtsız değer `null` kalır. İsteğe bağlı `onLabel` ve `offLabel`, yanıtın yanında gösterilen metinlerdir. Zorunlu, yanıtsız anahtar kapalı yanıtı doğrudan seçebilir. Bkz. [ADR 0199](../adr/0199-boolean-switch.md).

`core-fields/checkbox` onay metnini `Text` olarak taşır. `[etiket](https://example.test)` ve HTTP karşılığı bağlantıya dönüşür. Zorunlu onay için `true` gerekir. İsteğe bağlı, kaldırılmış onay `false` olarak kaydolabilir. Bkz. [ADR 0200](../adr/0200-core-consent-checkbox.md).

`core-fields/time` gün içindeki saati `HH:mm` metniyle saklar. Alt ve üst sınır dahildir. Varsayılan dakika adımı 1'dir. Adım alt sınırdan veya 00:00'dan başlar. Bkz. [ADR 0172](../adr/0172-core-time-field.md).

`core-fields/datetime` Radix takvimi ve dakika hassasiyetli saat denetimiyle yerel duvar saatini alır. Alan sabit IANA saat dilimi veya katılımcının saat dilimiyle çalışır. İleri saat değişiminde var olmayan saat reddedilir. Geri saat değişiminde iki geçerli UTC karşılığı gösterilir ve katılımcı birini seçer. Saklanan değer saniye hassasiyetli UTC ISO zaman damgasıdır. Bkz. [ADR 0217](../adr/0217-zoned-date-time-field.md).

`core-fields/daterange` başlangıç ve bitişi `YYYY-MM-DD` olarak taşır. Takvimde iki tarih seçilince kronolojik aralık yazılır. `minDays` ve `maxDays` bitiş eksi başlangıç UTC takvim günü farkına uygulanan dahil, negatif olmayan sınırlardır. Bkz. [ADR 0210](../adr/0210-calendar-date-range.md).

`core-fields/matrix` cevaplanan satırları kararlı değerleriyle saklar. Her satır varsayılan olarak tek sütun değeri, `multiple` etkinse eşsiz sütun değerleri dizisi taşır. Zorunlu matris en az bir cevaplanan satır ister. `visible` koşulu doğru olmayan satır ve sütunun yanıtı değerden çıkarılır, koşul geri dönünce oturumdaki yanıt geri gelir. Koşullu satırın dışa aktarma kolonu kalır ve gizliyken boştur. Bkz. [ADR 0211](../adr/0211-row-choice-matrix.md) ve [ADR 1682](../adr/1682-matrix-row-and-column-rules.md). `layout: 'columnsFirst'` sütunları başlık yapar. Yanıtın biçimi değişmez.

`core-fields/matrix-text` ve `core-fields/matrix-number` her hücrede metin veya sayı alır. Yalnız yanıtlanan hücreler saklanır. Satır sınırları ve `required` o satırın görünen bütün hücrelerine uygulanır. `core-fields/matrix-dual` her satırı iki ayrı ölçekte yanıtlatır. Tek ölçeği yanıtlanan satır gönderimi engeller. Dışa aktarmada her hücre `cell.<satır>.<sütun>` kolonudur, çift ölçekte son parça `first` veya `second` olur. Bir hücre ifadede `alan["satır"]["sütun"]` ile okunur. Bkz. [ADR 1684](../adr/1684-matrix-cell-types.md).

`core-fields/multiple-text` ve `core-fields/multiple-number` tek soru altında 1-100 etiketli satır gösterir. Yanıtlanan alanda görünen her satırın anahtarı bulunur, boş satır `null` taşır. Koşulu doğru olmayan satırın anahtarı değerden çıkarılır. Zorunlu satır yalnız görünürken yanıt ister. İfadede bir satır `alan["satır"]` ile okunur. Dışa aktarmada her satır ayrı kolondur, baskıda satırlar tabloda gösterilir. Bkz. [ADR 1680](../adr/1680-labeled-input-rows.md).

`core-fields/radio-comment` ve `core-fields/checkboxes-comment` seçili seçeneğin yanında yorum girişi gösterir. `comment` alanda ayarlanır, seçenek kendi değeriyle bunu değiştirebilir. Seçimi kaldırılan seçeneğin yorumu ve boş yorum değerden çıkarılır. Zorunlu yorum istemcide ve sunucuda denetlenir. Dışa aktarmada seçim ana kolondadır, yorum alabilen her seçenek `comment.<değer>` kolonunu alır. Hassasiyet alanın tamamına uygulanır. Bkz. [ADR 1683](../adr/1683-choice-fields-with-comments.md).

`core-fields/url` mutlak HTTP ve HTTPS adreslerini kırpılmış metin olarak saklar. `protocols` iki protokolden en az bir benzersiz seçim içerir. Varsayılan iki protokol de açıktır. Bkz. [ADR 0181](../adr/0181-core-url-field.md).

## 8. Çok dillilik

- Form metinleri her `Text` içinde dil başına tutulur.
- `defaultLocale` metni yoksa node yayınlanamaz; diğer dillerde eksik metin varsa `defaultLocale` metni gösterilir ve builder "eksik çeviri" uyarısı verir.
- Dil seçimi (runtime): URL `?lang=` → link'in dili → tarayıcı `Accept-Language` ile `locales` eşleşmesi → `defaultLocale`.
- Birden çok yayın dili olduğunda dolduran aynı oturumda diller arasında geçer. Seçim oturumda saklanır. Yanıtlar korunur ve bulunulan adım yeni dilde hâlâ erişilebiliyorsa açık kalır. Bkz. [ADR 0327](../adr/0327-respondent-language.md).
- Seçenek `value`'ları dilden bağımsızdır; sadece `label` çevrilir.

## 9. Değer modeli

```ts
type FormValues = { [key: DataKey]: Value }
type Value =
  | string | number | boolean | null
  | string[]
  | Money | Address | FileRef | FileRef[]
  | FormValues[]                         // repeat
  | Record<string, unknown>              // matrix, daterange, eklenti tipleri (tipin valueSchema'sı tanımlar)

interface Money { amountMinor: number; currency: string }
interface FileRef { fileId: string; name: string; size: number; mime: string }
interface Address { line1: string; line2?: string; city: string; region?: string; postalCode?: string; country: string; extra?: Record<string, string> }
```

- Gönderilen değerler düz (flat) bir sözlüktür; section'lar veri yapısını etkilemez.
- Görünmeyen, disabled veya ulaşılmamış alanların anahtarları gönderimde **bulunmaz** (değeri `null` olarak değil, anahtar hiç yok).
- Her tipin `valueSchema`'sı (vld) sunucuda zorunlu olarak uygulanır.
- Ortak `Money` şeması `amountMinor` için işaretli güvenli tamsayı aralığını iki uç dahil uygular. Ödeme teklifi ayrıca pozitif bir tutar ister. Bkz. [ADR 1639](../adr/1639-bound-the-shared-money-schema.md).

## 10. Baskı ayarları

```ts
interface PrintSettings {
  paper: 'A4' | 'A5' | 'Letter' | 'Legal'
  orientation: 'portrait' | 'landscape'
  marginsMm: { top: number; right: number; bottom: number; left: number }   // varsayılan 15
  header?: Text                          // interpolasyon: {{ $submission.number }}, {{ $form.title }}
  footer?: Text                          // {{ $page }} / {{ $pages }} desteklenir
  showEmpty: boolean                     // boş alanlar basılsın mı
  showAllOptions?: boolean               // çoklu onay kutularının tüm seçenekleri basılsın mı, varsayılan kapalı
  showQr: boolean                        // belgeye özgü doğrulama QR'ı (Faz 4)
  pdfa?: boolean                 // otomatik PDF için kuruluş tercihini geçersiz kıl
  defaultTemplateId?: string             // etkin üretim yolunun desteklediği varsayılan şablon
}
```

Otomatik PDF'de yapılandırılmış `header` ve `footer` yanıt dilindeki tek satır olarak tekrarlanır. Desteklenen yer tutucular `$form.title`, `$submission.number`, `$page` ve `$pages` değerleridir. Diğer yer tutucular düz metin kalır. Bkz. [ADR 0499](../adr/0499-automatic-pdf-page-bands.md). Üstbilgi ayarı atlandığında form başlığı ve varsa atanmış temanın uygun logosu tekrarlanır. Boş şablon üstbilgiyi kapatır. Bkz. [ADR 0504](../adr/0504-automatic-pdf-brand-header.md).

Düğümün `print.hidden` değeri boolean veya WFX ifadesidir. İfade kayıtlı yanıta ve `$submission` bilgisine göre her belge için ayrı değerlendirilir. Otomatik, tasarlanmış ve üst katmanlı PDF aynı sonucu kullanır. Ekrandaki görünürlüğü değiştirmez. Bkz. [ADR 1673](../adr/1673-conditional-print-visibility.md).

`showQr` etkinse otomatik PDF'nin sağ altına belgeye özgü doğrulama adresi gömülür. QR en az 18 mm karedir. Belge üretiminde alt kenar boşluğu QR'ı sığdıracak şekilde artırılır. Yeni belge kendi doğrulama kodunu alır. Bkz. [ADR 0502](../adr/0502-print-document-verification-qr.md).

Builder'ın Baskı sekmesi yön, kâğıt, kenar boşlukları ve çıktı seçeneklerini taslağa kaydeder. Üstbilgi ve altbilgi metinleri seçili form dilinde yazılır. Yerleşim kılavuzu sayfanın fiziksel oranını gösterir. Bkz. [ADR 0505](../adr/0505-builder-print-layout.md). Paketlenmiş PDF sağlayıcısı varsa kaydedilmiş taslaktan gerçek sayfalar yenilenir. İstek seçili dil ve örnek senaryoyu kullanır. Bkz. [ADR 0507](../adr/0507-builder-print-preview-ui.md). Şablon seçicisi etkin üretim yolunun desteklediği seçenekleri gösterir. Baskı bayrakları form sırasıyla listelenir ve ilgili alan denetimine açılır. Bkz. [ADR 0508](../adr/0508-builder-print-template-and-flags.md).

## 11. Bloklar

Yeniden kullanılabilir blok, bir node alt ağacının (`fragment`) adlandırılmış kopyasıdır:

```ts
interface BlockFragment {
  rootIds: NodeId[]
  nodes: Record<NodeId, Node>            // id'ler blok içinde yereldir
  variables?: Variable[]
}
```

Forma eklenirken node id'leri yeniden üretilir, data key çakışması varsa `_2` son eki eklenir ve kullanıcıya bildirilir. Bağlı tenant bloğunda her node, aynı `blockRef.link.instanceId` ile kendi yerel `sourceNodeId` değerini taşır. İlk üç `blockRef` alanı eski sürümlerde geçerliliğini korur. Eklenti blokları kopya olarak eklenir. Blok güncellendiğinde `detached: false` olan örnekler için builder "güncelleme mevcut" bildirimi gösterir; güncelleme kullanıcı onayıyla op'lar olarak uygulanır.

`instantiateFragment` hedef kapsamdaki data key'leri alır. Önce çakışmayan özgün anahtarları ayırır, ardından çakışan kök kapsamı anahtarları için boş olan ilk sayısal son eki seçer. Anahtarlar 64 karakter sınırına sığdırılır. İç repeat kapsamları kendi anahtarlarını korur. Fonksiyon eski-yeni node kimliği ve data key eşlemelerini döndürür. İfade referanslarının kapsam duyarlı güncellemesi builder'ın engine parser'ı kullanan op aşamasında gerçekleşir.

`checkoutFields` eşlemesi, birlikte kopyalanan alanların yeni kimliklerini kullanır. Seçim dışında kalan alanların kimlikleri korunur ve yayın denetiminde doğrulanır. Bkz. [ADR 1453](../adr/1453-author-checkout-field-mappings-in-the-builder.md).

Pano fragment'ı birden fazla kaynak repeat kapsamında seçilmiş kökler taşıyabilir. `instantiateFragment`, `rootScopes` için kök node kimliğinden kaynak repeat kimliğine eşleme alır. Kaynak anahtarları kendi kapsamlarında doğrulanır. Hedefe birleşirken aynı adı isteyen kök kapsamı alanları fragment sırasına göre ayrılır. Bkz. [ADR 0142](../adr/0142-builder-clipboard.md).

Kalıcı blok en az bir kök, ulaşılabilir ve benzersiz node kimlikleri, kendi repeat kapsamlarına uygun anahtarlar ve benzersiz değişken adları içerir. Kaynak formdaki `blockRef` bağlantıları saklanan fragment'ın parçası olamaz. Arşivlenen blok düzenleyicinin ekleme kataloğundan çıkar, kaydedilmiş fragment sürümleri tutulur. Bkz. [ADR 0263](../adr/0263-versioned-tenant-blocks.md).

Seçimden oluşturulan blok, alt ağaçtaki yerel node kimliklerini ve kullanılan form değişkenlerini içerir. Kaynak repeat kapsamları bağımsız fragment’a uyarlanır. Hedefte özgün alan anahtarı çakışırsa aynı düzenleme ilgili WFX başvurularını eşler ve yeniden adlandırılan anahtarları gösterir. Pano kopyaları mevcut bağlı örneğin kimliğini taşımaz. Bkz. [ADR 0264](../adr/0264-editor-block-insertion.md).

Bir node üzerinden blok bağlantısını ayırma, aynı tenant blok ve örnek kimliğine sahip bağlı node’lara `detached: true` yazar. Ayrılan tanımlar, veri anahtarları, yerleşim ve kaynak sürümü korunur. Eski, örnek kimliği bulunmayan `blockRef` seçili node üzerinden ayrılır. Bkz. [ADR 0267](../adr/0267-detach-linked-block.md).

Bağlı örnek yeni sürüme geçtiğinde kalan kaynak kimlikleri formdaki node kimliğini ve veri anahtarını kullanır. Kardeş kökler güncellenirken çevredeki alanların sırası korunur. Başka ebeveyne dağılmış veya bağımsız alt alanlarla birleşmiş örnek güncellenmeden önce açık çakışma gösterir. Plan form kopyasında yeni ifade hatasını denetler. Bkz. [ADR 0269](../adr/0269-update-linked-block.md).

Düzenleyici seçimden mevcut tenant bloğunda yeni sürüm kaydedebilir. Kaynak örneğindeki eşleşen node kimlikleri sürüme taşınır. Bağlı alan denetçisi erişilebilir daha yeni sürümü, işlem sayısını ve onaylanan taslak revizyonunu gösterir. Bkz. [ADR 0270](../adr/0270-editor-block-updates.md).

### 11.1 Form şablonları

Sistem şablonu iki dilde ad, sayfa ve alan metinleri içeren geçerli bir `FormSchema` sağlar. Galeri kategori ve varsayılan dil bilgisini gösterir. Şablon bir kez taslağa kopyalanır ve sonraki düzenlemeler bağımsızdır. Genel veri başvurusu ve memnuniyet şablonları yalnız çekirdek alan tiplerini kullanır. Bkz. [ADR 0265](../adr/0265-system-template-gallery.md).

Yeni form diyaloğu şablonu gerçek renderer ile salt okunur gösterir. Önizlemenin sayfa seçimi, form oluşturma seçimini ve kayıtlı şablonu değiştirmez. Bkz. [ADR 0266](../adr/0266-new-form-template-preview.md).

## 12. Sürümleme ve migrasyon

- `schemaVersion` şemanın genel biçimidir. Değiştiğinde `packages/schema/src/migrations/<n>-to-<n+1>.ts` eklenir; yükleme sırasında zincir halinde uygulanır.
- Node tipi `propsSchema`'sı kırıcı şekilde değiştiğinde tip tanımı `version`'ını artırır ve `migrateProps(fromVersion, props)` sağlar. Node'daki `typeVersion` buna göre güncellenir.
- Yayınlanmış `form_versions.schema` asla yerinde değiştirilmez; okunurken bellekte migrate edilir.
- Yayın, eklentilerini `pluginLock` sürümleriyle çalıştırır. Yerleşik eklentide aynı ana sürümün daha yenisi kabul edilir, dış eklentide sürüm birebir aynı olmalıdır. Kurulu tip sürümü `typeVersion` ile eşleşmezse form açılmaz. [ADR 1678](../adr/1678-run-publications-on-compatible-built-in-plugins.md).
- `migrateSchema(raw)` şema biçimini vld ile doğrulayan bir `Result<FormSchema, Issue[]>` döndürür. Desteklenmeyen sürüm ve biçim hatası `schema.invalid` olur. Taslakların yapısal sorunları ayrı denetlenir. Okuyucu §14'teki kısaltılmış node ve sayfa kimliklerini kabul eder. Üretici `02-conventions.md §3` içindeki tam ULID biçimini kullanır.

## 13. Yayın öncesi değişmezler (publish checks)

`packages/schema/src/checks/structural.ts` + engine + tip eklentilerinin `check` fonksiyonları. Hata (E) yayını engeller, uyarı (W) engellemez. Schema bilinen DSL metinlerini denetler. Eklentiye özel `props` ve validator parametrelerindeki metinleri ilgili katkı denetler.

| Kod | Seviye | Kural |
| --- | --- | --- |
| `schema.invalid` | E | vld şema doğrulaması, bilinmeyen çocuk veya gezinme hedefi, sözlük kimliği uyuşmazlığı, tekrar derinliği, dil ve sayfa ayarı tutarsızlığı |
| `node.orphan` | E | Hiçbir sayfaya/container'a bağlı olmayan node |
| `node.multi_parent` | E | Bir node birden çok yerde |
| `key.duplicate` | E | Aynı kapsamda tekrar eden data key |
| `key.invalid` | E | Data key biçimi |
| `type.unknown` | E | Kurulu olmayan veya tenant'ta etkin olmayan tip |
| `props.invalid` | E | Tip propsSchema'sına uymayan props |
| `validator.unknown` | E | Tenant'ta etkin olmayan doğrulayıcı |
| `validator.params_invalid` | E | Doğrulayıcı şemasına uymayan sabit parametre |
| `field.check_failed` | E | Alan tipinin denetimi güvenilir sonuç üretemedi |
| `expr.syntax` | E | Ayrıştırılamayan ifade |
| `expr.unknown_ref` | E | Var olmayan key/fonksiyon referansı |
| `expr.type` | E | Tip uyumsuzluğu (ör. boolean beklenen yerde string) |
| `expr.cycle` | E | Bağımlılık döngüsü |
| `page.unreachable` | W | Hiçbir yoldan ulaşılamayan sayfa |
| `required.never_visible` | W | Zorunlu ama hiçbir durumda görünmeyen alan |
| `text.missing_default` | E | `defaultLocale` metni yok |
| `text.missing_translation` | W | Diğer dillerde eksik metin |
| `computed.float_money` | W | Para alanına `round` olmadan bölme içeren hesap |
| `published_key.changed` | W | Önceki versiyondaki key değişti/silindi |

## 14. Örnek

```json
{
  "schemaVersion": 1,
  "settings": {
    "defaultLocale": "tr", "locales": ["tr", "en"], "mode": "wizard",
    "wizard": { "progress": "steps", "allowBack": true, "validateOnNext": true, "summaryPage": true },
    "saveAndResume": { "enabled": true, "emailLink": true, "ttlDays": 30 },
    "limits": { "onePer": "none" },
    "antiAbuse": { "pow": "low", "honeypot": true, "minFillSeconds": 3 },
    "statuses": [
      { "key": "new", "label": { "tr": "Yeni" }, "color": "blue", "final": false },
      { "key": "closed", "label": { "tr": "Kapandı" }, "color": "gray", "final": true }
    ],
    "analytics": { "enabled": true }
  },
  "pages": [
    { "id": "pg_01", "title": { "tr": "Kişisel bilgiler" }, "children": ["nd_01", "nd_02", "nd_03"],
      "next": [{ "when": "child_count == 0", "goto": "pg_03" }] },
    { "id": "pg_02", "title": { "tr": "Çocuklar" }, "children": ["nd_04"] },
    { "id": "pg_03", "title": { "tr": "Onay" }, "children": ["nd_07"] }
  ],
  "nodes": {
    "nd_01": { "id": "nd_01", "kind": "field", "type": "core-fields/radio", "typeVersion": 1, "key": "marital_status",
      "label": { "tr": "Medeni durum", "en": "Marital status" },
      "props": { "options": [{ "value": "single", "label": { "tr": "Bekar" } }, { "value": "married", "label": { "tr": "Evli" } }] },
      "layout": { "span": 6 }, "logic": { "required": true } },
    "nd_02": { "id": "nd_02", "kind": "field", "type": "core-fields/text", "typeVersion": 1, "key": "spouse_name",
      "label": { "tr": "Eşinizin adı" }, "props": {}, "layout": { "span": 6 },
      "logic": { "visible": "marital_status == 'married'", "required": "marital_status == 'married'" } },
    "nd_03": { "id": "nd_03", "kind": "field", "type": "core-fields/number", "typeVersion": 1, "key": "child_count",
      "label": { "tr": "Çocuk sayısı" }, "props": { "min": 0, "max": 10, "decimals": 0 }, "layout": { "span": 4 },
      "logic": { "default": "0" } },
    "nd_04": { "id": "nd_04", "kind": "repeat", "type": "core-fields/repeat", "typeVersion": 1, "key": "children",
      "label": { "tr": "Çocuklar" }, "props": { "min": 0, "max": 10, "count": "child_count", "itemLabel": { "tr": "Çocuk {{ $index + 1 }}" }, "display": "cards" },
      "layout": { "span": 12 }, "children": ["nd_05", "nd_06"] },
    "nd_05": { "id": "nd_05", "kind": "field", "type": "core-fields/text", "typeVersion": 1, "key": "name",
      "label": { "tr": "Ad" }, "props": {}, "layout": { "span": 6 }, "logic": { "required": true } },
    "nd_06": { "id": "nd_06", "kind": "field", "type": "core-fields/date", "typeVersion": 1, "key": "birth_date",
      "label": { "tr": "Doğum tarihi" }, "props": { "max": "$today" }, "layout": { "span": 6 } },
    "nd_07": { "id": "nd_07", "kind": "display", "type": "core-display/paragraph", "typeVersion": 1,
      "props": { "text": { "tr": "Başvuru verilerinin işlenmesi hakkında [aydınlatma metni](https://ornek.com/kvkk)." } },
      "layout": { "span": 12 } }
  },
  "variables": [{ "name": "minor_children", "value": "count(filter(children, $item.birth_date > addYears($today, -18)))" }],
  "print": { "paper": "A4", "orientation": "portrait", "marginsMm": { "top": 15, "right": 15, "bottom": 15, "left": 15 }, "showEmpty": false, "showQr": true },
  "submit": { "confirmation": { "kind": "message", "title": { "tr": "Teşekkürler" }, "body": { "tr": "Başvuru no: {{ $submission.number }}" }, "showPdfDownload": true, "showEditLink": false } },
  "plugins": { "core-fields": "^1.0.0", "core-display": "^1.0.0" }
}
```
