# Faz 1 — Çekirdek

**Büyüklük:** L · **Önkoşul:** yok · **Çıkış kapısı:** örnek bir eklenti dört ortamda (server, runtime, builder, print) yükleniyor; engine istemci-sunucu sapması sıfır; tenant izolasyonu testlerle kanıtlı.

## 0. Hedef

Bu fazın sonunda ürün "boş ama sağlam" bir platformdur: monorepo ve araçlar hazır, form şeması ve kural motoru eksiksiz, kernel eklenti yükleyip hook/event çalıştırıyor, Postgres + RLS + outbox + kuyruk çalışıyor, admin kullanıcıları giriş yapıp tenant, üye, rol, workspace ve eklenti yönetebiliyor. Henüz form builder veya doldurma yok.

## 1. Kapsam

**Dahil:** monorepo, tooling, @oxog spike'ı, `schema`, `engine` (tam), `kernel`, `plugin-sdk`, `testing`, eklenti CLI'ı, `apps/server` kabuğu, kimlik (şifre, magic link, TOTP), tenancy, RBAC, workspace'ler, eklenti yönetimi, temel audit, `ui` tasarım sistemi temeli, `apps/admin` kabuğu ve ayar ekranları, `core-functions`, `notify-smtp` (minimal), `example-hello` eklentisi, Docker imajı, CI.

**Hariç:** builder (Faz 2), doldurma ve submission (Faz 3), passkey/SSO (Faz 7), tenant script sandbox'ı (Faz 7), hash zincirli audit (Faz 7).

## 2. Tasarım

### 2.1 Kernel iç yapısı

```
packages/kernel/src/
  index.ts                 createWrongformKernel(options)
  ids.ts                   ULID + önekli id üretimi
  errors.ts                WfError, ErrorCode birliği, toProblem()
  config/                  @oxog/config + envguard; WrongformConfig vld şeması
  plugins/
    manifest.ts            manifest vld şeması ve doğrulama
    loader.ts              keşif (config + lock dosyası), sürüm uyumu, topolojik sıra (@oxog/plugin)
    host.ts                PluginHost: setup çağrısı, hata izolasyonu, durum takibi
    context.ts             createServerContext(plugin, grants): izin proxy'si
    permissions.ts         izin ifadeleri, eşleştirme (network wildcard, events desenleri)
  registry/
    registry.ts            Registry<T>: register, get, list, freeze, byPlugin, unregisterPlugin
    catalog.ts             tüm registry örnekleri (fields, validators, ...)
  hooks/
    pipeline.ts            HookPipeline: on, run(name, input, hctx), priority, veto, timeout, failMode
    catalog.ts             HOOKS: Record<HookName, { failMode, phase }>
  events/
    outbox.ts              tx.emit(): outbox insert
    dispatcher.ts          core.outbox.dispatch işi, LISTEN/NOTIFY
    consumers.ts           abonelik kaydı, idempotentlik, retry
  jobs/                    pg-boss sarmalayıcı: define, enqueue, cron, önek
  db/
    pools.ts               app ve platform havuzları
    tenant.ts              withTenant, withPlatform
    schema/*.ts            drizzle tabloları
    migrate.ts             çekirdek + eklenti migration koşucusu
  security/
    secrets.ts             AES-256-GCM, HKDF, anahtar sürümü
    safe-fetch.ts          SSRF korumalı fetch (@oxog/requestkit tabanlı)
    hashing.ts             scrypt, token üretimi, sha256
  context/
    request-context.ts     AsyncLocalStorage<RequestContext>
  services/                çekirdek servis kayıt noktası (identity, tenancy, ... Faz 1'de)
```

**Registry<T>:**

```ts
interface Registry<T extends { name: string }> {
  register(pluginId: string, def: T): void       // tam ad: `${pluginId}/${def.name}`; çakışma → plugin.duplicate_contribution
  get(fullName: string): T | undefined
  list(filter?: { pluginIds?: string[] }): Array<T & { fullName: string; pluginId: string }>
  forTenant(tenantId: string): Promise<ReadonlyArray<T & { fullName: string; pluginId: string }>>  // sadece tenant'ta etkin eklentilerinkiler
  freeze(): void
  unregisterPlugin(pluginId: string): void       // setup hatasında ve dev hot-reload'da
}
```

**İzin proxy'si:** `createServerContext` sadece manifest `contributes` listesindeki registry cephelerini ve `permissions` ile açılan servisleri içeren bir nesne döner. Diğer alanlara erişim `Proxy` ile yakalanır ve `plugin.permission_denied` fırlatır. Test kit aynı proxy'yi kayıt modunda kullanır.

### 2.2 Konfigürasyon

```ts
// wrongform.config.ts (veya WRONGFORM_* env)
interface WrongformConfig {
  publicUrl: string                        // https://forms.example.com
  database: { url: string; platformUrl?: string; poolSize: number }
  masterKey: string                        // 32 bayt base64; secrets ve token türetme
  mode: 'all' | 'api' | 'worker'
  plugins: Array<{ id: string; package: string; version: string; trust: 'core' | 'platform' }>
  storage: {
    default: string                        // local, s3, azure
    localRoot?: string
    s3?: { bucket: string; region: string; endpoint?: string; forcePathStyle: boolean }
    azure?: { container: string; connectionString: string }
  }
  antivirus?: { host: string; port: number }
  smtp?: { url: string; from: string }     // notify-smtp platform varsayılanı
  sms?: { channel: string; config: Record<string, unknown> } // onaylı eklenti/sms katkısı
  maps?: { provider: string; config: Record<string, unknown> } // onaylı eklenti/harita katkısı
  security: { sessionTtlHours: number; mfaRequiredForPlatformAdmins: boolean; trustedProxies: string[]; tenantSmtpRelays: string[]; webhookPorts?: number[] }
  maintenance?: { pruneDraftHistory: boolean; pruneRespondentRecords: boolean }
  telemetry?: { otlpEndpoint?: string }
}
```

Zorunlu başlangıç ayarları `publicUrl`, `database.url`, `masterKey` ve `storage.default` alanlarıdır. `database.poolSize` varsayılanı 10, `mode` varsayılanı `all`, `plugins` varsayılanı boş listedir. `security` varsayılanları 12 saat, platform admin MFA açık ve boş proxy ile tenant SMTP uç noktası listeleridir. Proxy girdileri IP adresi veya CIDR aralığıdır. Tenant SMTP uç noktaları kimlik bilgisi içermeyen SMTP URL'leridir. Bkz. [ADR 0389](../../adr/0389-tenant-smtp-routing.md).

Public URL ve telemetri HTTP veya HTTPS, veritabanı URL'leri Postgres, SMTP URL'si SMTP veya SMTPS protokolü kullanır. `masterKey`, dolgu karakteriyle birlikte 32 baytın kanonik Base64 biçimidir. Doğrulama hatası yapılandırma yollarını taşır ve ayar değerlerini hata çıktısından çıkarır.

`--config-file` ile seçilen dağıtım dosyası tek başına okunur. JSON dosyası ve uzantısız JSON desteklenir. `.ts` ve `.mts` dosyaları, kurulum operatörüne ait modüllerdir ve ayar nesnesini varsayılan export olarak verir. Açık yol yoksa eklenti kurulum dizinindeki `wrongform.config.ts` varsa kullanılır. Dosya yoksa yalnız ortam ayarlarıyla başlangıç mümkündür. Açıkça seçilen dosya okunamazsa başlangıç başarısız olur.

Ortam değişkenleri dosyadaki eşleşen alanları geçersiz kılar. Verilmeyen alanlar dosyadan korunur. `WRONGFORM_` önekinden sonra aşağıdaki adlar kullanılır.

| Ortam adı | Ayar yolu | Kodlama |
| --- | --- | --- |
| `PUBLIC_URL`, `MASTER_KEY`, `MODE` | `publicUrl`, `masterKey`, `mode` | Metin |
| `DATABASE_URL`, `DATABASE_PLATFORM_URL`, `DATABASE_READ_URL`, `DATABASE_POOL_SIZE` | `database.url`, `database.platformUrl`, `database.readUrl`, `database.poolSize` | Metin, metin, isteğe bağlı metin, tam sayı |
| `DATABASE_TARGETS` | `databaseTargets` | Özel hedef adına göre seçilen isteğe bağlı bağlantı nesneleri |
| `PLUGINS`, `STORAGE_DEFAULT` | `plugins`, `storage.default` | JSON dizisi, metin |
| `STORAGE_LOCAL_ROOT` | `storage.localRoot` | Mutlak yol |
| `STORAGE_S3_BUCKET`, `STORAGE_S3_REGION`, `STORAGE_S3_ENDPOINT` | `storage.s3.bucket`, `storage.s3.region`, `storage.s3.endpoint` | Metin |
| `STORAGE_S3_FORCE_PATH_STYLE` | `storage.s3.forcePathStyle` | Boolean, varsayılan kapalı |
| `STORAGE_AZURE_CONTAINER`, `STORAGE_AZURE_CONNECTION_STRING` | `storage.azure.container`, `storage.azure.connectionString` | Metin |
| `ANTIVIRUS_HOST`, `ANTIVIRUS_PORT` | `antivirus.host`, `antivirus.port` | Metin, tam sayı. Varsayılan port 3310 |
| `SMTP_URL`, `SMTP_FROM` | `smtp.url`, `smtp.from` | Metin |
| `SMS` | `sms` | JSON nesnesi |
| `MAPS` | `maps` | JSON nesnesi |
| `SECURITY_SESSION_TTL_HOURS`, `SECURITY_MFA_REQUIRED_FOR_PLATFORM_ADMINS`, `SECURITY_TRUSTED_PROXIES` | `security.sessionTtlHours`, `security.mfaRequiredForPlatformAdmins`, `security.trustedProxies` | Tam sayı, boolean, JSON dizisi |
| `SECURITY_TENANT_SMTP_RELAYS` | `security.tenantSmtpRelays` | JSON dizisi |
| `SECURITY_WEBHOOK_PORTS` | `security.webhookPorts` | JSON dizisi, varsayılan `[443]` |
| `MAINTENANCE_PRUNE_DRAFT_HISTORY` | `maintenance.pruneDraftHistory` | Boolean, varsayılan kapalı |
| `MAINTENANCE_PRUNE_RESPONDENT_RECORDS` | `maintenance.pruneRespondentRecords` | Boolean, varsayılan kapalı |
| `TELEMETRY_OTLP_ENDPOINT` | `telemetry.otlpEndpoint` | Metin |

EnvGuard metin, tam sayı, boolean ve JSON girdilerini okur. Eşleşmeyen ortam değişkenleri yoksayılır. Birleşik nesne katı vld şemasından geçer ve varsayılanlar bu adımda uygulanır. Başarılı doğrulamadan sonra açık `--mode` seçeneği modu belirler.

`storage.default` yeni dosya yazımını seçer. Kurulumda yapılandırılmış diğer sürücüler mevcut dosyaları açar. S3 ve Azure için seçili eklenti ve ayarlar zorunludur. Bkz. [ADR 0355](../../adr/0355-installation-file-storage-selection.md).

`antivirus.host` özel ClamAV hizmetine tarama yapılmasını etkinleştirir. Bkz. [ADR 0359](../../adr/0359-optional-clamav-installation.md).

`sms.channel` kurulumdaki onaylı çekirdek kanalının tam adıdır. `sms.config` seçili kanalın şemasıyla açılışta doğrulanır. `WRONGFORM_SMS`, dosyadaki SMS seçimini sağlayıcı ayarlarıyla birlikte değiştirir. Dağıtım Twilio ve Netgsm eklentilerini içerir. Telefon doğrulaması, kurulum operatörü bir kanalı ve sağlayıcı hesabını tanımladığında etkinleşir. Bkz. [ADR 0391](../../adr/0391-sms-notification-channels.md).

`maps.provider` harita sağlayıcısının tam adıdır, `maps.config` sağlayıcının şemasıyla açılışta doğrulanır. `WRONGFORM_MAPS` dosyadaki seçimin tamamını değiştirir. Tanımlı değilse harita gösterilmez. Bkz. [ADR 1691](../../adr/1691-location-field-and-map-providers.md).

`telemetry.otlpEndpoint` kurulum operatörünün verdiği OTLP/HTTP taban adresidir. URL kimlik bilgisi, sorgu ve fragment içeremez. `/v1/traces` veya `/v1/metrics` ile biten tam adresler aynı tabanı paylaşır.

### 2.3 HTTP kabuğu

- Varsayılan Hono (P1-T01 spike'ı `@oxog/spark`'ı kabul ederse ADR ile değişir; route kodu `apps/server/src/http/adapter.ts` arkasında soyutlanır).
- Middleware sırası: request id → güvenilen proxy zincirinden istemci IP'si → anonim RequestContext → kimlik bilgisini doğrula → CSRF → doğrulanan actor, tenant ve izin bağlamını etkinleştir → rate limit → route → Problem Details ve güvenlik header'ları.
- İstemci IP'si TCP eşinin adresinden başlar. `X-Forwarded-For` sağdan sola yalnız `trustedProxies` eşleşmeleri boyunca izlenir ve ilk güvenilmeyen adres seçilir. Zincirin kullanılan bölümünde geçersiz adres varsa TCP eşine dönülür. IPv4 eşlemeli IPv6 adresleri tek IPv4 biçimine alınır.
- CSRF: doğrulanmış cookie oturumuyla durum değiştiren isteklerde `X-WF-CSRF` ve oturumla aynı ad grubundaki tekil CSRF cookie'si, sunucunun oturuma bağladığı CSRF token'ıyla eşleşmelidir. Başarısızlık `403 auth.csrf_invalid` döner. Doğrulanmış API anahtarı ve respondent token'ı bu kontrolden muaftır. Bkz. [ADR 1177](../../adr/1177-prefix-management-session-cookies.md).
- HTTP yanıtları `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` ve CSP taşır. CSP, aynı origin modüllerine ve istek başına nonce'lu script ve stil öğelerine izin verir. HTML yanıtları önbelleğe alınmaz. Faz 1 varsayılanında iframe içinde gösterim kapalıdır. HTTPS public URL yapılandırıldığında HSTS uygulanır.
- Rate limit: rota, güvenilir istek bağlamından politika ve anahtar seçer. `login`, `login-ip`, `magic`, `magic-ip`, `mfa`, `mfa-ip`, `invitation-ip` ve `api` anahtarlarının öznesi, kurulum anahtarından türetilen HMAC ile saklanır. Postgres, her anahtarın kayan penceresini ve kabul kararını yönetir (§2.8). Süreç içi `@oxog/cachekeeper` en fazla bir saniye süreyle yalnız ret kararını tutar.
- Kurulumun genel adresindeki `/` yolu herkese açık WrongForm ana sayfasını sunar. Ana sayfa yalnız ortak tarayıcı modüllerini yükler ve kuruluş seçimi için mevcut giriş akışını açar. Kurulum yönetimi kendi hedefiyle girişten geçer. Bkz. [ADR 0605](../../adr/0605-installation-home.md). Giriş başlığı seçili hedefi gösterir. Parola görünürlüğü yalnız formda değiştirilebilir. Bkz. [ADR 0682](../../adr/0682-sign-in-destination-and-password-visibility.md).
- Statik: `/admin/*` → `apps/admin/dist`. Admin Vite derlemesinin `base` değeri `/admin/` olur. `index.html`, modül script'lerinden önce tek bir `<!-- wrongform:import-map -->` işareti taşır. Sunucu açılışta dağıtımın dosyalarını yükler. HTML gezinmeleri shell'e döner ve aynı isteğin CSP nonce'u ile doğrulanmış admin oturumuna ait builder import map'i alır. Anonim shell yalnız ortak modülleri alır. Statik dosyalar ETag ile yeniden doğrulanabilir. `/_plugins/*` immutable cache kullanır.
- **Import map** (`apps/server/src/http/import-map.ts`): güvenilir tenant bağlamında etkin eklentilerin seçilen istemci girişleri ve dağıtımın sağladığı ortak modül URL'leri, her biri için SRI (`01 §7`).

### 2.4 Kimlik akışları

- **Şifre:** scrypt (`02-conventions.md §11`). Giriş denemesi limitleri e-posta başına 10/15 dk ve IP başına 50/15 dk. IP güvenilir istek bağlamından okunur. Geçersiz kimlik hatası her durumda `auth.invalid_credentials` olur.
- **Magic link:** 32 bayt token, 15 dk geçerli, tek kullanımlık; e-posta `notify-smtp` ile.
- Magic link isteği hesap sorgulamadan kuyruğa alınır. Token işçi belleğinde üretilir, veritabanında yalnız özeti saklanır. GET onay formunu açar. Kullanıcı formu gönderdiğinde token ile oturum aynı transaction'da işlenir.
- **TOTP:** RFC 6238, 30 sn, 6 hane, yalnız PostgreSQL saatinin güncel adımı (ADR 1131); kurtarma kodları 10 adet, hash'li saklanır (`auth_identities.data`).
- İlk TOTP kaydı oturum ve CSRF ile başlatılır. İlk kod doğrulaması faktörü etkinleştirir, diğer oturumları iptal eder ve mevcut oturum token'ını yeniler. Giriş doğrulamasında TOTP sayacı veya kurtarma kodu, oturum rotasyonuyla aynı transaction'da tüketilir.
- **Oturum:** `__Host-wf_session` cookie (HttpOnly, Secure, SameSite=Lax), sunucu tarafında `sessions` tablosu, kayan hareketsizlik süresi (varsayılan 12 sa) ve ilk açılıştan itibaren 168 saatlik üst sınır. MFA zorunluysa `mfa_verified_at` olmadan sadece `/auth/mfa/*` ve `/auth/logout` uçları açık.
- Oturum deposu süre kontrolünü satır kilidini aldıktan sonra Postgres saatiyle yapar. Yeni oturum tenant seçilmeden oluşturulur. Etkin TOTP kaydı veya platform MFA kuralı uygulanıyorsa doğrulama bekleyen oturumun süresi ilk oluşturulduğu değerde kalır. Genel HTTP kimliği yalnız doğrulaması tamamlanmış oturumdan üretilir.
- **Platform admin:** ilk kurulumda CLI veya kurulum sihirbazı ile oluşturulur. İki giriş noktası aynı Postgres kilidini kullanır ve hesabı platform kapsamlı `auth.platform_admin.created` denetim kaydıyla birlikte yazar. Denetim satırında sistem aktörü ve kullanıcı kimliği bulunur. Hesap oluşturma oturum açmaz. İlk girişte `security.mfaRequiredForPlatformAdmins` uygulanır (varsayılan true).

Auth yöntemleri `authProviders` registry'sine eklenti olarak kaydedilir:

```ts
interface AuthProviderDef {
  name: string                             // 'password', 'magic-link', 'totp', 'oidc', 'saml', 'passkey'
  kind: 'primary' | 'mfa'
  configSchema?: VldSchema<unknown>         // tenant seviyesinde (OIDC istemci bilgileri vb.)
  routes?(r: AuthRouteRegistrar): void      // /api/v1/auth/<name>/... uçları
  password?: PasswordVerifier             // /api/v1/auth/login doğrulama girişi
  loginUi?: string                          // builder entry'de kayıtlı bileşen adı (giriş ekranında buton/form)
}
```

Çekirdek `identity` servisi, sağlayıcıların çağırdığı `identity.completeLogin(userId, { method, mfaSatisfied })` fonksiyonunu sunar; oturum oluşturma tek noktadan yapılır.

### 2.5 Yetki çözümleme

```ts
resolvePermissions(userId, tenantId): Promise<PermissionSet | null>
can(perms: PermissionSet, permission: string, scope?: { workspaceId?: string }): boolean
```

- Yetki çözümleme, oturumla doğrulanmış kullanıcı ve aktif üyeliğin tenant rolüyle başlar. Kullanıcıya veya mevcut role verilen workspace grant'leri alt çalışma alanlarına miras kalır. Kökten erişilemeyen çalışma alanlarında grant uygulanmaz. Tenant rolü tüm tenant'ta geçerlidir. Workspace grant'leri yalnız çağrı çalışma alanı kimliği sağladığında eklenir.
- Rol, tenant durumu ve workspace grant'leri tek Postgres sorgusunda tenant RLS kapsamından okunur. Üyelik yoksa, aktif değilse veya tenant silinmişse sonuç `null` olur. Aktif üyenin tenant'ı askıya alınmışsa `tenant.suspended` oluşur.
- Sonuç aynı istek ve doğrulanmış kullanıcı/tenant çifti için paylaşılır. Üyelik, rol, workspace, grant veya tenant durumu değişikliği olayı alındığında istek önbelleği temizlenir. Yeni istekler Postgres'ten okur.
- API anahtarları `scopes` listesiyle sınırlıdır; anahtarı oluşturan kullanıcının izinlerinin alt kümesi olmak zorundadır.

### 2.6 Outbox ve işler

- `tx.emit(type, data, { subject })` çağrısı aynı transaction'da `core.outbox`'a yazar ve commit sonrası `NOTIFY wf_outbox` gönderir.
- Dağıtıcı tek seferde 500 satır alır (`FOR UPDATE SKIP LOCKED`), her eşleşen abone için `evt.<consumer>` işi oluşturur.
- Tüketici sarmalayıcısı, etkin abonelik ve tenant kontrolünden sonra `event_consumptions` kaydını `INSERT ... ON CONFLICT DO NOTHING RETURNING` ile almaya çalışır. Kaydı alan handler'ı aynı transaction'da çalıştırır. Eşzamanlı teslim kaydı bekler ve başarılı önceki teslimi atlar. Hata veya iptal kaydı ve işlem içi yazımları geri alır.

### 2.7 Audit (temel)

`audit` eklentisi (çekirdek güven seviyesinde) tüm çekirdek event'lere abone olur ve `core.audit_log`'a yazar; ayrıca kimlik olayları (giriş, başarısız giriş, MFA, oturum iptali) `identity` servisi tarafından doğrudan yazılır. `seq` tenant başına artar (`SELECT ... FOR UPDATE` yerine `core.audit_seq` sequence tablosu). Hash zinciri Faz 7.

Kurulumda onaylanan `audit:capture` cephesi, eklentiyi çekirdek olaylarının tenant etkinliğinden bağımsız tüketicisi olarak kaydeder. Tüketim işçisi olay zarfının gerçekleşme zamanı, aktör, eylem ve özne alanlarını denetim kaydına aktarır. Olay verisini ve IP adresini eklemez. Kaynak olay kimliği tekildir. Denetim yazımı ve tüketim kaydı aynı transaction'da tamamlanır. `audit` eklentisi API ve işçi dağıtımlarının onaylı çekirdek kurulum listesine eklenir.

Yönetim kimliği denetim kayıtları platform kapsamındadır. `auth.login.accepted` birincil kimliğin kabulünü ve MFA beklenip beklenmediğini kaydeder. `auth.login.failed` şifre veya tarayıcı onayıyla gönderilen magic link doğrulamasındaki başarısızlığı kaydeder. Bilinmeyen kimlikte aktör system ve özne kimliği null olur. `auth.mfa.enrolled`, `auth.mfa.verified` ve `auth.mfa.failed` doğrulanmış oturumdaki TOTP kurulumunu ve giriş faktörü sonuçlarını kaydeder. `auth.session.revoked` çıkış veya sistem iptalini, `auth.sessions.revoked` ise yeni TOTP faktörü veya yerel parola değişikliğinde seçilen toplu iptali kaydeder. `auth.session.tenant_selected` doğrulanan tenant seçimini kaydeder.

`auth.mfa.enrollment_started`, bekleyen TOTP faktörü oluşturulduğunda veya yeni kurulumla değiştirildiğinde aynı transaction'da yazılır. Aktör hesap, özne kurulumu açan oturum ve veri `{ method: 'totp' }` olur. Aynı oturum kendi geçerli bekleyen kaydını yeniden aldığında olay tekrarlanmaz.

`auth.mfa.removed`, faktör kaldırma ve toplu oturum iptaliyle aynı transaction'da yazılır. Aktör hesap, özne isteği yapan oturum ve veri `{ method: 'totp', revokedSessions }` olur. Geçersiz veya kullanılmış kod `auth.mfa.failed` kaydında `stage: 'removal'` olarak işaretlenir.

Durum değişikliği ve audit kaydı aynı transaction'da yazılır. Başarısız doğrulamada denetim kaydı kimlik durumu değiştirilmeden commit edilir. Kimlik kayıtlarında e-posta, istek IP'si, kullanıcı aracısı, şifre, token, TOTP sırrı veya doğrulama kodu bulunmaz. Şema, CSRF veya kota kontrolünde reddedilen istekler ve link önizlemeleri kimlik doğrulama sonucu üretmez.

### 2.8 Faz 1'de eklenen ek tablo

```sql
core.rate_limit_buckets (
  key text NOT NULL, window_start timestamptz NOT NULL, count int NOT NULL,
  PRIMARY KEY (key, window_start)
)  -- RLS yok; eski pencereler 1 saatte bir silinir
```

Sayaçlar aynı milisaniyede kabul edilen istekleri aynı satırda birleştirir. Postgres saati, anahtara özel transaction kilidi alındıktan sonra okunur. Birden fazla süreç aynı sınırı paylaşır. Worker, açılışta ve saatlik olarak en uzun yapılandırılmış pencerenin dışındaki sayaçları temizler. Varsayılan en uzun pencere bir saattir ve aynı kurulumun süreçlerinde ortak olmalıdır.

## 3. Görevler

### P1-T01 — Monorepo iskeleti ve @oxog spike'ı
- [x] Durum
- Bağımlılık: —
- Referans: `02-conventions.md §1, §8, §9, §10`, `01-architecture.md §6`
- Dosyalar: kök `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tooling/tsconfig/*`, `tooling/eslint-config/*`, `tooling/codeguardian-rules/*`, `docker-compose.dev.yml`, `.github/workflows/ci.yml`, `docs/adr/0001-*.md`…
- İş:
  - pnpm workspaces, Turborepo pipeline'ları (`build`, `test`, `lint`, `typecheck`), `pnpm verify`.
  - Ortak tsconfig (strict ayarlar), ESLint flat config, vitest workspace yapılandırması.
  - `@oxog/codeguardian` kuralları: `01-architecture.md §6` import tablosu, kernel/schema/engine'de @oxog dışı runtime bağımlılık yasağı, `console.log` yasağı.
  - `docker-compose.dev.yml`: Postgres (son kararlı majör), Mailpit (geliştirme SMTP).
  - **Spike:** aşağıdaki her paket için 30-60 satırlık deneme kodu `tooling/spikes/` altında, sonuç ADR olarak:
    - `@oxog/plugin`: topolojik sıra, async lifecycle, isolate hata stratejisi
    - `@oxog/emitter`: wildcard, async emit
    - `@oxog/i18n`: ICU çoğul/select desteği
    - `@oxog/kairos`: saat dilimi ve `YYYY-MM-DD` aritmetiği
    - `@oxog/dragkit` React adaptörü: iç içe sortable, klavye eklentisi, grid
    - `@oxog/statekeeper`: command stratejisi ile özel inverse op desteği
    - `@oxog/spark` ile Hono karşılaştırması: TypeScript tipleri, streaming body (tus için), WebSocket upgrade, SSE
  - Eksik bulunan her özellik için ADR'de "pakete eklenecek" notu.
- Kabul kriterleri:
  - Boş bir `packages/example` ile `pnpm verify` yeşil.
  - Kural ihlali içeren örnek dosya ile `pnpm verify` kırmızı (codeguardian çalışıyor).
  - Spike ADR'leri yazılmış, her biri `Durum: Kabul edildi` veya `Önerildi`.
- Doğrulama: `pnpm verify` Node ve Chromium'da geçer. `packages/example` altına eklenen geçici `console.log` örneği doğrulamayı `wrongform/no-console-log` kuralıyla durdurur. Paket denemeleri ve eksikler ADR 0002–0008'de kayıtlıdır.

### P1-T01a — ICU mesaj desteğini doğrulama

- [x] Durum
- Bağımlılık: P1-T01
- Referans: `02 §6, §8`, `ADR 0004`, `ADR 0123`
- Dosyalar: `tooling/spikes/i18n.test.ts`, `tooling/vendor/*`, `package.json`, `pnpm-lock.yaml`, `apps/admin/{package.json,locales/*,src/pages/auth/totp.tsx}`, `deploy/smoke-browser.mjs`
- İş: ICU düzeltmesi içeren `@oxog/i18n` arşivi ve eşleşen React bağlayıcısını kilitle. Yönetim arayüzünde kurtarma kodu sayısını ICU mesajıyla göster.
- Kabul kriterleri: Genel argüman adları, dile özgü çoğul kategorileri, iç içe seçim ve yedek dil çalışır. Mevcut mesajlar korunur. Chromium gerçek kurtarma kodu sayısını okur.
- Doğrulama: 0.1.3 arşivleri temiz kurulum, React 19 ve NodeNext ile doğrulandı. WrongForm için `pnpm verify --maxWorkers=2` 1.266, `pnpm test:db --maxWorkers=2` 51 testle geçti. Temiz üretim imajı Chromium ile kurtarma kodu sayısını gösterdi ve yeniden başlatma sonrası Mailpit bağlantısıyla giriş yaptı.

### P1-T01b — DragKit React klavye taşıması

- [x] Durum
- Bağımlılık: P1-T01
- Referans: `02 §7–§8`, Faz 2 §2.6, `ADR 0006`
- Dosyalar: `tooling/spikes/dragkit.browser.test.tsx`, `tooling/vendor/*`, `package.json`, `pnpm-lock.yaml`
- İş: Klavye sensörünü React sağlayıcısına bağlayan @oxog/dragkit düzeltmesini doğrula. Ok tuşları görünür ve etkin hedefi gerçek geometriye göre seçer.
- Kabul kriterleri: Chromium klavye ile alıp iki eksende hareket ettirir ve bırakır. İç içe listeler arasında taşıma ve iptal çalışır. Odak korunur ve iki sağlayıcının öğeleri birbirine karışmaz.
- Doğrulama: DragKit 1.0.2, 788 paket testi, tip, lint ve boyut sınırlarını geçti. Arşiv temiz derlemede bayt düzeyinde yeniden üretildi. `pnpm verify --maxWorkers=1` 1.267 testle geçti ve iki Chromium klavye senaryosunu kapsadı.

### P1-T01c — DragKit pointer ve grid doğrulaması

- [x] Durum
- Bağımlılık: P1-T01b
- Referans: `02 §7–§8`, Faz 2 §2.6, `ADR 0006`
- Dosyalar: `tooling/spikes/dragkit.browser.test.tsx`, `tooling/vendor/*`, `package.json`, `pnpm-lock.yaml`
- İş: React adaptöründe pointer ile iç içe listeye giriş ve çıkışı ve iki eksenli grid yer değişimini doğrula.
- Kabul kriterleri: Gerçek pointer hareketi doğru hedefin kimliğini ve konteyneri bildirir. Grid öğelerinin görsel konumu doğru satır ve kolonu izler.
- Doğrulama: DragKit 1.0.3 için 788 paket testi, katı NodeNext doğrulaması ve bayt düzeyinde arşiv tekrarı geçti. WrongForm `pnpm verify --maxWorkers=1` 1.269 testle geçti. Dört Chromium senaryosu pointer ve klavye ile bırakma hedeflerini ve iki eksendeki görsel yer değiştirmeyi doğruladı. Kilit kurulumu için altı yeni npm sürümünün yayın yaşı yalnız doğrulama sırasında geçici olarak istisna tutuldu.

### P1-T02 — `@wrongform/schema`
- [x] Durum
- Bağımlılık: P1-T01
- Referans: `04-form-schema.md` (tamamı), `02-conventions.md §3`
- Dosyalar: `packages/schema/src/{types,validators,ids,text,migrations/index,checks/structural,fragment}.ts`
- İş:
  - Tüm tipler (`04 §2–§12`) ve karşılık gelen vld şemaları. `v.infer` ile tiplerin şemalardan türediği bir tip testi (tipler ve şemalar ayrışamaz).
  - `ids.ts`: ULID + önek (tarayıcı uyumlu).
  - `text.ts`: `resolveText(text, locale, defaultLocale)`, interpolasyon şablonlarını (`{{ ... }}`) ayrıştırma (değerlendirme engine'de).
  - Migrasyon zinciri altyapısı (`migrateSchema(raw): Result<FormSchema, Issue[]>`), şimdilik sadece v1.
  - Yapısal denetimler: `node.orphan`, `node.multi_parent`, `key.duplicate`, `key.invalid`, `text.missing_default`, `text.missing_translation`, `schema.invalid`.
  - `fragment.ts`: blok fragment'ını forma eklemek için id yeniden üretme + key çakışma çözümü (`04 §11`).
  - `emptySchema(locale)` ve `04 §14` örneğinin fixture'ı.
- Kabul kriterleri:
  - `04 §14` örneği şemadan geçer; her yapısal denetim için en az bir olumlu ve bir olumsuz test.
  - Paket tarayıcı ortamında (vitest `environment: 'happy-dom'` veya Playwright) ve Node'da aynı testleri geçer.
  - Satır kapsamı ≥ %95.
- Doğrulama: Node ve Chromium aynı 27 schema testini geçer. `pnpm verify` satır kapsamı %97,95 ölçer ve %95 altını reddeder.

### P1-T03 — Engine: lexer, parser, AST
- [x] Durum
- Bağımlılık: P1-T02, P1-T03a
- Referans: `05-expression-language.md §2, §5, §8`
- Dosyalar: `packages/engine/src/expr/{lexer,parser,ast,printer,errors}.ts`
- İş:
  - Elle yazılmış lexer ve Pratt/recursive-descent parser; konumlu hata mesajları (`{ message, start, end }`).
  - AST tipleri (`Literal`, `List`, `Ref`, `ContextRef`, `Member`, `Index`, `Unary`, `Binary`, `Logical`, `Ternary`, `Call`).
  - `printer.ts`: AST → kanonik kaynak (AI çıktısını normalize etmek ve round-trip testleri için).
  - Limitler: uzunluk 2.000, derinlik 32.
- Kabul kriterleri:
  - Gramerdeki her üretim için test; öncelik tablosu testleri.
  - Property test: rastgele AST → print → parse → aynı AST (fast-check, 10.000 örnek).
  - Hatalı girdilerde exception yok; `Result` döner.
- Doğrulama: 10.000 gidiş-dönüş örneği ve konumlu hata testleri Node ve Chromium'da geçer. Engine ifade ayrıştırıcısı satır kapsamı %99,08.

### P1-T03a — Üslü sayısal literalleri kanonik biçime yaz

- [x] Durum
- Bağımlılık: P1-T03
- Referans: `05-expression-language.md §2`
- Dosyalar: `packages/engine/src/expr/{printer.ts,printer.test.ts}`
- İş: Yazdırma sırasında üslü gösterimli sayısal literalleri ondalık biçime aç; işareti koru.
- Kabul kriterleri: `-1e-7` yazdırıldığında `-0.0000001` çıkar. Yazılan kaynak yeniden ayrıştırıldığında aynı sayısal değeri verir.
- Doğrulama: Yazdırılan kaynak, düzeltme öncesi `-0.00000-1` gibi ayrıştırılamayan biçim üretti. Düzeltme sonrası Node ve Chromium projelerinde 39 ifade testi geçti; eski yazıcıyla yeni test kırmızıya düşüyor.

### P1-T04a — Engine: bağımlılık grafiği ve desen denetimi
- [x] Durum
- Bağımlılık: P1-T03
- Referans: `05 §7, §9.3`
- Dosyalar: `packages/engine/src/analysis/{graph,regex-safety}.ts`
- İş: Hücreler için topolojik sıra ve ters bağımlılıkları üret. Döngünün hücrelerini oluşan sırayla göster. Desenlerin yayın denetimini `matches` ve pattern validator tarafından paylaşılabilir kıl.
- Kabul kriterleri: Kendine dönen ve dolaylı kenarlar kapalı yol olarak raporlanır. Geçerli desenler kabul edilir. İç içe niceleyici, geri referans, lookbehind, hatalı sözdizimi ve 200 karakterin üstündeki desenler reddedilir.

### P1-T04 — Engine: statik analiz
- [x] Durum
- Bağımlılık: P1-T04a
- Referans: `05 §3, §4, §7, §9.3`, `04 §13`
- Dosyalar: `packages/engine/src/analysis/{refs,types,analyze-form}.ts`
- İş:
  - Referans çıkarımı (kapsam farkındalıklı: repeat içi `$item`, `$parent`).
  - Tip çıkarımı ve denetimi: alan tiplerinin `exprType`'ı `EngineRegistry` üzerinden; fonksiyon imzaları.
  - Hücre grafiği (`05 §9.1`, `§9.3` kenar kuralları), döngü tespiti (döngüyü okunabilir sırayla raporla), topolojik sıra.
  - `matches` ve `core-validators/pattern` için regex güvenlik denetimi (`05 §7`).
  - `analyzeForm(schema, registry)` → `FormAnalysis` (hücreler, sıra, tipler, tanılamalar) ve yayın denetim kodları: `expr.syntax`, `expr.unknown_ref`, `expr.type`, `expr.cycle`, `expr.regex_unsafe`, `page.unreachable`, `required.never_visible` (sezgisel: `visible` ifadesi sabit `false`'a indirgeniyorsa).
- Kabul kriterleri:
  - Döngü örnekleri (doğrudan, dolaylı, görünürlük üzerinden) yakalanır ve mesaj döngüyü listeler.
  - 500 node'luk üretilmiş formda `analyzeForm` < 50 ms. Ölçüm bir ısınmanın ardından yedi çağrının ortanca süresidir.
- Doğrulama: Doğrudan, dolaylı ve görünürlük kaynaklı çevrimler ile 500 alanlı performans testi Node ve Chromium'da geçer.

### P1-T05a — Engine: mantık, matematik, liste ve takvim
- [x] Durum
- Bağımlılık: P1-T03
- Referans: `05 §4.1, §6`
- Dosyalar: `packages/engine/src/stdlib/{logic,math,list,date,types,index}.ts`
- İş: `ExprFunctionDef` çağrı sözleşmesini ve mantık, matematik, liste ve takvim fonksiyonlarını uygula. Tembel liste argümanlarına öğe kapsamını ver.
- Kabul kriterleri: Fonksiyon tablosu, tembellik, liste sınırı ve saflık testleri ile takvim farkı için `diffDays(addDays(d, n), d) == n` (−10.000..10.000) geçer.

### P1-T05 — Engine: standart kütüphane
- [x] Durum
- Bağımlılık: P1-T05a
- Referans: `05 §4.1, §6, §7`
- Dosyalar: `packages/engine/src/stdlib/{text,money,file,label,pattern}.ts`, `stdlib/index.ts`
- İş:
  - Metin, para, dosya ve etiket fonksiyonlarını `ExprFunctionDef` biçiminde ekle. `lower`/`upper` form dilini kullanır.
  - Yayın denetiminden geçen `matches` desenlerini iş bütçesi olan bir eşleştirici ile çalıştır.
- Kabul kriterleri:
  - Her fonksiyon için tablo tabanlı testler; null davranışı testleri.
  - Saflık testi (test kit'teki saflık denetiminin erken sürümü).
- Doğrulama: Standart fonksiyonlar Node ve Chromium'da null, dil, sınır ve deterministik çıktı testlerinden geçer. Unicode desen eşleştirmesi geçersiz desen, uzun girdi ve iş bütçesi durumlarını kapsar.

### P1-T06a — Engine: ifade yorumlayıcısı
- [x] Durum
- Bağımlılık: P1-T04, P1-T05
- Referans: `05 §3, §4.1, §6.1, §8`
- Dosyalar: `packages/engine/src/runtime/{interpreter,budget}.ts`
- İş: AST değerlendirmesini, kısa devreyi, tembel çağrıları ve ortak değerlendirme bütçesini uygula.
- Kabul kriterleri: Geçerli ifade, null yayılımı, kapsam, kısa devre, yabancı fonksiyon hatası ve bütçe testleri Node ile Chromium'da aynı sonucu verir.
- Doğrulama: Yorumlayıcı ve statik datetime tipi entegrasyonu, paylaşılan bütçe dahil Node ile Chromium'da geçer.

### P1-T06b — Engine: form durumu ve artımlı hücreler
- [x] Durum
- Bağımlılık: P1-T06a
- Referans: `05 §9.1–9.4, §11`, `04 §6.1`
- Dosyalar: `packages/engine/src/runtime/{cells,form-engine,visibility,repeat}.ts`
- İş: Hücreleri örnekle, repeat satırlarını sakla, değişen etkin sonuçlardan bağımlı hücrelere ilerle ve değişiklikleri abonelere bildir.
- Kabul kriterleri: Örnek formda görünürlük, varsayılan değer ve 0→3→1→2 tekrar verisi doğrulanır. 500 node'luk formda tek değişiklik < 5 ms ve tam değerlendirme < 50 ms.

### P1-T06c — Engine: gezinme ve gönderim doğrulaması
- [x] Durum
- Bağımlılık: P1-T06b
- Referans: `05 §9.5–9.6, §11`, `04 §5, §9`
- Dosyalar: `packages/engine/src/runtime/{navigation,validation,collect,interpolate,form-engine,cells}.ts`
- İş: Wizard geçmişi, yerel doğrulama sırası, etkin gönderim izdüşümü ve metin interpolasyonunu uygula.
- Kabul kriterleri: Örnek formda dal atlama, geriye gezinme ve özet çalışır. Sunucu modu ulaşılabilir sayfaları ham girdilerden yeniden hesaplar.

### P1-T06 — Engine: değerlendirici
- [x] Durum
- Bağımlılık: P1-T06c
- Referans: `05 §9, §10, §11`, `04 §5, §6.1, §6.2, §9`
- Dosyalar: `packages/engine/src/runtime/{cells,form-engine,options,remote,validation}.ts`, `tooling/size-limit/engine.ts`, `.github/workflows/ci.yml`
- İş:
  - Seçenek filtreleme (`optionsFilter`, dataset `filter` için `$row` bağlamı; seçenek listesini getiren kısım engine dışında, engine sadece filtreler).
  - `$remote` durumu ve son doğrulama. Paket boyutu kapısı ve tam form motoru kabul senaryoları.
- Kabul kriterleri:
  - `04 §14` örneği üzerinde senaryo testleri: evli/bekar, çocuk sayısı 0→3→1→2 (veri korunması), gezinme atlaması, özet.
  - 500 node'luk formda tek değişiklik < 5 ms; tam değerlendirme < 50 ms.
  - Engine bundle'ı (stdlib dahil) < 25 KB gzip (CI'da `size-limit` benzeri kendi scriptimizle ölçülür).
  - Satır kapsamı ≥ %95.
- Doğrulama: §14 senaryosu, kaynak değişimleri ve uzak doğrulama sonuçları Node ve Chromium'da geçer. CI'da ESM boyut kapısı etkin. Derleyici, desen eşleyici ve çalışma zamanının iç üyeleri küçültülebilir JavaScript özel alanları kullanır. Ölçülen paket 24.927 bayttır.

### P1-T07a — Kernel: kayıtlar ve istek bağlamı
- [x] Durum
- Bağımlılık: P1-T02
- Referans: `01 §5`, `02 §3–§4`, `06 §4`, bu dosya §2.1
- Dosyalar: `packages/kernel/src/{index,ids,errors}.ts`, `registry/*`, `context/*`, `services/*`
- İş: Katkı ve servis kayıtlarını, tenant filtresini, istek bağlamını, ULID girişini ve Problem Details eşlemesini uygula.
- Kabul kriterleri: Çakışma ve donma testleri, tenant ve eşzamanlı istek izolasyonu, problem yanıtında iç detayların gizlenmesi. Kernel satır kapsamı ≥ %95.

### P1-T07b — Kernel: eklenti manifesti
- [x] Durum
- Bağımlılık: P1-T07a
- Referans: `01 §4, §9`, `06 §2, §4, §9`
- Dosyalar: `packages/kernel/src/plugins/{manifest,permissions}.ts`, `packages/kernel/src/index.ts`
- İş: Dağıtım manifestini ve izin bildirimlerini vld ile doğrula. Hatalı manifestin başlatma aşamasına geçmesini önle.
- Kabul kriterleri: Yerelleştirilmiş manifest, contribution katalog adları, izin biçimleri ve entry ile SRI eşleşmesi test edilir. Kernel satır kapsamı ≥ %95.

### P1-T07c — Kernel: eklenti izin bağlamı
- [x] Durum
- Bağımlılık: P1-T07b
- Referans: `06 §4, §7, §9, §11`, bu dosya §2.1
- Dosyalar: `packages/kernel/src/plugins/{context,permissions}.ts`, `packages/kernel/src/index.ts`
- İş: Sunucu katkıları, servisler ve lifecycle kayıtları için izinli bağlam. Setup sonunda kayıt kapatma ve eklenti kapandığında bağlamı iptal etme.
- Kabul kriterleri: Bildirilmemiş ve istemciye özel registry erişimi reddedilir. Yetki, bildirim ile kurulum onayının kesişimidir. Tutulan bağlam ve metot referansları iptalden sonra çalışmaz.

### P1-T07d — Kernel: eklenti yaşam döngüsü
- [x] Durum
- Bağımlılık: P1-T07c
- Referans: `01 §4, §9`, `06 §7`, bu dosya §2.1
- Dosyalar: `packages/kernel/src/plugins/host.ts`, `packages/kernel/src/index.ts`
- İş: Manifesti ve sunucu setup fonksiyonu verilen eklentileri @oxog/plugin ile bağımlılık sırasına al. Setup ve başlangıcı ayrı yürüt. Platform hatasında kayıtları geri al ve bağımsız eklentileri başlat. Çekirdek eklenti hatasında açılışı reddet.
- Kabul kriterleri: Döngü hatası, eksik ve başarısız bağımlılık, kayıtların dondurulması, ters kapanış sırası ve hata sonrası geri alma test edilir.

### P1-T07e — Kernel: eklenti kurulumlarını doğrulama
- [x] Durum
- Bağımlılık: P1-T07d
- Referans: `01 §4, §9`, `06 §2, §9`, bu dosya §2.2
- Dosyalar: `packages/kernel/src/plugins/{loader,manifest}.ts`, `packages/kernel/src/index.ts`
- İş: Kurulu npm paketlerini ve kilit dosyasını keşfet. Kurulum, paket ve dağıtım manifesti kimliğini, onayları ve bundle hash'lerini karşılaştır.
- Kabul kriterleri: Test paketleri çalıştırılmadan doğrulanır. Değişmiş paket, hash ve onay reddedilir. Çekirdek kaynağı doğrulanır.

### P1-T07f — Kernel: eklenti sürüm uyumu ve sunucu girişi
- [x] Durum
- Bağımlılık: P1-T07e
- Referans: `01 §4, §9`, `06 §2, §7`, bu dosya §2.1
- Dosyalar: `packages/kernel/src/index.ts`, `plugins/{versions,loader,host,manifest}.ts`
- İş: Kurulum sonuçlarından `engine` ve `dependsOn` aralıklarını doğrula. Sunucu modülünü kernel başlatma zincirine bağla.
- Kabul kriterleri: Uyumsuz ve bozuk platform eklentisi `failed`; çekirdek hatası açılışı reddeder. Modüller bağımlılık sırasıyla değerlendirilir.

### P1-T07 — Kernel: eklenti yükleme ve geliştirme modu
- [x] Durum
- Bağımlılık: P1-T07f
- Referans: `01 §4, §9`, `06 §2, §4, §7, §9`, bu dosya §2.1
- Dosyalar: `packages/kernel/src/index.ts`, `plugins/*`, `registry/registry.ts`
- İş:
  - Geliştirme modunda eklenti yeniden yükleme (unregister + tekrar setup).
- Kabul kriterleri:
  - Yeniden yüklemede hedefin ve tüketicilerinin eski katkıları, servisleri ve lifecycle kayıtları temizlenir. Bağımsız eklentiler çalışmaya devam eder. Uygun olmayan paket veya döngü çalışan kurulum kapatılmadan reddedilir.
  - Kapsam ≥ %95.

### P1-T07ga — Kernel: konfigürasyon şeması
- [x] Durum
- Bağımlılık: P1-T07e
- Referans: `01 §4`, `02 §8`, bu dosya §2.2
- Dosyalar: `packages/kernel/src/config/schema.ts`, `packages/kernel/src/index.ts`
- İş: `WrongformConfig` vld şemasını ve hassas değerleri taşımayan hata modelini hazırla.
- Kabul kriterleri: Tam ve asgari geçerli ayarlar kabul edilir. Protokol, anahtar, proxy, sayı ve eklenti kurulum hataları ayrıştırılır.

### P1-T07gb — CLI ile TypeScript dağıtım dosyası

- [x] Durum
- Bağımlılık: P1-T07ga, P1-T16j
- Referans: `01 §3–§4`, `02 §8`, `ADR 0075`
- Dosyalar: `apps/server/{package.json,src/{cli,serve-cli}.ts}`, `packages/postgres/src/serve-cli.integration.test.ts`, `pnpm-lock.yaml`, `README.md`
- İş: Açık `--config-file` yolundaki `.ts` ve `.mts` dağıtım dosyalarını yayımlanan `@oxog/config` ile yükle. Mevcut JSON girişini ve ayar doğrulamasını koru.
- Kabul kriterleri: Yayımlanan paket TypeScript varsayılan export'unu yükler. Derlenmiş CLI JSON ile API, `.ts` ile worker ve `.mts` ile birleşik modda hazır olur. Başarısız modül içeriği veya ayar değerleri kullanıcı hatasına yazılmaz.
- Doğrulama: Config `2.0.0` ile API, worker ve birleşik mod gerçek PostgreSQL rolleriyle çalıştı. Hatalı TypeScript kaynağının içeriği CLI çıktısına yazılmadı. `pnpm verify --maxWorkers=2` 1.242 testle geçti.

### P1-T07g — Kernel: konfigürasyon
- [x] Durum
- Bağımlılık: P1-T07ga, P1-T07gb
- Referans: `01 §4`, `02 §8`, bu dosya §2.2
- Dosyalar: `packages/kernel/src/{config/*,index}.ts`, `apps/server/src/{cli,serve-cli}.ts`, `packages/postgres/src/{serve-cli.integration.test,installation-cli-test-fixture}.ts`, paket bağımlılıkları ve dağıtım belgeleri
- İş: `WrongformConfig` vld şeması, `wrongform.config.ts`, `WRONGFORM_*` yükleme ve doğrulama.
- Kabul kriterleri: Dosya ve env girdileriyle açılış, varsayılanlar ve geçersiz ayar hataları test edilir.
- Doğrulama: EnvGuard `1.0.1` arşiviyle dosya ve ortam ayarları, şema varsayılanları ve hatalı girdiler doğrulanır. Derlenmiş CLI gerçek PostgreSQL üzerinde JSON, `.ts`, `.mts` ve yalnız ortam değişkenleriyle başlar. Bkz. `ADR 0057`, `ADR 0123`.

### P1-T08 — Kernel: hook pipeline
- [x] Durum
- Bağımlılık: P1-T07
- Referans: `06 §5`
- Dosyalar: `packages/kernel/src/hooks/*`, `packages/kernel/src/{index,errors}.ts`, `plugins/{host,context,loader}.ts`, `packages/plugin-sdk/src/hooks.ts`
- İş:
  - `HookMap` tip haritası (tüm katalog, Faz 1'de çağrılmayanlar dahil), `HookPipeline.run`.
  - Öncelik, veto, 200 ms uyarı, 2 sn zaman aşımı, `failMode`.
  - Tenant'ta etkin olmayan eklentilerin handler'larını atlama. Setup sırasında izinli kayıt ve eklenti kapanışında temizleme.
- Kabul kriterleri: öncelik sırası, veto yayılımı, zaman aşımı (fake timers), failMode open/closed testleri.

### P1-T09a — Postgres başlangıç migration'ı ve RLS
- [x] Durum
- Bağımlılık: P1-T07
- Referans: `03-data-model.md §1–§4, §10, §11`, bu dosya §2.8
- Dosyalar: `packages/kernel/migrations/0001_core.sql`, `tooling/db-tests/*`
- İş: Faz 1 tablolarını, Postgres rollerini, tenant politikalarını, temel indeksleri ve append-only audit korumasını kur.
- Kabul kriterleri: Gerçek Postgres üzerinde tüm tenant tabloları ve özel tenant anahtarları iki tenant ve boş bağlamla sınanır. Platform audit değişikliği trigger ile reddedilir.

### P1-T09b — Kernel: Postgres bağlantıları ve tenant transaction'ı
- [x] Durum
- Bağımlılık: P1-T09a
- Referans: `03-data-model.md §1–§2`, bu dosya §2.2
- Dosyalar: `packages/kernel/src/db/{pools,tenant,platform}.ts`, `packages/postgres/src/index.ts`
- İş: postgres.js adaptörü, uygulama ve platform role bağlı havuzlar, transaction kapsamı ve `withTenant/withPlatform`.
- Kabul kriterleri: Yanlış rol reddedilir, tenant ayarı transaction sonunda temizlenir, yalnız katalogda belirtilen platform işlemleri çalışır.

### P1-T09c — Postgres: Faz 1 Drizzle şeması
- [x] Durum
- Bağımlılık: P1-T09b
- Referans: `03-data-model.md §3–§4, §10–§11`
- Dosyalar: `packages/postgres/src/schema/*`, `packages/postgres/src/index.ts`
- İş: Faz 1'in 19 tablosunu Drizzle'a aktar. RLS, bileşik tenant referansları, tekillik ve indeksleri modelle.
- Kabul kriterleri: Drizzle tablo ve kolonları 0001 SQL migration'ıyla eşleşir. FORCE RLS ve append-only trigger gerçek DB testinde doğrulanır.

### P1-T09d — Kernel: çekirdek migration koşucusu
- [x] Durum
- Bağımlılık: P1-T09c
- Referans: `03-data-model.md §1, §4`, `01-architecture.md §4`
- Dosyalar: `packages/kernel/src/db/migrate.ts`, `packages/kernel/src/index.ts`
- İş: Çekirdek migration dosyalarını sıra ve SHA-256 kaydıyla tek transaction içinde uygula. Eşzamanlı çalıştırmaları PostgreSQL advisory lock ile serileştir.
- Kabul kriterleri: Başlangıç, tekrar çağrı, değişmiş checksum, transaction rollback ve eşzamanlı ilk çalışma doğrulanır.

### P1-T09 — Kernel: eklenti migration koşucusu
- [x] Durum
- Bağımlılık: P1-T09d
- Referans: `03-data-model.md §1–§4, §10, §11`, bu dosya §2.8
- Dosyalar: `packages/kernel/src/db/*`, `packages/kernel/src/plugins/loader.ts`, `packages/kernel/src/index.ts`
- İş:
  - Çekirdek migration'larından sonra her eklentinin `migrations/` klasörünü kendi schema'sında çalıştır (`search_path` sadece o schema). Kurulum kaydını `core.schema_migrations` içinde tut.
- Kabul kriterleri:
  - Eklenti migration'ı başka schema'ya tablo oluşturamaz.
- PostgreSQL sınaması çekirdek şemayı geçici veritabanına bir kez yükler. İzinli ve reddedilen eklenti migration'ları ayrı işlemlerde sınanır. İşlemler geri alındığında eklenti şeması kalmaz.

### P1-T10a — Kernel: transactional outbox
- [x] Durum
- Bağımlılık: P1-T09
- Referans: `06 §6`, bu dosya §2.6, `03 §10`
- Dosyalar: `packages/kernel/src/events/{catalog,outbox}.ts`, `packages/plugin-sdk/src/events.ts`
- İş: Event zarfı ve sürümlü payload doğrulaması. Tenant veya platform transaction'ı içinde çalışan `tx.emit`.
- Kabul kriterleri: Geçersiz payload yazılmaz. Event ve veri değişikliği birlikte commit edilir. Rollback sonrasında event satırı ve bildirim çıkmaz.

### P1-T10b — Kernel: pg-boss ve outbox dağıtımı
- [x] Durum
- Bağımlılık: P1-T10a
- Referans: `06 §6`, bu dosya §2.6, `01 §11`
- Dosyalar: `packages/kernel/src/events/{consumers,dispatcher}.ts`, `packages/kernel/src/jobs/queue.ts`, `packages/postgres/src/pg-boss.ts`
- İş: Abonelik desenleri ve atomik pg-boss dağıtımı. LISTEN ve saniyelik taramayla dağıtıcı tetiklenir.
- Kabul kriterleri: Kuyruk yazımı başarısızsa dağıtım işaretlenmez. 10.000 event iki veya daha fazla dağıtıcıyla kayıpsız yazılır.

### P1-T10c — Kernel: transaction içinde event tüketimi
- [x] Durum
- Bağımlılık: P1-T10b
- Referans: `06 §6`, bu dosya §2.6, `03 §10`
- Dosyalar: `packages/kernel/src/events/{consumers,processor}.ts`, `packages/kernel/migrations/0003_event_consumptions.sql`, `packages/postgres/src/schema/operations.ts`
- İş: Teslim anında abonelik kapsamını ve tenant etkinliğini doğrula. Tüketim kaydı, handler yazımları ve handler'ın ürettiği event'ler tek transaction'a ait olsun.
- Kabul kriterleri: Eşzamanlı iki teslim handler'ı bir kez çalıştırır. Başarısız işlemden sonra aynı event tekrar işlenebilir. Tenant rolü sadece kendi kayıtlarına erişir.

### P1-T10d — Kernel: kalıcı event yeniden denemeleri
- [x] Durum
- Bağımlılık: P1-T10c
- Referans: `06 §6.2`, `03 §10`, `07 §4.3`, bu dosya §2.6
- Dosyalar: `packages/kernel/src/events/{processor,deliveries}.ts`, `packages/kernel/src/db/{pools,tenant}.ts`, `packages/kernel/migrations/0004_event_deliveries.sql`, `packages/postgres/src/{index,schema/operations}.ts`
- İş: pg-boss teslim girişinde tenant kapsamlı teslim kaydı kullan. Handler'ın transaction savepoint'i ile tekrar deneme ve dead kararını atomik tut. Platform için süre dolan teslimleri kuyruğa alma, dead kayıtları listeleme ve yeniden deneme işlemleri sun.
- Kabul kriterleri: Dokuz gecikme sırasıyla uygulanır, onuncu handler hatası dead durumuna geçer. Yinelenen ve eski nesil işler handler'ı çağırmaz. Dead kayıt platformdan yeniden denenebilir.

### P1-T10e — Kernel: pg-boss event worker'ı
- [x] Durum
- Bağımlılık: P1-T10d
- Referans: `06 §6.2`, `01 §11`, bu dosya §2.6
- Dosyalar: `packages/kernel/src/events/{consumers,worker}.ts`, `packages/kernel/src/jobs/queue.ts`, `packages/postgres/src/pg-boss.ts`
- İş: Tanımlı tüketiciler için kuyruk ve worker aç. Outbox dağıtımını ve zamanı gelen tekrarları aynı saniyelik tarama ile tetikle. Worker kapanışında dinleyicileri ve çalışan teslimleri bekle.
- Kabul kriterleri: Gerçek worker, outbox'tan pg-boss'a aktarılan event'i tüketir ve handler hatasından sonraki teslimi işler. Worker değişiklikleri ve kapanış testi geçer.

### P1-T10f — Kernel ve SDK: eklenti event cephesi
- [x] Durum
- Bağımlılık: P1-T10e
- Referans: `06 §6.3, §7, §9`, bu dosya §2.6
- Dosyalar: `packages/kernel/src/events/{catalog,consumers,processor,plugin-events}.ts`, `packages/kernel/src/plugins/{context,host}.ts`, `packages/kernel/src/index.ts`, `packages/plugin-sdk/src/events.ts`
- İş: Sunucu eklentisinde ad alanı, kurulum izni ve istek kapsamıyla `events.on/define/emit` sağla. Handler içinden yayınlanan event'i mevcut transaction'a bağla. Eklenti durduğunda kayıtları ve elde tutulmuş metotları iptal et.
- Kabul kriterleri: Onaysız çekirdek aboneliği başarısız olur. Eklenti kendi event'ini tanımlayıp alır. Tenant kapsamı değiştirilemez ve handler içi yayın üst event bilgilerini korur.

### P1-T10g — Kernel: süreç içi event bildirimi
- [x] Durum
- Bağımlılık: P1-T10f
- Referans: `06 §6.2`, `02 §8`, `ADR 0003`
- Dosyalar: `packages/kernel/src/events/{catalog,dispatcher,local,plugin-events}.ts`
- İş: Başarılı outbox dağıtımından sonra aynı süreçte `@oxog/emitter` ile event kimliği, türü ve tenant'ı bildir.
- Kabul kriterleri: Rollback'te bildirim yapılmaz. Tam event adıyla dinleme ve abonelikten çıkma çalışır. Dinleyici hatası dağıtımı etkilemez.

### P1-T10h — Kernel ve SDK: doğrulanmış iş tanımları
- [x] Durum
- Bağımlılık: P1-T10g
- Referans: `06 §7, §9`, `01 §11`
- Dosyalar: `packages/kernel/src/jobs/definition.ts`, `packages/kernel/src/{index,plugins/context,registry/catalog}.ts`, `packages/plugin-sdk/src/{index,jobs}.ts`
- İş: Mevcut registry içinde eklentiye ait, vld ile doğrulanmış iş tanımı oluştur. pg-boss girişinin tipli handler'a dönüşümünü ve cron için boş nesne girişini doğrula.
- Kabul kriterleri: Bozuk iş seçenekleri ve payload reddedilir. Dönüşümlü şema çalıştırıldığında handler doğrulanmış çıktıyı alır. Aynı kısa iş adı iki eklentide farklı pg-boss adları üretir.

### P1-T10 — Kernel: event tüketimi ve işler
- [x] Durum
- Bağımlılık: P1-T10h
- Referans: `06 §6, §7, §9`, bu dosya §2.6, `01 §11`
- Dosyalar: `packages/kernel/src/events/*`, `packages/kernel/src/jobs/*`, `packages/kernel/src/{index,plugins/context,plugins/host}.ts`, `packages/postgres/src/pg-boss.ts`
- İş: pg-boss sarmalayıcısı (`define/enqueue/cron`, eklenti öneki). Tüketim, dead ve yerel bildirimleri önceki alt görevlerin birleşik kabul kriterleriyle doğrula.
- Kabul kriterleri:
  - Handler iki kez tetiklense de bir kez işlenir (idempotentlik testi).
  - 10 başarısızlık → `dead`; elle yeniden deneme çalışır.
  - Kurulu eklenti tanımladığı işi gecikmeli ve tenant kapsamlı sıraya alır. Aynı anahtar iki tenant arasında çakışmaz. Cron aktif tenant'lara dağıtılır ve aynı tetikleme tekrar iş yazmaz.

### P1-T11a — Kernel: sürümlü eklenti sırları
- [x] Durum
- Bağımlılık: P1-T09
- Referans: `02 §11`, `03 §4`, `06 §2, §7, §9`
- Dosyalar: `packages/kernel/src/security/secrets.ts`, `packages/kernel/src/{index,plugins/context,plugins/host,plugins/manifest}.ts`, `packages/plugin-sdk/src/secrets.ts`
- İş: Etkin ve okunabilir sürümlere sahip anahtar halkası, tenant ve eklenti kapsamlı secret store ve izinli SDK okuma cephesi.
- Kabul kriterleri: Eski sürümle yazılmış sır yeni anahtar halkasından okunur. Yeni yazımlar etkin sürümü kullanır. Şifreli zarf kapsam değişince doğrulanmaz. SDK yalnız manifestteki yetkili sırları okur.

### P1-T11b — Kernel: doğrulanmış eklenti konfigürasyonu
- [x] Durum
- Bağımlılık: P1-T11a
- Referans: `06 §2, §7`, `03 §4`, `02 §8`
- Dosyalar: `packages/kernel/src/plugins/{config,loader,context,host}.ts`, `packages/kernel/src/index.ts`, `packages/plugin-sdk/src/config.ts`
- İş: Kurulum girdisini ve etkin tenant ayarlarını eklentinin vld şemasıyla doğrula. `ctx.config.platform/forTenant` ve tenant yazımı ekle. Tenant ayarını her erişimde PostgreSQL'den oku.
- Kabul kriterleri: Varsayılanlar uygulanır. Geçersiz config kaydedilemez. Başarılı yazımdan sonra başlayan okuma diğer kopyalarda da yeni ayarı görür. Plugin başka tenant'ın config'ini okuyamaz. Bkz. [ADR 1273](../../adr/1273-read-tenant-plugin-settings-from-postgres.md).

### P1-T11 — Kernel: eklenti KV
- [x] Durum
- Bağımlılık: P1-T11b
- Referans: `03 §4`, `06 §7, §9`, `ADR 0030`
- Dosyalar: `packages/kernel/src/plugins/{kv,context,database-names}.ts`, `packages/kernel/src/{index,db/migrate}.ts`, `packages/plugin-sdk/src/kv.ts`
- İş: `ctx.kv` (eklenti schema'sında `kv` tablosu, TTL).
- Kabul kriterleri: KV tenant ve eklenti kapsamında çalışır ve TTL süresi dolan değer okunmaz.

### P1-T12 — Kernel: güvenli fetch
- [x] Durum
- Bağımlılık: P1-T07
- Referans: `02 §11`, `06 §9`
- Dosyalar: `packages/kernel/src/security/{safe-fetch*,address-policy,pinned-transport}.ts`, `packages/kernel/src/{index,plugins/context*}.ts` ve paket bağımlılıkları
- İş: `@oxog/requestkit` tabanlı; host allowlist eşleşmesi; DNS çözümleme sonrası IP denetimi (özel, loopback, link-local, CGNAT, metadata, IPv6 ULA/link-local); yönlendirmelerde her adımda tekrar denetim (en fazla 5); zaman aşımı; yanıt boyutu limiti (varsayılan 10 MB).
- Kabul kriterleri: `127.0.0.1`, `169.254.169.254`, `[::1]`, `10.0.0.1`'e çözülen alan adları ve yönlendirmeler reddedilir.
- Doğrulama: RequestKit `1.1.0` arşiviyle adres politikası, her yönlendirmede yeniden denetim, boyut sınırı, zaman aşımı, iptal ve TLS doğrulaması test edilir. Bkz. `ADR 0043`, `ADR 0123`.

### P1-T13a — SDK: kaynak manifesti ve girişler
- [x] Durum
- Bağımlılık: P1-T07, P1-T08
- Referans: `06 §1, §2, §7, §8`
- Dosyalar: `packages/plugin-sdk/src/{manifest,server,runtime,builder,print,types,index,client}.ts`, `packages/plugin-sdk/package.json`, `packages/kernel/src/kernel-foundation.test.ts`
- İş: Kaynak manifesti ve dört giriş için tipli tanım yardımcıları. İstemci alt yolu ve kernel katkı adlarıyla derleme denetimi.
- Kabul kriterleri: Yardımcılar kaynak manifestin literal tipini ve giriş fonksiyonlarının kimliğini korur. İstemci alt yolu sunucu girişini içermez.

### P1-T13b — SDK: paylaşılan katkı tanımları
- [x] Durum
- Bağımlılık: P1-T13a
- Referans: `06 §3, §4, §8`, `05 §6.1`, `phase-3 §2.6`
- Dosyalar: `packages/plugin-sdk/src/{define,types,server,runtime,builder,print,client}.ts`
- İş: Altı paylaşılan tanım yardımcısı, tipli kayıt arayüzleri ve `FieldRendererProps`. Engine'in işlev ve alan durumu tiplerini kullan.
- Kabul kriterleri: Geçersiz alan ve validator tipi derlemede reddedilir. İfade fonksiyonu engine tarafından çağrılabilir. Sunucu ve istemci girişlerinin kayıt tipleri aynı paylaşılan tanımları kabul eder.

### P1-T13c — SDK: public API raporu
- [x] Durum
- Bağımlılık: P1-T13b
- Referans: `06` giriş ve bu dosya §4
- Dosyalar: `tooling/sdk-api/report.ts`, `packages/plugin-sdk/api.md`, kök `package.json`, `.github/workflows/ci.yml`
- İş: Derlenmiş deklarasyonlardan deterministik API raporu üret ve CI'da değişikliği denetle.
- Kabul kriterleri: Tüm public paket girişleri raporda bulunur. Deklarasyon değişip rapor güncellenmediğinde kontrol başarısız olur.

### P1-T13d — SDK: Faz 1 sunucu servis sözleşmeleri
- [x] Durum
- Bağımlılık: P1-T13c
- Referans: `06 §7, §9`, bu dosya §2.3 ve §2.4
- Dosyalar: `packages/plugin-sdk/src/{server,host-services,index}.ts`, `packages/plugin-sdk/api.md`
- İş: HTTP, ağ, SQL, log, tenant yürütme ve auth sağlayıcısı tiplerini sunucu girişine ekle.
- Kabul kriterleri: Bir auth sağlayıcısı ve bir eklenti rotası SDK üzerinden tiplenir. Doğrulanmış gövde tipi handler içinde çıkarılır.

### P1-T13e — SDK: çekirdek servis cepheleri
- [x] Durum
- Bağımlılık: P1-T13d
- Referans: `06 §7`, `07 §4.4–§4.8`, `03 §5–§8`, Faz 2 §2.11, Faz 3 §2.7 ve §2.10
- Dosyalar: `packages/plugin-sdk/src/{facades,ai,server,index}.ts`, `packages/plugin-sdk/api.md`
- İş: Form, submission, dosya, belge, bildirim ve AI gateway sözleşmelerini public tip olarak aç.
- Kabul kriterleri: Bir sunucu eklentisi çekirdek servisleri SDK üzerinden tipleyebilir. Sorgu ve AI sonuçları kaynak faz sözleşmelerini korur.

### P1-T13 — `@wrongform/plugin-sdk`
- [x] Durum
- Bağımlılık: P1-T13e
- Referans: `06-plugin-sdk.md` (tamamı)
- Dosyalar: `packages/plugin-sdk/src/{index,server,runtime,builder,print,types,client,providers,workflow,extensions}.ts`, `packages/plugin-sdk/api.md`
- İş: Tüm ctx arayüzleri (Faz 2-8 cepheleri dahil; henüz implementasyonu olmayan cepheler arayüz olarak tanımlı), public API dökümü ve CI denetimi.
- Kabul kriterleri: SDK'nın public API'si `api-extractor` benzeri kendi scriptimizle `packages/plugin-sdk/api.md`'ye dökülür ve CI'da değişiklik denetlenir.
- Kabul kriterleri: Faz 2–8 sağlayıcıları ve istemci genişletmeleri yalnız public SDK ile tiplenir.

### P1-T14a — Testing: manifest ve kayıt bağlamı
- [x] Durum
- Bağımlılık: P1-T13
- Referans: `06 §2, §4, §8–§10`
- Dosyalar: `packages/testing/src/{fake-context,fixtures,index}.ts`, `packages/kernel/src/{index,plugins/context,plugins/manifest}.ts`
- İş: Kaynak manifestten doğrulanmış dağıtım biçimi üret. Dört girişin kayıtlarını aynı izin proxy'siyle topla.
- Kabul kriterleri: Kaynak girişleri ile SRI anahtarları eşleştirilir. Bildirilmemiş katkı ve izin reddedilir. Bildirilen sunucu ve istemci kayıtları ortamıyla gözlemlenir.

### P1-T14b — Testing: uyumluluk ve saflık denetimi
- [x] Durum
- Bağımlılık: P1-T14a
- Referans: `06 §10`, `05 §6.1`
- Dosyalar: `packages/testing/src/{check,conformance,purity,samples,fixtures,index}.ts`
- İş: Manifest, yetki, şema, props geçişi, yerelleştirme ve saflık denetimini birleştir. CLI ve Vitest girişlerini aç.
- Kabul kriterleri: Beş bozuk eklenti örneği ve geçerli kontrol eklentisi beklenen sonucu verir.

### P1-T14c — Testing: React bileşen denetimi
- [x] Durum
- Bağımlılık: P1-T14b
- Referans: `06 §8, §10`
- Dosyalar: `packages/testing/src/{check,render,fixtures}.ts`, `packages/testing/package.json`
- İş: Runtime renderer, inspector ve printer'ı gerçek React ile jsdom'da çalıştır.
- Kabul kriterleri: Üç renderer modu çalışır. Hatalı inspector veya printer ilgili ortamı içeren sorun döndürür.

### P1-T14 — `@wrongform/testing`
- [x] Durum
- Bağımlılık: P1-T14c
- Referans: `06 §10`
- Dosyalar: `packages/testing/src/{conformance,test-kernel,memory-storage,fake-context,purity,fixtures,index}.ts`, `packages/kernel/src/plugins/{config,context,kv,loader}.ts`, `packages/postgres/{package.json,src/test-kernel.integration.test.ts}`, `package.json`
- İş: `runConformance(plugin)` (Faz 1'de renderer/inspector/printer kontrolleri bileşen varsa çalışır), `createTestKernel({ plugins, db?: 'memory' | 'postgres' })`, saflık denetimi, kayıt modunda ctx proxy'si.
- Kabul kriterleri: Bilerek kuralları çiğneyen 5 örnek eklenti (saf olmayan fonksiyon, bildirilmemiş izin, geçersiz defaultProps, eksik ai.description, eksik `en` mesajı) kit tarafından yakalanır.
- Kabul kriterleri: Bellek fixture'ında eklenti sırası, tenant config ve KV izolasyonu ile shutdown doğrulanır. PostgreSQL fixture'ında gerçek migration ve tenant rolü ile KV çalışır.

### P1-T15a — Eklenti paketleme ve dağıtım denetimi
- [x] Durum
- Bağımlılık: P1-T13
- Referans: `06 §1`, `01 §7`
- Dosyalar: `tooling/create-wrongform-plugin/{package.json,tsconfig.json,src/build.ts,src/build.test.ts,src/source.ts}`, `tsconfig.json`
- İş: Giriş başına ESM bundle ve SHA-256 SRI üret. Dağıtım manifestini kernel şemasıyla doğrula. Paketlenmiş girişleri conformance testine geçir.
- Kabul kriterleri: Dört giriş ayrı paketlenir. Paylaşılan React, SDK ve vld harici kalır. Değişen bundle tespit edilir. Konfigürasyon şeması sunucu export'undan yüklenir. Hazırlık geçici dosyalarla yapılır ve tamamlanan dağıtımda yalnız yayımlanmış artefaktlar kalır.

### P1-T15 — Eklenti CLI'ı ve build
- [x] Durum
- Bağımlılık: P1-T15a
- Referans: `06 §1`, `01 §7`
- Dosyalar: `tooling/create-wrongform-plugin/*`, `package.json`
- İş: `@oxog/cli` ile `wrongform-plugin new|build|dev|check`. Şablonlar: alan tipi, ülke paketi, sağlayıcı, workflow adımı. `build`: entry başına ESM bundle (paylaşılan modüller external), `plugin.json` (manifest + `integrity` SRI hash'leri + `contributes` + istemci entry listesi).
- Kabul kriterleri: `new` + `build` + `check` ile üretilen eklenti conformance'tan geçer.
- Doğrulama: Dört şablon ayrı CLI süreçlerinde `new`, `build` ve `check` adımlarından geçer. `dev`, kaynak düzenlemesinden sonra manifest SRI değerini günceller, geçici derleme dizinlerinin oluşturulması ve kaldırılması sırasında kaynak izlemeyi sürdürür ve SIGTERM ile kapanır.

### P1-T16a — `apps/server` HTTP adaptörü ve sistem uçları
- [x] Durum
- Bağımlılık: P1-T07, P1-T07ga
- Referans: `01 §5, §12`, `07 §1, §2`, `02 §4`, ADR 0008
- Dosyalar: `apps/server/{package.json,tsconfig.json,src/{index,openapi}.ts,src/http/*,src/api/schemas/*}`, `packages/kernel/src/errors.ts`
- İş: Hono adaptörü, istek kimliği, Problem Details, vld JSON sözleşmeleri, OpenAPI 3.1 belgesi ve `@oxog/health` sistem uçları.
- Kabul kriterleri: Aynı rota kataloğu HTTP ve OpenAPI yüzeyini oluşturur. `/healthz` canlılığı, `/readyz` Postgres, migration ve kritik eklenti kontrollerini yansıtır. Hata yanıtları istek kimliğini taşır ve 5xx ayrıntılarını korur.

### P1-T16b — Sunucu modları ve süreç yaşam döngüsü
- [x] Durum
- Bağımlılık: P1-T16a, P1-T07ga, P1-T10
- Referans: `01 §3, §4`, bu dosya §2.3, ADR 0008
- Dosyalar: `apps/server/{package.json,src/{main,index}.ts,src/main.test.ts,src/http/listener.ts}`, `pnpm-lock.yaml`
- İş: Başlatılmış kernel ile `api`, `worker` ve `all` modlarını çalıştır. Hono Node adaptörünü HTTP dinleyicisine bağla. Kernel'in iş ve outbox worker'larını ilgili modda aç. Sinyal ve açılış hatalarında kaynakları ters sırayla kapat.
- Kabul kriterleri: `api` HTTP açar, `worker` port açmadan iş ve outbox worker'larını başlatır, `all` ikisini yapar. Kapanış devam eden HTTP yanıtlarını bekler, süreyi aşan bağlantıları kapatır ve sonraki kaynak temizliğini sürdürür.

### P1-T16c — Eklenti istemci dosyaları ve import map
- [x] Durum
- Bağımlılık: P1-T07, P1-T15a, P1-T16a, P1-T16b
- Referans: `01 §4, §7`, `06 §2.1`, `07 §3`, ADR 0020, ADR 0054
- Dosyalar: `packages/kernel/src/{index,kernel.test}.ts`, `packages/kernel/src/plugins/{manifest,loader}.ts`, `packages/testing/src/test-kernel.ts`, `apps/server/src/http/{plugin-assets,plugin-assets.test,import-map}.ts`, `apps/server/src/index.ts`
- İş: Kernel'den hazır eklentilerin istemci girişlerini ve tenant'ta etkin girişlerin metadata'sını al. Doğrulanmış baytları sürümlü HTTP yolundan sun. Seçilen ortam, eklentiler ve dağıtımın ortak modülleri için bütünlük bilgili import map üret.
- Kabul kriterleri: GET ve HEAD sürümlü istemci paketini sunar. Sunucu girişi, başarısız eklenti ve bütünlüğü bozulmuş dosya sunulmaz. Import map tenant etkinliği, ortam seçimi ve SRI değerlerini korur. Geliştirmede yeniden derlenen giriş yeni URL alır.

### P1-T16d — Ortak tarayıcı modüllerinin dağıtımı
- [x] Durum
- Bağımlılık: P1-T16c, P1-T21
- Referans: `01 §7`, `06 §1`, `07 §3`, ADR 0054, ADR 0070
- Dosyalar: `tooling/browser-assets/*`, `apps/server/{package.json,src/index.ts,src/http/*}`, `tsconfig.json`, `pnpm-lock.yaml`
- İş: React, React DOM, JSX runtime, SDK, UI ve vld girişlerini tek üretim ESM grafiğinde paketle. Sunucu çıktısına manifesti ve dosyaları ekle. Açılışta doğrulanmış giriş ve parçaları sürümlü yoldan sun ve import map'e bütünlük değerlerini aktar.
- Kabul kriterleri: `pnpm build` sunucu dağıtımında doğrulanabilir modüller üretir. Chromium bunları import map ile yükler ve React hook kullanan bir UI bileşenini işler. Eksik veya değişen dağıtım dosyası açılışta reddedilir.

### P1-T16e — HTTP istek bağlamı ve güvenlik politikası
- [x] Durum
- Bağımlılık: P1-T07, P1-T07ga, P1-T16b, P1-T16d
- Referans: `01 §5, §7`, `02 §11`, `07 §1, §2`, bu dosya §2.3
- Dosyalar: `apps/server/src/{index,http/*}.ts`, `packages/kernel/src/{config/schema,context/request-context,errors,events/outbox}.ts`
- İş: Bağlantı eşinden istemci IP'sini çöz. Anonim ve kimliği doğrulanmış bağlamları kernel deposuna taşı. Oturum doğrulayıcısının verdiği oturuma bağlı CSRF token'ını denetle ve güvenlik başlıklarını uygula.
- Kabul kriterleri: Güvenilmeyen proxy başlığı IP'yi değiştiremez. Eşzamanlı isteklerde kernel bağlamları ayrıdır. Geçerli oturum token çiftine izin verilir ve doğrulanmış API anahtarı muaf tutulur. Normal yanıtlar ve Problem Details aynı güvenlik başlıklarını taşır.

### P1-T16f — Postgres kayan pencere ve HTTP hız sınırı
- [x] Durum
- Bağımlılık: P1-T09, P1-T16e
- Referans: `03 §3`, `07 §2`, bu dosya §2.3 ve §2.8
- Dosyalar: `packages/kernel/src/{index,security/rate-limit*}.ts`, `packages/postgres/src/rate-limit.integration.test.ts`, `apps/server/src/{main,main.test,index,http/*}.ts`
- İş: Anahtar başına Postgres işlemiyle kayan pencere hesapla. Rota politikalarını uygula, HTTP limit başlıklarını taşı ve worker yaşam döngüsüne sayaç temizliğini bağla.
- Kabul kriterleri: İki Postgres bağlantı havuzundan eşzamanlı istekler tek kotayı aşmaz. Son istekler pencere dışına çıktığında kapasite geri gelir. Rota, limit dolduğunda 429 döner ve worker yalnız pencere dışındaki eski sayaçları siler.

### P1-T16g — Admin SPA statik dağıtımı
- [x] Durum
- Bağımlılık: P1-T16c, P1-T16d, P1-T16e, P1-T16f
- Referans: `01 §5, §7`, `07 §3`, bu dosya §2.3
- Dosyalar: `apps/server/src/{index,http/*}.ts`
- İş: Yönetim dağıtımını HTTP uygulamasına bağla. Statik dosya, tarayıcı gezinmesi ve kök yönlendirmesini karşıla. SPA HTML'ine istek nonce'u ve builder import map'i yerleştir.
- Kabul kriterleri: Vite üretim çıktısı Chromium'da derin admin bağlantısından açılır. Doğrulanmış oturum kendi tenant'ının builder paketini yükler. Eksik statik dosya 404, eşleşen ETag 304 döner. Gizli, kaynak haritası ve sembolik bağlantı dosyaları sunulmaz.

### P1-T16j — Doğrulanmış ayarlarla sunucu bileşimi

- [x] Durum
- Bağımlılık: P1-T16b, P1-T16g, P1-T16h, P1-T17c, P1-T17f, P1-T18i, P1-T18j
- Referans: `01 §3–§5, §11–§12`, `07 §1–§4.3`, `ADR 0067`, `ADR 0097`
- Dosyalar: `apps/server/src/{configured-server,index,services/tenancy/{invitation-delivery,invitation-routes}}.ts`, `packages/kernel/src/index.ts`, `packages/postgres/src/configured-server.integration.test.ts`
- İş: Ayar nesnesi, mevcut Postgres bağlantıları, kuyruk ve dağıtım dosyalarıyla gerçek sunucuyu başlat. Kimliği, yönetim rotalarını, açık hazır olma kontrollerini, kapatma sırasını ve worker'ı tek girişe bağla.
- Kabul kriterleri: Gerçek Postgres ve pg-boss ile API ve ayrı worker süreç düzeni, çekirdek migration'ları, platform MFA uçları, tenant oturumu, statik dağıtım, bildirim teslimi ve başarısız başlangıçta altyapı kapanışı doğrulanır.
- Doğrulama: Postgres 19 ile API, ayrı worker ve birleşik mod çalışır. HTTP üzerinden tenant oluşturma, parola girişi ve davet doğrulanır. Eksik migration kaydı 503 döndürür. Bildirim cephesi olmayan worker teslimi yeniden denemeye bırakır. Geçersiz admin dağıtımında açılmış kuyruk kapanır.

### P1-T16k — İsteğe bağlı HTTP iz ve metrik aktarımı

- [x] Durum
- Bağımlılık: P1-T07g, P1-T16a, P1-T16b, P1-T16j
- Referans: `01 §12`, `02 §11`, bu dosya §2.2–§2.3, `ADR 0124`
- Dosyalar: `apps/server/src/{configured-server.ts,http/*,telemetry/*}`, `packages/kernel/src/config/{schema,schema.test}.ts`, `packages/postgres/src/configured-server.integration.test.ts`, `README.md`
- İş: Ayar verildiğinde HTTP span ve histogram verilerini OTLP/HTTP olarak gönder. Yalnız sabit rota metadata'sını, normalleştirilmiş yöntemi ve durum kodunu aktar. Tamponu ve ağ beklemesini sınırla. Kapanışta mevcut partiyi gönder.
- Kabul kriterleri: Gerçek HTTP toplayıcısı valid span ve histogram alır. 5xx durumu izde hata olarak görülür. Ham istek verisi aktarılmaz. Toplayıcı arızası istekleri etkilemez ve temiz kapanış tamamlanır. Worker modunda HTTP gözlemi açılmaz.
- Doğrulama: Üretim imajından çıkan iz ve histogramı OpenTelemetry Collector 0.166.0 çözdü. Gerçek HTTP testleri 5xx durumunu, sorgu ve kimlik bilgilerinin dışlanmasını, yönlendirme reddini, devre dışı toplayıcıyla yanıtı ve son parti aktarımını kapsadı. PostgreSQL bileşim testi API ve worker modlarını doğruladı.

### P1-T15aa — Eklenti derleme geçici dizinlerini yoksay

- [x] Durum
- Bağımlılık: P1-T15a
- Referans: `06 §1`
- Dosyalar: `.gitignore`, `plugins/*/.wrongform-source-*/`
- İş: Kesilen derlemede kalan geçici kaynak dizinlerini sürüm denetimine sokma.
- Kabul kriterleri: `.wrongform-source-*` desenleri yok sayılır. Depoda kalan dört geçici dizin silinir.
- Doğrulama: `git check-ignore` dört dizini de yok sayılan olarak gösterdi; dizinler silindi ve `git status` temiz.

### P1-T16 — `apps/server` kabuğu
- [x] Durum
- Bağımlılık: P1-T16g, P1-T16h, P1-T16i, P1-T16j, P1-T16k, P1-T07g, P1-T09, P1-T10, P1-T12
- Referans: `01 §3, §5, §7, §12`, `07 §1, §2`, bu dosya §2.3
- Dosyalar: `apps/server/src/{main,cli}.ts`, `http/*`, `api/schemas/*`, `openapi.ts`
- İş: modlar (`all/api/worker`), middleware zinciri, Problem Details eşleme, OpenAPI üretimi (vld `toJSONSchema`), `/healthz` `/readyz` (`@oxog/health`), statik servis, eklenti bundle servisi ve import map üretimi, OpenTelemetry (opsiyonel), graceful shutdown.
- Kabul kriterleri: `GET /api/v1/openapi.json` geçerli OpenAPI 3.1; CSRF ve güvenlik header testleri; worker modu HTTP açmaz.
- Doğrulama: Üretim imajındaki 43 rotalı OpenAPI belgesi, 2026-11-05 tarihli OpenAPI 3.1 şemasından geçti. `pnpm verify --maxWorkers=2` 1.264 testte CSRF, güvenlik başlıkları, statik dağıtım ve kapanışı kapsadı. 51 PostgreSQL testi API, birleşik ve HTTP portu olmayan worker süreçlerini doğruladı.

### P1-T16h — Eklenti HTTP rotalarının çalıştırılması

- [x] Durum
- Bağımlılık: P1-T07, P1-T16e
- Referans: `06 §7, §9`, `07 §1–§2`, `ADR 0079`
- Dosyalar: `packages/kernel/src/{index,plugins/*,registry/catalog}.ts`, `packages/testing/src/fake-context.ts`, `apps/server/src/{index,http/*}.ts`
- İş: Onaylanmış eklenti HTTP kayıtlarını kernel yaşam döngüsüne bağla ve HTTP adaptöründe eklenti öneki altında çalıştır.
- Kabul kriterleri: İzin, kayıt ömrü, yöntem ve parametre eşleşmesi, tenant etkinliği, kimlik türü, CSRF ve vld gövde ayrıştırması test edilir.
- Doğrulama: Kernel ve HTTP adaptörü testleri kapatılan ve yeniden yüklenen rotaları, ayrı tenant isteklerini, CSRF'yi ve vld çıktısını doğrular.

### P1-T16ia — Eklenti log bağlamı ve maskeleme

- [x] Durum
- Bağımlılık: P1-T07, P1-T16j, P1-T23b
- Referans: `01 §12`, `02 §11`, `06 §7`, `ADR 0121`
- Dosyalar: `packages/kernel/src/{index.ts,plugins/context.ts,logging/plugin-logger*}`, `apps/server/src/configured-server.ts`, `packages/postgres/src/audit.integration.test.ts`
- İş: `ctx.log` kayıtlarını sunucu bileşiminin verdiği yazıcıya bağla. Kernel bağlam kimliklerini ekler ve hassas alanları yazımdan önce maskeler.
- Kabul kriterleri: Eşzamanlı işler kendi bağlamlarını taşır. Eklentinin verdiği bağlam alanlarını kernel değerleri geçersiz kılar. Sır ve PII alanları iç içe de maskelenir. Kapanmış bağlamdan kayıt alınmaz. PostgreSQL olayında `example-hello`, eklenti, tenant ve korelasyon kimliğiyle yazıcıya ulaşır.
- Doğrulama: Eşzamanlı kayıt ve maskeleme birim testleri geçti. Canlı PostgreSQL olayından `example-hello` kaydı yazıcıya eklenti, tenant ve korelasyon kimliğiyle ulaştı. `pnpm verify --maxWorkers=2` 1.239, `pnpm test:db` 44 testle geçti.

### P1-T16i — Eklenti log bağlamı

- [x] Durum
- Bağımlılık: P1-T16ia
- Referans: `01 §12`, `02 §8`, `06 §7`, `ADR 0078`
- Dosyalar: `packages/kernel/{package.json,src/{index,logging/json-log-writer*}.ts}`, `apps/server/src/serve-cli.ts`, `plugins/example-hello/src/{server,registration.test}.ts`, `packages/postgres/src/audit.integration.test.ts`, `pnpm-{workspace,lock}.yaml`
- İş: Kernel'in eklenti log yazıcısını `@oxog/log` JSON taşıyıcısına ve sunucu CLI çıktı akışına bağla.
- Kabul kriterleri: Yayımlanmış Log ve Pigment arşivlerinin ESM ve CommonJS girişleri açılır. Log'un ana ve alt girişlerinin NodeNext tipleri çözülür. CLI, bağlamlı ve maskelenmiş JSON kayıtlarını stderr'e yazar. Hazır olma bildirimi stdout'ta kalır. Gerçek PostgreSQL olayından eklenti, tenant ve korelasyon kimlikleriyle JSON satırı yazılır.
- Doğrulama: Log `1.1.0` ve Pigment `1.1.0` npm arşivleriyle NodeNext ve JSON akış kontrolleri geçti. `pnpm verify --maxWorkers=2` 1.242, PostgreSQL paketi 49 testle geçti. Gerçek eklenti olayı bağlam kimlikleriyle JSON olarak işlendi.

### P1-T17a — Postgres yönetim oturumları ve HTTP kimliği

- [x] Durum
- Bağımlılık: P1-T09, P1-T16e
- Referans: `02 §11`, `03 §3`, `07 §1–§2`, bu dosya §2.4, `ADR 0080`
- Dosyalar: `packages/kernel/src/{index,kernel.test,identity/*,db/migrate.test}.ts`, `packages/kernel/migrations/0005_identity_lookup.sql`, `packages/postgres/src/{identity-sessions.integration.test,schema/identity}.ts`, `apps/server/src/{index,http/security,services/identity/*}.ts`
- İş: Doğrulanmış kimlik için hash'li yönetim oturumu üret. Kayar süreyi, iptali ve MFA durumunu Postgres'te doğrula. Oturum cookie'lerini ve HTTP güvenlik zincirinin kimlik doğrulayıcısını sağla.
- Kabul kriterleri: Token özeti, MFA izolasyonu, eşzamanlı isteklerde süre sonu ve iptal, devre dışı kullanıcı ve CSRF eşleşmesi test edilir.
- Doğrulama: Postgres 19 testlerinde özet saklama, kayan süre, MFA ve kilit beklerken iptal veya süre sonu doğrulanır. HTTP testleri bağlı CSRF değeri ve tenant izinleriyle yönetim kimliği kurar.

### P1-T17b — Şifre sağlayıcısı ve Postgres oturumuna giriş

- [x] Durum
- Bağımlılık: P1-T09, P1-T15, P1-T16f, P1-T17a
- Referans: `02 §11`, `03 §3`, `06 §7, §9`, `07 §4.1`, `ADR 0081`
- Dosyalar: `packages/kernel/src/{index,errors,identity/*,plugins/*,registry/catalog}.ts`, `packages/plugin-sdk/{src/*,api.md}`, `apps/server/src/{index,http/*,services/identity/*}.ts`, `packages/postgres/{package.json,src/passwords.integration.test.ts}`, `plugins/auth-password/*`, `package.json`, `pnpm-lock.yaml`
- İş: Birinci parti şifre sağlayıcısını public SDK ile kaydet ve HTTP girişini ortak oturum servisine bağla.
- Kabul kriterleri: scrypt, kayıt yetkisi, iki kota, başarısız kimliğin ortak yanıtı, başarılı cookie oturumu ve MFA bekleme durumu test edilir.
- Doğrulama: `pnpm test:db` kurulu eklentiyi canlı sunucuda ve Postgres 19 üzerinde çalıştırır. Geçerli oturum, geçersiz kimlik, MFA bekleme, gövde sınırı ve iki giriş kotası doğrulanır.

### P1-T17c — TOTP kaydı ve MFA ile giriş doğrulaması

- [x] Durum
- Bağımlılık: P1-T11a, P1-T15, P1-T17a, P1-T17b
- Referans: `02 §11`, `03 §3`, `06 §9`, `07 §4.1`, `ADR 0082`
- Dosyalar: `packages/kernel/src/{index,errors,identity/*,plugins/*,security/rate-limit}.ts`, `packages/plugin-sdk/{src/*,api.md}`, `apps/server/src/{index,services/identity/*}.ts`, `packages/postgres/src/{totp.integration.test,passwords.integration.test,identity-sessions.integration.test,identity-test-fixture}.ts`, `plugins/auth-totp/*`, `package.json`, `pnpm-lock.yaml`
- İş: Birinci parti TOTP eklentisini yükle. Şifre oturumundan TOTP kaydı, doğrulama ve tek kullanımlık kurtarma kodu akışını çalıştır.
- Kabul kriterleri: RFC test vektörü, şifreli sır ve hash'li kurtarma kodu, oturuma bağlı CSRF, rotasyon, eşzamanlı tekrar reddi ve platform yöneticisi ilk kaydı doğrulanır.
- Doğrulama: Canlı HTTP ve Postgres testleri şifre sonrası ilk kaydı, yönetim cookie'si rotasyonunu, TOTP ve kurtarma kodu yarışlarını, doğrulama kotasını ve eşzamanlı yeni girişin MFA durumunu kapsar.

### P1-T17d — Kuyruklu magic link ve tek kullanımlık oturum

- [x] Durum
- Bağımlılık: P1-T10, P1-T15, P1-T17a, P1-T17b
- Referans: `02 §11`, `03 §3`, `06 §9`, `07 §4.1`, `ADR 0084`
- Dosyalar: `packages/kernel/{src/{index,errors,db/migrate.test,identity/*,plugins/*,security/rate-limit}.ts,migrations/0006_magic_login_tokens.sql}`, `packages/plugin-sdk/{src/*,api.md}`, `apps/server/src/{index,http/json,services/identity/*}.ts`, `packages/postgres/src/{identity-test-fixture,magic-login.integration.test,schema/*}.ts`, `plugins/auth-magic-link/*`, `tooling/db-tests/phase-1-rls.sql`, `package.json`, `pnpm-lock.yaml`
- İş: Birinci parti sağlayıcıyla e-posta isteğini kuyruğa al, platform bildirim cephesini çağır ve tarayıcı onayını ortak oturum akışına bağla.
- Kabul kriterleri: Hesap durumundan bağımsız kabul, token özeti, on dakika (ADR 1132), GET önizlemesinde tüketim olmaması, eşzamanlı POST işlemlerinde tek oturum ve MFA durumu doğrulanır.
- Doğrulama: Postgres işi ve Chromium tarayıcı testi, bildirim cephesine teslimi, onay formunu, süresi dolmuş token'ı, işlem geri almayı, eşzamanlı tüketimi ve MFA yönlendirmesini kapsar.

### P1-T17ea — Platform bildirim kanalının seçilmesi

- [x] Durum
- Bağımlılık: P1-T07, P1-T17d
- Referans: `06 §4, §7, §9`, `ADR 0120`
- Dosyalar: `packages/kernel/src/{index.ts,kernel.test.ts,plugins/{context,platform-notify*}.ts,registry/catalog.ts}`, `apps/server/src/configured-server.ts`, `packages/postgres/src/{configured-server.integration.test,plugin-test-fixture}.ts`
- İş: Doğrulanmış bir çekirdek eklentisinin `notifyChannels` katkısını kurulumda tam adıyla seç ve mevcut platform bildirim cephesine bağla.
- Kabul kriterleri: Geçersiz kurulum ayarı veya eksik sağlayıcı açılışı sonlandırır. Alıcı ve ayarlar vld şemalarıyla doğrulanır. Açıkça verilen kanal aynı seçimle eşleşir. Ayrı API ve worker, davet ve giriş bağlantısını kayıtlı katkıya gönderir. Mevcut bildirim cephesiyle çalışan çağrılar korunur.
- Doğrulama: PostgreSQL entegrasyonunda API daveti ve giriş bağlantısını kuyruğa yazdı. Ayrı worker iki akışta da kendi seçili kanal ayarıyla teslim yaptı. Kernel testleri geçersiz ayarı, sağlayıcı yokluğunu, eklenti yeniden yüklemesini ve iptal sinyalini kapsadı. `pnpm verify --maxWorkers=2` 1.236, `pnpm test:db` 44 testle geçti.

### P1-T17e — SMTP bildirimi ve Mailpit testi

- [x] Durum
- Bağımlılık: P1-T17ea
- Referans: `02 §8`, `06 §7, §9`, `ADR 0083`
- Dosyalar: `plugins/notify-smtp/*`, `packages/kernel/src/{index,registry/catalog,plugins/{context,platform-notify*}}.ts`, `apps/server/src/{configured-server,core-packages}.ts`, `packages/postgres/src/smtp.integration.test.ts`, paket ve test yapılandırması
- İş: `@oxog/mailer` ile `magic-link` ve `invite` için Türkçe ve İngilizce düz metin ve HTML şablonları. Değişken metin ve bağlantı HTML bağlamına uygun kodlanır. Çalışan Mailpit'ten bağlantı okuyarak HTTP akışını doğrula.
- Kabul kriterleri: SMTP ayarı ve doğrulanmış eklentiyle platform daveti ve tek kullanımlık giriş e-postası teslim edilir. Chromium gerçek e-postalardaki bağlantılarla daveti kabul eder ve hesaba giriş yapar. Kanal hatası bağlantı bilgisi veya ileti içeriği taşımaz.
- Doğrulama: Mailer `1.1.1` arşiviyle, dağıtım ve sihirbaz ayarlarının her biri için Mailpit düz metin ve HTML gövdelerini alır. Chromium daveti kabul eder ve ayrı worker yeniden başlatıldıktan sonra e-postayla giriş yapar. Bkz. `ADR 0083`, `ADR 0123`.

### P1-T17f — Oturum profili, tenant seçimi ve çıkış

- [x] Durum
- Bağımlılık: P1-T09, P1-T16e, P1-T17a
- Referans: `03 §3, §11`, `07 §4.1`, bu dosya §2.4, `ADR 0085`
- Dosyalar: `packages/kernel/{migrations/0007_identity_memberships.sql,src/{db/{migrate.test,tenant},index,identity/*}.ts}`, `apps/server/src/{api/schemas/identity,index,services/identity/*}.ts`, `packages/postgres/src/{identity-sessions.integration.test,identity-test-fixture,schema/identity}.ts`
- İş: Oturumla profil ve çözümlenmiş izinleri döndür, aktif üyeliği olan tenant'a geçişi kaydet ve çıkışta mevcut oturumu iptal et.
- Kabul kriterleri: Profil aktörün aktif üyelikleriyle sınırlanır. Tenant seçiminde RLS, aktif üyelik, askıya alma ve eşzamanlı üyelik kaybı doğrulanır. Oturum değişiklikleri CSRF gerektirir. Çıkış MFA bekleyen oturumda da çalışır, iki cookie'yi siler ve yalnız ilgili oturumu iptal eder.
- Doğrulama: Postgres 19 üzerinde HTTP profil, tenant seçimi ve çıkış uçları çalıştırılır. Üyelik kaldırma işlemini bekleyen seçim reddedilir. Kapsam içi izinler, MFA ve CSRF kontrolleri ile cookie'lerin süresi doğrulanır.

### P1-T17g — Kimlik denetim kayıtları

- [x] Durum
- Bağımlılık: P1-T09, P1-T17b, P1-T17c, P1-T17d, P1-T17f
- Referans: `03 §4, §10`, `07 §4.1`, bu dosya §2.7, `ADR 0086`
- Dosyalar: `packages/kernel/src/identity/*`, `apps/server/src/services/identity/password-login.ts`, `packages/postgres/src/{identity-sessions,passwords,magic-login,totp}.integration.test.ts`
- İş: Şifre ve magic link sonucunu, TOTP kaydı ve doğrulamasını, tenant seçimini ve oturum iptalini kimlik servisinden append-only audit tablosuna yaz.
- Kabul kriterleri: Gerçek HTTP ve Postgres akışları eylemleri, PII içermeyen payload'u, platform izolasyonunu, eşzamanlı sıra atamasını ve başarısız audit yazımında oturum değişikliğinin geri alınmasını doğrular.
- Doğrulama: Postgres 19 testleri şifre, magic link, TOTP ve oturum uçlarının audit kayıtlarını kapsar. Zorlanan audit hataları magic link tüketimini, TOTP sayacı güncellemesini ve çıkışı geri alır. Bağımsız beş oturum iptali kesintisiz sıra numarası alır.

### P1-T17h — Üretim imajında birleşik kimlik akışı

- [x] Durum
- Bağımlılık: P1-T16, P1-T17b, P1-T17c, P1-T17d, P1-T17e, P1-T17f, P1-T24h
- Referans: bu dosya §2.4, `07 §4.1`, `ADR 0084`, `ADR 0085`
- Dosyalar: `deploy/smoke-browser.mjs`
- İş: Chromium üretim imajında parolayla giriş ve MFA kaydından sonra yönetim arayüzünden oturumu kapatır. Mailpit bağlantısıyla yeniden girer ve TOTP doğrulamasını tamamlar.
- Kabul kriterleri: Çıkış sonrası eski oturum bilgisiyle profil okunamaz. Bağlantıyla yeni oturum platform yetkisi kazanır. Hatalı parola denemeleri HTTP entegrasyon testinde hesaba ve IP'ye göre sınırlandırılır.
- Doğrulama: `deploy/smoke.sh --browser-smtp` Chromium'da parolayla giriş, TOTP kaydı, çıkış, önceki cookie ile profil için 401 ve Mailpit bağlantısıyla yeniden MFA doğrulamasını geçti. PostgreSQL parola giriş testi kullanıcı ve IP kotasında 429 doğruladı.

### P1-T17i — Etkin giriş yöntemlerini keşfetme

- [x] Durum
- Bağımlılık: P1-T16, P1-T17b, P1-T17d, P1-T17e
- Referans: bu dosya §2.4, `07 §4.1`, `06 §4`, `ADR 0125`
- Dosyalar: `apps/server/src/{configured-server,services/identity/*}.ts`, `packages/sdk-js/src/*`, `apps/admin/{src/pages/auth/login.tsx,locales/*}`, `packages/postgres/src/{configured-server,smtp}.integration.test.ts`, `deploy/smoke-browser.mjs`
- İş: `GET /api/v1/auth/providers` ile hazır, kullanılabilir giriş yöntemlerini duyur. Yönetim giriş ekranı yöntemleri bu yüzeyden okur.
- Kabul kriterleri: Bildirim ayarı ve sağlayıcı hazır olduğunda e-posta bağlantısıyla giriş duyurulur. Kullanılamayan sağlayıcı giriş seçeneği olarak açılmaz.
- Doğrulama: Canlı PostgreSQL üzerinde eksik ve kullanılabilir sağlayıcılar, geçersiz SMTP ayarı, geçerli ve bilinmeyen tenant slug'ı ile önbellek başlığı sınandı. Chromium tek yöntem e-posta olduğunda ilgili formu doğrudan açtı. Üretim imajı SMTP'siz girişte e-posta bağlantısını gizledi ve Mailpit ile bağlantılı girişi tamamladı.

### P1-T17i1 — Giriş hedefini seç ve parolayı kontrol et

- [x] Durum
- Bağımlılık: P1-T17i
- Referans: §2.4, ADR 0682
- Dosyalar: giriş formu, Türkçe ve İngilizce dizgiler, Chromium testi
- Kabul kriterleri: Kuruluş ve kurulum yönetimi hedefi 390 piksel ekranda ayırt edilir. Parola klavyeyle gizlenip gösterilir. Görünürlük düğmesi ve parola alanı çakışmaz. Yalnız etkin giriş yöntemleri görünür. Dönüş hedefi ve gönderilen parola korunur.
- Doğrulama: Üç Chromium ve sekiz gerçek PostgreSQL testi geçti. 390 pikselde giriş hedefi, klavyeyle parola görünürlüğü, form yükü ve SMTP’ye göre giriş yöntemleri sınandı. Gerçek PostgreSQL ve Chromium akışında daveti kabul eden kuruluş üyesi parolasıyla doğrudan Formlar’a yönlendirildi ve etkin kuruluşu doğrulandı.

### P1-T17i2 — Giriş yöntemlerini keşif hatasından bağımsız sun

- [x] Durum
- Bağımlılık: P1-T17i1, P7-T02f
- Referans: §2.4, `07 §4.1`, ADR 0682, ADR 0886, ADR 1623
- Dosyalar: yönetim giriş ekranı, kuruluş sağlayıcı seçimi ve Chromium testleri
- Kabul kriterleri: Yerel yöntem isteği beklenirken, başarısız olduğunda ve boş sonuçlandığında giriş hedefi değiştirilebilir. Kuruluşta yerel keşif bitmeden iş hesabına ulaşılır. OIDC ve SAML sonuçları bağımsız görünür. Tekrar deneme çalışan sağlayıcıyı korur, yalnız başarısız keşfi yeniler ve güvenli dönüş yolunu korur.
- Doğrulama: Düzeltme öncesi dört Chromium regresyonu başarısız oldu. Giriş ekranının 21 Chromium senaryosu geçti. OIDC ve SAML karşılıklı gecikme ve 503 durumunda seçilebildi. Tekrar deneme yalnız başarısız isteği yeniledi. Sağlayıcı başlatma isteği kuruluşu ve uygulama içi dönüş yolunu korudu. Yeni yönetim paketi, mevcut uygulama imajı ve ayrı PostgreSQL ile yapılan provada platform parolası MFA ekranına ulaştı. Sentetik yerel ve SAML keşif hataları, hazır OIDC seçeneğini gizlemedi.

### P1-T17i3 — Vazgeçilen iş hesabı girişinin yönlendirmesini iptal et

- [x] Durum
- Bağımlılık: P1-T17i2, P7-T02f
- Referans: §2.4, `07 §4.1`, ADR 0886, ADR 1624
- Dosyalar: iş hesabı giriş ekranı, SDK istemcisi ve Chromium testleri
- Kabul kriterleri: Kuruluş kodu değişirken veya sağlayıcı seçimi kapanırken bekleyen OIDC ve SAML isteği iptal edilir. Geç gelen yanıt tarayıcıyı yönlendiremez. Yeni sağlayıcı seçimi güncel kuruluş ve dönüş yoluyla başarılı gezinme başlatabilir.
- Doğrulama: Düzeltme öncesi OIDC ve SAML provalarında Chromium önce terk edilen, sonra güncel sağlayıcıya gitmeye çalıştı. Düzeltme sonrasında 24 giriş senaryosu geçti. Yeni yönetim paketiyle ayrı Compose kurulumunda gerçek tarayıcı taşıması ilk isteği iptal etti ve yalnız güncel kuruluşun sentetik sağlayıcısına gitti.

### P1-T17ja — TOTP kayıt durumunu gösterme

- [x] Durum
- Bağımlılık: P1-T17c, P1-T17f, P1-T17g
- Referans: bu dosya §2.4, `07 §4.1`, `03 §3`, `ADR 0126`
- Dosyalar: `packages/kernel/src/identity/sessions*.ts`, `apps/server/src/{configured-server,index,services/identity/totp-http}.ts`, `packages/sdk-js/src/*`, `apps/admin/{src/pages/auth/totp.tsx,locales/*}`, `packages/postgres/src/totp.integration.test.ts`, `deploy/smoke-browser.mjs`
- İş: Geçerli yönetim oturumu için `GET /api/v1/me/totp` ile faktör durumunu ve sağlayıcı kullanılabilirliğini bildir. Hesap güvenliği sayfası kurulum eylemini bu bilgiye göre açar.
- Kabul kriterleri: Yalnız oturumun hesabı okunur, MFA bekleyen oturum reddedilir. Bekleyen faktör kaydı ve kurtarma kodu ayrıntıları yanıta girmez.
- Doğrulama: PostgreSQL testi iki hesabın sonuçlarını, MFA bekleyen oturum reddini, bekleyen kaydın etkin sayılmamasını ve doğrulama sonrası etkin durumu doğruladı. Temiz Compose kurulumlarında Chromium hesap güvenliği ekranında etkin faktörü gördü. `pnpm verify --maxWorkers=2` 1.265 ve PostgreSQL 51 testle geçti.

### P1-T17j — TOTP faktörünü kaldırma

- [x] Durum
- Bağımlılık: P1-T17ja
- Referans: bu dosya §2.4, §2.7, `07 §4.1`, `03 §3`, `06 §7` ve `§9`, `ADR 0127`, Faz 7 §2.2
- Dosyalar: `packages/kernel/src/{identity,plugins}/*`, `packages/plugin-sdk/{src/host-services.ts,api.md}`, `plugins/auth-totp/src/server.ts`, `apps/server/src/{configured-server,services/identity/*}.ts`, `packages/sdk-js/src/*`, `apps/admin/{src/pages/auth/totp.tsx,locales/*}`, `packages/postgres/src/totp-removal.integration.test.ts`
- İş: `DELETE /api/v1/me/totp` için faktör kaldırmayı uygula. Uygun hesapta hesap güvenliği ekranından kullanılmasını sağla.
- Kabul kriterleri: Platform yöneticisi için geçerli MFA politikası kaldırmayı engeller. İsteğe bağlı TOTP kaydı olan hesabın geçerli oturumu, bağlı CSRF ve kullanılmamış güncel TOTP kodu kaldırmaya izin verir. Başarılı kaldırmanın ardından hesabın bütün oturumları geçersizdir. Denetim kaydı yazılamazsa faktör ve oturumlar korunur.
- Doğrulama: Canlı HTTP ve PostgreSQL testi zorunlu MFA, CSRF, kullanılmış kod, kurtarma kodu, bekleyen oturum ve denetim hatasını sınadı. Chromium kaldırma sonrası cookie'lerin temizlendiğini ve giriş ekranına dönüşü doğruladı. İki oturum iptal edildi ve yeni giriş MFA beklemeden açıldı. `pnpm verify --maxWorkers=2` 1.272, `pnpm test:db` 52 testle geçti. Yerel provada altı npm sürümüne geçici yayın yaşı istisnası uygulandı.

### P1-T17k — TOTP kurulumunda QR kod

- [x] Durum
- Bağımlılık: P1-T17c, P1-T21
- Referans: bu dosya §2.4, `07 §4.1`, `ADR 0132`
- Dosyalar: `packages/ui/src/{index,qr,qr.test}.ts`, `apps/admin/{src/pages/auth/totp.tsx,src/app.module.css,locales/*}`, `deploy/smoke-browser.mjs`
- İş: Kurulum ekranındaki `otpauth://` adresini `@wrongform/ui` QR üreticisiyle tarayıcıda kodla. Mobil doğrulama uygulamasının tarayabileceği QR kodu göster ve elle giriş anahtarını sun.
- Kabul kriterleri: QR kod kuruluma ait URI’yi aynen taşır. Kod tarayıcıda çizilir ve açık renkli dört modül kenar boşluğu içerir. Temiz kurulum tarayıcı testi çizilen kodu ve altı haneli doğrulamayı kapsar.
- Doğrulama: ZXing 42 sembolü okuyup giriş verisini aynen döndürdü. 40 sürüm bağımsız byte modu referans matrisleriyle eşleşti. SMTP’siz temiz Compose provası Chromium’da QR çizimini, altı haneli doğrulamayı ve yeniden başlatma sonrası girişi doğruladı. İlk tarayıcı girişi 50 saniye sürdü. Altı npm sürümüne geçici yayın yaşı istisnasıyla `pnpm verify --maxWorkers=2` 1.275, `pnpm test:db` 52 testle geçti.

### P1-T17 — Kimlik servisi ve auth eklentileri
- [x] Durum
- Bağımlılık: P1-T16, P1-T11, P1-T17a, P1-T17b, P1-T17c, P1-T17d, P1-T17e, P1-T17f, P1-T17g, P1-T17h, P1-T17i, P1-T17j, P1-T17k
- Referans: bu dosya §2.4, `07 §4.1`
- Dosyalar: `apps/server/src/services/identity/*`, `plugins/auth-password`, `plugins/auth-magic-link`, `plugins/auth-totp`, `plugins/notify-smtp` (minimal: `notify.send({ to, template, data })`)
- İş: kullanıcılar, şifre, oturumlar, magic link, TOTP + kurtarma kodları, `me`, tenant değiştirme, oturum iptali, rate limit, kimlik audit olayları. `notify-smtp`: `@oxog/mailer`, basit HTML+metin şablonları (`magic-link`, `invite`), i18n.
- Kabul kriterleri: E2E (Playwright): şifreyle giriş → MFA kurulumu → çıkış → magic link ile giriş (Mailpit'ten link okunur). Kaba kuvvet denemesi limitlenir.
- Doğrulama: Üretim imajında temiz Mailpit kurulumu 24 saniyede ilk tarayıcı girişini tamamladı. Çıkış sonrası e-posta bağlantısı ve TOTP ile giriş yeniden başlatılan kurulumda geçti. Gerçek PostgreSQL testleri parola ve MFA deneme kotalarını doğruladı. Yerel imaj provasında altı npm sürümüne geçici yayın yaşı istisnası uygulandı.

### P1-T18a — Tenant ve workspace izin çözümleme

- [x] Durum
- Bağımlılık: P1-T09, P1-T10, P1-T17f
- Referans: `01 §5`, `03 §2–§3, §11`, `06 §6.4`, `07 §6`, bu dosya §2.5, `ADR 0087`
- Dosyalar: `packages/kernel/{migrations/0008_workspace_grants_lookup.sql,src/{context/request-context,db/migrate.test,errors,events/catalog,index,permissions/*}.ts}`, `apps/server/src/{http/{adapter,plugin-routes},services/identity/session-management}.ts`, `packages/postgres/src/{permissions.integration.test,schema/identity}.ts`
- İş: Yetki kataloğunu ve sistem rolü matrisini tanımla. Üyelik, tenant rolü ve miras alınan workspace grant'lerini Postgres'ten çöz. Profile ve doğrulanmış yönetim HTTP bağlamına bağla.
- Kabul kriterleri: Sistem rollerinin her katalog izni test edilir. Gerçek DB ve HTTP testleri tenant izolasyonunu, devralmayı, aktif üyeliği, askıya alma yanıtını ve global oturum profilini doğrular. Birim testleri aynı istek içinde eşzamanlı sorgu birleştirmeyi ve olay sonrası yeniden okumayı kapsar.
- Doğrulama: Beş sistem rolü 35 izinle karşılaştırılır. Postgres 19 ve HTTP testleri rol ve grant değişikliklerinin sonraki isteğe yansımasını, farklı tenant'taki grant'in dışarıda kalmasını, askıya alma sırasında 403 yanıtını ve global profil ile SPA kabuğunun erişilebilirliğini doğrular.

### P1-T18b — Platform planları ve tenant kurulumu

- [x] Durum
- Bağımlılık: P1-T09, P1-T10, P1-T17f, P1-T18a
- Referans: `03 §1–§3`, `06 §6.4`, `07 §2, §4.3, §6`, `ADR 0088`
- Dosyalar: `apps/server/src/{api/schemas/platform-tenancy,http/{adapter,route,security},index,services/{identity/session-http,tenancy/*}}.ts`, `packages/kernel/{migrations/0009_platform_creation_requests.sql,src/db/migrate.test.ts}`, `packages/postgres/src/{identity-test-fixture,platform-tenancy.integration.test,schema/{operations,phase-1-schema.test}}.ts`, `tooling/db-tests/phase-1-rls.sql`
- İş: MFA doğrulanmış platform yöneticisi için plan ve tenant oluşturma ile cursor tabanlı listelemeyi bağla. Tenant'ı mevcut aktif kullanıcıya sahip olarak ata, sistem rollerini ve kök çalışma alanını tanımla, event'leri aynı transaction'da yaz.
- Kabul kriterleri: Platform yetkisi, tenant seçiminden bağımsız MFA ve CSRF gerçek HTTP üzerinden sınanır. Postgres testleri plan sınırını, başlangıç kayıtları ve event'lerin atomikliğini, eşzamanlı idempotent tekrarları, benzersiz slug'ı, cursor sayfalamayı ve tenant izolasyonunu kapsar.
- Doğrulama: Canlı HTTP dinleyicisi ve Postgres 19, eşzamanlı üç isteğin tek tenant oluşturduğunu ve ikinci event yazımı hata verdiğinde tenant, roller, workspace, üyelik ve outbox satırlarının geri alındığını doğrular. Süresi dolan anahtar tekrar kullanılabilir.

### P1-T18c — Sürümlü platform plan ve tenant güncellemeleri

- [x] Durum
- Bağımlılık: P1-T10, P1-T17f, P1-T18a, P1-T18b
- Referans: `03 §3`, `06 §6.4`, `07 §2, §4.3`, `ADR 0089`
- Dosyalar: `apps/server/src/{api/schemas/platform-tenancy,http/route,openapi,services/tenancy/*}.ts`, `packages/kernel/{migrations/0010_platform_resource_revisions.sql,src/{db/migrate.test,events/catalog}.ts}`, `packages/postgres/src/{platform-tenancy.integration.test,schema/{identity,phase-1-schema.test}}.ts`
- İş: Platform MFA uçlarında plan ve tenant ayrıntısını sürüm etiketiyle oku. Aynı etiketle plan sınırlarını güncelle, tenant planını değiştir veya tenant'ı askıya al ve yeniden etkinleştir.
- Kabul kriterleri: Eşzamanlı iki PATCH'te aynı ETag ile bir yazım kazanır. Başarılı yazım yeni ETag ve tek outbox olayı döndürür. Askıya alınan tenant'ın yönetim istekleri 403 döner ve yeniden açılınca mevcut oturum çalışır. Outbox hatası durum ve revizyonu geri alır.
- Doğrulama: Canlı HTTP ve Postgres 19 testleri ETag yarışını, outbox geri alımını, askıya alma ve tekrar etkinleştirmeyi, başka aktif üyeliğin görünmesini ve doğrudan SQL güncellemesinin eski etiketi geçersiz kılmasını kapsar.

### P1-T18d — Tenant rol yönetimi

- [x] Durum
- Bağımlılık: P1-T09, P1-T10, P1-T18a, P1-T18c
- Referans: `03 §2–§3`, `06 §6.4`, `07 §2, §4.2, §6`, `ADR 0090`
- Dosyalar: `apps/server/src/{api/schemas/tenant-roles,index,services/tenancy/*}.ts`, `packages/kernel/{migrations/0011_tenant_role_management.sql,src/{db/migrate.test,permissions/authorization}.ts}`, `packages/postgres/src/{tenant-roles.integration.test,schema/{identity,operations,phase-1-schema.test}}.ts`, `tooling/db-tests/phase-1-rls.sql`
- İş: Tenant rol CRUD uçlarını, yetki kapsamını, sistem rolü korumasını ve koşullu arşivi bağla. Oluşturmayı idempotent yap. Mutasyonları role event'leriyle aynı transaction'da yaz.
- Kabul kriterleri: Canlı HTTP ve Postgres üzerinden tenant izolasyonu, yetki devri sınırı, sistem rolü, ETag yarışı, bağlı rol arşivinin reddi, idempotent tekrar ve event hatasında geri alma doğrulanır.
- Doğrulama: Postgres 19 ve canlı HTTP testleri, davetli üyelik yazımıyla yarışan arşivin bekleyip 409 döndüğünü ve arşivden sonra yeni rol atamalarının reddedildiğini doğrular. Tenant idempotency tablosu zorunlu RLS kontrollerinden geçer.

### P1-T18e — Çalışma alanı ağacı ve izin atamaları

- [x] Durum
- Bağımlılık: P1-T09, P1-T10, P1-T18a, P1-T18d
- Referans: `03 §2–§3`, `06 §6.4`, `07 §2, §4.2, §6`, `ADR 0091`
- Dosyalar: `apps/server/src/{api/schemas/{tenant-roles,tenant-workspaces},index,services/tenancy/*}.ts`, `packages/kernel/{migrations/0012_workspace_management.sql,src/{db/migrate.test,permissions/authorization}.ts}`, `packages/postgres/src/{tenant-workspaces.integration.test,schema/identity}.ts`, `tooling/db-tests/phase-1-rls.sql`
- İş: Çalışma alanı listeleme, oluşturma, taşıma, arşiv ve kullanıcı/rol izin ataması uçlarını ekle. Tenant yönetimi iznini ve atanabilen izinleri transaction içinde yeniden doğrula.
- Kabul kriterleri: Canlı HTTP ve Postgres üzerinde çapraz tenant bağı, kök koruması, döngü, eşzamanlı taşıma, idempotent oluşturma, rol ve kullanıcı grant'leri, yetki devri sınırı, grant mirası ve iptalin izne etkisi doğrulanır.
- Doğrulama: Postgres 19 ile canlı HTTP testi, eşzamanlı ters taşımalardan yalnız birinin gerçekleştiğini, taşınan dalda grant mirasının güncellendiğini ve outbox hatasında iptalin geri alındığını doğrular. Eski grant kimlikleri ve çalışma alanına bağlı grant cursor'ları test edilir.

### P1-T18f — Tenant API anahtarları

- [x] Durum
- Bağımlılık: P1-T09, P1-T10, P1-T11a, P1-T17f, P1-T18a, P1-T18e
- Referans: `02 §11`, `03 §2–§3`, `06 §6.4`, `07 §1–§2, §4.2`, `ADR 0092`
- Dosyalar: `apps/server/src/{api/schemas/tenant-api-keys,index,services/{identity/api-key-http,tenancy/*}}.ts`, `packages/kernel/src/{events/catalog,identity/api-key-tokens*,index}.ts`, `packages/postgres/src/tenant-api-keys.integration.test.ts`
- İş: Tenant API anahtarlarının verilmesini, listelenmesini, iptalini ve Bearer doğrulamasını bağla. Kapsamı anahtar sahibinin güncel doğrudan tenant izinleriyle sınırla.
- Kabul kriterleri: Canlı HTTP ve Postgres testleri kapsam aşımını, yalnız özetle doğrulamayı, şifreli idempotent tekrarı, zaman aşımı ve iptali, askıya alma, tenant izolasyonu ve sahibin izinleri değiştiğinde kapsam düşüşünü kapsar.
- Doğrulama: Canlı HTTP ve Postgres 19 testi, sahibin izni kaldırıldığında rol yönetimi erişiminin kapandığını, outbox hatasında iptalin geri alındığını ve eşzamanlı oluşturma isteklerinin aynı anahtarı aldığını doğrular.

### P1-T18g — Tenant üyelik yönetimi

- [x] Durum
- Bağımlılık: P1-T09, P1-T10, P1-T17f, P1-T18a, P1-T18d, P1-T18e, P1-T18f
- Referans: `03 §2–§3`, `06 §6.4`, `07 §2, §4.2, §6`, `ADR 0093`
- Dosyalar: `apps/server/src/{api/schemas/tenant-members,index,services/tenancy/{member-routes,record-revision,tenant-management}}.ts`, `packages/kernel/{migrations/0013_tenant_membership_management.sql,src/db/migrate.test.ts}`, `packages/postgres/src/{tenant-members.integration.test,schema/identity}.ts`, `tooling/db-tests/phase-1-rls.sql`
- İş: Üyeleri listele ve oku, var olan üyeliğin rolünü güncelle ve üyeliği kaldır. Rol ve grant yetki devrini, eski revizyonu ve son aktif sistem sahibini denetle. Kaldırılan üyeye ait tenant erişimlerini iptal et.
- Kabul kriterleri: Canlı HTTP ve Postgres testleri tenant izolasyonu, CSRF, cursor, revizyon, rol ve grant kapsamı, eşzamanlı sahip kaybı, askıya alınmış tenant ve başarısız outbox yazımında atomik geri alma durumlarını doğrular.
- Doğrulama: Postgres 19 ve canlı HTTP testi, iki eşzamanlı işlemden sonra bir sistem sahibinin kaldığını, iptal edilen erişimin yeniden etkinleştirme ile geri dönmediğini ve doğrulama sonrası yetkisini kaybeden isteğin üye listesini alamadığını gösterir.

### P1-T18h — Tenant davetleri ve kabul

- [x] Durum
- Bağımlılık: P1-T10, P1-T11a, P1-T16f, P1-T17d, P1-T18g
- Referans: `02 §11`, `03 §1–§3`, `06 §6.4`, `07 §2, §4.2`, bu dosya §2.4, §2.6, `ADR 0083`, `ADR 0094`
- Dosyalar: `apps/server/src/{api/schemas/tenant-invitations,index,services/tenancy/{invitation*,member-routes,creation-requests}}.ts`, `packages/kernel/{migrations/0014_tenant_invitations.sql,src/{db/migrate.test,events/{consumers,dispatcher,processor}*,identity/invitation-tokens*,index,security/rate-limit}.ts}`, `packages/postgres/src/{tenant-invitations.integration.test,schema/identity}.ts`, `tooling/db-tests/phase-1-rls.sql`
- İş: E-posta adresine üyelik daveti çıkar, tek kullanımlık token ile kabul et ve mevcut olay işçisi üzerinden `invite` bildirimini teslim et. Davet ve kabul kotayı, tenant durumunu ve güncel üyeliği denetler.
- Kabul kriterleri: Canlı HTTP, Postgres ve olay işçisiyle rol kapsamı, idempotent tekrar, tek kullanımlık tüketim, expiry, yeniden davet, tenant ve kota yarışları, rollback ve bildirim cephesine güvenli teslim doğrulanır. SMTP ve Mailpit teslimi P1-T17e, yönetim davet sayfası P1-T22 kapsamındadır.
- Doğrulama: Postgres 19 ve pg-boss testi, son koltuğu eşzamanlı iki davetten yalnız birinin ayırdığını, yenilenen davetin eski kuyruk işini etkisiz kıldığını ve eşzamanlı iki kabulden yalnız birinin üyeliği etkinleştirdiğini gösterir. Geçici bildirim hatası yeniden denenir ve kabul olayı hatasında durum geri alınır.

### P1-T18i — Tenant genel ayarları ve plan kullanımı

- [x] Durum
- Bağımlılık: P1-T09, P1-T10, P1-T18c, P1-T18h
- Referans: `00 §3`, `02 §5–§7`, `03 §2–§3`, `06 §6.4`, `07 §2, §4.2, §6`, `ADR 0089`, `ADR 0095`
- Dosyalar: `apps/server/src/{api/schemas/tenant-settings,index,services/tenancy/{tenant-settings,tenant-usage,platform-records,invitation-records,invitation-routes}}.ts`, `packages/kernel/src/index.ts`, `packages/postgres/src/tenant-settings.integration.test.ts`
- İş: Tenant sahibi için genel ayarları sürümlü güncelle. Tenant erişimiyle plan sınırlarını ve davetler dahil üye kullanımını göster.
- Kabul kriterleri: Canlı HTTP ve Postgres testleri rol, CSRF, tenant izolasyonu, platform revizyon yarışı, eski JSON ayarlarının korunması, değişmeyen yazım, outbox geri alımı ve davet kotasıyla eşleşen ölçümü doğrular.
- Doğrulama: Postgres 19 ve canlı HTTP testi ortak revizyon yarışını, görünmeyen JSON alanlarının tam sayı hassasiyetiyle korunmasını ve son koltuğu dolduran davetten sonra kullanımın kota ile eşleşmesini doğrular.

### P1-T18j — Platform kuyruk yönetimi ve ayrıntılı sağlık

- [x] Durum
- Bağımlılık: P1-T10, P1-T16a, P1-T16e, P1-T17a, P1-T18c
- Referans: `01 §11–§12`, `03 §10`, `06 §6.2`, `07 §2, §4.3`, `ADR 0034`, `ADR 0067`, `ADR 0096`
- Dosyalar: `apps/server/src/{api/schemas/{platform-jobs,system},http/{app,app.test},index,services/tenancy/platform-jobs}.ts`, `packages/kernel/src/{events/{catalog,deliveries,deliveries.test},jobs/queue}.ts`, `packages/postgres/src/{pg-boss,platform-operations.integration.test}.ts`
- İş: İzleme sayaçlarını ve dead olay teslimlerini sayfala. Dead teslimi yeni nesil ve denetim olayıyla yeniden denemeye al. Mevcut hazır olma kontrollerini ayrıntılı platform sağlık ucuna bağla.
- Kabul kriterleri: Canlı HTTP ile MFA ve CSRF sınırı, cursor'lar, veri maskeleme, eşzamanlı yeniden deneme, işlem geri alımı ve pg-boss teslimi doğrulanır. Ayrıntılı ve genel sağlık yanıtları aynı kontrol sonucunu kullanır.
- Doğrulama: Postgres 19 ve canlı HTTP testi, eşzamanlı isteklerin bir nesil ve bir denetim olayı oluşturduğunu, olay yazımı hatasının yeniden deneme durumunu geri aldığını ve gerçek pg-boss worker'ının yeni nesli işlediğini doğrular.

### P1-T18k — İlk kuruluş sahibini e-postayla davet etme

- [x] Durum
- Bağımlılık: P1-T17d, P1-T18b, P1-T18h, P1-T22d
- Referans: `02 §11`, `07 §4.2–§4.3`, `ADR 0094`, `ADR 0114`
- Dosyalar: `apps/server/src/{api/schemas/platform-tenancy,configured-server,services/identity/magic-link-http,services/tenancy/{creation-requests,initial-owner,invitation-records,invitation-routes,platform-routes}}.ts`, `apps/admin/{src/{api.tsx,pages/platform/tenants.tsx},locales/*}`, `packages/sdk-js/src/*`, `packages/postgres/src/{admin,configured-server,platform-tenancy}.integration.test.ts`
- İş: Platform yöneticisi kuruluşu ilk sahip davetiyle açabilir. Var olan hesap kimliğiyle tahsis sürer. Daveti yeniden gönderme yetkisi, kabul edilmemiş ilk sahiplik ile sınırlıdır.
- Kabul kriterleri: Tarayıcıdaki kuruluş oluşturma e-posta ile ilk sahip davetini kuyruğa alır. Davet kabul edilene kadar tenant erişimi verilmez. Süresi dolmuş davet aynı alıcıya yenilenir ve eski bağlantı geçersiz kalır. Sahibin daveti ve normal girişi ardından editör daveti ve eklenti erişim reddi doğrulanır. Bildirim kullanılamadığında e-posta ile oluşturma 503 döner ve kısmi kayıt bırakmaz.
- Doğrulama: Chromium canlı HTTP ve PostgreSQL üzerinde ilk sahip davetini, idempotent yeniden gönderimi, kabul öncesi erişim yokluğunu, editör davetini ve eklenti erişim reddini kapsadı. Bildirim kullanılamadığında 503 yanıtı ve boş kayıtlar doğrulandı. `pnpm verify --maxWorkers=2`, `pnpm test:db`, `pnpm build` ve `deploy/smoke.sh` geçti.

### P1-T18l — Askıya alınan tenant'ın HTTP erişimi

- [x] Durum
- Bağımlılık: P1-T16j, P1-T18c, P1-T18d, P1-T18e, P1-T18f, P1-T18g, P1-T18h, P1-T18i, P1-T19b, P1-T20a
- Referans: `07 §4.1–§4.3, §6`, bu dosya §2.5, `ADR 0087`, `ADR 0089`, `ADR 0092`
- Dosyalar: `packages/postgres/src/tenant-suspension.integration.test.ts`
- İş: Çalışan sunucunun tenant yönetim işlemlerini OpenAPI envanteriyle karşılaştır. Kuruluşu platform API'siyle askıya al ve yeniden etkinleştir.
- Kabul kriterleri: Askıda tüm tenant yönetim işlemleri ve kimlik isteyen eklenti ucu geçerli tenant kimlik bilgileriyle `403 tenant.suspended` döner. Reddedilen işlemler tenant yönetim olayı üretmez. Profil, çıkış, başka tenant seçimi ve platform yönetimi çalışır. Yeniden etkinleştirme mevcut oturum ve anahtarla erişimi geri getirir. Geçerli davetin askıda reddedilmesi P1-T18h testinde doğrulanır.
- Doğrulama: Canlı HTTP ve PostgreSQL testi OpenAPI'deki 31 tenant yönetim işlemini, geçerli Bearer anahtarını ve yönetim oturumu isteyen eklenti ucunu kapsadı. Yönetim kabuğu, genel oturum işlemleri ve yeniden etkinleştirme doğrulandı. `pnpm verify --maxWorkers=2` 1.230, `pnpm test:db` 44 testle geçti.

### P1-T18 — Tenancy, RBAC, workspace'ler
- [x] Durum
- Bağımlılık: P1-T17c, P1-T17d, P1-T17e, P1-T17f, P1-T18a, P1-T18b, P1-T18c, P1-T18d, P1-T18e, P1-T18f, P1-T18g, P1-T18h, P1-T18i, P1-T18j, P1-T18k, P1-T18l
- Referans: `07 §4.2, §4.3, §6`, bu dosya §2.5, `ADR 0131`
- Dosyalar: `apps/server/src/services/tenancy/*`, `packages/kernel/src/permissions/*`, `packages/postgres/src/{permissions,platform-tenancy,tenant-*}.integration.test.ts`
- İş: tenant oluşturma (sistem rolleri + kök workspace ile), plan ve kota tanımları, üye davet/kabul/çıkarma, rol CRUD, workspace ağacı ve grant'ler, izin çözümleme ve önbellek, API anahtarları (kapsam alt küme kuralı), platform API'si.
- Kabul kriterleri: Yetki matrisi testi (her sistem rolü × her izin); API anahtarı kapsam aşımı reddedilir; askıya alınan tenant'ın tüm uçları 403 `tenant.suspended`.
- Doğrulama: `authorization.test.ts` beş sistem rolünü 35 izinle karşılaştırdı. `tenant-api-keys.integration.test.ts` kapsam aşımında 403 döndüğünü doğruladı. `tenant-suspension.integration.test.ts` OpenAPI'deki 31 işleme, eklenti ucuna ve Bearer anahtarına askıya alma korumasını uyguladı ve yeniden etkinleştirmeyi sınadı. `pnpm verify --maxWorkers=1` 1.270, `pnpm test:db --maxWorkers=2` 51 testle geçti.

### P1-T19a — Eklenti kurulum kaydı ve sürüm izin onayı

- [x] Durum
- Bağımlılık: P1-T07, P1-T09, P1-T10, P1-T15, P1-T16j, P1-T18c
- Referans: `01 §4`, `03 §4`, `06 §2, §6.4, §9`, `07 §4.3`, `ADR 0020`, `ADR 0098`
- Dosyalar: `packages/kernel/{migrations/0015_plugin_installation_approvals.sql,src/{db/migrate.test,events/catalog,index,plugins/installations*}.ts}`, `packages/postgres/src/{schema/plugins,plugin-installations.integration.test,configured-server.integration.test}.ts`, `apps/server/src/{configured-server,index,api/schemas/platform-plugins,services/plugins/platform-plugins}.ts`
- İş: Açılışta doğrulanmış kurulumları eşle. İzin kapsamı büyüyen adayı ve bağımlılarını migration ve setup öncesinde durdur. Platformdan kayıtları listele ve güncel aday özetine bağlı onayı yaz.
- Kabul kriterleri: Canlı Postgres ve HTTP, ilk kurulumu, izin artışında devre dışı durumu, eski özette reddi, onay ve denetim atomikliğini, yeniden açılışta migration ve çalışmayı doğrular.
- Doğrulama: Canlı HTTP ve Postgres 19 testleri, onay bekleyen adayın ve bağımlısının migration ile import öncesinde durduğunu, eşzamanlı onaylardan yalnızca birinin kaydedildiğini ve onaylı adayın yeniden başlatmada çalıştığını doğruladı.

### P1-T19b — Tenant eklenti yaşam döngüsü, ayarlar ve sırlar

- [x] Durum
- Bağımlılık: P1-T09, P1-T10, P1-T11a, P1-T11b, P1-T16j, P1-T18a, P1-T19a
- Referans: `01 §4`, `03 §4`, `06 §6.4, §7, §9`, `07 §4.2`, `ADR 0040`, `ADR 0099`
- Dosyalar: `packages/kernel/{migrations/0016_tenant_plugin_catalog.sql,src/{db/migrate.test,events/{catalog,dispatcher*,processor*,plugin-events.test},index,jobs/plugin-jobs,plugins/{config,installations},security/secrets}.ts}`, `apps/server/src/{api/schemas/tenant-plugins,configured-server,index,services/plugins/tenant-plugins}.ts`, `packages/postgres/src/{configured-server,tenant-plugins}.integration.test.ts`
- İş: Tenant kurulum listesini, isteğe bağlı etkinlik ve ayar yazımını ve salt yazım sır ucunu bağla. Çalışma zamanı etkinliğini kurulum ve tenant bağımlılık zincirinden hesapla.
- Kabul kriterleri: Canlı HTTP ve Postgres; tenant sınırı, izin ve CSRF, bağımlılık zinciri ve eşzamanlı değişiklikler, schema doğrulama, sır şifreleme, outbox atomikliği ve kurulum engellerinin çalışma zamanına yansımasını doğrular.
- Doğrulama: Postgres 19 ve canlı HTTP, yarışan etkinleştirme ve kapatma işlemlerinden birinin reddedildiğini, kurulum kapandığında bağımlı HTTP rotası ve event tüketicisinin durduğunu, ayar ve sır yazımlarının outbox hatasında geri alındığını doğruladı.

### P1-T19 — Eklenti yönetimi
- [x] Durum
- Bağımlılık: P1-T18, P1-T15, P1-T19a, P1-T19b
- Referans: `07 §4.2, §4.3`, `06 §9`
- Dosyalar: `apps/server/src/services/plugins/*`
- İş: açılışta `plugin_installations` senkronu; yeni izin isteyen sürümde `status: 'disabled'` + platform onayı; tenant etkinleştirme/devre dışı bırakma (`dependsOn` zinciri kontrolü), config ve sırların API'si; `plugin.enabled/disabled` event'leri; `config` vld şemasının JSON Schema'ya çevrilip admin'e verilmesi.
- Kabul kriterleri: Bağımlı eklenti etkinken bağımlılığı devre dışı bırakılamaz; yeni izinli sürüm onaysız çalışmaz.
- Doğrulama: `tenant-plugins.integration.test.ts` bağımlılık zincirini, ayar şemasını ve şifreli sır yazımını sınadı. `plugin-installations.integration.test.ts` izin bekleyen adayın ve bağımlısının migration ile sunucu girişinden önce durdurulduğunu, güncel onayın yeniden başlatmada uygulandığını doğruladı.

### P1-T20a — Yönetim olaylarının denetim kaydı ve tenant okuma ucu

- [x] Durum
- Bağımlılık: P1-T10, P1-T15, P1-T16j, P1-T17g, P1-T18i, P1-T18j, P1-T19b
- Referans: bu dosya §2.7, `01 §1`, `03 §10`, `06 §6.4, §9`, `07 §2, §4.2`, `ADR 0086`, `ADR 0100`
- Dosyalar: `plugins/audit/*`, `apps/server/src/{api/{audit,schemas/audit},configured-server,index,services/tenancy/{pagination,platform-routes}}.ts`, `packages/kernel/{migrations/0017_audit_source_events.sql,src/{db/{audit,migrate.test},events/{catalog,consumers,dispatcher,plugin-events*,processor},identity/{audit,sessions.test,totp.test},plugins/{context,permissions}}.ts}`, `packages/plugin-sdk/{api.md,src/{events,manifest,registries.test,server}.ts}`, `packages/postgres/src/{audit.integration.test,platform-tenancy.integration.test,schema/operations}.ts`, `package.json`, `pnpm-lock.yaml`
- İş: İlk parti audit eklentisini SDK üzerinden çekirdek olaylarına bağla ve eksik plan oluşturma olayını tamamla. Tenant denetim kayıtlarını aktör, eylem, tarih ve özne süzgeçleriyle sayfala.
- Kabul kriterleri: Gerçek Postgres ve pg-boss, çekirdek olaylarının tenant etkinliği olmadan ve tekrar teslimde tek kez kaydedildiğini doğrular. Canlı HTTP, tenant izolasyonunu, audit iznini, süzgeçleri ve sayfalamayı doğrular. Denetim yazımı hatası tüketim kaydını geri alır. Mevcut append-only koruması geçerlidir.
- Doğrulama: Canlı Postgres 19 ve pg-boss, tenant'ta etkin olmayan `audit` eklentisinin yönetim olaylarını kaydettiğini, başarısız tüketimi geri alıp yeniden işlediğini ve iki tüketicinin aynı olayı çoğaltamadığını doğruladı. Canlı HTTP, izin ve tenant sınırları içinde tarih, aktör, eylem ve özne filtreleriyle sayfalamayı doğruladı.

### P1-T20b — TOTP kurulum başlangıcını denetim kaydına al

- [x] Durum
- Bağımlılık: P1-T17g, P1-T17ja, P1-T20a
- Referans: `03 §10`, `07 §4.1`, bu dosya §2.7, `ADR 0086`, `ADR 0130`
- Dosyalar: `packages/kernel/src/identity/{audit,totp,totp.test}.ts`, `packages/postgres/src/totp.integration.test.ts`
- İş: Bekleyen TOTP faktörü yazımıyla platform denetim kaydını atomik olarak tamamla.
- Kabul kriterleri: Her iki kurulum ucu yeni kayıt için oturum ve yöntemi kaydeder. Aynı oturumdaki eşzamanlı tekrar tek kayıt üretir. Başarısız audit yazımı önceki bekleyen faktörü korur. Sır ve kullanıcı e-postası denetim kaydında bulunmaz.
- Doğrulama: Canlı HTTP ve PostgreSQL testinde her iki kurulum yolu, önceki faktörün geri yüklenmesi ve eşzamanlı tekrar sınandı. `pnpm verify --maxWorkers=1` 1.270, `pnpm test:db --maxWorkers=2` 51 testle geçti. Temiz Mailpit Compose kurulumunda ilk giriş 46 saniyede tamamlandı. Yeniden başlatılan veritabanında başlangıç ve tamamlama kaydı birer kez bulundu ve Chromium tekrar giriş yaptı. Altı npm sürümünün yayın yaşı için yerel provada geçici istisna kullanıldı.

### P1-T20 — Temel audit
- [x] Durum
- Bağımlılık: P1-T10, P1-T18, P1-T20a, P1-T20b, P1-T22
- Referans: bu dosya §2.7, `03 §10`, `07 §4.1–§4.3`, `ADR 0086`, `ADR 0100`
- Dosyalar: `plugins/audit/*`, `apps/server/src/api/audit.ts`, `packages/postgres/src/{admin.integration.test,admin-audit-test-fixture}.ts`
- İş: audit eklentisi, kimlik olayları, `GET /api/v1/audit` (filtre: aktör, eylem, tarih, subject).
- Kabul kriterleri: Faz 1'deki her yönetim eylemi bir audit satırı üretir (test listesi); audit satırı güncellenemez.
- Kabul listesindeki Faz 1 tenant ve platform yazma işlemlerinin her biri canlı OpenAPI envanterinde doğrulanır. Sonraki fazların işlemleri kendi denetim senaryolarında izlenir. Üretim yönetim derlemesinden başarılı değişiklikler kaynak istek kimliğiyle outbox ve audit satırına kadar izlenir. Bir işlem iki yönetim olayı ürettiğinde her kaynak ayrı satıra bağlanır. Reddedilen değişiklik ve idempotent tekrar yeni kayıt üretmez. Kimlik sonuçları ayrı platform denetim testlerinde doğrulanır.
- Doğrulama: Canlı OpenAPI’deki 25 yazma ucu ve bunların 30 olay birleşimi derlenmiş yönetim uygulaması, Chromium, PostgreSQL ve pg-boss ile doğrulandı. Kaynak olay kimliği aktörü, kapsamı, özneyi ve zamanı korudu. Tenant askıdayken denetim kaydının yazılması, reddedilen işlemler ve idempotent tekrar sınandı. Kimlik denetimi ve `UPDATE`/`DELETE`/`TRUNCATE` koruması PostgreSQL testlerinde geçti. Yerel provada altı npm sürümüne geçici yayın yaşı istisnasıyla `pnpm verify --maxWorkers=1` 1.270, `pnpm test:db --maxWorkers=2` 51 testle geçti.

### P1-T21a — `@wrongform/ui` token ve tema temeli
- [x] Durum
- Bağımlılık: P1-T01
- Referans: `02 §7`, Faz 3 §2.12
- Dosyalar: `packages/ui/package.json`, `packages/ui/src/{index,theme,tokens.css}`
- İş: Renk, tipografi, boşluk, radius, gölge ve hareket token'ları. Tema moduna ve tenant kapsamına CSS özel değerleri uygula.
- Kabul kriterleri: Varsayılan açık ve koyu paletler, sistem tercihi, bağımsız ve iç içe tema kapsamları gerçek tarayıcıda çalışır. Geçersiz token değeri reddedilir.

### P1-T21b — `@wrongform/ui` temel kontroller ve içerik
- [x] Durum
- Bağımlılık: P1-T21a
- Referans: `02 §7`
- Dosyalar: `packages/ui/src/{components/*,index.ts}`, `packages/ui/package.json`
- İş: `Button`, `IconButton`, `Input`, `Textarea`, `Field`, `Badge`, `Card`, `Skeleton` ve `EmptyState`.
- Kabul kriterleri: Temel bileşenler açık LTR ve koyu RTL bağlamlarında axe denetiminden geçer. Klavye sırası ve alan bağlantıları Chromium'da doğrulanır. RTL erişilebilirlik görünümü snapshot ile korunur.

### P1-T21c — `@wrongform/ui` seçim kontrolleri
- [x] Durum
- Bağımlılık: P1-T21b
- Referans: `02 §7`
- Dosyalar: `packages/ui/src/{components/*,index.ts}`, `packages/ui/package.json`
- İş: Radix `Select`, `Checkbox`, `RadioGroup`, `Switch` ve `Slider` sarmalayıcıları.
- Kabul kriterleri: Kontrollü ve kontrolsüz değerler, HTML form alanları, devre dışı seçenekler, odak ve klavye etkileşimi Chromium'da doğrulanır. Açık LTR ve koyu RTL bağlamları axe denetiminden geçer ve RTL erişilebilirlik görünümü snapshot ile korunur.

### P1-T21d — `@wrongform/ui` aranabilir Combobox
- [x] Durum
- Bağımlılık: P1-T21c
- Referans: `02 §7`
- Dosyalar: `packages/ui/src/{components/combobox*,index.ts}`, `packages/ui/package.json`
- İş: Filtrelenebilir seçenek listesi, metin girdisi odağı ve seçilmiş değerin form ile entegrasyonu.
- Kabul kriterleri: Klavye ve fareyle seçim, devre dışı seçenek, zorunlu alan, Escape ve form reset davranışı Chromium'da doğrulanır. Açık LTR ve koyu RTL için axe ve RTL snapshot çalışır.

### P1-T21e — `@wrongform/ui` odak katmanları
- [x] Durum
- Bağımlılık: P1-T21d
- Referans: `02 §7`
- Dosyalar: `packages/ui/src/{components/*,index.ts}`, `packages/ui/package.json`
- İş: Radix `Dialog`, `AlertDialog`, `Popover` ve `Tooltip` sarmalayıcıları ve odak katmanı bileşimi.
- Kabul kriterleri: Açma ve kapama klavye ve fareyle çalışır. Modal odak içeride kalır ve açıcıya döner. İç içe etkileşimlerde Escape en üst katmanı kapatır. Açık LTR ve koyu RTL bağlamlarında axe ve RTL snapshot çalışır.

### P1-T21f — `@wrongform/ui` menüler ve görünüm gezinmesi
- [x] Durum
- Bağımlılık: P1-T21e
- Referans: `02 §7`
- Dosyalar: `packages/ui/src/{components/*,index.ts}`, `packages/ui/package.json`
- İş: Radix `DropdownMenu`, `ContextMenu`, `Tabs` ve `Accordion` sarmalayıcıları.
- Kabul kriterleri: Eylem menüleri fare ve klavyeyle çalışır. Tab ve Accordion yön, etkin durum ve panel bağlarını korur. Devre dışı öğeler atlanır. Açık LTR ve koyu RTL için axe ve RTL snapshot çalışır.

### P1-T21g — `@wrongform/ui` bildirim ve ikonlar
- [x] Durum
- Bağımlılık: P1-T21f
- Referans: `02 §7`
- Dosyalar: `packages/ui/src/{components/toast*,icons/*,index.ts}`, `packages/ui/package.json`
- İş: Radix `Toast`, RTL bildirim görünümü ve ayrı export edilen erişilebilir SVG ikon seti.
- Kabul kriterleri: Bildirim klavye kısayolu, eylem ve kapama çalışır. Axe ve RTL snapshot alınır. SVG ikonları gerektiğinde erişilebilir başlık alır ve tek ikon importu diğer ikonları bundle'a çekmez.

### P1-T21h — `@wrongform/ui` sanal tablo
- [x] Durum
- Bağımlılık: P1-T21g
- Referans: `02 §7–§8`
- Dosyalar: `packages/ui/src/{components/table*,index.ts}`, `packages/ui/package.json`
- İş: Yerel tablo, isteğe bağlı Scrollex satır sanallaştırması ve yapışkan başlık.
- Kabul kriterleri: 10.000 satırlık veri kümesinde yalnız görünür pencere, overscan ve odaktaki satır DOM'da kalır. Satır indeksleri, klavye, kaydırma, tablo semantiği ve açık LTR/koyu RTL axe/RTL snapshot doğrulanır.

### P1-T21 — `@wrongform/ui` temel tasarım sistemi
- [x] Durum
- Bağımlılık: P1-T21h
- Referans: `02 §7`
- Dosyalar: `packages/ui/src/{tokens.css,theme.ts,components/*,icons/*}`, `packages/ui/package.json`, `apps/docs/*`
- İş: token'lar (renk, tipografi, boşluk, radius, gölge; açık/koyu), tenant teması token ezme API'si, Radix sarmalayıcıları: Button, IconButton, Input, Textarea, Select, Combobox, Checkbox, RadioGroup, Switch, Slider, Dialog, AlertDialog, Popover, Tooltip, DropdownMenu, ContextMenu, Tabs, Accordion, Toast, Badge, Card, Table (sanal liste `@oxog/scrollex` ile), Field (label + açıklama + hata + aria bağları), Skeleton, EmptyState. İkon seti (SVG, tree-shakeable). RTL ve `prefers-reduced-motion` desteği. Bileşen galerisi sayfası (`apps/docs`).
- Kabul kriterleri: Her bileşen için axe testi, klavye testi, RTL snapshot'ı.
- Galeri: `apps/docs` statik Vite uygulaması tasarım sistemi bileşenlerini etkileşimli gösterir. Renk modu ve yön kontrolleri örneklerin gerçek kapsayıcısına uygulanır.
- Doğrulama: UI görevlerindeki Chromium testleri klavye, axe ve RTL kontrollerini kapsar. Galerinin üretim çıktısı Chromium'da açılır ve paketlenen bileşen stilleri uygulanır.

### P1-T21i — Radix UI bakım sürümlerini güncelle
- [x] Durum
- Bağımlılık: P1-T21
- Referans: `02 §7`, ADR 0287
- Dosyalar: `packages/ui/package.json`, `pnpm-lock.yaml`
- Kabul kriterleri: Radix paketleri çalışma alanı çözümlemesinin seçtiği kararlı sürümlere sabitlenir. Dondurulmuş kurulum geçer. Seçim, klavye odağı, erişilebilirlik ve CSP kapsamındaki açılır katmanlar doğrulanır.
- Doğrulama: Dondurulmuş kurulum 18 doğrudan Radix bağımlılığını doğruladı. Erişilebilirlik, klavye, giriş ve paylaşım tarayıcı testleri ile üretim ve Vite editör senaryoları geçti. Temiz Docker kurulumunda parola, TOTP ve e-posta bağlantısıyla giriş çalıştı. `pnpm verify --maxWorkers=2` ile 2.476 genel test ve altı süre testi geçti.

- Faz 6 adım ayarlarında kullanılan Radix bileşenleri, kurulumun yayın yaşı eşiğini geçen 6 Aralık 2026 bakım sürümlerine güncellendi.

### P1-T22a — Tarayıcı istemcisi, yönetim kabuğu ve kimlik sayfaları

- [x] Durum
- Bağımlılık: P1-T16g, P1-T16j, P1-T17b, P1-T17c, P1-T17d, P1-T17f, P1-T18h, P1-T18i, P1-T19b, P1-T20a, P1-T21
- Referans: `01 §6–§7`, `02 §6–§7`, `07 §1–§4.3`, `ADR 0074`, `ADR 0082`, `ADR 0085`, `ADR 0101`
- Dosyalar: `apps/admin/*`, `packages/sdk-js/*`, `packages/postgres/{package.json,src/{admin.integration.test,identity-test-fixture,totp.integration.test}.ts}`, kök `package.json`, `pnpm-lock.yaml`
- İş: Vite yönetim uygulamasını, `@wrongform/sdk` kimlik ve okuma istemcisini, History API yönlendiricisini, `tr` / `en` mesajlarını ve tenant seçimini bağla. Giriş, TOTP doğrulama ve kayıt, magic link isteği, davet kabulü ve çıkışı mevcut HTTP uçlarıyla çalıştır. Genel tenant görünümü, eklenti listesi ve audit geçmişini gerçek API'den oku.
- Kabul kriterleri: Üretim dağıtımı Chromium ve gerçek HTTP/Postgres üzerinde açılır. Derin bağlantı girişten sonra korunur, tenant seçimi yeni HTML ve import map yükler, okuyamayan rol eklenti menüsünü ve sayfayı açamaz. Kimlik formları, tarayıcı gezinmesi, iki dil ve klavye erişimi doğrulanır.
- Doğrulama: Canlı Chromium, Postgres 19 ve pg-boss testi parola ile girişi, TOTP kaydı ve kurtarma kodunu, davet ve e-posta bağlantısı kabulünü, Türkçe dil seçimini, tenant'a bağlı import map'i ve editörün eklenti sayfasından dışlanmasını doğruladı. E-posta bağlantıları test bildirim cephesinden alındı.

### P1-T22b — Tenant ayarları ve erişim yönetimi ekranları

- [x] Durum
- Bağımlılık: P1-T22a, P1-T18d, P1-T18e, P1-T18f, P1-T18g, P1-T18h, P1-T18i
- Referans: `02 §6–§7`, `07 §2, §4.2`, `ADR 0090–0095`, `ADR 0102`
- Dosyalar: `apps/admin/*`, `packages/sdk-js/*`, `apps/server/src/http/adapter.ts`, `packages/postgres/src/admin.integration.test.ts`, `pnpm-lock.yaml`
- İş: Genel ayarları, üye ve davetleri, rolleri, çalışma alanları ve grant'leri, API anahtarlarını yönetim kabuğunda düzenle. Sürümlü yazımları, tenant kapsamı ve izinleri mevcut HTTP API'sine bağla.
- Kabul kriterleri: Canlı tarayıcı, tenant ayarı güncellemesini ve eski sürümün reddini, roller ve üye daveti/ataması, çalışma alanı ve grant değişikliklerini ve tek sefer gösterilen API anahtarını doğrular. Önceki tenant'a ait açık ekran değişiklik yapamaz.
- Doğrulama: Canlı Chromium ve Postgres 19, iki sekmede eski ETag ve değişmiş tenant kapsamının reddini, üye davet ve rol atamasını, çalışma alanı ve grant düzenleme ile arşivlemeyi, API anahtarı oluşturma ve iptalini doğruladı. Anahtar listede ve kalıcı tarayıcı depolamasında görünmedi.

### P1-T22c — Tenant eklenti ayarları ekranı

- [x] Durum
- Bağımlılık: P1-T19b, P1-T22b
- Referans: `02 §6–§7`, `07 §2, §4.2`, `ADR 0099`, `ADR 0103`
- Dosyalar: `apps/admin/{locales/*,src/{api.tsx,pages/settings/*}}`, `apps/server/src/services/{plugins/tenant-plugins,tenancy/record-revision}.ts`, `packages/sdk-js/src/{index,schemas}.ts`, `packages/postgres/src/{admin.integration.test,tenant-plugins.integration.test,plugin-test-fixture}.ts`
- İş: Eklenti ayrıntısını, bağımlılıkları, tenant tercih ve etkinlik durumunu göster. JSON Schema alanlarını düzenle, desteklenen basit alanlar ve genel JSON düzenleme yoluyla tenant override'larını kaydet. Manifest sırlarını salt yazım arayüzüne bağla.
- Kabul kriterleri: Canlı tarayıcı etkinleştirme, bağımlılık reddi, tipli ayar girişi, güncel olmayan ayarların reddi ve şifreli sır yazımını doğrular. Okuma izni yazım arayüzü açmaz.
- Doğrulama: Chromium ve Postgres ile tipli ve JSON ayar kaydı, eşzamanlı yazım, bağımlılık, sır girişi ve salt okuma izni doğrulandı. `pnpm verify`, `pnpm test:db` ve `pnpm build` başarılı.

### P1-T22d — Platform planları ve tenant yönetimi ekranları

- [x] Durum
- Bağımlılık: P1-T18b, P1-T18c, P1-T22a
- Referans: `02 §6–§7`, `07 §4.3`, `ADR 0088–0089`, `ADR 0104`
- Dosyalar: `apps/admin/{locales/*,src/{main,api}.tsx,src/pages/platform/*}`, `packages/sdk-js/src/{index,schemas}.ts`, `packages/postgres/src/admin.integration.test.ts`
- İş: Platform yöneticisinin plan ve limit oluşturup düzenlemesini, aktif bir hesapla tenant açmasını, tenant adını ve planını değiştirmesini, askıya alma ve etkinleştirmeyi mevcut API'ye bağla.
- Kabul kriterleri: Canlı tarayıcı, MFA sonrası plan ve tenant oluşturma, sınırsız ve sıfır limit ayrımı, güncel olmayan plan kaydının reddi ve tenant askıya alma ile yeniden etkinleştirmeyi doğrular. Tenant üyesi platform sayfalarını açamaz.
- Doğrulama: Chromium ve PostgreSQL 19 ile plan ve tenant formları, kota ayrımı, revizyon yarışı, plan değişimi, askıya alma ve yeniden etkinleştirme doğrulandı. MFA doğrulayan platform yöneticisinin açabildiği iki sayfayı tenant editörü açamadı. `pnpm verify`, `pnpm test:db` ve `pnpm build` başarılı.

### P1-T22e — Platform eklenti, kuyruk ve sağlık ekranları

- [x] Durum
- Bağımlılık: P1-T18j, P1-T19a, P1-T22d
- Referans: `02 §6–§7`, `07 §4.3`, `ADR 0096`, `ADR 0098`, `ADR 0105`
- Dosyalar: `apps/admin/{locales/*,src/{main,api}.tsx,src/pages/{paged-table.tsx,platform/*}}`, `packages/sdk-js/src/{index,schemas}.ts`, `packages/postgres/src/{admin.integration.test,config.integration.test,plugin-installations.integration.test,plugin-test-fixture}.ts`
- İş: Eklenti durumunu, izin listesini ve bekleyen aday onayını yönetim paneline bağla. Sağlığı, pg-boss kuyruklarını ve kalıcı olay teslimi hatalarını göster. Kullanıcı doğrulamasıyla bir teslimi yeniden denemeye al.
- Kabul kriterleri: Canlı tarayıcı güncel eklenti adayını onaylar, eski adayı reddeder ve yeniden başlatma durumunu gösterir. Sağlık ekranı `503` yanıtında kontrol ayrıntılarını gösterir. İş ekranı farklı sayfa imleçleriyle iki görünümü yükler ve onaylanan teslimi yeniden denemeye alır. Tenant kullanıcısı platform ekranlarını açamaz.
- Doğrulama: Chromium ve PostgreSQL 19, gerçek eklenti yükseltmesinde güncel adayın onayını ve eski adayın reddini, ayrıntılı sağlıkta `200` ve `503` durumlarını, ayrı cursor'ları, teslim neslini ve platform erişim sınırını doğruladı. `pnpm verify`, `pnpm test:db` ve `pnpm build` başarılı.

### P1-T22f — Yönetim sayfaları ve kimlik adımlarının belge başlıkları

- [x] Durum
- Bağımlılık: P1-T22a, P1-T17ja, P1-T24i
- Referans: `00 §6`, `02 §6–§7`, `07 §3`, `ADR 0128`
- Dosyalar: `apps/admin/src/{page-heading,main}.tsx`, `apps/admin/src/pages/{auth/*,setup/setup,paged-table,settings/{organization,workspaces,workspace-grants},platform/jobs}.tsx`, `deploy/smoke-browser.mjs`, `packages/postgres/src/admin.integration.test.ts`
- İş: Etkin yönetim veya kimlik görünümüne göre tarayıcı belge başlığını yerelleştir. Modal ve alt bölüm başlıkları belge başlığını değiştirmez.
- Kabul kriterleri: Üretim imajında Chromium başlığın kurulum, giriş, MFA, kurtarma kodu, platform ve güvenlik görünümlerini takip ettiğini doğrular. Dili değiştirmek ve tarayıcıda geri gitmek başlığı günceller. Canlı yönetim testinde çalışma alanları sayfası izin dialog'u açıldığında da başlığını korur.
- Doğrulama: `pnpm verify --maxWorkers=1` 1.269, `pnpm test:db --maxWorkers=1` 51 testle geçti. Temiz Chromium Compose provasında ilk giriş Mailpit ile 47, Mailpit olmadan 17 saniye sürdü. Yeniden başlatma sonrası giriş ve başlık kontrolleri geçti. Altı npm sürümünün yayın yaşı için yalnız yerel provada geçici istisna kullanıldı.

### P1-T22g — Yönetimde denetim geçmişini filtreleme

- [x] Durum
- Bağımlılık: P1-T20a, P1-T22a, P1-T22f
- Referans: `02 §6–§7`, `07 §2, §4.2`, `ADR 0100`, `ADR 0129`
- Dosyalar: `apps/admin/{locales/*,src/pages/{paged-table,settings/audit}.tsx,src/pages/settings/settings.module.css}`, `packages/sdk-js/src/index{,.test}.ts`, `packages/postgres/src/admin.integration.test.ts`
- İş: Denetim ekranından mevcut tenant API filtrelerini uygula ve temizle. Son uygulanan koşullarla cursor sayfalamayı sürdür.
- Kabul kriterleri: Chromium ve PostgreSQL'de birleşik filtre doğru kayıtları döner. Devam sayfası aynı koşulları kullanır ve yeni filtre ilk sayfaya döner. Geçersiz zaman aralığı istek gönderilmeden açıklanır. Tenant değişiminde başlangıç görünümü gelir. İki dil ve dar ekran kontrol edilir.
- Doğrulama: Canlı Chromium 51 eşleşmeyi 50 ve 1 kayıtlık iki sayfada okudu. Kaydedilmemiş form değişikliği devam sorgusuna yansımadı. UTC dönüşümü, ters aralık, sonuçsuz filtre, temizleme ve tenant değişimi sınandı. `pnpm verify --maxWorkers=1` 1.270, `pnpm test:db --maxWorkers=2` 51 testle geçti. Temiz Mailpit Compose kurulumu ve yeniden başlatma sonrası giriş başarılı. Altı npm sürümünün yayın yaşı için yerel provada geçici istisna kullanıldı.

### P1-T22h — Yönetim panelinin gezinmesi ve genel bakışı

- [x] Durum
- Bağımlılık: P1-T21, P1-T22a, P1-T22b, P1-T22d
- Referans: `02 §7`, `07 §4.1–§4.3`, `ADR 0133`
- Dosyalar: `apps/admin/{src/*,src/pages/overview.*,locales/*}`, `packages/ui/src/icons/index.tsx`, `packages/postgres/src/admin.integration.test.ts`
- İş: Masaüstünde gruplu yan gezinme, mobilde Radix Dialog gezinmesi ve gerçek platform/kuruluş verilerini kullanan genel bakış.
- Kabul kriterleri: Genel bakış mevcut yönetim izinlerine göre verileri ve aksiyonları gösterir. Kuruluş satırı oturumdaki etkin kuruluşu değiştirir. Dar ekranda gezinme klavye ile açılıp kapanır. Mevcut ayar uçları ve kimlik akışları aynı arayüz kabuğunda çalışır.
- Doğrulama: Üretim imajında Chromium platform durumunu, demo kuruluşunu ve üç örnek çalışma alanını gösterdi. 390 pikselde yatay taşma oluşmadı. Entegrasyon testi klavyeyle menü açma, Escape ile odak dönüşü, hesap bilgileri ve etkin kuruluş seçimini doğruladı. Radix paketleri npm’deki kararlı sürümlerle eşleşti.

### P1-T22 — `apps/admin` kabuğu ve ayar ekranları
- [x] Durum
- Bağımlılık: P1-T21, P1-T18, P1-T19, P1-T18k, P1-T22a, P1-T22b, P1-T22c, P1-T22d, P1-T22e, P1-T22f, P1-T22g, P1-T22h
- Referans: `07 §4.1–§4.3`
- Dosyalar: `apps/admin/src/{main,router,app-shell,api}.tsx`, `pages/auth/*`, `pages/settings/*`, `pages/platform/*`
- İş: küçük kendi router'ımız (History API + desen eşleme, kod bölme), `@wrongform/sdk` taslağı (Faz 1 uçları), oturum ve izin bağlamı, tenant değiştirici, gezinme. Sayfalar: giriş, MFA, magic link, davet kabul; ayarlar: genel, üyeler, roller, workspace'ler, API anahtarları, eklentiler (JSON Schema'dan otomatik config formu), audit; platform: tenant'lar, planlar, eklentiler, işler. i18n `tr`, `en`.
- Kabul kriterleri: E2E: platform admin tenant oluşturur → owner davet eder → owner editör davet eder → editör eklenti ayarlarını göremez (izin).
- Doğrulama: `admin.integration.test.ts` derlenmiş uygulamada Chromium ve PostgreSQL ile platform yöneticisinin ilk sahibi davet etmesini, sahibin editörü davet etmesini ve editörün eklenti ayarlarına erişememesini doğruladı. `smtp.integration.test.ts` gerçek Mailpit üzerinden davet ve giriş bağlantısı teslimini sınadı. Her iki test 51 testlik `pnpm test:db --maxWorkers=2` koşusunda geçti.

### P1-T22i — Girişten çalışma alanına geçiş

- [x] Durum
- Bağımlılık: P1-T22h, P1-T24
- Referans: §2.4, `02 §7`, `07 §4.1`, ADR 0145
- Dosyalar: `apps/admin/{src/*,src/pages/overview.*,locales/*,package.json,vite.config.ts}`, `packages/postgres/src/admin.integration.test.ts`, `pnpm-lock.yaml`
- İş: Tek üyelikte kuruluşu otomatik aç. Birden fazla üyelikte seçim göster. Platform yönetiminin ayrı genel bakışını ve gezinmesini sağla. Giriş ve çalışma alanı kabuğunu Tailwind ile düzenle.
- Kabul kriterleri: Tek kuruluşun olduğu ilk giriş seçim istemez. Birden fazla kuruluşta açık seçim yapılır. Platform ve çalışma alanı menüleri ayrı açılır. Mobilde odak, dil ve dar ekran yerleşimi doğrulanır.
- Doğrulama: Chromium ve PostgreSQL, tek ve çok üyelikli girişleri, klavye seçimini ve aynı hesapla iki bölüm arasındaki geçişi doğruladı. Açık ve koyu mobil giriş ekranlarında axe ihlal bildirmedi. 1.388 kaynak ve motor testi ile 56 PostgreSQL testi geçti.

### P1-T22ia — Girişte yönetim bağlantısının sayfa işaretini koru

- [x] Durum
- Bağımlılık: P1-T22i
- Referans: §2.4, `07 §4.1`, ADR 0145, ADR 0682, ADR 1555
- Dosyalar: yönetim yönlendiricisi, giriş kabuğu, tarayıcı giriş testi ve paketli kurulum provası
- Kabul kriterleri: Oturumsuz yönetim bağlantısının yol, sorgu ve sayfa işareti ilk kurulum, giriş yöntemi geçişi ve MFA boyunca korunur. Tarayıcının oluşturduğu giriş ve kurulum adresinin HTTP sorgusu sayfa işaretini içermez. Mevcut giriş ve e-posta kurtarma bağlantıları aynı biçimde açılır.
- Doğrulama: 21 odaklı Chromium testi geçti. Paketli uygulama temiz PostgreSQL kurulumunda parola ve MFA sonrasında, yeniden başlatıldığında ise Mailpit giriş bağlantısı ve MFA sonrasında başlangıçtaki platform adresini sorgusu ve sayfa işaretiyle açtı. Anonim kuruluş bağlantısı e-posta yöntemine geçerken aynı sayfa işaretini korudu.

### P1-T22ib — Kuruluş seçiminden sonra yönetim belgesini yenile

- [x] Durum
- Bağımlılık: P1-T22ia
- Referans: §2.4, `07 §4.1`, ADR 0145, ADR 1260, ADR 1558
- Dosyalar: yönetim yönlendiricisi, kuruluş seçim ekranı, tarayıcı testi ve paketli kurulum provası
- Kabul kriterleri: Kuruluş seçimi başarılı olduğunda tarayıcı hedef yol ve sorgu değişmese bile yeni belge isteği yapar. Sayfa işareti korunur. Oturum kapalıyken açılan editör bağlantısı kuruluş seçildikten sonra güncel eklenti haritasıyla açılır.
- Doğrulama: Düzeltmeden önce Chromium kuruluş seçiminden sonra aynı belgeye gitti ve demo editörü açılmadı. 23 hedefli tarayıcı testi geçti. GitHub CI imajına yeni yönetim paketinin eklendiği yerel demoda e-posta girişi ve kuruluş seçimi, editörü sayfa işaretiyle açtı. Sayfa yenilendiğinde taslak ve daha önce kaydedilen yanıt okunabildi. Temiz Docker Compose provasında farklı bir kuruluş seçiliyken açılan yanıt bağlantısı da sayfa işaretini koruyarak yanıtı açtı.

### P1-T22j — Kuruluş girişi için genel ana sayfa

- [x] Durum
- Bağımlılık: P1-T22i, P1-T24e
- Referans: §2.3–§2.4, `07 §4.1`, ADR 0605
- Dosyalar: HTTP uygulamasında ana sayfa rotası, yönetim kabuğu, giriş görünümü, dil dosyaları ve tarayıcı testleri
- İş: Kurulum adresinde WrongForm’u tanıtan kısa bir ana sayfa sun. Kuruluş girişini öne çıkar. Kurulum yönetimini ayrı hedefe bağla, mevcut giriş ve kurulum akışlarını kullan.
- Kabul kriterleri: Ana sayfa açıkken profil isteği ve kuruluşa özel veri yoktur. Kuruluş ve platform yönetimi bağlantıları doğru giriş akışını başlatır. Türkçe ve İngilizce seçim, klavye ve 390 piksel görünümü çalışır. Kendi alan adlı form giriş noktaları mevcut kurallarla çalışır.
- Doğrulama: Anonim HTTP ve 390 piksel Chromium testleri geçti. Çalışan demo imajında profil isteği olmadan ana sayfa, Türkçe görünüm ve kuruluş girişine geçiş doğrulandı. 2337 genel test ve altı süre testi geçti.

### P1-T23a — `core-functions` eklentisinin dağıtımı

- [x] Durum
- Bağımlılık: P1-T05, P1-T14, P1-T15
- Referans: `05 §6`, `06 §8`, `ADR 0076`
- Dosyalar: `plugins/core-functions/*`, `packages/plugin-sdk/{src/client.ts,api.md}`, `packages/testing/src/purity*.ts`, `pnpm-lock.yaml`
- İş: Standart fonksiyon kataloğunu public SDK'dan sun. Kataloğu sunucu ve runtime girişlerinde kaydet, CLI ile dağıtımı paketle.
- Kabul kriterleri: İki giriş aynı kataloğu WFX çağrı adlarıyla birer kez kaydeder. CLI dağıtımın bütünlüğünü ve iki girişin uyumluluğunu doğrular.
- Doğrulama: Kernel kurulum kontrolünde 54 fonksiyon kaydedildi ve runtime girişinin metadata'sı bulundu. İki girişin kayıt testi ve CLI uyumluluk denetimi geçer.

### P1-T23b — `example-hello` eklentisinin dağıtımı

- [x] Durum
- Bağımlılık: P1-T14, P1-T15
- Referans: `06 §5, §8–§10`, `07 §1`, `ADR 0077`
- Dosyalar: `plugins/example-hello/*`, `pnpm-lock.yaml`
- İş: Örnek alanı, WFX fonksiyonunu, hook'u, event aboneliğini ve HTTP rotasını public SDK ile kaydet. Dört girişi CLI ile paketle.
- Kabul kriterleri: Sunucu ve üç istemci girişindeki kayıtlar test edilir. CLI dört girişin bütünlüğünü ve uyumluluğunu doğrular.
- Doğrulama: Dört girişin kaynak kayıt testleri ve paket üzerinde `wrongform-plugin check` geçer.

### P1-T23 — `core-functions` ve `example-hello` eklentileri
- [x] Durum
- Bağımlılık: P1-T23a, P1-T23b, P1-T23c, P1-T16
- Referans: `05 §6`, `06 §8`
- Dosyalar: `plugins/core-functions/*`, `plugins/example-hello/*`, `apps/server/test/plugin-environments.e2e.ts`
- İş: `core-functions` engine stdlib'ini `functions` registry'sine kaydeder (sunucu ve runtime). `example-hello`: bir alan tipi (`hello`), bir fonksiyon (`hello.greet`), bir hook (`form.beforePublish` no-op), bir event aboneliği, bir HTTP route, dört entry. E2E testi: sunucu açılır, eklenti `installed`; Playwright ile bir test sayfası import map üzerinden `runtime`, `builder`, `print` bundle'larını yükler ve kayıtların gerçekleştiğini doğrular.
- Kabul kriterleri: Çıkış kapısındaki dört ortam doğrulaması bu testle kanıtlanır.
- Doğrulama: Standart WFX kataloğunun iki girişte aynı adlarla kaydı ve örnek eklentinin dört ortamı `pnpm verify --maxWorkers=2` ile doğrulandı. PostgreSQL olayı, P1-T16i'de doğrulanan `ctx.log` cephesinde bağlamlı kayıt üretti.

### P1-T23c — Canlı sunucu ve tarayıcı eklenti yükleme testi

- [x] Durum
- Bağımlılık: P1-T16d, P1-T16h, P1-T23b
- Referans: `06 §7–§10`, `07 §1, §3`, `ADR 0077`, `ADR 0079`
- Dosyalar: `apps/server/test/plugin-environments.e2e.ts`, `apps/server/{package.json,tsconfig.json}`, `vitest.config.ts`
- İş: CLI ile üretilen `example-hello` dağıtımını kurulum kilidiyle kernel'e yükle. Gerçek HTTP sunucusundan sunucu katkısını çağır. Chromium'da tenant ve entry kapsamlı import map ile runtime, builder ve print modüllerini çalıştır.
- Kabul kriterleri: Kernel sunucu alanını, WFX işlevini ve event aboneliğini kaydeder, HTTP rotası selamlama döner. Chromium üç istemci kaydını ve runtime ile print bileşenlerinin çıktısını doğrular.
- Doğrulama: `pnpm verify` içindeki canlı sunucu testi, üretim CLI ve ortak tarayıcı paketleriyle dört ortamı doğrular.

### P1-T24a — İlk platform yöneticisi CLI komutu

- [x] Durum
- Bağımlılık: P1-T09, P1-T17b, P1-T17c, P1-T17g
- Referans: `01 §3`, `02 §1, §11`, bu dosya §2.4, `ADR 0106`
- Dosyalar: `apps/server/{src/cli.ts,package.json}`, `packages/kernel/src/{index,identity/{audit,platform-admin,platform-admin.test}}.ts`, `packages/postgres/src/platform-admin.integration.test.ts`, `tooling/wrongform-cli/*`, kök `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `README.md`
- İş: Migration uygulanmış PostgreSQL'de ilk platform yöneticisini `wrongform create-platform-admin` ile oluştur. Hesabı ve platform denetim satırını aynı transaction'da yaz. Kurulum parolası stdin, bağlantı URL'si dosya yoluyla alınır.
- Kabul kriterleri: İki eşzamanlı komuttan yalnızca biri hesap oluşturur. Var olan kullanıcı yükseltilmez ve yönetici parolası değiştirilmez. Geçerli parola scrypt ile doğrulanır, ilk girişte MFA uygulanır ve denetim kaydı sır içermez.
- Doğrulama: Derlenmiş CLI ve PostgreSQL 19 testleri eşzamanlı kurulum, e-posta çakışması, şifrenin korunması, denetim hatasında geri alma ve MFA gereksinimini doğruladı. `pnpm verify`, `pnpm test:db` ve `pnpm build` başarılı.

### P1-T24b — CLI migration ve eklenti envanteri

- [x] Durum
- Bağımlılık: P1-T09, P1-T16j, P1-T19a, P1-T24a
- Referans: `01 §3–§4`, `06 §9`, `ADR 0098`, `ADR 0107`
- Dosyalar: `apps/server/src/{cli,core-packages}.ts`, `packages/kernel/src/{index,db/migrate,plugins/{installation-preparation,installations,loader}}.ts`, `packages/postgres/src/{installation-cli.integration.test,platform-admin.integration.test,installation-cli-test-fixture}.ts`, kök `package.json`, `README.md`
- İş: `migrate` ve `plugins list` komutlarını, ardından `pnpm db:migrate` geliştirme komutunu ekle. Migration eklenti planını sunucu açılışıyla paylaş. Eklenti envanteri çalışma zamanı durumunu PostgreSQL'den okur.
- Kabul kriterleri: Temiz ve ikinci çalıştırmada migration defteri doğrulanır. Kurulum kilidindeki doğrulanmış eklentiler için migration çalışır. Onay bekleyen yükseltme ve bağımlıları bekler, onay sonrası migration uygulanır. CLI eklenti sunucu girişini çalıştırmaz ve kurulu olarak işaretlemez. Envanter yalnız mevcut kayıtların platform üstverisini döndürür.
- Doğrulama: PostgreSQL 19 üzerinde derlenmiş CLI eşzamanlı temiz kurulum, yeniden çalıştırma, bekleyen ve onaylı aday, güncelliğini yitiren planın reddi ve yalnız normal başlatmada eklenti yüklenmesiyle doğrulandı. `pnpm db:migrate` ayrı temiz bir veritabanında çalıştı. `pnpm verify`, `pnpm test:db` ve `pnpm build` başarılı.

### P1-T24c — CLI sunucu ve worker başlangıcı

- [x] Durum
- Bağımlılık: P1-T09, P1-T16b, P1-T16j, P1-T24b
- Referans: `01 §3–§4`, `02 §1, §8`, `ADR 0097`, `ADR 0108`
- Dosyalar: `apps/server/{package.json,src/{cli,main,serve-cli}.ts}`, `tooling/wrongform-cli/src/cli.ts`, `packages/postgres/src/{installation-cli-test-fixture,serve-cli.integration.test}.ts`, `pnpm-lock.yaml`, `README.md`
- İş: `serve` komutunu açık JSON ayarı, kurulum bağlantısı ve uygulama/platform rol havuzlarıyla mevcut sunucu bileşimine bağla. API, worker ve birleşik modda dinleme ve kapanışı doğrula.
- Kabul kriterleri: Derlenmiş komut doğru rolleri ve aynı PostgreSQL hedefini doğrular. API yönetim dağıtımını açar, ayrı worker olay teslim eder ve birleşik mod iki işi yapar. SIGINT ve SIGTERM düzgün kapanır. Geçersiz ayar değerleri çıktıya girmez.
- Doğrulama: İzole PostgreSQL 19 üzerinde derlenmiş CLI üç modda çalıştı. PostgreSQL rolleri ve veritabanı hedefi, API hazır yanıtı, ayrı ve birleşik worker'ın olay işlemesi, SIGINT/SIGTERM ve ayar hatasında sırların korunması doğrulandı. `pnpm verify`, `pnpm test:db` ve `pnpm build` başarılı.

### P1-T24d — Docker imajı ve Compose dağıtımı

- [x] Durum
- Bağımlılık: P1-T19a, P1-T22a, P1-T24a, P1-T24b, P1-T24c
- Referans: `01 §3–§4`, `02 §1, §11`, `ADR 0108`, `ADR 0109`
- Dosyalar: `Dockerfile`, `.dockerignore`, `deploy/*`, `tooling/wrongform-cli/{package.json,src/compose.ts}`, çalışma zamanı paketlerinin `package.json` dosyaları, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `README.md`
- İş: Root yetkisiyle çalışmayan çok aşamalı üretim imajını, kilitli çekirdek denetim ve kimlik eklentilerini, PostgreSQL ve opsiyonel Mailpit Compose servislerini hazırla.
- Kabul kriterleri: Temiz Compose kurulumu migration ve doğrudan PostgreSQL rollerini tamamlayıp yönetim arayüzünü açar. Compose yeniden başlatması sır ve hesap durumunu korur. İmajda geliştirme bağımlılıkları bulunmaz ve geçerli eklenti kilidi kullanılır. İlk yönetici CLI ile oluşturulabilir.
- Doğrulama: `deploy/smoke.sh` temiz Docker imajını, PostgreSQL rolleri, kilitli audit eklentisi, Mailpit, ilk yönetici girişi ve yeniden başlatma sonrası sır ile hesap kalıcılığıyla doğruladı. `pnpm verify --maxWorkers=2`, `pnpm test:db` ve `pnpm build` başarılı.

### P1-T24e — Tarayıcıdan ilk platform yöneticisi kurulumu

- [x] Durum
- Bağımlılık: P1-T17b, P1-T17c, P1-T22a, P1-T24a, P1-T24c, P1-T24d
- Referans: `01 §3`, `07 §3, §4.1`, bu dosya §2.4, `ADR 0110`
- Dosyalar: `apps/admin/{src/{main.tsx,router.tsx,api.tsx,pages/setup/*},locales/*}`, `apps/server/src/{cli.ts,serve-cli.ts,configured-server.ts,services/identity/setup-http.ts}`, `packages/kernel/src/{identity/platform-admin*,index.ts,errors.ts}`, `packages/sdk-js/src/*`, `packages/postgres/src/{setup,serve-cli}.integration.test.ts`, `tooling/wrongform-cli/src/compose.ts`, `Dockerfile`, `deploy/smoke.sh`, `README.md`
- İş: Compose ilk yönetici oluşturulana kadar kullanılan bir kurulum anahtarı üretir. HTTP süreci anahtar dosyası verilirse kurulum uçlarını açar. İki dilli yönetim sihirbazı anahtarı ve hesap bilgilerini alır, ardından normal girişe döner.
- Kabul kriterleri: Temiz kurulumda yönetim girişi sihirbaza açılır. Anahtar veya gönderilen origin geçersizse hesap yazılmaz. Anahtar URL ve yanıtlarda görünmez. CLI ve HTTP eşzamanlı çalışsa da en çok bir hesap oluşturulur. Hesap oluşturulduktan sonra sihirbaz kapanır. Tarayıcı, parola ve MFA ile panele ulaşır.
- Doğrulama: Chromium ilk hesabı oluşturup parola ve TOTP ile platform ekranına ulaştı. PostgreSQL eşzamanlı CLI ve HTTP kurulumunda tek hesap ve tek denetim kaydı yazdı. `pnpm verify --maxWorkers=2`, `pnpm test:db`, `pnpm build` ve `deploy/smoke.sh` başarılı.

### P1-T24e1 — İlk kurulumda anahtarı bulmayı ve e-posta adımını kolaylaştır

- [x] Durum
- Bağımlılık: P1-T24e, P1-T24hb, P1-T24i
- Referans: `01 §3`, `07 §4.1`, ADR 0110, ADR 0119 ve ADR 1308
- Dosyalar: kurulum arayüzü, yönetim çevirileri ve paketlenmiş Chromium provası
- Kabul kriterleri: Anahtar alanının yanındaki açılır yardım, Docker Compose komutunu gösterir. İsteğe bağlı SMTP alanları başlangıçta kapalı, klavyeyle erişilebilir ve sunucunun bildirdiği kurulumlarda kullanılabilir. SMTP girilen ve SMTP atlanan temiz kurulumlar ilk yönetici girişini tamamlar.
- Doğrulama: Paketlenmiş Chromium provası komutu 390 pikselde klavyeyle açtı. Temiz Compose kurulumlarında ilk giriş SMTP atlandığında 14, Mailpit kullanıldığında 16 saniye sürdü. Her iki kurulumda yeniden başlatma sonrası giriş geçti. Caddy HTTPS ve doğrulanmış WebSocket bağlantısı da geçti.

### P1-T24f — Sihirbazda dış erişim adresi

- [x] Durum
- Bağımlılık: P1-T17d, P1-T18h, P1-T24e
- Referans: `01 §3–§4`, `03 §3`, `07 §3, §4.1`, `ADR 0111`
- Dosyalar: `packages/kernel/{migrations/0018_installation_settings.sql,src/{config/installation-public-url*,db/migrate.test.ts,identity/{platform-admin*,magic-links*},index.ts}}`, `packages/postgres/src/{schema/{operations.ts,phase-1-schema.test.ts},setup.integration.test.ts,configured-server.integration.test.ts}`, `apps/server/src/services/{identity/setup-http.ts,tenancy/invitation-delivery.ts}`, `packages/sdk-js/src/*`, `apps/admin/{src/{main.tsx,pages/setup/*},locales/*}`, `tooling/db-tests/phase-1-rls.sql`, `README.md`
- İş: Kurulum ekranında dağıtım adresini varsayılan göster, düzenlenen HTTP(S) origin'i ilk yöneticiyle birlikte kaydet. API ve worker yeni giriş ve davet bağlantılarını kalıcı adresten üretir.
- Kabul kriterleri: Geçersiz adres hesap veya kurulum kaydı yazmaz. Hesap, adres ve kimlik denetimi birlikte commit veya rollback olur. CLI yarışı yalnız kazanan işlemin verisini bırakır. Başarılı tarayıcı kurulumundan sonra aynı dağıtımda ve yeniden başlatmada e-posta bağlantıları kayıtlı adresi kullanır. Mevcut kurulumlar ve CLI ile kurulanlar dağıtım adresini kullanmaya devam eder.
- Doğrulama: Chromium, kaydedilen kanonik adresi ve giriş akışını doğruladı. PostgreSQL testleri denetim hatasında geri almayı, CLI yarışını, ayrı worker ile davet ve yeniden başlatılan süreçle giriş bağlantısı üretimini kapsadı. `pnpm verify --maxWorkers=2`, `pnpm test:db`, `pnpm build` ve `deploy/smoke.sh` başarılı.

### P1-T24g — Yerel geliştirme çalıştırıcısı

- [x] Durum
- Bağımlılık: P1-T16j, P1-T22a, P1-T24a, P1-T24c, P1-T24d, P1-T24e
- Referans: AGENTS.md §9, `01 §3`, `ADR 0113`
- Dosyalar: `package.json`, `turbo.json`, `docker-compose.dev.yml`, `apps/admin/vite.config.ts`, `deploy/package.json`, `tooling/wrongform-cli/{package.json,src/{compose,dev,installation,installation.test}.ts}`, `README.md`
- İş: `pnpm dev` ile geliştirme Postgres'ini, API ve worker'ı ve Vite yönetim arayüzünü birlikte çalıştır. Uygulama bağlantı rolleri, migration ve ilk yönetici kurulumunu dağıtımla paylaş.
- Kabul kriterleri: Temiz başlangıçta tarayıcı sihirbazı ve API hazır olur. Vite yönetim değişikliklerini açık tarayıcıya yansıtır. Sunucu bağımlılığı değiştiğinde Turbo yeniden derler ve süreci yeniler. Yeniden başlatmalar yerel veriyi ve anahtarları korur. PostgreSQL test servisi ayrı kalır.
- Doğrulama: `pnpm dev` temiz Compose projesinde sihirbazı açtı. Chromium Vite sayfa yenilemesini doğruladı. Sunucu kaynağı değiştiğinde API süreci yenilendi, Vite ve PostgreSQL süreçleri ile kurulum anahtarı korundu. `pnpm verify --maxWorkers=2`, `pnpm test:db`, `pnpm build` ve `deploy/smoke.sh` geçti.
- Önceki sürümde dördüncü eklenti düzenlemesi geçici `dist` dizini kaldırılırken izleyiciyi kapattı. Dosya tabanlı hazırlıkla aynı izleme oturumu art arda 12 arka uç yeniden başlatmasını tamamladı ve ön yüz süreci korundu.

### P1-T24ha — İlk yöneticiyle şifreli kurulum ayarını kaydetme

- [x] Durum
- Bağımlılık: P1-T11a, P1-T24f
- Referans: `03 §4`, `ADR 0119`
- Dosyalar: `packages/kernel/src/identity/platform-admin*.ts`, `packages/postgres/src/setup.integration.test.ts`
- İş: İlk yönetici oluşturma hizmeti, çağıranın sağlayıcı şemasıyla doğruladığı isteğe bağlı kurulum sırrını mevcut sır deposuyla aynı transaction'a yazar. Yazım platform kapsamında çalışır. CLI'ın kurulum girişi aynı kalır.
- Kabul kriterleri: İlk yönetici, dış adres, şifreli ayar ve denetim kaydı birlikte commit veya rollback olur. CLI yarışını kaybeden çağrı sır yazmaz. Hesap oluşturulduktan sonraki denemeler ayarı güncelleyemez.
- Doğrulama: PostgreSQL testi denetim hatasında geri almayı, başarılı kurulumda ayarın şifreli saklanmasını ve CLI yarışını doğruladı. `pnpm verify --maxWorkers=2` 1.239, `pnpm test:db --maxWorkers=2` 46 testle geçti.

### P1-T24hb — Sihirbazda isteğe bağlı SMTP alanları

- [x] Durum
- Bağımlılık: P1-T24f
- Referans: `07 §4.1`, `ADR 0119`
- Dosyalar: `apps/admin/{src/{api.tsx,main.tsx,pages/setup/*},locales/*}`, `packages/sdk-js/src/*`, `packages/postgres/src/setup.integration.test.ts`
- İş: Sunucu SMTP girişinin kullanılabilir olduğunu bildirdiğinde sihirbazda SMTP URL'si ve gönderici alanlarını göster. İki değeri mevcut kurulum isteğinde birlikte ilet.
- Kabul kriterleri: Bildirim yoksa alanlar görünmez. İki alan boşken SMTP isteğe eklenmez. Tek alan doldurulduğunda istek gönderilmeden hata gösterilir. Tam çift yalnız kurulum POST'unda gider ve SMTP URL'si tarayıcıda maskelenir.
- Doğrulama: Chromium ve SDK sözleşme kontrolleri sekiz testle geçti. `pnpm verify --maxWorkers=2` 1.240 testle geçti.

### P1-T24hc — Bildirim ayarını çalışma zamanında çöz

- [x] Durum
- Bağımlılık: P1-T17ea
- Referans: `06 §9`, `ADR 0119`, `ADR 0120`
- Dosyalar: `packages/kernel/src/{index,kernel.test,plugins/platform-notify}.ts`, `apps/server/src/{configured-server.ts,services/{identity/magic-link-http,tenancy/{initial-owner,invitation-routes,platform-routes}}.ts}`, `packages/postgres/src/configured-server.integration.test.ts`, `packages/testing/src/test-kernel.ts`
- İş: Seçilen çekirdek bildirim kanalına sabit ayar veya her kullanımda çağrılan eşzamansız ayar okuyucusu ver. API güncel ayar hazır olduğunda yeni davet ve giriş e-postası isteklerini kabul eder. Worker teslimde ayarı yeniden okur.
- Kabul kriterleri: Ayar okuyucusuyla başlatma ilk ayar kaydını beklemez. Eksik ayarla yeni e-posta isteği kuyruğa alınmaz. Hazır ayar yeniden başlatmasız kullanılabilir ve sonradan değişen ayar sonraki teslimde geçerlidir. Ayar şeması doğrulanır. Kaydı tamamlanmış idempotent istekler aynı sonucu almaya devam eder.
- Doğrulama: Ayrı API ve worker, şifreli Postgres ayarı kaydedildikten sonra davet gönderdi. Geçersiz ayarda yeni giriş bağlantısı reddedildi, önceki davet tekrarı aynı sonucu döndürdü ve güncellenen ayar yeni teslimde kullanıldı. `pnpm verify --maxWorkers=2` 1.241, `pnpm test:db --maxWorkers=2` 47 testle geçti.

### P1-T24hd — SMTP kurulum isteğini doğrula ve kaydet

- [x] Durum
- Bağımlılık: P1-T24ha, P1-T24hb, P1-T24hc
- Referans: `07 §4.1`, `03 §4`, `ADR 0119`
- Dosyalar: `apps/server/src/{configured-server.ts,services/identity/{setup-http,installation-smtp}.ts}`, `apps/admin/{locales/*,src/api.tsx}`, `packages/postgres/src/{setup.integration.test,plugin-test-fixture}.ts`
- İş: Hazır ve doğrulanmış çekirdek SMTP katkısı için kurulum alanlarını etkinleştir. Gönderilen ayarı katkının şemasıyla doğrula, platform sırrı olarak ilk hesapla birlikte kaydet ve sonraki bildirimlerde oradan oku. Açık dağıtım ayarı varsa kurulum alanını kapat.
- Kabul kriterleri: Genel durum yalnız SMTP girişinin kullanılabilirliğini bildirir. Geçersiz ayar, eksik kurulum anahtarı ve dağıtım ayarının üzerine yazma girişimi hesap veya sır oluşturmaz. Geçerli HTTP isteği şifreli ayarı yazar ve sonraki kurulum isteği ayarı değiştiremez.
- Doğrulama: Kurulum ve ayrı süreç entegrasyonları sekiz testle geçti. `pnpm verify --maxWorkers=2` 1.241 testle geçti.
- Yerel yayın adayı, dağıtım ayarıyla ve HTTP kurulumunda yazılan ayarla Mailpit'e davet teslimini doğruladı. Ayrı worker yeniden başlatıldıktan sonra giriş e-postası teslim edildi ve Chromium bağlantıları kullanabildi.

### P1-T24h — Sihirbazda SMTP kurulumu

- [x] Durum
- Bağımlılık: P1-T17e, P1-T24d, P1-T24f, P1-T24ha, P1-T24hb, P1-T24hc, P1-T24hd
- Referans: `01 §3`, `03 §4`, `07 §4.1`, `ADR 0119`
- Dosyalar: `packages/kernel/src/{config/*,identity/platform-admin*,plugins/platform-notify*,security/secrets*,index.ts}`, `apps/server/src/{configured-server.ts,services/{identity,tenancy}/*}`, `packages/sdk-js/src/*`, `apps/admin/{src/{main.tsx,pages/setup/*},locales/*}`, `deploy/{package.json,wrongform.plugins.lock.json,smoke.sh,smoke-browser.mjs}`, `packages/postgres/src/{setup,smtp}.integration.test.ts`, `pnpm-lock.yaml`, `.github/workflows/ci.yml`, `README.md`
- İş: Paketlenmiş SMTP ve e-posta bağlantısı sağlayıcılarını kurulum kilidine al. Sihirbazda operatörün isteğe bağlı girdiği SMTP ayarını ilk yönetici, dış adres ve denetim kaydıyla birlikte kaydet. Dağıtımın SMTP ayarına öncelik ver. E-posta kullanılabilirliğini güncel yapılandırmadan çöz.
- Kabul kriterleri: Temiz Compose kurulumu SMTP atlanarak veya Mailpit ile tamamlanır. Geçersiz SMTP çifti veya geri alınan ilk hesap işlemi kalıcı SMTP ayarı bırakmaz. Eşzamanlı CLI ve HTTP işlemlerinde yalnız kazananın ayarı yazılır. Başarılı sihirbaz kurulumundan sonra ayrı API ve worker, yeniden başlatma öncesi ve sonrasında davet ve tek kullanımlık giriş e-postalarını gönderir. SMTP değerleri şifreli saklanır. Genel HTTP yanıtları yalnız kurulum kullanılabilirliğini bildirir.
- Doğrulama: Üretim imajı kilitli e-posta bağlantısı ve SMTP eklentilerini içerir. Temiz Compose kurulumlarında Chromium ilk girişi Mailpit ile 50 saniyede, SMTP atlandığında 46 saniyede tamamladı. Yeniden başlatmanın ardından Mailpit'ten okunan giriş bağlantısı ve TOTP ile platform oturumu açıldı. Ayrı API ve worker testi, her iki SMTP ayar kaynağıyla yeniden başlatmanın öncesinde ve sonrasında daveti ve e-posta girişini doğruladı. `pnpm verify --maxWorkers=2` 1.258, `pnpm test:db --maxWorkers=2` 51 testle geçti.

### P1-T24i — Üretim imajında tarayıcı kurulumunu doğrula

- [x] Durum
- Bağımlılık: P1-T24d, P1-T24e, P1-T24f
- Referans: `01 §3`, `07 §4.1`, `ADR 0110`, `ADR 0112`
- Dosyalar: `deploy/smoke{.sh,-browser.mjs}`, `.dockerignore`, `.github/workflows/ci.yml`, `README.md`
- İş: Dağıtım kontrolüne temiz üretim imajında Chromium ile ilk yönetici oluşturma ve TOTP girişini ekle. Mevcut CLI provası ayrı çalıştırılabilsin.
- Kabul kriterleri: Boş veritabanıyla başlayan imaj yönetim sayfasını kurulum sihirbazına yönlendirir. Tarayıcı ilk hesabı oluşturur, parola ve TOTP ile platform ekranına ulaşır. Compose yeniden başlatılınca yeni tarayıcı oturumu aynı hesap ve TOTP kaydıyla giriş yapar. İlk açılış ve giriş beş dakikadan kısa sürer.
- Doğrulama: `deploy/smoke.sh --browser` ile yeni Compose kurulumunda ilk giriş 17 saniye sürdü. Yeniden başlatma sonrası yeni oturumda TOTP girişi, ayrı CLI provası, `actionlint` ve 1.241 testlik `pnpm verify` geçti.

### P1-T24j — Geliştirme ve demo verilerini hazırlama

- [x] Durum
- Bağımlılık: P1-T18b, P1-T24a, P1-T24c
- Referans: bu dosya §2.5, `07 §4.3`, `ADR 0133`
- Dosyalar: `apps/server/src/{cli.ts,services/tenancy/*}`, `packages/kernel/src/events/outbox.ts`, `packages/postgres/src/demo-seed.integration.test.ts`, `README.md`
- İş: Kurulum CLI’ında isteğe bağlı `seed-demo` komutuyla üç örnek plan, mevcut yöneticiye ait demo kuruluşu ve çalışma alanları oluştur.
- Kabul kriterleri: İşlem atomiktir. Tekrar çalıştırma kayıtları çoğaltmaz ve düzenlenmiş kayıtları korur. Geçersiz veya belirsiz yönetici seçimi işlemi durdurur. Demo eklemeleri normal rol hiyerarşisini ve outbox’ı kullanır.
- Doğrulama: Paketlenmiş CLI ilk çağrıda üç plan ve bir kuruluş oluşturdu. Eşzamanlı tekrar, farklı sahip ve zorlanan çalışma alanı hatası PostgreSQL’de sınandı. Hata, plan, kuruluş ve outbox yazımlarını geri aldı. Altı npm sürümüne geçici yayın yaşı istisnasıyla `pnpm verify --maxWorkers=2` 1.275, `pnpm test:db` 53 testle geçti. Temiz tarayıcı kurulumunda ilk giriş 49 saniye sürdü.

### P1-T24 — Paketleme ve kurulum
- [x] Durum
- Bağımlılık: P1-T22, P1-T24a, P1-T24b, P1-T24c, P1-T24d, P1-T24e, P1-T24f, P1-T24g, P1-T24h, P1-T24i, P1-T24j, P1-T17e
- Referans: `01 §3`, `02 §1`
- Dosyalar: `Dockerfile`, `deploy/docker-compose.yml`, `apps/server/src/cli.ts`, `apps/admin/src/pages/setup/*`
- İş: çok aşamalı Docker imajı (non-root kullanıcı, sadece prod bağımlılıkları ve kilitli çekirdek `audit` eklentisi), compose (app + postgres + opsiyonel mailpit), CLI komutları (`serve`, `migrate`, `create-platform-admin`, `plugins list`), ilk açılış kurulum sihirbazı (platform admin, SMTP, public URL).
- Kabul kriterleri: Temiz makinede `docker compose up` → sihirbaz → giriş 5 dakikadan kısa sürede.
- Yerel doğrulama: `22e79dc` arşivinde altı npm sürümüne geçici yayın yaşı istisnasıyla temiz Compose kurulumlarında ilk tarayıcı girişi SMTP atlandığında 52, Mailpit kullanıldığında 20 saniye sürdü. Her iki kurulumda yeniden başlatma sonrası giriş geçti. Paketlenmiş CLI ile ilk yönetici oluşturma ve yeniden başlatma provası 26 saniyede geçti.
- Varsayılan doğrulama: `d469de5` temiz arşivinde `pnpm install --frozen-lockfile` 445 kilit girdisini doğruladı. Temiz Compose kurulumunda ilk Chromium girişi SMTP atlandığında 44, Mailpit kullanıldığında 17 saniye sürdü. Her iki prova yeniden başlatma sonrası girişi tamamladı.
- GitHub dağıtım işi Playwright Chromium'u kurup önce çalıştırmayı dener. GitHub imajındaki sistem kitaplıkları yetmezse Playwright'ın sistem bağımlılıklarını kurar. İş zaman sınırı bu ağ adımını, iki temiz Compose kurulumunu ve 10 teslimat provasını kapsar. Temiz kurulumdan ilk girişe kadar olan beş dakikalık kabul ölçümü uygulanır.

### P1-T25a — Node ve tarayıcılarda izomorfik doğrulama
- [x] Durum
- Bağımlılık: P1-T06
- Referans: `00 §6`, `05 §1`, AGENTS.md §3
- Dosyalar: `packages/engine/test/*`, `packages/engine/{package.json,tsconfig.json}`, `playwright.isomorphic.config.ts`, `package.json`, `tsconfig.json`, `tooling/codeguardian-rules/architecture.ts`, `.github/workflows/ci.yml`
- İş: fast-check ile sabit tohumdan geçerli şemalar ve düzenleme dizileri üret. Node ile Playwright Chromium, Firefox ve WebKit'te başlangıç ve her düzenleme sonrasındaki `FormState` durumunu Map girdilerini de koruyarak karşılaştır. Bağımsız `pnpm test:isomorphic` komutunu CI'da çalıştır.
- Kabul kriterleri: Aynı 5.000 senaryo üç tarayıcının her birinde Node ile eşleşir. Sapma halinde tohum ve senaryo indeksi görünür.
- GitHub'da her tarayıcı kurulduktan sonra çalıştırılır. Sistem bağımlılıkları yalnız çalışmayan tarayıcılar için kurulur ve bu tarayıcılar yeniden açılır. İş zaman sınırı paket indirmelerini ve üç tarayıcıdaki karşılaştırmayı kapsar.

### P1-T25b — CI doğrulama ve dağıtım işleri

- [x] Durum
- Bağımlılık: P1-T06, P1-T13c, P1-T23c, P1-T24d, P1-T25a
- Referans: `00 §6`, `02 §9`, `ADR 0068`, `ADR 0112`
- Dosyalar: `.github/workflows/ci.yml`, `.github/actions/setup-workspace/action.yml`
- İş: Kaynak ve paket kontrollerini, üç tarayıcıdaki izomorfik testi, PostgreSQL testlerini ve temiz Compose dağıtımını bağımsız CI işlerinde çalıştır. Mevcut `verify` sonucunu bütün işlere bağla.
- Kabul kriterleri: CI tanımları doğrulanır. Kaynak doğrulaması %95 satır kapsamı eşiklerini, dört ortam eklenti testini, SDK raporunu ve 25.000 bayt gzip motor sınırını uygular. İzomorfik, PostgreSQL ve Compose komutları kendi işlerinde başarılı olur. Bir iş başarısız, atlanmış veya iptal edilmişse birleşik `verify` sonucu başarıya dönmez.
- Doğrulama: `actionlint` geçti. Birleşik kapının 256 sonuç kombinasyonunu sınadık. Kaynak işi 1.229 testi, motor boyutu 23.881 bayt gzip'i, PostgreSQL 43 testi geçti. Node ile Chromium, Firefox ve WebKit'te 5.000 senaryo aynı sonucu verdi. Temiz Compose ve yeniden başlatma testi başarılı.

### P1-T25c — CodeGuardian arşiviyle tekrarlanabilir doğrulama

- [x] Durum
- Bağımlılık: P1-T01, P1-T25b
- Referans: `02 §8`, `ADR 0001`, `ADR 0122`
- Dosyalar: `package.json`, `pnpm-lock.yaml`, `tooling/vendor/*`, `deploy/smoke.sh`
- İş: npm'de erişilemeyen CodeGuardian arşivini doğrulanmış bütünlük özetiyle yerel geliştirme bağımlılığı olarak kilitle.
- Kabul kriterleri: Temiz `pnpm install --frozen-lockfile` CodeGuardian'ı npm'den istemeden kurar. Mimari kurallar çalışır. Üretim imajı CodeGuardian içermez.
- Doğrulama: Dolu olmayan paket deposuyla CodeGuardian arşivi kuruldu, arşiv baytları değiştirildiğinde kilit kurulumu bütünlük hatası verdi. Temiz WrongForm kopyasının kaynak denetimi 1.242 testle geçti. Üretim imajı CodeGuardian içermedi ve Chromium ilk kurulumu 56 saniyede tamamladı. Altı yeni npm sürümünün yayın yaşı için yalnız geçici prova kopyasında istisna kullanıldı.

### P1-T25d — Barındırılan CI ortamını kararlı hale getir

- [x] Durum
- Bağımlılık: P1-T24, P1-T25b
- Referans: `02 §9`, `ADR 0112`
- Dosyalar: `.github/workflows/ci.yml`, `tooling/db-tests/run.ts`, `vitest.config.ts`, `package.json`, motor performans testleri
- İş: Zaman ölçen motor testlerini kapsam ölçümü kapalı ve tek işçiyle çalıştır. PostgreSQL rollerini eşzamanlı geçici veritabanı testlerinden önce kur. Dört paketi derleyip uygunluk kontrolü yapan testin çalıştırma süresini 30 saniyeyle sınırla.
- Kabul kriterleri: Sıfırdan CI'da kaynak ve PostgreSQL işleri geçer. Motor süre eşikleri korunur.
- Doğrulama: `f4b183a` çalıştırmasında temiz kurulum, Chromium klavye testleri ve ısınma sonrası motor ölçümleri geçti. [CI çalıştırması](https://github.com/ersinkoc/WrongForm/actions/runs/46719045537)
- Barındırılan PostgreSQL işlev sınamalarında geçici veritabanı kurulumu için sınama başına 20 saniye ayrılır. Yanıt gönderimi ve form kitaplığı gecikmesi kendi süre eşikleriyle ayrı işlerde ölçülür.

### P1-T25 — CI ve izomorfik doğrulama
- [x] Durum
- Bağımlılık: P1-T25a, P1-T25b, P1-T25c, P1-T25d, P1-T23
- Referans: `00 §6`, AGENTS.md §3
- Dosyalar: `.github/workflows/*`, `packages/engine/test/isomorphic.e2e.ts`
- İş: CI'da verify + e2e + kapsam eşikleri + bundle boyut kontrolü. **İzomorfik test:** fast-check ile üretilen rastgele şemalar (geçerli ifadelerle) ve değer dizileri hem Node'da hem Playwright'ın Chromium/Firefox/WebKit'inde engine'den geçirilir; `FormState` serileştirilip karşılaştırılır.
- Kabul kriterleri: 5.000 rastgele senaryoda sıfır sapma; CI süresi < 15 dk.
- Yerel doğrulama: `22e79dc` arşivinde kaynak ve paket kontrolleri 78, üç tarayıcıdaki motor karşılaştırması 39, PostgreSQL 61, iki Compose provası toplam 102 saniyede geçti. Node 26.13.1 ile kaynak doğrulamasında 1.270, PostgreSQL'de 51 test geçti. Üretim derlemesi, SDK API raporu ve 23.881 bayt gzip motor çıktısı doğrulandı. Playwright 1.65.1'in Noble imajında Chromium, Firefox ve WebKit'in her birinde 5.000 senaryo Node ile eşleşti. Altı npm sürümünün geçici yayın yaşı istisnası prova arşivinde kullanıldı. Ölçümler yerel komut süreleridir.
- Barındırılan doğrulama: Kaynak, üç tarayıcıyla izomorfik motor, PostgreSQL, üretim Compose ve birleşik `verify` kontrolü geçti. Başlangıçtan son işin bitişine 4 dakika 27 saniye. [Taslak PR #1](https://github.com/ersinkoc/WrongForm/pull/1)

### P1-T25e — PostgreSQL ve Chromium CI fikstürlerini güncelle

- [x] Durum
- Bağımlılık: P1-T25
- Referans: `02 §9`
- Dosyalar: `package.json`, `tooling/db-tests/run.ts`, `packages/postgres/src` entegrasyon testleri
- Kabul kriterleri: Veritabanı test hazırlığı kurulu geliştirme veritabanıyla birlikte çalışır ve tüm birinci parti eklentileri derler. Tarihsel migration testleri sonradan eklenen kimlik servislerine ihtiyaç duymaz. Askıya alma sınaması canlı yönetim uçlarını denetler. Editör önizlemesi katılımcı girdisinden ek bağlantı üretmez.
- Doğrulama: `pnpm test:db:prepare` 55 derleme görevini tamamladı ve geçici veritabanını kaldırdı. Tarihsel yükseltme, yönetim, askıya alma, SCIM, iş akışı ve iki editör tarayıcı senaryosu yerelde doğrulandı. `pnpm verify` 2.858 testle geçti.

### P1-T25f — Editör tarayıcı fikstüründe dinleyici portlarını işletim sistemi seçsin

- [x] Durum
- Bağımlılık: P1-T25d, P1-T25e
- Referans: `02 §9`, ADR 1053
- Dosyalar: gerçek editör entegrasyon sınaması
- Kabul kriterleri: API ve Vite, geçici portu kendi dinleyicisine ayırır. Tarayıcı, bildirim soketi ve yayımlanan bağlantılar gerçek dinleyici adreslerini kullanır. Vite ve üretim senaryoları mevcut süre eşikleriyle geçer.
- Doğrulama: GitHub ile aynı editör test dilimindeki 24 tarayıcı senaryosu geçti. Bütünleşik yerel doğrulamada 2.900 test geçti.

### P1-T25g — CI PostgreSQL imajını işlere dağıt
- [x] Durum
- Bağımlılık: P1-T25d, P1-T25e
- Referans: `02 §9`, ADR 1339, ADR 1428
- Dosyalar: CI iş akışı, ortak imaj yükleme eylemi ve imaj arşivi komutu
- Kabul kriterleri: PostgreSQL kullanan Linux işleri tek üreticinin arşivini alır. Arşiv özeti yüklemeden önce, imaj etiketi ve mimarisi yüklemeden sonra doğrulanır. Compose yerel imajla açılır. Günlük önbellek yalnız ana dal gönderiminde yazılır.
- Doğrulama: Gerçek Docker arşivi yüklendi, PostgreSQL 19.0 `--pull never` ile açıldı ve SQL sorgusu geçti. Sıcak önbellek provası çekme çağrısı yapmadı. Bozuk arşiv ve yanlış mimari reddedildi. `actionlint` ve `pnpm verify` geçti.

### P1-T25h — Kaynak CI PDF metin denetimini hazırla
- [x] Durum
- Bağımlılık: P1-T25e
- Referans: `02 §9`, ADR 1172, ADR 1430
- Dosyalar: CI iş akışı ve ortak PDF test aracı kurulum eylemi
- Kabul kriterleri: Kaynak doğrulaması ve genel PostgreSQL parçaları testlerden önce imzalı arşivden PDF inceleme araçlarını kurar. Editör parçaları mevcut kurulumuyla çalışır.
- Doğrulama: GitHub kaynak işi `pdftotext` eksikliğini gösterdi. Ortak eylemin çağrıları `actionlint` ile denetlendi. Pano PDF metin testi mevcut Poppler ile geçti.

### P1-T25i — Geliştirme Compose kurulumunda kalıcı PostgreSQL dinleyicisini bekle

- [x] Durum
- Bağımlılık: P1-T25e, P1-T25g
- Referans: `02 §9`, ADR 0112, ADR 1607
- Dosyalar: `docker-compose.dev.yml`, faz kanıtı
- Kabul kriterleri: Temiz disk biriminde geçici başlatma sunucusu açıkken Compose sağlıklı duruma geçmez. Kalıcı TCP dinleyicisi açıldığında hem temiz hem korunmuş disk biriminde veritabanı hazırlığı çalışır. Yerel bağlanma adresi ve veritabanı ayarları korunur.
- Doğrulama: GitHub editör işi PostgreSQL hazırlığında kapanış hatası verdi. Gecikmeli başlangıç betiğiyle eski Compose denetimi Unix soketi açık ve TCP kapalıyken sağlıklı oldu. Düzeltilen denetim TCP'yi bekledi. Çekirdek migration ve tenant izolasyonu hazırlığı temiz birimde ve aynı birimle konteyner yeniden kurulduğunda geçti. [GitHub editör işi](https://github.com/ersinkoc/WrongForm/actions/runs/50425944424/job/155590275272)

## 4. Çıkış kapısı

- [x] `pnpm verify` ve tüm E2E testleri yeşil; kapsam eşikleri sağlanıyor (`22e79dc` yerel provası, P1-T25).
- [x] P1-T23c testi: `example-hello` eklentisi dört ortamda yükleniyor.
- [x] P1-T25a: istemci-sunucu engine sapması sıfır (3 tarayıcı motoru + Node).
- [x] P1-T09 RLS testi iki tenant ve boş bağlamda izolasyonu doğruladı (`pnpm test:db`).
- [x] Docker Compose ile sıfırdan kurulum çalışıyor (`d469de5`, P1-T24).
- [x] Spike ADR'leri kapandı; reddedilen @oxog paketleri için eksik özellik kayıtları açıldı.

### Paket yayın provası

Yerel npm kayıt sunucusuna Config `1.0.1`, EnvGuard `1.0.1`, Pigment `1.0.3`, Log `1.0.2`, Mailer `1.1.1` ve RequestKit `1.1.0` arşivleri yüklendi. Sunucudan indirilen arşivlerin baytları ve bütünlük özetleri adaylarla eşleşti. Log'un Pigment bağımlılığı kayıt sunucusundan çözüldü.

Temiz WrongForm kopyası altı arşivi npm sürümleri üzerinden kilitledi ve `pnpm install --frozen-lockfile` ile kurdu. `pnpm` deneme kopyasına yeni yayımlanan altı tam sürüm için yayın yaşı istisnası ekledi. `pnpm verify --maxWorkers=2` 1.255, `pnpm test:db` 45 testle geçti. Aynı kilit dosyasıyla oluşturulan Docker imajında Chromium, ilk yönetici kurulumu, TOTP, Mailpit daveti ve yeniden başlatma sonrası bağlantıyla giriş akışlarını tamamladı.

Yayın adayının kilit dosyası altı npm sürümünü provada doğrulanan SHA-512 özetleriyle kaydeder. Yerel kayıt sunucusu ve yayın yaşı istisnaları yalnız doğrulama sırasında kullanılır. Genel npm kurulumu, bu sürümlerin yayımlanmasına ve arşivlerinin kayıtlı özetlerle eşleşmesine bağlıdır.

Yayın adayı `pnpm build`, SDK API raporu ve motor boyutu denetimlerinden geçti. Motor çıktısı 23.881 bayt gzip. Aynı 5.000 senaryonun sonuçları Node ile Chromium, Firefox ve WebKit'te eşleşti. Temiz Compose provası ilk yönetici oluşturmayı, MFA gerektiren girişi ve kurulum verilerinin yeniden başlatmada korunmasını doğruladı.

Yayımlanan Config `2.0.0`, Log `1.1.0` ve Pigment `1.1.0` ilgili prova adaylarının yerini aldı. EnvGuard, RequestKit ve Mailer için doğrulanan arşivler göreli dosya bağımlılığıyla kurulur. [ADR 0123](../../adr/0123-phase-one-runtime-archives.md)

Yayın adayı yeni sürümlerle `pnpm verify --maxWorkers=2` altında 1.257, PostgreSQL paketinde 51 test geçti. Ortam değişkenleriyle açılış, şifreli SMTP kurulumu ve Mailpit teslimi bu provaya dahildi.

`@oxog/codeguardian@1.0.2` için npm sürüm uç noktası ve arşiv adresi 404 döndü. Aynı SHA-512 özetine sahip önbellek arşivi geliştirme bağımlılığı olarak repoya alındı. [ADR 0122](../../adr/0122-codeguardian-archive.md)

Config (`d168817`), EnvGuard (`49bb422`) ve RequestKit (`123e2ea`) kaynak adaylarında `.github/workflows/publish.yml` elle çalıştırılır. Akış, seçilen sürümü manifestle doğrular ve yayın öncesi kontrollerden üretilen arşivi npm'e gönderir. Paket bazında GitHub Trusted Publishing veya ilgili deponun `NPM_TOKEN` sırrı kullanılabilir. Üç akışın sürüm denetimi ve yayın öncesi adımları yerelde çalıştırıldı. Doğru sürümler provadaki arşivlerle bayt düzeyinde eşleşti.

Altı adayın temiz kaynak kurulumları ve yayın öncesi adımları Node `26.13.1` ile npm `12.2.3` üzerinde de geçti. EnvGuard (`49bb422`) ve Mailer (`c314b7b`) paket testleri, geçici dizinde üretilen tek arşivi dosya olarak alır. İki testin npm 11 uyumluluğu da doğrulandı. Altı derleme provada kullanılan arşivleri bayt düzeyinde yeniden üretti.

Altı aday dal GitHub'a gönderildi ve uzak dal commit'leri doğrulandı. [Config `d168817`](https://github.com/ersinkoc/Config/tree/wrongform-config-1.0.1), [EnvGuard `49bb422`](https://github.com/ersinkoc/EnvGuard/tree/wrongform-envguard-1.0.1), [Pigment `2d2fd0c`](https://github.com/ersinkoc/Pigment/tree/wrongform-pigment-release), [Log `46d1f98`](https://github.com/ersinkoc/Log/tree/wrongform-log-release), [Mailer `c314b7b`](https://github.com/ersinkoc/Mailer/tree/wrongform-mailer-1.1.1), [RequestKit `123e2ea`](https://github.com/ersinkoc/RequestKit/tree/wrongform-requestkit-release).
