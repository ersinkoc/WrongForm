# 02 — Konvansiyonlar

## 1. TypeScript

- Node.js: aktif LTS (≥ 24). Paket yöneticisi: pnpm workspaces + Turborepo.
- `tsconfig` temel ayarlar (`tooling/tsconfig/base.json`): `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `verbatimModuleSyntax`, `module: "NodeNext"` (sunucu), `"Bundler"` (istemci), `target: "ES2023"`.
- Sadece ESM. Her paketin `package.json`'unda `"type": "module"` ve `exports` haritası.
- `any` yasak; `unknown` + vld ile daraltma. `as` cast'i sadece testlerde ve tip daraltması kanıtlanmış yerlerde, yanında yorumla.
- Public API'ler `index.ts` üzerinden; derin import (`@wrongform/engine/src/...`) yasak.
- Build: kütüphaneler için `tsup` (ESM + d.ts), uygulamalar için Vite.
- Tip denetiminde TypeScript 7 kullanılır. TypeScript'in klasik JavaScript derleyici API'sine ihtiyaç duyan ESLint, CodeGuardian ve tsup için TypeScript 6 ayrı bir geliştirme bağımlılığı olarak tutulur (ADR 0001).

## 2. İsimlendirme

| Öğe | Kural | Örnek |
| --- | --- | --- |
| Dosya | kebab-case | `dependency-graph.ts` |
| Tip / arayüz | PascalCase | `FormSchema`, `NodeId` |
| Fonksiyon / değişken | camelCase | `evaluateForm` |
| Sabit | UPPER_SNAKE | `MAX_EXPR_DEPTH` |
| DB tablo / kolon | snake_case, tablo çoğul | `form_versions.published_at` |
| Event | `domain.entity.action` geçmiş zaman | `submission.created` |
| Hook | `domain.beforeAction` veya `domain.thing` (filter) | `submission.beforeSave` |
| İş (job) | `owner.name` | `core.outbox.dispatch` |
| Eklenti id | kebab-case, `[a-z][a-z0-9-]{1,39}` | `locale-tr` |
| Eklenti contribution id | `<pluginId>/<ad>` | `locale-tr/tckn` |
| Yetki | `resource:action` | `forms:publish` |

## 3. Kimlikler

- Format: `<önek>_<ulid>`; ULID zamana göre sıralanabilir, 26 karakter Crockford base32. Üretici `packages/schema/src/ids.ts` içindedir ve `crypto.getRandomValues` kullanır. Kernel aynı üreticiyi `packages/kernel/src/ids.ts` üzerinden sunar.
- Önekler:

| Önek | Varlık | Önek | Varlık |
| --- | --- | --- | --- |
| `tnt` | tenant | `frm` | form |
| `usr` | user | `fv` | form version |
| `mem` | membership | `nd` | schema node |
| `rol` | role | `pg` | schema page |
| `ws` | workspace | `blk` | block |
| `key` | API key | `lnk` | access link |
| `ses` | admin session | `rs` | respondent session |
| `sub` | submission | `rdf` | respondent draft |
| `fil` | file | `upl` | upload |
| `doc` | document | `dt` | document template |
| `dbt` | document batch | | |
| `wf` | workflow | `wfr` | workflow run |
| `tsk` | workflow task | `evt` | event |
| `whk` | webhook | `dlv` | webhook delivery |
| `dom` | Özel alan adı | `thm` | Tema |
| `aij` | AI job | `exp` | export |
| `ds` | dataset | `cmt` | comment |
| `aud` | audit entry | `gdr` | GDPR request |

- Data key (`spouse_name`): `^[a-z][a-z0-9_]{0,63}$`, form içinde tekil (repeat içindeki anahtarlar repeat kapsamında tekil).

## 4. Hata modeli

- Sunucu iç hatası: `WfError` sınıfı (`packages/kernel/src/errors.ts`):

```ts
class WfError extends Error {
  constructor(
    public code: ErrorCode,          // 'forms.not_found', 'auth.forbidden', 'validation.failed' ...
    message: string,
    public details?: Record<string, unknown>,
    public cause?: unknown,
  )
}
```

- HTTP yanıtı RFC 9457 Problem Details:

```json
{
  "type": "https://wrongform.dev/errors/validation.failed",
  "title": "Validation failed",
  "status": 422,
  "code": "validation.failed",
  "detail": "2 alan geçersiz",
  "requestId": "req_01J...",
  "issues": [{ "path": ["applicant", "tckn"], "code": "locale-tr/tckn.checksum", "message": "Geçersiz T.C. kimlik numarası" }]
}
```

- Kod → HTTP: `http.invalid_json` 400, `*.not_found` 404, `auth.unauthenticated` 401, `auth.forbidden` 403, `http.unsupported_media_type` 415, `validation.*` 422, `conflict.*` 409, `rate_limited` 429, `quota.*` 402, `plugin.*` 500/503, diğer 500.
- `auth.invalid_credentials` 401, `auth.csrf_invalid` 403 ve `plugin.unavailable` 503 döner. 5xx yanıtları genel açıklama taşır. Yanıta neden zinciri ve iç hata detayları eklenmez. Doğrulama sorunları yalnız yanıtın belgelenmiş alanlarını içerir.
- `engine` ve `schema` exception fırlatmaz; `Result<T, Issue[]>` döner (`@oxog/vld`'nin `Ok`/`Err` tipleri).
- Hata mesajları kullanıcıya gidiyorsa i18n anahtarıyla üretilir (`§6`).

## 5. Zaman, para, sayı

- DB'de zaman: `timestamptz`, UTC. API'de ISO 8601 (`2026-11-30T10:00:00Z`).
- Sadece tarih: `'YYYY-MM-DD'` string; asla `Date` nesnesine çevrilip saklanmaz (saat dilimi kayması).
- Tarih hesapları: `@oxog/kairos` (sunucu ve admin). Engine içinde tarih fonksiyonları kendi saf implementasyonuyla, sadece `YYYY-MM-DD` ve ISO string'ler üzerinde çalışır.
- Para: `{ amountMinor: number (integer), currency: 'TRY' }`. Hesaplanan alanlarda kayan nokta hatası için `round(x, 2)` zorunlu uyarısı builder linter'ında.

## 6. i18n

- Kütüphane: `@oxog/i18n` + `@oxog/i18n-react`. ICU MessageFormat, genel parametre adlarıyla dile özgü çoğul, sayısal eşleşme ve iç içe `select` mesajlarını destekler. Yedek mesajın dil kuralları kullanılır. Yönetim arayüzü kurtarma kodu sayısını bu biçimde gösterir. Bkz. [ADR 0004](../adr/0004-icu-mesajlari.md).
- Anahtar: `<alan>.<bölüm>.<anlam>`, ör. `builder.inspector.required`. Eklentiler kendi ad alanlarını kullanır: `locale-tr.tckn.invalid`.
- Admin arayüzü mesajları `apps/admin/locales/<locale>.json`, ortak form kontrolleri ve temel motor doğrulama mesajları `packages/renderer/src/form-messages.ts` dosyasındadır. Eklentiler `ctx.locales.registerMessages(locale, messages)`.
- Form içeriği (etiketler, seçenekler) i18n'i şemanın kendisindedir (`04-form-schema.md §8`), uygulama mesajlarından ayrıdır.
- Takvim ve seçim özeti, `Intl` tarafından tanınmayan özel dil etiketlerinde İngilizce biçimlendirme kullanır. Form metinleri kendi etiketinden çözülür. Bkz. [ADR 0193](../adr/0193-date-picker.md).
- vld hata mesajları `setLocale()` ile formun diline ayarlanır; eklenti validator'ları kendi i18n anahtarlarını döner.
- RTL: `dir` HTML kökünde ayarlanır; CSS mantıksal özellikler (`margin-inline-start`) zorunlu, `left/right` yasak.

## 7. React ve stil

- React (son kararlı sürüm), fonksiyon bileşenleri, hooks. Sunucu tarafı render yok (runtime ilk HTML'i sunucu üretir ama hidrate etmez; SPA olarak açılır).
- UI primitive'leri: Radix UI. Doğrudan Radix kullanımı sadece `packages/ui` içinde; uygulamalar ve eklentiler `@wrongform/ui` bileşenlerini kullanır. Yönetim belgesinin CSP nonce’u, Radix’in seçim listesi ve açılır katmanlarında ürettiği stil elemanlarına aktarılır. Bkz. [ADR 0287](../adr/0287-radix-styles-csp.md).
- Stil: CSS Modules ve tasarım token'ları (CSS değişkenleri, `packages/ui/src/tokens.css`). Yönetim uygulaması yerleşim yardımcılarını Tailwind CSS ile derler. Radix bileşenleri `@wrongform/ui` üzerinden gelir. Tenant teması token'ları ezer. Sınıf birleştirme: `@oxog/classix`. Runtime CSS-in-JS yok.
- Uygulama `@wrongform/ui/tokens.css` stil girişini yükler. `themeAttributes(options)` seçilen `light`, `dark` veya sistem renk modunu ve doğrulanmış tenant token'larını temanın kök öğesine bağlar. Renk değerleri üç veya altı basamaklı hex'tir. Font, temel boyut, radius ve yoğunluk sabit seçeneklerden gelir. Kök öğe yönü uygulama tarafından `dir` ile verilir.
- UI bileşenleri için `@wrongform/ui/styles.css` yüklenir. Temel form kontrolleri yerel HTML semantiğini korur. `Field`, render fonksiyonuna kontrol kimliği, zorunluluk ve açıklama/hata ARIA bağlantılarını verir. `IconButton` görünür metin yerine erişilebilir bir `label` alır.
- `Select` tetikleyiciye `triggerProps` ile `Field` değerlerini alır. `Select` ve `RadioGroup` benzersiz ve boş olmayan `value` içeren bir seçenek listesi alır. `Slider`, her `SliderThumb` için erişilebilir bir `label` alır. `DirectionProvider` Radix klavye yönünü alt ağaçta ayarlar. `Select` açılır listesi varsayılan olarak tema kapsamında kalır ve gerekirse temalı bir `portalContainer` alır.
- `Combobox` aynı seçenek biçimini kullanır ve arama sırasında odağı metin girdisinde tutar. Ok tuşları etkin seçeneği belirler. Enter ya da fare seçimi değeri yazar. Escape ve odak kaybı aramayı kapatır. HTML forma yalnız onaylanan seçenek değeri eklenir. Uygulama açılır liste etiketini ve sonuç bulunamadığında gösterilen metni yerelleştirir.
- `Dialog`, `AlertDialog`, `Popover` ve `Tooltip` bileşik Radix API'leri sunar. Açılır içerik tenant kapsamını korur. `Content` için bir `portalContainer` verildiğinde hedef aynı tema kapsamındaki bir öğedir. Dialog ve AlertDialog erişilebilir `Title` ve `Description` kullanır. Tooltip gecikmesi uygulama kökündeki `Tooltip.Provider` ile ayarlanır. Escape iç içe açılır katmanları üstten başlayarak kapatır.
- `DropdownMenu` ve `ContextMenu` menü eylemleri, seçilen öğeler ve alt menüler için Radix parçalarını kullanır. `Tabs` ve `Accordion` yönü `DirectionProvider` ile alır ve panel bağlantılarını Radix üzerinden kurar. Menü `Content` isteğe bağlı temalı portal kapsayıcısı kabul eder.
- `Toast.Viewport`, `Toast.Provider` ile aynı tema kapsamında bulunur. Bildirim eylemleri ekran okuyucu için `altText` alır. SVG ikonlar `@wrongform/ui/icons` ve ana girişten ayrı isimlerle alınabilir. `title` verildiğinde ikon erişilebilir görsel adı taşır. Yönlü ikonlar `DirectionProvider` ile yön alır.
- `Table` yerel tablo, kolon başlığı ve satır başlığı semantiği sunar. `virtual` seçeneği piksel cinsinden görünüm ve sabit satır yüksekliği alır. Sanal tablo, toplam satır sayısını ve görünür satırların mutlak sırasını duyurur. Kaydırma sırasında odaktaki satır korunur. `stack` seçeneği telefonda her satırı etiketli değerlerden oluşan bir kart yapar. Kolonun `stack` değeri `end` ise hücre satır başlığının yanında, `plain` ise altında, görünür etiket olmadan yer alır.
- Durum: yerel durum için React state; paylaşılan durum için `@oxog/state`; sunucu verisi için `packages/sdk-js` + basit önbellek (`@oxog/cachekeeper`). TanStack Query kullanılmaz.
- Formlar (admin ayar ekranları): `@oxog/formkeeper/react` + vld. (Runtime formları kendi engine'imizle çalışır; `formkeeper` kullanmaz.)
- Erişilebilirlik: her etkileşimli öğe klavyeyle kullanılabilir, görünür focus, `aria-*` doğru; `axe` testleri CI'da.

## 8. Bağımlılık politikası ve @oxog eşlemesi

Tercih sırası: (1) @oxog paketi, (2) kendi kodumuz / platform API'si, (3) aşağıdaki **izinli dış bağımlılıklar** listesi. Listede olmayan dış bağımlılık eklemek ADR gerektirir.

| İhtiyaç | Seçim | Not |
| --- | --- | --- |
| Şema doğrulama | `@oxog/vld` | Zorunlu |
| Kernel yaşam döngüsü, bağımlılık sırası | `@oxog/plugin` | WrongForm kernel'i bunun üstüne kurulur |
| İşlem içi event bus | `@oxog/emitter` | Kalıcı event'ler outbox ile |
| Log | `@oxog/log` | JSON transport |
| Konfigürasyon, env doğrulama | `@oxog/config`, `@oxog/envguard` | |
| Sağlık uçları | `@oxog/health` | |
| HTTP istemcisi (webhook, AI, uzak validator) | `@oxog/requestkit` | Her zaman `ctx.net.fetch` üzerinden (allowlist), yanıt akışı için `stream: true` |
| Önbellek | `@oxog/cachekeeper` | |
| Tarih | `@oxog/kairos` | Engine hariç |
| i18n | `@oxog/i18n`, `@oxog/i18n-react` | |
| Sürükle-bırak | `@oxog/dragkit` (React adaptörü) | Nested ve keyboard eklentileriyle |
| Undo/redo geçmişi | `@oxog/statekeeper` (command stratejisi) | builder-core op geçmişi |
| İstemci yükleme (chunk, progress) | `@oxog/filekit` | Sunucu tarafı tus implementasyonu kendi kodumuz |
| SMTP | `@oxog/mailer` | `notify-smtp` eklentisinde |
| Paylaşılan istemci durumu | `@oxog/state` | |
| Sanal liste (inbox) | `@oxog/scrollex` | |
| Modal yığını | Radix Dialog | `@oxog/modalkit` kullanılmaz (tek primitive seti) |
| className | `@oxog/classix` | |
| String yardımcıları | `@oxog/strkit` | |
| Mimari kural denetimi | `@oxog/codeguardian` | `pnpm verify` içinde |
| Çoklu ajan koordinasyonu | `@oxog/imece` | Opsiyonel |

**İzinli dış bağımlılıklar:**

| Paket | Nerede | Neden |
| --- | --- | --- |
| `react`, `react-dom` | UI | Karar D11 |
| `jsdom` | `packages/testing` | Eklenti bileşenlerini DOM ile mount etme. ADR 0052. |
| `@radix-ui/*` | `packages/ui` | Karar D11 |
| `temporal-polyfill` | `core-fields` tarih-saat dönüşümü | Sabit veya katılımcı IANA diliminde atlanan ve yinelenen duvar saatlerini belirler. Bkz. ADR 0217. |
| `lexical`, `@lexical/react`, `@lexical/list`, `@lexical/link` | `core-fields` biçimli metin denetimi | Tarayıcı düzenleme, IME, seçim, liste ve bağlantı davranışı. Bkz. ADR 0218. |
| `tailwindcss`, `@tailwindcss/vite` | `apps/admin` derlemesi | Yönetim arayüzü yerleşim yardımcıları. Bkz. ADR 0145. |
| `hono` | `apps/server`, `apps/renderer` HTTP katmanı | Web Standard Request/Response, WebSocket, tip güvenli router. Alternatif `@oxog/spark` Faz 1 spike'ında değerlendirilir (P1-T01) |
| `ws` | `apps/server` Node HTTP yükseltmesi | Sunucu tarafında RFC 6455, mesaj boyutu sınırı ve mevcut HTTP dinleyicisinin paylaşılması. ADR 0153. |
| `postgres` (postgres.js) | `packages/postgres` adaptörü | Kernel'in bağlantı arayüzünün sürücüsü |
| `drizzle-orm`, `drizzle-kit` | `packages/postgres` adaptörü | Şema ve migration; eklentiler ham SQL migration da yazabilir |
| `pg-boss` | `packages/postgres` adaptörü | Kernel kuyruk arayüzünün Postgres uygulaması |
| `playwright-core` | `apps/renderer` | HTML → PDF. Sürüm tarayıcı testleriyle aynı kilitlenir. |
| `pdf-lib` | `apps/renderer`, `plugins/pdf-overlay`, `pdf-designer`, belge servisi | Chromium zaman metaverisi, PDF üzerine yazma, birleştirme ve PDF/A son işlemi |
| `@pdf-lib/fontkit` | `plugins/pdf-overlay`, `pdf-designer`, belge servisi | Unicode font gömme |
| `@modelcontextprotocol/sdk` | `plugins/mcp` | Faz 8; P8-T04 ADR'sine bağlı (kendi JSON-RPC katmanımız alternatif) |
| `@signpdf/signpdf`, `@signpdf/signer-p12` | `plugins/signing-pades` | Faz 8; P8-T07 ADR'sine bağlı (kendi CMS kodlayıcımız alternatif) |
| `quickjs-emscripten` | `kernel` sandbox | Tenant script'leri |
| `@simplewebauthn/server`, `@simplewebauthn/browser` | `auth-passkey` | WebAuthn |
| `openid-client` | `auth-oidc` | OIDC |
| `@node-saml/node-saml` | `auth-saml` | SAML |
| `@aws-sdk/client-s3` (sadece S3 istemcisi) | `storage-s3` | S3 uyumlu depolama |
| `@azure/storage-blob` | `storage-azure` | Azure |
| Geliştirme: `typescript`, `tsup`, `vite`, `vitest`, `fast-check`, `@playwright/test`, `axe-core`, `lighthouse`, `eslint`, `turbo`, `@changesets/cli`, `@cyclonedx/cyclonedx-npm` | — | Sadece dev |

## 9. Test

- Birim: `vitest`. İzomorfik paketler için aynı testler Vitest'in Node ve Playwright Chromium projelerinde çalışır. Property-based: `fast-check`. E2E: `@playwright/test`. Erişilebilirlik: `axe-core`.
- Tam Vitest koşusu, süre sınırıyla çalışan Node ve Chromium motor testlerinin işlemci rekabetini sınırlamak için en fazla dört worker kullanır.
- Kapsam: `engine`, `kernel`, `schema`, `builder-core`, `workflow-engine` ≥ %95 satır; diğer paketler ≥ %80.
- DB testleri gerçek Postgres'e karşı çalışır (testcontainers yerine `pnpm dev`'in başlattığı postgres + her test dosyası için ayrı schema veya transaction rollback).
- Başlangıç migration'ı, RLS, eklenti şema izolasyonu ve outbox teslimi geliştirme Compose servisi açıkken `pnpm test:db` ile doğrulanır. Hazırlık, sunucu tarafından çalışma anında yüklenen birinci parti eklentilerin tamamını derler. PostgreSQL'deki çekirdek tablo adları uygulanan migration tanımlarıyla karşılaştırılır. Migration ve RLS hazırlık denetimi kendine ait geçici veritabanını kullanır ve bitince kaldırır.
- GitHub CI, PostgreSQL ve Chromium entegrasyon dosyalarını iki Vitest parçasında çalıştırır. Tek dosyada toplanan editör senaryoları ayrı dört parçada çalışır ve genel parçalarda yinelenmez. Her parçanın ayrı PostgreSQL servisi ve en fazla iki worker'ı vardır. Birinci genel parça üretim runtime Lighthouse ölçümünü de yürütür. Birleşik CI, her parçanın tamamlanmasını ve geçmesini bekler.
- Ana dalın ilk otomatik CI koşuları tek eşzamanlılık grubuna girer. Başlamış koşu tamamlanır. Yeni gönderim bekleyen önceki koşunun yerini alabilir. Elle yinelenen koşular ve PR koşuları kendi kimliğiyle çalışır. [ADR 1533](../adr/1533-coalesce-automatic-main-ci-runs.md)
- Kaynak doğrulaması ve iki genel PostgreSQL parçası, PDF testleri için Noto fontlarını ve Poppler'ı ortak eylemle çalıştırıcının imzalı Ubuntu arşivinden kurar. Kaynak dosyası ve başarılı indeks yenilemesi kurulumun önkoşuludur. Genel PostgreSQL işleri `ubuntu-24.04` kullanır. Dört editör parçası belge çıktısı fixture'larını kullanır. Bkz. [ADR 1172](../adr/1172-scope-ci-pdf-package-installation.md), [ADR 1176](../adr/1176-pin-postgres-ci-runner.md) ve [ADR 1430](../adr/1430-install-pdf-tools-for-source-ci.md).
- GitHub kaynak işi genel kapsam sınamalarını iki worker ile çalıştırır. Motor ve renderer süre ölçümleri ayrı tek worker çalıştırmalarında yapılır.
- Compose dağıtımı ve paketli tarayıcı işi tek CI koşusunda hazırlanan aynı uygulama imajını yükler. Arşiv özeti, imaj kimliği, bileşen, platform ve tam kaynak revizyonu doğrulanır. Linux matrisi ve yerel Firefox tarayıcı işinde sıralı adımlarda çalışır. Firefox ilk kurulumun ağ temizliğinden sonra başlar ve matris başarısız olduğunda da rapor üretmeye çalışır. Son CI denetimi Compose işinin ve iki tarayıcı provasının başarısını gerektirir. [ADR 1538](../adr/1538-sequence-linux-browser-traffic-on-one-runner.md) · [ADR 1550](../adr/1550-share-the-ci-application-image-between-runners.md)
- Paketli SMTP ve WebAuthn provaları, Compose dağıtımıyla paralel ayrı bir CI işinde aynı doğrulanmış uygulama ve PostgreSQL imajlarını kullanır. Son denetim iki işi de gerektirir. Yetki raporu Compose işinden OpenAPI, giriş işinden başarılı WebAuthn kanıtını alır. [ADR 1658](../adr/1658-separate-packaged-sign-in-from-compose-ci.md)
- Hazırlanan ve yüklenen imaj kimlikleri farklıysa, arşivdeki aynı Linux AMD64 yapılandırmasına bağlı bir yapılandırma özeti ile manifest veya indeks özeti kabul edilir. Yapılandırma ve tanımlayıcı baytları kendi özetleriyle doğrulanır. [ADR 1566](../adr/1566-verify-portable-ci-application-image-identities.md)
- Paketli PDF, Linux tarayıcı matrisi ve yerel Firefox raporları doğrulanmış uygulama arşivinin özetini, hazırlanan ve ölçülen imaj kimliklerini, kaynak revizyonunu ve CI koşusunu kaydeder. Üç rapor ortak arşivde ve hazırlanan imajda birleşir. Önceki raporlar birebir Docker imaj kimliğiyle doğrulanır. [ADR 1567](../adr/1567-bind-linux-browser-reports-to-the-prepared-ci-image.md)
- Paketli satın alma provası, katılımcının takip durumunu gerçek API üzerinden denetler. Durum okuması bağlantı sıfırlanırsa bir kez yinelenebilir. Başarısız okuma yalnız sentetik vaka, HTTP kodu veya sabit hata türünü günlüğe verir. [ADR 1539](../adr/1539-make-packaged-tracking-read-failures-actionable.md)
- Paketli masaüstü Safari provası, kuruluş girişindeki her alanı ilk denemede tek bir yerel klavye komutuyla doldurur. Alan değeri doğrulanır. Tamamlanan komut eksik değer bırakırsa alan temizlenir ve karakterler ayrı ayrı girilir. Yanıtsız komut provayı durdurur. [ADR 1546](../adr/1546-batch-desktop-safari-sign-in-keystrokes.md)
- iOS 16.0 kurulum adımı kullanılabilir çalışma ortamını önce kontrol eder. Xcode indirmesi `NSURLErrorDomain -1001` ile durursa ortam tekrar sorgulanır ve hâlâ yoksa indirme bir kez yinelenir. Başarılı indirme sonrasında çalışma ortamı doğrulanır. [ADR 1569](../adr/1569-retry-ios-runtime-download-timeouts.md)
- Masaüstü Safari provasında karakter karakter yapılan giriş tamamlanıp beklenen değeri bırakmazsa kontrol yeniden bulunur, temizlenir ve bütün metin tek yerel klavye komutuyla girilir. Prova ancak alan değeri birebir eşleşirse devam eder. [ADR 1553](../adr/1553-alternate-native-desktop-safari-input-on-retry.md)
- Genel imaj kullanan Linux CI işleri, iş başına yeni ve boş bir Docker istemci yapılandırmasıyla başlar. Bu ayar PostgreSQL ve editör parçalarını, HTTP gecikmesini, Compose dağıtımını, atanmış veritabanını, Keycloak'u ve PDF görsel denetimini kapsar. İmaj çekme hatası ilgili işi durdurur. [ADR 1339](../adr/1339-use-isolated-docker-configuration-in-ci.md)
- CI PostgreSQL imajını mevcut Compose etiketinden Linux x64 için bir kez hazırlar. Günlük GitHub Actions önbelleği arşivi yeniden kullanır. Aynı çalışmadaki PostgreSQL, HTTP gecikmesi, dağıtım, atanmış veritabanı ve Keycloak işleri yeni arşivi artifact kimliğiyle, önbellekteki arşivi tam anahtarla alır ve yüklemeden önce arşiv özetini doğrular. [ADR 1428](../adr/1428-share-the-ci-postgres-image.md)
- Her eklenti `@wrongform/testing` plugin test kit'inden geçer (`06-plugin-sdk.md §10`).
- Test dosyaları kaynakla yan yana: `foo.ts` → `foo.test.ts`.

## 10. Git ve sürümleme

- Ana dal `main`; görev dalları `p3-t07-inbox-views`.
- Commit: `P3-T07: kısa açıklama` (Türkçe veya İngilizce, tutarlı). Spec değişikliği aynı commit'te.
- Yerleşik eklentide yayımlanmış formu bozan değişiklik yeni ana sürüm ister. [ADR 1678](../adr/1678-run-publications-on-compatible-built-in-plugins.md).
- Paket sürümleri: changesets. `plugin-sdk` 1.0 öncesi `0.x`; 1.0'dan sonra semver sıkı.

## 11. Güvenlik konvansiyonları

- PostgreSQL sorgularında istekten ve kayıtlı şemadan gelen veri değerleri `SqlExecutor.query` çağrısında `$n` yer tutucularına ayrı bağlanır. Sorgu yapısı uygulamanın sabit kolon, işlem ve sıralama seçeneklerinden üretilir. [ADR 1642](../adr/1642-verify-postgres-query-parameters.md)
- JavaScript ve TypeScript eşitlik karşılaştırmaları `===` veya `!==` kullanır. `== null` ve `!= null` birlikte `null` ve `undefined` denetimi için geçerlidir. WFX eşitliği kendi tip kurallarını uygular. Bkz. [ADR 1638](../adr/1638-enforce-type-safe-equality-in-application-code.md).
- WFX ifadeleri ifade motorunda, tenant betikleri QuickJS-WASM konuğunda çalışır. Ortak lint kuralları ana süreçte doğrudan `eval`, `Function`, metin alan zamanlayıcılar ve Node VM modülü yüklemelerini reddeder. Bkz. [ADR 1635](../adr/1635-enforce-host-code-evaluation-boundary.md).
- Parolalar: Node `crypto.scrypt` (N=2^15, r=8), 16 bayt salt.
- Şifre özetinde `scrypt$v1$<salt>$<key>` ve `scrypt$v2$<salt>$<key>` okunabilir. v1 için p=1, v2 için p=3 kullanılır. Her iki biçim 16 bayt salt ve 32 bayt türetilmiş anahtar taşır. Değerler dolgusuz Base64url olarak yazılır. Yeni özetler v2 biçiminde yazılır. Başarıyla doğrulanan v1 özeti, kayıt aynı kaldıysa yeni salt ile v2 biçimine yükselir. Eşzamanlı değişiklikte güncel özet yeniden doğrulanır. Geçiş ve geri alma sırası için bkz. [ADR 1122](../adr/1122-prepare-scrypt-profile-upgrade.md) ve [ADR 1123](../adr/1123-activate-scrypt-v2.md).
- Token'lar (resume, tek kullanımlık link, e-posta onayı): 32 bayt rastgele, DB'de sadece SHA-256 hash'i saklanır.
- Yönetim oturumu aynı 32 bayt kuralını kullanır ve token'ı dolgusuz Base64url olarak taşır. CSRF değeri, kurulum anahtarından `wrongform/session-csrf/v1` HKDF-SHA-256 amacıyla türetilen anahtarla HMAC-SHA-256 kullanılarak token'a bağlanır.
- Gizli değerler (`secrets` tablosu): AES-256-GCM, anahtar kurulum yapılandırmasındaki `masterKey` değerinden HKDF ile türetilir. Ortam karşılığı `WRONGFORM_MASTER_KEY` değişkenidir. Paketlenmiş anahtar kullanım alanları ve işletim adımları [kriptografi envanterinde](../security/cryptography.md) izlenir.
- Ana anahtar değiştirildiğinde yeni zarflar ve kısa ömürlü imzalar etkin anahtarı kullanır. Önceki anahtarlar `core.secrets` içinde `core` sahibiyle mühürlü durur. Saklanan özetler ve postalanan bağlantılar ilk anahtardan türer. Yeni bir amaç eklenirken `currentKey` veya `lookupKey` buna göre seçilir. Bkz. [ADR 1671](../adr/1671-replace-installation-master-key.md).
- Sır şifrelemesinde master anahtar tam 32 bayttır. Kurulum, etkin anahtar sürümünü ve okunabilir eski sürümleri kernel'e verir. Şifreli zarf biçim sürümü, 12 bayt rastgele nonce, 16 bayt doğrulama etiketi ve ciphertext içerir. HKDF-SHA-256 amacı, anahtar sürümüyle ayrılır. Oluşturulan doğrulama verisi tenant, sahip, sır adı, anahtar sürümü ve zarf biçimini bağlar.
- Eklenti ve tenant kaynaklı dış ağ çağrıları `ctx.net.fetch` veya çekirdek `safeFetch` üzerinden çalışır. DNS çözümlemesi sonrası özel IP aralıkları, link-local, metadata IP'leri ve localhost engellenir. Kurulum operatörünün sabit OTLP altyapı adresi için [ADR 0124](../adr/0124-http-otlp-export.md) geçerlidir. Kurulumda açıkça eşlenen HTTPS origin ve özel IP adresleri yalnız webhook taşımasında [ADR 0394](../adr/0394-private-webhook-origins.md) uyarınca kullanılabilir.
- Belge işçisinin özel PDF hizmetine erişimi, tek kurulum origin'ine bağlı ayrı PDF taşıması üzerinden sağlanır. Bkz. [ADR 0477](../adr/0477-private-pdf-renderer-transport.md).
- Log'da PII: şemada `sensitive: true` alanlar ve bilinen PII tipleri (`email`, `phone`, ülke kimlik numaraları) maskelenir.
