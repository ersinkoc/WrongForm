# 05 — İfade dili (WFX)

WFX, form şemasındaki tüm dinamik davranışı (görünürlük, zorunluluk, hesaplama, dallanma, seçenek filtreleme, koşullu doğrulama) tanımlayan küçük, yan etkisiz, deterministik bir ifade dilidir. Uygulama: `packages/engine`. `eval`/`new Function` kullanılmaz; kendi lexer, parser ve yorumlayıcısı vardır.

## 1. Tasarım hedefleri

1. **Deterministik:** Aynı şema + değerler + bağlam → istemci ve sunucuda bit düzeyinde aynı sonuç.
2. **Toplam (total):** Değerlendirme asla exception fırlatmaz; hata `null` + tanılama üretir.
3. **Statik analiz edilebilir:** Her ifadenin bağımlılıkları ve tipi yayın öncesi hesaplanır.
4. **Sınırlı:** Kaynak, derinlik ve adım bütçesi limitli; döngü ve özyineleme yok.
5. **İnsan ve AI dostu:** Excel/JS'e benzeyen okunabilir sözdizimi.

## 2. Gramer (EBNF)

```
expression   = ternary ;
ternary      = or_expr [ "?" expression ":" expression ] ;
or_expr      = and_expr { ( "or" | "||" ) and_expr } ;
and_expr     = not_expr { ( "and" | "&&" ) not_expr } ;
not_expr     = ( "not" | "!" ) not_expr | comparison ;
comparison   = additive [ ( "==" | "!=" | "<" | "<=" | ">" | ">=" | "in" | "not in" ) additive ] ;
additive     = multiplicative { ( "+" | "-" ) multiplicative } ;
multiplicative = unary { ( "*" | "/" | "%" ) unary } ;
unary        = [ "-" ] postfix ;
postfix      = primary { "." identifier | "[" expression "]" } ;
primary      = number | string | "true" | "false" | "null"
             | list_literal | call | reference | "(" expression ")" ;
list_literal = "[" [ expression { "," expression } ] "]" ;
call         = func_name "(" [ expression { "," expression } ] ")" ;
func_name    = identifier { "." identifier } ;        (* 'round', 'tr.isValidTckn', 'tenant.discount' *)
reference    = identifier | context_ref ;
context_ref  = "$" identifier ;                        (* $item, $index, $now ... *)
identifier   = letter { letter | digit | "_" } ;
number       = digit { digit } [ "." digit { digit } ] ;
string       = "'" { char | "\'" } "'" | '"' { char | '\"' } '"' ;
```

Karşılaştırma operatörleri zincirlenemez (`a < b < c` sözdizimi hatası). Yorum satırı yoktur.

Tanımlayıcılar ASCII harfle başlar. `true`, `false`, `null`, `and`, `or`, `not` ve `in` ayrılmış sözcüklerdir. Dizgeler iki tırnak türünden biriyle yazılabilir. Ters eğik çizgi ile iki tırnak, ters eğik çizgi, `n`, `r`, `t`, `b`, `f` ve dört hex haneli `u` kaçışı yazılabilir.

`parseExpression(source)` anlamı taşıyan AST'yi ve hata halinde `Result` içinde tanılamayı döndürür. `parseExpressionWithGroups(source)` aynı AST ile açık parantezde yazılan alt ağaçları döndürür. Bu bilgi görsel düzenleyicinin grup sınırlarını korumasını sağlar. Tanılama aralığı sıfırdan başlayan, bitişi hariç UTF-16 indeksleridir. `printExpression` operatör takma adlarını `and`, `or` ve `not` olarak yazar ve AST'yi koruyacak parantezleri ekler.

`printExpression` sayısal literalleri de normalize eder. Üs gösterimli bir değer ondalık biçime açılır ve işareti korunur: `1e-7` → `0.0000001`, `-1.5e-7` → `-0.00000015`, `-1e21` → `-1000000000000000000000`. Yazılan kaynak yeniden ayrıştırıldığında aynı sayısal değeri vermeli ve işaret kaybolmamalıdır.

## 3. Referanslar ve bağlam

| Referans | Anlam |
| --- | --- |
| `spouse_name` | Form kapsamındaki data key'in **etkin** değeri (§9) |
| `children` | Repeat değeri: `FormValues[]` |
| `children[0].name` | Repeat öğesi alanı |
| `$item.name` | Repeat içinde veya liste fonksiyonu yükleminde mevcut öğe |
| `$index` | Mevcut repeat öğesinin 0 tabanlı sırası |
| `$parent.name` | İç içe repeat'te dış öğe |
| `$var.total` | Form değişkeni (`variables`) |
| `$option.value`, `$option.label` | `optionsFilter` içinde değerlendirilen seçenek |
| `$row.<kolon>` | Dataset `filter` ifadesinde satır |
| `$now` | Oturumun sabit zaman damgası (ISO datetime) |
| `$today` | `$now`'ın form saat dilimindeki tarihi (`YYYY-MM-DD`) |
| `$form.locale`, `$form.id`, `$form.version` | Form bağlamı |
| `$link.params.<ad>` | Erişim linkinin prefill/URL parametreleri (sadece izinli parametreler) |
| `$link.prefill.<ad>` | Erişim linkinin oturuma eklenen güvenilir öndoldurma verisi |
| `$link.url.<ad>` | Erişim linki politikasının oturuma aldığı URL parametreleri |
| `$link.device.browser`, `.os`, `.type`, `.name` | Sunucunun formu açan istekten çıkardığı tarayıcı, işletim sistemi, cihaz türü (`desktop`, `tablet`, `mobile`) ve `Chrome, Windows` biçimindeki adı. Bilinmeyen değer `null` olur |
| `$session.verified.email` | Doğrulanmış e-posta (yoksa `null`) |
| `$session.verified.phone` | Doğrulanmış telefon (yoksa `null`) |
| `$remote.<validatorId>` | Uzak validator sonucu: `{ status, valid, data }` (§10) |
| `$submission.number`, `$submission.status`, `$submission.tags`, `$submission.createdAt` | Sadece gönderim sonrası bağlamda (teşekkür, PDF, workflow) |
| `$submission.ai.classification` | Faz 5 sınıflandırma sonucu (workflow ve PDF bağlamında) |
| `$run.vars.<ad>`, `$step.<stepId>.outcome` | Sadece workflow bağlamında (Faz 6) |
| `$page`, `$pages` | Sadece baskı header/footer bağlamında |

Bir data key tanımlı değilse `expr.unknown_ref` yayın hatasıdır.

Düz data key formun kök kapsamına çözülür. Repeat satırında `$item` aynı kapsamı, `$parent` bir üst repeat kapsamını kullanır. Liste fonksiyonuna verilen kapsamlı argüman `$item` ve `$index` için listenin öğesini kullanır. `$row` ve `$option` yalnız ilgili seçenek filtrelerine açıktır. `$remote.<ad>` uzak sonuç kaynağına bağlanır.

## 4. Tipler

| Tip | Değerler | Not |
| --- | --- | --- |
| `null` | `null` | Boş/eksik |
| `boolean` | `true`, `false` | |
| `number` | IEEE 754 double | `NaN`/`Infinity` üretilmez; üretilirse `null` |
| `string` | UTF-16 string | |
| `date` | `'YYYY-MM-DD'` string | Statik tipte ayrı, çalışma zamanında string |
| `datetime` | ISO string | |
| `money` | `{ amountMinor, currency }` | |
| `list<T>` | dizi | |
| `record` | nesne (repeat öğesi, address, matrix) | |
| `file` | `FileRef` | |
| `unknown` | eklenti tipleri için | Statik denetimde her yere uyar, uyarı üretir |

Her alan tipinin tanımı `exprType` bildirir (ör. `core-fields/multiselect` → `list<string>`). Statik tip denetimi yayın öncesi yapılır (`expr.type`).

Engine listeleri öğe tipiyle, kayıtları isteğe bağlı alan tipleriyle ve birden çok olası sonucu birleşim tipiyle gösterir. `null` boş değeri temsil eder. Somut tip beklenen konumdaki `unknown` uyarı üretir. Değişkenlerin tipleri topolojik sırada çıkarılır. Fonksiyon imzası opsiyonel parametreleri ve tekrar eden son parametreyi bildirebilir. Liste fonksiyonu, kapsamlı argüman indeksini önceki liste argümanının indeksine bağlar.

### 4.1 Null ve tip kuralları

- Aritmetik (`+ - * / %`) sadece `number` ile çalışır; operandlardan biri `null` ise sonuç `null`. `string + string` **yoktur** (`concat` kullanılır).
- Sıfıra bölme `null` üretir ve bir tanılama kaydeder.
- `==`, `!=`: tip + değer eşitliği; listelerde eleman eleman, record'larda anahtar anahtar derin eşitlik. `1 == '1'` → `false`. `null == null` → `true`.
- `<`, `<=`, `>`, `>=`: `number`–`number`, `string`–`string` (kod noktası sırası), `date`–`date`, `datetime`–`datetime`. Biri `null` ise `false`. Farklı tipler `false` + statik tip hatası.
- `in`: `x in list` veya `substring in string`. `not in` tersi.
- Mantıksal operatörler kısa devre yapar; `null` ve `false` yanlış, diğer her şey (0 ve `''` dahil) doğrudur. Bu "truthiness" **sadece** mantıksal operatörlerde ve `if` koşulunda geçerlidir; `visible`, `required` gibi alanlarda sonuç `true` değilse `false` kabul edilir.
- Üçlü koşul `if` ile aynı doğruluk kurallarını kullanır. Mantıksal operatörlerin sonucu boolean'dır. Dizi indeksi negatif olmayan tamsayıdır. Kayıt özelliği yalnız kaydın kendi anahtarlarından okunur. Eksik değer `null` olur.
- Analizde iki işlenen de `datetime` olarak biliniyorsa sıralama UTC zamanına göre yapılır. Diğer dizgeler Unicode kod noktası sırasını kullanır.

## 5. Operatör önceliği (yüksekten düşüğe)

1. `.` `[]` (üye erişimi)
2. tekli `-`
3. `*` `/` `%`
4. `+` `-`
5. `==` `!=` `<` `<=` `>` `>=` `in` `not in`
6. `not` `!`
7. `and` `&&`
8. `or` `||`
9. `? :`

## 6. Standart fonksiyonlar

Uygulama `packages/engine/src/stdlib/`; kayıt `plugins/core-functions` üzerinden (dogfooding). "Tembel" (lazy) argümanlar `$item` bağlamında her öğe için ayrı değerlendirilir.

`core-functions`, SDK'nın `standardFunctions` kataloğundaki her tanımı sunucu ve runtime `functions` registry'lerine aynı WFX adıyla kaydeder. Örneğin `upper` ve `sum` ön eksiz çağrılır.

Standart Docker kurulumu bu paketi kurulum kilidinden yükler. Yeni kuruluşta hazır çekirdek paket varsayılan olarak etkinleştirilir. Demo seed, demo kuruluşunda eksik varsayılan tercihi oluşturabilir. Bkz. [ADR 0180](../adr/0180-standard-form-functions-on-install.md).

| Fonksiyon | İmza | Not |
| --- | --- | --- |
| `if` | `(cond, a, b) → T` | `a`, `b` tembel |
| `coalesce` | `(...xs) → T` | İlk `null` olmayan |
| `isEmpty` | `(x) → boolean` | `null`, `''`, `[]`, `{}`, boş adres |
| `isFilled` | `(x) → boolean` | `not isEmpty(x)` |
| `abs`, `floor`, `ceil` | `(number) → number` | |
| `round` | `(x, decimals = 0) → number` | Yarım değerler sıfırdan uzağa; üs kaydırma ile kayan nokta hatasız |
| `min`, `max` | `(...numbers \| list<number>) → number` | `null`'lar yok sayılır |
| `clamp` | `(x, lo, hi) → number` | |
| `sum`, `avg` | `(list, expr?) → number` | `expr` tembel: `sum(items, $item.qty * $item.price)` |
| `count` | `(list, pred?) → number` | `pred` tembel |
| `filter` | `(list, pred) → list` | |
| `map` | `(list, expr) → list` | |
| `any`, `all` | `(list, pred) → boolean` | |
| `pluck` | `(list<record>, key: string) → list` | |
| `includes` | `(list, x) → boolean` | |
| `unique`, `first`, `last` | `(list) → …` | |
| `at` | `(list, index) → T` | Negatif indeks sondan |
| `len` | `(string \| list) → number` | |
| `lower`, `upper`, `trim` | `(string) → string` | `lower`/`upper` form diline duyarlı (Türkçe İ/ı) |
| `concat` | `(...strings) → string` | `null` → `''` |
| `contains`, `startsWith`, `endsWith` | `(string, string) → boolean` | |
| `substring` | `(s, start, length?) → string` | |
| `replace` | `(s, find, replacement) → string` | Literal, regex değil |
| `padStart` | `(s, length, char) → string` | |
| `matches` | `(s, pattern: string literal) → boolean` | §7 |
| `formatNumber` | `(x, decimals) → string` | `$form.locale`'e göre |
| `date` | `(string) → date` | Geçersizse `null` |
| `addDays`, `addMonths`, `addYears` | `(date, n) → date` | Ay sonu taşmasında ayın son günü |
| `diffDays`, `diffMonths`, `diffYears` | `(a: date, b: date) → number` | `a - b` yönünde. `diffYears($today, birth_date)` = yaş |
| `year`, `month`, `day`, `weekday` | `(date) → number` | `weekday`: 1=Pazartesi … 7=Pazar |
| `isWeekend` | `(date) → boolean` | |
| `money` | `(amount: number, currency) → money` | |
| `amount` | `(money) → number` | Ana birim |
| `label` | `(fieldRef) → string` | Seçili seçeneğin mevcut dildeki etiketi; çoklu seçimde virgülle birleşik |
| `fileCount` | `(file \| list<file>) → number` | |
| `totalSizeMb` | `(list<file>) → number` | |

Eklenti fonksiyonları ad alanıyla çağrılır: `tr.isValidTckn(tckn)` (`locale-tr` eklentisinin `functions` önek bildirimi `tr`). Tenant script fonksiyonları `tenant.<ad>`.

Sunucu kaydı, manifestteki `functionsNamespace` önekiyle çağrı adını oluşturur. Önek verilmezse eklenti kimliğindeki tireler alt çizgiye çevrilir. Çekirdek `core-functions` katkıları standart yalın adları kullanır. Aynı tenant'ta çakışan çağrı adları çözümlenemeyen fonksiyon olarak ele alınır. Dönüş tipini hesaplayan callback hata verirse ilgili ifadede `expr.type` üretilir.

Listedeki seçim koşulları yalnız `true` değerini kabul eder. Liste fonksiyonları ilk 1.000 öğeyi işler ve giriş aşıldığında `expr.list_limit` tanılaması ekler. Sayısal toplamlarda null öğeler yok sayılır. Boş toplam `0`, boş ortalama `null` olur. Belirtilen özel durumlar dışında, null veya geçersiz girdi `null` döndürür.

Takvim fonksiyonları saat diliminden bağımsız `0000-01-01` … `9999-12-31` aralığında çalışır. Ay veya yıl toplama hedef ayın son gününde kırpılır. Ay ve yıl farkı bu kurala göre tamamlanmış dönem sayısıdır. `round` işaretin mutlak değeri üzerinde üs kaydırarak yarımları sıfırdan uzağa yuvarlar.

Metin indeksleri UTF-16 birimleridir. `replace` ilk literal eşleşmeyi değiştirir. `padStart` en fazla 10.000 birime kadar doldurur. `formatNumber` 0–20 kesir hanesi alır. Uluslararası biçimlemede form dili yoksa İngilizce kullanılır. `money` üç ASCII harfli para kodunu büyük harfe çevirir ve para biriminin alt birim hassasiyetini uygular. Sonucun alt birim değeri güvenli tamsayı aralığında olmalıdır. `fileCount(null)` ve `totalSizeMb(null)` sıfır döndürür. Dosya boyutları 1.048.576 bayt üzerinden çevrilir.

### 6.1 Fonksiyon sözleşmesi (eklentiler için)

```ts
interface ExprFunctionDef {
  name: string                           // önek hariç: 'isValidTckn'
  signature: ExprFunctionSignature
  lazy?: readonly number[]               // tembel argüman indeksleri
  lazyRest?: number                       // bu indeksten itibaren tüm argümanlar tembel
  impl: (args: readonly ExprValue[], ctx: ExprCallContext) => ExprValue
}
```

`ctx.evaluate(index, { item, index })` gerekli argümanı mevcut çağrının kapsamı içinde işler. Tembel argümanların `args` yuvası değerlendirilene kadar `null` taşır. `ctx.locale` ve tanılama iletimi çağıranın sağladığı bağlamdan gelir.

`label`, seçenek kaynağına ve alanın etkin değerine erişmek için çağıranın `ctx.label(argument)` çözücüsünü kullanır. Çözücü mevcut dile göre etiketi, çoklu seçimde virgülle ayrılmış etiketleri döndürür.

`impl` saf ve senkron olmalıdır: global durum, `Date`, `Math.random`, ağ, I/O yasaktır. Plugin test kit, aynı girdiyle iki çağrının aynı çıktıyı verdiğini ve `globalThis`'e dokunulmadığını doğrular. Hata fırlatan `impl`, engine tarafından yakalanır ve `null` + `expr.fn_error` tanılamasına çevrilir.

## 7. Düzenli ifadeler

- `matches` ikinci argümanı **literal string** olmak zorundadır (çalışma zamanında üretilen desen yasak).
- Yayın öncesi desen denetimi: en fazla 200 karakter; iç içe niceleyici yok (`(a+)+`, `(a*)*` gibi yıldız yüksekliği > 1 yasak); geri referans yok; lookbehind yok. Geçmeyen desen `expr.regex_unsafe` hatasıdır.
- `checkRegexSafety`, bu kontrollerden sonra deseni ECMAScript Unicode (`u`) grameriyle doğrular ve desen üzerinde eşleştirme çalıştırmaz. Çalışma zamanı ayrıca eşleştirmenin iş yükünü sınırlar. Bir desenin yayın denetiminden geçmesi, geri izlemeli bir çalıştırıcı için süre garantisi vermez.
- `matches` uygulandığı string en fazla 10.000 karakterdir; uzunsa `false`.
- Eşleştirici her desen düğümü ve metin konumu için erişilebilir konumları belleğe alır. Bütçe tek çağrı için 200.000 adımdır. Sınırda `false` ve `expr.regex_budget` döner. Geçersiz çalışma zamanı deseni `false` ve `expr.regex_unsafe` döndürür.
- Aynı kural validator'larda (`core-validators/pattern`) da geçerlidir.

## 8. Limitler

| Limit | Değer | Aşılırsa |
| --- | --- | --- |
| İfade kaynak uzunluğu | 2.000 karakter | `expr.too_long` (yayın hatası) |
| AST ve ayrıştırma iç içe geçme derinliği | 32 | `expr.too_deep` |
| Tek tam değerlendirmede adım bütçesi | 200.000 AST düğüm ziyareti | Değerlendirme durur, kalan hücreler `null`, `engine.budget_exceeded` |
| Liste fonksiyonu girdisi | 1.000 eleman | İlk 1.000 işlenir, tanılama |
| Repeat iç içe derinliği | 3 | Yayın hatası |

Hücreler aynı `EvaluationBudget` nesnesini kullanabilir. AST ziyaretlerinin yanında yapısal karşılaştırmalar ve düzenli ifade çalışmasının adımları bütçeden düşer. Bütçe tükendiğinde ilgili ifade sonucu `null` olur.

## 9. Değerlendirme semantiği

### 9.1 Hücreler

Engine, şemayı **hücrelere** ayırır. Her hücre bir ifade ve bir sonuç taşır:

- Node başına: `visible`, `enabled`, `required`, `readonly`, `value` (hesaplanan), `default`, `options` (filtrelenmiş seçenekler), her validation'ın `when` ve ifade parametreleri.
- Sayfa başına: `visible`. (Gezinme kuralları istek anında değerlendirilir, hücre değildir.)
- Form değişkenleri: `$var.<ad>`.
- Repeat içindeki node'ların hücreleri her öğe için ayrı örneklenir; hücre adresi `nd_05@children.2` biçimindedir.

`Text` interpolasyonları hücre değildir; render anında mevcut duruma göre değerlendirilir. Eklentinin `textTemplates` olarak bildirdiği metin prop'ları da düğüm kapsamıyla statik denetimden geçer.

Değer yolu data key ve sıfır tabanlı repeat indeksinden oluşur. Section değer yoluna girmez. Hücre adresi, şablon hücre kimliğine varsa satır yolunu `@` işaretinden sonra ekler. Örneğin `nd_05.value@children.2`. `getState()` her çağrıda saklanan değerlerin ve etkin hücrelerin bir anlık görüntüsünü verir.

Yeni satırların örneklenmesi de değerlendirme bütçesinden düşer. Bu sırada her satırın şablon hücreleri için yer ayrılır.

### 9.2 Etkin değer ve görünürlük

- **Etkin görünürlük** = node'un `visible` sonucu ∧ tüm atalarının (container, repeat öğesi, sayfa) etkin görünürlüğü.
- **Etkin değer** = node etkin görünür ve etkin `enabled` ise saklanan değer; değilse `null`. İfadeler her zaman etkin değeri görür. Böylece gizlenen bir alan, kendisine bağlı her şeyi de otomatik "boş" yapar.
- Saklanan değer gizlenince silinmez (kullanıcı koşulu geri alırsa değeri geri gelir); gönderimde atılır.
- Hesaplanan (`value` ifadeli) alanların saklanan değeri her değerlendirmede ifadeden yazılır; kullanıcı düzenleyemez.
- Bir düzenleme, alanın o anda göstermediği iç üyeleri her derinlikte korur. Gizli üye kalmayan bir alan temizlenince değeri `null` olur.
- `default` sadece alan ilk kez örneklendiğinde ve saklanan değer `undefined` iken uygulanır.
- Alan tipi katkıları düzenleme sırasında normalizasyon sağlayabilir. Hesaplanan veya readonly alanlar `setValue` ile yazılamaz. Dinamik repeat sayısı alt ve üst sınırlar arasında bir tamsayıya indirilir. Daralan satırların verisi taslakta kalır. Etkin hücreler satır geri geldiğinde örneklenir ve bir kez uygulanmış varsayılanlar korunur.

### 9.3 Bağımlılık grafiği

- Statik analiz her ifadeden referansları çıkarır: data key'ler, `$var`, `$item.<key>` (repeat kapsamında), `$remote.<id>`.
- Kenar kuralları: bir hücre, referans verdiği her key'in **değer** hücresine ve o key'in **etkin görünürlük ve enabled** hücrelerine bağımlıdır (etkin değer bunlara bağlı olduğu için).
- Döngü (`A.visible` → `B` değeri, `B.visible` → `A` değeri) `expr.cycle` yayın hatasıdır; hata mesajı döngüdeki hücreleri sırayla listeler.
- Topolojik sıra yayın öncesi hesaplanır ve `FormAnalysis` içinde önbelleğe alınır.
- Grafikte önce bağımlılık, sonra onu kullanan hücre gelir. Bağımlılık listeleri sabit giriş sırasıyla çözülür. Artımlı değerlendirme için ters kenarlar da elde edilir. Döngü tanılaması başlangıç hücresini son öğede tekrarlayarak kapalı yolu gösterir.
- Hücre kimliği `<nodeId|pageId>.<özellik>` veya `$var.<ad>` biçimindedir. Alanın etkin değeri görünürlük ve enabled hücrelerini kullanır. Node durumları kapsayıcıdan, tekrar öğeleri varsa `count` hücresinden, repeat değeri ise o satırın alanlarından etkilenir. `default` etkin değerin bağımlılığıdır.
- Gezinme, teşekkür ve metin interpolasyonu ifadeleri yerinde değerlendirilir. Analiz kaynaklarını ve tiplerini hücrelerin dışında saklar. Erişim uyarısı ancak görünürlük ve sıralı dallanma kuralları bir sayfaya olası bir yol bırakmadığında üretilir.

### 9.4 Artımlı değerlendirme

`setValue(path, v)`:
1. Saklanan değeri yaz (tipin `normalize` fonksiyonundan geçirerek).
2. Kirli küme = bu key'e geçişli bağımlı hücreler.
3. Kirli hücreleri topolojik sırada yeniden hesapla. Her hücre, etkin sonucu değiştiğinde doğrudan bağımlılarını kirli işaretler. Birden çok değişmiş girdisi olan hücre sırada bir kez çalışır.
4. Repeat `count` hücresi değiştiyse öğe sayısını ayarla, yeni öğelerin hücrelerini örnekle.
5. Abonelere değişen hücre adreslerini bildir.

Boş bir düzenleme abone bildirimi üretmez. Değişiklik kümesi, değişmiş veya kaldırılmış hücre ve node adreslerini ve saklanan değer yollarını taşır. Bir repeat ekleme/silme işlemi indeksleri değiştirdiğinde kapsam hücreleri yeniden örneklenir.

`engine.explain(address)` bir etkin hücrenin kayıtlı sonucunu, doğrudan bağımlılıklarını ve uygun WFX kaynağının güncel alt ifade izini döndürür. Bkz. [ADR 0240](../adr/0240-explain-form-cell.md).

### 9.5 Doğrulama

Bir alan şu koşullarda doğrulanır: etkin görünür ∧ etkin enabled ∧ (gönderim doğrulamasında) bulunduğu sayfa ziyaret edilmiş.

Doğrulayıcı bir ifade parametresinin tipini bildirirse analiz aynı kapsamda beklenen tipi denetler. Parametrenin çalıştırma anındaki değeri doğrulayıcının Vld şemasına tabidir. Bkz. [ADR 0236](../adr/0236-validation-parameters-from-answers.md).

Sıra: (1) `required` → `isEmpty` ise `core.required` hatası ve diğer kontroller atlanır; (2) boş değilse tipin `valueSchema`'sı (vld); (3) tipin `validate` fonksiyonu; (4) `validations` listesi sırayla (`when` true olanlar); (5) `$remote` sonuçları (`invalid` ise hata, `pending` ise gönderimde bekletir).

Sunucu gönderimi, yukarıdaki sıra geçildikten sonra tipin boş saydığı değerleri de denetler. Örneğin onay kutusuna gelen bir metin boş sayılır, ama başka ifadeler onu dolu okur. Böyle bir değer `valueSchema`'ya uymuyorsa `core.value_invalid` hatası oluşur. `null`, boşluktan oluşan metin ve yapısal tiplerin boş nesne veya listeleri geçerlidir. Bkz. [ADR 1693](../adr/1693-check-wrong-typed-empty-answers-on-the-server.md).

Hata: `{ path: (string|number)[], code: string, message: Text | i18nKey, params?: Record<string, unknown> }`.

### 9.6 Gönderim toplama

`collectSubmission()`:
1. Tam değerlendirme + tam doğrulama.
2. Sadece etkin görünür, etkin enabled ve ulaşılmış alanların değerleri; repeat'lerde sadece görünür öğeler.
3. Hesaplanan alanlar dahil, display node'ları hariç.
4. Hata varsa `Err(issues)`, yoksa `Ok(values)`.

Sunucu bu fonksiyonu istemciden gelen ham değerler ve oturumun `now_anchor`'ı ile **yeniden** çalıştırır; istemcinin gönderdiği "gizli/görünür" bilgisine güvenmez. Sunucu kurulumdaki sabit yayın katkılarını ve oturumun kilitli değerlerini kullanır. Bkz. [ADR 0362](../adr/0362-authoritative-form-projection.md).

`createFormEngine` varsayılan olarak ziyaret geçmişini tutar. Etkileşimli gönderim, geçerli dalın ziyaret edilmemiş sayfalarını bildirir. Sunucunun `mode: 'submission'` seçeneği ilk görünür sayfadan başlayarak güncel değerlerle rotayı yeniden oynatır. Yalnız bu rotanın sayfaları doğrulanır ve gönderilir. Açık gezinme hedefi gizliyse o hedeften başlayan ilk görünür sayfa kullanılır. Gezinme çevrimi gönderimi engeller. Taslak açılırken motor varsa başlangıç sayfasına görünür ve erişilebilir rota üzerinden ilerler. Geçersiz veya erişilemeyen kayıtlı sayfada ilk görünür sayfayı korur.

`interpolate` form dilindeki parçaları metne dönüştürür. `null` boş metin, dizi ve kayıt JSON metnidir. Baskı ve teşekkür bağlamı dışarıdan verilebilir.

## 10. Uzak validator'lar

Mantık grafiği için analiz, yapısal denetim geçerse ifade sorunlarıyla beraber hücre bağımlılıklarını döndürebilir. Doldurma ve yayın katı analizi kullanır. Bkz. [ADR 0256](../adr/0256-builder-logic-graph.md).

- Sunucu tarafında eklentilerce kaydedilir (`ctx.remoteValidators.register`), ör. `locale-tr/mernis`.
- Node'a `validations: [{ id: 'locale-tr/mernis', params: { tckn: { "$expr": "tckn" }, birthYear: { "$expr": "year(birth_date)" } } }]` ile bağlanır.
- İstemci, parametre değerleri değiştiğinde (300 ms debounce) `POST /api/public/v1/sessions/:id/remote-validate` çağırır; sonuç `$remote.<id>` olarak duruma yazılır: `{ status: 'pending' | 'done' | 'error', valid: boolean | null, data: record | null }`. Bkz. [ADR 0330](../adr/0330-runtime-remote-validation.md).
- Engine `$remote` değerini sadece **okur**; ifadelerde kullanılabilir (`$remote.mernis.valid == true`).
- Uzak doğrulama rotası istenen yol ve kuralı oturumun yayınına bağlar. Yayımlanan sabitler korunur ve tarayıcıdaki geçici sonuç gönderim kanıtı sayılmaz. Bkz. [ADR 0328](../adr/0328-respondent-remote-validator-api.md).
- Gönderimde motor, güncel rotası üzerindeki ilk dolu, görünür ve etkin alanın bekleyen katkı isteğini seçer. Aynı alanın seçenek kaynağı kuraldan önce karşılanır. Sunucu sonucu uygular ve motor rotasını tekrar hesaplar. Tamamlanmış, parametreleri ve değeri hâlâ eşleşen doğrulama yeniden istenmez. Bkz. [ADR 0363](../adr/0363-submit-contribution-replay.md).
- Sunucu toplamda en çok 15 saniye bekler ve 128 katkı adımı çalıştırır. Uzak doğrulayıcının tamamlanmış sonucu yalnız aynı sunucu doğrulama denemesi, doğrulayıcı ve çözülmüş parametreler için tekrar kullanılabilir. Doldurma arayüzünün danışma çağrıları gönderim doğrulamasına sonuç taşımaz. Geçersiz katkı parametresi ilgili alan yolunda hata verir. Bkz. [ADR 1272](../adr/1272-scope-remote-validation-results-to-submission-attempt.md).

`getRemoteRequest` alanın etkin değerini ve çözülmüş parametreleri verir. Asenkron çağıran, aynı isteği `setRemote` ile geri verir. Uyuşmayan sonuç uygulanmaz. Değer veya parametre değişince önceki sonuç temizlenir. `$remote` en yakın satırda geçerli sonuçları kısa validator adıyla sunar. Aynı satırda bir ad birden çok alanda kullanılıyorsa alan kendi sonucunu görür. Diğer ifadelerde belirsiz kısa ad `null` olur. Aktif bir uzak kuralın sonucu bekliyorsa veya başarısızsa gönderim hata döndürür. Yayımlanan özel doğrulama mesajı geçersiz sonuca uygulanır. Bekleme ve bağlantı hatası ortak durum mesajlarını kullanır.

Kısa validator adları ifade bağlamına kayıtların kendi veri özellikleri olarak aktarılır. Adlar nesne kalıtımına başvurmadan işlenir. [ADR 1578](../adr/1578-keep-remote-validator-names-in-data-maps.md)

## 11. Engine API

```ts
// packages/engine/src/index.ts
export function parse(src: string): Result<Ast, ExprIssue[]>
export function analyzeForm(schema: FormSchema, registry: EngineRegistry): Result<FormAnalysis, SchemaIssue[]>
export function createFormEngine(input: {
  schema: FormSchema
  analysis: FormAnalysis
  registry: EngineRegistry               // alan tipleri (valueSchema, validate, normalize, exprType) + fonksiyonlar
  context: { now: string; timezone: string; locale: string; link?: LinkContext; session?: SessionContext }
  initialValues?: FormValues
  mode?: 'interactive' | 'submission'
  remote?: RemoteState
}): FormEngine

interface FormEngine {
  getState(): FormState
  setValue(path: ValuePath, value: unknown): ChangeSet
  addRepeatItem(path: ValuePath, at?: number): ChangeSet
  removeRepeatItem(path: ValuePath, index: number): ChangeSet
  setRemote(validatorId: string, path: ValuePath, result: RemoteResult, request?: RemoteRequest): ChangeSet
  getRemoteRequest(validatorId: string, path: ValuePath): RemoteRequest | undefined
  getOptionsRequest(path: ValuePath): OptionsRequest | undefined
  setOptions(path: ValuePath, supply: OptionsSupply): ChangeSet
  enterPage(pageId: PageId): void
  nextPage(): PageId | '$submit'
  previousPage(): PageId | null
  validate(scope: 'all' | { page: PageId } | { path: ValuePath }): Issue[]
  collectSubmission(): Result<FormValues, Issue[]>
  interpolate(text: Text, scope?: ValuePath): string
  subscribe(listener: (changes: ChangeSet) => void): () => void
}

interface FormState {
  values: ExprRecord                     // taslakta saklanan JSON değerleri
  cells: Map<CellAddress, CellResult>
  nodes: Map<NodeInstanceId, NodeState>  // 'nd_05' veya 'nd_05@children.2'
  pages: Map<PageId, { visible: boolean; visited: boolean }>
  vars: Record<string, ExprValue>
  remote: RemoteState
  diagnostics: Diagnostic[]
}

interface NodeState {
  visible: boolean; enabled: boolean; required: boolean; readonly: boolean
  value: unknown; options?: Option[]; issues: Issue[]
}
```

Sunucu gönderimini başlatan `@wrongform/engine/submission` girişi, `createSubmissionFormEngine` üzerinden aynı motoru gönderim modunda açar ve `getPendingSubmissionContribution()` işlevini ekler. `evaluateInline(path)` yayında derlenmiş gönderim kuralını veya yönlendirme ifadesini değerlendirir. Tarayıcı ana girişi ağ isteği seçimini taşımaz.

Engine'in tarayıcı paketi < 25 KB gzip olmalıdır. `pnpm verify` ve CI, `pnpm size:engine` ile küçültülmüş ESM'i ölçer. Derleme, aynı dış modülden gelen `import` satırlarını birleştirir ve sonucu bir kez daha küçültür. Standart kütüphane bu pakete dahildir. Paylaşılan schema ve vld modülleri ile alan tipi eklentileri ayrı yüklenir.

## 12. Kuruluş fonksiyonu bağdaştırıcısı (Faz 7)

`tenant.<ad>(...)` fonksiyonunun ilk betik argümanı WFX argümanlarının JSON dizisidir. İkinci argüman doğrulanmış `locale` ve saf yardımcıları taşır. Dönen JSON ifade değeri olarak yorumlanır. Kaynak çalıştırılamazsa ifade `null` ve genel betik tanısı döndürür. Her çağrı motor bütçesinden 1.000 adım, QuickJS kesme yoklaması 100 adım kullanır. Betiğin 50 ms sınırı ayrıca uygulanır. Bkz. [ADR 0902](../adr/0902-tenant-expression-functions.md).
