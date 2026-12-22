# Faz 7 — Enterprise

**Büyüklük:** M · **Önkoşul:** Faz 6 çıkış kapısı · **Çıkış kapısı:** otomatik güvenlik test paketi temiz; tenant'lar arası sıfır sızıntı; alan şifreleme, değiştirilemez audit ve SSO kurumsal müşteri senaryolarında çalışıyor.

## 0. Hedef

Kurumsal satın alma listelerindeki maddeleri karşılamak: SSO (OIDC, SAML), SCIM, passkey, tenant güvenlik politikaları, alan bazında şifreleme ve BYOK, değiştirilemez audit ve yerel JSONL dışa aktarımı, yasal saklama, tenant script sandbox'ı, ölçek (partition, read replica, tenant'a özel DB), Helm ve sıfır kesintili güncelleme, yedekleme ve güvenlik sertleştirmesi.

## 1. Kapsam

**Dahil:** `auth-oidc`, `auth-saml`, `auth-scim`, `auth-passkey`, güvenlik politikaları, alan şifreleme + `kmsProviders` (`kms-local`, `kms-aws`, `kms-vault`), audit hash zinciri + yerel JSONL, legal hold, tenant script'leri (QuickJS-WASM), partition, read replica, tenant'a özel DB, Helm chart, migration politikası, yedekleme/geri yükleme, güvenlik test paketi, SBOM ve imaj imzalama.

**Hariç:** sertifikasyon süreçleri (ISO 27001, SOC 2) — sadece teknik kontrol listesi dokümantasyonu.

## 2. Tasarım

### 2.1 SSO ve dizin

**OIDC (`auth-oidc`):** tenant başına bir veya daha fazla sağlayıcı (`issuer`, `clientId`, `clientSecret` sır, `scopes`, `claimMapping`). Authorization Code + PKCE, `nonce`, `state`. Kullanıcı eşleme: `(provider, sub)` → `auth_identities`; yoksa doğrulanmış e-posta ile mevcut kullanıcı (sadece tenant'ın sahiplendiği domain'lerde) veya JIT oluşturma.

OIDC kimlik belirtecinin hedefi yapılandırılmış `clientId` dizesi veya yalnız bu değeri taşıyan bir dizidir. `azp` varsa aynı istemciyi belirtir. Bu denetim sağlayıcıdan gelen kimlik, kullanıcı eşleme ve oturum açma işlemlerine girmeden önce yapılır (ADR 1487).

OIDC GET dönüşü, Fetch Metadata başlıkları varsa yalnız üst düzey belge gezinmesini kabul eder. Bu denetim sağlayıcı yapılandırmasını yüklemeden ve tek kullanımlık kanıtı tüketmeden önce uygulanır. Fetch Metadata göndermeyen istemciler aynı durum, tarayıcı kanıtı, PKCE ve nonce denetimlerine tabidir (ADR 1491).

**SAML (`auth-saml`):** SP-initiated ve IdP-initiated (opsiyonel, varsayılan kapalı), imzalı assertion zorunlu, `InResponseTo` denetimi, saat sapması ±3 dk, SP metadata ucu, IdP metadata URL/XML içe aktarma.

**Rol eşleme (her ikisi):**

```ts
interface RoleMapping {
  source: 'claim' | 'group'
  attribute: string                          // 'groups', 'department'
  rules: Array<{ equals: string; roleKey: string; workspaceGrants?: Array<{ workspaceId: string; permissions: string[] }> }>
  defaultRoleKey?: string                    // eşleşme yoksa; yoksa giriş reddedilir
  syncOnLogin: boolean                       // her girişte rol güncellenir
}
```

Rol kuralları yapılandırma sırasıyla uygulanır. Claim tek metin, grup üyeliği metin dizisidir. İzin başlıkları yerel izin kataloğundan doğrulanır. İlk eşleşme rol ve çalışma alanı izinlerini verir. Bkz. [ADR 0815](../../adr/0815-federated-role-mapping.md).

**SCIM 2.0 (`auth-scim`):** `/api/v1/plugins/auth-scim/v2/Users`, `/Groups` (RFC 7643/7644: list + filter `userName eq`, get, create, replace, patch, delete → üyelik `removed`). Kimlik: tenant'a özel SCIM bearer token. Gruplar `RoleMapping` kurallarıyla rollere bağlanır.

**Domain sahiplenme:** tenant e-posta domain'i doğrular (DNS TXT); sahiplenilen domain'deki kullanıcılar için "SSO zorunlu" politikası uygulanabilir ve şifreli giriş kapanır.

**Passkey (`auth-passkey`):** WebAuthn kayıt ve giriş (birincil yöntem olarak veya MFA olarak), kullanıcı başına çoklu anahtar, `@simplewebauthn/*`.

### 2.2 Tenant güvenlik politikaları

```ts
interface TenantSecurityPolicy {
  enforceSso: boolean                        // sahiplenilen domain'ler için
  mfa: 'optional' | 'required' | { requiredForRoles: string[] }
  allowedMfaMethods: Array<'totp' | 'passkey'>
  ipAllowlist?: string[]                     // CIDR; boşsa kısıt yok (admin uçları için; public form uçları etkilenmez)
  sessionTtlHours: number                    // ≤ platform üst sınırı
  idleTimeoutMinutes?: number
  apiKeyMaxDays?: number
  passwordPolicy: { minLength: number; disallowBreached: boolean }   // disallowBreached eski kayıtlarla uyumluluk alanıdır
}
```

Yeni yerel parola etkin kuruluşların asgari uzunluklarının en büyüğünü karşılar. Kurulum, parola değiştirme ve kurtarma, uygulama adı veya hesap adresinin tamamı ya da yerel bölümüyle eşleşen parolaları reddeder. Eski ihlal şartı yalnız yetkili yönetici açıkça kaldırana kadar saklanır. Bkz. [ADR 0951](../../adr/0951-offline-compromised-password-list.md) ve [ADR 1490](../../adr/1490-reject-context-specific-local-passwords.md).

`auth.beforeLogin` hook'u ve kimlik middleware'i politikayı uygular. Kullanıcı oturumları listesi ve uzaktan iptal (kendi oturumları; owner tüm üyelerinkini).

### 2.3 Alan bazında şifreleme

- **Anahtar hiyerarşisi:** KEK (anahtar şifreleme anahtarı: platform master key'den türetilmiş — `kms-local`) → tenant başına sürümlü DEK (`core.encryption_keys.wrapped_dek`).
- **Kapsam:** şemada `sensitive: true` olan alanların değerleri `submissions.values`'a **yazılmaz**; hepsi tek JSON nesnesi olarak AES-256-GCM ile şifrelenip `encrypted_values`'a yazılır. AAD = `tenantId|submissionId|keyVersion`.
- **Okuma:** yeni izin `submissions:read_sensitive`. İzni olmayan kullanıcı alanı `••••` görür. Her çözme işlemi audit'e yazılır (toplu okumada tek satır, id listesiyle).
- **Kısıtlar:** sensitive alanlar inbox filtresinde ve `data.ask`'ta kullanılamaz; export'ta sadece izinle ve ayrı onay diyaloğuyla; event payload'larında `"[encrypted]"`; AI özelliklerine gönderilmez.
- **Dosyalar:** sensitive dosya alanlarının içerikleri de DEK ile şifrelenmiş olarak depolanır (akışlı AES-GCM, 64 KB bloklar); indirme sırasında sunucu çözer (presigned URL kullanılmaz).
- **Rotasyon:** yeni DEK sürümü → yeni yazımlar yeni sürümle; arka plan işi eski kayıtları yeniden şifreler; KEK rotasyonu sadece DEK'leri yeniden sarar. Atanmış hedefte yanıt zarfı hedefte, anahtar ve denetim birincilde kalır. Bkz. [ADR 1095](../../adr/1095-rotate-assigned-response-envelopes.md).

```ts
interface KmsProviderDef {
  name: string                               // 'local'
  configSchema: VldSchema<unknown>
  wrap(dek: Uint8Array, cfg: unknown, keyRef: string): Promise<Uint8Array>
  unwrap(wrapped: Uint8Array, cfg: unknown, keyRef: string): Promise<Uint8Array>
}
```

Anahtar koruması yerel sağlayıcıyla tamamlanır. Kurulum anahtarının korumalı yedeği mevcut yanıtları açmak için gereklidir. Bkz. [ADR 0952](../../adr/0952-optional-external-key-management-providers.md).

Yerel eklentinin `local` sağlayıcısı ana makine tarafından türetilen 32 baytlık KEK ile sürümlü AES-GCM zarfı oluşturur. Zarf, tam anahtar başvurusunu doğrular. Önceki `master:vN` biçimini kurulum anahtar halkası açmaya devam eder. Bkz. [ADR 0933](../../adr/0933-local-kms-provider-envelope.md). Varsayılan Docker dağıtımı bu sağlayıcıyı çekirdek eklenti olarak paketler. Bkz. [ADR 0953](../../adr/0953-local-kms-distribution.md). Güvenilir yerel sağlayıcı, sunucu için `master:vN` zarflarını aynı anahtar ve doğrulama verisiyle okuyup yazabilir. Bkz. [ADR 0957](../../adr/0957-compatible-local-response-key-provider.md).

### 2.4 Değiştirilemez audit

- Tenant başına zincir: `hash = sha256(prev_hash ‖ canonicalJson(entry \ {hash}))`, ilk kayıt `prev_hash = sha256('wrongform-audit:' + tenantId)`.
- Yazım tek noktadan (`audit` eklentisi), tenant başına sıralı (`seq` için advisory lock). PostgreSQL, eklenen her denetim satırının zincir özetini aynı işlemde `core.audit_chain` tablosuna yazar. Arşivdeki mevcut kayıtların özeti yükseltmede ayrı tabloya hesaplanır. Bkz. [ADR 0796](../../adr/0796-audit-chain-storage.md).
- Doğrulama: `GET /api/v1/audit/verify?from&to` ve gece işi; kırılma tespitinde platform admin'e alarm.
- Dışa aktarma: JSONL (zincir bilgisiyle) + doğrulama aracı (`wrongform audit verify file.jsonl`).
- Kurulum sahibinin kararı yerel denetim ve JSONL doğrulamadır. Bkz. [ADR 0801](../../adr/0801-audit-siem-destination.md).

### 2.5 Yasal saklama ve retention genişlemesi

- Legal hold: form veya submission seviyesinde bayrak (`legal_holds` tablosu: `subject_type`, `subject_id`, `reason`, `created_by`, `released_at`); hold altındaki veri retention, GDPR erase ve elle silme ile silinemez (işlem reddedilir ve audit'lenir).
- Tenant seviyesinde minimum saklama süreleri (audit için en az 1 yıl gibi) ve platform üst sınırları.

```sql
core.legal_holds (
  id text PK, tenant_id text NOT NULL, subject_type text NOT NULL CHECK (subject_type IN ('form','submission')),
  subject_id text NOT NULL, reason text NOT NULL, created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), released_at timestamptz, released_by text
)
```

Aynı kuruluş ve hedefte bir açık kilit bulunur. Boş olmayan gerekçe en çok 4.096 UTF-8 baytıdır. Oluşturma sırasında hedefin varlığı kilit altında doğrulanır. Bırakma kaydı bir kez yazılır ve geçmiş korunur. Bkz. [ADR 0900](../../adr/0900-tenant-legal-hold-storage.md). Otomatik gönderi saklama işi, ilk anonimleştirme ve her devam adımından önce açık kilidi denetler. Ret kaydı neden metnini içermez. Bkz. [ADR 0904](../../adr/0904-legal-hold-response-retention.md).

### 2.6 Tenant script'leri

- Türler: `function` (ifade dilinde `tenant.<ad>(...)`), `validator`, `export` (satır dönüştürücü), `condition` (workflow koşulu).
- Dil: JavaScript (ES2020 alt kümesi); script `export default function (args, ctx) { ... }` biçiminde. `ctx` sadece `locale` ve saf yardımcılar (`ctx.round`, `ctx.dateDiff`) içerir.
- Çalıştırma: Çekirdekten ayrı `packages/script-sandbox` adaptöründe `quickjs-emscripten`; her çağrıda temiz bağlam veya önceden derlenmiş bytecode ile havuz; CPU 50 ms (interrupt handler), bellek 16 MB, `Date`, `Math.random`, `eval`, `Function` kaldırılmış; ağ ve I/O yok. Sınırda kaynak en fazla 32 KiB, JSON girdi ve çıktı ayrı ayrı en fazla 64 KiB UTF-8 olur. Tarih farkı UTC takvim tarihleriyle gün cinsinden hesaplanır. Yalnız eşzamanlı varsayılan fonksiyon çalışır. Bkz. [ADR 0885](../../adr/0885-quickjs-isolated-script-host.md).
- **İzomorfizm:** `function` ve `validator` script'leri runtime'da da çalışır (QuickJS-WASM tarayıcıda, sadece form bu script'leri kullanıyorsa tembel yüklenir) — engine'in deterministik olma garantisi korunur. WASM yüklendikten sonra bağdaştırıcı her çağrıda yeni çalışma zamanı açan eşzamanlı bir değerlendirme sağlar. Bkz. [ADR 0899](../../adr/0899-synchronous-tenant-script-evaluation.md).
- Admin'de script editörü: `@oxog/codeshine` ile renklendirme, test girdileri ve çıktıları, sürüm geçmişi; script değişikliği bağlı formlarda yeniden yayın gerektirir (form versiyonu script sürümünü `plugin_lock` benzeri `script_lock` ile kilitler).
- Betik taslakları ayrı belgelerde açılır. Yönetim içi geçiş veya tarayıcı geçmişi nedeniyle belge kapanacaksa kaydedilmemiş metin için tarayıcının ayrılma onayı kullanılır. Bkz. [ADR 1614](../../adr/1614-protect-unsaved-script-navigation.md).
- Tek seferlik bir yanıt dışa aktarımı isteğe bağlı `transformer` kimliğini kabul eder. İş, aynı kuruluşun etkin `export` betiğinin sürümünü ve kaynak özetini sabitler. İşçi programı her çıktı satırında sunucuda çalıştırır. Betik `{ columns: string[], row: Json[] }` alır ve aynı sayıda JSON hücresi döndürür. Yalnız dışa aktarım için seçilmiş ve izinli hücreler verilir. Hatalı çıktı dosya yayımlanmadan işi sonlandırır. Bkz. [ADR 0943](../../adr/0943-pinned-export-row-transform.md).
- İş akışının başlatma ve geçiş koşullarında etkin `condition` betiği `tenant.<ad>(...)` olarak çağrılır. Yayın kullanılan sürümleri ve kaynak özetlerini sabitler. Betik sunucuda yalnız açıkça verilen ifade argümanlarını alır ve bir boolean döndürür. Simülasyon etkin taslak seçeneklerini kullanır. Bkz. [ADR 0947](../../adr/0947-pinned-workflow-condition-scripts.md).

### 2.7 Ölçek

- Paylaşılan kurulumun 1.0 veri hacmi, sentetik kuruluş, form sürümü ve yanıtları aynı PostgreSQL veritabanında birlikte yükleyen provada ölçülür. Filtreli gelen kutusunun ilk ve devam sayfası üretim işleyicisinden geçer. Bkz. [ADR 1281](../../adr/1281-rehearse-shared-installation-capacity.md).
- **Partition (P7-T11):** `03 §12`'deki tablolar aylık range partition'a; geçiş, yeni partition'lı tablo + kopyalama + isim değiştirme ile çevrimiçi (batch'li, kısa kilitli son adım); gelecek ayların partition'larını oluşturan iş.
- **Read replica:** `db.read` havuzu; inbox listeleri, export'lar, analitik ve `data.ask` sorguları replica'ya; okuma-sonrası-yazma tutarlılığı gereken uçlar (detay sayfası) birincile. Replika gecikmesi > 10 sn ise otomatik birincile düşme.
  - Kurulumda `database.readUrl` veya `WRONGFORM_DATABASE_READ_URL` ile aynı PostgreSQL kümesinin fiziksel replikası seçilir. Yalnız açıkça yönlendirilen tenant okumaları havuzu kullanır. Rol, küme, veritabanı ve WAL durumu denetlenir. Birincil izin denetimleri korunur. Bkz. [ADR 0962](../../adr/0962-optional-read-replica-pool.md).
  - Yanıt listesi, `data.ask` ve dışa aktarma, birincilde alınan WAL konumuna yetişen replika anlık görüntüsünü kullanır. Böylece önceki bir gizleme veya anonimleştirme kararı geriden gelen sonuçla geçersiz kalmaz. Bkz. [ADR 0963](../../adr/0963-current-response-replica-snapshots.md).
- **Tenant'a özel DB:** `tenants.db_target = 'shared' | 'dedicated:<ref>'`; `ref` platform config'inde bağlantı tanımı. Kernel havuz yöneticisi tenant'a göre havuz seçer; çekirdek ve eklenti migration'ları tüm hedeflerde koşar; her hedefte ayrı outbox dağıtıcısı. Platform tabloları (users, tenants, plugin_installations...) her zaman ana DB'de. Mevcut tenant'ı paylaşılandan özel DB'ye taşıma aracı (çevrimdışı bakım penceresiyle).

  - İşçi süreci birincilde etkin ve yapılandırılmış hedef atamalarını izler. Hedefin fiziksel ayrılığını, sahipliğini ve etkin kuruluşunu doğruladıktan sonra o hedefin iş akışı kuyruğunu başlatır. Atama durduğunda işçi ve havuzları kapatır. Bkz. [ADR 1044](../../adr/1044-supervise-workflow-workers-on-assigned-databases.md).

### 2.8 Dağıtım ve operasyon

- **Helm chart:** `api`, `worker`, `renderer` Deployment'ları; HPA (CPU + kuyruk derinliği metriği), PDB, NetworkPolicy (renderer sadece worker'dan erişilebilir), harici Postgres ve depolama, Secret'lar, ServiceMonitor.
- Renderer başlangıç sondası `/healthz` yolunu beş saniyede bir, en çok on iki denemeyle kontrol eder. Hazırlık ve canlılık denetimleri başarılı başlangıçtan sonra çalışır. Worker erişimi hazır Service uçlarıyla sınırlıdır. [ADR 1602](../../adr/1602-probe-helm-renderer-startup-separately.md)
- İsteğe bağlı Helm renderer TLS ayarı worker bağlantısında ve renderer sağlık sondalarında `renderer` adını operatörün CA paketiyle doğrular. Sunucu anahtarı yalnız renderer'a bağlanır. Ağ ilkesi ve Bearer doğrulaması korunur. [ADR 1609](../../adr/1609-enable-verified-renderer-tls-in-helm.md)
- Renderer etkin olduğunda Helm, API sürecine işçinin PDF üretebildiğini bildirir. API, etkin ve güncel PDF eklentisini kuruluş kapsamında doğrulayıp mevcut belge kuyruğuna yazar. Renderer taşıması ve sırrı worker'da kalır. [ADR 1594](../../adr/1594-queue-pdfs-from-split-api.md)
- **Sıfır kesintili güncelleme politikası:** migration'lar genişlet/daralt (expand/contract) kuralına uyar: bir sürüm N, N−1 koduyla uyumlu şema bırakmalıdır. `tooling/migration-lint`: kolon silme/yeniden adlandırma, NOT NULL ekleme (varsayılansız), tip daraltma içeren migration'ları "contract" etiketi olmadan reddeder.
- **Helm yükseltme provası:** İki paketlenmiş imajı ayrı bir Kind namespace'inde çalıştırır. Yükseltme boyunca Kubernetes Service üzerinden hazırlık ve giriş belgesini ölçer. Önceki podlar kapanınca aday API ve worker hazırlığını, ölçüm raporunu, mevcut kuruluş oturumunu ve yeniden parola girişini doğrular. Bkz. [ADR 1279](../../adr/1279-repeat-helm-availability-smoke.md) ve [ADR 1580](../../adr/1580-prove-management-sign-in-across-helm-upgrades.md).
- Yükseltme provası, her aşamadaki Pod tanımlarında role ayrılmış salt okunur Secret dosyalarını ve dosya kiplerini doğrular. Renderer açıkken anahtarı yalnız renderer ve worker alır. Sır değerleri okunmaz. [ADR 1605](../../adr/1605-verify-helm-secret-projections.md)
- Renderer'lı yükseltme provası, oturum denetiminden sonra taslak önizlemeyi ve özel PDF işini bağımsız izler. İşin kabulü, işçi durumu ve özel dosya indirme sonucu hata tanısına girer. Tam belge kabulü iki kontrolü de gerektirir. [ADR 1596](../../adr/1596-observe-both-helm-document-checks.md)
- **Yedekleme:** `wrongform backup create` (pg_dump özel format + depolama nesne listesi manifest'i + sürüm bilgisi), `backup restore` (boş hedefe), `backup verify` (geçici veritabanına geri yükleyip sayım ve audit zinciri doğrulaması). Oluşturma komutu `wrongform backup create --database-url-file <yol> --output <yeni-dizin>` biçimindedir. Bkz. [ADR 0916](../../adr/0916-postgresql-backup-snapshot.md).
- **Geri yükleme:** `wrongform backup restore --database-url-file <hedef-url-dosyası> --input <yedek-dizini>` güvenilir kurulum arşivini tek işlemde önceden hazırlanmış boş hedefe yükler. Arşiv ve bildirim doğrulaması yazımdan önce tamamlanır. Gerekli PostgreSQL rolleri, kurulum anahtarları ve özel nesne depolama içeriği ayrı olarak sağlanır. Bkz. [ADR 0918](../../adr/0918-atomic-backup-restore.md).
- **Prova:** `wrongform backup verify --database-url-file <bakım-url-dosyası> --input <yedek-dizini>` aynı PostgreSQL sunucusunda yeni bir geçici veritabanı oluşturur. Geri yüklenen satır sayıları, migration özetleri ve silinmemiş özel dosyaların sıralı üstveri listesi kaynak bildirimiyle, denetim zincirleri kendi özetleriyle doğrulanır. Komut tamamlanınca oluşturduğu geçici veritabanını kaldırır. Özel dosya baytları ayrı depolama provasında doğrulanır. Bkz. [ADR 0921](../../adr/0921-backup-restore-verification.md) ve [ADR 1576](../../adr/1576-verify-backup-object-inventory.md).

### 2.9 Güvenlik sertleştirmesi

- Tüm yüzeylerde nonce tabanlı sıkı CSP; `http.csp` hook'uyla genişletme.
- Otomatik güvenlik paketi (`P7-T16`): OWASP ZAP baseline taraması (CI), **yetki matrisi fuzz'ı** (iki tenant, her rol, OpenAPI'deki her uç; başka tenant'ın id'leriyle istekler → hepsi 403/404), RLS testi, oturum sabitleme, CSRF, IDOR, dosya erişimi, SSRF senaryoları.
- Paketlenen OpenAPI'deki her işlem en az bir başarılı yetki senaryosuna bağlı olmalıdır. CI, eksik işlemleri içeren raporu yükler ve zorunlu kontrolü başarısız sayar. Rol ve tenant matrisinin çıkış ölçütü ayrıca uygulanır. Bkz. [ADR 1225](../../adr/1225-require-packaged-operation-authorization-evidence.md).
- Kaynak CI işi, PostgreSQL yetki kanıtı listesindeki dosya ve test adlarını testleri çalıştırmadan Vitest koleksiyonuyla karşılaştırır. Eksik veya yinelenen eşleşme kaynak denetimini başarısız sayar. Çıkış raporu gerçek geçen test sonuçlarını kullanır. [ADR 1598](../../adr/1598-check-authorization-test-inventory.md)
- Sürüm denetimi aynı CI koşusunun paketli OpenAPI belgesindeki işlem kimliği, yöntem, yol ve kimlik doğrulama kategorilerini yetki raporuyla karşılaştırır. Eksik, fazla, yinelenen veya uyuşmayan işlem adayın kaynak kapısını açık bırakır. [ADR 1572](../../adr/1572-compare-release-authorization-with-packaged-openapi.md)
- CI, raporu yükledikten sonra ortak oturum, platform ve SCIM dizin işlemlerini ilgili yetki matrisine göre ayrıca denetler. Bir işlemin matrisi eksikse yöntem, yol ve işlem kimliğiyle birlikte kontrol başarısız olur. Bkz. [ADR 1251](../../adr/1251-enforce-packaged-authorization-matrices.md).
- CI, forma bağlı anonim işlem kanıtı dahil katılımcı API'si, imzalı dosyalar ve herkese açık belge doğrulama sayfası için kendi kapsam matrisini ister. [ADR 1264](../../adr/1264-enforce-public-capability-evidence.md) · [ADR 1265](../../adr/1265-verify-form-proof-organization-scope.md)
- CI parola, e-posta bağlantısı ve geçiş anahtarı giriş işlemleriyle hesap ve kuruluş seçimi için ilgili iki hesaplı kanıtı ister. [ADR 1266](../../adr/1266-enforce-local-sign-in-evidence.md)
- CI, OIDC ve SAML giriş işlemlerinde ilgili iki kuruluşlu kanıtı ister. SAML ACS dönüşü gerçek Keycloak koşusundan gelir. [ADR 1267](../../adr/1267-verify-independent-federated-organizations.md)
- CI, hesap güvenliği ve davet kabulünde ilgili hesap ve kuruluş kapsamı testlerini ister. [ADR 1268](../../adr/1268-enforce-account-and-invitation-evidence.md)
- CI, katılımcı belgeleri ve statik varlıklar için tarayıcı ve yayımlama testlerini, ilk kurulum ve keşif uçları için kurulum testlerini ister. Matris kategorisi bulunmayan paketlenmiş işlemler CI kontrolünü başarısız sayar. [ADR 1269](../../adr/1269-packaged-browser-installation-matrices.md)
- SBOM (CycloneDX, dev aracı), bağımlılık denetimi, imaj imzalama (cosign), sürüm notlarında güvenlik bölümü. Uygulama SBOM çıktısı sabit pnpm sürümüyle üretim kilit grafiğinden çıkarılır. Bkz. [ADR 1105](../../adr/1105-build-a-runtime-dependency-sbom-in-ci.md).
- Üretim bağımlılığı bildirimleri kod değişikliklerinde ve varsayılan dalda günlük takvimle denetlenir. Bakım politikası her önem düzeyi için inceleme ve düzeltme sürelerini belirler. Bkz. [ADR 1149](../../adr/1149-track-production-advisory-remediation.md).
- OWASP ASVS L2 kontrol listesi `docs/security/asvs.md` olarak tutulur. Uygulanabilirlik kararları gerekçe ve yerel kanıt bağlantısıyla kaydedilir. Paketlenen protokol veya roller değiştiğinde karar yeniden incelenir. Bkz. [ADR 1171](../../adr/1171-record-asvs-applicability.md).
- Yerleşik veri akışları genel, gizli ve kısıtlı veri sınıflarıyla belgelenir. Kodlanmış değerler ve kopyalar okunabilir içeriğe göre sınıflandırılır. Depolama, erişim, bütünlük, saklama, log ve bağımsız dağıtım sorumlulukları sürüm kanıtında izlenir. [Veri koruma envanteri](../../security/data-protection.md) · [ADR 1187](../../adr/1187-document-data-protection-levels-and-evidence.md)
- Paketlenen dağıtımın gelen bağlantıları, iç servisleri ve yapılandırılabilir dış hedefleri ağ envanterinde yer alır. Eklenti ağ izinleri dağıtım kilidiyle doğrulanır. [Ağ envanteri](../../operations/network-connections.md) · [ADR 1153](../../adr/1153-document-deployment-network-boundaries.md)
- ASVS çıkış denetimi ortak HTTP taşımasının protokol, host ve IP kurallarını kaydeder. Ollama ve PDF renderer taşımasının kurulum origin'i ve sabit yolları ayrıca sınanır. [ADR 1643](../../adr/1643-record-outbound-request-allowlist-evidence.md)
- Helm kurulumunda API ve işçi için ayrı giden bağlantı izin listeleri etkinleştirilebilir. Seçim sürüm ve bileşen etiketleriyle yapılır. [ADR 1154](../../adr/1154-limit-helm-application-egress.md)
- Paketlenen Caddy dağıtımı, ana HTTPS hostunun alt alanlarına HSTS yayılımını kurulum yöneticisinin açık ayarıyla etkinleştirir. Ayar yalnız HTTPS üzerinden hizmet veren alt alan ağacında kullanılır. Bkz. [ADR 1125](../../adr/1125-verify-primary-host-hsts-inheritance.md).
- Paketlenen Caddy, açık HTTP bağlantılarında yalnız GET/HEAD HTML belge yollarını HTTPS'ye yönlendirir. Diğer istekler uygulamaya iletilmeden reddedilir. [ADR 1156](../../adr/1156-reject-cleartext-api-at-caddy.md)
- Paketlenen Caddy, TLS 1.2'de ECDHE ile yalnız doğrulamalı şifreleme takımlarını kabul eder ve iki sürüm sunulduğunda TLS 1.3'ü seçer. Ana ve özel form alanları paket provasında doğrulanır. [ADR 1157](../../adr/1157-verify-caddy-cipher-suites.md)
- Statik JavaScript dosyaları kendi adreslerinde sunulur. Yönetim, yanıt ve eklenti varlıklarının dizin adresleri 404 döndürür. Bu davranış paketli uygulama ve Caddy provasında doğrulanır. [ADR 1158](../../adr/1158-verify-static-directory-refusals.md)
- Ortak HTTP yanıt politikası CORS izin başlıklarını uygulama sınırında kaldırır. Yayımlanmış formlar izinli sitelerde iframe olarak açılabilir. [ADR 1159](../../adr/1159-own-browser-cors-policy.md)
- Ortak dış HTTP taşıması yönlendirmeyi varsayılan olarak reddeder. İsteyen çağıran her adımda ağ onayları uygulanan `follow` kipini seçer. [ADR 1160](../../adr/1160-require-explicit-outbound-redirects.md)
- Azure Blob sürücüsü, bağlantı dizesindeki uç noktadan gelen yönlendirmeleri takip etmez. Geçici hatalar için SDK'nın yeniden deneme ayarı uygulanır. [ADR 1161](../../adr/1161-disable-azure-blob-redirects.md)
- S3 sürücüsü yapılandırılmış bölgeyi kullanır ve yanıtın önerdiği başka bir bölgeye isteği yeniden göndermez. [ADR 1162](../../adr/1162-pin-s3-region-routing.md)
- Uygulama ve PDF renderer üretim imajları, `SIGUSR1` ile Node inspector açılmasını engeller. İmaj denetimi ve imzalama provası üretim ayarını doğrular. [ADR 1164](../../adr/1164-disable-release-node-signal-debugging.md)
- İmzalı CSV dışa aktarma indirmelerinde içerik türü UTF-8 kodlamasını bildirir. Eski kayıtlar için indirme katmanı eksik charset bilgisini tamamlar. [ADR 1165](../../adr/1165-declare-utf8-csv-exports.md)
- Tarayıcı belgeleri, JavaScript ve CSS ile SAML SP metadata yanıtı UTF-8 kodlamasını içerik türünde bildirir. [ADR 1167](../../adr/1167-verify-http-utf8-media-types.md)
- Caddy Compose katmanı mevcut güvenilen vekil ayarını uygulama container'ına geçirir. Kurulum yöneticisi Caddy'nin sabit adresini seçtiğinde IP tabanlı hız sınırı istemci adresine göre uygulanır. [ADR 1168](../../adr/1168-document-and-verify-caddy-client-ip.md)
- HTTP bağdaştırıcısı bildirilmiş tek değerli sorgu parametresinin tekrarını reddeder. İmzalı indirme ve özel protokol uçları kendi hata sözleşmelerini uygular. [ADR 1169](../../adr/1169-reject-repeated-scalar-query-parameters.md)

## 3. Görevler

### P7-T01 — `auth-oidc` ve rol eşleme
- [x] Durum
- Bağımlılık: Faz 6
- Referans: §2.1, `07 §4.1`
- Dosyalar: `plugins/auth-oidc/*`, `apps/server/src/services/identity/{jit,role-mapping}.ts`
- İş: sağlayıcı config'i, akış, JIT, rol eşleme, giriş ekranı entegrasyonu.
- Kabul kriterleri: Test IdP (Keycloak container) ile E2E; grup değişikliği bir sonraki girişte role yansır.

### P7-T01a — Birleşik kimlik rol eşlemesini doğrula
- [x] Durum
- Bağımlılık: Faz 6 çıkış kapısı
- Referans: §2.1, ADR 0815
- Dosyalar: çekirdek kimlik eşleme şeması ve birim testi
- Kabul kriterleri: Claim ve grup kuralları tam eşleşmeyle ve yapılandırma sırasıyla çalışır. Bilinmeyen izin ve yinelenen kural reddedilir. Varsayılan rol açıkça verilirse kullanılır.

### P7-T01b — OIDC geri çağrısını tarayıcı ve sağlayıcı kapsamına bağla
- [x] Durum
- Bağımlılık: Faz 6 çıkış kapısı
- Referans: §2.1, 03 kimlik modeli, ADR 0816
- Dosyalar: çekirdek kimlik kanıtı, PostgreSQL migration ve kapsam testi
- Kabul kriterleri: State, nonce ve PKCE her girişte yeniden üretilir. Yalnız aynı tarayıcı, kuruluş ve sağlayıcı revizyonu doğru kanıtı bir kez tüketebilir. Süresi dolan kanıt ve harici dönüş yolu reddedilir.

### P7-T01c — OIDC kod akışında imzalı kimliği doğrula
- [x] Durum
- Bağımlılık: P7-T01b
- Referans: §2.1, 06 SDK ve ADR 0817
- Dosyalar: `plugins/auth-oidc`, SDK sağlayıcı sözleşmesi ve imzalı test sağlayıcısı
- Kabul kriterleri: Yönlendirme PKCE S256 ve nonce taşır. Yanlış issuer, nonce, imza veya geri çağrı reddedilir. İzin verilmeyen hedefe kimlik bilgisi gönderilmez.

### P7-T01d — Kuruluş OIDC sağlayıcı ayarlarını yönet
- [x] Durum
- Bağımlılık: P7-T01a
- Referans: §2.1, 03 kimlik modeli, 07 API ve ADR 0818
- Dosyalar: kuruluş sağlayıcı ayar uçları, migration ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Yalnız kuruluş yöneticisi kayıtları görür veya günceller. Sır şifreli saklanır ve yanıtla dönmez. Yerel rol ve çalışma alanı kapsamı ile bayat revizyon denetlenir.

### P7-T01e — Doğrulanmış OIDC hesabını eşle
- [x] Durum
- Bağımlılık: P7-T01d
- Referans: §2.1, 03 kimlik modeli, ADR 0820
- Dosyalar: `apps/server/src/services/identity/oidc-account.ts`, PostgreSQL kimlik eşleme testi
- Kabul kriterleri: İmzası doğrulanan sağlayıcı öznesi, aynı yapılandırma kapsamındaki hesaba yeniden bağlanır. İlk bağlantıda mevcut e-posta için doğrulanmış kuruluş alan adı gerekir. Yeni hesapta doğrulanmış e-posta gerekir. Platform yöneticisi, pasif hesap ve değişmiş sağlayıcı revizyonu reddedilir.

### P7-T01f — OIDC oturumunu giriş yapılan kuruluşla sınırla
- [x] Durum
- Bağımlılık: P7-T01d
- Referans: §2.1, 03 kimlik modeli, 07 API ve ADR 0821
- Dosyalar: çekirdek oturum ve MFA hizmetleri, yönetim kimlik uçları, PostgreSQL migration ve oturum testi
- Kabul kriterleri: Yalnız etkin sağlayıcı ve üyelikle oturum üretilir. Başka kuruluş seçilemez ve diğer üyelikler yanıtla dönmez. Sağlayıcı revizyonu, üyeliğin kaldırılması ve kuruluşun askıya alınması oturumu geçersiz kılar. Oturum global faktörleri yönetemez ve mevcut MFA denetimini korur.

### P7-T01g — OIDC üyeliğini, rolünü ve çalışma alanı kapsamını eşle
- [x] Durum
- Bağımlılık: P7-T01a, P7-T01d, P7-T01e
- Referans: §2.1, 03 kimlik modeli, ADR 0822
- Dosyalar: kuruluş üyelik eşlemesi, workspace grant migration ve PostgreSQL testi
- Kabul kriterleri: İlk kabul boş koltuk gerektirir. Bekleyen davet ve kaldırılmış üyelik SSO ile etkinleştirilmez. Senkronizasyon açıkken yerel rol ve OIDC çalışma alanı izinleri yenilenir. Elle verilen izinler ve son etkin sahip korunur.

### P7-T01h — Kuruluş SSO yönlendirmesini ve geri çağrısını bağla
- [x] Durum
- Bağımlılık: P7-T01b, P7-T01c, P7-T01e, P7-T01f, P7-T01g
- Referans: §2.1, 07 API, ADR 0823
- Dosyalar: kuruluş SSO keşif, başlangıç ve geri çağrı uçları, PostgreSQL bütünleşme testi
- Kabul kriterleri: Yalnız etkin sağlayıcılar listelenir. Başlangıç ve geri çağrı kurulumun giriş adresinde çalışır. İmzalı kimlik, tarayıcı kanıtı, sağlayıcı revizyonu ve yerel üyelik tamamlanmadan oturum oluşmaz. Başarılı giriş aynı kuruluşla ve güvenli dönüş yoluyla açılır.

### P7-T01i — Kuruluş girişinde iş hesabı seçeneğini göster
- [x] Durum
- Bağımlılık: P7-T01h
- Referans: §2.1, 07 API, ADR 0824
- Dosyalar: React giriş ekranı, SDK istemcisi, Türkçe ve İngilizce metinler, tarayıcı testi
- Kabul kriterleri: Kuruluş bağlantısına verilen slug kullanılır. Kullanıcı kuruluşu değiştirip sağlayıcı seçebilir. Platform ve yerel girişler mevcut akışları izler. Üçüncü tarafa yalnız sunucunun verdiği HTTPS adresiyle geçilir. Kuruluş girişindeki hata tekrar denemeye olanak verir.

### P7-T01j — Kuruluş ayarlarından OIDC sağlayıcısı yapılandır
- [x] Durum
- Bağımlılık: P7-T01d
- Referans: §2.1, 07 API, ADR 0825
- Dosyalar: kuruluş ayarları, SDK istemcisi, Türkçe ve İngilizce metinler, tarayıcı testi
- Kabul kriterleri: Kuruluş yöneticisi sağlayıcı oluşturur ve geri çağrı adresini görür. Düzenleme ETag ile kaydedilir. İstemci sırrı okuma yanıtından forma yüklenmez. Kuruluş giriş bağlantısı paylaşılabilir. Rol kuralları koşullara göre düzenlenebilir.

### P7-T01k — Keycloak ile tarayıcıdan kuruluş girişini doğrula
- [x] Durum
- Bağımlılık: P7-T01h
- Referans: §2.1, ADR 0823
- Dosyalar: `tooling/oidc-smoke/`, `packages/postgres/src/oidc-keycloak.integration.test.ts`
- Kabul kriterleri: `pnpm test:oidc:keycloak` gerçek Keycloak konteynerine Chromium ile giriş yapar. Kuruluş rolü ilk girişte hesaplanır ve grup üyeliği değiştiğinde sonraki girişte güncellenir.

### P7-T02 — `auth-saml`
- [x] Durum
- Bağımlılık: P7-T01
- Referans: §2.1
- Dosyalar: `plugins/auth-saml/*`
- İş: SP metadata, ACS, imza ve zaman denetimleri, IdP metadata içe aktarma, rol eşleme.
- Kabul kriterleri: Keycloak SAML ile E2E; imzasız ve tekrar oynatılan assertion reddedilir.

### P7-T02a — SAML hizmet sağlayıcısı protokol eklentisi
- [x] Durum
- Bağımlılık: P7-T01
- Referans: §2.1, 06 SDK ve ADR 0841
- Dosyalar: `plugins/auth-saml/*`, SDK kimlik sağlayıcı tanımı ve çekirdek eklenti kaydı
- Kabul kriterleri: Eklenti SP metadata ve yönlendirme isteği üretir. Yanıt ve assertion imzası, sağlayıcı kimliği ve aynı giriş isteği denetlenir. Çekirdek dışındaki eklenti SAML sağlayıcısı kaydedemez.

### P7-T02b — Kuruluş SAML ayarlarını ve tek kullanımlık giriş durumunu sakla
- [x] Durum
- Bağımlılık: P7-T01
- Referans: §2.1, 03 kimlik modeli ve ADR 0842
- Dosyalar: çekirdek migration, SAML durum deposu ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Aynı sağlayıcı, revizyon, RelayState ve tarayıcı kanıtıyla istek tek kez tüketilir. Başka kuruluş, eski ayar sürümü ve yanlış kanıt reddedilir.

### P7-T02c — SAML oturumunu tek kuruluşla sınırla
- [x] Durum
- Bağımlılık: P7-T02b
- Referans: §2.1, 03 kimlik modeli ve ADR 0843
- Dosyalar: çekirdek yönetim oturumu ve MFA, oturum özeti ucu, PostgreSQL migration ve bütünleşme testi
- Kabul kriterleri: Yalnız etkin rol, üyelik, kuruluş ve sağlayıcı sürümüyle SAML oturumu açılır. Farklı kuruluş seçilemez, genel hesap faktörü değiştirilemez ve sağlayıcı devre dışı kalınca oturum erişimi sonlanır.

### P7-T02d — SAML SP girişini kuruluş oturumuna bağla
- [x] Durum
- Bağımlılık: P7-T02a, P7-T02b, P7-T02c
- Referans: §2.1, 03 kimlik modeli, 07 API ve ADR 0844
- Dosyalar: SP metadata, giriş başlangıcı ve ACS uçları, kuruluş kimlik eşleme, uygulama kurulumu ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Etkin sağlayıcının imzalı yanıtı doğrulanmış kuruluş e-posta alanındaki kullanıcıyı role ve oturuma bağlar. Yanlış tarayıcı, tekrar istek ve doğrulanmamış alan reddedilir. Metadata yapılandırma sırasında okunur.

### P7-T02e — Kuruluş SAML sağlayıcısı yönetim API'si
- [x] Durum
- Bağımlılık: P7-T02b, P7-T02c
- Referans: §2.1, 03 kimlik modeli, 07 API ve ADR 0845
- Dosyalar: kuruluş ayar uçları, imza sertifikası doğrulaması ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Yönetici sağlayıcıyı kapalı oluşturur ve güncel ETag ile ayarları değiştirir. Geçersiz sertifika, başka kuruluş kaydı ve aktörün devredemediği rol reddedilir. Metadata adresleri yapılandırmayla tutarlıdır.

### P7-T02f — SAML yönetimini ve kuruluş girişini arayüze bağla
- [x] Durum
- Bağımlılık: P7-T02d, P7-T02e
- Referans: §2.1, 07 API ve ADR 0846
- Dosyalar: yönetim SDK'sı, kuruluş ayarları, iş hesabı girişi ve Chromium testleri
- Kabul kriterleri: Yönetici bağlantıyı açıp düzenler ve SP adreslerini görür. Üye mevcut kuruluş girişinde etkin SAML seçeneğini seçer. OIDC seçeneği ve hatadan dönüş aynı ekranda çalışır.

### P7-T02g — SAML kimlik sağlayıcı metadata'sını içe aktar
- [x] Durum
- Bağımlılık: P7-T02e
- Referans: §2.1, 07 API ve ADR 0847
- Dosyalar: kuruluş metadata API'si, sınırlı XML okuyucu ve bütünleşme testleri
- Kabul kriterleri: Tek kimlik sağlayıcı XML veya HTTPS kaynağından bulunduğunda giriş adresi ve geçerli imza sertifikaları alınır. Çoklu tanım, belge türü veya erişilemeyen adres reddedilir. Ayarlar ancak sonraki yönetim yazımıyla değişir.

### P7-T02h — SAML ayar ekranına metadata aktarımı ekle
- [x] Durum
- Bağımlılık: P7-T02f, P7-T02g
- Referans: §2.1, 07 API ve ADR 0848
- Dosyalar: yönetim SDK'sı, SAML bağlantı formu ve Chromium testi
- Kabul kriterleri: URL veya XML seçimi sağlayıcı ayar alanlarını doldurur. İncelenen taslak açık kaydetme işlemiyle yazılır. Başarısız aktarım önceki alanları korur.

### P7-T02i — Sağlayıcı portalından başlatılan isteğe bağlı SAML girişi
- [x] Durum
- Bağımlılık: P7-T02d, P7-T02e
- Referans: §2.1, ADR 0850
- Kabul kriterleri: Yalnız etkin sağlayıcı ve açık ayar için, geçerli imzalı kısa ömürlü yanıt bir kez giriş onayına çevrilir. Tarayıcıda hesap ve kuruluş gösterilir. Onaydan önce üyelik ve oturum değişmez. Onay aynı tarayıcıda bir kez kullanılır; MFA politikası uygulanır.

### P7-T02ia — SAML portal ayarını ve tek kullanımlık onay kaydını sakla
- [x] Durum
- Bağımlılık: P7-T02d, P7-T02e
- Referans: §2.1, 03 kimlik modeli, ADR 0850
- Dosyalar: çekirdek migration, PostgreSQL bütünleşme testi
- Kabul kriterleri: Eski ve yeni bağlantı portal başlangıcına kapalıdır. Onay kaydı kuruluş ve sağlayıcı kapsamındadır. Aynı imzalı assertion özeti sağlayıcıya bir kez eklenir ve kayıtta claim değeri bulunmaz.

### P7-T02ib — SAML portal yanıtını protokol eklentisinde doğrula
- [x] Durum
- Bağımlılık: P7-T02a
- Referans: §2.1, ADR 0850
- Dosyalar: SAML sağlayıcı sözleşmesi, protokol eklentisi, imzalı yanıt testleri
- Kabul kriterleri: Yalnız istemcinin başlatmadığı, doğru portal alıcısına ait, çift imzalı, kısa ömürlü ve geçerli kitleye sahip yanıt doğrulanır. Mevcut SP doğrulaması aynı istek kimliğini gerektirir.

### P7-T02ic — SAML portal taslağını aynı tarayıcıda onayla
- [x] Durum
- Bağımlılık: P7-T02ia, P7-T02ib
- Referans: §2.1, 07 API, ADR 0850
- Dosyalar: portal uçları, kuruluş SAML ayarları, giriş onayı ve Chromium/PostgreSQL testleri
- Kabul kriterleri: Varsayılan kapalı, sağlayıcı başına etkinleştirme ve tek tarayıcı onayı çalışır. Onaydan önce kullanıcı, üyelik ve oturum değişmez. Sağlayıcı ayarı ve ağ, alan, rol ve MFA politikası oturum açılırken doğrulanır.

### P7-T03 — `auth-scim`
- [x] Durum
- Bağımlılık: P7-T01
- Referans: §2.1
- Dosyalar: `plugins/auth-scim/*`
- İş: Users ve Groups uçları, filtre alt kümesi, patch, token yönetimi.
- Kabul kriterleri: Kullanıcı devre dışı bırakılınca oturumları iptal olur ve üyeliği `removed`.

### P7-T03a — Kuruluş SCIM hizmet belirtecini sakla ve doğrula
- [x] Durum
- Bağımlılık: P7-T01
- Referans: §2.1, 03 kimlik modeli, RFC 7644 ve ADR 0849
- Dosyalar: çekirdek migration, SCIM belirteç biçimi ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Yalnız etkin kuruluş ve iptal edilmemiş, süresi dolmamış belirteç kabul edilir. Farklı kuruluş kanıtı geçersizdir. Kalıcı kayıt düz belirteç içermez.

### P7-T03b — Kuruluş yöneticisine SCIM hizmet anahtarı yönetimi ver
- [x] Durum
- Bağımlılık: P7-T03a
- Referans: §2.1, 07 API, ADR 0853
- Dosyalar: kuruluş ayar uçları, OpenAPI şeması ve PostgreSQL testi
- Kabul kriterleri: Yalnız yetkili kuruluş oturumu anahtar çıkarır, listeler ve iptal eder. Yeniden deneme yeni anahtar oluşturmaz. Liste ve denetim tam anahtarı taşımaz; başka kuruluş kayıtları okunamaz veya iptal edilemez.

### P7-T03c — SCIM 2.0 istek ve yanıt sözleşmesini doğrula
- [x] Durum
- Bağımlılık: P7-T03a
- Referans: §2.1, 06 SDK, 07 API, ADR 0854
- Dosyalar: `plugins/auth-scim/*` protokol şemaları ve sözleşme testleri
- Kabul kriterleri: Kullanıcı ve grup nesneleri, güvenli eşitlik filtresi, sayfa ve PATCH işlemleri doğrulanmış tipler üretir. Desteklenmeyen filtre veya mutasyon SCIM hata şemasına çevrilir.

### P7-T03d — SCIM kullanıcı kaydını kuruluş üyeliğine bağla
- [x] Durum
- Bağımlılık: P7-T03a
- Referans: §2.1, 03 kimlik modeli, ADR 0856
- Dosyalar: çekirdek migration, Drizzle şeması ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Dizin kullanıcısı üyelikten ayrı kimlik taşır ve yalnız kendi kuruluşundaki üyeliğe bağlanır. Kullanıcı adı ve sağlanmış dış kimlik kuruluşta tekildir. Uygulama rolü başka kuruluş kaydını göremez.

### P7-T03e — Kuruluş ayarlarında SCIM anahtarlarını yönet
- [x] Durum
- Bağımlılık: P7-T03b
- Referans: §2.1, 07 API, ADR 0857
- Dosyalar: yönetim SDK'sı, kuruluş ayar ekranı ve Chromium testi
- Kabul kriterleri: Yönetici anahtar oluşturur, değerini kopyalar ve onayla iptal eder. Liste yalnız ön eki gösterir. Başka kuruluşa geçince önceki anahtarın düz metni ekranda kalmaz.

### P7-T03f — SCIM sağlayıcısını ve keşif uçlarını bağla
- [x] Durum
- Bağımlılık: P7-T03a, P7-T03c
- Referans: §2.1, 06 SDK, 07 API, ADR 0858
- Dosyalar: eklenti SDK yetkisi, çekirdek sağlayıcı kaydı, kurulum paketi ve PostgreSQL testi
- Kabul kriterleri: Yalnız onaylı çekirdek SCIM sağlayıcısı bağlanır. Geçerli kuruluş belirteci RFC 7644 keşif uçlarını çağırır. İptal edilmiş belirteç, kullanıcı oturumu ve normal API anahtarı SCIM kimliği sayılmaz.

### P7-T03g — SCIM ile yönetilen kuruluş üyeliğini sağla ve kapat
- [x] Durum
- Bağımlılık: P7-T03c, P7-T03d
- Referans: §2.1, 03 kimlik modeli, ADR 0859
- Dosyalar: sunucu dizin kullanıcı servisi ve PostgreSQL testi
- Kabul kriterleri: Yalnız doğrulanmış kuruluş e-posta alanında yeni dizin üyeliği açılır. Devre dışı bırakma üyeliği ve aynı kuruluş oturumlarını kapatır. Tekrar etkinleştirme geçerli kuruluş rolüyle çalışır. Mevcut elle yönetilen üyelik ve başka kuruluşlar korunur.

### P7-T03h — SCIM grupları ve üyeleri kuruluş içinde sakla
- [x] Durum
- Bağımlılık: P7-T03d
- Referans: §2.1, 03 kimlik modeli, ADR 0860
- Dosyalar: çekirdek migration, Drizzle şeması ve PostgreSQL testi
- Kabul kriterleri: Grup ve dizin kullanıcısı aynı kuruluşun kaydı olmalıdır. Grup adı kuruluş içinde tekildir. Üye bağlantısı kapatılabilir ve yeniden açılabilir. Başka kuruluş kayıtları uygulama rolüne görünmez.

### P7-T03i — Dizin yazımlarını anahtar iptaliyle sırala
- [x] Durum
- Bağımlılık: P7-T03a
- Referans: §2.1, ADR 0861
- Dosyalar: çekirdek SCIM belirteç seçimi ve eşzamanlı PostgreSQL testi
- Kabul kriterleri: Dizin yazımı geçerli belirteç ve kuruluşla tek işlemde doğrulanır. Aynı kuruluşun eşzamanlı yazımı ve anahtar iptali sıraya girer. Geçersiz anahtar kuruluş yazım kilidini almaz.

### P7-T03j — Dizin kullanıcılarını tutarlı biçimde sayfala
- [x] Durum
- Bağımlılık: P7-T03g
- Referans: §2.1, 07 API, ADR 0863
- Dosyalar: SCIM kullanıcı sorgusu ve PostgreSQL testi
- Kabul kriterleri: Yalnız aynı kuruluşun açık dizin kayıtları sayılır. Devre dışı kullanıcı etkin değil olarak görünür. Kullanıcı adına eşitlik filtresi, boş sayfa ve yalnız toplam isteği çalışır.

### P7-T03k — SCIM kullanıcı protokolünü SDK üzerinden sun
- [x] Durum
- Bağımlılık: P7-T03c, P7-T03f
- Referans: §2.1, 06 SDK, 07 API, ADR 0864
- Dosyalar: eklenti SDK'sı ve SCIM kullanıcı protokolü
- Kabul kriterleri: Eklenti kullanıcı girdisini, PATCH ve liste seçeneğini doğrulanmış tip olarak verir. Kullanıcı kaydı ve sayfa RFC 7643/7644 zarfı, konum ve tarih alanlarıyla oluşturulur. Geçersiz girdi yapılandırılmış SCIM hatası döndürür.

### P7-T03l — SCIM Users uçlarını ve kuruluş kimlik doğrulamasını bağla
- [x] Durum
- Bağımlılık: P7-T03f, P7-T03g, P7-T03i, P7-T03j, P7-T03k
- Referans: §2.1, 06 SDK, 07 API, ADR 0868
- Dosyalar: SCIM HTTP katmanı, kullanıcı uçları, kuruluş doğrulaması ve PostgreSQL E2E testi
- Kabul kriterleri: Dizin istemcisi kullanıcıyı listeleyebilir, bulabilir, oluşturabilir ve güncelleyebilir. PATCH devre dışı bırakmayı aynı işlemde uygular. DELETE kaynak görünümünü kapatır. Yanlış kuruluş ve iptal edilmiş anahtar reddedilir. Keşif Users kaynağını bildirir.

### P7-T03m — SCIM gruplarını ve kullanıcı bağlarını yönet
- [x] Durum
- Bağımlılık: P7-T03h, P7-T03g
- Referans: §2.1, 03 kimlik modeli, ADR 0866
- Dosyalar: sunucu dizin grup servisi ve PostgreSQL testi
- Kabul kriterleri: Grup oluşturulur, adı güncellenir, üyeleri eklenir veya çıkarılır. Yabancı ya da kapanmış kullanıcı reddedilir. Kapanan grup eski üyeleri otomatik yeniden açmaz. Dizin kullanıcısı kapatılırsa ilgili grup bağları da kapanır.

### P7-T03n — SCIM grup sayfası ve eklenti protokolünü hazırla
- [x] Durum
- Bağımlılık: P7-T03h, P7-T03k, P7-T03m
- Referans: §2.1, 06 SDK, 07 API, ADR 0870
- Dosyalar: grup sayfalaması, SCIM SDK ve eklenti testleri
- Kabul kriterleri: Grup sayfası kuruluş ve ad filtresini korur. Eklenti grup girdisi ve PATCH'i doğrular. Çıktıda yalnız dizin kullanıcı kimliği ve kanonik SCIM bağlantısı bulunur.

### P7-T03o — SCIM Groups kaynak uçlarını bağla
- [x] Durum
- Bağımlılık: P7-T03l, P7-T03m, P7-T03n
- Referans: §2.1, 06 SDK, 07 API, ADR 0872
- Dosyalar: SCIM HTTP katmanı, keşif, yapılandırılmış sunucu ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Grup yaşam döngüsü, filtre ve sayfalama SCIM biçiminde çalışır. Başka kuruluşun belirteci kaynak ilişkilerine erişemez. Geçersiz üye ekleme işlemi geri alınır. Keşif hazır eklentide grup sözleşmesini sunar.

### P7-T03p — Dizin grup rol eşlemesini kuruluş ayarında sakla
- [x] Durum
- Bağımlılık: P7-T03h, P7-T03m
- Referans: §2.1, 03 kimlik modeli, 07 API, ADR 0871
- Dosyalar: kuruluş eşleme ayarı, migration, Drizzle şeması ve PostgreSQL testi
- Kabul kriterleri: Yalnız etkin aynı kuruluş grubu ve devredilebilir rol eşlenir. Kuruluş güvenliği, üye, rol ve anahtar yönetimi yetkileri dış dizin atamasına açılmaz. Yazım güncel ETag ister.

### P7-T03q — Dizin grubunu kuruluş üyeliğinin rolüne uygula
- [x] Durum
- Bağımlılık: P7-T03o, P7-T03p
- Referans: §2.1, 03 kimlik modeli, 07 API, ADR 0875
- Dosyalar: SCIM rol ataması, üye/rol yönetimi, federasyon üyeliği, migration ve PostgreSQL testi
- Kabul kriterleri: İlk etkin grup kuralı rolü belirler. Grup veya kural değiştiğinde rol aynı işlemde güncellenir. Eşleşme bitince yerel görüntüleyici rolüne dönülür. Elle atanmış rol korunur. İdari izinler dizin atamasına sonradan eklenemez.

### P7-T03r — Dizin grubundan çalışma alanı izinlerini uygula
- [x] Durum
- Bağımlılık: P7-T03q
- Referans: §2.1, 03 kimlik modeli, 07 API, ADR 0877
- Dosyalar: SCIM rol ataması, çalışma alanı izin servisi, migration, Drizzle şeması ve PostgreSQL testi
- Kabul kriterleri: Etkin kuralın çalışma alanı izinleri gerçek yetki çözümlemesinde görünür. Grup değişikliği yalnız dizin izinlerini kaldırır. Elle atanmış izinler ve diğer giriş sağlayıcılarının izinleri korunur.

### P7-T03s — Dizin eşlemesi için grup ve rol seçeneklerini sun
- [x] Durum
- Bağımlılık: P7-T03o, P7-T03p
- Referans: §2.1, 07 API, ADR 0878
- Dosyalar: kuruluş dizin seçenekleri, SDK, PostgreSQL testi
- Kabul kriterleri: Yönetici etkin dizin gruplarını ada göre arar ve sayfalar, sabit grup kimliğinin adını okur. Rol seçenekleri yalnız yönetici tarafından devredilebilen etkin rolleri içerir. Oturumsuz, yetkisiz, kapalı ve diğer kuruluş kayıtları erişilemez.

### P7-T03t — Kuruluş ayarlarında dizin grup rol eşlemesini düzenle
- [x] Durum
- Bağımlılık: P7-T03r, P7-T03s
- Referans: §2.1, 07 API, ADR 0881
- Dosyalar: kuruluş dizin ayarları, yerelleştirme ve Chromium testi
- Kabul kriterleri: Yönetici grup adı arar, yerel rol seçer, kuralları sıralar ve kaydeder. Mevcut çalışma alanı izinleri rol veya sıra değişiminde korunur. Ekran telefonda ve klavyeyle kullanılabilir.

### P7-T03u — Dizin eşleme ve oturum iptalini uçtan uca doğrula
- [x] Durum
- Bağımlılık: P7-T03l, P7-T03o, P7-T03r, P7-T03s
- Referans: §2.1, 07 API, ADR 0875 ve ADR 0877
- Dosyalar: gerçek SCIM eklentisi, yönetim oturumu ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Yönetim oturumu, SCIM belirteciyle oluşturulan grubu yerel rol ve çalışma alanı iznine bağlar. Grup değişikliği çalışan hesabın etkin izinlerine yansır. SCIM devre dışı bırakma üyeliği kaldırır ve kurulmuş oturumun erişimini kapatır.

### P7-T04 — `auth-passkey`
- [x] Durum
- Bağımlılık: Faz 6
- Referans: §2.1
- Dosyalar: `plugins/auth-passkey/*`, `apps/admin/src/pages/me/security.tsx`
- İş: kayıt/giriş, çoklu anahtar, MFA olarak kullanım.
- Kabul kriterleri: Playwright sanal kimlik doğrulayıcısı ile E2E.

### P7-T04a — Geçiş anahtarı doğrulamasını kurulum ve oturuma bağla
- [x] Durum
- Bağımlılık: Faz 6 çıkış kapısı
- Referans: §2.1, 07 §4.1 ve ADR 0804
- Dosyalar: çekirdek WebAuthn kanıt deposu, migration ve PostgreSQL testi
- Kabul kriterleri: Kayıt ve ikinci faktör kanıtı doğru oturum ve kurulum kökenine bağlıdır. Geçersiz doğrulama aynı kanıtı yeniden denemeye izin verir. Başarılı işlemden sonra tekrar, yanlış amaç ve süre dolumu reddedilir.

### P7-T04b — Geçiş anahtarı doğrulayıcısını eklentiye bağla
- [x] Durum
- Bağımlılık: P7-T04a
- Referans: §2.1, 06-plugin-sdk ve ADR 0806
- Dosyalar: `plugins/auth-passkey/*`, sağlayıcı sözleşmesi ve kurulum paketi
- Kabul kriterleri: Yalnız yetkili çekirdek eklentisi WebAuthn sağlayıcısı kaydeder. Kayıt keşfedilebilir kimlik ve kullanıcı doğrulaması ister. İmzalı yanıt için köken, challenge ve doğrulama koşulu birlikte uygulanır.

### P7-T04c — Hesap geçiş anahtarı kayıtlarını yönet
- [x] Durum
- Bağımlılık: P7-T04a, P7-T04b
- Referans: §2.1, 03 kimlik modeli ve ADR 0808
- Dosyalar: çekirdek kimlik doğrulayıcı deposu, migration ve PostgreSQL testi
- Kabul kriterleri: Hesapta birden fazla anahtar bulunabilir. Çapraz hesap iptali ve yanlış RP doğrulaması reddedilir. Eşzamanlı imza sayacı güncellemelerinden eski değeri taşıyan işlem reddedilir. İptal edilen anahtar tekrar doğrulanamaz.

### P7-T04d — Hesap güvenliğinde geçiş anahtarı kaydı
- [x] Durum
- Bağımlılık: P7-T04c
- Referans: §2.1, 07 §4.1 ve ADR 0809
- Dosyalar: hesap kimlik uçları, yönetim hesap güvenliği, istemci ve tarayıcı bütünleşme testi
- Kabul kriterleri: Hesap sahibi tarayıcıda sanal doğrulayıcıyla iki anahtar kaydedebilir, listeleyebilir ve iptal edebilir. Eski, MFA bekleyen veya başka origin'deki yönetim isteği anahtar kaydedemez.

### P7-T04e — Geçiş anahtarıyla giriş aç
- [x] Durum
- Bağımlılık: P7-T04d
- Referans: §2.1, 07 §4.1 ve ADR 0811
- Dosyalar: kimlik giriş ucu, oturum deposu, giriş ekranı, SDK ve Chromium dağıtım testi
- Kabul kriterleri: Keşfedilebilir anahtar hesap e-postası girilmeden normal giriş akışını başlatır. Mevcut MFA şartı ve dönüş adresi uygulanır. İptal edilmiş anahtar ve tekrar kullanılan kanıtla oturum oluşmaz.

### P7-T04f — Geçiş anahtarını ikinci faktör olarak doğrula
- [x] Durum
- Bağımlılık: P7-T04e
- Referans: §2.1, 03 kimlik modeli, 07 §4.1 ve ADR 0812
- Dosyalar: oturum ve WebAuthn doğrulaması, MFA ekranı ve Chromium dağıtım testi
- Kabul kriterleri: Parola oturumu kendi kayıtlı anahtarını ikinci faktör olarak kullanabilir. Başarı oturum belirtecini yeniler. Başka hesap, farklı oturum, tekrar kanıt ve girişte zaten kullanılan birincil yöntem reddedilir.

### P7-T05 — Güvenlik politikaları ve oturum yönetimi
- [x] Durum
- Bağımlılık: P7-T01
- Referans: §2.2
- Dosyalar: `apps/server/src/services/security-policy/*`, `apps/admin/src/pages/settings/security/*`
- İş: politika modeli ve UI, domain sahiplenme, SSO zorunluluğu, MFA politikası, IP allowlist, oturum listesi/iptali ve yerel parola politikası.
- Kabul kriterleri: Allowlist dışı IP'den admin girişi reddedilir, public form çalışmaya devam eder.

### P7-T05a — Hesabın açık oturumlarını listele ve uzaktan kapat
- [x] Durum
- Bağımlılık: P7-T01, P7-T04
- Referans: §2.2, 07 API, ADR 0852
- Dosyalar: çekirdek oturum yönetimi, hesap API'si ve gerçek PostgreSQL testi
- Kabul kriterleri: Hesap kendi etkin oturumlarını sayfalayabilir ve diğer oturumunu iptal edebilir. Geçerli oturum açık kalır. Kuruluş sağlayıcı oturumu yalnız kendi sağlayıcı, revizyon ve kuruluş kapsamını yönetebilir.

### P7-T05b — Hesap güvenliğinde açık cihazları göster
- [x] Durum
- Bağımlılık: P7-T05a
- Referans: §2.2, 07 API, ADR 0855
- Dosyalar: yönetim SDK'sı, hesap güvenliği arayüzü ve Chromium testi
- Kabul kriterleri: Hesap güvenliğinde geçerli cihaz ayrı görünür. Kullanıcı başka bir oturumu onaylayarak kapatır. Ekran küçük görünümde ve iptal hatasında kullanılabilir.

### P7-T05c — İki gerçek tarayıcı oturumu arasında uzaktan çıkışı doğrula
- [x] Durum
- Bağımlılık: P7-T05b
- Referans: §2.2, ADR 0855
- Dosyalar: Docker Compose Chromium dağıtım testi
- Kabul kriterleri: Ayrı tarayıcı bağlamları parola ve ikinci faktörle aynı test hesabına girer. Yönetim arayüzünden kapatılan cihazın oturumu artık doğrulanamaz. İşlemi yapan cihaz çalışmayı sürdürür.

### P7-T05d — Kuruluş güvenlik politikasını doğrula ve sakla
- [x] Durum
- Bağımlılık: P7-T01, P7-T04
- Referans: §2.2, 03 §9.1, ADR 0862
- Dosyalar: çekirdek güvenlik politikası, migration ve PostgreSQL testi
- Kabul kriterleri: Eski kuruluş nötr varsayım alır. Geçersiz ağ, MFA yöntemi veya platform üst sınırını aşan oturum süresi kabul edilmez. Yazım güncel kuruluş revizyonuyla çalışır ve aynı işlemde denetlenir.

### P7-T05e — Yönetim HTTP erişiminde kuruluş ağ listesini uygula
- [x] Durum
- Bağımlılık: P7-T05d
- Referans: §2.2, 07 API, ADR 0865
- Dosyalar: HTTP kimlik katmanı, kuruluş seçimi, yönetim hata metni ve PostgreSQL testi
- Kabul kriterleri: Kuruluş ağı dışından yönetim isteği ve kuruluş seçimi reddedilir. Güvenilmeyen yönlendirme başlığı sonucu değiştirmez. Genel hesap ve herkese açık form yolları açılabilir.

### P7-T05f — Ağ kuralını sağlayıcı girişine ve gerçek zamana uygula
- [x] Durum
- Bağımlılık: P7-T05e
- Referans: §2.2, 07 API, ADR 0869
- Dosyalar: SAML ve OIDC oturum başlangıcı/geri çağırımı, gerçek zaman geçidi ve bütünleşme testleri
- Kabul kriterleri: Ağ dışında sağlayıcı girişi başlatılamaz. Geri çağırımda değişen ağ üyelik ve oturum sağlamaz. Ağ listesi değiştiğinde gerçek zaman bağlantısı bir sonraki işlenmek üzere olan mesajda kapanır.

### P7-T05g — Kuruluş ağ listesini API üzerinden yönet
- [x] Durum
- Bağımlılık: P7-T05f
- Referans: §2.2, 07 API, ADR 0873
- Dosyalar: kuruluş ağ ayar uçları, CIDR şeması ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Yalnız kuruluş yönetim oturumu politikayı okuyup güncel ETag ile kaydedebilir. Kaydeden yönetici kendi doğrulanmış IP'sini kapsam dışına alamaz. CIDR listesi dışında kalan politika alanları korunur. Başarılı değişiklik anında erişime yansır.

### P7-T05h — Kuruluş ayarlarında yönetim ağlarını göster
- [x] Durum
- Bağımlılık: P7-T05g
- Referans: §2.2, 07 API, ADR 0876
- Dosyalar: yönetim Genel ayarlar, SDK, İngilizce/Türkçe metin ve Chromium testi
- Kabul kriterleri: Yönetici IPv4/IPv6 CIDR listesini mobilde düzenleyip kaydedebilir. Kendi ağını dışlayan bir kayıtta açıklama gösterilir ve yazdığı liste korunur. Başka kuruluşa geçince önceki taslak gösterilmez.

### P7-T05i — Kuruluş API anahtarı yaş sınırını uygula
- [x] Durum
- Bağımlılık: P7-T05d
- Referans: §2.2, 07 API, ADR 0874
- Dosyalar: API anahtarı oluşturma ve doğrulama, politika yazımı ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Etkin sınır yeni anahtara varsayılan bir bitiş verir. Sınırın ötesindeki istek reddedilir. Sınır düşürüldüğünde eski anahtarlar oluşturulma zamanlarına göre kısaltılır. Sınırın sonradan kaldırılması veya yükseltilmesi anahtarı canlandırmaz.

### P7-T05j — API anahtarı yaş sınırını kuruluş ekranında yönet
- [x] Durum
- Bağımlılık: P7-T05i
- Referans: §2.2, 07 API, ADR 0879
- Dosyalar: kuruluş politika ucu, SDK, API anahtarları ayarı ve tarayıcı/PostgreSQL testleri
- Kabul kriterleri: Yönetici gün cinsinden sınırı sürümlü kaydedebilir veya kaldırabilir. Süresi kısalmış anahtarlar canlanmaz. Ekran süre değişikliğini ve etkilenen mevcut anahtarların durumunu gösterir.

### P7-T05k — Kuruluş sahibine üye oturumlarını kapatma yetkisi ver
- [x] Durum
- Bağımlılık: P7-T05a, P7-T05e
- Referans: §2.2, 07 API, ADR 0880
- Dosyalar: kuruluş oturum yönetimi, HTTP uçları ve PostgreSQL testi
- Kabul kriterleri: Yalnız etkin sistem sahibi başka bir etkin üyenin kuruluş oturumlarını listeler ve kapatır. Üyenin genel ve diğer kuruluş oturumları etkilenmez. Yeniden kapatma tekrar denetim kaydı üretmez.

### P7-T05l — Üye oturumlarını kuruluş ekranından kapat
- [x] Durum
- Bağımlılık: P7-T05k
- Referans: §2.2, 07 API, ADR 0883
- Dosyalar: kuruluş Üyeler ekranı, SDK, oturum iletişim kutusu ve Chromium testi
- Kabul kriterleri: Yalnız sistem sahibi başka bir etkin üyede Oturumlar düğmesini görür. Liste yöntem ve zamanı gösterir. Onaydan sonra oturum kapanır ve liste yenilenir. Mobil görünümde ve kuruluş değişiminde durum doğru kalır.

### P7-T05m — Doğrulanmış e-posta alanında kuruluş SSO kuralını uygula
- [x] Durum
- Bağımlılık: P7-T05d, P7-T05f
- Referans: §2.1, §2.2, 07 API, ADR 0884
- Dosyalar: kuruluş oturum politikası, HTTP doğrulaması, kuruluş seçimi, gerçek zaman geçidi ve PostgreSQL testi
- Kabul kriterleri: Etkin kural yalnız kuruluşun doğrulanmış alanına ait hesaplara uygulanır. Yerel giriş hesabını ve diğer kuruluşları erişilebilir bırakır. Bu kuruluşun HTTP ve gerçek zaman erişimi ile kuruluş seçimi sağlayıcı oturumu ister.

### P7-T05n — Kuruluş seçiminden iş hesabıyla girişe devam et
- [x] Durum
- Bağımlılık: P7-T05m
- Referans: §2.1, §2.2, 07 API, ADR 0886
- Dosyalar: kuruluş seçimi, uygulama kabuğu, giriş görünümü ve Chromium testleri
- Kabul kriterleri: Kural nedeniyle kuruluşu açamayan kullanıcı, kuruluş kodunu tekrar girmeden hazır OIDC/SAML sağlayıcılarını açar. Var olan genel oturum iş hesabı görünümünü geri yönlendirmez. Güvenli yönetim hedefi korunur.

### P7-T05o — Kuruluş SSO ayarını hazır sağlayıcıyla kaydet
- [x] Durum
- Bağımlılık: P7-T05m
- Referans: §2.1, §2.2, 07 API, ADR 0887
- Dosyalar: kuruluş SSO ayarı, sağlayıcı hazır olma denetimi ve PostgreSQL testi
- Kabul kriterleri: Yönetici güncel revizyonla kuralı değiştirir. Etkinleştirme doğrulanmış alan ve hazır sağlayıcı ister. Kapsanan yerel oturumdan etkinleştirme reddedilir. Ağ ve diğer politika alanları korunur.

### P7-T05p — Genel ayarlarda kuruluş SSO kuralını yönet
- [x] Durum
- Bağımlılık: P7-T05n, P7-T05o
- Referans: §2.2, 07 API, ADR 0889
- Dosyalar: kuruluş ayarı, SDK, i18n ve Chromium testleri
- Kabul kriterleri: Yönetici kuralı ve eksik önkoşulları telefonda görür. Hazır olmayan durumda etkinleştirme kapalıdır. İş hesabı gerekiyorsa aynı kuruluşa ve ayarlara dönüş veren bağlantı görünür. Başarı güncel durumu gösterir.

### P7-T05q — Oturumda doğrulanmış ikinci faktör yöntemini sakla
- [x] Durum
- Bağımlılık: P7-T04f, P7-T05d
- Referans: §2.2, 03 kimlik modeli, ADR 0890
- Dosyalar: çekirdek oturum, TOTP ve passkey doğrulaması, migration ve PostgreSQL testleri
- Kabul kriterleri: TOTP, kurtarma kodu ve passkey sonuçları doğru yöntemle aynı işlemde kaydedilir. Önceki oturumların doğrulama zamanı ve giriş davranışı korunur. Başarısız doğrulama yöntem yazmaz.

### P7-T05r — Kuruluş oturumunda MFA yöntemini denetle
- [x] Durum
- Bağımlılık: P7-T05m, P7-T05q
- Referans: §2.2, 07 API, ADR 0892
- Dosyalar: kuruluş oturum politikası, HTTP ve gerçek zamanlı kimlik doğrulama, giriş hatası ve PostgreSQL testi
- Kabul kriterleri: Tümü veya seçili rolleri kapsayan politika güncel üyelikle uygulanır. İzinli doğrulanmış faktör veya kullanıcı doğrulamalı birincil geçiş anahtarı kabul edilir. Kapsanan parola, bilinmeyen eski faktör ve kurtarma kodu kuruluşu açamaz. Genel oturum, isteğe bağlı kuruluşlar ve API belirteçleri mevcut davranışı korur.

### P7-T05s — Kuruluş doğrulamasını mevcut hesapla yeniden başlat
- [x] Durum
- Bağımlılık: P7-T05r
- Referans: §2.2, 07 API, ADR 0895
- Dosyalar: kuruluş seçimi, giriş görünümü, i18n ve Chromium testleri
- Kabul kriterleri: Kuruluş MFA kuralı reddederse giriş bağlantısı aynı kuruluşu ve yönetim hedefini korur. Genel oturum açıkken açıkça istenen yeniden giriş görünür. Yerel giriş, geçiş anahtarı ve iş hesabı mevcut sağlayıcı yeteneklerine göre sunulur. Güvenlik ayarları genel hesaptan açılabilir.

### P7-T05t — Kuruluş MFA kuralını güncel oturumla yapılandır
- [x] Durum
- Bağımlılık: P7-T05r, P7-T05s
- Referans: §2.2, 07 API, ADR 0897
- Dosyalar: kuruluş MFA ayar API'si, politika yazımı ve PostgreSQL testi
- Kabul kriterleri: Yönetici isteğe bağlı, tüm üyeler ve seçili roller seçeneklerini güncel ETag ile kaydeder. Gerekli yöntemlerin sağlayıcıları hazırdır. Kapsanan yönetici kendi oturum yöntemini doğrular. SSO ile birlikte etkin kural TOTP'ye izin verir. Diğer güvenlik alanları korunur.

### P7-T05u — Genel ayarlarda kuruluş MFA kuralını yönet
- [x] Durum
- Bağımlılık: P7-T05t
- Referans: §2.2, 07 API, ADR 0901
- Dosyalar: kuruluş ayarı, rol seçenekleri API ve SDK'sı, i18n ve Chromium testleri
- Kabul kriterleri: Yönetici telefonda kapsamı, etkin rolleri ve kullanılabilir yöntemleri seçer. Sonuç güncel durumu gösterir. Yeniden doğrulama gerektiğinde aynı kuruluş ve ayara dönüş bağlantısı görünür. Yetkisiz oturum rol seçeneklerini göremez.

### P7-T05v — Kuruluşun oturum süresini yönetim erişiminde uygula
- [x] Durum
- Bağımlılık: P7-T05d, P7-T05s
- Referans: §2.2, 07 API, ADR 0913
- Dosyalar: kuruluş oturum ilkesi, HTTP ve gerçek zaman, yeniden giriş ve PostgreSQL testi
- Kabul kriterleri: Kurulumdan kısa kuruluş süresi ilk oturum açılışından ölçülür. Etkinlik süreyi uzatmaz. Genel hesap ve diğer kuruluşlar çalışır; yeniden giriş aynı hedefe döner.

### P7-T05va — Yeniden giriş sırasında kuruluş hedefini koru
- [x] Durum
- Bağımlılık: P7-T05v, P7-T05x
- Referans: §2.2, ADR 0913, ADR 1509
- Dosyalar: yönetim giriş yönlendirmesi, giriş ve parola kurtarma ekranları, Chromium testleri
- Kabul kriterleri: Geçerli kuruluş yenilemesinde yeniden giriş başlığı görünür ve bilinen hesap e-postası düzenlenebilir. Giriş yöntemi değiştirildiğinde veya parola kurtarmadan girişe dönüldüğünde yenileme ya da doğrulama işareti, kuruluş ve hedef korunur. Platform girişinde kuruluş işaretleri özel akışı başlatmaz.
- Doğrulama: 29 Chromium testi ve PostgreSQL kuruluş oturum ilkesi testi geçti. Yenileme başlığı, düzenlenebilir e-posta, yöntem ve kurtarma bağlantıları ile platform ayrımı doğrulandı.

### P7-T05w — Kuruluş oturum süresini ayarlardan yönet
- [x] Durum
- Bağımlılık: P7-T05v
- Referans: §2.2, 07 API, ADR 0915
- Dosyalar: kuruluş politikası API ve SDK, Genel ayarlar ve Chromium/PostgreSQL testleri
- Kabul kriterleri: Yönetici kurulum varsayılanını veya daha kısa süreyi güncel ETag ile seçer. Üst sınır aşılmaz ve diğer güvenlik alanları korunur. Genel ayarlar kurulum değerini ve daha kısa değeri gösterir.

### P7-T05x — Kuruluş oturumunun hareketsizlik sınırını uygula
- [x] Durum
- Bağımlılık: P7-T05d, P7-T05v
- Referans: §2.2, 03 kimlik modeli, 07 API, ADR 0917
- Dosyalar: kuruluş oturum etkinliği migration ve Drizzle modeli, oturum denetimi ve PostgreSQL testi
- Kabul kriterleri: Yalnız süre ayarlayan kuruluşta hareketsiz oturum yeniden giriş ister. Yönetim isteği etkinliği yalnız aynı kuruluş kapsamında uzatır. Eşzamanlı istekler dolmuş süreyi yeniden başlatmaz.

### P7-T05y — Kuruluş hareketsizlik sınırını Genel ayarlardan yönet
- [x] Durum
- Bağımlılık: P7-T05w, P7-T05x
- Referans: §2.2, 07 API, ADR 0920
- Dosyalar: kuruluş oturum politikası, SDK, Genel ayarlar ve Chromium/PostgreSQL testleri
- Kabul kriterleri: Yetkili yönetici 1–525.600 dakika aralığındaki süreyi güncel ETag ile ayarlar veya kapatır. Toplam oturum süresi ve diğer kuruluş politikaları korunur. Arayüz varsayılan kapalı durumu ve etkin dakikayı gösterir.

### P7-T05z — Hesabın mevcut yerel parolasını yenile
- [x] Durum
- Bağımlılık: P7-T05a, P7-T05d
- Referans: §2.2, 07 API, ADR 0950
- Dosyalar: hesap kimlik hizmeti, HTTP ucu ve PostgreSQL testi
- Kabul kriterleri: MFA beklemeyen genel oturum ve mevcut parola gerekir. Yeni parola etkin üyeliklerin en uzun asgari sınırını karşılar. Başarı güncel oturumu korur ve sır içermeyen denetim kaydı üretir. Kuruluşa bağlı birleşik oturum hesap parolası değiştiremez. Aynı mevcut parolayla eşzamanlı iki istekten yalnız biri güncelleme yapar.

### P7-T05za — Yerel parola politikasını tamamla
- [x] Durum
- Bağımlılık: P7-T05z, P7-T05zc, P7-T05zd
- Referans: §2.2, `07 §4.1`, ADR 0950, ADR 0951
- Dosyalar: kuruluş parola politikası, SDK, Genel ayarlar ve doğrulama sınamaları
- Kabul kriterleri: Kurulum yerel asgari uzunluk kuralını uygular. Eski ihlal ayarı kendiliğinden değişmez, güncel ETag ve yetkili kuruluş yöneticisinin açık seçimi ile kapatılır. Olağan güncellemeler diğer ayarları korur. Etkin parolalar ve oturumlar korunur.
- 21 kimlik sınaması, iki ağ sınaması ve genel doğrulamada 2.902 test geçti.

### P7-T05zb — Hesap güvenliğinden parola değiştir
- [x] Durum
- Bağımlılık: P7-T05z
- Referans: §2.2, 07 API, ADR 0950, ADR 0954
- Dosyalar: yönetim SDK'sı, hesap güvenliği bileşeni, çeviriler, Chromium ve Docker dağıtım testi
- Kabul kriterleri: Yerel parolası olan kullanıcı klavyeyle açılan bir iletişim kutusundan güncel parolasını ve yeni parolasını onaylar. Geçerli asgari uzunluk görünür. Uyuşmayan yeni parola istemci tarafında bildirilir. Sunucu hatası düzenleme alanlarını açık tutar. Başarıda alanlar kapanır ve aynı sayfada onay görünür. Hesapta kullanılabilir parola yöntemi yoksa değiştirme eylemi görünmez.

### P7-T05zc — Kuruluşun yeni parola uzunluğunu ayarla
- [x] Durum
- Bağımlılık: P7-T05d, P7-T05z
- Referans: §2.2, 07 API, ADR 0862, ADR 0955
- Dosyalar: çekirdek güvenlik politikası, kuruluş API'si ve PostgreSQL testi
- Kabul kriterleri: Yönetici 1–1.024 karakterlik en az yeni parola uzunluğunu güncel ETag ile ayarlar. Diğer güvenlik alanları ve ihlal denetimi tercihi korunur. Başka kuruluşun revizyonu kullanılamaz. Var olan parola ve oturum geçerliliğini korur. Sonraki parola yenilemesi güncel kuruluş sınırını kullanır.

### P7-T05zd — Genel ayarlardan parola uzunluğu politikasını yönet
- [x] Durum
- Bağımlılık: P7-T05zc, P7-T05y
- Referans: §2.2, 07 API, ADR 0956
- Dosyalar: kuruluş güvenlik ayarları, SDK, çeviriler ve Chromium testi
- Kabul kriterleri: Yetkili kullanıcı yeni parola uzunluğu ayarını Genel sayfasından klavyeyle açar. Geçerli değer ve sonraki parola değişimindeki etkisi görünür. Geçerli değişiklik ETag ile kaydedilir. Eşzamanlı düzenlemede güncel değeri yeniden yükleme eylemi kullanılabilir.

### P7-T05ze — E-posta girişinde yönetim hedefini koru
- [x] Durum
- Bağımlılık: P7-T05a, P1-T17d
- Referans: §2.2, 03 §3, 07 API, ADR 0084, ADR 0959
- Dosyalar: e-posta bağlantısı sağlayıcısı, kimlik deposu, HTTP ve SDK, giriş arayüzü, PostgreSQL, Chromium ve Mailpit sınamaları
- Kabul kriterleri: E-posta istek ekranı kurulum yönetimi hedefini belirtir. Kurulum yönetiminden istenen tek kullanımlık bağlantı, tarayıcı onayı ve gereken MFA sonrasında kurulum yönetimine döner. Kuruluş girişindeki bağlantı çalışma alanına döner. Hedef, token kaydına bağlanır. Dış adres kabul edilmez. Eski bağlantılar ve e-posta işleri kuruluş girişine devam eder.

### P7-T05zf — E-posta girişinden önceki yönetim sayfasına dön
- [x] Durum
- Bağımlılık: P7-T05va, P7-T05ze
- Referans: §2.2, 03 §3, 07 API, ADR 0959, ADR 1510
- Dosyalar: e-posta bağlantısı sağlayıcısı, kimlik deposu, HTTP, SDK, giriş ve PostgreSQL testleri
- Kabul kriterleri: İstek aynı kurulumdaki kuruluş veya platform yolunu tek kullanımlık bağlantıya bağlar. Tarayıcı onayı veya gereken MFA sonunda aynı sayfa açılır. Dış adres, diğer yönetim alanı ve giriş, kurulum veya davet sayfası kabul edilmez. Eski istek, iş ve kayıtlar önceki hedefi kullanır. Sayfa ve kuruluş erişimi mevcut izinleri gerektirir.
- Doğrulama: 41 hedefli sunucu, çekirdek ve PostgreSQL testi ile 13 Chromium yönetim testi geçti. PostgreSQL ve Chromium provası kuruluş hedefini, platform MFA devamını, önceki işler ile bağlantıları ve yetkisiz kuruluş seçiminin reddini doğruladı.
- `dc333729` üretim imajıyla paketli SMTP provası geçti. Yeniden başlatma sonrası Mailpit bağlantısı ve MFA tamamlandığında ilk açılan `/admin/platform/tenants` sayfasına doğrudan dönüldü. [Önceki CI koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50251189645/job/154986822411)

### P7-T05zg — Yerel yeniden girişte ikinci doğrulama ekranını aç
- [x] Durum
- Bağımlılık: P7-T05s, P7-T05va
- Referans: §2.2, `07 §4.1`, ADR 1509, ADR 1528
- Dosyalar: yönetim giriş ekranı ve Chromium testi
- Kabul kriterleri: Parola veya geçiş anahtarı girişinden sonra MFA gerekiyorsa tarayıcı mevcut belgeyi doğrulama ekranıyla değiştirir. Önceki genel profil yeni ekranı atlatamaz. Kuruluş, yerel hedef yolu, sorgu ve sayfa işareti korunur.
- Doğrulama: Düzeltmeden önce kuruluş doğrulaması ve yenilemesi aynı belge içinde kaldı. İki Chromium regresyonu şimdi yeni belgeyi ve tam dönüş yolunu doğruluyor. 27 Chromium giriş testi ile gerçek PostgreSQL üzerinde TOTP ve kuruluş MFA politikası testleri geçti.

### P7-T06 — Alan şifreleme çekirdeği
- [x] Durum
- Bağımlılık: Faz 6
- Referans: §2.3, `03 §10` (encryption_keys)
- Dosyalar: `packages/kernel/src/security/envelope.ts`, `apps/server/src/services/submissions/sensitive.ts`, `apps/server/src/services/files/encrypted-stream.ts`, migration
- İş: DEK yönetimi, yazma/okuma yolları, izin ve audit, inbox/export/event/AI davranışları, şifreli dosya akışı, rotasyon işi.
- Kabul kriterleri: DB dökümünde sensitive değerlerin hiçbiri düz metin değil (otomatik tarama); izinsiz kullanıcı değeri hiçbir uçtan alamaz (fuzz).

### P7-T06a — Hassas yanıt şifreleme zarfı
- [x] Durum
- Bağımlılık: Faz 6 çıkış kapısı
- Referans: §2.3 ve ADR 0800
- Dosyalar: `packages/kernel/src/security/envelope.ts` ve kriptografi birim testleri
- Kabul kriterleri: Değerler kuruluş, yanıt ve anahtar sürümü kapsamında şifrelenir. Etiket değişikliği ve başka kapsamdaki açma reddedilir. Önceki master sürümüyle sarılmış veri anahtarı açılıp güncel sürümle tekrar sarılabilir.

### P7-T06b — Sürümlü kuruluş veri anahtarlarını sakla
- [x] Durum
- Bağımlılık: P7-T06a
- Referans: §2.3, 03 §10 ve ADR 0802
- Dosyalar: çekirdek veri anahtarı deposu, PostgreSQL migration ve bütünleşme testi
- Kabul kriterleri: Eşzamanlı ilk erişim aynı etkin sürümü alır. Rotasyon yeni sürümü etkinleştirir ve önceki sürüm kullanılabilir kalır. Geri alınan işlem ve farklı kuruluş sorgusu kapsamında anahtar elde edilmez.

### P7-T06c — Hassas yanıt alanlarını yayın şemasına göre ayır
- [x] Durum
- Bağımlılık: P7-T06a
- Referans: §2.3 ve ADR 0803
- Dosyalar: yanıt hassas alan projeksiyonu ve birim testleri
- Kabul kriterleri: Hassas alanlar düz metin nesnesinden çıkar. İç içe tekrarlar ve tanımsız eski değerler güvenli biçimde ayrılır. Yetkili birleştirme yanıtı özgün sırayla üretir.

### P7-T06d — Yanıtın korumalı saklama biçimini doğrula
- [x] Durum
- Bağımlılık: P7-T06b, P7-T06c
- Referans: §2.3 ve ADR 0805
- Dosyalar: yanıt değer deposu ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Hassas alanı olan yanıtın açık ve şifreli parçaları aynı veritabanı işleminde yazılabilir. Olay projeksiyonu işaret taşır. Geri alma veya kuruluş ve yanıt kimliği uyuşmazlığı hassas değeri açamaz.

### P7-T06e — Yönetim yanıt ayrıntısında hassas değerleri koru
- [x] Durum
- Bağımlılık: P7-T06d
- Referans: §2.3, 07 API ve ADR 0807
- Dosyalar: yanıt ayrıntısı ucu, sunucu bağlantısı ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Eski ve korumalı satırlar izinsiz erişimde açık değerleri döndürür. Güncel izin ve doğru kuruluş anahtarıyla hassas değerler yeniden birleşir ve denetim kaydı üretilir.

### P7-T06f — Hassas ek indirme bağlantısı için izin denetle
- [x] Durum
- Bağımlılık: P7-T06e
- Referans: §2.3, 07 API ve ADR 0810
- Dosyalar: yönetim dosya bağlantısı, yanıt ayrıntısı ve PostgreSQL bütünleşme testleri
- Kabul kriterleri: Yalnız açık alanlardan doğrulanabilen ekler temel yanıt okuma izniyle açılır. Hassas ek yetkili istekte uygulama bağlantısıyla sunulur ve denetim kaydına değer taşımadan yazılır. Yetkisiz zaman çizelgesi hassas dosya kimliği taşımaz.

### P7-T06g — Toplu yanıt sorgularında eski yayınların hassasiyetini koru
- [x] Durum
- Bağımlılık: P7-T06e
- Referans: §2.3, 07 API ve ADR 0813
- Dosyalar: gelen kutusu sorgu kataloğu, kaydedilmiş görünümler, dışa aktarma seçimi ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Anahtar yeni yayında açık olsa bile eski hassas değer sorgulanamaz veya hücreye eklenemez. Türetilmiş hassas e-posta toplu sonuçta görünmez. Genel kolon ve filtreler çalışır.

### P7-T06h — Hassas yanıtın değer düzenleyicisinde erişimi doğrula
- [x] Durum
- Bağımlılık: P7-T06e
- Referans: §2.3, 07 API ve ADR 0814
- Dosyalar: yanıt değer düzenleme uçları, ekip görevi düzenleme ve yönetim yanıt ayrıntısı
- Kabul kriterleri: Hassas alanlı yanıtın değer düzenleyicisi ve seçenekleri ek izin ister. İzin kaldırıldığında güncelleme reddedilir. Metadata düzenleme ve olağan yanıt düzenleme çalışır. Korumalı saklama satırının yazımı geçiş tamamlanana kadar güvenli biçimde reddedilir.

### P7-T06i — Yönetimde şifreli yanıtı düzenle ve yeniden şifrele
- [x] Durum
- Bağımlılık: P7-T06h
- Referans: §2.3, 07 API ve ADR 0819
- Dosyalar: yönetim değer düzenleme ucu, korumalı yazma ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Yönetim şifreli yanıtı geçerli izinle okuyup düzenler. Güncellenmiş hassas değer açık JSON'a yazılmaz. Temel metadata düzenleme şifreli zarfı korur.

### P7-T06j — Katılımcı düzenlemesinde yanıt zarfını koru
- [x] Durum
- Bağımlılık: P7-T06i
- Referans: §2.3, 07 API, ADR 0826
- Dosyalar: katılımcı düzenleme uçları, sunucunun yanıt deposu bağlantısı ve PostgreSQL testi
- Kabul kriterleri: Yalnız geçerli düzenleme kanıtı orijinal yanıtı açar. Açma olayı değersiz denetim izi üretir. Süresi bitmiş kanıt ve eski revizyon yazamaz. Hassas düzenleme aynı işlemde şifreli saklanır ve zaman çizelgesi değeri maskeler.

### P7-T06k — Düzeltme taleplerinde yalnız yayın bağlamını oku
- [x] Durum
- Bağımlılık: P7-T06i
- Referans: §2.3, 07 API, ADR 0827
- Dosyalar: katılımcı düzeltme alan seçimi, iş akışı inceleme hazırlığı ve PostgreSQL testi
- Kabul kriterleri: Yönetim ve iş akışı doğrulanmış alıcıya düzeltme isterken yalnız özgün yayındaki düzenlenebilir alanları okur. Şifreli değer veya anahtar yüklenmez. Korumalı yanıt için alan kapsamı ve ETag denetimi sürer.

### P7-T06l — İş akışı görevinde korumalı yanıt düzenlemesini tamamla
- [x] Durum
- Bağımlılık: P7-T06i
- Referans: §2.3, 07 API, ADR 0828
- Dosyalar: iş akışı görev tamamlama, yanıt düzenleme ve PostgreSQL testi
- Kabul kriterleri: Atanmış üye geçerli revizyon ve hassas okuma izniyle görevde izin verilen alanları düzenler. Yeni değer aynı işlemde şifreli saklanır. Adım girdisi ve zaman çizelgesi açık hassas değer taşımaz.

### P7-T06m — Gönderimin kanca ve olay projeksiyonunu koru
- [x] Durum
- Bağımlılık: P7-T06c
- Referans: §2.3, 06 SDK, 07 API, ADR 0829
- Dosyalar: gönderim yazıcısı, SDK kanca ve olay sözleşmesi, PostgreSQL testi
- Kabul kriterleri: Hassas alanın içeriği `submission.beforeSave` ve `submission.created` içinde görünmez. Kancanın izin verilen metadata güncellemeleri ve dosya bağlama denetimi sürer. Açık alan ve tekrar yapısı korunur.

### P7-T06n — Hassas formun tekrar makbuzunu şifrele
- [x] Durum
- Bağımlılık: P7-T06a
- Referans: §2.3, 07 API, ADR 0830
- Dosyalar: gönderim makbuzu kodlayıcısı, katılımcı gönderim ucu ve PostgreSQL testi
- Kabul kriterleri: Hassas alanı olan yayının kalıcı tekrar makbuzu açık onay metni veya adres saklamaz. Aynı katılımcı ve istek özgün makbuzu alır. Eski makbuzlar okunabilir ve farklı anahtar kapsamı zarfı açamaz.

### P7-T06o — Korumalı e-posta alanlarını gizlilik kapsamına al
- [x] Durum
- Bağımlılık: P7-T06i
- Referans: §2.3, 03 kimlik ve yanıt modeli, 07 API, ADR 0831
- Dosyalar: korumalı yanıt bağlamı, gizlilik eşlemesi, migration ve PostgreSQL testi
- Kabul kriterleri: Anahtar kapsamına bağlı e-posta özeti, iç içe hassas form alanını gizlilik isteğiyle eşler. Eşleme değer şifresini açmaz. Düzenleme dizini günceller ve anonimleştirme dizini temizler.

### P7-T06p — Korumalı yanıtları gizlilik arşivinde güvenli aç
- [x] Durum
- Bağımlılık: P7-T06e
- Referans: §2.3, 07 API, ADR 0832
- Dosyalar: gizlilik arşivi hazırlığı ve indirme, çalışma alanı kapsamı migration ve PostgreSQL testi
- Kabul kriterleri: Gizlilik arşivi yalnız etkin hassas okuma izniyle korumalı yanıtı açar. Açma, yanıt kimlikleriyle denetlenir. Sonuçta korumalı çalışma alanları saklanır ve indirme izni yeniden doğrulanır.

### P7-T06q — Yeni gönderimlerde korumalı yanıtı şifreli yaz
- [x] Durum
- Bağımlılık: P7-T06j, P7-T06k, P7-T06l, P7-T06m, P7-T06n, P7-T06o, P7-T06p
- Referans: §2.3, 03 yanıt modeli, 07 API, ADR 0833
- Dosyalar: katılımcı gönderim yazıcısı, kurulum bağlantısı, makbuz yönlendirmesi ve PostgreSQL testi
- Kabul kriterleri: Gerçek gönderim açık projeksiyonu, şifreli zarfı ve korumalı e-posta özetini tek işlemde yazar. Doğrulama, dosya bağlama, makbuz, olay ve kuruluş erişimi doğru çalışır. Korumalı formun birincil e-posta alanı açık metadata kopyası oluşturmaz.

### P7-T06r — Eski hassas yanıtı ilk değer düzenlemesinde mühürle
- [x] Durum
- Bağımlılık: P7-T06j, P7-T06l, P7-T06o
- Referans: §2.3, 07 API, ADR 0834
- Dosyalar: yönetim, katılımcı ve iş akışı düzenleme ortak yazımı, migration ve PostgreSQL testi
- Kabul kriterleri: Eski hassas yanıt güncel izin ve revizyonla düzenlenince şifrelenir. Hassas e-posta metadata kopyası kaldırılır, doğrulanmış iletişim kanalı korunur. Yalnız etiket, durum veya atama düzenleyen istek hassas değerleri açmaz.

### P7-T06s — Eski yanıt zarflarını yeni veri anahtarına taşı
- [x] Durum
- Bağımlılık: P7-T06b, P7-T06q
- Referans: §2.3 ve ADR 0835
- Dosyalar: sunucu yanıt zarfı rotasyonu ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Bir kuruluş işlemi eski sürümdeki en fazla istenen sayıda yanıtı etkin sürüme alır. Eşzamanlı düzenlemenin kilitlediği kayıt sonraki çalıştırmaya kalır. Açık değerler, geçmiş ve e-posta eşleme özeti korunur. Başarısız grup olduğu gibi kalır ve başarılı grup kimliklerle denetlenir.

### P7-T06t — Yanıt anahtarı rotasyonu işçisi
- [x] Durum
- Bağımlılık: P7-T06s
- Referans: §2.3 ve ADR 0836
- Dosyalar: sunucu rotasyon işçisi, uygulama başlangıcı ve PostgreSQL kuyruk testi
- Kabul kriterleri: Saatlik iş yalnız eski şifreli zarfı bulunan kuruluşları seçer. Her kuruluş kendi işleminde ve sınırlı gruplarda yenilenir. Bozuk zarf veya eşzamanlı düzenleme diğer kuruluşları durdurmaz. API modunda işçi başlamaz.

### P7-T06u — Kurulum komutuyla veri anahtarını yenile
- [x] Durum
- Bağımlılık: P7-T06b, P7-T06t
- Referans: §2.3 ve ADR 0837
- Dosyalar: kuruluş anahtar deposu, WrongForm CLI ve bakım dokümantasyonu
- Kabul kriterleri: Kurulum yöneticisi etkin anahtarın doğrulanmış beklenen sürümüyle yeni sürüm açar. Eşzamanlı tekrar, eski sürüm veya yanlış ana anahtar değişiklik yapmaz. Kimlik ve sürüm aynı işlemde denetlenir.

### P7-T06v — Hassas dosya içeriğinin şifreli akış biçimi
- [x] Durum
- Bağımlılık: P7-T06b
- Referans: §2.3 ve ADR 0838
- Dosyalar: `apps/server/src/services/files/encrypted-stream.ts` ve birim testleri
- Kabul kriterleri: 64 KiB parçalar sınırlı bellekle şifrelenir. Değişen, eksik, sırası bozulan veya başka dosya kapsamındaki parçalar açılmaz. Boş dosya ve parça sınırlarındaki boyutlar özgün içerikle eşleşir.

### P7-T06w — Yeni hassas ekleri şifreli sakla ve sunucudan çöz
- [x] Durum
- Bağımlılık: P7-T06f, P7-T06p, P7-T06v
- Referans: §2.3, 03 dosya modeli, 07 API ve ADR 0839
- Dosyalar: katılımcı yükleme, tarama, özel indirme, gizlilik arşivi, PostgreSQL migration ve bütünleşme testleri
- Kabul kriterleri: Hassas alanın kanonik yüklemesi şifreli depolanır ve geçici kopya temizliği doğru boyutu doğrular. Depo imzası üretilmez. İzinli indirme, tarama ve gizlilik arşivi özgün içeriği alır. Başka oturum veya eksik kuruluş izni erişemez.

### P7-T06x — Rotasyonda yanıt ve içerik revizyonlarını koru
- [x] Durum
- Bağımlılık: P7-T06s
- Referans: §2.3 ve ADR 0840
- Dosyalar: çekirdek migration, zarf rotasyonu ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Anahtar işçisi şifreli zarfı yenilediğinde yanıtın ETag ve içerik revizyonu korunur. Olağan düzenleme revizyonu ilerletir. Başka kuruluş veya eski etkin sürüm işlemi kabul edilmez.

### P7-T06y — Eski hassas yanıtı yerinde mühürle
- [x] Durum
- Bağımlılık: P7-T06r, P7-T06x
- Referans: §2.3, 03 yanıt modeli, ADR 0851
- Dosyalar: yanıt mühürleme grubu, kurulum bakım komutu, çekirdek migration, PostgreSQL testi
- Kabul kriterleri: Eski yanıt kendi yayın şemasına göre mühürlenir. Değerler, revizyonlar ve doğrulanmış alıcı korunur. Kurulum komutu sonraki grubun imlecini döndürür. Başka kuruluş değişmez, tekrar çalıştırmak güvenlidir ve başarısız grup geri alınır.

### P7-T06z — Korumalı yanıtların açık depolama durumunu incele
- [x] Durum
- Bağımlılık: P7-T06q, P7-T06y
- Referans: §2.3, 03 §10, ADR 0882
- Dosyalar: kurulum şifreleme komutu, yanıt projeksiyonu ve PostgreSQL testi
- Kabul kriterleri: Salt okunur komut seçilen kuruluşta sınır ve imleçle yanıtları inceler. Açık hassas değer taşıyan mühürsüz ve mühürlü yanıtları ayrı sayar. Yanıt değerleri raporda görünmez. Mühürleme tamamlandığında eski kayıtların sayısı sıfırlanır.

### P7-T06aa — Hassas formun kaydedilen katılımcı taslağını şifrele
- [x] Durum
- Bağımlılık: P7-T06b, P7-T06q
- Referans: §2.3, 03 yanıt modeli, 07 API, ADR 0919
- Dosyalar: katılımcı taslak yazma ve okuma yolları, şifreleme zarfı, migration ve PostgreSQL testi
- Kabul kriterleri: Hassas alanı olan yayının yeni taslak değerleri PostgreSQL'de yalnız bir şifreli zarf olarak bulunur. Doğru katılımcı kimlik kanıtıyla mevcut formu sürdürür. Farklı oturuma veya sürüme kopyalanan zarf açılmaz. Var olan taslak okunabilir ve ilk kayıtta şifreli biçime geçer.

### P7-T06ab — Hassas gönderimin PostgreSQL dökümünü denetle
- [x] Durum
- Bağımlılık: P7-T06q, P7-T06z, P7-T06aa
- Referans: §2.3 ve ADR 0833
- Dosyalar: katılımcı gönderimi ve PostgreSQL düz metin dökümü kabul testi
- Kabul kriterleri: Hassas e-posta içeren gerçek gönderim ve normal makbuz teslimi tamamlanır. Kaydedilen yanıt ve olayın dökümde yer aldığı doğrulanır. Hassas alanın işaretli değeri dökümde açık biçimde bulunmaz.

### P7-T06ac — Doğrulanmış hassas iletişim değerini katılımcı oturumunda şifrele
- [x] Durum
- Bağımlılık: P7-T06q, P7-T06aa
- Referans: §2.3, 03 kimlik modeli, ADR 0926
- Dosyalar: katılımcı doğrulama ve oturum erişimi, yetkili yanıt düzenleme, şifreleme zarfı ve PostgreSQL testi
- Kabul kriterleri: Hassas iletişim alanı doğrulanabilir ve geçerli katılımcı kanıtıyla kullanılabilir. PostgreSQL oturum kaydında değer açık bulunmaz. Yanıt düzenleyicisinin yetki denetimi sürer. Başka oturum, kanal veya kuruluş aynı zarfı açamaz.

### P7-T06ad — Hassas doğrulanmış alıcıya iş akışı ve düzeltme bildirimini gönder
- [x] Durum
- Bağımlılık: P7-T06ac, P7-T06k
- Referans: §2.3, Faz 6 ve ADR 0926
- Dosyalar: doğrulanmış alıcının arka plan teslimi ve PostgreSQL testi
- Kabul kriterleri: Yetkili iş akışı veya düzeltme isteği doğrulanmış hassas adrese teslim edilir. Adres yönetim yanıtına, iş kuyruğu girdisine veya denetim kaydına açık yazılmaz.

### P7-T06ada — Şifreli doğrulanmış alıcıya düzeltme bağlantısını ulaştır
- [x] Durum
- Bağımlılık: P7-T06ac, P7-T06k
- Referans: §2.3, Faz 6 P6-T04e, 07 API, ADR 0926
- Dosyalar: düzeltme hazırlığı ve teslimi, ziyaretçi düzenleme kanıtı, doğrulanmış alıcı ve PostgreSQL testi
- Kabul kriterleri: Yönetim ve iş akışı, doğrulanmış alıcı varlığını kaynak değeri açmadan tanır. Teslim işçisi yalnız aynı yanıtın kuruluş, yayın ve oturum kapsamındaki e-postayı açar ve yanıt kimlik özetiyle doğrular. Geçerli düzeltme bağlantısı açılır. Adres API, kuyruk ve denetim kayıtlarında görünmez.

### P7-T06adb — Şifreli doğrulanmış alıcıya iş akışı durumunu bildir
- [x] Durum
- Bağımlılık: P7-T06ada
- Referans: §2.3, Faz 6 P6-T11, ADR 0926
- Dosyalar: iş akışı durum teslimi ve PostgreSQL testi
- Kabul kriterleri: Sürümü ve güncel ayarı bildirimleri açan etkin akış, güncel yanıt durumunu gönderim sırasında doğrulanan şifreli alıcıya iletir. Yanıt veya doğrulama özeti uyuşmazsa teslim yapılmaz. Düzeltme ve durum olayları adres taşımaz.

### P7-T06ae — Hassas yanıt erişimini ve depolamayı çıkışta yeniden doğrula
- [x] Durum
- Bağımlılık: P7-T06aa, P7-T06ab, P7-T06ac, P7-T06ad
- Referans: §2.3, 03 §10, 07 API, ADR 0926
- Dosyalar: gerçek PostgreSQL yanıt yetki matrisi ve mevcut düz metin dökümü sınamaları
- Kabul kriterleri: Aynı kuruluşta normal okuma ve düzenleme izinleri korunan değeri açmaz. Hassas yetki eklenince yalnız ilgili çalışma alanı erişir. Katılımcı düzenleme kanıtı yalnız bağlı yanıtı açar. Yetkisiz ve maskeli yanıtlar, denetim ve iş akışı kayıtları hassas örnek değeri taşımaz. PostgreSQL dökümü yeni yanıtı, taslağı ve doğrulanmış alıcıyı açık olarak içermez.

### P7-T07 — Yerel anahtar yönetimi
- [x] Durum
- Bağımlılık: P7-T06
- Referans: §2.3, ADR 0952
- Dosyalar: `plugins/kms-local/*`, yanıt anahtarı hizmeti ve kuruluş anahtar sınaması
- İş: Yerel KEK ile veri anahtarlarını sar, aç ve etkin anahtarı yönetimden denetle.
- Kabul kriterleri: Standart kurulum yeni ve önceki yerel zarfları açar. Açılamayan anahtar ve bozuk zarf güvenli hata durumuna dönüşür. Anahtar sınaması kuru çalışır ve sonucu kuruluş denetimine yazar.
- Sağlayıcı, zarf uyumluluğu ve PostgreSQL anahtar sınamasında 10 test geçti.

### P7-T07a — Yanıt anahtarı koruyucusunu eşzamansız sağlayıcıya hazırla
- [x] Durum
- Bağımlılık: P7-T06
- Referans: §2.3, 03 §10, ADR 0931
- Dosyalar: yanıt anahtar deposu sözleşmesi, yerel uyumluluk ve PostgreSQL testi
- Kabul kriterleri: Anahtar sarma ve açma aynı kuruluş işleminin kapsamı ile çağrılır. Yerel anahtar referansları ve önceki yanıtlar korunur. Başarısız sağlayıcı veriyi açmaz. Başarısız rotasyon etkin anahtarı değiştirmez.

### P7-T07b — Türetilmiş anahtar için yerel KMS eklentisini paketle
- [x] Durum
- Bağımlılık: P7-T07a
- Referans: §2.3, ADR 0933
- Dosyalar: `plugins/kms-local/*`, çalışma alanı kilidi ve sağlayıcı sınaması
- Kabul kriterleri: Yerel sağlayıcı SDK üzerinden kaydolur. Yalnız çağrıya çözümlenen 32 baytlık KEK ile sürümlü AES-256-GCM zarfı oluşturur. Farklı anahtar, başvuru veya değiştirilmiş zarf açılmaz. Anahtar kimliği ve içeriği hata yanıtında görünmez. Var olan kurulum anahtarı yönlendirmesi aynı kalır.

### P7-T07c — KMS sağlayıcısı kapsamını karara bağla
- [x] Durum
- Bağımlılık: P7-T07a, P7-T07b
- Referans: §2.3, ADR 0952
- Dosyalar: faz tasarımı ve dağıtım kılavuzu
- Kabul kriterleri: Kurulum sahibi yerel sağlayıcıyla devam edilmesini seçti. Yerel anahtar koruması ve mevcut zarf uyumluluğu dağıtım kılavuzunda açıklanır.

### P7-T07d — Yerel KMS sağlayıcısını varsayılan Docker dağıtımına ekle
- [x] Durum
- Bağımlılık: P7-T07b
- Referans: §2.3, ADR 0933, ADR 0953
- Dosyalar: dağıtım bağımlılıkları, kurulum kilidi, çekirdek eklenti listesi ve paket sınamaları
- Kabul kriterleri: Standart üretim paketi `kms-local` eklentisini getirir. Temiz kurulum `kms-local` eklentisini ek izin olmadan kaydeder. Eski anahtar biçimiyle şifrelenmiş yanıtlar açılmaya devam eder.

### P7-T07e — Yerel KMS sağlayıcısını mevcut yanıt anahtarı biçiminde kullan
- [x] Durum
- Bağımlılık: P7-T07a, P7-T07d
- Referans: §2.3, 03 §10, ADR 0931, ADR 0933, ADR 0957
- Dosyalar: yerel KMS uyumluluğu, çekirdek yanıt anahtarı halkası, sunucu bağlama ve sınamalar
- Kabul kriterleri: Yalnız doğrulanan hazır çekirdek `kms-local` sağlayıcısı sarma ve açma için çağrılır. Sağlayıcıyla oluşturulan `master:vN` zarfını önceki anahtar halkası açar. Sağlayıcı önceki zarfı açar. Yanlış kuruluş, yanlış sürüm ve değiştirilmiş zarf reddedilir. CLI ve önceki uygulama sürümü aynı kayıtları okuyabilir.

### P7-T07f — Kuruluşun etkin yanıt anahtarına erişimi denetle
- [x] Durum
- Bağımlılık: P7-T06, P7-T07e
- Referans: §2.3, 07 API, ADR 0960
- Dosyalar: yanıt anahtar deposu, kuruluş denetim ucu, birim ve PostgreSQL sınamaları
- Kabul kriterleri: Kuruluş yöneticisi geçerli oturumla yalnız kendi etkin veri anahtarını sınar. Henüz anahtar yoksa oluşturulmaz. Açılan geçici anahtar temizlenir. Yanıt ve denetim kaydı yalnız durum ve başarılıysa sürüm taşır. Bozuk zarf veya ulaşılamayan sağlayıcı yönetim yüzeyini durdurmadan bildirilir.

### P7-T07g — Anahtar sınamasını kuruluş ayarlarında göster
- [x] Durum
- Bağımlılık: P7-T07f
- Referans: §2.3, 07 API, ADR 0961
- Dosyalar: kuruluş ayarları, SDK, i18n, Chromium ve Docker dağıtım sınaması
- Kabul kriterleri: Yetkili kullanıcı Genel ayarlarda anahtar sınamasını klavyeyle başlatır. Hazır, henüz oluşturulmamış ve açılamayan durumlar anlaşılabilir metinle gösterilir. İstek sürerken tekrar çağrı ve eski sonuç görünmez. Sonuç etkin kuruluşa aittir.

### P7-T07h — İlk yerel yanıt anahtarını kuruluş ayarlarından hazırla
- [x] Durum
- Bağımlılık: P7-T07, P7-T07f, P7-T07g, P7-T13ao
- Referans: §2.3, `07 §4.1`, ADR 0960, ADR 1012 ve ADR 1098
- Dosyalar: yerel yanıt anahtarı deposu, kuruluş API ve SDK'sı, ayarlar ve PostgreSQL/Chromium sınamaları
- Kabul kriterleri: Yalnız yetkili kuruluş yöneticisi ilk anahtarı birincilde oluşturabilir. Eşzamanlı tekrar aynı sürümü verir ve tek denetim kaydı yazar. Okuma sınaması anahtar oluşturmaz. Bozuk mevcut zarf yerinde kalır.
- İki PostgreSQL sınaması ve genel doğrulamada 2.903 test geçti.

### P7-T08 — Audit hash zinciri ve yerel JSONL doğrulaması
- [x] Durum
- Bağımlılık: Faz 6
- Referans: §2.4, ADR 0801
- İş: zincir, doğrulama ucu ve zamanlanmış iş, JSONL dışa aktarımı ve çevrimdışı CLI doğrulayıcı.
- Kabul kriterleri: DB'de bir audit satırı elle değiştirildiğinde doğrulama tam o `seq`'i raporlar.

### P7-T08a — Denetim kayıtlarının kuruluş zincirini sakla
- [x] Durum
- Bağımlılık: Faz 6 çıkış kapısı
- Referans: §2.4, 03 §10 ve ADR 0796
- Dosyalar: çekirdek migration, PostgreSQL denetim zinciri bütünleşme testi
- Kabul kriterleri: Eski kayıtlar için zincir oluşturulur. Eşzamanlı, yeniden teslim edilmiş ve geri alınmış yazımlar zincirde fazladan halka üretmez. Her kuruluş yalnız kendi zincirini okuyabilir. Doğrulayıcı değiştirilen veya eksik satırın ilk sıra numarasını bulur.

### P7-T08b — Kuruluş zincirinin bütünlüğünü doğrula
- [x] Durum
- Bağımlılık: P7-T08a
- Referans: §2.4, 07 §4.2 ve ADR 0797
- Dosyalar: denetim API, SDK, yönetim denetim sayfası ve kapsam testi
- Kabul kriterleri: Denetim okuma izni olan etkin kuruluş, isteğe bağlı dahil sıra aralığıyla ilk bozuk sırayı bulur. Yönetim ekranı sonucu etkin kuruluşa bağlar. Oturumsuz ve izinsiz erişim reddedilir.

### P7-T08c — Denetim zincirini JSONL dosyasıyla taşı
- [x] Durum
- Bağımlılık: P7-T08a, P7-T08b
- Referans: §2.4 ve ADR 0798
- Dosyalar: kurulum CLI, denetim kanıtı şeması ve bütünleşme testi
- Kabul kriterleri: Kurulum yöneticisi seçilen kuruluşun zincirini JSONL olarak dışa aktarır. Çevrimdışı komut geçerli dosyayı doğrular ve değişen, eksik, sırasız veya farklı kapsamdaki ilk kaydı bildirir. Kurulum bağlantısı çevrimdışı komut için gerekmez.

### P7-T08d — Denetim zincirini geceleri doğrula
- [x] Durum
- Bağımlılık: P7-T08a, P7-T08b
- Referans: §2.4 ve ADR 0799
- Dosyalar: işçi zamanlaması, son doğrulama tablosu ve platform İşler sayfası
- Kabul kriterleri: Gece işçisi platform ve kuruluş zincirlerini doğrular. Sonuç zamanı, kapsam ve varsa ilk bozuk sıra saklanır. Tekrar ve geciken iş güncel sonucu korur. Sorun platform yöneticisine görünür.

### P7-T08e — Denetim teslimi kapsamı
- [x] Durum
- Bağımlılık: P7-T08c, P7-T08d
- Referans: §2.4 ve ADR 0801
- Karar: Kurulum sahibi yerel denetim ve JSONL doğrulamasını seçti.

### P7-T09 — Legal hold ve retention genişlemesi
- [x] Durum
- Bağımlılık: P7-T08
- Referans: §2.5
- Dosyalar: `apps/server/src/services/legal-hold/*`, retention ve GDPR servislerinde kontroller, migration
- İş: hold CRUD, tüm silme yollarında denetim, minimum saklama süreleri.
- Kabul kriterleri: Hold altındaki submission retention, GDPR erase ve elle silmeden korunur (üç test).

### P7-T09a — Kuruluş saklama kilidini ve bırakma kaydını sakla
- [x] Durum
- Bağımlılık: P7-T08a
- Referans: §2.5, 03 §9.1 ve §10, ADR 0900
- Dosyalar: çekirdek migration, Drizzle şeması ve PostgreSQL testi
- Kabul kriterleri: Kilit, aynı kuruluşta var olan form veya gönderiyi tanımlar. Aynı hedefte tek açık kayıt olur. Bırakma zamanı ve aktörü bir kez kaydedilebilir. Kuruluş dışı erişim ve kayıt silme uygulama rolüne kapalıdır.

### P7-T09b — Saklama kilidinde elle kaldırmayı engelle
- [x] Durum
- Bağımlılık: P7-T09a
- Referans: §2.5, 07 API, ADR 0903
- Dosyalar: form ve gönderi kaldırma uçları, saklama kilidi sorgusu ve PostgreSQL testi
- Kabul kriterleri: Açık form kilidi formu ve gönderilerini korur. Açık gönderi kilidi kendisini ve ait olduğu formun kaldırılmasını engeller. Yetki ve revizyon doğrulandıktan sonra ret audit'e yazılır. Bırakılmış veya başka hedefteki kilit engel olmaz.

### P7-T09c — Saklama kilidinde otomatik gönderi temizliğini beklet
- [x] Durum
- Bağımlılık: P7-T09a
- Referans: §2.5, 03 §9.1, ADR 0904
- Dosyalar: gönderi saklama işçisi, saklama kilidi sorgusu, PostgreSQL testi
- Kabul kriterleri: Açık form veya gönderi kilidi yeni anonimleştirmeyi ve silmeyi bekletir. Temizlik başladıktan sonra gelen kilit sonraki özel dosyayı ve veritabanı kaydını korur. Ret denetlenir. Kilit bırakılınca bekleyen iş aynı yerden devam eder.

### P7-T09d — Saklama kilidinde kişisel veri silme isteğini beklet
- [x] Durum
- Bağımlılık: P7-T09a
- Referans: §2.5, 07 API, ADR 0905
- Dosyalar: GDPR onay ucu, işçi, saklama kilidi sorgusu ve PostgreSQL testi
- Kabul kriterleri: İncelenen isteğin herhangi bir hedefi açık kilitliyse onay tamamlanmaz ve ret denetlenir. Kuyruğa alındıktan sonra gelen kilit işçinin anonimleştirme ve özel dosya işlerini başlatmasını veya sürdürmesini engeller. Bırakma sonrası güncel onayla devam edilir.

### P7-T09e — Kuruluş saklama kilidini yönetim API'sinden aç ve bırak
- [x] Durum
- Bağımlılık: P7-T09b, P7-T09c, P7-T09d
- Referans: §2.5, 07 API, ADR 0907
- Dosyalar: saklama kilidi yönetim uçları, VLD şemaları, PostgreSQL testi
- Kabul kriterleri: GDPR yönetim oturumu kilitleri sayfalar, yerel hedefe gerekçeli kilit açar ve güncel ETag ile bırakır. Tekrar aynı hedefte ikinci açık kayıt oluşturmaz. Geçmiş ve bırakma kaydı korunur. Gerekçe yalnız tek kaydın yetkili ayrıntısında döner.

### P7-T09f — Gizlilik ayarlarında kuruluş saklama kilidini yönet
- [x] Durum
- Bağımlılık: P7-T09e
- Referans: §2.5, 07 API, ADR 0907
- Dosyalar: SDK saklama kilidi istemcisi, yönetim gizlilik ayarları, TR/EN metinler ve tarayıcı testi
- Kabul kriterleri: Yöneticiler açık veya bırakılmış kilitleri görür, form veya yanıt kimliğiyle gerekçe yazar ve ayrıntıdan güncel ETag ile kilidi bırakır. Form araması mevcut form okuma iznini kullanır. Gerekçe yalnız ayrıntı açıldığında yüklenir.

### P7-T09g — Kuruluş asgari yanıt saklama süresini uygula
- [x] Durum
- Bağımlılık: P7-T09d, P7-T09f
- Referans: §2.5, ADR 0924
- Kabul kriterleri: Otomatik işlem yayımdaki süreyle kuruluş süresinin uzun olanını bekler. Kurulum üst sınırı yeni kuralları doğrular. Etkin kilit ve başlatılmış işlemlerin tutarlılığı korunur.

### P7-T09ga — Otomatik saklama işinde kuruluş tabanını uygula
- [x] Durum
- Bağımlılık: P7-T09d, P7-T09f
- Referans: §2.5, 03 veri modeli, ADR 0924
- Dosyalar: kuruluş saklama tabanı migration ve Drizzle modeli, otomatik yanıt saklama işçisi ve PostgreSQL testleri
- Kabul kriterleri: Henüz başlamamış işlem form ve kuruluş sürelerinden uzun olanını bekler. Kuruluşlar ayrı davranır. Taban düşse bile form süresinden önce işlem başlamaz ve devam eden işlem özgün süreyi korur.

### P7-T09gb — Yeni yayın kurallarında kurulum saklama üst sınırını doğrula
- [x] Durum
- Bağımlılık: P7-T09f
- Referans: §2.5, 02 yapılandırma, 07 API, ADR 0924
- Dosyalar: kurulum yapılandırması, taslak denetimi ve yayın işlemi ile PostgreSQL testi
- Kabul kriterleri: Üst sınırı aşan yeni kural taslak denetiminde görünür ve yayımlanamaz. Sınır içinde yayımlanan eski kural, kurulum sınırı düşürülünce otomatik olarak daha erken uygulanmaz.

### P7-T09gc — Kuruluş saklama tabanını genel ayarlarda yönet
- [x] Durum
- Bağımlılık: P7-T09ga, P7-T09gb
- Referans: §2.5, 03 veri modeli, 07 API, ADR 0924
- Dosyalar: kuruluş ayarı rotası, SDK, genel ayarlar kartı ve PostgreSQL/Chromium testleri
- Kabul kriterleri: Kuruluş yöneticisi geçerli ETag ile sınır içinde pozitif gün sayısı kaydeder veya ayarı kapatır. Eşzamanlı düzenleme mevcut değeri korur. Denetim kaydı önceki ve yeni sayıyı taşır. Mobil ekranda ayar, gün sınırı ve kayıt durumu okunabilir.

### P7-T10 — Tenant script'leri
- [x] Durum
- Bağımlılık: Faz 6
- Referans: §2.6, `01 §9`, `03 §4` (tenant_scripts)
- Dosyalar: `packages/script-sandbox/*`, `apps/runtime/src/sandbox-loader.ts`, `apps/admin/src/pages/settings/scripts/*`, engine ve workflow entegrasyonu
- İş: sandbox (sunucu + tarayıcı), dört tür, editör ve test koşucusu, `script_lock`, limitler.
- Kabul kriterleri: Sonsuz döngü 50 ms'de kesilir; `Date.now()` çağrısı hata verir; aynı script sunucu ve tarayıcıda aynı sonucu verir (izomorfik test genişletmesi).

### P7-T10a — Sunucu ve tarayıcı için sınırlı QuickJS-WASM çalıştırıcısı
- [x] Durum
- Bağımlılık: Faz 6 çıkış kapısı
- Referans: §2.6, 01 §9, ADR 0885
- Dosyalar: `packages/script-sandbox` ve Node/Chromium testleri
- Kabul kriterleri: Aynı modül iki ortamda aynı JSON çıktısını verir. Sonsuz döngü CPU sınırında kesilir. Konuk tarih, rastgele sayı, dinamik kod ve I/O API'sine erişemez. Her çağrı yeni bellek ve çalışma zamanı kullanır.

### P7-T10a1 — Ana süreçte dinamik kod sınırını lint ile denetle

- [x] Durum
- Bağımlılık: P7-T10a
- Referans: §2.6, `02 §11`, ADR 0885, ADR 1635, ASVS 1.3.2
- Dosyalar: ortak ESLint yapılandırması, lint önbelleği girdileri, lint senaryoları ve ASVS kanıtı
- Kabul kriterleri: Ortak lint denetimi ana süreçte doğrudan `eval`, `Function`, metin alan zamanlayıcılar ve Node VM modülünün doğrudan yüklenmesini reddeder. Normal zamanlayıcılar ile QuickJS konuk çalıştırıcısı geçer. Node ve Chromium konuk çalıştırıcı senaryoları doğrulanır.
- Ortak ESLint yapılandırması değiştiğinde paket lint denetimleri yeniden çalışır.
- Doğrulama: Lint, QuickJS ve ASVS listesi için 32 hedefli test geçti. 73 paket lint denetimi önbelleksiz çalıştı ve geçti.

### P7-T10a2 — QuickJS değerlendirmesinden sonra konuk kaynaklarının bırakıldığını doğrula

- [x] Durum
- Bağımlılık: P7-T10a
- Referans: §2.6, §2.9, ADR 0885, ADR 1636, ASVS 1.4.3
- Dosyalar: QuickJS kaynak yaşam döngüsü testi ve ASVS kanıtı
- Kabul kriterleri: QuickJS hata ayıklama sürümüyle çalışan üretim adaptörünün açtığı tüm çalışma zamanları ve bağlamlar başarılı sonuç, geçersiz modül, konuk hatası, geçersiz sonuç ve kesilen değerlendirme sonrasında kapanır. Kesintiden sonra sonraki komut dosyası çalışır.
- Doğrulama: Beş yaşam döngüsü senaryosu geçti. Node ve Chromium betik testleri, Chromium PDF iptali, Poppler ve ASVS envanteri dahil 34 hedefli test geçti.

### P7-T10b — Betik kimliğini, değişmez sürümü ve yayın kilidini sakla
- [x] Durum
- Bağımlılık: P7-T10a
- Referans: §2.6, 03 §4 ve §9.1, ADR 0888
- Dosyalar: çekirdek migration, Drizzle şeması ve PostgreSQL testi
- Kabul kriterleri: Betik adı tür ve kuruluş içinde tekildir. Kaynak sürümleri kuruluş içinde değişmezdir ve SHA-256 özeti doğrulanır. Çapraz kuruluş sürüm bağlantısı reddedilir. Eski form yayınları boş betik kilidi alır.

### P7-T10c — Kuruluş yönetiminde betik taslaklarını sürümle
- [x] Durum
- Bağımlılık: P7-T10b
- Referans: §2.6, 07 API, ADR 0891
- Dosyalar: betik taslak API şemaları, kuruluş yönetim yolları ve PostgreSQL testi
- Kabul kriterleri: Yönetici taslağı oluşturur, sürüm geçmişini sayfalar ve seçili kaynağı açar. Eşzamanlı düzenlemede yalnız güncel ETag yazabilir. Kaynak baytları yalnız yetkili sürüm ve ayrıntı yanıtlarında görünür. Kuruluş dışı erişim ve kuruluş yönetimi olmayan oturum reddedilir.

### P7-T10d — Kuruluş betik editörü ve sürüm geçmişi
- [x] Durum
- Bağımlılık: P7-T10c
- Referans: §2.6, 07 API, ADR 0893
- Dosyalar: SDK, kuruluş betik sayfası, Codeshine, i18n ve Chromium testleri
- Kabul kriterleri: Yönetici telefonda ve masaüstünde yeni betik oluşturur, sözdizimi vurgulu taslağı düzenler ve eski kaynağı açar. Eşzamanlı düzenleme hatası yerel metni korur. Sürüm seçimi taslağa yazmaz.

### P7-T10d1 — Kaydedilmemiş betik metnini gezinmede koru

- [x] Durum
- Bağımlılık: P7-T10d
- Referans: §2.6, ADR 0893, ADR 1614
- Dosyalar: yönetim yönlendiricisi, betik düzenleyicisi ve Chromium testleri
- Kabul kriterleri: Betik taslağına giriş, başka betiğe geçiş ve taslaktan ayrılma belge gezinmesidir. Kaydedilmemiş kaynak varken yönetim bağlantısı ve tarayıcı geçmişi önce onay gösterir. İptal metni korur. Kaydedilmiş taslaktan uyarısız ayrılınır.
- Doğrulama: Düzeltme öncesi paketlenmiş yönetim arayüzünde “Tüm betikler” bağlantısı uyarı göstermeden taslaktan çıktı. Üretim ve Vite kiplerinde Chromium liste bağlantısı, yönetim menüsü ve Geri eyleminde iptal edilebilir tarayıcı onayı gösterdi. İptalde yerel metin korundu, kayıtlı sürümler değişmedi. Taslak kaydedildikten sonra uyarısız çıkış ve kaydedilmemiş değişiklikle onaylı ayrılma geçti. Mobil betik düzenleme ve sürüm geçmişi senaryosu da geçti.

### P7-T10e — Betik editöründe geçici test girdisini çalıştır
- [x] Durum
- Bağımlılık: P7-T10a, P7-T10d
- Referans: §2.6, 07 API, ADR 0894
- Dosyalar: betik deneme HTTP ucu, SDK, editör test diyaloğu, PostgreSQL ve Chromium testleri
- Kabul kriterleri: Yönetici düzenlediği kaynağı el ile verdiği JSON ve arayüz diliyle dener. Sonuç veya sabit hata gösterilir. Çalıştırma kaynak sürümü yaratmaz ve girdiyi saklamaz. Kuruluş dışı oturum ve istek sınırını aşan kullanım çalıştırılmaz.

### P7-T10f — Doğrulanan değişmez betik sürümünü etkinleştir
- [x] Durum
- Bağımlılık: P7-T10a, P7-T10b, P7-T10c
- Referans: §2.6, 03 §4, 07 API, ADR 0896
- Dosyalar: QuickJS kaynak denetimi, etkin sürüm migration'ı, kuruluş betik HTTP ucu ve PostgreSQL testi
- Kabul kriterleri: Yönetici güncel ETag ile tek bir değişmez sürümü etkinleştirir. Kaynak yalıtılmış ortamda varsayılan fonksiyon içermelidir. Taslak eklemek etkin sürümü ilerletmez. Başka betiğe veya kuruluşa ait veya bulunamayan sürüm etkinleştirilemez. Etkin sürüm değişikliği denetlenir.

### P7-T10g — Editörde etkin ve taslak betik sürümlerini yönet
- [x] Durum
- Bağımlılık: P7-T10d, P7-T10f
- Referans: §2.6, 07 API, ADR 0898
- Dosyalar: betik editörü, SDK, i18n ve Chromium testleri
- Kabul kriterleri: Yönetici etkin sürümü son taslaktan ayırır. Son kaydı veya geçmişteki sürümü açık onayla etkinleştirir. Etkinleştirme düzenlenen metne dokunmaz. Aynı işlem güncel ETag ve erişilebilir diyalog kullanır.

### P7-T10h — Betik adaptörünü eşzamanlı motor çağrılarına hazırla
- [x] Durum
- Bağımlılık: P7-T10a, P7-T10f
- Referans: §2.6, ADR 0899
- Dosyalar: betik çalıştırıcısının hazır değerlendirme giriş noktası, Node ve Chromium testleri
- Kabul kriterleri: WASM yüklemesi tamamlandıktan sonra çağrı eşzamanlı JSON sonucu verir. Aynı adaptör art arda çağrılarda konuk durumu paylaşmaz. Mevcut eşzamansız deneme ve kaynak kontrolü aynı sınırları kullanır.

### P7-T10i — Hazır betiği ifade motorunun fonksiyonuna dönüştür
- [x] Durum
- Bağımlılık: P7-T10h
- Referans: §2.6, 05 ifade dili, ADR 0902
- Dosyalar: betik ve ifade bağdaştırıcısı, Node ve Chromium testleri
- Kabul kriterleri: `tenant.<ad>(...)` fonksiyonu WFX argüman dizisini ve dili QuickJS'e verir. Sonuç JSON ifade değeridir. Geçersiz sonuç ya da zaman aşımı sabit tanısal kodla döner. Konuk çalışması motorun adım bütçesini de kullanır.

### P7-T10j — Sunucu gönderiminde yayımlanmış betik sürümünü çöz
- [x] Durum
- Bağımlılık: P7-T10i
- Referans: §2.6, 03 §5, 07 API, ADR 0906
- Dosyalar: sürüm kilidi çözümleyici, gönderim doğrulaması, onay yanıtı ve PostgreSQL testi
- Kabul kriterleri: Yayımlanmış formun kilidi aynı kuruluş, fonksiyon adı, betik kimliği, sürüm ve kaynak özetini doğrular. Gönderim ve onay aynı betik sürümünü kullanır. Etkin sürüm değişse bile eski yayın sonuçları korunur. Boş kilitli yayınların akışı çalışır ve eksik kaynak açık hata verir.

### P7-T10k — Tarayıcıda açık form oturumunun sabit betiklerini çalıştır
- [x] Durum
- Bağımlılık: P7-T10j
- Referans: §2.6, 01 mimari, 07 API, ADR 0908
- Dosyalar: form oturumu başlangıcı ve devamı, SDK, runtime WASM, PostgreSQL ve Chromium testleri
- Kabul kriterleri: Kaynak yalnız geçerli form oturumunun JSON yanıtındaki sabit fonksiyonları kapsar. Eski belge, başka kuruluş ve taslak betik kaynağı görünmez. Klasik form WASM indirmeden açılır. Bağlı form aynı WFX sonucunu tarayıcıda alır.

### P7-T10l — Betikli açık form belgesinde WebAssembly izni
- [x] Durum
- Bağımlılık: P7-T10j
- Referans: §2.6, 01 mimari, ADR 0909
- Dosyalar: yayımlanmış form belge yanıtı, HTTP güvenlik başlığı, PostgreSQL ve Chromium doğrulaması
- Kabul kriterleri: Uygun yayımlanmış formun HTML politikası WebAssembly derlemeye izin verir. Betiksiz ve olağan yönetim belgeleri bu izni almaz. Yayın sürümü değiştiğinde form yeniden açılır.

### P7-T10m — Yanıtın sabit betiklerini PDF üretiminde kullan
- [x] Durum
- Bağımlılık: P7-T10j
- Referans: §2.6, Faz 4 §2.1, ADR 0910
- Dosyalar: PDF yanıt modeli, tasarlanmış belge ve kaplama, belge testi
- Kabul kriterleri: Hesaplanan alan ve şablon aynı yayın sürümüne bağlanır. Kaynak veya çalışma hatası geçersiz PDF üretmez. Betiksiz belgeler mevcut akışı sürdürür.

### P7-T10n — Yanıt düzenleme ve seçenek isteklerinde sabit betik kullan
- [x] Durum
- Bağımlılık: P7-T10j, P7-T10k
- Referans: §2.6, 07 API, ADR 0911
- Dosyalar: katılımcı düzenleme sayfası ve API, seçenek çözümü, SDK ve Chromium/PostgreSQL testleri
- Kabul kriterleri: Yalnız geçerli düzenleme bağlantısı sabit fonksiyon kaynağını açar. Düzenleme motoru ve seçenek istekleri aynı yayın kilidini kullanır. Betik hatası yanlış sonuç kaydetmez.

### P7-T10o — Taslak denetiminde kuruluşun etkin fonksiyonlarını tanı
- [x] Durum
- Bağımlılık: P7-T10f, P7-T10i
- Referans: §2.6, 07 API, ADR 0912
- Dosyalar: kuruluş betik künyesi, taslak denetimi ve PostgreSQL testi
- Kabul kriterleri: Taslak denetimi aynı kuruluşun etkin fonksiyonunun imzasını kabul eder. Taslak ve başka kuruluş fonksiyonu hata verir. Denetim kaynak metnini açmaz ve yalnız kullanılan adları yayın işlemi için ayırır.

### P7-T10p — Betikli formun yetkili yönetim belgelerinde WebAssembly
- [x] Durum
- Bağımlılık: P7-T10l, P7-T10n, P7-T10o
- Referans: §2.6, 01 mimari, ADR 0914
- Kabul kriterleri: Yetkili kullanıcı yalnız ilgili form veya yanıtın kullanılan fonksiyonlarını çalıştırır. Kaynak ilk HTML'de yer almaz. Yetkisiz ve betiksiz belgeler mevcut güvenlik politikasında kalır.

### P7-T10pa — Yönetim taslak önizlemesi için belge ve kaynak kapsamını doğrula
- [x] Durum
- Bağımlılık: P7-T10l, P7-T10o
- Referans: §2.6, 01 mimari, 07 API, ADR 0914
- Dosyalar: yetkili taslak fonksiyon ucu, önizleme belge politikası ve PostgreSQL testi
- Kabul kriterleri: Tarayıcı oturumu ilgili taslağı düzenleyebiliyorsa özel belge için dar CSP izni alır. Yalnız kaydedilen taslağın kullandığı etkin kaynaklar aynı kökenli JSON ucunda ve revizyonuyla döner. İlk HTML, betiksiz form, başka kuruluş, API anahtarı ve okuyucu kaynak vermez.

### P7-T10pb — Kaydedilen formu tam sayfa yönetim önizlemesinde çalıştır
- [x] Durum
- Bağımlılık: P7-T10pa
- Referans: §2.6, 01 mimari, ADR 0914
- Dosyalar: yönetim önizleme sayfası, SDK istemcisi, editör önizleme bağlantısı ve Chromium testi
- Kabul kriterleri: Editör kaydedilen taslağı tam sayfada etkileşimli açar. Betikli form yetkili belgede WFX sonucunu hesaplar. Betiksiz form WebAssembly modülü yüklemez. Bekleyen düzenleme varken geçiş engellenir ve önizleme gerçek gönderi oluşturmaz.

### P7-T10pc — Yanıt düzenleyicisinin belge ve kaynak kapsamını doğrula
- [x] Durum
- Bağımlılık: P7-T10pb, P7-T10n
- Referans: §2.6, 07 API, ADR 0914
- Dosyalar: yanıt betik ucu, düzenleme yetkisi, belge politikası ve PostgreSQL testi
- Kabul kriterleri: Yalnız aynı kuruluş ve çalışma alanındaki okunabilir ve düzenlenebilir yanıtın özel belgesi WebAssembly izni alır. Korunan yanıtta hassas okuma yetkisi de gerekir. HTML kaynak veya yanıt değeri taşımaz. Ayrı JSON isteği yalnız yanıtın sabit yayınına ait fonksiyonları alır.

### P7-T10pd — Sabit fonksiyonları tam sayfa yanıt düzenleyicisinde çalıştır
- [x] Durum
- Bağımlılık: P7-T10pc
- Referans: §2.6, 01 mimari, ADR 0914
- Dosyalar: yanıt düzenleyici bağlantısı, yönetim çalışma sayfası, SDK istemcisi ve Chromium testi
- Kabul kriterleri: Betikli yanıtta düzenleme aynı sabit sürümü tarayıcı ve sunucuda kullanır. Betiksiz yanıtlar mevcut düzenleme akışında kalır. Yeni yayın veya etkin betik değişikliği eski yanıtı etkilemez.

### P7-T10q — Yayın sırasında kullanılan kuruluş fonksiyonlarını sabitle
- [x] Durum
- Bağımlılık: P7-T10j, P7-T10k, P7-T10m, P7-T10n, P7-T10pd
- Referans: §2.6, 03 §5, 07 API, ADR 0888 ve ADR 0912
- Dosyalar: form yayın işlemi ve PostgreSQL testi
- Kabul kriterleri: Yalnız kaydedilen taslağın kullandığı etkin fonksiyonların kimlik, sürüm ve kaynak özeti yayınla aynı işlemde `script_lock` alanına yazılır. Kullanılmayan veya başka kuruluşa ait betikler kilide girmez. Yeni etkin sürüm eski yayını değiştirmez. Yayın makbuzu ve olay kaynak kodu taşımaz.

### P7-T10r — Kuruluş alan doğrulayıcısını eşzamanlı motora bağla
- [x] Durum
- Bağımlılık: P7-T10i, P7-T10q
- Referans: §2.6, ADR 0929
- Dosyalar: betik doğrulayıcı bağdaştırıcısı, Node ve Chromium testleri
- Kabul kriterleri: `tenant/<ad>` alan doğrulayıcısı JSON değer ve parametrelerle eşzamanlı çalışır. `true` alanı kabul eder, `false` sabit doğrulama reddi verir. Geçersiz sonuç ya da hata, alan değeri ve betik çıktısı taşımayan çalışma hatası verir.

### P7-T10s — Yayın kilidinde fonksiyon ve doğrulayıcı türünü ayır
- [x] Durum
- Bağımlılık: P7-T10q, P7-T10r
- Referans: §2.6, 03 §9.1, ADR 0930
- Dosyalar: yayımlanmış betik kilidi çözümleyicisi ve PostgreSQL testi
- Kabul kriterleri: Aynı adın fonksiyon ve doğrulayıcısı kendi kilitli sürümünden okunur. Yanlış tür, kuruluş, sürüm veya özet kaynak vermez. Eski fonksiyon kilitleri aynı kalır.

### P7-T10t — Yanıtı kilitli kuruluş doğrulayıcısıyla denetle
- [x] Durum
- Bağımlılık: P7-T10s
- Referans: §2.6, 07 API, ADR 0929 ve ADR 0930
- Dosyalar: sunucu gönderim ve düzenleme motoru, sabit katkı yükleyicisi ve PostgreSQL testi
- Kabul kriterleri: Sunucu yeni ve düzenlenen yanıtı özgün yayındaki kuruluş doğrulayıcısıyla denetler. Etkin sürüm değişse bile eski yayın aynı sonucu alır. Uygun olmayan değer kaydedilmez. Katkı yoksa ya da çalışmazsa yanıt değeri veya kaynak hata çıktısına girmez.

### P7-T10u — Katılımcı tarayıcısında sabit kuruluş doğrulayıcısını çalıştır
- [x] Durum
- Bağımlılık: P7-T10k, P7-T10n, P7-T10t
- Referans: §2.6, 07 API, ADR 0909, ADR 0929 ve ADR 0930
- Dosyalar: katılımcı oturum ve düzenleme JSON'u, SDK, runtime kaydı ve Chromium testleri
- Kabul kriterleri: Yalnız yetkili form oturumunun veya düzenleme bağlantısının özgün yayındaki sabit doğrulayıcıları taşınır. Tarayıcı sonucu sunucuyla aynıdır. İlk HTML kaynak taşımaz. Betiksiz form veya başka kuruluşa ait kaynak için WASM izni açılmaz.

### P7-T10v — Yönetim önizlemesinde kuruluş doğrulayıcısını çalıştır
- [x] Durum
- Bağımlılık: P7-T10pd, P7-T10u
- Referans: §2.6, 07 API, ADR 0914, ADR 0929 ve ADR 0930
- Dosyalar: yetkili önizleme ve düzenleme kaynak uçları, yönetim runtime kaydı ve Chromium testleri
- Kabul kriterleri: Kaydedilmiş taslak ve özgün yayın kendi seçilmiş doğrulayıcı sürümünü kullanır. Kaynağa yalnız ilgili form veya yanıtın düzenleme yetkilisi ulaşır. İlk HTML ve betiksiz sayfa kaynak taşımaz.

### P7-T10w — Yayın sırasında kullanılan kuruluş doğrulayıcılarını sabitle
- [x] Durum
- Bağımlılık: P7-T10v
- Referans: §2.6, 03 §9.1, 07 API, ADR 0929 ve ADR 0930
- Dosyalar: taslak denetimi, yayın işlemi ve PostgreSQL testi
- Kabul kriterleri: Yalnız taslak alanlarının kullandığı etkin kuruluş doğrulayıcıları yayınla aynı işlemde kilitlenir. Etkin olmayan, başka kuruluşa ait veya kurulu eklentiyle çakışan kimlik denetimi geçmez. Yeni sürüm eski yayını değiştirmez. Yayın makbuzu ve denetim olayı kaynak taşımaz.

### P7-T10x — Form düzenleyicisinde kuruluş doğrulayıcısını seç
- [x] Durum
- Bağımlılık: P7-T10w
- Referans: §2.6, 06 UI, 07 API, ADR 0929
- Dosyalar: yetkili taslak kataloğu, doğrulama kuralı düzenleyicisi ve Chromium testi
- Kabul kriterleri: Form düzenleyicisi yalnız seçili kuruluşun etkin doğrulayıcılarını seçebilir. Parametreler ve çevrilebilir kural mesajı kaydedilebilir. Katalog JSON'u kaynak içermez. Önizleme seçilen doğrulayıcıyı çalıştırır.

### P7-T10y — Yanıt dışa aktarımında sabit satır dönüştürücüsünü çalıştır
- [x] Durum
- Bağımlılık: P7-T10f, P3-T10c2c1
- Referans: §2.6, Faz 3 §2.9, ADR 0943
- Dosyalar: tek seferlik dışa aktarım API'si, işçi ve PostgreSQL testi
- Kabul kriterleri: Yalnız aynı kuruluşun etkin dışa aktarım betiği seçilir. Sonraki etkinleştirme sıradaki işi değiştirmez. Dönüştürücü yalnız hazırlanan sütun ve hücreleri görür. Yapısız, sınırı aşan veya hatalı çıktı özel dosya yayımlamaz.

### P7-T10z — Dışa aktarım ekranında satır dönüştürücüsünü seç
- [x] Durum
- Bağımlılık: P7-T10y
- Referans: §2.6, Faz 3 §2.9, 07 API, ADR 0943
- Dosyalar: dışa aktarım kataloğu, yönetim diyaloğu ve Chromium testi
- Kabul kriterleri: Yetkili kullanıcı yalnız kuruluşunun etkin dışa aktarım betiğini seçebilir. Seçim isteğe bağlıdır. Betik kaynağı yayımlanmaz. Seçilen betik kullanımdan kalkarsa kullanıcı yeni seçim yapar. Hatalı dönüşüm dışa aktarım geçmişinde anlaşılır biçimde görünür.

### P7-T10za — İş akışı koşulunda sabit kuruluş betiğini çalıştır
- [x] Durum
- Bağımlılık: P7-T10f, Faz 6 çıkış kapısı
- Referans: §2.6, Faz 6 iş akışı, 03 iş akışı modeli, ADR 0947
- Dosyalar: iş akışı yayını, koşul çalışma ortamı, migration ve PostgreSQL testi
- Kabul kriterleri: Koşul yalnız aynı kuruluşun etkin koşul betiğini seçebilir. Yayın anahtarı kaynak taşımaz ve sıradaki çalışma sürüm değişikliğinden etkilenmez. Sonuç boolean olmalıdır. Hata, koşulu başarıyla geçmiş gibi ilerletmez.

### P7-T11 — Partition geçişi
- [x] Durum
- Bağımlılık: Faz 6
- Referans: §2.7, `03 §12`
- Dosyalar: `packages/kernel/migrations/*partition*`, `apps/server/src/jobs/partitions.ts`
- İş: çevrimiçi geçiş aracı, FK'lerin kaldırılması ve tutarlılık işi, gelecek partition'ları oluşturan iş.
- Kabul kriterleri: 10M submission'lı test DB'sinde geçiş sırasında yazma kesintisi < 2 sn.

### P7-T11a — Bölümleme öncesi salt okunur tablo envanteri al
- [x] Durum
- Bağımlılık: Faz 6 çıkış kapısı
- Referans: §2.7, 03 §12, ADR 0867
- Dosyalar: kurulum komutu, katalog sorgusu ve PostgreSQL testi
- Kabul kriterleri: Beş tablonun gerçek zaman sütunu, mevcut bölüm durumu, gelen FK ve tekil indeksleri okunur. Zaman anahtarı içermeyen indeksler görünür. İşlem veritabanına yazmaz.

### P7-T11b — Gelecek UTC aylarının bölümlerini hazırla
- [x] Durum
- Bağımlılık: P7-T11a
- Referans: §2.7, 03 §12, ADR 0922
- Dosyalar: bölüm bakım işi, worker başlangıcı ve PostgreSQL testi
- Kabul kriterleri: Yalnız desteklenen, zaten bölümlenmiş tabloda mevcut ve üç sonraki UTC ayı tamamlanır. Sıradan tablolar kalır. Yeniden çalıştırma ve eşzamanlı iş aynı aralığı tekrar oluşturmaz. Yeni bölümlere doğrudan uygulama rolüyle erişilemez. Kilitli veya beklenmeyen bölüm düzeni mevcut tabloyu değiştirmez.

### P7-T11c — Yanıt olayının bölümden bağımsız kimliğini hazırla
- [x] Durum
- Bağımlılık: P7-T11a
- Referans: §2.7, 03 §12, ADR 0923
- Dosyalar: çekirdek migration, Drizzle modeli, kurulum bakım komutu ve PostgreSQL testi
- Kabul kriterleri: Yanıt olayı kimliği kuruluş ve zaman bilgisiyle yine tekil kalır. Canlı ekleme ve kaldırma aynı işlemde kimlik dizinini günceller. Eski kayıtlar kesilebilir ve tekrar çalışabilir küçük gruplarla hazırlanır. Uygulama rolü dizini doğrudan yazamaz.

### P7-T11d — Yanıt olaylarını bölümlenmiş gölge tabloda hazırla
- [x] Durum
- Bağımlılık: P7-T11b, P7-T11c
- Referans: §2.7, 03 §12, ADR 0925
- Dosyalar: kurulum bölüm hazırlama komutları, çekirdek ilerleme kaydı ve PostgreSQL testi
- Kabul kriterleri: Etkin tablo normal şekilde okunur ve yazılır. Ekleme, güncelleme ve kaldırma gölgeye aynı işlemde yansır. Eski kayıtlar kalıcı imleçten güvenle kopyalanabilir. İzinsiz uygulama rolü gölge tabloya erişemez.

### P7-T11da — Yanıt olayı gölgesini ve canlı yansıtmayı kur
- [x] Durum
- Bağımlılık: P7-T11b, P7-T11c
- Referans: §2.7, 03 §12, ADR 0925
- Dosyalar: çekirdek ilerleme kaydı, gölge hazırlama komutu ve gerçek PostgreSQL testi
- Kabul kriterleri: İşletmeci hazırlığı bir kez kurar. Yeni ve değişen olaylar gölgeye aynı işlemde yazılır. Geri alınan işlem iki tabloda da kalmaz. Eski olaylar ilk hazırlıkta etkin tabloda kalır. Uygulama rolü gölgeyi doğrudan okuyamaz.

### P7-T11db — Eski yanıt olaylarını kalıcı imleçten kopyala
- [x] Durum
- Bağımlılık: P7-T11da
- Referans: §2.7, 03 §12, ADR 0925
- Dosyalar: bölüm kopyalama komutu ve PostgreSQL testi
- Kabul kriterleri: Her komut 1–500 olayı kopyalar. Satırlar ve kuruluş anahtarları ile imleç aynı transaction içinde ilerler. Kilit zaman aşımında imleç ilerlemez. Canlı güncelleme ve silme sonuçları korunur. Tamamlanmış tarama yeniden satır işlemez.

### P7-T11dc — Yanıt olaylarının gölge kopyasını doğrula
- [x] Durum
- Bağımlılık: P7-T11db
- Referans: §2.7, 03 §12, ADR 0925
- Dosyalar: salt okunur kurulum doğrulama komutu ve PostgreSQL testi
- Kabul kriterleri: Tek veritabanı görünümünde kaynak ve gölge satırları, olay kimlikleri ve varsayılan bölüm karşılaştırılır. Kopyalama tamamlanmadan veya fark varken hazır sonucu çıkmaz. Canlı yazımlar durmaz ve sonuç olay verisi içermez.

### P7-T11dd — Gölge olay tablosunun yanıt başvurusunu doğrula
- [x] Durum
- Bağımlılık: P7-T11dc
- Referans: §2.7, 03 §12, ADR 0927
- Dosyalar: kurulum doğrulama komutu ve PostgreSQL testi
- Kabul kriterleri: Yabancı anahtar ekleme ve var olan satırların denetimi iki ayrı işlemde tamamlanır. Kuruluş dışı yanıt ilişkisi reddedilir. Geçici kilit tekrar çalıştırılabilir. Etkin tablo ve yazma yolu korunur.

### P7-T11de — Yanıt olaylarını bölümlü tabloya atomik geçir
- [x] Durum
- Bağımlılık: P7-T11dd
- Referans: §2.7, 03 §12, ADR 0928
- Dosyalar: kurulum kesim komutu, ters yansıtma ve PostgreSQL testi
- Kabul kriterleri: Doğrulanmış gölge kısa kilitle etkin tablo adını alır. Kuruluş ayrımı ve olay kimliği korunur. Uygulama eski tabloyu doğrudan okuyamaz. Yeni yazımlar ve yetkili kaldırmalar eski kopyaya da yansır. Kilit veya uyumsuzlukta iki tablo olduğu gibi kalır.

### P7-T11df — Büyük veritabanında olay geçişinin yazım süresini ölç
- [x] Durum
- Bağımlılık: P7-T11de
- Referans: §2.7, 03 §12, ADR 0928
- Dosyalar: ayrı PostgreSQL ölçek sınaması
- Kabul kriterleri: 10 milyon sentetik yanıt içeren geçici veritabanında olay geçişi olağan uygulama yazımları sürerken tamamlanır. Kesim sırasında yazım gecikmesi 2 saniyenin altında kalır. Bekleyen ve yeni olayların iki kopyada tutarlı olduğu doğrulanır.

Geliştirme PostgreSQL'i ve CLI derlemesi hazırken sınama `WRONGFORM_DATABASE_TESTS=1 WRONGFORM_PARTITION_SCALE=1 pnpm exec vitest run --project node --maxWorkers=1 packages/postgres/src/partition-event-scale.integration.test.ts` ile çalışır. Kendi geçici veritabanına yanıt ekler ve sınama sonunda o veritabanını kaldırır.

### P7-T11f — Outbox olayının küresel kimliğini hazırla
- [x] Durum
- Bağımlılık: P7-T11a
- Referans: §2.7, 03 §12, ADR 0932
- Dosyalar: çekirdek kimlik migration'ı, Drizzle modeli ve PostgreSQL testi
- Kabul kriterleri: Kuruluş ve platform olayları aynı kimlik alanını kullanır. Ekleme, kimlik veya zaman değişikliği ve satırın kaldırılması dizine işlemsel yansır. Teslim durumu güncellemesi kimlik kaydını değiştirmez. Uygulama rolü dizini okuyup yazamaz.

### P7-T11fa — Var olan outbox kimliklerini küçük gruplarla hazırla
- [x] Durum
- Bağımlılık: P7-T11f
- Referans: §2.7, 03 §12, ADR 0932
- Dosyalar: outbox bakım komutu ve PostgreSQL testi
- Kabul kriterleri: Platform ve kuruluş olayları aynı sıralı taramada yer alır. Komut bir kısa işlemde sınırlı sayıda satırı işler. Aynı çalıştırma ek satır üretmez. Çakışan kimlik reddedilir. Eşzamanlı yazma, kaldırma ve teslim değişiklikleri kayıp veya eski kimlik kaydı bırakmaz.

### P7-T11fb — Outbox olaylarını özel bölümlü tabloda hazırla
- [x] Durum
- Bağımlılık: P7-T11fa, P7-T11b
- Referans: §2.7, 03 §12, ADR 0934
- Dosyalar: gölge tablo hazırlığı, yansıtma migration'ı ve PostgreSQL testi
- Kabul kriterleri: Tarihsel UTC ayları, gelecek aylar ve geçici varsayılan bölüm hazırlanır. Canlı olay ekleme, teslim işareti ve kaldırma aynı işlemde gölgeye yansır. Platform olayları korunur. Hazırlık tekrar edilebilir ve uygulama rolü gölgeye erişemez.

### P7-T11fc — Outbox geçmişini küçük işlemlerle kopyala ve doğrula
- [x] Durum
- Bağımlılık: P7-T11fb
- Referans: §2.7, 03 §12, ADR 0934
- Dosyalar: kopyalama ve doğrulama komutları, PostgreSQL testi
- Kabul kriterleri: Kopya kalıcı imleçten devam eder. Satır, teslim durumu, kimlik veya varsayılan bölüm farklıysa geçişe hazır sayılmaz. Tanılama yalnız sayıları döndürür.

### P7-T11fd — Outbox'ı doğrulanmış bölümlere geçir
- [x] Durum
- Bağımlılık: P7-T11fc
- Referans: §2.7, 03 §12, ADR 0934
- Dosyalar: kısa kesim işlemi, gönderici ve PostgreSQL testi
- Kabul kriterleri: Geçiş tek işlemde tamamlanır veya etkin tablo aynı kalır. Dağıtıcı bekleyen olayı normal şekilde işler. Küresel olay kimliği tüm aylarda tekildir. Önceki kopya özel kalır ve yeni yazımları aynı işlemde alır.

### P7-T11g — Denetim kaydının bölümden bağımsız kimliğini hazırla
- [x] Durum
- Bağımlılık: P7-T11a, P7-T08
- Referans: §2.4, §2.7, 03 §12, ADR 0935
- Dosyalar: çekirdek kimlik migration'ı, Drizzle modeli ve PostgreSQL testi
- Kabul kriterleri: Denetim kimliği, varsa kaynak olay ve kuruluş sırası tüm aylar için tekildir. Platform sırası aynı NULL kapsamındadır. Denetim kaydı, kimlik ve zincir aynı işlemde tamamlanır. Uygulama rolü özel kimlik tablosuna erişemez.

### P7-T11ga — Eski denetim kimliklerini küçük gruplarla hazırla
- [x] Durum
- Bağımlılık: P7-T11g
- Referans: §2.4, §2.7, 03 §12, ADR 0935
- Dosyalar: denetim kimliği bakım komutu ve PostgreSQL testi
- Kabul kriterleri: Kimlikler sınırlı işlemlerle kayıt sırasından bağımsız doldurulur. Platform kayıtları ve kaynak olayı olmayan satırlar korunur. Yeniden çalıştırma, denetim ve zincir kaydı eklemez. Çakışan kuruluş, sıra, zaman veya kaynak olayı işlemi geri alır.

### P7-T11gb — Denetim kayıtları için özel aylık kopyayı hazırla
- [x] Durum
- Bağımlılık: P7-T11ga, P7-T11b
- Referans: §2.4, §2.7, 03 §12, ADR 0935
- Dosyalar: denetim gölge tablosu hazırlığı, yansıtma migration'ı ve PostgreSQL testi
- Kabul kriterleri: Yalnız etkin denetim tablosu zincir satırı üretir. Yeni denetim kaydı aynı işlemde gölgeye yansır. Eski kayıtlar için aylar hazırlanır. Gölgeye uygulama erişemez. İkinci hazırlık aynı durumu döndürür.

### P7-T11gc — Eski denetim kayıtlarını kopyala ve zinciri doğrula
- [x] Durum
- Bağımlılık: P7-T11gb
- Referans: §2.4, §2.7, 03 §12, ADR 0938
- Dosyalar: denetim kopyalama ve doğrulama komutları ile PostgreSQL testi
- Kabul kriterleri: Kopyalama küçük işlemlerle kalıcı imleçten ilerler. Platform ve kuruluş kayıtlarının zincirleri değişmez. Doğrulama tutarlı görünümde kopyayı, kimlikleri, zincir özetlerini ve varsayılan bölümü karşılaştırır. Çıktıda yalnız durum ve sayılar bulunur.

### P7-T11gd — Denetim yazımını bölümden bağımsız tekilliğe hazırla
- [x] Durum
- Bağımlılık: P7-T11g
- Referans: §2.4, §2.7, 03 §12, ADR 0941
- Dosyalar: çekirdek denetim yazımı, migration ve PostgreSQL testi
- Kabul kriterleri: Eski tekil kısıt varken ve kaynak olay tekilliğini özel dizin sağlarken aynı olay yalnız bir kez yazılır. Diğer yazma hataları işlemden döner. Uygulama mevcut kuruluş bağlamıyla yazmayı sürdürür.

### P7-T11ge — Doğrulanan aylık denetim bölümlerini etkinleştir
- [x] Durum
- Bağımlılık: P7-T11gc, P7-T11gd
- Referans: §2.4, §2.7, 03 §12, ADR 0944
- Dosyalar: denetim geçiş yordamı, aylık bakım ve PostgreSQL testi
- Kabul kriterleri: Tek işlemde kısa kilitle geçilir. Kilit veya doğrulama sorunu etkin tabloyu değiştirmez. Kuruluş ve platform zincirleri ile JSONL kanıtı geçişten sonra geçerlidir. Eski özel tablo yazımları aynı işlemde alır. Aylık alt tablolar değiştirilemez.

### P7-T11h — Yanıtın bölümden bağımsız kimliğini hazırla
- [x] Durum
- Bağımlılık: P7-T11a, P7-T06
- Referans: §2.7, 03 §12, ADR 0936
- Dosyalar: çekirdek kimlik migration'ı, Drizzle modeli ve PostgreSQL testi
- Kabul kriterleri: Yanıt kimliği, kuruluş başvurusu, form numarası ve varsa düzenleme ve takip özetleri tüm aylar için tekildir. Ekleme, ilgili anahtar güncellemeleri ve kaldırma özel dizine işlemsel yansır. İçerik ve teslim bilgisi kimlik tablosuna yazılmaz. Uygulama özel tabloya erişemez.

### P7-T11ha — Geçmiş yanıt kimliklerini küçük gruplarla hazırla
- [x] Durum
- Bağımlılık: P7-T11h
- Referans: §2.7, 03 §12, ADR 0936
- Dosyalar: yanıt kimliği bakım komutu ve PostgreSQL testi
- Kabul kriterleri: İçerik ve dosya okunmadan başvuru, form numarası ve özetler sınırlı işlemlerle doldurulur. Aynı işlem yeniden çalışabilir. Eşzamanlı anahtar değişikliği ve çakışma tutarsız dizin bırakmaz.

### P7-T11hb — Yanıtları özel aylık kopyaya yansıt
- [x] Durum
- Bağımlılık: P7-T11ha, P7-T11b
- Referans: §2.7, 03 §12, ADR 0939
- Dosyalar: yanıt gölge tablosu hazırlığı, yansıtma migration'ı ve PostgreSQL testi
- Kabul kriterleri: Yeni yanıt, değer ve bölüm zamanı değişiklikleri ile kaldırmalar aynı işlemde gölgeye yansır. Gölgeye uygulama erişemez. Arama indeksleri ve giden yabancı anahtarlar korunur. İkinci hazırlık aynı durumu döndürür.

### P7-T11hc — Eski yanıtları küçük gruplarla kopyala ve doğrula
- [x] Durum
- Bağımlılık: P7-T11hb
- Referans: §2.3, §2.7, 03 §12, ADR 0939
- Dosyalar: yanıt kopyalama ve doğrulama komutları ile PostgreSQL testi
- Kabul kriterleri: Yanıt değerleri ve şifreli zarflar kalıcı imleçten veritabanı içinde kopyalanır. Eşzamanlı yazım eski kopya bırakmaz. Salt okunur doğrulama yanıtı, özel kimliği ve varsayılan bölümü karşılaştırır. Çıktı içerik veya kimlik özeti içermez.

### P7-T11hd — Yanıta gelen başvuruları özel kimlik dizininde doğrula
- [x] Durum
- Bağımlılık: P7-T11hc
- Referans: §2.7, 03 §12, ADR 0945
- Dosyalar: yanıt başvurusu bakım komutu ile PostgreSQL testi
- Kabul kriterleri: Beş gelen başvuru ve varsa önceki yanıt olayı tablosu ile ayrılmış varsayılan bölümü kimlik dizinine ayrı ayrı doğrulanır. Mevcut silme kuralı ve kuruluş kapsamı korunur. Başarısız doğrulama tekrar edilebilir. Etkin tablonun mevcut kısıtları korunur.

### P7-T11he — Doğrulanan aylık yanıt bölümlerini etkinleştir
- [x] Durum
- Bağımlılık: P7-T11hd
- Referans: §2.3, §2.5, §2.7, 03 §12, ADR 0949
- Dosyalar: yanıt geçiş yordamı, komut ve PostgreSQL testi
- Kabul kriterleri: Geçiş kısa işlemde yapılır ve beklenmeyen ilişki veya kilit varsa etkin tablo değişmez. Yeni tablo revizyon, hassas kayıt ve anonimleştirme kurallarını korur. Yanıt ay değiştirdiğinde kimliği ve bağlı işlemleri korunur. Önceki tabloya uygulama erişemez, canlı değişiklikler aynı işlemde yansır.

### P7-T11hf — Yanıt kopyasını küçük işlemlerle sonuna kadar sürdür
- [x] Durum
- Bağımlılık: P7-T11hc
- Referans: §2.7, 03 §12, ADR 0939
- Dosyalar: yanıt kopyalama komutu ve PostgreSQL testi
- Kabul kriterleri: Operatör tüm taramayı tek komutla başlatabilir. Her grup kendi işleminde aynı sınır ve kalıcı imleçle tamamlanır. Yeniden çağırma kalan gruplardan devam eder. Tek grup varsayılanı korunur.

### P7-T11hg — On milyon kayıtla gerçek yanıt geçişini ölç
- [x] Durum
- Bağımlılık: P7-T11he, P7-T11hf, P7-T11hh
- Referans: §2.7, 03 §12, ADR 0949, ADR 0958
- Dosyalar: isteğe bağlı PostgreSQL ölçek provası
- Kabul kriterleri: 10 milyon sentetik yanıtın bulunduğu veritabanında canlı yanıt ve olay yazımı sürer. En uzun yazım aralığı iki saniyenin altında kalır. Etkin yanıt, önceki kopya ve özel dizin aynı kayıt sayısını taşır.

Geliştirme PostgreSQL'i ve CLI derlemesi hazırken prova `WRONGFORM_DATABASE_TESTS=1 WRONGFORM_PARTITION_SCALE=1 pnpm exec vitest run --project node --maxWorkers=1 packages/postgres/src/partition-submission-scale.integration.test.ts` ile çalışır. Kendi geçici veritabanına yalnız sentetik kayıtlar yazar.

8 Aralık 2026 provasında 10.000.000 geçmiş yanıt ve 31.509 eşzamanlı yazım doğrulandı. En uzun başarılı yazım aralığı 107 ms oldu. Etkin tablo, önceki tablo ve kimlik dizini 10.031.509 kayıtla eşleşti. Her yeni yazımın olay kaydı korundu.

### P7-T11hh — Canlı yazımla çakışan yanıt tablo geçişini yeniden dene
- [x] Durum
- Bağımlılık: P7-T11hf
- Referans: §2.7, 03 §12, ADR 0949, ADR 0958
- Dosyalar: yanıt geçiş CLI işlemi, birim ve PostgreSQL sınamaları
- Kabul kriterleri: Doğrulama bir kez çalışır. Son adım PostgreSQL `55P03` döndürürse işlem geri alınır. Komut kilit tutmadan kısa aralıklarla, en fazla sekiz kez dener. Kalıcı kilit belirgin bir hata verir ve aktif tabloyu korur. Diğer hatalar doğrudan döner.

### P7-T11i — Webhook teslimatının bölümden bağımsız kimliğini hazırla
- [x] Durum
- Bağımlılık: P7-T11a
- Referans: §2.7, 03 §12, ADR 0937
- Dosyalar: çekirdek kimlik migration'ı, Drizzle modeli ve PostgreSQL testi
- Kabul kriterleri: Teslimat kimliği ve kuruluş başvurusu tüm aylar için tekildir. Aynı uç ve olayın tek özgün teslimatı olur. Yetkili tekrar teslimatları ayrı kimlik alır. Durum veya deneme sayısı güncellemesi dizine yazmaz. Uygulama özel tabloya erişemez.

### P7-T11ia — Geçmiş webhook teslimat kimliklerini hazırla
- [x] Durum
- Bağımlılık: P7-T11i
- Referans: §2.7, 03 §12, ADR 0937
- Dosyalar: webhook kimliği bakım komutu ve PostgreSQL testi
- Kabul kriterleri: Özgün ve tekrar teslimatlar sınırlı işlemlerle hazırlanır. Eşzamanlı kimlik değişikliği ve çakışma tutarsız dizin bırakmaz. Çıktı istek veya hedef bilgisi içermez.

### P7-T11ib — Webhook teslimatlarını özel aylık kopyaya yansıt
- [x] Durum
- Bağımlılık: P7-T11ia, P7-T11b
- Referans: §2.7, 03 §12, ADR 0940
- Dosyalar: webhook gölge tablosu hazırlığı, yansıtma migration'ı ve PostgreSQL testi
- Kabul kriterleri: Teslimat, yeniden teslimat, deneme durumu güncellemesi ve kaldırma aynı işlemde gölgeye yansır. Teslimat tarama indeksleri ve uç başvurusu korunur. Uygulama gölgeye erişemez. Hazırlık tekrar edilebilir.

### P7-T11ic — Geçmiş webhook teslimatlarını kopyala ve doğrula
- [x] Durum
- Bağımlılık: P7-T11ib
- Referans: §2.7, 03 §12, ADR 0940
- Dosyalar: webhook geçmiş kopyalama ve doğrulama komutları ile PostgreSQL testi
- Kabul kriterleri: Kopya ve imleç aynı küçük işlemde ilerler. Güncel deneme durumu ve istek baytları korunur. Salt okunur doğrulama satırları, özel dizini ve varsayılan bölümü sayar. Çıktıda istek veya hedef bilgisi bulunmaz.

### P7-T11id — Özgün webhook teslimatını bölümden bağımsız planla
- [x] Durum
- Bağımlılık: P7-T11i
- Referans: §2.7, 03 §12, ADR 0942
- Dosyalar: webhook planlayıcı, migration ve PostgreSQL testi
- Kabul kriterleri: Aynı uca aynı olayın özgün teslimatı yalnız bir kez yazılır. Eski indeks veya özel dizin tekilliği yeterlidir. Ayrı uçlar planlanmaya devam eder. Başka yazma hataları geri döner.

### P7-T11ie — Webhook başvurularını özel teslimat dizininde doğrula
- [x] Durum
- Bağımlılık: P7-T11ic
- Referans: §2.7, 03 §12, ADR 0946
- Dosyalar: webhook başvurusu bakım komutu ile PostgreSQL testi
- Kabul kriterleri: Denemeler ve yeniden teslimatın kaynak kimliği aynı kuruluşa ait teslimat dizinine başvurur. Her kısıt ayrı hazırlanır ve doğrulanır. Mevcut kısıtlar kesime kadar sürer ve uygulama dizine doğrudan erişemez.

### P7-T11if — Doğrulanan aylık webhook bölümlerini etkinleştir
- [x] Durum
- Bağımlılık: P7-T11ic, P7-T11id, P7-T11ie
- Referans: §2.7, 03 §12, ADR 0948
- Dosyalar: webhook geçiş yordamı, komut ve PostgreSQL testi
- Kabul kriterleri: Kilit veya doğrulama sorunu tabloyu değiştirmez. Özgün teslimat ve tekrarın tekilliği ile deneme ilişkisi korunur. Ay değiştiren teslimat kimliği silinmez. Önceki tablo ve sütun izinleri özel kalır, her canlı değişiklik aynı işlemde yansır.

### P7-T12 — Read replica
- [x] Durum
- Bağımlılık: P7-T11
- Referans: §2.7
- Dosyalar: `packages/kernel/src/db/pools.ts`, sorgu yönlendirme işaretleri
- İş: `db.read` havuzu, uç bazında yönlendirme, gecikme denetimi ve geri düşme.
- Kabul kriterleri: Replica kapatıldığında uçlar hatasız birincile düşer.

Fiziksel PostgreSQL replikasıyla güncel yanıt okuması ve gecikmede birincile dönüş doğrulandı. Ulaşılamayan replika ayarıyla Docker kurulumunda yönetim girişi ve yanıt kutusu çalıştı. Analitik uçları Faz 8'de geldiğinde bu havuzu kullanır.

### P7-T12a — İsteğe bağlı salt okunur replika havuzu
- [x] Durum
- Bağımlılık: P7-T11
- Referans: §2.7, Faz 1 §2.2, ADR 0962
- Dosyalar: çekirdek havuz ve yapılandırma, PostgreSQL sürücüsü, birim ve PostgreSQL sınamaları
- Kabul kriterleri: Doğrudan `wrongform_app` rolüyle yalnız aynı küme ve veritabanındaki fiziksel replika kullanılabilir. Tenant kapsamı salt okunur transaction boyunca geçerlidir. Gecikme, erişim veya bağlantı sorunu olduğunda çağıran birincile dönebilir. Eşit WAL konumundaki boşta replika kullanılabilir. Sorgu hataları gizlenmez.

Fiziksel replika provası `bash deploy/smoke-read-replica.sh` ile iki geçici PostgreSQL örneği kurar ve sıra bekleyen WAL'ın birincile dönüşü tetiklediğini sınar.

### P7-T12b — Yanıt listeleri ve `data.ask` için güncel replika anlık görüntüsü
- [x] Durum
- Bağımlılık: P7-T12a
- Referans: §2.7, 07 API, ADR 0963
- Dosyalar: çekirdek replika havuzu, yanıt listesi, `data.ask`, birim ve PostgreSQL sınamaları
- Kabul kriterleri: Kimlik, yetki ve çalışma alanı birincilde denetlenir. Salt okunur anlık görüntü gerekli WAL uygulanmadan açılmaz. Replika hazır değilse sorgu birincilde tamamlanır. Yanıt ayrıntısı birincili kullanır.

### P7-T12c — Compose kurulumunda replika bağlantısını geçir
- [x] Durum
- Bağımlılık: P7-T12a
- Referans: §2.7, Faz 1 §2.2, ADR 0962
- Dosyalar: Docker Compose ve dağıtım sınaması
- Kabul kriterleri: İsteğe bağlı `WRONGFORM_DATABASE_READ_URL` uygulama sürecine ulaşır. Replika kapalıyken kurulum hazır olur ve yanıt kutusu birincilden çalışır. Ayar verilmediğinde varsayılan kurulum birincili kullanır.

### P7-T12d — Yanıt dışa aktarımını güncel replikadan hazırla
- [x] Durum
- Bağımlılık: P7-T12b
- Referans: §2.7, Faz 3 §2.9, ADR 0963
- Dosyalar: yanıt dışa aktarma hazırlama ve PostgreSQL sınaması
- Kabul kriterleri: İzin, iş kaydı, anonimleştirme kontrolü ve yayın birincilde sürer. Replika kesilirse önceki geçici çıktı atılır ve birincilde yeni çıktı hazırlanır. İlerleme gerilemez. Kökeni ne olursa olsun özel depoya yalnız tamamlanmış bir çıktı yazılır.

### P7-T13 — Tenant'a özel veritabanı
- [x] Durum
- Bağımlılık: P7-T12
- Referans: §2.7
- Dosyalar: `packages/kernel/src/db/routing.ts`, `apps/server/src/cli/tenant-move.ts`
- İş: hedef yönlendirme, çoklu hedef migration, hedef başına dağıtıcı, taşıma aracı.
- Kabul kriterleri: Özel DB'deki tenant ile paylaşılan DB'deki tenant aynı kurulumda tam E2E paketini geçer.
- Paketlenmiş kurulumda iki yerleşimde de editör, masaüstü ve mobil başvuru, imzalı webhook, e-posta, gelen kutusu ve XLSX indirme doğrulandı. Her yerleşimde iki yanıt işlendi.

### P7-T13a — Kuruluşun veritabanı hedefini birincilde sakla
- [x] Durum
- Bağımlılık: P7-T12
- Referans: §2.7, 03 §9.1, ADR 0964
- Dosyalar: çekirdek migration, Drizzle şeması, PostgreSQL yükseltme ve izin sınaması
- Kabul kriterleri: Eski ve yeni kuruluşlar `shared` ile başlar. Bir özel hedef bir kuruluşa ayrılır. Kuruluş veritabanı rolü kendi hedefini değiştiremez. Var olan kuruluş güncellemeleri çalışır.

### P7-T13b — Özel hedef bağlantılarını kurulumda doğrula
- [x] Durum
- Bağımlılık: P7-T13a
- Referans: §2.7, Faz 1 §2.2, ADR 0971
- Dosyalar: çekirdek hedef yapılandırması ve doğrulama, kurulum CLI'ı, PostgreSQL sınaması
- Kabul kriterleri: Kurulum yalnız tanımlı özel hedefi inceler. Hedefin kurulum, uygulama ve platform bağlantıları aynı veritabanına gider. Hedef birincil veritabanından ayrıdır. Komut hedef adını bildirir ve bağlantı sırlarını yazmaz.

`bash deploy/smoke-database-targets.sh` gerçek PostgreSQL bağlantıları ve derlenmiş CLI ile ayrı hedef, birincile işaret eden hedef ve karışık kurulum bağlantısı senaryolarını sınar.

### P7-T13c — Ayrı hedeflerde çekirdek ve eklenti migration'larını uygula
- [x] Durum
- Bağımlılık: P7-T13b
- Referans: §2.7, 01 §6, ADR 0972
- Dosyalar: kurulum CLI'ı, çekirdek hedef havuzu, PostgreSQL sınaması
- Kabul kriterleri: Kurulum seçilen bir özel hedefi veya tüm tanımlı hedefleri hazırlayabilir. Birincile bağlanan hedefe migration uygulanmaz. Eklenti onayı denetimi sürer. Tekrar aynı hedeflerin migration kayıtlarını kullanır ve kuruluşun yönlendirmesini değiştirmez.

### P7-T13d — Özel veritabanının kuruluş sahibini tekilleştir
- [x] Durum
- Bağımlılık: P7-T13a
- Referans: §2.7, 03 §9.1, ADR 0973
- Dosyalar: çekirdek migration, Drizzle şeması ve PostgreSQL izin sınaması
- Kabul kriterleri: Bir veritabanındaki sahiplik kaydı yalnız tek bir kuruluşa ve hedef adına izin verir. Paylaşılan veritabanı boş kayıtla çalışır. Kuruluş işlem rolü bu tabloya erişemez.

### P7-T13e — Hazır özel hedefi kuruluş için ayır
- [x] Durum
- Bağımlılık: P7-T13c, P7-T13d
- Referans: §2.7, 01 §6, ADR 0974
- Dosyalar: çekirdek hedef rezervasyonu, kurulum CLI'ı ve PostgreSQL sınaması
- Kabul kriterleri: Hazırlanmamış hedef reddedilir. Aynı kuruluş aynı hedefi tekrar ayırabilir. Başka kuruluş veya başka ad aynı fiziksel hedefi ayıramaz. Birincildeki kuruluş yönlendirmesi değişmez.

İki PostgreSQL veritabanı ve derlenmiş CLI ile eşzamanlı rezervasyon sınandı. Tek kuruluş kazandı. Yeniden deneme aynı kaydı döndürdü. Başka ad üzerinden rezervasyon reddedildi. Birincildeki hedef `shared` kaldı.

### P7-T13f — Taşıma öncesinde hedefin sahipliğini ve migration kayıtlarını denetle
- [x] Durum
- Bağımlılık: P7-T13e
- Referans: §2.7, 03 §1 ve §9.1, ADR 0975
- Dosyalar: çekirdek hedef hazırlık denetimi, kurulum CLI'ı ve PostgreSQL sınaması
- Kabul kriterleri: Yalnız paylaşılan veritabanındaki geçerli kuruluş ve aynı kuruluşa ayrılmış özel hedef geçer. Her iki tarafta çekirdek ve eklenti migration kayıtları özetleriyle aynı olmalıdır. CLI yalnız kuruluş kimliğini, hedef adını ve eşleşen migration sayısını bildirir. Her iki veritabanı salt okunur işlemlerle denetlenir.

Derlenmiş CLI ayrılmamış hedefi ve tek tarafta bulunan eklenti migration'ını reddetti. İki PostgreSQL kaydı eşleştiğinde denetim geçti ve kuruluşun kaynak hedefi `shared` kaldı.

### P7-T13g — Çevrimdışı taşımanın tablo kapsamını doğrula
- [x] Durum
- Bağımlılık: P7-T13f
- Referans: §2.7, 03 §2 ve §9.1, ADR 0976
- Dosyalar: çekirdek taşıma kataloğu, kurulum CLI'ı ve PostgreSQL sınaması
- Kabul kriterleri: Kaynak ve hedef katalogları kuruluş verisi, birincil kayıtlar ve bakım tablolarını ayırır. Bölümlerde yalnız mantıksal kökler görünür. Kuruluş verisi satır kapsamı ve zorunlu RLS ile doğrulanır. Bilinmeyen çekirdek tablo, kapsamı belirsiz eklenti tablosu veya farklı taşıma ilişkisi çalışmayı durdurur. Komut satır içeriği okumaz.

Derlenmiş CLI iki PostgreSQL veritabanında farklı eklenti tablo kapsamını reddetti. Eşleşen bölüm kökleriyle envanter geçti. Kaynağa özgü alt bölüm ve içindeki sınama değeri çıktı dışında kaldı.

Parola kurtarma kanıtları birincil kurulum kimliği kapsamındadır. Taşıma kataloğu tabloyu tanır ve kuruluş kopyasının dışında tutar. PostgreSQL 19 üzerinde CI ile aynı ayrı veritabanı provası dört testle geçti. Bkz. [ADR 1310](../../adr/1310-bind-password-recovery-proofs.md).

Google Sheets OAuth denemeleri, form eşlemeleri ve satır kimliği ayırmaları birincil kurulum kapsamındadır. Taşıma kataloğu bu kayıtları kuruluş kopyasının dışında tutar. PostgreSQL 19 provasında çevrimdışı kopya, hedefi etkinleştirme ve atanmış veritabanındaki olay aktarımı geçti. Bkz. [ADR 1463](../../adr/1463-bind-google-sheets-form-mappings-to-a-verified-target.md) ve [ADR 1464](../../adr/1464-deliver-form-responses-through-the-google-sheets-worker.md).

### P7-T13h — Eklentilerin kuruluş depolamasını özel hedefe kopyala
- [x] Durum
- Bağımlılık: P7-T13g
- Referans: §2.7, 03 §4, ADR 0977
- Dosyalar: çekirdek eklenti depolama kopyası, kurulum CLI'ı ve PostgreSQL sınaması
- Kabul kriterleri: Bakım penceresinde, doğrulanmış `kernel:kv-v1` tablolarında yalnız seçilen kuruluşun kayıtları kopyalanır. JSON ve süre hassasiyeti korunur. Başka kuruluşun kaydı hedefte bulunursa veya hedefte çelişen ya da fazla kayıt varsa işlem geri alınır. Aynı kopya tekrar çalışabilir. Kaynak yönlendirmesi ve kaynak satırlar korunur.

Derlenmiş CLI iki PostgreSQL veritabanı arasında 102 kayıt kopyaladı. JSON `null`, büyük sayı ve mikrosaniye hassasiyeti aynı kaldı. İkinci grupta bir çakışma ilk grubu da geri aldı. Hedefte başka kuruluş saptandığında işlem durdu. Aynı kopya yeniden çalıştı ve kaynak hedefi `shared` kaldı.

### P7-T13i — Düzenleyici verisini ve form bağlantılarını özel hedefe kopyala
- [x] Durum
- Bağımlılık: P7-T13h
- Referans: §2.7, 03 §5 ve §6, 04 §11 ve §12, ADR 0978
- Dosyalar: çekirdek form kopyası, kurulum CLI'ı ve PostgreSQL sınaması
- Kabul kriterleri: Seçilen kuruluşun çalışma alanı ağacı, temaları, blok sürümleri, form taslakları, yayınları, düzenleme geçmişi ve erişim bağlantıları tek hedef işleminde kopyalanır. Çalışma alanı üstleri önce gelir. Yeni formun tetikleyiciyle oluşturulan varsayılan bağlantısı kaynaktaki durumuyla doldurulur. Daha önce hedefte olan farklı satırların üzerine yazılmaz. Tekrar aynı sonucu verir. Çakışma bütün hedef işlemini geri alır.

Derlenmiş CLI ile 102 çalışma alanı ve bağımlı form içeriği iki PostgreSQL veritabanı arasında aktarıldı. Varsayılan bağlantının kaynak durumu, kilitli alanları ve zaman damgası korundu. Tema çakışması önceki çalışma alanı eklemelerini geri aldı. Tekrar çalıştırma aynı sonucu verdi ve sonradan değiştirilmiş bir hedef bağlantısını korudu.

### P7-T13j — Yanıtları ve katılımcı oturumlarını özel hedefe kopyala
- [x] Durum
- Bağımlılık: P7-T13i
- Referans: §2.7, 03 §6 ve §12, ADR 0979
- Dosyalar: çekirdek kuruluş yanıt kopyası, kurulum CLI'ı ve PostgreSQL sınaması
- Kabul kriterleri: Hedefte hazırlanmış form bağlantıları ve sürümleri kullanılır. Seçilen kuruluşun oturumları, taslakları, doğrulamaları, sayaçları, yanıtları, yanıt olayları ve çıkarımları tek hedef işleminde kopyalanır. Şifreli alanların baytları korunur. Tetikleyicilerle oluşan yanıt ve olay kimlik dizinleri bütün satırlarla eşleşir. Mevcut çakışma veya fazla hedef satırı işlemin tamamını geri alır.

Derlenmiş CLI bölümsüz ve aylık bölümlü PostgreSQL hedeflerine 102 yanıtı ve bağımlı kayıtları aktardı. İki kimlik dizini kaynakla eşleşti. Fazla olay kimliği tüm işlemi geri aldı. Tekrar aynı sonucu verdi ve kaynak kuruluşun hedefi `shared` kaldı.

### P7-T13k — İş akışı durumunu ve bekleyen girdileri özel hedefe kopyala
- [x] Durum
- Bağımlılık: P7-T13j
- Referans: §2.7, 03 §9, ADR 0980
- Dosyalar: iş akışı yabancı anahtarı migration'ı, çekirdek iş akışı kopyası, kurulum CLI'ı ve PostgreSQL sınaması
- Kabul kriterleri: Yayımlanmış iş akışı ve sürümü, çalıştırmaları, görevleri, beklemeleri, sınıflandırma ve webhook istekleri, düzeltme istekleri ve girdileri tek hedef işleminde aktarılır. Artan girdi sırası ve sonraki otomatik değer korunur. Yayımlanmış sürüm başvurusu işlem sonunda doğrulanır. Çakışma bütün kopyayı geri alır ve tekrar aynı sonucu verir.

Derlenmiş CLI yayımlanmış iş akışı ve bağlı kayıtlarını iki PostgreSQL veritabanı arasında taşıdı. Son tablodaki bir çakışma bütün kopyayı geri aldı. Girdi kimlikleri ve 9007199254740993 sonrasındaki otomatik sıra korundu. Kind yükseltmesinde migration uygulandı ve 334 istek hatasız tamamlandı.

### P7-T13l — Kuruluşun outbox ve teslimat durumunu özel hedefe kopyala
- [x] Durum
- Bağımlılık: P7-T13k
- Referans: §2.7, 03 §10 ve §12, ADR 0981
- Dosyalar: çekirdek olay kopyası, kurulum CLI'ı ve PostgreSQL sınaması
- Kabul kriterleri: Yalnız seçilen kuruluşun olayları, teslimat durumları ve tüketim kayıtları tek hedef işleminde kopyalanır. Olay kimliği, teslimat girişimi, yeniden deneme zamanı ve gönderim işareti korunur. Hedefin olay kimlik dizini canlı satırlarla eşleşir. Platform ve diğer kuruluş kayıtları kaynakta kalır. Çakışma kopyayı geri alır ve tekrar aynı sonucu verir.

Derlenmiş CLI bölümsüz ve aylık bölümlü PostgreSQL hedeflerinde 5 olay, 4 teslimat durumu ve tüketim işaretini doğruladı. Ek bir tüketim satırı kopyayı geri aldı. Tekrar aynı sonucu verdi. Platform ve başka kuruluş satırları hedefe yazılmadı.

### P7-T13m — Webhook teslimat durumunu özel hedefe kopyala
- [x] Durum
- Bağımlılık: P7-T13l
- Referans: §2.7, `07 §5.1`, ADR 0983
- Dosyalar: çekirdek webhook kopyası, kurulum CLI'ı ve PostgreSQL sınaması
- Kabul kriterleri: Yalnız seçilen kuruluşun endpoint, teslim ve deneme satırları tek işlemde taşınır. Hedef yabancı anahtarı için sabit planlı ve askıda bir kuruluş satırı kullanır. Hedefte başka kuruluş bulunursa işlem reddedilir. Birincil kuruluş ayarları ve üyelikleri hedefe yazılmaz. Yeniden teslim kayıtları kaynak teslimlerinden sonra yazılır. Hedef teslimat dizini kopyalanan içerikle eşleşir. Geç eklenen çakışma hedefteki tüm yeni satırları geri alır. Aynı kaynak yeniden çalıştırıldığında sonuç değişmez. Bölümlü ve bölümsüz hedefler doğrulanır.
- PostgreSQL provası: Derlenmiş CLI bölümsüz ve aylık bölümlü hedeflerde 102 teslimatı ve iki denemeyi doğruladı. Yanlış kuruluş reddedildi. Ek deneme satırı yeniden teslim kopyasını ve kimlik dizini yazılarını geri aldı. Tekrar aynı sonucu verdi.
- `pnpm verify` 2.863 testle geçti.

### P7-T13n — Kuruluş dataset'lerini özel hedefe kopyala
- [x] Durum
- Bağımlılık: P7-T13m
- Referans: §2.7, `03 §6`, Faz 3 §2.15, ADR 0984
- Dosyalar: çekirdek dataset kopyası, kurulum CLI'ı ve PostgreSQL sınaması
- Kabul kriterleri: Etkin ve eski sürümler, arşivli kayıtlar, satırlar ve arama kayıtları yalnız seçilen kuruluş için tek hedef işleminde kopyalanır. Birden çok sayfalı veri ve arama sonuçları kaynakla eşleşir. Geç arama çakışması önceki satır yazılarını geri alır. Aynı çalıştırma aynı sonucu verir.
- PostgreSQL provası: İki dataset kaydı, iki sürüm, 103 veri satırı ve 103 arama kaydı kopyalandı. Etkin sürümün önek araması 102 satır döndürdü. Çakışma daha önce eksik bırakılan satırın yazımını geri aldı ve sonraki kopya kaynakla eşleşti.
- `pnpm verify` 2.864 testle geçti.

### P7-T13o — Kuruluş betiklerini özel hedefe kopyala
- [x] Durum
- Bağımlılık: P7-T10, P7-T13i
- Referans: §2.6, §2.7, `03 §4`, ADR 0985
- Dosyalar: çekirdek betik kopyası, yabancı anahtar migration'ı, kurulum CLI'ı ve PostgreSQL sınaması
- Kabul kriterleri: Yalnız seçilen kuruluşun betikleri ve tüm kaynak sürümleri kopyalanır. Etkin, taslak ve arşivli durumlar ile yayınlarda kilitli sürümlerin kaynak özetleri korunur. Etkin sürüm ilişkisi transaction sonunda doğrulanır. Normal uygulama yazıları değişmemiş anlık kontrolü kullanır. Hedef çakışması geri alınır ve tekrar aynı sonucu verir.
- PostgreSQL provası üç betiği ve dört sürümü doğruladı. Kopyalanan yayının eski sürüm kilidi aynı kaynağı çözdü. Geçersiz etkin sürüm reddedildi. Kind yükseltmesinde 384 HTTP isteği başarılı oldu ve migration'ın anlık varsayılanı doğrulandı.
- `pnpm verify --maxWorkers=2` 2.865 testle geçti.

### P7-T13p — Yorumları, görünümleri ve şablonları özel hedefe kopyala
- [x] Durum
- Bağımlılık: P7-T13j
- Referans: §2.7, `03 §5–6`, ADR 0986
- Dosyalar: çekirdek yorum, kayıtlı görünüm ve şablon kopyası, kurulum CLI'ı ve PostgreSQL sınaması
- Kabul kriterleri: Yalnız seçilen kuruluşun yorumları, kişisel ve paylaşılan görünümleri ve kuruluş şablonları tek hedef işleminde kopyalanır. Yanıt yorumları üst yorumlarından sonra yazılır. Hedefin ortak şablonları korunur. Başka kuruluşun satırı veya seçilen kuruluşun farklı satırı işlemi geri alır. Tekrar aynı sonucu verir.
- PostgreSQL provası 103 yorumu, iki kayıtlı görünümü ve bir kuruluş şablonunu doğruladı. Hedefin ortak şablonu korundu. Başka kuruluşa ait bir şablon ve aynı kuruluşun değişmiş satırı işlemi geri aldı.
- `pnpm verify --maxWorkers=2` 2.866 testle geçti.

### P7-T13q — Saklama kilitlerini ve çalışma geçmişini özel hedefe kopyala
- [x] Durum
- Bağımlılık: P7-T09, P7-T13j, P7-T13m
- Referans: §2.5, §2.7, `03 §9.1`, ADR 0987
- Dosyalar: çekirdek saklama kopyası, kilit doğrulama migration'ı, kurulum CLI'ı ve PostgreSQL sınaması
- Kabul kriterleri: Yalnız seçilen kuruluşun kilitleri ve saklama işlerinin ilerleme kayıtları tek hedef işleminde kopyalanır. Silinmiş kaynağın bırakılmış kilidi korunur. Kaynağı eksik açık kilit reddedilir. Uygulama rolü ve ayrılmamış veritabanı tarihsel ekleme yolunu kullanamaz. Çakışma işlemi geri alır ve tekrar aynı sonucu verir.
- PostgreSQL provasında açık ve bırakılmış iki kilit ile iki ilerleme kaydı doğrulandı. Kaynağı olmayan açık kilit, ayrılmamış birincilde tarihsel ekleme ve uygulama rolüyle geçmiş yazımı reddedildi. Ek saklama kaydı tüm hedef yazılarını geri aldı.
- `pnpm verify --maxWorkers=2` 2.867 testle geçti.

### P7-T13r — Dosya ve yükleme üstverisini özel hedefe kopyala
- [x] Durum
- Bağımlılık: P7-T13j, P7-T13m
- Referans: §2.3, §2.7, `03 §6` ve `03 §10`, ADR 0988
- Dosyalar: çekirdek dosya kopyası, anahtar referansı migration'ı, kurulum CLI'ı ve PostgreSQL sınaması
- Kabul kriterleri: Yalnız seçilen kuruluşun dosya üstverisi, yüklemeleri, yayın medyası ve anahtar sürümü referansları kopyalanır. Birincil anahtar zarfları hedefe yazılmaz. Dosyada kullanılan anahtar birincilden silinemez. Uygulama rolü hazırlık referansıyla şifreli dosya yazamaz. Yanlış kuruluş ve çakışma hedef işlemini geri alır. Aynı çalıştırma aynı sonucu verir.
- PostgreSQL provası iki anahtar referansını, üç dosyayı, kısmi yüklemeyi ve yayımlanmış medya ilişkisini doğruladı. Hedefte anahtar zarfı bulunmadı. Kaynakta kullanılan anahtarın silinmesi, anahtar tablosunun boşaltılması ve hedefte uygulama rolüyle şifreli yazım reddedildi. Son Kind yükseltmesi 398 isteği hatasız tamamladı.
- `pnpm verify --maxWorkers=2` 2.868 testle geçti.

### P7-T13s — Belge, dışa aktarma ve gizlilik kayıtlarını özel hedefe kopyala
- [x] Durum
- Bağımlılık: P7-T13k, P7-T13q, P7-T13r
- Referans: §2.5, §2.7, `03 §6–7`, ADR 0989
- Dosyalar: çekirdek arşiv kopyası, belge kaynak denetimi migration'ı, kurulum CLI'ı ve PostgreSQL sınaması
- Kabul kriterleri: Yalnız seçilen kuruluşun belge şablonları, sürümleri, belgeleri, üretim işleri, dışa aktarma kayıtları ve gizlilik durumu tek hedef işleminde kopyalanır. Erişimi kapatılmış yanıt ve baytları silinmiş dosya üstverisiyle ilişkilendirilen iptal kaydı korunur. Güncel belge için etkin yanıt ve doğrulanmış PDF denetimi uygulanır. Son yazım çakışması bütün kopyayı geri alır. Tekrar aynı sonucu verir.
- PostgreSQL provası dokuz tabloda kaynak ve hedefi karşılaştırdı. Normal uygulama rolü iptal edilmiş belgeyi yeniden yazamadı. Silme hedefindeki çakışma daha önce yazılan belge işini geri aldı. Tekrar aynı satırları doğruladı. `pnpm verify --maxWorkers=2` 2.869 testle geçti.

### P7-T13t — Dijitalleştirme işlerini ve sayfa ilişkilerini özel hedefe kopyala
- [x] Durum
- Bağımlılık: P7-T13i, P7-T13l, P7-T13r
- Referans: §2.7, `03 §8`, Faz 5 §2.4 ve §2.5, ADR 0990
- Dosyalar: çekirdek dijitalleştirme kopyası ve kapsam kataloğu, kurulum CLI'ı ve PostgreSQL sınaması
- Kabul kriterleri: Yalnız seçilen kuruluşun iş durumu, revizyonu, dosya ve form ilişkileri ile görsel sayfa sırası tek hedef işleminde kopyalanır. Sağlayıcı denemesi, kullanım makbuzu ve kota sayacı birincilde kalır. Çakışma kopyayı geri alır. Tekrar aynı sonucu verir.
- İki PostgreSQL veritabanında sıralı iki görsel, hazır PDF işi, kaynak ilişkileri ve kopyanın geri alınması doğrulandı. Sağlayıcı, kullanım ve kota satırları birincilde kaldı.

### P7-T13u — Sohbet ve bildirim alıcılarını hesap taşımadan hazırla
- [x] Durum
- Bağımlılık: P7-T13k, P7-T13l, P7-T13p
- Referans: §2.7, `03 §8–9.1`, Faz 5 §2.3, ADR 0991
- Dosyalar: çekirdek migration, Drizzle şeması, alıcı durumu kopyası, kurulum CLI'ı ve PostgreSQL sınamaları
- Kabul kriterleri: Yükseltme eski hesap ilişkilerini ve normal yazım denetimini korur. Kopya yalnız ayrılmış hedefe doğru kuruluşun kimlik başvurularını, AI sohbetlerini, bildirimlerini, iş akışı e-posta özet ve öğelerini yazar. Hedefte kullanıcı hesabı oluşturulmaz. Uygulama rolü bir hazırlık başvurusunu hesap olarak kullanamaz. Çakışma tüm kopyayı geri alır ve tekrar aynı satırları doğrular.
- PostgreSQL provası beş hedef tablosunu doğruladı. Normal uygulama yazımı, geçmiş ilişkiler ve hesap erişimi regresyon sınamalarından geçti. `pnpm verify --maxWorkers=2` 2.874 testle geçti.

### P7-T13v — Hazırlanan veritabanındaki bütün kuruluş kayıtlarını doğrula
- [x] Durum
- Bağımlılık: P7-T13g, P7-T13s, P7-T13t, P7-T13u
- Referans: §2.7, `03 §9.1`, ADR 0992
- Dosyalar: çekirdek salt okunur doğrulama, kurulum CLI'ı ve PostgreSQL sınaması
- Kabul kriterleri: Yalnız hazırlanmış ve doğrulanmış hedefte, aynı migration kayıtlarıyla salt okunur anlık görüntüler karşılaştırılır. Bütün çekirdek ve eklenti kuruluş tabloları sınırlı sayfalarda denetlenir. Çıktı satır sayılarını gösterir. Okunamayan tablo, eksik satır, aynı sayıda değişik içerik ve hedefte başka kuruluş verisi başarısız olur. Hazırlanmış hedefin kimlik başvuruları hesap bağlantısı olmadan karşılaştırılır.
- PostgreSQL provası 67 çekirdek ve iki eklenti tablosunu eşleştirdi. Okunamayan tablo, eksik veya değişik satır ve yabancı kuruluş verisi doğru tablo adıyla bildirildi. `pnpm verify --maxWorkers=2` 2.880 testle geçti.

### P7-T13w — Form okumalarını kuruluşun atanmış veritabanına yönlendir
- [x] Durum
- Bağımlılık: P7-T13a, P7-T13b, P7-T13d, P7-T13i
- Referans: §2.7, `01 §3`, `07 §4.4`, ADR 0993
- Dosyalar: çekirdek çalışma zamanı yönlendiricisi, sunucu bağlantı yaşam döngüsü, form okumaları ve PostgreSQL sınaması
- Kabul kriterleri: Form ve çalışma alanı okumaları yetkiyi birincilde denetler. Birincilde `shared` olan kuruluş aynı yoldan çalışır. `dedicated:<ref>` atanmış kuruluşta doğrulanmış havuz yeniden kullanılır. Hedefin sahibi ve etkin kuruluş satırı doğruysa yalnız o hedefin kapsamlı verisi okunur. Yanlış, hazırlık durumundaki, kapalı veya tanımsız hedefler `503` döner. Süreç açtığı havuzları kapatır. Canlı atamayı geçiş görevi etkinleştirir.
- İki PostgreSQL veritabanındaki HTTP provası ortak ve özel kuruluş okumalarını ayırdı. Hazırlık veya tanımsız hedef 503, eksik izin 403 döndü. Kurulum komutu ve ortak form regresyonları geçti. `pnpm verify --maxWorkers=2` 2.886 testle geçti.

### P7-T13x — İçerik isteklerinin tekrar kayıtlarını özel hedefe kopyala
- [x] Durum
- Bağımlılık: P7-T13j, P7-T13s, P7-T13u, P7-T13v
- Referans: §2.7, `03 §9.1`, `07 §2`, ADR 0994
- Dosyalar: çekirdek işlem kapsamı, tekrar kaydı kopyası ve doğrulama izdüşümü, kurulum CLI'ı, PostgreSQL sınaması ve CI
- Kabul kriterleri: İçerik isteğinin özeti, sonucu ve sona erme zamanı aynı kalır. Kimlik ve kuruluş yönetimi sonuçları birincil kayıtları kullanır. Hedefte yanlış kapsam, değişmiş sonuç ya da bilinmeyen işlem kopyayı ve doğrulamayı durdurur. İçerik sonucu hedefin kuruluş işleminden aynı anahtarla okunabilir. İki veritabanı provası CI kapısında çalışır.
- İki PostgreSQL veritabanındaki prova form ve yanıt tekrar kayıtlarını aynı içerik ve sona erme zamanıyla doğruladı. Yanlış kapsamdaki ve bilinmeyen işlemler durduruldu. `pnpm verify --maxWorkers=2` 2.890 testle geçti.

### P7-T13y — Düzenleyicinin taslak ve sürüm okumalarını atanmış hedefe yönlendir
- [x] Durum
- Bağımlılık: P7-T13i, P7-T13w
- Referans: §2.7, `01 §3`, `07 §4.4`, ADR 0995
- Dosyalar: form kapsamı, taslak servisi, form sürümü uçları, sunucu bağlantıları ve iki PostgreSQL veritabanında HTTP sınaması
- Kabul kriterleri: Taslak ve işlem geçmişi hedefin güncel revizyonunu döndürür. Yayımlanmış sürüm listesi, ayrıntısı ve sürümler arası fark hedefin kayıtlarını kullanır. Geçersiz hedef 503, eksik izin 403, başka kuruluşun formu 404 döner. Geçmiş boşluğu mevcut 409 yanıtını korur.
- İki PostgreSQL veritabanındaki HTTP provası, ortak kopyada sıfır olan taslak revizyonunu özel hedefte bir olarak okudu. İşlem geçmişi, iki yayın sürümü, sürüm farkı ve hata yanıtları doğrulandı. `pnpm verify --maxWorkers=2` 2.890 testle geçti.

### P7-T13z — Outbox dağıtımını veri hedefiyle sınırla
- [x] Durum
- Bağımlılık: P7-T13l, P7-T13w
- Referans: §2.7, `01 §3`, `03 §12`, Faz 1 §2.6, ADR 0996
- Dosyalar: çekirdek outbox dağıtıcısı, birincil işçi bağlantısı ve iki PostgreSQL veritabanında pg-boss sınaması
- Kabul kriterleri: Birincil süreç ortak kuruluşun içerik olayını ve özel atamalı kuruluşun yönetim olayını dağıtır. Özel hedef yalnız sahibinin içerik olayını alır ve eklenti erişimini birincilden denetler. Bir olayın iki kopyasından yalnız sahibi kuyruk kaydı yazar. Kuyruk hatası dağıtım işaretini geri alır. Kaynak kayıtları korunur.
- İki PostgreSQL veritabanındaki pg-boss provası kuyruk sahipliğini, birincildeki eklenti etkinliğinin kullanılmasını ve kuyruk hatasında atomik geri almayı doğruladı. `pnpm verify --maxWorkers=2` 2.891 testle geçti.

### P7-T13aa — Olay teslim ve tekrarlarını sahip veritabanına bağla
- [x] Durum
- Bağımlılık: P7-T13z
- Referans: §2.7, `01 §3`, `03 §12`, Faz 1 §2.6, ADR 0997
- Dosyalar: çekirdek olay sahipliği, teslimat ve tekrar seçimi, birincil kayıtlar ve PostgreSQL işçi sınaması
- Kabul kriterleri: Yalnız hedef sahibi gecikmiş tekrar için iş yazar, güncel iş zarfını işler ve ölü teslimatı döndürür veya zamanlar. Geçersiz iş türü ya da kuruluş başka bir teslimatı işleyemez. Eski kaynak kopyasındaki teslimat ve zamanlama kaydı korunur. Sıra ve gecikme sözleşmesi devam eder.
- İki PostgreSQL veritabanındaki prova yönetim ve içerik tekrarlarını ayırdı. Doğru işçiler birer etki uyguladı ve eski kopyaların zamanlama, nesil ve deneme sayıları korundu. `pnpm verify --maxWorkers=2` 2.893 testle geçti.

### P7-T13ab — Özel hedef olayında birincil eklenti ve denetim yetkisini kullan
- [x] Durum
- Bağımlılık: P7-T08, P7-T13aa
- Referans: §2.4, §2.7, `01 §3`, Faz 1 §2.6 ve §2.7, ADR 0999
- Dosyalar: çekirdek olay işleyicisi, çekirdek denetim katmanı ve PostgreSQL sınaması
- Kabul kriterleri: Yalnız birincilde etkin eklenti özel hedef olayını işler. Eldeki işlem kilidi eklenti kapatmayı işleyici bitene kadar bekletir. İçerik ve tüketim kaydı hedefte, olay denetimi birincilde olur. Birincil yazıdan sonraki hedef geri alımı aynı olay için ikinci denetim satırı üretmez.
- PostgreSQL provasında eklentiyi kapatan işlem birincil iznin kilidi açılana kadar bekledi. Hedef geri alındıktan sonraki tekrar birincil denetim zincirine ikinci kayıt eklemedi. `pnpm verify --maxWorkers=2` 2.894 testle geçti.

### P7-T13ac — Form üstverisi güncellemesini atanmış veritabanında yap
- [x] Durum
- Bağımlılık: P7-T13w, P7-T13y
- Referans: §2.7, `01 §3`, `07 §4.4`, ADR 1000
- Dosyalar: çekirdek içerik yönlendirmesi, form kapsamı ve üstveri ucu, PostgreSQL HTTP sınaması
- Kabul kriterleri: Güncelleme mevcut yetkileri korur ve yalnız atanmış formu günceller. Ortak kuruluş aynı işlemi birincilde yapar. Hedef kapalıysa 503, başka kuruluş ise 404 ve eski ETag varsa 409 döner. İki eşzamanlı aynı ETag isteğinden yalnız biri yazar. Birincildeki özel kuruluşun kaynak kopyası korunur.
- İki PostgreSQL veritabanındaki HTTP provasında eşzamanlı güncellemelerden biri başarılı oldu ve diğeri `409` döndü. Birincilde arşivlenen çalışma alanı, yanlış kuruluş ve geçersiz hedef reddedildi. Ortak form sınaması ve `pnpm verify --maxWorkers=2` ile 2.895 test geçti.

### P7-T13ad — Yayımlanmış bağlantıyı atanan veritabanından aç
- [x] Durum
- Bağımlılık: P7-T13i, P7-T13o, P7-T13w, P7-T13ac
- Referans: §2.7, `01 §3`, Faz 3 §2.1, ADR 1001
- Dosyalar: bağlantı çözümleme, ziyaretçi HTML ucu, sunucu bağlantıları ve PostgreSQL HTTP sınaması
- Kabul kriterleri: Kuruluş ve özel alan kapsamı birincilde denetlenir. Slug, bağlantı durumu ve yayın sürümü atanan hedefe aittir. Eski token hedefte yeniden doğrulanır. Özel hedefteki slug değişimi yeni adreste görünür. Kapalı ve bilinmeyen bağlantılar 410 ve 404, doğrulanamayan hedef 503 döner.
- PostgreSQL provasında yeni hedef adresi açıldı ve eski adres, değiştirilmiş token ve yanlış kuruluş reddedildi. Hedef kesintisi ve kapalı bağlantı yanıtları ile ortak bağlantının dört sınaması geçti. `pnpm verify --maxWorkers=2` 2.895 testle geçti.

### P7-T13ae — Katılımcı oturumunu atanmış veritabanında aç ve yeniden yükle
- [x] Durum
- Bağımlılık: P7-T13j, P7-T13r, P7-T13ad
- Referans: §2.7, `01 §3`, `03 §12`, Faz 3 §2.2, ADR 1002
- Dosyalar: katılımcı adres migration'ı ve Drizzle modeli, yayın bağlantısı ve oturum uçları, PostgreSQL HTTP sınaması
- Kabul kriterleri: Yalnız atanmış veritabanında açık yayın yeni oturum oluşturur. Birincil adreste kanıt, form veya yanıt verisi bulunmaz. Yeni ve taşınmış oturum geçerli kanıtla aynı yayını yeniden açar. Otomatik taslak aynı hedefe yazılır ve yeniden okunur. Süresi bitmiş ve farklı kanıt reddedilir. Ortak atamada mevcut oturum sözleşmesi devam eder.
- İki veritabanlı HTTP provasında yeni ve taşınmış oturum, otomatik taslak ve geçersiz kanıt denetlendi. Korunan taslak önceden tamamlanmış birincil anahtar olmadan yazılmadı. Anahtar hazır olduğunda taslak hedefte şifreli saklandı ve tekrar açıldı. Ortak oturum ve taslak sınamalarının beşi ve `pnpm verify --maxWorkers=2` ile 2.896 test geçti.

### P7-T13af — Form yanıtını atanmış veritabanında tamamla
- [x] Durum
- Bağımlılık: P7-T13j, P7-T13x, P7-T13aa, P7-T13ae
- Referans: §2.7, `01 §3`, Faz 3 §2.2, ADR 0360, ADR 1003
- Dosyalar: katılımcı gönderim ucu, doğrulama ve yazma kapsamı, PostgreSQL HTTP sınaması
- Kabul kriterleri: Hedefte sabitlenen oturum, sürüm, veri kümesi ve betikler doğrulanır. Saat dilimi, eklenti ve anahtarlar birincilden gelir. Yanıt, makbuz ve outbox aynı atanan işlemde yazılır. Aynı istek yineleme üretmez, birincil kopya yazılmaz ve mevcut taslak kaldırma kuralı korunur.
- İki veritabanlı HTTP provasında hedefteki sabit doğrulayıcı hatalı yanıtı reddetti ve taslağı korudu. Geçerli yanıt hedefte birincil anahtarla şifrelendi, outbox alanı maskelendi ve taslak kaldırıldı. Tekrar isteği aynı makbuzu döndürdü. Ayrı 18 ortak PostgreSQL sınaması ve `pnpm verify --maxWorkers=2` ile 2.896 test geçti.

### P7-T13ag — Katılımcı seçeneklerini ve alan doğrulamasını atanan yayından al
- [x] Durum
- Bağımlılık: P7-T13ae, P7-T13af
- Referans: §2.7, `07 §4.5`, Faz 3 §2.2, ADR 1004
- Dosyalar: katılımcı veri kümesi, eklenti seçenekleri ve uzak alan doğrulama uçları, PostgreSQL HTTP sınaması
- Kabul kriterleri: Atanmış hedefin sabit sürümü ve verileri kullanılır. Eklenti durumu ile kuruluş ayarları birincilden okunur. Yanlış oturum reddedilir. Aynı kurulumda ortak kuruluş önceki sözleşmeyle çalışır.
- İki veritabanlı HTTP provasında hedefe özel veri kümesi etiketi, eklenti seçeneği ve uzak doğrulama sonucu döndü. Yanlış katılımcı kanıtı reddedildi. Birincildeki eklenti devre dışı bırakılınca üç uç `503` döndürdü. Altı ortak PostgreSQL sınaması ve `pnpm verify --maxWorkers=2` ile 2.896 test geçti.

### P7-T13ah — E-postayla devamı atanan oturumda tamamla
- [x] Durum
- Bağımlılık: P7-T13ae, P7-T13af
- Referans: §2.7, `03 §12`, Faz 3 §2.2, ADR 0320, ADR 1005
- Dosyalar: katılımcı devam ve HTML uçları, oturum adresi migration'ı, PostgreSQL HTTP sınaması
- Kabul kriterleri: Hedef taslağı özgün yayında açılır. Önizleme kanıtı tüketmez. İki onaydan yalnız biri döner, önceki oturum kanıtı bırakılır ve tekrar kullanılamaz. Eski kaynak bağlantısı hedefte aynen doğrulanır. Teslim hatası yalnız eşleşen yeni kanıtı kaldırır. Ortak kuruluşun URL biçimi ve sözleşmesi devam eder.
- İki veritabanlı HTTP provasında ikinci onay reddedildi, ilk onay şifreli taslağı özgün yayında açtı ve hedefteki oturum kanıtını yeniledi. Taşınmış eski bağlantı, önceki kaynak kaydına yazmadan çalıştı. Teslim hatasından sonra kanıt reddedildi. Altı ortak PostgreSQL sınaması ve `pnpm verify --maxWorkers=2` ile 2.896 test geçti.

### P7-T13ai — Oturumun iletişim alanlarını atanan veritabanında doğrula
- [x] Durum
- Bağımlılık: P7-T13ae, P7-T13af
- Referans: §2.7, `07 §4.5`, Faz 3 §2.2, ADR 1006
- Dosyalar: katılımcı iletişim doğrulama uçları, korunan iletişim deposu, PostgreSQL HTTP sınaması
- Kabul kriterleri: Deneme ve doğrulanmış alan yalnız hedefe yazılır. Katılımcı yeniden açtığında doğrulanmış alanı görür. Hassas alanın anahtarı birincilde önceden tamamlanır. Teslim hatası eşleşen denemeyi kapatır. Ortak atamadaki doğrulama ve limit sözleşmesi devam eder.
- İki veritabanlı HTTP provasında teslim hatası hedefteki denemeyi kapattı. Yanlış kod yalnız hedef sayacını artırdı ve anahtar eksikliği denemeyi tüketmedi. Birincil anahtar hazır olduğunda alan hedefte şifrelendi ve yeniden açılan oturum doğrulamayı gösterdi. Dört ortak PostgreSQL sınaması ve `pnpm verify --maxWorkers=2` ile 2.896 test geçti.

### P7-T13aj — Form düzenleme işlemlerini atanmış taslakta tamamla
- [x] Durum
- Bağımlılık: P7-T13x, P7-T13y, P7-T13ac
- Referans: §2.7, `07 §4.4`, ADR 1007
- Dosyalar: form kapsamı, taslak düzenleme ve sürüm geri yükleme uçları, PostgreSQL HTTP sınaması
- Kabul kriterleri: Kaydetme ve geri yükleme atanmış taslağı değiştirir. Üyelik, çalışma alanı ve etkin eklentiler birincilden denetlenir. Operasyon, tekrar makbuzu ve geri yükleme olayı aynı hedef işlemindedir. Hedef kapalıysa 503 döner. Ortak düzenleyici sözleşmesi devam eder.
- İki veritabanlı HTTP provasında düzenleme ve geri yükleme yeni hedef revizyonları oluşturdu. Tekrar aynı makbuzu döndürdü. Başka kuruluş, arşivlenmiş çalışma alanı, eski revizyon ve kesik hedef reddedildi. Birincil kaynak taslağı korundu. Beş ortak PostgreSQL sınaması ve `pnpm verify --maxWorkers=2` ile 2.896 test geçti.

### P7-T13ak — Kaydedilmiş taslağı atanan veritabanında yayımla
- [x] Durum
- Bağımlılık: P7-T13ad, P7-T13aj
- Referans: §2.7, `07 §4.4`, ADR 1008
- Dosyalar: form yayınlama ucu, yayın bağımlılıkları ve PostgreSQL HTTP sınaması
- Kabul kriterleri: Taslak ve içerik bağımlılıkları atanmış hedefte, çalışma alanı ve etkin eklentiler birincilde doğrulanır. Değişmez sürüm, geçerli sürüm ve olay aynı hedef işleminde yazılır. Tekrarlama yeni sürüm yaratmaz. Yeni bağlantı hedef sürümünü gösterir.
- İki veritabanlı HTTP provasında birincilde kapalı eklenti yayını engelledi. Eklenti etkinleşince iki eşzamanlı istek hedefte tek sürüm ve olay üretti. Yayımlanan bağlantı yeni sürümle oturum açtı. Beş ortak PostgreSQL sınaması ve `pnpm verify --maxWorkers=2` ile 2.896 test geçti.

### P7-T13al — Yeni ve kopyalanan formları atanmış veritabanında oluştur
- [x] Durum
- Bağımlılık: P7-T13i, P7-T13x, P7-T13aj
- Referans: §2.7, `07 §4.4`, ADR 1009
- Dosyalar: form oluşturma ve kopyalama uçları, şablon ve AI taslak kapsamı, PostgreSQL HTTP sınaması
- Kabul kriterleri: Boş form ve kopya hedefte açılır ve tekrar makbuzu aynı kimliği döndürür. Kurulum şablonu birincilden ve kuruluş şablonu hedeften okunur. Kaynak form ve başka tenant verileri korunur. Üyelik, çalışma alanı ve etkin eklentiler birincilden denetlenir.
- İki veritabanlı HTTP provasında boş form, kurulum şablonu, hedef kuruluş şablonu ve kaynak taslak kopyası hedefte açıldı. Eşzamanlı boş form istekleri bir kimlik döndürdü. Dört kayıt ve dört olay hedefte yazıldı. Üç ortak PostgreSQL sınaması ve `pnpm verify --maxWorkers=2` ile 2.896 test geçti.

### P7-T13am — Gelen kutusu ve yanıt ayrıntısını atanmış veritabanından oku
- [x] Durum
- Bağımlılık: P7-T06ae, P7-T13af
- Referans: §2.3, §2.7, `07 §4.6`, ADR 1010
- Dosyalar: yanıt listesi, sorgu kataloğu, yanıt ayrıntısı ve PostgreSQL HTTP sınaması
- Kabul kriterleri: Gelen kutusu, yayın, zaman çizgisi ve dosya üstverisi hedefe aittir. Hassas yanıtı açma yetkisi ve anahtarı birincilde denetlenir. Birincil audit zinciri yetkili okumayı kaydeder. Ortak atamanın replika okuması ve tenant yalıtımı korunur.
- İki veritabanlı HTTP provasında yeni hedef yanıtı listelendi ve ayrıntı açıldı. Hassas alan yetkisiz üyede maskelendi. Yetkili üyede değer birincil anahtarla açıldı ve yalnız birincilde denetim kaydı yazıldı. Sekiz ortak PostgreSQL sınaması ve `pnpm verify --maxWorkers=2` ile 2.896 test geçti.

### P7-T13an — Katılımcı yüklemelerini ve medya erişimini atanmış hedefe yönlendir
- [x] Durum
- Bağımlılık: P7-T13r, P7-T13ae, P7-T13af
- Referans: §2.3, §2.7, `07 §4.5`, Faz 3 ve ADR 1011
- Dosyalar: katılımcı yükleme, dosya bağlantısı, medya ve PostgreSQL HTTP sınaması
- Kabul kriterleri: Yükleme devam ve tamamlama kaydı hedefte oluşur. Geçici kopya mevcut doğrulama kuralıyla kaldırılır. İmzalı indirme hedef dosyasını açar ve başka oturum dosya bağlantısı alamaz. Birincil kaynak kopyasına yazılmaz. Korunan yazı geçerli hedef anahtar referansı olmadan tamamlanmaz.
- İki veritabanlı HTTP provasında parçalı aktarım, yalıtım, geçici kopya temizliği, tamamlanma olayı, imzalı indirme ve sürüme sabitlenmiş medya doğrulandı. Ortak PostgreSQL'de 17 sınama ve `pnpm verify --maxWorkers=2` ile 2.896 test geçti.

### P7-T13ao — Hassas ekleri birincil anahtarla atanmış hedefte kaydet
- [x] Durum
- Bağımlılık: P7-T13r, P7-T13an
- Referans: §2.3, §2.7, `07 §4.5`, Faz 3 ve ADR 1012
- Dosyalar: anahtar referansı migration'ı, hedef yönlendirici, şifreli yükleme ve PostgreSQL HTTP sınaması
- Kabul kriterleri: Anahtar yokken hassas ek için rezervasyon ve yeni bayt kabul edilmez. Etkin anahtar varsa şifreli ek hedefte tamamlanır; yalnız sürüm referansı hedefe yazılır. İmzalı bağlantı ekin içeriğini birincil anahtarla açar. Yanlış hedef veya tenant için anahtar referansı eklenemez. Ortak yüklemede mevcut davranış korunur.
- İki veritabanlı HTTP provasında anahtar yokken rezervasyon ve aktarım reddedildi. Anahtar yeniden etkin olduğunda kaldığı yerden tamamlanan ek hedefte şifreli saklandı ve imzalı bağlantıyla açıldı. Ortak PostgreSQL'de 17 sınama ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13ap — Yanıt takip bağlantısını atanmış veritabanında aç
- [x] Durum
- Bağımlılık: P6-T11a, P6-T11b, P7-T13af
- Referans: §2.3, `07 §4.9`, Faz 6 §2.10 ve ADR 1013
- Dosyalar: takip yönlendirme migration'ı, gönderim makbuzu, takip HTTP ucu ve PostgreSQL sınaması
- Kabul kriterleri: Takip açıkken yeni hedef yanıtı aynı başarı tekrarıyla aynı bağlantıyı verir. Birincil yalnız ayrı yönlendirme özeti ve tenant içerir. Hedefin güncel durumu gösterilir. Başka kuruluş alan adı, anonim yanıt, arşivli çalışma alanı ve hedefte geçersiz anahtar açılmaz. Taşınan eski bağlantı aynı hedefte doğrulanır. Ortak atamanın sözleşmesi devam eder.
- İki veritabanlı HTTP provasında yeni ve taşınan bağlantılar, tekrar ve yönlendirme onarımı, güncel durum, tenant ve alan adı yalıtımı, anonim yanıt ve arşivli çalışma alanı doğrulandı. Ortak PostgreSQL'de 19 sınama ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13aq — Akış düzenleyicisini atanmış veritabanına yönlendir
- [x] Durum
- Bağımlılık: P6-T09e, P6-T09g, P6-T10, P7-T13ak
- Referans: §2.3, `07 §4.9`, Faz 6 §2.11 ve ADR 1014
- Dosyalar: akış taslakları, yayın ve sürüm, düzenleyici kataloğu, simülasyon ve PostgreSQL HTTP sınaması
- Kabul kriterleri: Atanmış formda akış oluşturulur, kaydedilir, yayımlanır ve geçmiş okunur. ETag ve aynı istek tekrarı çalışır. Yetki, aday eklentiler ve üyeler birincilde denetlenir. Katalog ve simülasyon hedef içeriğini kullanır. Yayın olayı hedefe yazılır; birincil kaynak kopyasına yazılmaz.
- İki veritabanlı HTTP provasında oluşturma tekrarı, eski ETag, birincildeki eklenti anahtarı, geçmiş, üye seçimi, kayıt bırakmayan simülasyon ve hedefte yayın olayı doğrulandı. Dokuz ortak sınama ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13ar — Form bağlantısı yönetimini atanmış veritabanına yönlendir
- [x] Durum
- Bağımlılık: P3-T01c, P7-T13ad, P7-T13al
- Referans: §2.3, `07 §4.5`, Faz 3 §2.1 ve ADR 1015
- Dosyalar: bağlantı yönetimi ve toplu oluşturma, takip tablosu, link çözümleme ve PostgreSQL HTTP sınaması
- Kabul kriterleri: Tekil ve toplu bağlantılar atanmış hedefte oluşur ve açılır. Birincilde yalnız yönlendirme özeti kalır. İstek tekrarı ham adresi açıklamadan eksik yönlendirme kaydını onarır. İptal ve değişiklikler hedefte kalır. Kuruluş dışı erişim, duraklatılmış ve iptal edilmiş bağlantılar mevcut kurallarla reddedilir.
- İki veritabanlı HTTP provasında tekil bağlantı, oturum açılışı, toplu bağlantılar, tekrar onarımı, duraklatma, iptal ve kuruluş yalıtımı doğrulandı. Yedi ortak PostgreSQL ve şema sınaması ile `pnpm verify --maxWorkers=2` kapsamında 2.899 test geçti.

### P7-T13as — Form denetimi ve yetkili önizlemeyi atanmış betiklere bağla
- [x] Durum
- Bağımlılık: P7-T10pa, P7-T13o, P7-T13aj, P7-T13am
- Referans: §2.3, `07 §4.1`, ADR 0914 ve ADR 1016
- Dosyalar: düzenleyici kataloğu, taslak denetimi, yönetim önizleme ve yanıt betik uçları, PostgreSQL HTTP sınaması
- Kabul kriterleri: Katalog atanmış blok ve doğrulayıcıları kaynaksız listeler. Taslak denetimi atanmış taslak ve bileşenlerini bulur. Yetkili önizleme güncel taslak sürümünü, yetkili yanıt düzenleyicisi özgün yayın kilidini kullanır. Eski revizyon, başka kuruluş, arşivli çalışma alanı ve köken dışı istek reddedilir. Hedef erişilemezken betik çalışma izni verilmez.
- İki veritabanlı HTTP provasında taslakta etkin doğrulayıcı, yanıt düzenleyicisinde özgün sürüm ve katalogda güncel blok görüldü. İlk HTML kaynak taşımadı. Eski revizyon, farklı kuruluş, köken dışı istek ve erişilemeyen hedef doğrulandı. Üç ortak PostgreSQL sınaması ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13at — Yönetilen yanıt düzenlemelerini atanmış veritabanına kaydet
- [x] Durum
- Bağımlılık: P7-T13af, P7-T13am
- Referans: §2.3, `07 §4.6`, ADR 1017
- Dosyalar: yanıt düzenleme bağlamı, seçenekleri, üstveri rotası ve PostgreSQL HTTP sınaması
- Kabul kriterleri: Düzenleyici atanmış özgün yanıtı açar. Yetkili kullanıcı yeni değer ve üstveriyi doğru ETag ile kaydeder. Sabit doğrulayıcı değişen etkin betiğe rağmen çalışır. Anahtar ve hassas okuma denetimi birincilde kalır. Atama yalnız etkin yetkili üyeye yapılır. Hatalı, yetkisiz ve eski revizyonlar hedef kaydını değiştirmez.
- İki veritabanlı HTTP provasında korunan yanıt özgün yayınından açıldı. Değer, durum, etiket ve atama hedefte güncellendi. Kodun sabit doğrulayıcısı, şifreleme, revizyon ve kuruluş yalıtımı doğrulandı. İki ortak PostgreSQL sınaması ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13au — Birincil temizliği güncel veri konumuyla sınırla
- [x] Durum
- Bağımlılık: P7-T13r, P7-T13an
- Referans: §2.3, Faz 3 ve ADR 0342, 0444, 0924, 1018
- Dosyalar: birincil saklama işi, sahipsiz yükleme ve eski çıktı işçileri ve PostgreSQL sınamaları
- Kabul kriterleri: Birincil kuyruktaki mevcut aday taraması ve silmeden önceki kilitli denetim `shared` atama arar. Atama değişmişse kaynak kayıt ve özel nesne korunur. Ortak atamanın onaylı süreleri, hukuki saklama, sahiplik ve yeniden deneme davranışları devam eder.
- PostgreSQL provasında üç temizliğin eski atama altında dosya kaybı veya silme denemesi oluşturduğu doğrulandı. Düzeltme, aday seçimi ile silme arasında değişen atamada da nesneyi korudu. 15 PostgreSQL sınaması ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13av — Kuruluş betiği yönetimini atanmış veritabanına yönlendir
- [x] Durum
- Bağımlılık: P7-T10g, P7-T13o, P7-T13w
- Referans: §2.3, `07 §4.1`, ADR 0891, ADR 0896 ve ADR 1019
- Dosyalar: kuruluş kapsamı, betik taslak ve etkinleştirme uçları ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış hedefte liste, taslak, yeni sürüm ve etkinleştirme çalışır. Yetki ve denetim birincildedir. İstek tekrarı ikinci betik veya denetim kaydı üretmez. Eski ETag, yanlış kuruluş ve yetkisiz oturum kaynağa erişemez. Denetim betik kaynağı taşımaz.
- İki ayrı PostgreSQL veritabanıyla yönlendirme provası ve üç ortak veritabanı sınaması geçti. `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13aw — Form düzenleyicisinin özel görsellerini atanmış veritabanına kaydet
- [x] Durum
- Bağımlılık: P3-T05b2d3a, P7-T13ak, P7-T13an
- Referans: §2.3, `07 §4.4`, Faz 3 ve ADR 1020
- Dosyalar: çalışma alanı medya uçları, özel dosya bağlantısı, yapılandırılmış sunucu ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış formda görsel yüklenir, listelenir ve özel imzalı bağlantıyla açılır. Tekrar ikinci dosya veya olay üretmez. Yetki, arşivli çalışma alanı ve kuruluş sınırı korunur. Birincil kaynak kopyasına yazılmaz.
- İki ayrı PostgreSQL veritabanıyla yönlendirme provası ve iki ortak veritabanı sınaması geçti. `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13ay — Gelen kutusu üye seçimlerini atanmış yanıta bağla
- [x] Durum
- Bağımlılık: P3-T08d2, P3-T09d, P7-T13at
- Referans: §2.3, `07 §4.6`, ADR 1022
- Dosyalar: atama ve not üye listeleri, yapılandırılmış sunucu ve PostgreSQL sınaması
- Kabul kriterleri: Atama ve söz etme listesi atanmış form veya yanıtı bulur, birincilde etkin ve yanıtı okuyabilen üyeleri arar. Başka kuruluş, arşivli çalışma alanı ve uygun olmayan yanıt reddedilir. Not seçimi oturum sahibini sonuçtan çıkarır.
- İki ayrı PostgreSQL veritabanıyla yönlendirme provası ve ortak veritabanı sınaması geçti. `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13ax — Kuruluş veri kümelerini atanmış veritabanında yönet
- [x] Durum
- Bağımlılık: P7-T13av, P7-T13ag
- Referans: §2.3, `07 §4.6`, ADR 0416 ve ADR 1021
- Dosyalar: kuruluş veri kümesi ayar ve satır uçları ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış hedefin veri kümeleri ve satırları listelenir. Oluşturma, CSV içe aktarma, arşivleme ve geri açma orada çalışır. İstek tekrarı ek sürüm oluşturmaz, eski revizyon reddedilir. Birincil kuruluş üyeliğini ve iznini denetler. Kaynak veri ve olaylar korunur.
- İki ayrı PostgreSQL veritabanıyla yönlendirme provası ve iki ortak veritabanı sınaması geçti. `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13az — Form şablonu galerisini atanmış kaynağa bağla
- [x] Durum
- Bağımlılık: P2-T14d1, P7-T13al
- Referans: §2.7, `07 §4.4`, ADR 0265 ve ADR 1023
- Dosyalar: form şablonu liste ve ayrıntı uçları, yapılandırılmış sunucu ve PostgreSQL sınaması
- Kabul kriterleri: Galeri atanmış kuruluş şablonunu ve birincil sistem şablonlarını aynı listede, dil tercihi ve kararlı devam işaretiyle gösterir. Ayrıntı aynı kaynağa ulaşır. Eski kaynak kopyası görünmez. Birincil kuruluş üyeliğini ve çalışma alanını doğrular.
- İki ayrı PostgreSQL veritabanıyla yönlendirme provası ve ortak veritabanı sınaması geçti. `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13ba — Özel hedef olay işçisini güncel atamayla sınırla
- [x] Durum
- Bağımlılık: P7-T13z, P7-T13aa, P7-T13ab
- Referans: §2.7, `01 §3`, `03 §12`, ADR 0996, ADR 0997 ve ADR 1024
- Dosyalar: çekirdek olay konumu, dağıtıcı, teslimat ve iki veritabanı sınaması
- Kabul kriterleri: Özel hedefin dağıtım, işleme ve tekrar işlemleri birincilde eşleşen atamayı doğrular. Atama kilidi hedef işlemi boyunca tutulur. Atama kalkınca eski işçi yeni işi kabul etmez ve hedefteki kalıntıları değiştirmez. Denetim ve eklenti yetkisi birincilde kalır.
- İki ayrı PostgreSQL veritabanındaki prova, eski işçinin teslimi uygulamadığını ve güncel atamanın hedef işlemi boyunca kilitli kaldığını doğruladı. 18 çekirdek sınaması ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bb — Yeniden kullanılabilir blokları atanmış veritabanında yönet
- [x] Durum
- Bağımlılık: P2-T14a, P7-T13as, P7-T13av
- Referans: §2.7, `07 §4.4`, ADR 0263 ve ADR 1025
- Dosyalar: blok kitaplığı rotaları, yapılandırılmış sunucu ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış hedefin blokları ve sürümleri listelenir. Oluşturma, yeni sürüm ve arşivleme hedefte gerçekleşir. Eski revizyon reddedilir, istek tekrarı ikinci blok oluşturmaz. Birincil üyelik ve izin denetlenir. Kaynak kopyası korunur.
- İki ayrı PostgreSQL veritabanıyla yönlendirme provası ve ortak veritabanı sınaması geçti. `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bc — Form yorumlarını atanmış taslakla birlikte yönet
- [x] Durum
- Bağımlılık: P2-T15a, P7-T13p, P7-T13aj
- Referans: §2.7, `07 §4.4`, ADR 0258, ADR 0986 ve ADR 1027
- Dosyalar: yorum uçları, kayıtlar, yapılandırılmış sunucu ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış formda yorum, yanıt, sayaç ve çözüm işlemleri çalışır. Yetkiler ve yazar adları birincildedir. Aynı istek veya çözüm durumu ikinci değişiklik oluşturmaz. Başka kuruluş ve arşivli çalışma alanı reddedilir. Kaynak kopyası korunur.
- İki ayrı PostgreSQL veritabanıyla yönlendirme provası ve ortak veritabanı sınaması geçti. `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bd — Formun gerçek zamanlı değişikliklerini atanmış veritabanından al
- [x] Durum
- Bağımlılık: P2-T04, P7-T13af, P7-T13aj, P7-T13ba
- Referans: §2.7, `07 §1`, ADR 0383 ve ADR 1028
- Dosyalar: WebSocket geçidi, veritabanı bildirim taşıması, yanıt sayacı ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış hedefte kaydedilen taslak değişikliği ikinci WebSocket bağlantısına ulaşır. İlk yanıt sayacı ve yeni sayaç aynı hedefteki formdan gelir. Dinleyici yalnız doğrulanmış hedefi kullanır ve diğer kuruluş bağlantılarını uyandırmaz. API kapanırken dinleyiciler kapanır.
- İki ayrı PostgreSQL veritabanıyla üç sınama ve ortak veritabanıyla dört sınama geçti. `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13be — Atanmış formda birincil çalışma alanını kullan
- [x] Durum
- Bağımlılık: P1-T18e, P2-T18h, P7-T13ac, P7-T13al
- Referans: §2.7, `07 §4.4`, ADR 1029
- Dosyalar: çalışma alanı seçicileri, form oluşturma ve taşıma, çalışma alanı arşivi ve PostgreSQL sınaması
- Kabul kriterleri: Birincilde yeni oluşturulan iç içe çalışma alanı form seçicisine gelir, boş listesi açılır ve atanmış veritabanında form oluşturulabilir. Form kopyalama ve taşımada aynı etkin başvurular korunur. Etkin formu olan çalışma alanı arşivlenemez. Arşivli veya yetkisiz çalışma alanına atanmış veritabanında bile yazılamaz.
- Atanmış hedefin üç, ortak veritabanının iki sınaması ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bf — Olayların ürettiği işleri sahip veritabanının kuyruğuna yaz
- [x] Durum
- Bağımlılık: P7-T13aa, P7-T13ab, P7-T13ba
- Referans: §2.7, `01 §3`, Faz 1 §2.6, ADR 0997 ve ADR 1030
- Dosyalar: çekirdek olay işleyicisi, sunucunun iş kuyruğu tüketicileri ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış hedefin işleyicisi bir olaydan yeni iş ürettiğinde hedefin pg-boss kuyruğunu kullanır. Birincil kuyruk değişmez. Doğrudan ve ortak kullanım aynı işi ve tekrar sözleşmesini korur.
- İki ayrı PostgreSQL veritabanında üç sınama, ortak kullanımda 39 sınama ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bg — Yanıtın akış çalıştırmalarını atanmış veritabanından oku
- [x] Durum
- Bağımlılık: P6-T12, P6-T12a, P7-T13aj, P7-T13at
- Referans: §2.7, `07 §4.9`, ADR 0760 ve ADR 1031
- Dosyalar: yanıt akış rotaları, yapılandırılmış sunucu ve PostgreSQL sınaması
- Kabul kriterleri: Yalnız atanmış hedefteki çalıştırmalar ve elle başlatılabilir yayınlar listelenir. Ayrıntı çalıştırmaya sabitlenmiş sürümün adını verir. Birincildeki geçerli kuruluş, çalışma alanı ve iki izin her iki okumada doğrulanır. Başka kuruluş ve arşivli çalışma alanı kayıtları görmez.
- İki ayrı PostgreSQL veritabanında üç sınama, ortak kullanımda üç sınama ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bh — Yanıtın teslim durumunu atanmış veritabanından oku
- [x] Durum
- Bağımlılık: P3-T11b2b, P7-T13aj, P7-T13z
- Referans: §2.7, `07 §4.6`, ADR 0388 ve ADR 1032
- Dosyalar: bildirim teslim özeti, yapılandırılmış sunucu ve PostgreSQL sınaması
- Kabul kriterleri: Alındı ve ekip e-posta durumları atanmış hedefin olay ve teslim kayıtlarından gelir. Birincilin eski teslimi sonucu değiştirmez. Güncel `submissions:read` ve etkin çalışma alanı birincilde denetlenir. Adres ve gövde yanıta eklenmez.
- İki ayrı PostgreSQL veritabanında üç sınama, ortak kullanımda iki sınama ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bi — Üyenin görev kutusunu atanmış veritabanından oku
- [x] Durum
- Bağımlılık: P6-T04b, P7-T13aj, P7-T13at
- Referans: §2.7, `07 §4.9`, ADR 0747 ve ADR 1033
- Dosyalar: iş akışı görev listesi, yapılandırılmış sunucu ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış hedefin açık ve tamamlanan görevleri geçerli çalışma alanı, üye, rol ve yanıt izniyle listelenir. Birincilde rol değiştiğinde eski gruba ait açık görev görünmez. Arşivli çalışma alanı ve başka kuruluş görünmez. Yanıt ve form filtreleri korunur.
- İki ayrı PostgreSQL veritabanında üç sınama, ortak kullanımda bir sınama ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bj — İş akışı başlatma, iptal ve yeniden denemeyi atanmış hedefe yaz
- [x] Durum
- Bağımlılık: P6-T03h, P6-T03i, P6-T12, P7-T13bf, P7-T13bg
- Referans: §2.7, `07 §4.9`, ADR 0750, ADR 0763 ve ADR 1034
- Dosyalar: iş akışı çalıştırma uçları, yayımlanmış koşul ortamı ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış hedefteki yanıttan elle başlatma, açık çalıştırmayı iptal ve aynı yayımdaki adımı yeniden deneme doğru hedefte kayıt ve olay üretir. Tekrar aynı işi üretmez. Güncel kuruluş, çalışma alanı, izin ve koşul ayarları birincilde doğrulanır.
- İki ayrı PostgreSQL veritabanında üç sınama, ortak kullanımda üç sınama ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti. Atanmış hedefin farklı saat dilimi, ortak yetkiyle başlatılan koşulu değiştirmedi.

### P7-T13bk — Üye görev kararlarını atanmış veritabanına kaydet
- [x] Durum
- Bağımlılık: P6-T04b, P6-T04d, P7-T13at, P7-T13bf
- Referans: §2.7, `07 §4.9`, ADR 0747, ADR 0828 ve ADR 1035
- Dosyalar: tek ve toplu görev kararı, yanıt düzenleme, adım çağrısı, yapılandırılmış sunucu ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış hedefteki açık görevde karar ve izinli korumalı yanıt düzenlemesi aynı işlemde gerçekleşir. Etkin üyelik, rol, çalışma alanı, izin ve anahtar yetkisi birincilde doğrulanır. Geçersiz düzenleme ve izinsiz görev yazılmaz. Toplu karar kendi hedefinde tüm istekle birlikte tamamlanır.
- İki ayrı PostgreSQL veritabanında üç sınama, ortak kullanımda üç sınama ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti. Atanmış hedefin korumalı düzenlemesinde değer ve karar birlikte kaydedildi.

### P7-T13bl — Eski birincil akış işini güncel atamayla sınırla
- [x] Durum
- Bağımlılık: P6-T03h, P7-T13ba, P7-T13bf
- Referans: §2.7, `01 §3`, ADR 0997 ve ADR 1036
- Dosyalar: iş akışı işçisi, yapılandırılmış sunucu ve PostgreSQL sınaması
- Kabul kriterleri: Birincil kuyrukta kalmış adım, zamanlayıcı veya ilerleme işi, kuruluş atanmış hedefe geçtiğinde kaynak çalıştırmayı ve olayları değiştirmez. Etkin ortak kuruluşun işi çalışır. Atama işlem sonuna kadar kilit altında doğrulanır.
- İki ayrı PostgreSQL veritabanında eski işin atlandığı ve etkin ortak işin bitene kadar atamayı kilitlediği doğrulandı. Birleşik üç PostgreSQL sınaması, ortak kullanımda üç sınama ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bm — Üye görevinin devrini atanmış veritabanına kaydet
- [x] Durum
- Bağımlılık: P6-T04c, P7-T13ay, P7-T13bi
- Referans: §2.7, `07 §4.9`, ADR 0751 ve ADR 1037
- Dosyalar: iş akışı görev devri, yapılandırılmış sunucu ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış hedefin açık görevi, birincilde etkin ve yanıta yetkili üyeye devredilir. Görev ve olay tek hedef işleminde yazılır. İlk görev sahibi erişimini kaybeder. Başka kuruluş ve arşivli çalışma alanı reddedilir, aynı hedef ikinci olay üretmez.
- İki ayrı PostgreSQL veritabanında uygun alıcı, devir, yetki kaybı ve tek olay doğrulandı. Birleşik üç PostgreSQL sınaması, ortak kullanımda üç sınama ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bn — Otomatik akış koşullarında birincil kuruluş ayarlarını kullan
- [x] Durum
- Bağımlılık: P6-T03e, P7-T13ab, P7-T13ba, P7-T13bj
- Referans: §2.7, `01 §3`, ADR 0999 ve ADR 1038
- Dosyalar: iş akışı tetikleyicisi ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış hedefin olayı, hedefteki sabit yayından ve yanıttan bir çalışma başlatır. Saat dilimi ve etkin eklentiler birincilden gelir. Birincilde arşivlenen çalışma alanında otomatik çalıştırma oluşmaz. Aynı olay yalnız tek çalıştırma oluşturur.
- İki ayrı PostgreSQL veritabanında birincil saat dilimi, arşiv denetimi ve tek çalıştırma doğrulandı. Birleşik üç fiziksel hedef sınaması, üç e-posta sınaması ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bo — Atanmış hedefin ekip e-postasını birincil yetkiyle gönder
- [x] Durum
- Bağımlılık: P3-T11b2, P7-T13ab, P7-T13bh
- Referans: §2.7, `07 §4.6`, ADR 0387 ve ADR 1039
- Dosyalar: ekip teslim planı, bildirim kaynağı ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış yayının ekip alıcıları birincil üyelikten seçilir. Teslim anında üyelik ve yanıt izni yeniden doğrulanır. Geçerli marka rengi, kuruluş adı, kurulum adresi ve SMTP ayarı birincilden gelir. Olaylar atanmış hedefe yazılır. Arşivli çalışma alanı yeni teslim üretmez.
- İki gerçek PostgreSQL veritabanında geçerli ekip adresi, üyeliği kaldırılan kişinin atlanması ve birincil marka doğrulandı. Birleşik üç fiziksel hedef sınaması, üç e-posta sınaması ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bp — Atanmış hedefin iş akışı işini birincil yetkiyle çalıştır
- [x] Durum
- Bağımlılık: P6-T04f, P7-T13bj, P7-T13bk, P7-T13bl
- Referans: §2.7, `01 §3`, ADR 0746 ve ADR 1040
- Dosyalar: iş akışı çalışma zamanı, görev ve eskalasyon ataması, gözden geçirme, yanıt üstverisi ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış veritabanındaki çalışma girdisi hedefte göreve dönüşür. Güncel üye, rol, çalışma alanı, eklenti ve kuruluş ayarı birincilden okunur. Yanıt, veri kümeleri ve takvim hedefte kalır. Atama değişmişse önceki hedef bir etki üretmez.
- İki ayrı PostgreSQL veritabanında atanmış görevin doğru üyeye açılması ve geçersiz atamanın atlanması doğrulandı. Üç fiziksel hedef sınaması, dört ortak iş akışı sınaması ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bq — Atanmış hedefin alındı e-postasını birincil yetkiyle gönder
- [x] Durum
- Bağımlılık: P3-T11b1, P7-T13ab, P7-T13bo
- Referans: §2.7, `07 §4.6`, ADR 1041
- Dosyalar: alındı e-postası, korumalı alıcı denetimi ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış hedefteki korumalı alıcı ve özgün yayınla alındı gönderilir. Alıcı okuma kaydı, kuruluş markası, kurulum adresi ve SMTP ayarı birincili kullanır. Teslim sonucu hedefte kalır. Birincilde arşivlenen çalışma alanından alındı gönderilmez.
- Dört PostgreSQL bildirim sınaması birincil marka ve denetim, atanmış teslim sonucu, tekrar ve arşiv denetimini doğruladı. `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13br — Atanmış hedefin saklama kilidi geçmişini oku
- [x] Durum
- Bağımlılık: P7-T09e, P7-T13q, P7-T13aj
- Referans: §2.5, §2.7, `07 §4.1`, ADR 0907 ve ADR 1042
- Dosyalar: saklama kilidi yönetim uçları, kuruluş yönetim yardımcısı, yapılandırılmış sunucu ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış hedef açık ve bırakılmış kilitlerin listesini ve ayrıntısını sağlar. Yalnız birincilde etkin ve güncel `gdpr:manage` yetkili kuruluş oturumu okuyabilir. Liste gerekçeyi içermez. Hedefte bulunmayan kilit, birincilde kalmış bir satırdan okunmaz.
- PostgreSQL'de ortak kullanım ve ayrı hedef olmak üzere iki sınama geçti. Ayrı hedefte gerekçe erişimi, yetki iptali ve eski birincil kayıt doğrulandı. `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bs — Kayıtlı gelen kutusu görünümlerini atanmış hedefte yönet
- [x] Durum
- Bağımlılık: P3-T08d1, P3-T08d4, P7-T13p, P7-T13am
- Referans: §2.7, `07 §4.6`, ADR 0370, ADR 0378 ve ADR 1043
- Dosyalar: kayıtlı görünüm yönetimi, yapılandırılmış sunucu ve PostgreSQL sınaması
- Kabul kriterleri: Liste, ayrıntı ve değişiklikler atanmış form ve görünüm kayıtlarını kullanır. Birincil kuruluş üyeliğini, çalışma alanını, yetkileri ve etkin eklentileri doğrular. Kişisel görünümler sahibine bağlı kalır. Oluşturma tekrarları, güncel ETag denetimi ve kaldırma denetimi korunur.
- Atanmış hedefte liste, özel görünüm oluşturma ve tekrar, düzenleme, kaldırma ve birincil denetim doğrulandı. Üç ayrı hedef sınaması, bir ortak kullanım sınaması ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bt — Atanmış hedefin iş akışı kuyruğunu işçi sürecinde yönet
- [x] Durum
- Bağımlılık: P7-T13b, P7-T13d, P7-T13bp
- Referans: §2.7, `01 §3`, ADR 1040 ve ADR 1044
- Dosyalar: işçi süreci, hedef bağlantısı ve PostgreSQL sınaması
- Kabul kriterleri: Standart işçi süreci birincilde etkin atanan hedefin sahipliğini doğrular ve o hedefteki kuyruktan iş akışı girdisini işler. Hedefi değişen veya askıya alınan kuruluş için etki üretmez. Eksik ya da başka kuruluşa ait hedef işlenmez. Kapanış tüm işçi ve bağlantıları durdurur.
- PostgreSQL provasında normal işçi hedef kuyruğundan görev açtı. Yanlış hedef ataması kuyruğu kapattı, bekleyen iş doğru atama dönünce işlendi. Üç ayrı hedef sınaması ve `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bu — Eski ortak gizlilik işini atama değişikliğinde durdur
- [x] Durum
- Bağımlılık: P7-T09d, P7-T13a, P7-T13ba
- Referans: §2.5, §2.7, `07 §4.1`, ADR 0905 ve ADR 1045
- Dosyalar: gizlilik silme işçisi ve PostgreSQL sınaması
- Kabul kriterleri: Birincilde bekleyen silme işi kuruluşun artık ortak veritabanında olmadığını gördüğünde yanıt, dosya, ilerleme veya denetimi değiştirmez. Devam adımı ve en son hata kaydı da yerleşimi yeniden doğrular. Dosya işlemi bitene kadar atama kilitli kalır. Ortak kuruluşun onaylı işi, saklama kilidine uyarak devam eder.
- PostgreSQL provasında ayrı atamadan sonra yeni ve yarım kalmış iş dosya kaldırmadı. Ortak iş özel dosyaya erişirken eşzamanlı atama kilidi reddedildi. Üç silme ve saklama kilidi sınaması ile `pnpm verify --maxWorkers=2` 2.899 testle geçti.

### P7-T13bv — Elle form arşivleme ve yanıt gizlemede atanmış kilitleri uygula
- [x] Durum
- Bağımlılık: P7-T09b, P7-T13am, P7-T13br
- Referans: §2.5, §2.7, `07 §4.1` ve `07 §4.6`, ADR 0903 ve ADR 1046
- Dosyalar: form ve yanıt kaldırma uçları, saklama kilidi denetimi ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış form ve yanıt için güncel çalışma alanı yetkisi ve revizyon gerekir. Hedefteki etkin form veya yanıt kilidi kaldırmayı engeller ve ret birincilde denetlenir. Kilit bırakıldığında form arşivlenir, yanıt gizlenir ve atanmış hedefteki olay kaydedilir.
- Ortak ve ayrı veritabanı sınamalarında açık kilit engeli ve birincil denetim doğrulandı. Bırakma sonrası hedefte bir arşivleme ve iki gizleme olayı yazıldı. `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bw — Saklama kilidini atanmış hedefte aç ve bırak
- [x] Durum
- Bağımlılık: P7-T09e, P7-T13q, P7-T13br, P7-T13bv
- Referans: §2.5, §2.7, `07 §4.1`, ADR 0907, ADR 0999 ve ADR 1047
- Dosyalar: saklama kilidi yönetim uçları, çekirdek olay ve denetim kayıtları, PostgreSQL sınaması
- Kabul kriterleri: Yönetici yalnız atanmış hedefteki forma veya yanıta kilit açar ve güncel ETag ile bırakır. Tekrar aynı hedefte kayıt veya olay çoğaltmaz. Birincil denetim zinciri hedef kimliği ve aktörü taşır. Gerekçe olay ve denetim kaydına girmez. Yanıt kilidi oluşturulurken ait olduğu formun arşivlenmesi sıraya alınır.
- Dört PostgreSQL sınaması oluşturma, tekrar, bırakma, birincil denetim, özel gerekçe ve form kilidi sırasını doğruladı. `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bx — Atanmış hedefin olay ve iş akışı kuyruklarını birlikte çalıştır
- [x] Durum
- Bağımlılık: P7-T13ba, P7-T13bf, P7-T13bn, P7-T13bo, P7-T13bq, P7-T13bt
- Referans: §2.7, `01 §3`, `06 §6.2`, ADR 0999 ve ADR 1049
- Dosyalar: çekirdek olay işçisi, atanmış hedef işçileri ve PostgreSQL sınaması
- Kabul kriterleri: Standart işçi atanmış outbox olayını hedef kuyruğuna gönderir ve orada iş akışı işine dönüştürür. Doğrulanmış tüketiciler çalışır. Kalan tüketicilerin iletileri hedef kuyruğunda bekler. Kuruluş ataması değiştiğinde yeni etki uygulanmaz ve kapanış hedef abonelikleri ile bağlantıları durdurur.
- Üç ayrı hedef sınaması gerçek outbox olayından görev oluştuğunu, belge tesliminin hedefte beklediğini ve hatalı atamada işçilerin kapandığını doğruladı. Dört çekirdek işçisi sınaması ve `pnpm verify --maxWorkers=2` ile 2.900 test geçti.

### P7-T13by — Tamamlanmış gizlilik arşivini atanmış hedeften indir
- [x] Durum
- Bağımlılık: P7-T13r, P7-T13s, P7-T13an
- Referans: §2.5, §2.7, `07 §4.6`, ADR 0989 ve ADR 1048
- Dosyalar: gizlilik arşivi bağlantısı ve indirme, yapılandırılmış sunucu ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış hedefin tamamlanmış arşivi güncel dosya üstverisiyle indirilebilir. Kuruluş izni ve korumalı veri kapsamı birincilde yeniden doğrulanır. Yetki iptalinde önceki bağlantı çalışmaz. Hedefte süresi dolan arşiv birincildeki bir satırla açılamaz.
- PostgreSQL'de ortak ve ayrı arşiv indirmesi geçti. Ayrı dosyanın baytları doğrulandı. İzin iptali eski bağlantıyı kapattı ve eski birincil kayıt süresi dolan arşivi açmadı. `pnpm verify --maxWorkers=2` ile 2.899 test geçti.

### P7-T13bz — Eski ortak webhook işinin gönderimini durdur
- [x] Durum
- Bağımlılık: P7-T13a, P7-T13m, P7-T13ba
- Referans: §2.7, `07 §5.1`, ADR 0401 ve ADR 1050
- Dosyalar: birincil webhook işçisi ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış kuruluşun birincilde kalmış webhook teslimi yeni iş oluşturmaz. Önceden kuyruğa alınmış iş hedefe istek göndermez ve deneme kaydını değiştirmez. Etkin ortak teslim sırasında atama işlem sonuna kadar kilitli kalır. Ortak teslimin imzalı gövdesi ve tekrar davranışı korunur.
- PostgreSQL sınamasında atama kilidi, imzalı etkin teslim ve atama sonrası eski işin atlanması doğrulandı.

### P7-T13ca — Özel veritabanının bütün çevrimdışı kopyasını tek komutla hazırla
- [x] Durum
- Bağımlılık: P7-T13v, P7-T13x
- Referans: §2.7, `01 §3`, ADR 0992 ve ADR 1051
- Dosyalar: kurulum CLI'ı, İngilizce kendi sunucunda kurulum rehberi ve PostgreSQL sınaması
- Kabul kriterleri: `tenant-database copy-all --offline` hedefin sahipliğini, migration ve tablo envanterini denetler. Mevcut kopya adımlarını bağımlılık sırasıyla çağırır, ardından tüm kopyayı doğrular. Tekrar aynı sonucu verir. Çakışmada aşama ve tabloyu bildirir. Kaynak yönlendirme veya hedef etkinleştirme yapmaz.
- İki PostgreSQL veritabanında tam kopya, güvenli tekrar, çakışma raporu ve değişmeyen atama doğrulandı.

### P7-T13cb — Taşınmış PDF'nin doğrulamasını atanmış kayıttan oku
- [x] Durum
- Bağımlılık: P4-T10d, P7-T13s, P7-T13an
- Referans: §2.7, `07 §4.7`, ADR 0503 ve ADR 1052
- Dosyalar: genel belge doğrulama uçları, yapılandırılmış sunucu ve PostgreSQL sınaması
- Kabul kriterleri: Birincilde bilinen doğrulama kodu, geçerli kuruluş ataması üzerinden hedefin güncel belge, yanıt ve marka logosunu çözer. Kuruluş adı birincilde kalır. İptal edilen, anonimleştirilen veya hedefte bulunmayan belge için eski birincil kayıt kullanılmaz. Özet karşılaştırması aynı hedefi kullanır.
- PostgreSQL sınaması güncel hedef belgesi, karma karşılaştırması ve iptali doğruladı. Bütünleşik yerel doğrulamada 2.900 test geçti.

### P7-T13cc — Eski ortak PDF işinin yayımlamasını durdur
- [x] Durum
- Bağımlılık: P4-T11b, P7-T13a, P7-T13s
- Referans: §2.7, `07 §4.7`, ADR 0483 ve ADR 1054
- Dosyalar: PDF üretim işçisi ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış kuruluşun birincilde kalmış PDF işi çıktı üretmeye başlamaz ve başarısızlık kaydı yazmaz. Render hazırlanırken değişen atama birincilde dosya ve PDF yayımını engeller. Ortak kuruluşun geçerli işi mevcut sürüm ve yetki denetimleriyle tamamlanır.
- PostgreSQL sınamasında eski iş ve render sırasında değişen atama yayımı durdurdu. Normal iş yeniden denemede tamamlandı. `pnpm verify --maxWorkers=2` ile 2.900 test geçti.

### P7-T13cd — Taşınan özel PDF'leri atanmış veritabanından yönet
- [x] Durum
- Bağımlılık: P7-T13cb, P7-T13s, P4-T10a
- Referans: §2.7, `07 §4.7`, ADR 0481, ADR 0485 ve ADR 1055
- Dosyalar: özel belge uçları, olay denetimi ve PostgreSQL sınaması
- Kabul kriterleri: Liste, ayrıntı, raster önizleme ve imzalı indirme güncel atanmış belgeyi kullanır. Birincil kuruluş üyeliği ve çalışma alanı doğrulanır. İptal hedefte kaydedilir, birincilde bir kez denetlenir ve eski indirme bağlantısını kapatır. Henüz yönlendirilmemiş üretim atanmış listede kullanılabilir görünmez.
- Atanmış ve ortak belge uçları, iptal ve denetim tekrarındaki tekilleştirme PostgreSQL sınamasında geçti. `pnpm verify --maxWorkers=2` ile 2.900 test geçti.

### P7-T13ce — Webhook ayarlarını ve teslim geçmişini atanmış hedeften yönet
- [x] Durum
- Bağımlılık: P7-T13m, P7-T13bz
- Referans: §2.7, `07 §5.1`, ADR 0983 ve ADR 1056
- Dosyalar: webhook yönetim ve geçmiş uçları, yapılandırılmış sunucu ve PostgreSQL sınamaları
- Kabul kriterleri: Uç ayarı, form kapsamı, teslim geçmişi ve yeniden teslim talebi güncel atanmış veritabanına bakar. İzin ve imza sırrı birincilde kalır. Aynı yaratma isteği aynı uç ve anahtarı döndürür. Düzenleme ve yeniden teslim ortak veritabanındaki eski kopyayı değiştirmez.
- PostgreSQL sınamasında atanmış ayarlar, yeniden teslim ve birincil kayıt geri alındığında oluşturma tekrarının imza anahtarını yeniden kurması geçti. `pnpm verify --maxWorkers=2` ile 2.900 test geçti.

### P7-T13cf — Webhook teslimini atanmış hedefin kuyruğunda çalıştır
- [x] Durum
- Bağımlılık: P7-T13bx, P7-T13bz
- Referans: §2.7, `07 §5.1`, ADR 0401, ADR 0404 ve ADR 1057
- Dosyalar: webhook planlama, gönderim, sahip bildirimi ve yapılandırılmış işçi
- Kabul kriterleri: Atanmış hedefin olayı, teslimi ve denemesi yalnız o hedefte işlenir. İmza sırrı ve sahipler birincilde çözülür. Etkin atama gönderim boyunca kilitli kalır. Sahiplik değiştiğinde önceden kuyruğa alınmış iş istek göndermez.
- Atanmış işçi gerçek pg-boss kuyruğuyla teslimi hedefte planladı. İmza anahtarı, atama kilidi, güncel sahip bildirimi ve tek bağlantıda hook yürütmesi PostgreSQL sınamasında geçti.

### P7-T13cg — PDF doğrulama kodunu kurulumda kalıcı olarak ayır
- [x] Durum
- Bağımlılık: P7-T13cb, P7-T13cc
- Referans: §2.7, `03 §9.1`, `07 §4.7`, ADR 0500 ve ADR 1058
- Dosyalar: çekirdek migration, Drizzle, taşıma envanteri, PDF yayım ve doğrulama, PostgreSQL sınaması
- Kabul kriterleri: Önceki kodlar kurulum dizinine gider ve yeni PDF'ler aynı kimlik için aynı kodu ayırır. Kod kuruluş ve belge kimliğine bağlıdır. Doğrulama, birincilde belge satırı bulunmasa da etkin atanmış hedefteki tam kayda ulaşır. Başka bir belge aynı kodu alamaz ve yalnız ayrılmış kod PDF döndürmez.
- Önceki şemadan yükseltme, birincilde belge satırı olmayan hedef, çakışma ve aynı işin tekrarında kodun korunması PostgreSQL sınamasında geçti.

### P7-T13ch — Katılımcı alındı PDF'sini atanmış hedeften sun
- [x] Durum
- Bağımlılık: P7-T13ae, P7-T13cd
- Referans: §2.7, `07 §4.7`, ADR 1059
- Dosyalar: katılımcı PDF uçları, yapılandırılmış sunucu ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış hedefin alındı PDF durumu ve imzalı indirmesi aynı geçerli oturum belirtecini gerektirir. Hedefte PDF iptal edilir veya oturum sona ererse eski bağlantı erişimi kapatır. Arşivlenmiş birincil çalışma alanı dosya vermez.
- Ortak ve atanmış katılımcı indirmeleri, iptal ve oturum sonu PostgreSQL sınamasında geçti. Süre sonu, uygulama ve PostgreSQL saat hassasiyetinden bağımsız geçmiş bir zamanla sınandı.

### P7-T13ci — Form editöründe atanmış baskı şablonlarını listele
- [x] Durum
- Bağımlılık: P7-T13be, P4-T05d
- Referans: §2.7, `07 §4.7`, ADR 0508 ve ADR 1060
- Dosyalar: baskı şablonu seçenekleri ucu, yapılandırılmış sunucu ve PostgreSQL sınaması
- Kabul kriterleri: Seçenekler atanmış form, ortak şablonlar ve güncel arşiv durumundan gelir. Birincil çalışma alanı, izin ve etkin eklentiler seçilebilir türleri belirler. Eski birincil şablonlar listeye karışmaz.
- Baskı şablonu seçenekleri güncel hedefi kullandı ve birincilde çalışma alanı kapanınca erişim kesildi. Bütünleşik yerel doğrulamada 2.900 test geçti.

### P7-T13cj — Atanmış formun PDF provasını güncel taslaktan aç
- [x] Durum
- Bağımlılık: P7-T13be, P7-T13cd, P4-T05d
- Referans: §2.7, `07 §4.7`, ADR 0521 ve ADR 1061
- Dosyalar: taslak ve şablon provası, belge öğeleri ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış taslak revizyonu ve yayımlanmış şablon güncel hedefte okunur. Şablon, kaynak dosya, marka görseli ve izinli örnek yanıt aynı hedefe aittir. Kuruluş adı, çalışma alanı, izinler ve PDF sağlayıcısı birincilden çözülür. Artakalan birincil kayıt ya da yeni PDF işi kullanılmaz.
- Atanmış taslak revizyonu ve kayıtlı yanıt PDF provaları, etkin eklenti ve arşivlenmiş çalışma alanı PostgreSQL sınamasında geçti. Bütünleşik yerel doğrulamada 2.900 test geçti.

### P7-T13ck — PDF şablonlarını atanmış veritabanında yayımla ve arşivle
- [x] Durum
- Bağımlılık: P7-T13s, P7-T13ci, P4-T08n2
- Referans: §2.7, `07 §4.7`, ADR 0520, ADR 0553 ve ADR 1062
- Dosyalar: PDF şablonu yönetim uçları ve PostgreSQL sınaması
- Kabul kriterleri: Liste, ayrıntı ve sürüm yazımları atanmış hedefi kullanır. Birincil çalışma alanı ve etkin sağlayıcı denetlenir. Yayımlama, arşivleme ve geri açma güncel ETag'i ister. Tekrar aynı hedef şablonu döndürür ve birincilde yeni sürüm bırakmaz.
- Doğrulanmış iki PostgreSQL veritabanında ilk yayın, yeniden deneme, sonraki sürüm, eski ETag, arşiv ve geri açma sınandı.

### P7-T13cl — PDF işini atanmış veritabanının kuyruğunda üret
- [x] Durum
- Bağımlılık: P7-T13bx, P7-T13cc, P7-T13cg, P7-T13cj
- Referans: §2.7, `07 §4.7`, ADR 0483, ADR 1058 ve ADR 1063
- Dosyalar: PDF işçisi, atanmış kuyruk ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış PDF işi güncel üyelik, çalışma alanı, sağlayıcı ve kurulum adresini birincilden çözer. Yanıt, şablon, çıktı ve olay hedefe aittir. Atama değişikliği yayımı ve başarısızlık kaydını durdurur. Aynı işin doğrulama kodu tekrar kullanılır.
- PostgreSQL üzerinde iş ve aynı doğrulama koduyla yeniden deneme geçti. Yapılandırılmış sunucu atanmış pg-boss kuyruğunu tüketti. Bütünleşik yerel doğrulamada 2.900 test geçti.

### P7-T13cm — Atanmış hedefin özel dosya taramasını çalıştır
- [x] Durum
- Bağımlılık: P7-T13ao, P7-T13bx
- Referans: §2.7, `07 §4.5`, ADR 0358, ADR 1012 ve ADR 1064
- Dosyalar: özel dosya tarama olayı ve PostgreSQL sınaması
- Kabul kriterleri: Karantina taraması, hedefin dosya durumu, özel nesnesi ve bütünlük özetini kullanır. Şifreli dosya anahtarı birincilde çözülür. Yalnız geçerli atamanın olay dağıtıcısı işi tüketir. Sonuç ve takip olayı yalnız hedefe yazılır.
- İki PostgreSQL veritabanında şifreli ek birincil anahtarla tarandı. Dosya sonucu ve kabul olayı yalnız hedefte yazıldı.

### P7-T13cn — Belgeler sekmesinden atanmış PDF işi oluştur ve izle
- [x] Durum
- Bağımlılık: P7-T13cd, P7-T13cl
- Referans: §2.7, `07 §4.7`, ADR 0483, ADR 0561 ve ADR 1065
- Dosyalar: PDF üretim ve durum uçları, belge listesi ve PostgreSQL sınaması
- Kabul kriterleri: Belgeler listesindeki üretim durumu etkin sağlayıcıyı birincilde doğrular. Oluşturma, yeniden üretim ve iş durumu güncel hedefi kullanır. Aynı istek yine aynı işi döndürür. PDF/A kuruluş ayarı ve istek yapanın güncel izinleri birincilden okunur.
- Ortak ve atanmış PDF oluşturma, tekrar, iş durumu, yeniden üretim ve PDF/A seçimi PostgreSQL sınamasında geçti. Bütünleşik yerel doğrulamada 2.900 test geçti.

### P7-T13co — Atanmış katılımcı yanıtından alındı PDF işi oluştur
- [x] Durum
- Bağımlılık: P7-T13ae, P7-T13ch, P7-T13cl
- Referans: §2.7, `07 §4.7`, Faz 4 alındı PDF'si ve ADR 1066
- Dosyalar: katılımcı gönderimi, alındı PDF işi ve PostgreSQL sınaması
- Kabul kriterleri: Yayımlanmış onaya bağlı PDF işi yanıtla aynı hedefe yazılır. Sağlayıcı ve kuruluş PDF/A ayarı birincilde çözülür. Tekrar aynı yanıtı ve işi kullanır. İş tamamlanınca aynı oturum özel PDF'yi indirir.
- Atanmış hedefin katılımcı HTTP gönderimi aynı yanıtı ve işi döndürdü. PDF üretimi ve imzalı oturum indirmesi PostgreSQL sınamasında geçti. Bütünleşik yerel doğrulamada 2.900 test geçti.

### P7-T13cp — Atanmış iş akışının PDF adımını üret
- [x] Durum
- Bağımlılık: P7-T13bp, P7-T13cl
- Referans: §2.7, `07 §4.7`, Faz 4 iş akışı belgesi ve ADR 1067
- Dosyalar: iş akışı PDF adımı ve PostgreSQL sınaması
- Kabul kriterleri: Yayımlayan kimliğin güncel izni ve PDF sağlayıcısı birincilde çözülür. İş, yanıt ve akışla aynı hedefe yazılır. Adım tekrarında ikinci belge işi oluşmaz. Yetki iptalinde veya akış kapandığında çıktı yayımlanmaz.
- Paylaşılan ve atanmış PostgreSQL hedeflerinin ikisinde de üretim, tekrar ve sonradan kaldırılan yetki sınamaları geçti. Bütünleşik yerel doğrulamada 2.900 test geçti.

### P7-T13cq — Yerleşim PDF kaynağını atanmış hedefte yönet
- [x] Durum
- Bağımlılık: P7-T13ck, P7-T13cm, P4-T08n1
- Referans: §2.7, `07 §4.7`, ADR 0544 ve ADR 1068
- Dosyalar: PDF kaynak uçları, özel yükleme ve PostgreSQL sınaması
- Kabul kriterleri: Yükleme, liste, inceleme ve özel sayfa görüntüsü atanmış formun kaynağını kullanır. İzinler ve etkin sağlayıcılar birincilde doğrulanır. Aynı yükleme isteği ikinci dosya bırakmaz. Diğer form, karantina ve bozulmuş içerik mevcut kontrollerle reddedilir.
- Paylaşılan ve atanmış PostgreSQL hedeflerinde yükleme, tekrar, kapsam ve bozuk dosya sınamaları geçti. Genel doğrulamada 2.900 test geçti.

### P7-T13cr — Atanmış toplu belge işlerini üret ve indir
- [x] Durum
- Bağımlılık: P7-T13cl, P7-T13cn, P4-T11g3
- Referans: §2.7, `07 §4.7`, ADR 0574 ve ADR 1069
- Dosyalar: PDF paketi istekleri, çalışanları ve PostgreSQL sınamaları
- Kabul kriterleri: Seçim veya filtre, paket ve idempotency kaydıyla aynı hedefte açılır. Etkin izin, çalışma alanı, sağlayıcı ve PDF/A ayarı birincilden çözülür. Atanmış kuyruk özel PDF veya ZIP yayımlar ve imzalı indirme güncel erişimi doğrular. Ataması değişmiş bir iş sonucu yazamaz.
- PostgreSQL'de sekiz belge testi, üç fiziksel hedef sınaması ve genel doğrulamada 2.900 test geçti. Atanmış paket hem birleştirilmiş PDF hem ZIP üretti. Eski atamada iş sonucu yazılmadı.

### P7-T13cs — Atanmış yanıtları dışa aktar ve özel çıktıyı indir
- [x] Durum
- Bağımlılık: P7-T13s, P7-T13bv, P3-T10c2c1
- Referans: §2.7, `07 §4.6`, ADR 0440 ve ADR 1070
- Dosyalar: anlık dışa aktarma uçları, işçi, yanıt seçimi ve PostgreSQL sınamaları
- Kabul kriterleri: Atanmış isteğin işi, olayı ve çıktısı aynı hedefte kalır. Çalışma alanı, güncel yetki ve etkin biçimler birincilden çözülür. İstek tekrarında aynı iş döner. İzin iptali veya çıktı süresinin dolması indirmeyi engeller. Ataması değişen deneme çıktı yayımlamaz.
- Dört PostgreSQL senaryosu, üç fiziksel hedef sınaması ve genel doğrulamada 2.900 test geçti. Ataması değişen deneme çıktı yayımlamadı.

### P7-T13ct — Atanmış iş akışının webhook adımını teslim et
- [x] Durum
- Bağımlılık: P7-T13bp, P7-T13cf
- Referans: §2.7, `07 §4.8`, ADR 0785, ADR 0789 ve ADR 1071
- Dosyalar: iş akışı webhook teslimi ve PostgreSQL sınamaları
- Kabul kriterleri: Atanmış kuyruk kayıtlı hedefi, yanıtı ve sürümlü adımı yükler. Güncel çalışma alanı, yayımlayan hesap ve imzalama sırrı birincilde doğrulanır. Geçersiz hedef, kaynak veya yetki teslim üretmez. Tekrar aynı sonucu kullanır.
- Paylaşılan ve atanmış PostgreSQL sınamaları, üç fiziksel hedef senaryosu ve genel doğrulamada 2.900 test geçti. Atanmış istek birincildeki imzalama sırrını kullandı.

### P7-T13cu — Atanmış form temalarını ve görselleri yönet
- [x] Durum
- Bağımlılık: P7-T13an, P7-T13aw, P7-T13cm, P3-T13b2b
- Referans: §2.7, `07 §4.5.1`, ADR 0400, ADR 0405 ve ADR 1072
- Dosyalar: kuruluş tema ayarları, form tema seçimi, özel tema medyası ve PostgreSQL sınamaları
- Kabul kriterleri: Tema ve temiz görsel aynı hedefte oluşturulur ve atanır. Birincil izinler ve etkin yükleme kancaları kullanılır. İstek tekrarında aynı kayıt döner. İmzalı görünüm yalnız doğru dosyayı sunar. Farklı temanın görseli ve karantinadaki dosya reddedilir.
- PostgreSQL'de dört tema ve medya senaryosu geçti. Atanmış tema ve yüklemeler birincilde kayıt bırakmadı. Genel doğrulamada 2.900 test geçti.

### P7-T13cv — Atanmış dışa aktarma hazır e-postasını teslim et
- [x] Durum
- Bağımlılık: P7-T13cs, P7-T13bo, P3-T10c2c3
- Referans: §2.7, `07 §4.6`, ADR 0442 ve ADR 1073
- Dosyalar: dışa aktarma bildirim işleyicisi ve PostgreSQL sınamaları
- Kabul kriterleri: Atanmış tamamlanma olayı güncel hesap, izin ve kanal birincilden doğrulanınca gönderilir. Bağlantı gelen kutusuna açılır. Olay tekrarı, erişim iptali ve süresi dolan dosya ikinci e-posta üretmez.
- Paylaşılan ve atanmış PostgreSQL sınamaları geçti. Çift teslim tek e-posta bıraktı. Genel doğrulamada 2.900 test geçti.

### P7-T13cw — Atanmış dışa aktarma programlarını çalıştır
- [x] Durum
- Bağımlılık: P7-T13cs, P7-T13bt, P3-T10c3a3a
- Referans: §2.7, `07 §4.6`, ADR 0443, ADR 0446 ve ADR 1074
- Dosyalar: program yönetimi, kuyruk işçisi ve PostgreSQL sınamaları
- Kabul kriterleri: Etkin program hedefte oluşturulur ve listelenir. İzinler ve alıcılar birincilden çözülür. Eşzamanlı çalıştırma alıcı başına tek iş bırakır. Atama değişmişse önceki program çalışmaz. Atanmış işçi zamanlamayı kendi kuyruğundan alır.
- Üç PostgreSQL senaryosu, üç fiziksel hedef sınaması ve genel doğrulamada 2.900 test geçti. Atanmış hedefin dakikalık işi kendi kuyruğunda tamamlandı.

### P7-T13cx — Süresi dolan atanmış dışa aktarma baytlarını temizle
- [x] Durum
- Bağımlılık: P7-T13cs, P7-T13bx, P3-T10c3b
- Referans: §2.7, `07 §4.6`, ADR 0444 ve ADR 1075
- Dosyalar: dışa aktarma temizliği, olay denetimi ve PostgreSQL sınamaları
- Kabul kriterleri: Varsayılan kapalı kural ve yedi günlük sınır korunur. Güncel hedef yalnız doğru işe ait süresi dolmuş dosyanın baytlarını kaldırır. Geçmiş ve üstveri korunur. Atama yarışı eski hedefte yazımı engeller. Tek denetim kaydı birincile yazılır.
- İki PostgreSQL sınaması, üç fiziksel hedef senaryosu ve genel doğrulamada 2.900 test geçti. Atama yarışında dosya saklandı. Tamamlanan temizlik birincilde tek denetim kaydı bıraktı.

### P7-T13cy — Atanmış yanıtlarda toplu üstveri işlemlerini uygula
- [x] Durum
- Bağımlılık: P7-T13at, P7-T13ay, P3-T08d2
- Referans: §2.7, `07 §4.6`, ADR 0377 ve ADR 1076
- Dosyalar: yanıt toplu işlemleri ve PostgreSQL sınamaları
- Kabul kriterleri: Kimlik veya filtre aynı hedefteki yanıtları seçer. Durum, etiket ve atama değişikliği geçmişle birlikte kaydedilir. Yetkiler ve atanabilir üyeler birincilde doğrulanır. Geçersiz seçim hiçbir yanıtı değiştirmez. Tekrar ikinci olay bırakmaz.
- İki PostgreSQL sınaması ve genel doğrulamada 2.900 test geçti.

### P7-T13cz — Atanmış gelen kutusu eklenti eylemlerini çalıştır
- [x] Durum
- Bağımlılık: P7-T13am, P3-T08d3
- Referans: §2.7, `07 §4.6`, ADR 0379, ADR 0384 ve ADR 1077
- Dosyalar: gelen kutusu eylem uçları ve PostgreSQL sınamaları
- Kabul kriterleri: Etkin eklenti ve izin birincilden, form ve seçili yanıtlar atanan içerikten çözülür. Eski yanıt kopyası, kapalı eklenti ve yetkisiz üye çağrı üretmez.
- İki PostgreSQL sınaması ve genel doğrulamada 2.900 test geçti.

### P7-T13da — Atanmış form yanıtlarında veriye soru sor
- [x] Durum
- Bağımlılık: P7-T12b, P7-T13am, P5-T11c
- Referans: §2.7, `07 §4.8`, ADR 0603, ADR 0963 ve ADR 1078
- Dosyalar: veriye soru HTTP ucu ve PostgreSQL sınamaları
- Kabul kriterleri: Yayımlanmış form ve toplamlar atanmış hedeften okunur. Model politikası ve güncel üyelik birincilden çözülür. Küçük grup ve hassas alan kuralları korunur. Atama ya da yayın değişikliği bekleyen sonucu geçersiz kılar.
- İki PostgreSQL sınaması ve genel doğrulamada 2.900 test geçti.

### P7-T13db — Atanmış yanıtın analiz önizlemesini ve önerilerini oku
- [x] Durum
- Bağımlılık: P7-T13am, P7-T13an, P5-T10k, P5-T10r, P5-T10t
- Referans: §2.7, `07 §4.8`, ADR 0670, ADR 0717, ADR 0719 ve ADR 1079
- Dosyalar: yanıt analiz önizlemesi, saklanan öneri uçları ve PostgreSQL sınamaları
- Kabul kriterleri: Atanmış yanıt ve güncel öneriler kendi hedefinden okunur. Üye, çalışma alanı ve etkin sağlayıcı birincilden çözülür. Değişen atama, revizyon veya izin önceki sonucu kapatır.
- 8 PostgreSQL sınaması ve genel doğrulamada 2.900 test geçti.

### P7-T13dc — Atanmış yanıtın otomatik metin analizini çalıştır
- [x] Durum
- Bağımlılık: P7-T13af, P7-T13bx, P5-T10q
- Referans: §2.7, `07 §4.8`, ADR 0716, ADR 1080
- Dosyalar: otomatik yanıt metni işçisi ve PostgreSQL sınamaları
- Kabul kriterleri: Atanmış yanıtın işi kendi kuyruğunda oluşur. Güncel kapsam, eklentiler ve model iş kaydı birincilde doğrulanır. Saklanan özet, sınıflandırma ve etkin etiket aynı hedefe yazılır. Ataması değişen iş sonucu yayımlayamaz.
- 5 PostgreSQL sınaması ve genel doğrulamada 2.900 test geçti.

### P7-T13dd — Atanmış eklerden otomatik belge önerisi üret
- [x] Durum
- Bağımlılık: P7-T13an, P7-T13bx, P7-T13db, P5-T10s
- Referans: §2.7, `07 §4.8`, ADR 0718, ADR 0722 ve ADR 1081
- Dosyalar: otomatik belge analizi işçisi, yapılandırılmış sunucu ve PostgreSQL sınamaları
- Kabul kriterleri: Atanmış hedefin yeni yanıt ve temiz dosya olayları aynı ek için tek iş üretir. Yanıt, kaynak ve öneri hedefte kalır. Çalışma alanı, sağlayıcı ve makbuz birincilden çözülür. Atama veya kaynak değişirse sonuç yazılmaz. Otomatik uygulama yalnız izinli boş alanı aynı işlemde günceller.
- 4 PostgreSQL sınaması ve genel doğrulamada 2.900 test geçti.

### P7-T13de — Atanmış hedefte kişisel veri erişim arşivini hazırla
- [x] Durum
- Bağımlılık: P7-T13s, P7-T13bx, P3-T17a, P3-T17c
- Referans: §2.7, `07 §4.6`, ADR 0461, ADR 0464, ADR 0465 ve ADR 1082
- Dosyalar: kişisel veri talep rotaları, eşleştirme ve arşiv işçisi, yapılandırılmış sunucu ve PostgreSQL sınamaları
- Kabul kriterleri: Talep ve olay tek kez güncel hedefte yazılır. Adres şifreli biçimde birincilde kalır ve yeniden deneme aynı kimliği kullanır. Erişim ZIP'i yalnız hedefteki eşleşen yanıtları kapsar. Yetki, anahtar ve hassas okuma denetimi birincilden çözülür. Atama ya da yetki değişirse önceki iş çıktı yayımlamaz.
- Beş PostgreSQL sınaması ve genel doğrulamada 2.900 test geçti.

### P7-T13df — Katılımcı düzenleme bağlantısını atanmış yanıta aç
- [x] Durum
- Bağımlılık: P7-T13am, P7-T13an, P3-T09c2
- Referans: §2.7, `03 §9.1`, `07 §4.5`, ADR 0460, ADR 0827 ve ADR 1083
- Dosyalar: düzenleme konum dizini ve migration, gönderim makbuzu, katılımcı düzenleme rotaları, PostgreSQL doğrulamaları
- Kabul kriterleri: Yalnız hedefteki güncel yanıt ve özgün yayın geçerli bağlantıyla açılır. Yeni makbuz ve önceki bağlantı aynı URL biçimini kullanır. Süre, kuruluş alan adı, revizyon ve etkin çalışma alanı korunur. Özel veriler birincil anahtarla açılır ve denetlenir. Yanıt ve olaylar hedefte yazılır.
- Fiziksel hedefte üç, paylaşılan PostgreSQL’de beş ve genel doğrulamada 2.900 test geçti.

### P7-T13dg — Atanmış yanıtta düzeltme isteği oluştur ve teslim et
- [x] Durum
- Bağımlılık: P7-T13bx, P7-T13df, P3-T09c1, P3-T09c3
- Referans: §2.7, `07 §4.6`, ADR 0460, ADR 0827 ve ADR 1084
- Dosyalar: yönetim düzeltme rotası, akış inceleme yazıcısı, e-posta tüketicisi ve PostgreSQL sınamaları
- Kabul kriterleri: Yalnız etkin çalışma alanı editörü, atanmış yanıta özgün doğrulanmış alıcıyla istek açar. Yinelenen istek aynı kimliği verir. Olay adres, not veya açık kanıt taşımaz. Özel adres birincil anahtarla açılır, birincil giden posta ayarıyla teslim edilir, süreli bağlantı yalnız seçili alanları hedefte değiştirir.
- Altı PostgreSQL sınaması ve genel doğrulamada 2.900 test geçti.

### P7-T13dh — Atanmış hedefin yayımlanmış saklama kuralını uygula
- [x] Durum
- Bağımlılık: P7-T09ga, P7-T13bw, P7-T13bx
- Referans: §2.5, §2.7, `03 §10`, ADR 0472, ADR 0900, ADR 0924 ve ADR 1085
- Dosyalar: yanıt saklama işçisi, yapılandırılmış hedef işçisi ve PostgreSQL sınamaları
- Kabul kriterleri: Atanmış hedefin güncel yayın ve kilidi uygulanır. Birincil kuruluş tabanı uygulanır ve önceden başlanan iş aynı süreyle devam eder. Atama durursa özel dosyaya erişilmez. Çıktı olayları hedefe, denetim birincile yazılır.
- Üç PostgreSQL sınaması ve genel doğrulamada 2.901 test geçti.

### P7-T13di — Atanmış hedefin onaylı kişisel veri silme isteğini tamamla
- [x] Durum
- Bağımlılık: P7-T13s, P7-T13bw, P7-T13bx, P7-T13de, P3-T17e
- Referans: §2.5, §2.7, `03 §10`, `07 §4.6`, ADR 0471 ve ADR 1086
- Dosyalar: kapsam rotası, silme işçisi ve platforma özel hedef yordamı, yapılandırılmış sunucu ve PostgreSQL sınamaları
- Kabul kriterleri: Yalnız aynı kuruluşun güncel, açıkça onaylanmış kapsamı ve yetkili üyesi işlenir. Ayrılmış hedef sahipliği ve açık hukukî kilit denetlenir. Birincil şifreli adres ve hedefte onaylanmış özel baytlar kaldırıldığında tamamlanır. Kesintiden sonra aynı hedefteki kapsam devam eder; eski atamaya yazılmaz.
- Üç PostgreSQL sınaması ve genel doğrulamada 2.900 test geçti.

### P7-T13dj — Dış onay bağlantısını atanmış iş akışı görevine yönlendir
- [x] Durum
- Bağımlılık: P7-T13bx, P7-T13df, P6-T06a, P6-T06b, P6-T06c
- Referans: §2.7, `03 §9.1`, `07 §4.9`, ADR 0778, ADR 0779, ADR 0780 ve ADR 1087
- Dosyalar: konum migration'ı, onay kanıtı rotası, posta tüketicisi ve PostgreSQL sınamaları
- Kabul kriterleri: Yalnız geçerli atanmış görev ve güncel çalışma alanı dış onayı kabul eder. GET görevi tüketmez. Süre, kuruluş alan adı, aynı kaynak kökeni ve POST kanıtı korunur. İki eşzamanlı karar tek sonuç bırakır. Posta ve birincil yönlendirme kaydı yanıt değerlerini taşımaz.
- 2 PostgreSQL sınaması ve genel doğrulamada 2.900 test geçti.

### P7-T13dk — Katılımcıya atanmış iş akışı durumunu bildir
- [x] Durum
- Bağımlılık: P7-T13bx, P7-T13dg, P6-T06c
- Referans: §2.7, `07 §4.9`, ADR 0767 ve ADR 1088
- Dosyalar: iş akışı durum posta tüketicisi, yapılandırılmış sunucu ve PostgreSQL sınaması
- Kabul kriterleri: Atanmış hedefin güncel ve bildirim açık yayınından yalnız özgün doğrulanmış alıcıya posta gider. Anahtar, çalışma alanı ve SMTP ayarı birincilden çözülür. Eski revizyon ya da kapalı çalışma alanı posta üretmez. Takip bağlantısı mevcut kanıtı kullanır.
- 1 PostgreSQL sınaması ve genel doğrulamada 2.900 test geçti.

### P7-T13dl — Düzenleyici AI önerilerini atanmış taslaktan üret
- [x] Durum
- Bağımlılık: P7-T13as, P5-T06b, P5-T07d
- Referans: §2.7, `07 §4.8`, Faz 5 §2.3 ve ADR 1089
- Dosyalar: düzenleyici AI rotaları, yapılandırılmış sunucu ve PostgreSQL sınamaları
- Kabul kriterleri: Düzenleme, kural, inceleme, çeviri, belge önerisi ve geçici sohbet güncel atanmış taslağı kullanır. Yetki, etkin sağlayıcı ve sözlük birincilden çözülür. Değişen atama veya taslak önceki öneriyi kapatır.
- İki PostgreSQL sınaması ve genel doğrulamada 2.900 test geçti.

### P7-T13dm — Atanmış iş akışı yanıtını sınıflandır
- [x] Durum
- Bağımlılık: P7-T13bx, P7-T13db, P6-T03q
- Referans: §2.7, `07 §4.9`, ADR 0790 ve ADR 1090
- Dosyalar: iş akışı sınıflandırma işçisi, yapılandırılmış sunucu ve PostgreSQL sınamaları
- Kabul kriterleri: Atanmış olay yalnız kendi kuyruğuna gider. Yayın, yanıt ve güncel sınıf hedefte okunur. Yayınlayan aktör, çalışma alanı ve etkin sağlayıcı birincilden çözülür. Değişen atama ya da kapanan akış önceki sonucu kullanmaz.
- İki PostgreSQL sınaması ve genel doğrulamada 2.901 test geçti.

### P7-T13dn — İsteğe bağlı kayıt temizliğini güncel veritabanına bağla
- [x] Durum
- Bağımlılık: P7-T13au, P7-T13bx, P7-T13dh
- Referans: §2.7, Faz 1 bakım ayarları, ADR 0139, ADR 0324 ve ADR 1091
- Dosyalar: geçmiş ve oturum kaydı temizliği işçileri, atanmış platform bağlantısı, yapılandırılmış sunucu ve PostgreSQL sınamaları
- Kabul kriterleri: Kurulum onayı kapalıyken işler çalışmaz. Açıldığında birincil işçi yalnız ortak kuruluşu, atanmış işçi yalnız güncel hedefi işler. Geçmişin yayın ve işlem sınırı ile kayıt ve oturumun birlikte dolması korunur. Başka atama, güncel kayıt veya kuruluş işlenmez.
- Fiziksel hedefte üç, paylaşılan PostgreSQL’de 2 ve genel doğrulamada 2.901 test geçti.

### P7-T13do — Atanmış hedefteki özel yükleme temizliğini çalıştır
- [x] Durum
- Bağımlılık: P7-T13an, P7-T13au, P7-T13dn
- Referans: §2.7, Faz 3 §2.6, ADR 0342, ADR 1091 ve ADR 1092
- Dosyalar: özel yükleme bakım işçileri, yapılandırılmış sunucu ve PostgreSQL sınamaları
- Kabul kriterleri: Atanmış işçi doğrulanmış kalıcı özel kopyayı korur ve yalnız geçici kopyayı temizler. İsteğe bağlı sahipsiz yükleme işi yalnız iki eşik ve sahiplik kuralı sağlandığında çalışır. Birincil kopyalar ve ataması değişmiş hedefler özel nesneye erişmez.
- Fiziksel hedefte üç, paylaşılan PostgreSQL’de üç ve genel doğrulamada 2.901 test geçti.

### P7-T13dp — Dijitalleştirme kaynaklarını atanmış çalışma alanına yükle
- [x] Durum
- Bağımlılık: P7-T13an, P7-T13bx, P5-T05f, P5-T05n1, P5-T05o2
- Referans: §2.7, `07 §4.8`, Faz 5 §2.4 ve ADR 1093
- Dosyalar: özel dijitalleştirme kaynak rotaları, yapılandırılmış sunucu ve PostgreSQL sınamaları
- Kabul kriterleri: PDF, DOCX ve görüntü kaynakları güncel içerik hedefinde aynı idempotency ve tarama kurallarıyla saklanır. Kaynak durumu ve olaylar hedefte kalır. Birincilde arşivlenen çalışma alanına erişim kapanır.
- İki PostgreSQL sınaması ve genel doğrulamada 2.901 test geçti.

### P7-T13dq — Dijitalleştirilmiş özel PDF yerleşimini atanmış formda aç
- [x] Durum
- Bağımlılık: P7-T13aj, P7-T13t, P5-T05l2
- Referans: §2.7, `07 §4.7`, Faz 5 §2.4 ve ADR 1094
- Dosyalar: dijitalleştirme yerleşim rotası, yapılandırılmış sunucu ve PostgreSQL sınamaları
- Kabul kriterleri: Yalnız yetkili kaynak sahibi güncel taslakla yerleşimi açar. Sağlayıcı ve çalışma alanı birincilde doğrulanır. Eşzamanlı çağrılar hedefte tek özel kaynak ve tarama olayı bırakır. Kuruluş çalışma alanı kapandığında erişim kesilir.
- İki PostgreSQL sınaması ve genel doğrulamada 2.901 test geçti.

### P7-T13dr — Dijitalleştirme işini güncel içerik hedefinde çalıştır
- [x] Durum
- Bağımlılık: P7-T13dp, P7-T13t, P7-T13bx, P5-T05h, P5-T05o2
- Referans: §2.7, `07 §4.8`, Faz 5 §2.4 ve ADR 1097
- Dosyalar: dijitalleştirme iş rotası, işçi, kaynak erişimi, yapılandırılmış sunucu ve PostgreSQL sınamaları
- Kabul kriterleri: PDF, sıralı görüntü ve DOCX işi hedefte açılır ve hedef kuyruğunda çalışır. İlerleme ve öneri aynı hedefte okunur. Hesap, çalışma alanı ve sağlayıcı birincilde doğrulanır. Eski atama veya kaynak sonuç yayımlayamaz. Onaylı öneri hedefte tek form açar.
- İki PostgreSQL sınaması ve genel doğrulamada 2.902 test geçti.

### P7-T13ds — Atanmış yanıt zarflarını birincil anahtarla yenile
- [x] Durum
- Bağımlılık: P7-T06t, P7-T06x, P7-T07, P7-T13ao, P7-T13bx, P7-T13dn
- Referans: §2.3, §2.7, `06` olay kataloğu, ADR 0836, ADR 0840 ve ADR 1095
- Dosyalar: yanıt anahtarı bakım işçisi, çekirdek olay kaydı, yapılandırılmış sunucu ve PostgreSQL sınamaları
- Kabul kriterleri: Atanmış hedefin eski zarfları etkin birincil anahtarla sınırlı gruplarda yenilenir. Ortak işçi eski kaynak kopyasına yazmaz. Güncel atama, yetkili hedef sahipliği ve yanıt revizyonu korunur. Başarılı grup hedef olayından birincilde denetlenir. Anahtar ve yanıt içeriği olayda bulunmaz.
- İki PostgreSQL sınaması ve genel doğrulamada 2.901 test geçti.

### P7-T13dt — Tek kurulumda iki veri konumunu tarayıcıyla doğrula
- [x] Durum
- Bağımlılık: P7-T07h, P7-T13ca, P7-T13bx, P7-T13cs, P7-T13dv
- Referans: §2.7, `01 §3`, ADR 1051 ve ADR 1096
- Dosyalar: Docker şirket formu tarayıcı provası ve dağıtım CI adımı
- Kabul kriterleri: Aynı kurulumun paylaşılan ve ayrı hedefli kuruluşunda paketli düzenleyici yüklenir. Masaüstü ve mobil katılımcı formu, gelen kutusu, webhook, makbuz ve çalışma kitabı tamamlanır. Yeni yanıtlar yalnız seçili konumda bulunur. Atama yalnız atılabilir prova veritabanlarında yapılır.
- Aynı Docker kurulumunda iki düzenleyici, dört yanıt, dört webhook, dört makbuz ve dört çalışma kitabı doğrulandı.

### P7-T13dv — Doğrulanan içerik hedefini çevrimdışı etkinleştir
- [x] Durum
- Bağımlılık: P7-T13ca, P7-T13bx
- Referans: §2.7, `01 §3`, ADR 0964, ADR 1051 ve ADR 1099
- Dosyalar: çekirdek hedef hazırlığı, kurulum CLI'ı, PostgreSQL provası ve İngilizce dağıtım kılavuzu
- Kabul kriterleri: Yalnız çevrimdışı komut hazırlanmış ve doğrulanmış tek hedefi etkinleştirir. Uyumsuz içerik veya hedef sahipliği yönlendirmeyi değiştirmez. Hedef etkinleşmeden birincil kayıt güncellenmez. Tekrar kullanımdaki hedefe dokunmadan sonucunu verir ve ek denetim kaydı oluşturmaz.
- Çevrimdışı PostgreSQL provası ve genel doğrulamada 2.902 test geçti.

### P7-T13dw — Düzenleyici sohbetini atanmış formda sakla
- [x] Durum
- Bağımlılık: P7-T13u, P7-T13dl, P5-T06b
- Referans: §2.7, `07 §4.8`, ADR 0598, ADR 0991 ve ADR 1100
- Dosyalar: çekirdek atanmış alıcı yazımı, sohbet rotası ve PostgreSQL sınamaları
- Kabul kriterleri: Yalnız etkin üye kendi form sohbetini güncel hedefte okuyup kaydedebilir. Hesap birincilde kalır ve eklenti/uygulama rolü bir hedef başvurusunu hesap olarak kullanamaz. ETag ve taslak ya da atama değişikliği eski cevabın yazılmasını engeller.
- Ortak ve fiziksel PostgreSQL doğrulaması ile birleşik genel doğrulamada 2.913 test geçti.

### P7-T13dx — Bildirim kutusunu atanmış içerikten aç
- [x] Durum
- Bağımlılık: P7-T13u, P7-T13bi
- Referans: §2.7, `07 §4.9`, ADR 0755 ve ADR 1101
- Dosyalar: bildirim rotaları, yapılandırılmış sunucu ve fiziksel PostgreSQL provası
- Kabul kriterleri: Yalnız etkin alıcı güncel hedefteki erişilebilir bildirimleri listeler ve okundu olarak işaretler. Birincilde arşivlenen çalışma alanı listede görünmez. Kayıt değişikliği kaynak kopyaya dokunmaz ve birincilde yenileme sinyali oluşturur.
- Ortak iş akışı, bildirim listesi ve birincil okundu sinyali ayrı PostgreSQL kurulumlarında doğrulandı.

### P7-T13dy — Atanmış görev ve çalıştırma bildirimlerini üret
- [x] Durum
- Bağımlılık: P7-T13u, P7-T13dx, P6-T07
- Referans: §2.7, Faz 6 §2.9, ADR 1101 ve ADR 1102
- Dosyalar: iş akışı bildirimi, hedef alıcı yazarı, çekirdek migration, yapılandırılmış işçi ve PostgreSQL provası
- Kabul kriterleri: Atanmış işçinin üye ataması, hatırlatması, eskalasyonu ve hata bildirimi doğru yanıta ve birincilde izinli alıcıya bağlanır. Tercih kapalıysa yazılmaz. Tekrar aynı bildirimi çoğaltmaz. Hedefte kullanıcı hesabı oluşturulmaz ve birincilde yalnız yenileme sinyali yayımlanır.
- Atanmış ve ortak PostgreSQL provaları geçti. Genel doğrulamada 2.913 test geçti.

### P7-T13ea — Yanıt notunu ve bahsetmeleri aynı atanmış hedefe yaz
- [x] Durum
- Bağımlılık: P3-T09d, P7-T13aj, P7-T13dx, P7-T13dy
- Referans: §2.7, `07 §4.6`, ADR 0783 ve ADR 1103
- Dosyalar: yanıt notu rotası, atanmış alıcı işlemi ve PostgreSQL provası
- Kabul kriterleri: Etkin çalışma alanı ve yorum izni birincilde doğrulanır. Not, tekrar kaydı, olay ve gönderilecek uygulama bildirimleri güncel hedefte aynı işlemde kalır. Aynı istek yalnız bir kayıt üretir. Yetkisiz ve geçersiz bahsetmeler yazılmaz. Not metni ve alıcı adresi olay verisinde bulunmaz.
- Ortak PostgreSQL sınaması, fiziksel hedefte geri alma provası ve genel doğrulamada 2.914 test geçti.

### P7-T13eb — Atanmış iş akışı üye postasını ve özetini teslim et
- [x] Durum
- Bağımlılık: P7-T13dy, P7-T13u, P6-T07
- Referans: §2.7, Faz 6 §2.9, ADR 0784, ADR 0786 ve ADR 1104
- Dosyalar: iş akışı posta ve özet işçisi, çekirdek atanmış alıcı işlemi, yapılandırılmış sunucu ve PostgreSQL provası
- Kabul kriterleri: Atanmış görev ve çalıştırma için doğru üye posta veya özet tercihine göre bildirilir. Yanıt, görev ve özet hedefte kalır. Etkin yetkiler, üyelik, çalışma alanı ve SMTP birincilde yeniden doğrulanır. Özet bir kez gönderilir ve eski konumda kalan kayıt teslim edilmez.
- Ortak PostgreSQL’de 7, fiziksel hedeflerde 4 ve genel doğrulamada 2.915 test geçti.

### P7-T13ec — Atanmış hedefte özel bildirim adımını çalıştır
- [x] Durum
- Bağımlılık: P7-T13eb, P7-T13dy, P6-T03o, P6-T03r
- Referans: §2.7, Faz 6 §2.9, ADR 0787, ADR 0792 ve ADR 1106
- Dosyalar: iş akışı bildirim adımı ve tüketicisi, çekirdek olay kataloğu, yapılandırılmış işçi ve PostgreSQL provası
- Kabul kriterleri: Atanmış adım, etkin ve uygun üyeler için seçilen kanalda tek teslim isteği ve adım sonucu bırakır. İşçi güncel kapsamı ve kanal tercihini denetler. Tekrar bildirim üretmez. Ham yanıt ve alıcı adresi olay verisinde bulunmaz.
- Ortak bildirim provası, fiziksel hedeflerde 4 test ve genel doğrulamada 2.916 test geçti.

### P7-T14 — Helm ve sıfır kesintili güncelleme
- [x] Durum
- Bağımlılık: P7-T12
- Referans: §2.8
- Dosyalar: `deploy/helm/wrongform/*`, `tooling/migration-lint/*`
- İş: chart, HPA metrikleri, NetworkPolicy, migration linter, yükseltme dokümantasyonu.
- Kabul kriterleri: kind (Kubernetes in Docker) üzerinde N−1 → N yükseltmesi sırasında sürekli yük testi hata oranı %0.

Kind üzerinde API drenajlı önceki imajdan özel kuyruk metriği eklenen imaja Helm yükseltmesi sırasında 372 HTTP isteği başarılı oldu ve taşıma hatası görülmedi.

Sonraki yükseltme `0166_dedicated_database_owner.sql` migration'ını uygularken 388 HTTP isteğini hatasız tamamladı. Migration kaydı yükseltme sonrasında PostgreSQL'de doğrulandı.

### P7-T14a — Helm ile API, worker ve belge servisini kur
- [x] Durum
- Bağımlılık: P7-T12
- Referans: §2.8, 01 §6, ADR 0965
- Dosyalar: `deploy/helm/wrongform/*`
- Kabul kriterleri: Chart ayrı API ve worker dağıtımları oluşturur. İsteğe bağlı belge servisine yalnız worker ağdan erişir. Kurulum bağlantıları mevcut Secret'tan okunur ve şablonlara değer olarak yazılmaz. Temiz kind kurulumunda API hazır olur ve worker kuyruğa bağlanır.

Kind üzerinde iki API podu, ayrı worker ve Chromium belge servisi hazır oldu. Worker yetkili istekle geçerli PDF aldı. API podunun aynı servise ağ bağlantısı engellendi.

### P7-T14b — Worker hazır olmadan yükseltmede eski podu kapatma
- [x] Durum
- Bağımlılık: P7-T14a
- Referans: §2.8, 01 §6, ADR 0966
- Dosyalar: işçi başlatma ve durdurma, CLI, Helm işçi hazırlık sondası
- Kabul kriterleri: Yerel hazırlık soketi kuyruk ve işçiler başladıktan sonra açılır. Durdurmada işçi kapanışından önce kapanır. Helm hazır olmayan podu hazır saymaz. Worker TCP servisi açmaz.

### P7-T14c — API yükseltmesinde açık HTTP bağlantılarını boşalt
- [x] Durum
- Bağımlılık: P7-T14a
- Referans: §2.8, 01 §6, ADR 0967
- Dosyalar: HTTP dinleyicisi, süreç sinyalleri, Helm kapanış kancası ve Kind yük doğrulaması
- Kabul kriterleri: Kapanış kancası yeni yanıtların bağlantıyı kapatmasını sağlar ve servis uçlarının güncellenmesini bekler. Bu geçişte uygulama istekleri yanıtlanır. Sonrasında normal kapanış etkin istekleri bitirir. Kind yükseltmesinde devam eden HTTP yükü hata almaz.

İki API podunun döndüğü Kind provasında 374 `/readyz` ve yönetim giriş sayfası isteği başarılı oldu. Bağlantı hatası olmadı.

### P7-T14d — Dağıtım farkındaki SQL değişikliklerini denetle
- [x] Durum
- Bağımlılık: P7-T14a
- Referans: §2.8, ADR 0968
- Dosyalar: `tooling/migration-lint/*`, kök komut ve Helm yükseltme notu
- Kabul kriterleri: Açıkça verilen SQL dosyalarındaki sütun silme ve yeniden adlandırma, yerinde tip değiştirme ve varsayılansız zorunlu sütun ekleme işlemleri raporlanır. Doğrudan güvenli eklemeler, SQL yorumları ve metin değerleri hatalı sonuç üretmez. Üst satırda açık `contract` işareti olan dosyalar daraltma aşamasına ayrılır.

### P7-T14e — Helm iş yükü ölçekleme ve kesinti bütçeleri
- [x] Durum
- Bağımlılık: P7-T14a
- Referans: §2.8, ADR 0969
- Dosyalar: Helm değerleri, HPA ve PDB şablonları
- Kabul kriterleri: API ve worker isteğe bağlı CPU hedefiyle ölçeklenir. Worker ayrıca kurulumun Kubernetes metrik bağdaştırıcısından kuyruk derinliğini kullanabilir. HPA etkinse chart tekrar uygulandığında replika sayısını sabitlemez. Kesinti bütçeleri yalnız ilgili iş yükünü seçer.

### P7-T14f — Kurulumun kapalı ServiceMonitor yüzeyinden kuyruk metriği sun
- [x] Durum
- Bağımlılık: P7-T14a
- Referans: §2.8, 01 §6, ADR 0970
- Dosyalar: API yan dinleyicisi, kuyruk metriği, Helm Service ve ServiceMonitor
- Kabul kriterleri: İsteğe bağlı metrik portu yalnız Bearer anahtarlı istekte duraklatılmamış kuyruklardaki toplam hazır iş sayısını döndürür. Genel API bu yolu sunmaz. Helm seçilen izleme podları dışında metrik portuna erişim vermez. Kuruluş, kuyruk adı ve iş içeriği metrikte yer almaz.

### P7-T14g — Helm yükseltmesinde kuruluş oturumunu ve yerel girişi doğrula
- [x] Durum
- Bağımlılık: P7-T14c
- Referans: §2.8, `07 §4.1`, ADR 1279, ADR 1580
- Dosyalar: Helm yükseltme provası ve sürüm kanıtı doğrulayıcısı
- Kabul kriterleri: Eski imajda açılan kuruluş oturumu eski podlar kapandıktan sonra aynı formu okuyabilir. Aynı kullanıcı yeni imajda parolasıyla yeniden girip aynı kapsamı açabilir. Rapor yalnız iki sonucu içerir. Yeni adayda eksik veya başarısız oturum kanıtı kabul edilmez.
- Doğrulama: Kind üzerindeki `897b02d4` → `f0bb06a2` geliştirme provasında mevcut kuruluş oturumu ve yeniden parola girişi geçti. İlk yanıt ve kurulu migration geçmişi korundu, ikinci yanıt kabul edildi. 364 toplam isteğin 342'si yükseltme sırasında tamamlandı ve hata görülmedi. 38 odaklı sürüm ve Helm kanıt denetimi testi geçti.

### P7-T14h — Helm'de belge önizlemesini ve kuyruğa almayı doğrula

- [x] Durum
- Bağımlılık: P7-T14a, P7-T14hi, P4-T05
- Referans: §2.8, Faz 4 §2, ADR 0477, ADR 1585
- Dosyalar: Helm renderer ve belge önizleme provası
- Kabul kriterleri: Ayrı API ve worker dağıtımında yetkili kullanıcı PDF önizlemesi alabilir ve normal belge işini kuyruğa ekleyebilir. Yetkisiz istek belgeye veya renderer'a ulaşmaz. Renderer genel ağa açılmaz.
- Karar: API yetki kontrolünü yapar ve önizlemeyi mevcut işçiye iletir. Renderer erişimi yalnız işçidedir.
- Doğrulama: Kind üzerindeki ayrı API ve işçi yükseltmesinde özel HTTPS renderer ile yetkili taslak PNG önizlemesi ve hazır PDF indirmesi geçti. Oturumsuz iki istek reddedildi. Yükseltme sırasında sağlık ve giriş uçlarındaki 398 örnek hatasızdı. API podlarında renderer kimlik bilgisi ve CA bağlantısı yoktu. Yayımlanmış 0.x imajından sürüm provası Faz 8 kapsamında izlenir.

### P7-T14ha — Ayrı Helm iş yüklerinde belge senaryosunu çalıştır

- [x] Durum
- Bağımlılık: P7-T14g, P4-T05b
- Referans: §2.8, Faz 4 §2, ADR 1587
- Dosyalar: Kind yükseltme provası ve belge istekleri
- Kabul kriterleri: İsteğe bağlı renderer imajıyla aynı sentetik kuruluş, oturumsuz istek reddini, yetkili taslak PNG önizlemesini, belge işinin kabulünü ve işçinin ürettiği özel PDF'yi doğrular. Mevcut Helm ağ kurallarında başarısız olan istekler ayrı durum kodlarıyla raporlanır. Renderer verilmediğinde mevcut yükseltme provası çalışır.
- Doğrulama: Standart Kind yükseltmesinde 370 istek hatasız tamamlandı. Renderer'lı provada oturumsuz istekler 401, yetkili önizleme ve iş kuyruğu 503 döndü. Yerel renderer ayrıca Chromium'un sandbox başlatamadığını bildirdi. Başarılı PNG ve PDF akışının raporlanması sentetik yanıtlarla sınandı. Tam belge kabulü P7-T14h kapsamında açık.

### P7-T14hb — Ayrı API sürecinden PDF işlerini kuyruğa al

- [x] Durum
- Bağımlılık: P7-T14a, P7-T14ha, P4-T05
- Referans: §2.8, Faz 4 §2.8, ADR 0477, ADR 1594
- Dosyalar: kurulum yapılandırması, Helm, belge istemleri ve PostgreSQL işçi provası
- Kabul kriterleri: Renderer taşıması olmayan API, yapılandırılmış işçi için normal, yeniden üretim, toplu, makbuz ve MCP üzerinden gelen PDF işlerini kabul edebilir. Kurulu ve etkin sağlayıcı sürümü, kuruluş yetkisi ve özel depolama denetimleri uygulanır. İşçi işi üretir ve çıktı aynı kapsamda okunur.
- Doğrulama: Kind'da paketlenmiş ayrı API ve worker kurulumunda yetkili PDF isteği 202, oturumsuz istek 401 döndü. PostgreSQL provasında işçi ayrı kayıt defteriyle PDF'yi tamamladı. Yeniden üretim, toplu üretim, makbuz, MCP ve devre dışı sağlayıcı senaryoları geçti. Kind taslak önizlemesi 503 döndü ve P7-T14h açık kaldı.

### P7-T14hc — Helm provasındaki iki belge sonucunu ayrı doğrula

- [x] Durum
- Bağımlılık: P7-T14ha, P7-T14hb
- Referans: §2.8, ADR 1587, ADR 1596
- Dosyalar: Kind belge provası ve doğrulama testleri
- Kabul kriterleri: PNG önizleme başarısız olsa bile kabul edilen işin durumu izlenir ve hazır özel PDF doğrulanır. İş başarısız olsa bile önizleme doğrulanır. Tanı yalnız beklenen aşama ve durumları içerir. Sürüm kanıtı iki akış da başarılı olduğunda oluşur.
- Doğrulama: Dört sentetik test, iki yönlü kısmi başarısızlığı ve başarılı özel dosya kontrolünü sınadı. Paketlenmiş Kind koşusunda önizleme 503, kabul 202 ve iş durumu okuması 200 döndü. İş `failed` olarak tamamlandı, renderer yeniden başlatma döngüsüne girdi ve tam belge kanıtı üretilmedi. Standart yükseltmede 360 istek hatasız tamamlandı. Mevcut oturum, parolayla yeniden giriş ve yanıt verileri doğrulandı.

### P7-T14hd — Helm renderer başlangıcını ayrı sonda ile denetle

- [x] Durum
- Bağımlılık: P7-T14a, P4-T01c
- Referans: §2.8, Faz 4 §2.2, ADR 0965, ADR 1602
- Dosyalar: Helm renderer şablonu, chart denetimi ve kurulum kılavuzu
- Kabul kriterleri: Yavaş başlangıç canlılık denetimi nedeniyle kesilmez. Pod hazır olmadan Service'e eklenmez. Başlangıçtan sonra canlılık denetimi çalışmaya devam eder. Renderer ağ ve sandbox ilkeleri korunur.
- Doğrulama: Kind'da 50 saniye geciken sentetik süreç eski şablonda canlılık denetimiyle yeniden başlatıldı. Yeni şablon, hazır Service ucu oluşana kadar bekledi ve yeniden başlatmadan hazır oldu. Başlangıçtan sonra 503 dönen uç Service rotasından çıkarıldı ve pod canlılık denetimiyle yeniden başlatıldı. Şablon farkı yalnız başlangıç sondasını içerdi. Helm lint ve chart denetimi geçti.

### P7-T14he — Helm renderer bağlantısında sertifika doğrulamalı HTTPS sun

- [x] Durum
- Bağımlılık: P7-T14a, P7-T14hd
- Referans: §2.8, Faz 4 §2.2, ADR 1148, ADR 1609
- Dosyalar: Helm renderer ve worker şablonları, chart denetimi ve kurulum kılavuzu
- Kabul kriterleri: TLS açıldığında worker doğru CA ve `renderer` adıyla HTTPS kullanır. Yanlış CA veya ada sahip bağlantı ve düz HTTP reddedilir. TLS sağlık sondaları sertifikayı doğrular. API renderer sırrı, özel anahtarı ve ağına erişim almaz. Varsayılan HTTP kurulumu çalışır.
- Doğrulama: Kind'da paketli worker taşıması sentetik renderer ile HTTPS üzerinden PDF ve PNG yanıtlarını okudu. Yanlış CA, ad, anahtar ve düz HTTP reddedildi. Yanlış ad veya CA ile servis dinlese bile renderer başlangıç sondası Pod'u hazır yapmadı. Sunucu anahtarı yalnız renderer'da `0440` olarak okunabildi. TLS'siz şablonlar önceki çıktıyla eşleşti. Bu prova Chromium veya CNI ağ yaptırımını sınamadı.

### P7-T14hf — Helm belge provasını renderer hazırlığıyla eşleştir

- [x] Durum
- Bağımlılık: P7-T14hc, P7-T14hd
- Referans: §2.8, Faz 4 §2.2, ADR 1596, ADR 1615, ADR 1645
- Dosyalar: Kind yükseltme provası ve Helm kılavuzu
- Kabul kriterleri: Belge provası renderer dağıtımının hazır olmasını en fazla 75 saniye bekler. API kesintisizlik ölçümü renderer beklemesini içermez. Zaman aşımında renderer günlüğünden yalnız bilinen sabit aşama satırları alınır. Belge istekleri teşhis için ayrı ayrı yürütülür. Başlangıç başarısızsa çıkış kanıtı oluşmaz. Renderer'sız prova aynı akışı korur.
- Doğrulama: Kind'da kesintisizlik ölçümü renderer beklerken tamamlandı ve belge istekleri bekledi. Zaman aşımı Chromium sandbox başlangıç aşamasını kaydetti. Önizleme 503, belge isteği 202 döndü ve iş başarısız tamamlandı. Başarılı sürüm kanıtı üretilmedi. Renderer'sız Kind yükseltmesi 384 isteği hatasız işledi. Aynı renderer imajı geçici Compose HTTPS provasında PDF ve PNG üretti. 27 hedefli test, Helm lint ve ağ denetimi geçti.

### P7-T14hg — Helm renderer'ını yükseltmeden önce sına

- [x] Durum
- Bağımlılık: P7-T14hf, P4-T01e
- Referans: §2.8, Faz 4 §2.2, ADR 1615, ADR 1645, ADR 1653
- Dosyalar: renderer başlangıç tanısı, bağımsız Kind ön kontrolü, Helm provası ve kurulum kılavuzu
- Kabul kriterleri: Ön kontrol seçilen üretim imajını kendi başlangıç komutuyla ve geçici kısıtlı namespace içinde chart'ın gerçek renderer şablonuyla çalıştırır. Başlangıç komutu değiştirilmiş test imajı reddedilir. Uygulama ve PostgreSQL kurulmadan renderer hazırlığı doğrulanır. Chromium'un kullanılabilir sandbox bulamaması tek sabit satırla bildirilir. Diğer başlangıç hataları mevcut aşamayı verir. Ham tarayıcı hatası günlüğe girmez. Yükseltme provası aynı tanı satırlarını gösterir ve ön kontrol çıkış kanıtı yerine geçmez.
- Doğrulama: Düzeltme öncesi sandbox reddi genel aşama mesajına dönüyordu. Sonrasında 36 renderer ve Helm sınaması ile chart lint geçti. Ön kontrol, başlangıç komutu değiştirilmiş imajı kaynağa dokunmadan reddetti. Üretim başlangıç komutunu kullanan yerel prova imajı Kind'da sabit sandbox tanısıyla başarısız oldu, geçici namespace silindi. Aynı imaj mevcut onaylı Compose provasında 101 PDF ve bir PNG üretti. Helm belge kabulü P7-T14h kapsamında açık.

### P7-T14hh — Helm işçisini tek özel HTTPS renderer'a bağla

- [x] Durum
- Bağımlılık: P7-T14hb, P7-T14he, P4-T02c
- Referans: §2.8, ADR 0477, ADR 1594, ADR 1659
- Dosyalar: Helm değerleri, çalışma yükü ve ağ şablonları, chart denetimi ve kurulum kılavuzu
- Kabul kriterleri: Varsayılanı kapalı dış renderer ayarı tek özel IPv4 ve TCP portu kabul eder. Etkinken chart paketli renderer oluşturmaz. İşçi için yalnız belirlenen adres ve porta çıkış kuralı, Bearer sırrı ve sertifika otoritesi verilir. API yalnız belge kuyruğu bayrağını alır. Dış ve paketli renderer birlikte etkinleştirilemez. Genel veya geçersiz adres ve eksik API veya worker politikası reddedilir. Geçerli IP sertifikasıyla yetkili belge işi özel PDF üretir.
- Kanıt: Kind üzerinde ayrı API ve işçiyle yapılan yükseltme provası özel HTTPS renderer kullandı. Oturumsuz önizleme ve kuyruk istekleri `401` döndü. Yetkili kuyruk isteği `202` döndü ve hazır belge `200` ile özel PDF olarak indirildi. API'deki eşzamanlı önizleme ADR 1585'e bağlı olarak `503` döndü.

### P7-T14hi — Yetkili PDF önizlemelerini belge işçisi üzerinden çalıştır

- [x] Durum
- Bağımlılık: P7-T14hb, P7-T14hh
- Referans: §2.8, Faz 4 §2.8, ADR 1585
- Dosyalar: Önizleme uçları, PostgreSQL geçici istek tablosu ve işçi, Helm belge provası
- Kabul kriterleri: Ayrı API sürecinde taslak, şablon ve arşiv önizlemeleri mevcut yetki kontrolünden sonra kuruluşun kendi veritabanındaki işçiyi kullanır. İstek ve sonuç şifreli tutulur. İşçi bekleyen kayıtları yalnız kuruluş ve iş kimlikleriyle bulur, şifreli gövdeyi kuruluş kapsamında alır. Zaman aşımı, iptal ve sağlayıcı hatası özel veriye erişim vermez. Geçici kayıtlar tamamlanınca kaldırılır ve süresi dolan kayıtlar temizlenir. Yerel birlikte çalışma modu mevcut sağlayıcısını kullanır.
- Doğrulama: PostgreSQL provasında oturumsuz istek, eski revizyon ve rolü değişen kullanıcı reddedildi. Ayrı işçi yetkili önizlemeyi tamamladı. Başka kuruluş geçici satırı okuyamadı. Başarı, sağlayıcı hatası ve istemci iptalinden sonra istek satırı, bakım turunda süresi dolmuş satır temizlendi. `pg_restore` envanteri yedeğin geçici tabloyu içerdiğini ve satırları içermediğini doğruladı.
- PostgreSQL regresyon testi, ayrı veritabanına taşınmış kuruluşun taslak, yayımlanmış şablon ve arşiv önizlemelerini yerel sağlayıcı ve ayrı işçiyle çalıştırır. Ayrı işçi kullanıldığında geçici isteklerin yalnız kuruluşa atanmış veritabanında bulunduğunu ve işlem tamamlandığında kaldırıldığını doğrular.

### P7-T15 — Yedekleme ve geri yükleme
- [x] Durum
- Bağımlılık: P7-T08
- Referans: §2.8
- Dosyalar: `apps/server/src/cli/backup/*`
- İş: create, restore, verify komutları, dokümantasyon.
- Kabul kriterleri: Yedekten geri yüklenen kurulumda E2E paketinin okuma testleri geçer ve audit zinciri doğrulanır.
- Kanıt: Geri yüklenen veritabanına bağlanan gerçek HTTP sunucusu, mevcut oturumla form listesi ve taslak okur. Kimlik kanıtı olmayan istek reddedilir. Prova komutu her denetim zincirini doğrular.

### P7-T15a — Kurulum yedeğini tutarlı PostgreSQL anlık görüntüsünden üret
- [x] Durum
- Bağımlılık: P7-T08
- Referans: §2.8, ADR 0916
- Dosyalar: kurulum yedekleme komutu, nesne bildirimi ve PostgreSQL testi
- Kabul kriterleri: Yedek arşivi ve depolama nesne listesi aynı anlık görüntüyü kullanır. Manifest sürüm, sayaç ve arşiv özetini içerir. İşlem mevcut dizinin üzerine yazmaz. Başarısız komut tamamlanmış bir yedek bırakmaz.

### P7-T15b — Güvenilir kurulum yedeğini tek işlemde boş hedefe yükle
- [x] Durum
- Bağımlılık: P7-T15a
- Referans: §2.8, ADR 0916, ADR 0918
- Dosyalar: kurulum yedeği geri yükleme komutu, bildirim okuma ve PostgreSQL testi
- Kabul kriterleri: Boş hedefte çekirdek verileri, ilişkiler ve rollerin erişim izinleri geri gelir. Bozuk arşiv ve dolu hedef değişiklik yapılmadan reddedilir. PostgreSQL yükleme hatası hedefte yarım şema bırakmaz. Aynı hedefe aynı anda iki geri yükleme başlamaz.

### P7-T15c — Geçici geri yüklemede kurulum sayaçlarını ve denetim zincirini doğrula
- [x] Durum
- Bağımlılık: P7-T15b
- Referans: §2.8, ADR 0916, ADR 0918, ADR 0921
- Dosyalar: kurulum yedeği doğrulama komutu ve PostgreSQL testi
- Kabul kriterleri: Kurulum ve kuruluş denetim zincirleri ile bildirim sayaçları ve migration kayıtları gerçek bir geri yüklemede doğrulanır. Tutarsız kayıt başarısız olur. Hem başarılı hem başarısız prova yalnız komutun açtığı geçici veritabanını kaldırır.

### P7-T15d — Yedekteki özel dosya envanterini geri yüklenen verilerle karşılaştır
- [x] Durum
- Bağımlılık: P7-T15c
- Referans: §2.8, ADR 1576
- Dosyalar: kurulum yedeği CLI, PostgreSQL testi, kurulum kılavuzu
- Kabul kriterleri: Mevcut sürüm 1 bildirimiyle gerçek geri yükleme geçer. Sayaç aynı kaldığında bile farklı nesne üstverisi reddedilir. Karşılaştırma tüm listeyi belleğe almadan yapılır. Hata nesne üstverisini çıktılamaz.
- Doğrulama: Dört PostgreSQL 19 yedekleme sınaması geçti. Prova 501 nesnelik listeyi ikinci sayfaya kadar karşılaştırır ve son kaydın depolama anahtarı değiştiğinde hata verir. Önceki bir derlemenin tek nesneli sürüm 1 arşivi de doğrulandı.

### P7-T15e — Gerçek yedekleme ve geri yükleme provalarını ana CI'a ekle
- [x] Durum
- Bağımlılık: P7-T15d
- Referans: §2.8, ADR 1577
- Dosyalar: ana CI, PostgreSQL yedekleme sınama çalıştırıcısı
- Kabul kriterleri: Ana CI, PostgreSQL işlerinden birinde dört yedekleme senaryosunu etkinleştirir. Komutlar test veritabanının çalıştığı imajın istemcilerini ve yalnız geçici çalışma dizinini kullanır. Başarısız prova CI'ı durdurur.
- Doğrulama: CI'da çağrılan komut dört senaryoyu yerel PostgreSQL 19 imajıyla da çalıştırdı. Manifest doğrulaması, arşiv sağlama toplamı, işlem halinde geri yükleme ve doğrulama veritabanı temizliği geçti.
- GitHub doğrulaması: `23f92527` ana dal koşusunun ilk PostgreSQL parçasında yedekleme ve geri yükleme adımı geçti. [CI işi](https://github.com/ersinkoc/WrongForm/actions/runs/50389460549/job/155467416061)

### P7-T15f — Ayrı dosya yedeğinden özel PDF geri yüklemesini doğrula
- [x] Durum
- Bağımlılık: P7-T15d, P7-T15e
- Referans: §2.8, ADR 0916, ADR 0918, ADR 1581
- Dosyalar: PostgreSQL kurulum yedeği entegrasyon testi ve işletim kılavuzu
- Kabul kriterleri: Veritabanının geri yüklenmesi özel PDF üstverisini korur. Yerel nesne kopyası yüklenene kadar indirme başarısız olur. Kopya yüklendiğinde yetkili kullanıcı doğru içeriği ve SHA-256 üstverisini alır. Oturumsuz istek reddedilir.
- Doğrulama: Dört PostgreSQL 19 yedekleme testi geçti. Geri yüklenen sunucu bağımsız nesne kopyası eklenene kadar yetkili isteğe 404 döndürdü. Kopya sonrasında oturumsuz istek 401, yetkili istek özgün PDF baytları, SHA-256 ETag'i ve özel önbellek başlığıyla 200 aldı.

### P7-T16 — Güvenlik test paketi (çıkış kapısı)
- [x] Durum
- Bağımlılık: P7-T01…P7-T15
- Referans: §2.9
- Dosyalar: `.github/workflows/ci.yml`, `tooling/security/*`, `docs/security/asvs.md`
- İş: ZAP baseline, yetki matrisi fuzz'ı (OpenAPI'den otomatik), IDOR/CSRF/SSRF/dosya erişimi senaryoları, SBOM, imaj imzalama, ASVS kontrol listesi.
- Kabul kriterleri: Yüksek ve orta seviye bulgu sıfır; fuzz'da tenant'lar arası tek bir başarılı erişim yok.
- Doğrulama: `652b6933` ana dal koşusunun pasif taramasında bir bilgilendirme kaydı ve sıfır orta veya yüksek bulgu vardı. Üretim bağımlılığı taramasında bulgu çıkmadı. 480 paketli OpenAPI işleminin tamamı geçen yetki senaryosuna ve ilgili matrise bağlandı. İki kuruluş ve beş varsayılan rol için çalışan kapsam senaryoları kuruluşlar arası erişimi reddetti. CycloneDX envanteri ve imzalı uygulama/renderer arşivinin provası geçti. 1.0 adayı aynı denetimleri kendi commit'i üzerinde yeniden geçer. [Aday raporu](https://github.com/ersinkoc/WrongForm/actions/runs/50450411014/artifacts/17294565778) · [Yetki kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/50448460413/artifacts/17294079132) · [İmzalı arşiv provası](https://github.com/ersinkoc/WrongForm/actions/runs/50448460413/artifacts/17293489386)
- ASVS değerlendirmeleri ve bilinen kapsam açıkları sürüm kontrol listesinde ayrı izlenir. [ASVS kontrol listesi](../../security/asvs.md#level-2-checklist)

### P7-T16a — Üretim bağımlılık envanterini CI'da üret
- [x] Durum
- Bağımlılık: P7-T14
- Referans: §2.9, ADR 1105
- Dosyalar: çalışma alanı komutu, güvenlik doğrulaması, CI ve İngilizce dağıtım kılavuzu
- Kabul kriterleri: Sabit kilit dosyasından dört çalışma yüzeyinin CycloneDX envanteri üretilir. Üretim bileşenleri ve bağlantıları raporda yer alır. Yalnız geliştirme araçları hariç tutulur. CI çıktıyı ilgili çalışma kaydına ekler.
- CycloneDX 1.7 grafiğinde 315 üretim bileşeni doğrulandı. Genel doğrulamada 2.915 test geçti.

### P7-T16b — Paketlenmiş HTTP politikası ve ASVS kanıtı
- [x] Durum
- Bağımlılık: P7-T16a
- Referans: §2.9, 07 §2–4.1 ve ADR 1107
- Dosyalar: paketlenmiş şirket başvuru provası, `docs/security/asvs.md`
- Kabul kriterleri: Giriş belgesi, olağan yayımlanmış form ve anonim hesap hatası iki veritabanı düzeninde CSP, nosniff ve referrer politikalarını taşır. HTML önbelleğe alınmaz ve belge nonce değeri başlıktakiyle eşleşir. ASVS 5.0.0 kanıtları kapsadıkları yüzeyi ve HTTPS kurulum koşulunu belirtir.
- Paketlenmiş tarayıcı provasında üç HTTP yüzeyi hem ortak hem atanmış hedefte doğrulandı. İlgili sekiz sunucu testi geçti.
- Katılımcı belgesinin nonce değerli başlangıç betiği, uygulama girişini ve uyumluluk yükleyicisini belirtir. Paketlenmiş HTTP denetimi iki dosyanın içerik türünü, önbellek başlıklarını ve yayımlanan SHA-256 özetlerini doğrular. Birim testleri geçerli ve hatalı özetleri kapsadı. Docker Compose provası ortak ve atanmış veritabanı akışlarında geçti. [ADR 1297](../../adr/1297-load-respondent-modules-on-ios-16.md) · [CI işi](https://github.com/ersinkoc/WrongForm/actions/runs/49774362317/job/153340952143)

### P7-T16c — Paketlenmiş kurulumda seçili kuruluş kapsamını doğrula
- [x] Durum
- Bağımlılık: P7-T13, P7-T16b
- Referans: §2.7, §2.9, 07 §4.4, 07 §4.6 ve ADR 1108
- Dosyalar: paketlenmiş şirket başvuru provası ve ASVS kanıtı
- Kabul kriterleri: İki kuruluşta da üye olan hesap, ilgili oturumla kuruluşa ait formu ve yanıtı okuyabilir. Aynı uç noktalar diğer seçili kuruluştan her iki yönde de 404 döndürür.
- Paketlenmiş kurulumda dört yetkili okuma başarılı oldu ve karşı kuruluşun dört okuması 404 döndü.

### P7-T16d — Paketlenmiş girişte ikinci faktör ve oturum yenileme
- [x] Durum
- Bağımlılık: P7-T16b
- Referans: §2.9, 07 §2, 07 §4.1 ve ADR 1109
- Dosyalar: `deploy/smoke-browser.mjs`, ASVS kanıtı
- Kabul kriterleri: Kurulum ve yeniden başlatma provalarında tarayıcı, ikinci faktörden önce ve sonra origin kapsamındaki oturum ve CSRF cookie kurallarını doğrular. İkinci faktör tamamlandığında iki değer yenilenir. SMTP'li çıkış provası önceki oturumun geçersiz kaldığını doğrular.
- SMTP'li ve SMTP'siz paketlenmiş kurulum, yeniden başlatma ve giriş provaları geçti.

### P7-T16e — Paketlenmiş yanıt eklerini seçili kuruluşta doğrula
- [x] Durum
- Bağımlılık: P7-T16c
- Referans: §2.7, §2.9, 07 §4.6 ve ADR 1110
- Dosyalar: paketlenmiş şirket başvuru provası ve ASVS kanıtı
- Kabul kriterleri: Her yerleşimde yetkili oturum özel PDF'yi indirir. Dosya türü, boyutu ve imzası yüklenen örnekle uyumludur. İki kuruluşta da üye olan hesabın diğer kuruluşa ait ek için bağlantı isteği 404 döner.
- İki yetkili PDF indirmesi başarılı oldu. Karşı kuruluşun iki dosya bağlantısı isteği 404 döndü.

### P7-T16f — Üretim bağımlılığı bildirimlerini CI'da denetle
- [x] Durum
- Bağımlılık: P7-T16a
- Referans: §2.9 ve ADR 1111
- Dosyalar: CI kaynak işi ve işletim kılavuzu
- Kabul kriterleri: Sabit pnpm sürümü üretim bağımlılıklarını npm kayıt servisinin bildirimleriyle karşılaştırır. Orta veya daha yüksek düzeydeki bulgular kaynak işini başarısız kılar. JSON sonucu CI çalışmasına eklenir.
- Yerel kayıt servisi denetimi 326 üretim bağımlılığında sıfır bildirim döndürdü. İş akışı actionlint ile doğrulandı.

### P7-T16g — Self-hosted imaj arşivini imzala ve doğrula
- [x] Durum
- Bağımlılık: P7-T14, P7-T16a
- Referans: §2.9 ve ADR 1112
- Dosyalar: `deploy/smoke-signed-images.sh` ve işletim kılavuzu
- Kabul kriterleri: Uygulama ve PDF imajlarını taşıyan arşivin SHA-256 manifesti yerel anahtarla Cosign imzası alır. Alıcı yüklemeden önce güvenilen açık anahtarı ve arşiv özetini doğrular. Değişen manifest veya arşiv çevrimdışı provada reddedilir.
- Cosign 3.1.6 ile uygulama ve PDF imajları doğrulandı. Dış ağ proxy üzerinden kapalıyken iki değiştirilmiş girdi de reddedildi.

### P7-T16h — Paketlenmiş form yayınında oturum kanıtını doğrula
- [x] Durum
- Bağımlılık: P7-T16c
- Referans: §2.9, 07 §2, 07 §4.4 ve ADR 1113
- Dosyalar: paketlenmiş şirket başvuru provası ve ASVS kanıtı
- Kabul kriterleri: İki yerleşimde de geçerli cookie'lere rağmen başlığı eksik yayın isteği `403 auth.csrf_invalid` döndürür. Aynı tekrar anahtarıyla SDK üzerinden gerekli kanıtı taşıyan istek yayımlar ve form yanıt alır.
- İki paketlenmiş yerleşimde de eksik başlık reddedildi. Ardından aynı anahtarla yayımlanan formlar ikişer yanıt aldı.

### P7-T16i — PostgreSQL bölüm politikalarını doğrula
- [x] Durum
- Bağımlılık: P7-T11b
- Referans: §2.9, 03 §9.1 ve ADR 1114
- Dosyalar: migration RLS ön kontrolü, aylık bölüm entegrasyon testi ve ASVS kanıtı
- Kabul kriterleri: Katalog denetimi tenant anahtarlı bölüm ebeveynlerini de kapsar. Yeni aylık alt tablolar zorunlu tenant politikasını taşır. Uygulama rolü alt tabloda doğrudan tablo yetkisi almaz ve üst tablodan yalnız etkin kuruluşun satırlarını görür.
- Migration RLS ön kontrolü, aylık bölüm bakımı ve atomik outbox geçişi PostgreSQL’de geçti.

### P7-T16j — Varsayılan rolleri yönetim uçlarında doğrula
- [x] Durum
- Bağımlılık: P7-T16c, P7-T16i
- Referans: §2.9, Faz 1 §2.5, 07 §4.2, 07 §4.4 ve ADR 1115
- Dosyalar: PostgreSQL yetki entegrasyonu ve ASVS kanıtı
- Kabul kriterleri: Beş varsayılan rol, iki kuruluşta form ayrıntısı, form kurulum seçenekleri, kuruluş bilgisi, üye ve rol listelerinde kendi yetkisiyle beklenen HTTP durumunu alır. Kendi formu görünür ve diğer kuruluşun formu 404 döner.
- PostgreSQL ve HTTP provalarında iki kuruluş, beş rol ve 60 beklenen HTTP yanıtı doğrulandı.

### P7-T16k — Çalışma imajlarında kaynak kontrolü kalıntılarını denetle
- [x] Durum
- Bağımlılık: P7-T14a, P7-T16g
- Referans: §2.9 ve ADR 1116
- Dosyalar: uygulama ve PDF imajı provaları, ASVS kanıtı
- Kabul kriterleri: Uygulama ve PDF çalışma dizinlerinde Git, Mercurial ve Subversion metadata'sı bulunmaz. Paket denetimi bu öğelerden birini içeren örneği reddeder.
- Uygulama ve PDF imajları denetimden geçti. Git, Mercurial ve Subversion örneklerinin üçü de reddedildi.

### P7-T16l — HTTP hata yanıtlarında iç ayrıntıları koru
- [x] Durum
- Bağımlılık: P7-T16b
- Referans: §2.9, 02 §4, 07 §2 ve ADR 1117
- Dosyalar: HTTP uygulaması testleri ve ASVS kanıtı
- Kabul kriterleri: Beklenmedik hata ve bağımlılık hatası yalnız belgelenen genel yanıt alanlarını içerir. HTTP durumuyla problem durumu, başlıktaki istek kimliğiyle gövdedeki kimlik eşleşir. Yanıt önbelleğe alınmaz.
- HTTP tarafında 18 odaklı test ve genel doğrulamada 2.918 test geçti.

### P7-T16m — Yerel parola davranışını ve açık ASVS maddelerini doğrula
- [x] Durum
- Bağımlılık: P7-T16d
- Referans: §2.9, 07 §4.1 ve ADR 0950, 0951, 1118
- Dosyalar: parola yenileme PostgreSQL testi ve ASVS kanıtı
- Kabul kriterleri: 64 karakteri aşan yeni parola kabul edilir. Girişte parolanın baş ve son boşlukları ile ortak uzun önekten sonraki karakterler korunur. ADR 0951 kararıyla açık kalan ASVS parola kataloğu maddeleri belgelenir.
- Parola yenileme, giriş ve HTTP davranışı için 22 odaklı test geçti.
- Kurulum ve parola ayrımı: İlk yönetici kurulduktan sonra kurulum anahtarını parola olarak kullanmak 401 döndürür ve oturum çerezi üretmez. Davet etkinleştirmesi ayrı kalır. Kuruluşa özgü parola sözcükleri listesi ve denetimi açık ASVS maddeleri olarak izlenir. [ASVS listesi](../../security/asvs.md)

### P7-T16n — Yerel denetim JSONL kayıt sınırını doğrula
- [x] Durum
- Bağımlılık: P7-T08c, P7-T11ge
- Referans: §2.4, §2.9 ve ADR 0798, 0801, 1119
- Dosyalar: denetim bölümü PostgreSQL ve CLI testi, ASVS kanıtı
- Kabul kriterleri: Çok satırlı Unicode denetim değeri tek JSONL kayıt satırında kalır. Çözülen değer özgün metinle eşleşir. Açık saat dilimi farkıyla yazılan kayıt, UTC Unix zamanını mikrosaniye hassasiyetinde dışa aktarır. Bölüm geçişinden sonra aynı kanıt dışa aktarılır ve çevrimdışı doğrulayıcı çalışır.
- Servislerin saat eşitlemesi, kurulum bazında kanıt gerektirir ve ASVS V16.2.2 altında açık izlenir.
- Denetim bölümü için beş PostgreSQL ve CLI entegrasyon testi geçti.

### P7-T16o — HTTP TRACE metodunu dinleyicide reddet
- [x] Durum
- Bağımlılık: P7-T16b, P7-T16l
- Referans: §2.9, 07 §2 ve ADR 1120
- Dosyalar: Node HTTP dinleyicisi, HTTP testi, Compose provası ve ASVS kanıtı
- Kabul kriterleri: TRACE, Fetch adaptöründen önce boş ve önbelleksiz 501 yanıtı alır. Uygulama rotası çağrılmaz. Paketlenmiş Compose kurulumunda davranış doğrulanır.
- HTTP tarafında 19 odaklı test, paketlenmiş Compose provası ve genel doğrulamada 2.919 test geçti.

### P7-T16p — Paketlenmiş izleme yüzeylerinin erişimini doğrula
- [x] Durum
- Bağımlılık: P7-T16b, P7-T14a
- Referans: §2.9, 07 §2, 07 §4.3 ve ADR 1121
- Dosyalar: Compose ve tarayıcı dağıtım provaları, ASVS kanıtı
- Kabul kriterleri: Varsayılan Compose kurulumunda genel hazır olma yanıtı yalnız durumu içerir. OpenAPI yayımlanır. Ayrıntılı izleme oturumsuz isteği reddeder ve MFA tamamlayan platform yöneticisine açılır. Genel dinleyici metrik ucu sunmaz.
- Paketlenmiş tarayıcı provasında kurulum ve yeniden başlatma sonrası giriş ile genel ve yöneticili sağlık kontrolleri geçti.

### P7-T16q — Güçlü parola biçimini okuyacak geçiş sürümünü hazırla
- [x] Durum
- Bağımlılık: P7-T14, P7-T16m
- Referans: §2.8, §2.9, 02 §11 ve ADR 0081, 1122
- Dosyalar: çekirdek parola biçimi, gerçek PostgreSQL ve HTTP giriş testi, ASVS kanıtı
- Kabul kriterleri: Aynı sunucu v1 ve v2 kayıtlarını doğru parolayla doğrular. Bilinmeyen biçim reddedilir. Yeni kayıtlar okuyucu geçişinde v1 kalır.
- Çekirdek testleri, gerçek PostgreSQL giriş ve parola yenileme, paketlenmiş Compose kurulumu ve genel doğrulama geçti.

### P7-T16r — Güçlü parola yazımını etkinleştir
- [x] Durum
- Bağımlılık: P7-T16q
- Referans: §2.8, §2.9, 02 §11 ve ADR 1122, 1123
- Dosyalar: çekirdek parola biçimi ve doğrulayıcısı, yükseltme provası, işletim kılavuzu
- Kabul kriterleri: Yeni özetler v2 biçiminde yazılır. Başarıyla doğrulanan v1 kayıtları parola değişikliğiyle yarıştığında güncel değeri korur ve uygun durumda v2 biçimine yükselir. Önceki okuyucu, yeni yazılan v2 özetleriyle giriş yapabilir. Geçişi ve geri alma tabanını doğrulayan prova geçer.
- Doğrulama: İki imaj da diğerinin ürettiği parola özetini doğruladı. Aynı PostgreSQL veritabanında ileri geçişten sonra giriş v1 kaydını v2 biçimine yükseltti. Okuyucu imajına dönüldüğünde yeni parola ve ikinci faktörle tarayıcı girişi başarılı oldu.

### P7-T16s — İmaj arşivi imza provasını CI'da zorunlu çalıştır
- [x] Durum
- Bağımlılık: P7-T16g
- Referans: §2.9 ve ADR 1112, 1124
- Dosyalar: `.github/workflows/ci.yml` ve işletim kılavuzu
- Kabul kriterleri: Zorunlu dağıtım işi CI uygulama imajını ve üretim PDF imajını aynı arşivde sınar. Cosign ikilisi çalıştırılmadan önce sabit SHA-256 özetiyle doğrulanır. Geçici anahtarla oluşturulan imza ve arşiv doğrulanır. Değişen manifest veya arşivin kabul edilmesi işi başarısız kılar.
- Doğrulama: İş akışındaki komutlar paketlenmiş iki imajla yerelde çalıştı. Sabit Cosign özeti, imza ve arşiv doğrulandı. Değişen iki girdi reddedildi.

### P7-T16t — Ana HTTPS alanında HSTS yayılımını doğrula
- [x] Durum
- Bağımlılık: P7-T16b
- Referans: §2.9 ve ADR 1125
- Dosyalar: Caddy Compose ve HTTPS provası, CI dağıtım işi, alan adı kılavuzu, ASVS kanıtı
- Kabul kriterleri: Ana hostta ayar kapalıyken HSTS yalnız host için bir yıl geçerlidir. Ayar açıldığında hem başarılı HTTPS yanıtı hem uygulama hata yanıtı alt alanları kapsayan tek HSTS başlığı taşır. HTTP yönlendirmesi HSTS taşımaz.
- Doğrulama: Yerel Caddy CA ile paketlenmiş kurulumda ayar kapalı ve açıkken HTTPS başlıkları doğrulandı. 404 yanıtı ve HTTP yönlendirmesi beklenen politikayı uyguladı.

### P7-T16u — Yeni yerel parola için asgari uzunluğu uygula
- [x] Durum
- Bağımlılık: P7-T16m, P7-T16r
- Referans: §2.9, 07 yerel parola uçları ve ADR 1126
- Dosyalar: çekirdek kimlik, yönetim kurulumu ve parola ilkesi, PostgreSQL testleri ve ASVS kanıtı
- Kabul kriterleri: Kurulum ve parola yenileme, Unicode kod noktası olarak sekizden kısa yeni parola kabul etmez. Daha yüksek etkin kuruluş sınırı korunur. Eski düşük politika değerleri okunur ve sekiz olarak uygulanır. Mevcut kısa parola giriş ve değişiklik doğrulamasında çalışır.
- Doğrulama: Kurulum şeması ve CLI kısa yeni parolayı reddetti. PostgreSQL prova hesabı eski kısa parolayla giriş yaptı. Hesap değişikliği kuruluş üyeliği olmadan ve düşük kayıtlı değerlerle tabanı, daha yüksek kuruluş değeriyle ilgili sınırı uyguladı.

### P7-T16v — Parola değişikliğinde diğer oturumları kapatma seçeneği
- [x] Durum
- Bağımlılık: P7-T16d, P7-T16u
- Referans: §2.9, 07 hesap parola uçları ve ADR 1127
- Dosyalar: hesap kimliği, SDK, hesap güvenliği ve PostgreSQL testleri
- Kabul kriterleri: Seçenek işaretlendiğinde parola güncellenir, yalnız aynı hesabın diğer oturumları kapanır ve sayı denetime yazılır. Güncel oturum çalışır. Başarısız parola değişikliği hiçbir oturumu kapatmaz. Seçenek işaretlenmediğinde mevcut oturum davranışı sürer.
- Doğrulama: PostgreSQL denetim yazma hatasında parola ve oturumları korudu. Paketlenmiş tarayıcı provasında seçenek kullanıldıktan sonra önceki oturum reddedildi ve isteği yapan oturum açık kaldı.

### P7-T16w — Yönetim oturumunun toplam süresini sınırla
- [x] Durum
- Bağımlılık: P7-T05v, P7-T05x, P7-T16d
- Referans: §2.2, §2.9, 07 yönetim oturumu ve ADR 1128
- Dosyalar: çekirdek yönetim oturumu, ikinci faktör, PostgreSQL doğrulaması ve işletim kılavuzu
- Kabul kriterleri: Etkinlik ilk açılıştan itibaren 168 saatlik sınırı aşmaz. Eski kayıtlar için sınır mevcut ilk açılış zamanından hesaplanır. TOTP ve passkey doğrulaması sınırı uzatmaz. Oturum listesi dolmuş kayıtları göstermez. Daha kısa hareketsizlik ve kuruluş süreleri etkisini korur.
- Doğrulama: PostgreSQL testlerinde etkinlik ve iki faktör türü ilk açılışın son tarihini korudu. Kilit beklerken sınırı aşan kayıt reddedildi. Hesap ve kuruluş listeleri süresi dolan eski kayıtları göstermedi. Paketlenmiş kurulum yeniden başlatıldığında kayan süresi ileri tarihli eski oturum reddedildi ve yeni tarayıcı girişi başarılı oldu.

### P7-T16x — ASVS Seviye 2 kontrol listesini eksiksiz izle
- [x] Durum
- Bağımlılık: P7-T16b, P7-T16w
- Referans: §2.9 ve ADR 1129
- Dosyalar: `docs/security/asvs.md` ve kontrol listesini doğrulayan araç
- Kabul kriterleri: Sabit ASVS 5.0.0 kaynağındaki 70 Seviye 1 ve 183 Seviye 2 kimliğinin her biri bir kez sınıflandırılır. Kanıt kapsamı, bilinen açık ve değerlendirilmeyi bekleyen gereksinim görünür. Bilinmeyen kimlik, yinelenen satır ve kopuk yerel kanıt bağlantısı reddedilir. Doğrulama sürüm uygunluğu ilan etmez.
- Doğrulama: Oluşturulan 253 kimlik sabit kaynakla birebir eşleşti. Değiştirilmiş katalog, yinelenen kimlik ve kopuk yerel bağlantı reddedildi. Çevrimdışı test, belge durumunu ve kimlik özetini denetler.
- Sorgu sınırı kanıtı: Gelen kutusu HTTP testi sekiz düzeyli filtreyi kabul eder. Derinlik, koşul sayısı veya liste operandı sınırı aşıldığında 422 döner. [ASVS 4.3.1 kanıtı](../../security/asvs.md)

### P7-T16y — Geçiş anahtarı iptalinde yakın tarihli giriş iste
- [x] Durum
- Bağımlılık: P7-T16d, P7-T16w
- Referans: §2.2, §2.9, 07 geçiş anahtarı uçları ve ADR 1130
- Dosyalar: geçiş anahtarı oturum kontrolü, HTTP iptali, hesap güvenliği arayüzü ve kabul testleri
- Kabul kriterleri: Eski giriş anahtarı listeleyebilir ama iptal edemez. Yeni giriş yalnız kendi anahtarını iptal edebilir. İptalden önceki transaction içinde oturum belirteci ve yakın tarihli giriş kanıtı yeniden doğrulanır. Arayüz girişten sonra hesap güvenliğine döner.
- Doğrulama: PostgreSQL eski giriş ve değişen belirteçle iptali reddetti. Yeni girişle iptal ve denetim kaydı başarılı oldu. Paketlenmiş tarayıcı provasında kayıt, birincil giriş, ikinci faktör ve iptal çalıştı.

### P7-T16z — Doğrulama uygulaması kodunu güncel adımla sınırla
- [x] Durum
- Bağımlılık: P7-T16d, P7-T16x, P7-T16y
- Referans: §2.9, Faz 1 §2, 07 MFA uçları ve ADR 1131
- Dosyalar: çekirdek TOTP eşlemesi, PostgreSQL kimlik testleri, paketlenmiş tarayıcı provası ve işletim kılavuzu
- Kabul kriterleri: Kurulum, MFA girişi ve kaldırma yalnız sunucu saatinin güncel 30 saniyelik adımını kabul eder. Bir önceki ve sonraki adım reddedilir. Kullanılmış adım tekrar kabul edilmez. Kayıtlı uygulamalar ve kurtarma kodları çalışır.
- Doğrulama: Birim testleri adımın iki sınırını ve tekrar kullanımını denetledi. 19 PostgreSQL testinde kurulum, eşzamanlı doğrulama, kurtarma kodu, oturumlar ve kaldırma geçti. Paketlenmiş tarayıcı provasında kayıt ve yeniden başlatma sonrası giriş tamamlandı.

### P7-T16aa — E-postayla giriş bağlantısını on dakikayla sınırla
- [x] Durum
- Bağımlılık: P7-T16z
- Referans: §2.9, Faz 1 e-posta bağlantısı, 03 kimlik modeli, 07 giriş uçları ve ADR 1132
- Dosyalar: çekirdek e-posta kimliği ve migration, HTTP onayı ve PostgreSQL kabul testi
- Kabul kriterleri: Yeni bağlantı üretimden itibaren en çok on dakika geçerlidir. Yükseltmeden önceki kayıtlar da on dakikayla sınırlıdır. GET üretim tarihini değiştirmez. Süresi biten bağlantı oturum oluşturmaz. Geçerli bağlantı yalnız bir kez kullanılır.
- Doğrulama: PostgreSQL yeni kaydın 600 saniyelik süresini, eski kayıtların on dakikada reddedilmesini ve geçerli bağlantının tek kullanımını doğruladı. Paketlenmiş tarayıcı provasında SMTP bağlantısı ve ikinci faktörle giriş tamamlandı.

### P7-T16ab — Kurulum ve parola girişinin tarayıcı kanıtını genişlet
- [x] Durum
- Bağımlılık: P7-T16aa
- Referans: §2.9, Faz 1 kurulum ve ADR 1133
- Dosyalar: ASVS kanıtı, kurulum rehberi ve PostgreSQL tarayıcı testi
- Kabul kriterleri: Boş kurulumda kullanılabilir hesap yoktur. Chromium'da yapıştırılan mevcut parola normal giriş ve MFA akışına ulaşır. Hesabın eski olması parolayı zaman aşımına uğratmaz. Taslak e-postasının oturum kanıtı verme davranışı ASVS 6.5.5 kapsamına alınır.
- Doğrulama: 10 PostgreSQL testinde temiz kurulum, iki yıllık hesapla Chromium üzerinden gerçek pano yapıştırma, MFA ve parola değişikliği denetlendi. ASVS tablosu sabit katalogla doğrulandı.

### P7-T16ac — Taslak bağlantısının yetkisini on dakikayla sınırla
- [x] Durum
- Bağımlılık: P7-T16ab, P3-T02d
- Referans: Faz 3 taslak ve devam, 07 public oturum uçları ve ADR 1133
- Dosyalar: taslak devam API'si, SQL migration, yetki ve yönlendirme sorguları, runtime devam ekranı ve PostgreSQL testleri
- Kabul kriterleri: Yeni bağlantı yetkisi en çok on dakika ve tek kullanımlıdır. Süresi biten bağlantı taslak içeriği veya oturum kanıtı döndürmez. Süresi geçen yeni nesil bağlantı, tarayıcıdaki açık onaydan sonra yalnız kayıtlı alıcıya ayrı bir erişim kanıtı gönderebilir. Yeniden gönderim alıcıyı göstermez ve ziyaret tek başına e-posta göndermez. Yükseltme öncesi bağlantılar için özgün tarayıcı oturumu yeni bağlantı isteyebilir. Kuruluş, yayın sürümü, taslak, şifreleme anahtarı ve süre sınırları korunur. Paylaşımlı ve atanmış veritabanı yerleşimleri aynı davranır.
- Doğrulama: Chromium, PostgreSQL, atanmış veritabanı ve Docker Compose provaları geçti. Süre dolunca erişim reddedildi. İki eşzamanlı yenileme, özgün alıcıya tek e-posta üretti. Oturum kapatılınca kurtarma verisi kaldırıldı.

### P7-T16ad — Öneriler tarayıcı doğrulaması ve e-posta görevi kapsamı
- [x] Durum
- Bağımlılık: P7-T16ac
- Referans: §2.9, Faz 2 düzenleyici, Faz 3 düzeltme, Faz 6 dış onay ve ADR 1134
- Dosyalar: ASVS kanıtı, mimari karar ve editör tarayıcı testi
- Kabul kriterleri: Klavyeyle e-posta ve onay kutusu ekleme testi, öneri penceresinin kapanmasını ve odağın açma düğmesine dönmesini bekler. Üretim ve Vite modunda öneriler güncel taslağı denetler. E-postayla yetkilendirilen düzeltme ve dış onay, ASVS 6.5.5 kapsamında açık iş olarak kaydedilir.
- Doğrulama: Üretim ve Vite modunda iki öneri senaryosu geçti. Düzeltme ve dış onayın mevcut davranışı 7 PostgreSQL testinde doğrulandı.

### P7-T16ae — E-posta düzeltme yetkisini on dakikayla sınırla
- [x] Durum
- Bağımlılık: P7-T16ad, P3-T09c
- Referans: Faz 3 düzeltme, 07 katılımcı düzenleme uçları, ADR 0460 ve ADR 1134
- Dosyalar: düzeltme kaydı, bildirim işçisi, public düzenleme uçları, runtime kurtarma ve PostgreSQL testleri
- Kabul kriterleri: Açık düzeltme isteğinin mevcut görev süresi korunur. Yalnız kısa e-posta kanıtı açık onaydan sonra mevcut alan kapsamına erişim verir. Tarama, önizleme ve eski bağlantı yanıt değerlerini açmaz. Açık kurtarma isteği yalnız özgün doğrulanmış alıcıya yeni kanıt yollar. Yetki kapanışı ve yanıt kaydı eşzamanlı tekrarları önler. Paylaşımlı ve atanmış veritabanı aynı davranır.
- Doğrulama: PostgreSQL eski bağlantı, yetki süresi, eşzamanlı kanıt takası, özgün alıcıya yenileme ve alan kapsamını denetledi. Chromium ve Docker kurulum provaları geçti.

### P7-T16af — Dış onay e-posta yetkisini on dakikayla sınırla
- [x] Durum
- Bağımlılık: P7-T16ad, P6-T06a, P6-T06b
- Referans: Faz 6 insan görevleri, 07 dış onay uçları, ADR 0778 ve ADR 1134
- Dosyalar: dış onay kanıtı, bildirim işçisi, public onay uçları, runtime kurtarma ve PostgreSQL testleri
- Kabul kriterleri: Görev son tarihi değişmeden kısa kanıt en çok on dakika geçerlidir. Eski bağlantı ve kurtarma tanıtıcısı görev özetini göstermez ve karar kaydetmez. Yeni kanıt yalnız özgün dış onaycıya gönderilir. Kaydedilen karar mevcut köken, görev ve tek kullanım kontrollerini korur. Paylaşımlı ve atanmış veritabanı aynı davranır.
- Doğrulama: Dört PostgreSQL senaryosu, özel alan adı testi, Chromium onay ve kurtarma testleri, SMTP'li Docker Compose provası ve genel doğrulamada 2.934 test geçti.

### P7-T16ag — Kuruluş davetinin oturum açmadığını doğrula
- [x] Durum
- Bağımlılık: P7-T16ad
- Referans: 07 kuruluş daveti ve ADR 1135
- Dosyalar: davet bütünleşme testi ve ASVS kanıtı
- Kabul kriterleri: Tek kullanımlık davet mevcut hesabın üyeliğini açar. Yetkilendirme oturumu oluşmaz ve anonim istemci kuruluş verisine erişemez.
- Doğrulama: PostgreSQL davet provasında yalnız bir kabul başarılı oldu. Oturum tablosuna kayıt eklenmedi, kimlik çerezi üretilmedi ve anonim kuruluş isteği 401 döndü.

### P7-T16ah — E-postayla yanıt takibini on dakikayla sınırla
- [x] Durum
- Bağımlılık: P7-T16af, P6-T11c
- Referans: Faz 6 takip, 07 kamu takip ucu ve ADR 1136
- Dosyalar: makbuz, takip, e-posta işçileri, runtime kurtarma ve PostgreSQL testleri
- Kabul kriterleri: Tarayıcı makbuzu devamlı takip yetkisi taşır. Alındı ve durum e-postaları ayrı ve en çok on dakikalık takip yetkisi taşır. E-posta kanıtı geçersizse eski bağlantı, yalnız uygun yanıtın özgün doğrulanmış alıcısına yenileme isteyebilir. Doğrulanmış adresi bulunmayan eski makbuzlar çalışır. Kapsam, özel alan adı, idempotency ve atanmış veritabanı kuralları doğrulanır.
- Doğrulama: Paylaşımlı ve atanmış PostgreSQL akışları, özel alan adı, Chromium yenileme arayüzü, fiziksel hedef dağıtım provası ve SMTP'li Docker Compose provası geçti. Genel doğrulamada 2.937 test geçti.

### P7-T16ai — Federasyon kimliğinin sağlayıcı kapsamını doğrula
- [x] Durum
- Bağımlılık: P7-T16ah, P7-T01, P7-T02
- Referans: §2.1, §2.9, 03 kimlik kayıtları ve ASVS V6.8.1
- Dosyalar: OIDC hesap eşleme testi, SAML giriş testi ve ASVS kanıtı
- Kabul kriterleri: Ayrı sağlayıcılardaki iki geçerli hesabın aynı kullanıcı tanımlayıcısı farklı kimlik kayıtlarına gider. Her OIDC sağlayıcısı sonraki girişte kendi hesabını bulur ve SAML oturumları ayrı hesaplarla çalışır. Doğrulanmış alan adındaki mevcut hesap eşlemesi ayrı kural olarak korunur.
- Doğrulama: OIDC hesap eşleme ve Chromium SAML sağlayıcı senaryoları geçti.

### P7-T16aj — Federasyon girişinde yerel MFA politikasını doğrula
- [x] Durum
- Bağımlılık: P7-T01, P7-T02, P7-T05
- Referans: §2.1, §2.9, 07 oturum politikası, ADR 0821, ADR 0843 ve ASVS V6.8.4
- Dosyalar: OIDC giriş ve SAML tarayıcı testleri, ASVS kanıtı
- Kabul kriterleri: Sağlayıcı girişi yerel MFA doğrulaması sayılmaz. İmzalı OIDC MFA iddiası ve geçerli SAML kimliği, kuruluşun yerel MFA gereksinimini karşılamaz.
- Doğrulama: OIDC kuruluş yetkisi verilmedi ve SAML portalı yerel MFA şartını uyguladı.

### P7-T16ak — Federasyon imzasını ve SAML girişinin tek kullanımını doğrula
- [x] Durum
- Bağımlılık: P7-T01, P7-T02
- Referans: §2.1, §2.9, ADR 0817, ADR 0841, ADR 0842, ADR 0850 ve ASVS V6.8.2–3
- Dosyalar: OIDC giriş testi, SAML protokol ve giriş testleri, ASVS kanıtı
- Kabul kriterleri: OIDC ve SAML, imzalanmış kimliği yapılandırılan doğrulama anahtarı eşleştiğinde kabul eder. SP başlatmalı SAML girişinde imzalı yanıt doğru tek kullanımlık isteğe bağlanır. Portal başlatmalı SAML girişinde imzalı assertion yalnız bir kez kabul edilir.
- Doğrulama: Hedefli federasyon paketinde 10 test ve genel doğrulamada 2.937 test geçti.

### P7-T16al — Paralel oturumları ve federasyon yeniden girişini doğrula
- [x] Durum
- Bağımlılık: P7-T16ak, P7-T05
- Referans: §2.2, 07 oturum politikası, ADR 0821, ADR 0843, ADR 1128 ve ASVS V7.1.2–3, V7.6.1
- Dosyalar: oturum bütünleşme testi, kurulum kılavuzu ve ASVS kanıtı
- Kabul kriterleri: Yeni giriş mevcut oturumları kapatmaz. Çıkış çağıran oturumu kapatır. Yerel süre veya sağlayıcı sürümü geçersiz olduğunda kuruluş oturumu yeniden giriş ister. Kurulum kılavuzu uygulama ve sağlayıcı oturumu arasındaki sınırı açıklar.
- Doğrulama: PostgreSQL testinde hem OIDC hem SAML için paralel oturum, ayrı çıkış, süre aşımı ve sağlayıcı sürümü doğrulandı.

### P7-T16am — Devre dışı hesapların oturumlarını iptal et
- [x] Durum
- Bağımlılık: P7-T05
- Referans: §2.2, 03 kimlik kayıtları, 07 oturum politikası, ADR 1137 ve ASVS V7.4.2
- Dosyalar: çekirdek migration, oturum üretimi, PostgreSQL doğrulaması ve ASVS kanıtı
- Kabul kriterleri: Genel hesap devre dışı bırakılınca tüm açık oturumlar aynı işlemde iptal edilir. Yeniden etkinleştirme önceki oturumları canlandırmaz. Yükseltme eski devre dışı hesapların oturumlarını iptal eder. Hesap durumu ve oturum üretiminin eşzamanlı yazımı tutarlı kalır.
- Doğrulama: 19 hedefli test, migration denetimi, Docker Compose kurulum provası ve genel doğrulamada 2.937 test geçti.

### P7-T16an — Yönetim sayfalarında görünür çıkış
- [x] Durum
- Bağımlılık: P7-T16al, P2-T06
- Referans: §2.2, 07 yönetim çıkışı, ADR 1138 ve ASVS V7.4.4
- Dosyalar: yönetim kabuğu, tam ekran düzenleyici kabuğu, çeviriler ve tarayıcı testi
- Kabul kriterleri: Kuruluş ve platform yönetimi, hesap, kuruluş seçimi, form oluşturucu, form önizlemesi, PDF düzenleyici ve yanıt düzenleyici çıkışa doğrudan erişim verir. Küçük ekranda da kontrol görünür. Düzenleyicide iptal veya başarısız çıkış oturumu ve düzenleyiciyi açık bırakır.
- Doğrulama: Beş Chromium testi, dört düzenleyici rotasını ve oturum iptalini kapsayan paketli Docker tarayıcı provası ve genel doğrulamada 2.942 test geçti.

### P7-T16ao — Federasyon girişinde açık kullanıcı adımı
- [x] Durum
- Bağımlılık: P7-T16ak, P7-T16al
- Referans: §2.1, §2.9, ADR 0823, ADR 0824, ADR 0844, ADR 0850 ve ASVS V7.6.2
- Dosyalar: kuruluş girişinin tarayıcı testi, Keycloak OIDC ve SAML bütünleşme testleri, ASVS kanıtı
- Kabul kriterleri: Kuruluş ve sağlayıcı seçeneklerinin gösterilmesi giriş başlatmaz. Kullanıcı bir iş hesabı sağlayıcısı seçtiğinde OIDC veya SAML başlangıç isteği gönderilir. Sağlayıcıyla giriş tamamlanana kadar uygulama oturumu yoktur. SAML portalından gelen geçerli kimlikle de WrongForm onay ekranındaki açık kullanıcı adımı oturum için gereklidir.
- Doğrulama: Yedi Chromium giriş testi, gerçek Keycloak ile OIDC ve SAML provaları, ASVS katalog denetimi ve genel doğrulamada 2.942 test geçti.

### P7-T16ap — Genel hesap oturumlarını kapatmadan önce yeniden doğrulama
- [x] Durum
- Bağımlılık: P7-T16an, P7-T16ao
- Referans: §2.2, 07 hesap oturumları, ADR 0852, ADR 1130, ADR 1139 ve ASVS V7.5.2
- Dosyalar: çekirdek oturum yönetimi, HTTP, SDK, hesap güvenliği, çeviriler ve oturum testleri
- Kabul kriterleri: Genel oturum başka oturumu veya tüm etkin oturumlarını kapatmadan önce son on dakika içinde doğrulanmış olmalıdır. Toplu iptal çağıran oturumu da kapatır, başka hesabı etkilemez ve tek denetim kaydı üretir. Eski oturum yeniden giriş bağlantısı görür. İptal edilen onay isteği oturumu kapatmaz.
- Doğrulama: 14 hedefli çekirdek ve PostgreSQL testi, mobil Chromium hesabı ekranı, iki tarayıcıyla Docker Compose provası ve genel doğrulamada 2.943 test geçti.

### P7-T16aq — Kuruluş sağlayıcısının oturum işlemlerinde yeniden doğrulama
- [x] Durum
- Bağımlılık: P7-T16aq1
- Referans: §2.1, §2.2, 07 hesap oturumları, ADR 0852, ADR 1141 ve ASVS V7.5.2
- Dosyalar: kimlik durumu ve migration, OIDC ve SAML uçları, Hesap Güvenliği, SDK ve bütünleşme testleri
- Kabul kriterleri: Kuruluş sağlayıcısı oturumunda yenilenen kimlik doğrulama, yalnız aynı kuruluş, sağlayıcı ve revizyondaki tekil veya tüm oturumları kapatmaya izin verir. Sağlayıcıyla yeniden giriş yapıldıysa güncel kullanıcı doğrulamasının kanıtı denetlenir.
- Doğrulama: Gerçek Keycloak ile OIDC ve SAML yeniden doğrulaması, 22 hedefli test, üç Chromium hesap güvenliği testi, migration ve paket kurulum provası ve genel doğrulamada 2.950 test geçti.

### P7-T16aq1 — Sağlayıcıda yeni doğrulama zamanını doğrula
- [x] Durum
- Bağımlılık: P7-T16ap
- Referans: §2.1, 06 kimlik sağlayıcıları, ADR 0817, ADR 0841 ve ADR 1140
- Dosyalar: birinci parti OIDC ve SAML eklentileri, SDK bildirimi ve protokol testleri
- Kabul kriterleri: Açık yeniden doğrulama isteği OIDC'de `max_age=0`, SAML'de `ForceAuthn` taşır. İmzalı doğrulama zamanı geçerli istek aralığındaysa üretici kabul eder. Eksik, eski veya gelecek zaman ve süresi dolan istek reddedilir. Normal girişle portal girişi mevcut sözleşmelerini korur.
- Doğrulama: 10 protokol testi ve genel doğrulamada 2.946 test geçti. Üretilen SDK bildirimi yeniden oluşturma denetiminden geçti.

### P7-T16ar — Kuruluş üyelerinin oturumlarını toplu kapat
- [x] Durum
- Bağımlılık: P7-T05k, P7-T05l, P7-T16aq
- Referans: §2.2, 07 üye oturumları, ADR 0880, ADR 0883 ve ADR 1142
- Dosyalar: kuruluş oturum yönetimi, HTTP uçları, SDK, Üyeler ekranı ve oturum testleri
- Kabul kriterleri: Etkin sistem sahibi seçili üyenin veya seçili kuruluştaki diğer etkin üyelerin etkin oturumlarını onaylayarak tek işlemde kapatır. Kapsam, tekil kapatmayla aynı kuruluş ve hesap kurallarını kullanır. Eşzamanlı tekrar tek toplu denetim kaydı üretir. Kuruluş değişimi açık onayı kapatır.
- Doğrulama: Dört odaklı çekirdek ve PostgreSQL testi, mobil Chromium provası ve Docker Compose kurulum provası geçti. Genel doğrulamanın kapsam koşusunda 2.951 test geçti.

### P7-T16as — Özel ek yükleme ve indirme kanıtını doğrula
- [x] Durum
- Bağımlılık: P3-T05, P7-T16i
- Referans: §2.9, Faz 3 §2.6, ADR 0331, ADR 0333, ADR 0356 ve ADR 0357
- Dosyalar: ASVS kanıtı ve imzalı özel dosya bağlantısı testi
- Kabul kriterleri: Yükleme boyutu ve oturum sınırları, üretilen depolama yolu, indirme başlığı ve süreli imzalı bağlantı mevcut testlerle doğrulanır. Aynı kurulum anahtarı ve kapsamı kullanan farklı amaçlara ait dosya imzaları birbirlerinin yerine geçmez. Genel dosya içeriğinin tür doğrulaması ve varsayılan kurulumda zararlı yazılım taraması ASVS'de açık kalır.
- Doğrulama: Altı dosyadaki 29 odaklı test, imza ve envanterin yedi testi ve genel doğrulamanın kapsam koşusundaki 2.952 test geçti. Ayrı 1 GiB aktarım provası bu koşuda etkinleştirilmedi.

### P7-T16at — Rol ve hassas alan erişimi kanıtını doğrula
- [x] Durum
- Bağımlılık: P7-T06e, P7-T06h, P7-T06i, P7-T16j
- Referans: §2.3, §2.9, 07 izin kataloğu ve yanıt düzenleme, ADR 0807, ADR 0814, ADR 0819 ve ADR 1115
- Dosyalar: yanıt düzenleme PostgreSQL testi ve ASVS kanıtı
- Kabul kriterleri: Belgelenen kuruluş ve çalışma alanı kapsamı ile hassas yanıt okuma ve yazma kuralları ASVS kanıtına bağlanır. Doğrulama sırasında hassas okuma izni geri alınınca yazma reddedilir. Yanıtın içeriği ve revizyonu, geçmişi ve güncelleme olayları aynı kalır.
- Doğrulama: Dört dosyadaki altı PostgreSQL testi, üç ASVS envanter testi ve genel doğrulamanın kapsam koşusundaki 2.952 test geçti.

### P7-T16au — İşletim ve denetim kayıtlarının envanterini doğrula
- [x] Durum
- Bağımlılık: P7-T08e, P7-T16n
- Referans: §2.4, §2.9, ADR 0796, ADR 0798 ve ADR 0801
- Dosyalar: kurulum kılavuzu, JSON günlük testi ve ASVS kanıtı
- Kabul kriterleri: Kılavuz dağıtım katmanlarının olay türünü, kayıt biçimini, saklama yerini, erişimini ve saklama sorumluluğunu belirtir. Yapılandırılmış günlükte çok satırlı Unicode mesaj tek JSON satırında kalır. Kuruluş zincirinin yerel dışa aktarımı ve erişim kuralları doğrulanır. Uzak denetim teslimi ASVS listesinde açık kalır.
- Doğrulama: Sekiz dosyadaki 18 odaklı test ve genel doğrulamanın kapsam koşusundaki 2.952 test geçti. ASVS envanteri sabit kaynak katalogla doğrulandı.

### P7-T16av — HTTP erişim retlerini ve istisnaları günlüğe bağla
- [x] Durum
- Bağımlılık: P7-T16l, P7-T16au
- Referans: §2.9, 07 §2 ve ADR 1143
- Dosyalar: HTTP adaptörü, sunucu bağlantısı, günlük testleri, kurulum kılavuzu ve ASVS kanıtı
- Kabul kriterleri: Eşleşen `403` yanıtı ve hata sınırında `5xx` yanıtına dönen istisna yalnız sunucu istek kimliğini, sabit işlem kimliğini ve durumu içeren bir kayıt üretir. İstek veya hata ayrıntıları sızmaz. Düz hazır olma yanıtı ve bulunamayan yol ayrı hata kaydı üretmez. Günlük yazıcısı hata verirse istemci aynı kısıtlı yanıtı alır.
- Doğrulama: Altı dosyadaki 28 odaklı HTTP ve PostgreSQL testi, Docker Compose kurulum provası ve genel doğrulamanın kapsam koşusundaki 2.953 test geçti.

### P7-T16aw — Reddedilen geçiş anahtarı ikinci faktörünü denetle
- [x] Durum
- Bağımlılık: P7-T05, P7-T16au
- Referans: §2.2, §2.9, 07 §4.1 ve ADR 0812 ve ADR 1144
- Dosyalar: geçiş anahtarı challenge işlemi, kimlik denetim sözleşmesi, PostgreSQL testi ve ASVS kanıtı
- Kabul kriterleri: Eşleşen challenge ve geçerli bekleyen oturumla reddedilen kanıt oturumu tamamlamaz, challenge'ı tüketmez ve tek denetim kaydı üretir. Kayıt yalnız kimlik, adım ve yöntem taşır. Aynı challenge ile geçerli tekrar çalışır ve başarı kaydı yazar.
- Doğrulama: 26 odaklı çekirdek testi, altı PostgreSQL testi, Chromium ile paketlenmiş geçiş anahtarı provası ve genel doğrulamanın kapsam koşusundaki 2.954 test geçti.

### P7-T16ax — Paketlenmiş Caddy HTTPS taşımasını doğrula
- [x] Durum
- Bağımlılık: P7-T16t
- Referans: §2.8, §2.9, ADR 1125 ve ADR 1145
- Dosyalar: Caddy Compose provası, alan adı kılavuzu ve ASVS kanıtı
- Kabul kriterleri: Paketli ana alan TLS 1.2 ve 1.3'ü kabul eder, normal bağlantıda 1.3 seçilir ve eski TLS sürümleri reddedilir. Doğru CA ve sertifika adı ile bağlantı kurulur. Güvenilmeyen sertifika, yanlış sertifika adı ve TLS adından farklı HTTP Host reddedilir. Şifresiz bağlantı aynı kaynak için HTTPS yönlendirmesi alır.
- Doğrulama: Paketlenmiş Caddy ve uygulamayla HTTPS provası, dokümantasyon derlemesi ve genel doğrulamanın kapsam koşusundaki 2.954 test geçti.

### P7-T16ay — Caddy ile uygulama arasındaki bağlantıları şifrele
- [x] Durum
- Bağımlılık: P7-T16ax
- Referans: §2.8, §2.9 ve ADR 1146
- Dosyalar: kurulum yapılandırması, HTTP dinleyicileri, Caddy Compose katmanı ve provası, CI, kurulum kılavuzu ve ASVS kanıtı
- Kabul kriterleri: İsteğe bağlı Compose katmanı uygulama ve sertifika izin dinleyicilerine sadece sertifika adı ve kurulum CA'sı doğruysa bağlanır. Caddy istekleri dış Host değeriyle iletir. Yanlış CA ve şifresiz bağlantı reddedilir. Eksik veya geçersiz anahtar yapılandırması başlangıcı durdurur.
- Doğrulama: Temel ve şifreli Compose HTTPS provaları, 28 odaklı test, dokümantasyon derlemesi ve genel doğrulamanın kapsam koşusundaki 2.956 test geçti.

### P7-T16az — PostgreSQL bağlantılarında doğrulanmış TLS'i zorunlu kıl
- [x] Durum
- Bağımlılık: P7-T13, P7-T14, P7-T16ay
- Referans: §2.8, §2.9 ve ADR 1147
- Dosyalar: PostgreSQL sürücüleri, Helm dağıtımı, yerel PostgreSQL TLS provası, CI, kurulum kılavuzu ve ASVS kanıtı
- Kabul kriterleri: Etkin politikada havuz, işçi kuyruğu ve bildirim aboneliği doğrudan URL'de `verify-full` ve mutlak CA dosyası ister. Geçerli CA ve host ile migration, sorgu, kuyruk ve bildirim çalışır. Yanlış CA ve sertifika adı ile bağlantı reddedilir. Helm CA dosyasını hem API hem işçiye bağlar.
- Doğrulama: Node 26.13.1 ile gerçek PostgreSQL ve pg_dump provası, dört atanmış veritabanı testi, Helm şablon denetimi ve genel doğrulamanın kapsam koşusundaki 2.959 test geçti.

### P7-T16ba — Özel PDF renderer bağlantısında sertifika doğrula
- [x] Durum
- Bağımlılık: P4-T02c, P7-T16ax
- Referans: §2.8, §2.9, ADR 0477 ve ADR 1148
- Dosyalar: PDF taşıması, renderer dinleyicisi, Compose katmanı ve paket provası
- Kabul kriterleri: Renderer sertifika ve anahtarla HTTPS dinler. İşçi yalnız yapılandırılmış origin için verilen CA'yı kullanır. İki izinli uç doğrulanmış TLS ve Bearer kanıtıyla çalışır. İlgisiz CA, yanlış sertifika adı ve şifresiz erişim reddedilir. CA dosyası HTTP origin ile kabul edilmez.
- Doğrulama: Üretim imajlarıyla Docker 29.10 amd64 üzerinde ve ADR 0476'daki geçici prova profiliyle PDF ile PNG üretildi. İlgisiz CA, yanlış sertifika adı, yanlış Bearer ve şifresiz istek reddedildi. Genel doğrulamanın kapsam koşusundaki 2.961 test geçti.

### P7-T16bb — Üretim bağımlılığı bildirimlerini düzenli izle
- [x] Durum
- Bağımlılık: P7-T16f, P7-T16x
- Referans: §2.9 ve ADR 1149
- Dosyalar: CI, zamanlanmış denetim, bağımlılık bakım politikası ve ASVS kanıtı
- Kabul kriterleri: Push ve PR mevcut orta önem eşiğini korur. Günlük ve elle başlatılan denetim varsayılan dalın üretim grafiğinde düşük veya daha yüksek düzeyde başarısız olur. Her iki koşu denetim raporunu başarısızlıkta da saklar. Politika düzeltme sürelerini ve aylık güncelleme incelemesini tanımlar.
- Doğrulama: Kurulumsuz temiz kopyada Node 26.13.1 ve pnpm 12.23.0 ile iki eşik sıfır bildirim döndürdü. Başarısızlık ve zaman aşımı benzetimleri rapor dosyasını ve başarısız çıkışı doğruladı. actionlint ve genel doğrulamanın kapsam koşusundaki 2.961 test geçti.

### P7-T16bc — Birinci parti testleri çalışma imajlarının dışında tut
- [x] Durum
- Bağımlılık: P7-T16k, P7-T16s
- Referans: §2.9 ve ADR 1150
- Dosyalar: JavaScript SDK paket bildirimi, çalışma paketi denetimi ve imzalama provası
- Kabul kriterleri: Derlenmiş SDK dışa aktarımları uygulama imajında bulunur. Birinci parti paket testi bulunan örnek reddedilir. Uygulama ve PDF renderer imajları imzalı arşivden önce denetlenir. Birinci parti çalışma varlıkları korunur.
- Paket provası: Eski uygulama imajı imzalamadan önce reddedildi. Temiz imajda SDK istemcileri, tip bildirimleri ve UI token dosyası doğrulandı. İki imajın imzası ve özetleri doğrulandı, değiştirilmiş girdi reddedildi. Paketlenmiş renderer HTTPS üzerinden PDF ve PNG üretti.
- Genel doğrulamanın kapsam koşusundaki 2.961 test geçti.

### P7-T16bd — Sabit biçimli özel dosyanın uzantısını doğrula
- [x] Durum
- Bağımlılık: P7-T16as
- Referans: §2.9, `07 §2`, ADR 0337 ve ADR 1151
- Dosyalar: özel görsel ve belge okuyucuları, tür saptama, testler ve dosya yükleme politikası
- Kabul kriterleri: PNG, JPEG, WebP, PDF ve DOCX özel uçlarında uzantı, başlık ve baytlar eşleşir. Bilinmeyen veya eksik uzantı ve DOCX'in `.zip` olarak adlandırılması reddedilir. Genel yanıt ekleri mevcut biçim ve form politikalarını korur. Yükleme politikası sınırları, tarama ve indirmeyi belgeler.
- Doğrulama: Tür saptama ve okuyucuların 20 testi, 18 PostgreSQL testi ve genel doğrulamanın kapsam koşusundaki 2.963 test geçti. Kimlik doğrulamalı PDF, DOCX ve görsel denemelerinde geçersiz adlar 422 döndü ve dosya kaydı oluşmadı.

### P7-T16be — DOCX arşiv sınırlarını yükleme ve açma öncesi denetle
- [x] Durum
- Bağımlılık: P5-T05o1, P7-T16bd
- Referans: §2.9, `07 §4.8`, ADR 0653 ve ADR 1152
- Dosyalar: ZIP dizin okuyucusu, DOCX arşiv denetimi ve metin çıkarıcı, yükleme ve ASVS kanıtı
- Kabul kriterleri: DOCX yükleme ve işçi, en fazla 10.000 girdi ve 4 MiB merkez dizin ile tek ana XML girdisi kabul eder. Ana XML dizinde bildirilen 2 MiB sınırını aşınca özel yükleme reddedilir. İşçi açılan bayt sınırını ve CRC denetimini korur. Genel ek ZIP dosyalarının kabul sözleşmesi korunur.
- Doğrulama: Tam 2 MiB ana XML ve 10.000 girdi hem yüklemede hem metin çıkarmada kabul edildi. Sınırları bir birim aşan dosyalar reddedildi. 25 odaklı test, dört PostgreSQL testi ve genel doğrulamanın kapsam koşusundaki 2.965 test geçti.

### P7-T16bf — Kurulum ağ bağlantılarını belgele
- [x] Durum
- Bağımlılık: P7-T16x, P7-T16ba
- Referans: §2.8, §2.9 ve ADR 1153
- Dosyalar: işletim ağ envanteri, kurulum kılavuzu, ASVS kanıtı ve kilit karşılaştırma testi
- Kabul kriterleri: Gelen bağlantılar, gerekli ve isteğe bağlı servisler ile kuruluş veya kurulum ayarının seçebildiği hedefler protokol ve erişim kuralıyla belgelenir. Test, paketlenen her `network:` izninin sahibini ve hedefini belgedeki kayıtla karşılaştırır.
- Doğrulama: Compose portları, Helm metrik ve renderer politikaları ve yedi eklenti ağ izni doğrulandı. Genel doğrulamanın kapsam koşusundaki 2.966 test geçti.

### P7-T16bg — Helm API ve işçi çıkışına izin listesi ekle
- [x] Durum
- Bağımlılık: P7-T14a, P7-T16bf
- Referans: §2.8, §2.9 ve ADR 1154
- Dosyalar: Helm değerleri, egress şablonu, CI provası, işletim kılavuzu ve ASVS kanıtı
- Kabul kriterleri: Her rol ayrı etkinleştirilir. Etkin boş liste giden bağlantıları varsayılan olarak reddeder. Kurallar port ve hedef ister. Etkin renderer'a yalnız aynı sürümün işçisinin mevcut erişimi korunur. İzinli ve izinsiz bağlantılar yalıtılmış Kubernetes provasında ayrışır.
- Doğrulama: Kind provasında API'nin veritabanına ve işçinin kendi sürümüne ait renderer'a erişimi çalıştı. API'nin renderer'a ve işçinin veritabanı ile diğer sürümün renderer'ına erişimi reddedildi. Helm paket ve şablon denetimleri, actionlint ve genel doğrulamanın kapsam koşusundaki 2.966 test geçti.

### P7-T16bh — Yönetim oturumunu sekmeler ve tarayıcı geçmişi arasında doğrula
- [x] Durum
- Bağımlılık: P7-T16an, P7-T16ap
- Referans: §2.2, `07 §4.1`, ADR 1138 ve ADR 1155
- Dosyalar: yönetim istemcisi, oturum yaşam döngüsü, tarayıcı provası ve ASVS kanıtı
- Kabul kriterleri: Başarılı çıkış diğer aynı kökenli sekmenin yönetim içeriğini kaldırır. Hatalı çıkış bunu tetiklemez. Geçmişten geri yüklenen belge güncel oturum ve kuruluş doğrulanana dek gizlenir. Yetki yoksa eski içerik gösterilmez. Arka planda zamanlanmış profil sorgusu ve kayıt silme eklenmez.
- Doğrulama: Paketlenmiş platform yönetiminde ilk sekmeden çıkınca ikinci sekme odaklanmadan giriş ekranına döndü. Chromium testleri geri yükleme, profil hatası, kapsam değişimi ve başarısız çıkışı kapsadı. Genel doğrulamanın kapsam koşusundaki 2.972 test geçti.

### P7-T16bi — Caddy HTTPS yönlendirmesini tarayıcı belgeleriyle sınırla
- [x] Durum
- Bağımlılık: P7-T16ax, P7-T16ay
- Referans: §2.8, §2.9 ve ADR 1156
- Dosyalar: Caddy yapılandırması, paket provası, özel alan adı kılavuzu ve ASVS kanıtı
- Kabul kriterleri: Ana ve özel form alanlarında HTML kabul eden belge GET/HEAD istekleri aynı hedefe 308 alır. API, sağlık, varlık, indirme ve değişiklik istekleri `Location` başlığı olmadan reddedilir. HTTPS trafiği ve TLS sertifika otomasyonu çalışmaya devam eder.
- Doğrulama: Eski Caddy yapılandırmasında HTTP API isteği 308 aldı. Yeni yapılandırma hem HTTP hem HTTPS upstream provasında belge yönlendirmelerini korudu ve makine isteklerini `Location` olmadan 400 ile reddetti. Yerel sertifika üretimi, varsayılan ACME yapılandırması, dokümantasyon derlemesi ve genel doğrulamanın kapsam koşusundaki 2.972 test geçti.

### P7-T16bj — Paketli Caddy şifre takımlarını doğrula
- [x] Durum
- Bağımlılık: P7-T16ax, P7-T16ay
- Referans: §2.8, §2.9 ve ADR 1157
- Dosyalar: Caddy paket provası ve ASVS kanıtı
- Kabul kriterleri: Ana ve isteğe bağlı özel form alanı, geçerli ECDSA sertifikasıyla TLS 1.2'de ECDHE ve doğrulamalı şifreleme takımlarını, TLS 1.3'te Go'nun doğrulamalı şifreleme takımlarını kabul eder. Yalnız CBC sunan TLS 1.2 reddedilir. Sürüm seçimi TLS 1.3'ü tercih eder. RSA kapsamı sabitlenmiş Caddy kaynak koduyla belgelenir.
- Doğrulama: Her iki alanda üç TLS 1.2 ve üç TLS 1.3 şifre takımıyla bağlantı kuruldu. Serbest sürüm seçimi TLS 1.3'ü tercih etti, yalnız CBC sunan istemci reddedildi. İki Compose provası ve genel doğrulamanın kapsam koşusundaki 2.972 test geçti.

### P7-T16bk — Paketli statik dosya dizinlerinin listelenmediğini doğrula
- [x] Durum
- Bağımlılık: P7-T16b, P7-T16ax
- Referans: §2.9 ve ADR 1158
- Dosyalar: paketlenmiş HTTP politikası ve Caddy provası, ASVS kanıtı
- Kabul kriterleri: Yönetim ve yayımlanmış form belge girişleri gerçek JavaScript dosyalarına ulaşır. Statik varlık ve eklenti dizin yolları, sondaki eğik çizgiyle veya çizgisiz HTML isterken 404 döndürür. Paketli Caddy aynı davranışı HTTPS üzerinden gösterir.
- Doğrulama: Ortak ve atanmış veritabanı kurulumlarında iki JavaScript girişi açıldı, altı dizin isteği 404 aldı. İki Caddy Compose provasında aynı dizin yanıtları ve genel doğrulamanın kapsam koşusundaki 2.972 test geçti.

### P7-T16bl — Çapraz kökenli tarayıcı yanıt politikasını uygula
- [x] Durum
- Bağımlılık: P7-T16b, P7-T16bk
- Referans: §2.9, `07 §2–3` ve ADR 1159
- Dosyalar: HTTP yanıt politikası, sunucu testi, paketlenmiş HTTP politikası ve ASVS kanıtı
- Kabul kriterleri: Uygulama, bir uç eklese bile CORS izin başlıklarını iletmez. Gerçek oturumla profil ve anonim yayımlanmış form normal içeriğini sunar. Farklı veya opak origin ile gelen isteklerde ve yükleme OPTIONS yanıtında CORS izni yoktur. Normal yanıt içeriği ve iframe CSP kuralları korunur.
- Doğrulama: Sunucu testi, uç tarafından eklenen yedi CORS başlığının kaldırıldığını ve ETag ile gövdenin korunduğunu doğruladı. Paketli profil, form, gömme betiği ve yükleme OPTIONS örnekleri iki veritabanı düzeninde geçti. Caddy HTTPS provası ve genel doğrulamanın kapsam koşusundaki 2.973 test geçti.

### P7-T16bm — Dış HTTP yönlendirmelerinde açık seçim iste
- [x] Durum
- Bağımlılık: P7-T16bf
- Referans: §2.9, `06 §9` ve ADR 1160
- Dosyalar: çekirdek HTTP taşıması, ağ envanteri, SDK sözleşmesi ve ASVS kanıtı
- Kabul kriterleri: Varsayılan ve `error` kipi bir yönlendirme geldiğinde ikinci bir bağlantı açmadan durur. `manual` yönlendirme yanıtını döndürür. `follow` her adresi doğrular, farklı origin'e çağıran başlıklarını taşımaz ve en fazla beş yönlendirme izler. Paketli çağıranların açık yönlendirme ayarları çalışır.
- Doğrulama: Varsayılan ve açık ret, elle inceleme, adres denetimi ve beş adım sınırı test edildi. İlgili 67 test ve genel doğrulamanın kapsam koşusundaki 2.974 test geçti.

### P7-T16bn — Azure Blob bağlantısını yapılandırılmış uçta tut
- [x] Durum
- Bağımlılık: P7-T16bm, P3-T05b2e3
- Referans: §2.9, ADR 0354 ve ADR 1161
- Dosyalar: Azure sürücü kaydı, gerçek HTTP testi, işletim ağ envanteri ve ASVS kanıtı
- Kabul kriterleri: Hesap anahtarı ve SAS bağlantı dizelerinde normal blob isteği çalışır ve 307 yanıtı başka istek açmadan depolama hatası olarak döner. Mevcut geçici hata yeniden deneme bütçesi korunur.
- Doğrulama: Her iki bağlantı dizesi için yerel HTTP provasında blob üstverisi ve baytları okundu, 503 tekrarlandı ve 307 için yalnız bir istek gönderildi. Altı eklenti testi, eklenti uygunluğu ve genel doğrulamanın kapsam koşusundaki 2.976 test geçti.

### P7-T16bo — S3 isteklerinde yapılandırılmış bölgeyi koru
- [x] Durum
- Bağımlılık: P7-T16bm, P3-T05b2e2
- Referans: §2.9, ADR 0353 ve ADR 1162
- Dosyalar: S3 sürücü kaydı, gerçek HTTP testi, işletim ağ envanteri ve ASVS kanıtı
- Kabul kriterleri: Normal imzalı S3 isteği yapılandırılmış bucket, bölge ve uçla çalışır. Bölge başlıklı 301 ve `Location` taşıyan 307 depolama hatası olarak döner. İkinci hedefe istek gönderilmez ve SDK'nın geçici hata yeniden deneme ayarları korunur.
- Doğrulama: Yerel HTTP provasında imzalı HEAD ve GET çalıştı, 301 ve 307 tek istekle sonlandı ve 503 aynı uçta yeniden denendi. Altı eklenti testi, eklenti uygunluğu ve genel doğrulamanın kapsam koşusundaki 2.977 test geçti.

### P7-T16bp — AWS container ve IMDSv2 kimlik bilgisi HTTP davranışını doğrula
- [x] Durum
- Bağımlılık: P7-T16bo
- Referans: §2.9, ADR 0353 ve ADR 1163
- Dosyalar: S3 eklentisi HTTP provası, işletim ağ envanteri ve ASVS kanıtı
- Kabul kriterleri: S3 eklentisinin kayıt yolunda container kimlik bilgisi sorgusu yönlendirme yanıtı alırsa yapılandırılmış adreste tekrarlanır. IMDSv1 geri dönüşü kapalıyken IMDSv2 token isteği yönlendirmeyle sonlanır. Her iki sağlayıcının normal akışında dönen geçici kimlik bilgisiyle imzalı nesne okuması başarılı olur.
- Doğrulama: Container servisinde 307 sonrasında aynı uçtan kimlik bilgisi alındı. IMDSv2 token isteği 307 ile sonlandı ve normal akışta geçici kimlik bilgisiyle S3 okuması yapıldı. Sekiz S3 testi ve genel doğrulamanın kapsam koşusundaki 2.979 test geçti.

### P7-T16bq — Dağıtım imajlarında Node hata ayıklama sinyalini kapat
- [x] Durum
- Bağımlılık: P7-T16a
- Referans: §2.8, §2.9 ve ADR 1164
- Dosyalar: uygulama ve PDF renderer Dockerfile'ları, paket provası, işletim kılavuzu ve ASVS kanıtı
- Kabul kriterleri: İki üretim imajında da Node üretim modunda çalışır ve `SIGUSR1` sonrasında inspector kapalı kalır. İmaj paket denetimi uygunsuz ayarı reddeder. Normal uygulama ve PDF işleyişi sürer.
- Doğrulama: Eski imaj eksik ayar nedeniyle reddedildi. İki yeni imaj sinyal ve imza denetiminden geçti. Yerel seccomp profili Chromium sandbox'ını etkin tutarken HTTPS üzerinden PDF ve PNG üretildi. Genel doğrulamanın kapsam koşusundaki 2.979 test geçti.

### P7-T16br — CSV dışa aktarma kodlamasını HTTP başlığında bildir
- [x] Durum
- Bağımlılık: P3-T10c, P7-T16b
- Referans: §2.9, `07 §4.6`, ADR 0428 ve ADR 1165
- Dosyalar: CSV yazıcısı, dışa aktarma indirme yolu, PostgreSQL testi ve ASVS kanıtı
- Kabul kriterleri: Yeni UTF-8 CSV dosyası charset bilgisini kaydeder. Eski kayıttaki `text/csv` başlığı, yalnız CSV dışa aktarma indirmesinde UTF-8 olarak tamamlanır. Türkçe karakter içeren tam gövde ve tek bayt isteği doğru başlık ve baytlarla döner. Mevcut dosya kaydı korunur.
- Doğrulama: Altı biçim testi, üç PostgreSQL dışa aktarma testi ve genel doğrulamanın kapsam koşusundaki 2.979 test geçti. Eski kaydın imzalı oturum ve API indirmeleri ile tek bayt yanıtı UTF-8 başlığı taşıdı.

### P7-T16bs — LibreOffice uyumluluk denetimine ayrı CI süresi ver
- [x] Durum
- Bağımlılık: P3-T10
- Referans: §2.9 ve ADR 1166
- Dosyalar: CI iş akışı
- Kabul kriterleri: LibreOffice kurulumu ve mevcut çalışma kitabı testi bağımsız CI işinde çalışır. `verify`, bu işin sonucunu gerekli denetimlerden biri olarak değerlendirir.
- Doğrulama: `actionlint` iş akışını doğruladı. Geçici Node 26 container'ında LibreOffice kurulumu ve `pnpm test:exports` geçti.

### P7-T16bt — Tarayıcı varlıklarında ve SAML metadata'da UTF-8'i doğrula
- [x] Durum
- Bağımlılık: P7-T16br, P7-T02d
- Referans: §2.9, `07 §3, §4.1` ve ADR 1167
- Dosyalar: SAML metadata yanıtı, paketli HTTP provası, PostgreSQL testi ve ASVS kanıtı
- Kabul kriterleri: Yönetim ve yayımlanmış form belgeleri ile bu belgelerin JavaScript ve CSS dosyaları doğru UTF-8 medya türü taşır. SAML metadata ucu UTF-8 XML bildirir ve Türkçe karakter içeren XML istemcide doğru çözülür.
- Doğrulama: Gerçek PostgreSQL ve HTTP dinleyicisiyle SAML metadata başlığı ve XML baytları doğrulandı. Yeni Docker imajında belgeler ve statik varlıklar iki veritabanı düzeninde doğrulandı. Genel doğrulamanın kapsam koşusundaki 2.979 test geçti.

### P7-T16bu — Paketli Caddy'de istemci IP kapsamını doğrula
- [x] Durum
- Bağımlılık: P7-T16ax, P7-T16ay
- Referans: §2.8, §2.9, `phase-1 §2.2–2.3` ve ADR 1168
- Dosyalar: Caddy Compose katmanı, paket provası, özel alan adı kılavuzu ve ASVS kanıtı
- Kabul kriterleri: Varsayılan boş vekil listesinde istemci bütçeleri TCP eşinin adresini kullanır. Yönetici Caddy adresini seçerse iki gerçek bağlantı kaynağı ayrı hız sınırı bütçeleri alır ve istemcinin gönderdiği yönlendirme başlığı bütçeyi değiştirmez. Prova HTTP ve HTTPS upstream ile çalışır.
- Doğrulama: Her iki Compose provası boş ve açıkça yapılandırılmış vekil listesinde beklenen hız sınırı davranışını gösterdi. Kılavuzdaki Compose önizlemesi, dokümantasyon derlemesi ve genel doğrulamanın kapsam koşusundaki 2.979 test geçti.

### P7-T16bv — Tek değerli sorgu parametrelerinin tekrarını reddet
- [x] Durum
- Bağımlılık: P7-T16b, P7-T16br
- Referans: §2.9, `07 §2` ve ADR 1169
- Dosyalar: HTTP bağdaştırıcısı, uç tanımları, imzalı indirme bütünleşme testi ve ASVS kanıtı
- Kabul kriterleri: Bildirilmiş tek değerli sorgu parametresi yinelenirse uç işleyicisi çağrılmaz ve 422 yalnız parametre adını belirtir. Sorgu ve başlık ayrı okunur. İmzalı indirme ile kendi tekrar denetimini yapan protokol uçları mevcut hata sözleşmelerini uygular.
- Doğrulama: 23 HTTP testi, 18 PostgreSQL testi ve genel doğrulamanın kapsam koşusundaki 2.980 test geçti. Yinelenen sorgu 422 aldı ve imzalı indirme yinelenen imzaya 404 döndürdü.

### P7-T16bw — JSON isteklerinde geçerli UTF-8
- [x] Durum
- Bağımlılık: P7-T16b, P7-T16bv
- Referans: §2.9, `06 §7`, `07 §2` ve ADR 1170
- Dosyalar: Ortak HTTP JSON okuyucusu, çekirdek ve eklenti HTTP testleri ve ASVS kanıtı
- Kabul kriterleri: Geçersiz UTF-8 çekirdek ve şemalı eklenti JSON uçlarında 400 döndürür. Parçalara bölünmüş geçerli UTF-8 değerleri korunur. Başlangıç BOM'u ve bayt sınırları mevcut kuralları izler.
- Doğrulama: Her iki HTTP rotası geçersiz diziyi reddetti. 28 HTTP testi, 10 PostgreSQL testi ve genel doğrulamanın kapsam koşusundaki 2.982 test geçti.

### P7-T16bx — Kimlik bilgisi yönetiminde HTTP alanlarını doğrula
- [x] Durum
- Bağımlılık: P7-T16b, P7-T16bw
- Referans: §2.9, `07 §4.1–4.2`, ADR 0092, ADR 0818 ve ADR 0853
- Dosyalar: API anahtarı, SCIM anahtarı ve OIDC sağlayıcı PostgreSQL bütünleşme testleri, ASVS kanıtı
- Kabul kriterleri: Anahtar çıkarımı ve listeleme yalnız sözleşmedeki alanları döndürür. OIDC oluşturma, güncelleme, ayrıntı ve liste yanıtlarında istemci sırrı ve dahili alanlar bulunmaz. İstemcinin gönderdiği salt okunur alanlar mevcut 422 davranışıyla reddedilir.
- Doğrulama: Üç PostgreSQL bütünleşme testi ve genel doğrulamanın kapsam koşusundaki 2.982 test geçti.

### P7-T16by — ASVS uygulanabilirlik kararlarını kaydet
- [x] Durum
- Bağımlılık: P7-T16b, P7-T16bx
- Referans: §2.9, `01 §10`, `07 §1 ve §4.1`, ADR 1129 ve ADR 1171
- Dosyalar: ASVS kontrol listesi, üreteç ve doğrulama testleri
- Kabul kriterleri: Uygulanmayan her ölçüt, listedeki tek kaydını ve gerekçesiyle yerel kanıt bağlantısını korur. Yinelenen veya kanıtsız karar reddedilir. İlk kararlar paketlenmiş HTTP, WebSocket ve OIDC rollerine dayanır.
- Doğrulama: 253 kimlik sabit katalogla eşleşti. 24 uygulanabilirlik kararı kaydedildi. Dört kontrol listesi testi, dört PostgreSQL gerçek zaman testi ve kapsam koşusundaki 2.983 test geçti.
- WebRTC değerlendirmesi: Paketli dağıtım HTTP ve WebSocket kullanır. TURN, DTLS-SRTP ve WebRTC sinyalleşmesine ait yedi V17 maddesinin her biri için kapsam kararı ve yerel kanıt kaydedildi. [ASVS listesi](../../security/asvs.md#not-applicable-to-the-bundled-distribution)

### P7-T16bz — CI PDF bağımlılıklarını ilgili işlerde kur
- [x] Durum
- Bağımlılık: P7-T16by
- Referans: `02 §9` ve ADR 1172
- Dosyalar: CI entegrasyon matrisi ve test konvansiyonları
- Kabul kriterleri: Altı entegrasyon işi korunur. İki genel PostgreSQL parçası Noto ve Poppler paketlerini Ubuntu arşivinden kurar. Dört Builder parçası bu paket kurulumuna gerek duymadan başlar.
- Doğrulama: İş akışı `actionlint` denetiminden geçti. Ubuntu 26.04 konteynerinde ilgisiz bir depo ekliyken üç paket kuruldu ve Poppler araçları bulundu. Dördüncü Builder parçasının 22 testi yerelde geçti.

### P7-T16ca — OIDC istemci denetimlerini doğrula
- [x] Durum
- Bağımlılık: P7-T01h, P7-T16by
- Referans: §2.1, §2.9, `07 §4.1`, ADR 0816, ADR 0817, ADR 0820 ve ADR 0823
- Dosyalar: OIDC HTTP ve PostgreSQL bütünleşme testi, ASVS kanıtı
- Kabul kriterleri: İki OIDC sağlayıcısı kendi geri çağrı adresini alır. Keşif issuer'ı, nonce veya audience uyuşmadığında giriş reddedilir. Geçerli girişte PKCE doğrulanır ve erişim ile yenileme belirteçleri tarayıcı yanıtlarına girmez.
- Doğrulama: Altı PostgreSQL testi, gerçek Keycloak ile tarayıcı provası ve genel doğrulamanın kapsam koşusundaki 2.983 test geçti. Sekiz OIDC istemci ölçütü ASVS kanıtlarına bağlandı.

### P7-T16cb — Yayımlanmış form kurallarını gönderim yolunda doğrula
- [x] Durum
- Bağımlılık: P7-T16by, P3-T07c
- Referans: §2.9, `phase-3 §2.4–2.5`, `04 §4–6`, ADR 0365 ve ADR 0366
- Dosyalar: Dolduran HTTP bütünleşme testi ve ASVS kanıtı
- Kabul kriterleri: Sunucu ziyaret ipuçlarından bağımsız olarak rota, tür ve koşullu zorunluluğu hesaplar. Yeniden yayından sonra açık oturum önceki sürümü kullanır. Gizli, pasif, ulaşılmamış veya tanımsız alanlar kalıcı yanıt ve olaya girmez. Gönderim limitleri için kapsamı doğrulanan kontroller ve ayrı kalan plan kotası görünürdür.
- Doğrulama: Dört PostgreSQL dosyasında 18 test ve genel doğrulamanın kapsam koşusundaki 2.983 test geçti. On iş kuralı ölçütü kanıta bağlandı. Aylık kuruluş plan kotası açık kaydedildi.

### P7-T16cc — Kuruluşun aylık yanıt kotasını uygula
- [x] Durum
- Bağımlılık: P7-T16cca, P7-T16ccb
- Referans: §2.7, `03 §6`, `07 §4.2 ve §4.5`, ADR 1173
- Kabul kriterleri: Kuruluşun plan kotası eşzamanlı gönderimlerde aşılmaz. Doğru veritabanında ölçülen kullanım yönetim API'sinde görünür. Makbuz tekrarı ikinci yer tüketmez.

### P7-T16cca — Aylık kabul sayısını sakla ve taşı
- [x] Durum
- Bağımlılık: P7-T16cb, P7-T13j
- Referans: §2.7, `03 §6` ve ADR 1173
- Dosyalar: çekirdek migration, Drizzle şeması, yanıt taşıma ve PostgreSQL testleri
- Kabul kriterleri: Geçerli ayın önceki kayıtları sayılır. Yeni kabul aynı işlemde eklenir. Geri alma veya silme sayacı yanlış değiştirmez. Sayaç tenant kapsamını, partition geçişini ve çevrimdışı taşıma tekrarlarını korur.
- Doğrulama: Dört dosyada 14 migration, şema ve taşıma testi geçti. PostgreSQL 19 ayrı hedef provası sayacın ilk ve tekrarlı kopyasını ve partition geçişinden sonra tek artışı doğruladı. Genel doğrulamanın kapsam koşusunda 2.983 test geçti. 100 alanlı gönderimin yerel P95 süresi 63,94 ms olarak ölçüldü.

### P7-T16ccb — Gönderimde planı denetle ve kullanımı göster
- [x] Durum
- Bağımlılık: P7-T16cca
- Referans: §2.7, `07 §4.2 ve §4.5` ve ADR 1173
- Dosyalar: Gönderim yazımı, kuruluş kullanım API'si ve arayüzü, HTTP ve tarayıcı testleri
- Kabul kriterleri: Birincildeki plan sınırı etkin veritabanındaki sayaçla uygulanır; paylaşılan ve atanmış hedeflerden aynı kullanım döner. Aşıma 402 döner ve başarılı makbuz tekrarlanabilir.
- Doğrulama: Paylaşılan PostgreSQL'de 17 test, atanmış PostgreSQL'de uçtan uca prova ve kuruluş ayarlarında iki Chromium testi geçti. Genel doğrulamanın kapsam koşusunda 2.983 test geçti. 100 alanlı gönderimin yerel P95 süresi 88,24 ms olarak ölçüldü.

### P7-T16cd — Kuruluşun form kotasını uygula
- [x] Durum
- Bağımlılık: P7-T16cc
- Referans: §2.7 ve §2.9, `03 §2`, `07 §4.2 ve §4.4`, ADR 1174
- Dosyalar: Form oluşturma, örnek kurulum, kuruluş kullanım API'si ve yönetim ekranları, PostgreSQL ve Chromium testleri
- Kabul kriterleri: Oluşturma ve kopyalama aynı kuruluş kotasını paylaşır. Başarılı istek tekrarlanabilir. Silme yer açar. Plan birincilden ve sayı etkin içerik veritabanından okunur. Kuruluş ayarları kullanımı ve limiti gösterir.
- Doğrulama: Dört dosyada beş PostgreSQL testi, ayrı PostgreSQL 19 hedef provası ve kuruluş ayarlarında iki Chromium testi geçti. Genel doğrulamanın kapsam koşusunda 2.983 test geçti.

### P7-T16ce — Kuruluşun dosya depolama kotasını uygula
- [x] Durum
- Bağımlılık: P7-T16cea, P7-T16ceb, P7-T16cec
- Referans: §2.7 ve §2.9, `03 §6`, `07 §4.2 ve §4.5`, ADR 1175
- Kabul kriterleri: Yüklemeler ve üretilen dosyalar aynı kuruluş bütçesini kullanır. Eşzamanlı işlemler sınırı aşmaz. Kuruluş ayarları saklanan ve ayrılan kullanım miktarını gösterir.

### P7-T16cea — Saklanan dosya baytlarını say
- [x] Durum
- Bağımlılık: P7-T16cd, P7-T13j
- Referans: §2.7, `03 §6`, ADR 0342 ve ADR 1175
- Dosyalar: Çekirdek migration, Drizzle şeması, dosya taşıma ve PostgreSQL testleri
- Kabul kriterleri: Mevcut temiz ve karantinadaki dosyalar sayılır. Boyut ve durum değişiklikleri aynı işlemde sayaca yansır. Silme, geri alma ve eşzamanlı yazımlar doğru sonucu verir. Çevrimdışı kopya ve tekrarı kaynakla eşleşir.
- Doğrulama: Altı dosyada 27 test, PostgreSQL 19 ayrı hedef taşıma provası ve migration denetimi geçti. Hedef toplamı farklı olduğunda taşıma reddedildi. Genel doğrulamanın kapsam koşusunda 2.983 test geçti.

### P7-T16ceb — Yüklemelerde kapasiteyi ayır
- [x] Durum
- Bağımlılık: P7-T16cea
- Referans: §2.7, `03 §6`, `07 §4.5` ve ADR 1175
- Dosyalar: Katılımcı yüklemeleri, yönetim dosya yüklemeleri, kuruluş kota okuması, aktarım dizini ve PostgreSQL testleri
- Kabul kriterleri: Gelen dosya ve etkin aktarım rezervasyonu içeriğin atanmış veritabanında aynı bütçeyi kullanır. Aktarımın tamamlanması rezervasyonu dosya boyutuna dönüştürür. Süresi biten aktarımlar veri temizliği beklemeden kapasiteden düşer.
- Doğrulama: On iki dosyada 38 odaklı test ve ayrı PostgreSQL 19 hedef provası geçti. Ayrı hedefte taşınmış aktif rezervasyon ve yönetim yüklemesi aynı sınıra dahil edildi. Genel doğrulamanın kapsam koşusunda 2.983 test geçti.

### P7-T16cec — Üretilen dosyaları denetle ve kullanımı göster
- [x] Durum
- Bağımlılık: P7-T16ceb
- Referans: §2.7, `07 §4.2`, ADR 1175
- Dosyalar: PDF, belge paketi, yanıt ve kişisel veri dışa aktarma işçileri, kuruluş API'si ve yönetim ekranı, DB ve Chromium testleri
- Kabul kriterleri: PDF ve dışa aktarma işleri yeni özel dosyaları aynı kota altında saklar. Kuruluş API'si ve yönetim ekranı sınırı, saklanan dosya baytlarını ve etkin rezervasyonları gösterir.
- Doğrulama: Altı dosyada 12 PostgreSQL testi ve üç Chromium testi geçti. Paylaşılan ve ayrı hedef işçileri kota reddinde yeni dosyayı yayımlamadı. Genel doğrulamanın kapsam koşusunda 2.983 test geçti.

### P7-T16cf — Yönetim giriş ve kurtarma kontrollerini doğrula
- [x] Durum
- Bağımlılık: P7-T16m, P7-T16by, P7-T16ca
- Referans: §2.1 ve §2.9, `07 §4.1`, ADR 0811, ADR 0850, ADR 0950, ADR 0951 ve ADR 1135
- Dosyalar: Kimlik doğrulama kılavuzu, parola sözleşme ve PostgreSQL testleri, ASVS kanıtı
- Kabul kriterleri: Yönetim giriş yöntemleri, deneme sınırları ve kurtarma kapsamı belgelenir. Deneme penceresi bitince etkin hesap tekrar giriş yapabilir. Parola istekleri ipucu ve güvenlik sorusu alanlarını reddeder. Açık kurtarma ve ikinci faktör ölçütleri ayrı kaydedilir.
- Doğrulama: On dosyada 18 odaklı test geçti. Beş ASVS ölçütüne kanıt eklendi, dört açık ölçüt tanımlandı ve iki ölçüt için uygulanabilirlik kararı kaydedildi. Genel doğrulamanın kapsam koşusunda 2.984 test geçti.

### P7-T16cg — PostgreSQL CI çalıştırıcısında PDF paket kaynağını sabitle
- [x] Durum
- Bağımlılık: P7-T16bz
- Referans: `02 §9`, ADR 1172 ve ADR 1176
- Dosyalar: CI entegrasyon matrisi ve test konvansiyonları
- Kabul kriterleri: PostgreSQL parçaları imzalı Ubuntu arşivinden Noto ve Poppler kurar. Kaynak yoksa veya yenilenemezse test adımı anlaşılır biçimde durur. Editör parçaları mevcut çalıştırıcıda sürer.
- Doğrulama: `actionlint` geçti. Ubuntu 24.04 konteynerinde kaynak yenilendi, üç paket kuruldu ve `pdfsig` bulundu. GitHub koşusu dağıtılan çalıştırıcı için izlenir.

### P7-T16ch — Tarayıcı yanıtı ve gömme sınırlarını doğrula
- [x] Durum
- Bağımlılık: P7-T16b, P7-T16by
- Referans: §2.9, `07 §2–3`, ADR 0348, ADR 0407 ve ADR 1159
- Dosyalar: Gömme bileşeni ve gönderim makbuzu Chromium testleri, tarayıcı yanıtları kılavuzu ve ASVS kanıtı
- Kabul kriterleri: Yalnız güncel iframe'den gelen, izinli origin ve geçerli gövdeye sahip mesaj uygulanır. Bileşen etiketi ve yayımlanmış onay mesajı düz metin olarak gösterilir. Dosya, API ve tarayıcı dağıtım sınırları ile açık ölçütler belgelenir.
- Chromium'da üç hedefli test, HTTP ve PostgreSQL paketinde 33 hedefli test ve genel doğrulamada 2.985 test geçti.

### P7-T16ci — Yönetim oturumu cookie adlarını host kapsamına al
- [x] Durum
- Bağımlılık: P7-T16ch
- Referans: §2.9, `07 §2`, ADR 0080, ADR 1128 ve ADR 1177
- Dosyalar: HTTP kimlik doğrulama, birinci parti giriş, SDK, Chromium ve PostgreSQL testleri
- Kabul kriterleri: HTTPS tarayıcıları yönetim oturumu ve CSRF cookie'lerini `__Host-` adlarıyla alır. Mevcut eski oturum olağan koşullarla sona erene kadar kullanılabilir. Tekrarlı ön ekli oturum veya farklı ad grubundan CSRF istekleri reddedilir. Yeni giriş eski çifti, çıkış iki çifti sonlandırır.
- Doğrulama: HTTPS Chromium provası eski oturumla değişiklik yapmayı, yeni girişte eski cookie'lerin kaldırılmasını ve yeni oturumla SDK üzerinden değişiklik yapmayı doğruladı. Odaklı paketlerde 74 test, genel doğrulamada 2.985 test geçti.

### P7-T16cj — Form onayı yönlendirmelerini izinli origin'lerle sınırla
- [x] Durum
- Bağımlılık: P7-T16ch
- Referans: §2.9, `07 §4.5`, ADR 0367 ve ADR 1178
- Dosyalar: Dağıtım ayarı, gönderim işleyicisi, PostgreSQL testi ve güvenlik kanıtı
- Kabul kriterleri: Kurulum ve doğrulanmış kuruluş adresleri çalışır. Dış hedef tam HTTPS origin eşleşmesi gerektirir. İzin verilmeyen yeni yönlendirme yayımlanmış metne, izni sonradan kaldırılan kayıtlı makbuz yerleşik metne döner. Tekrar isteği yeni yanıt yazmaz.
- Doğrulama: 59 odaklı birim testi ve 17 PostgreSQL gönderim testi geçti. PostgreSQL provası onaylı dış hedefi, izni kaldırılmış şifreli makbuzu ve kurulum adresine göre çözümlenen yerel yolu kapsadı. Genel doğrulamada 2.991 test geçti.

### P7-T16ck — Paketlenmiş Caddy üzerinden güvenli ortak düzenlemeyi doğrula
- [x] Durum
- Bağımlılık: P7-T16ch, P7-T16ci
- Referans: §2.9, `01 §10`, ADR 1156, ADR 1179
- Dosyalar: Caddy paket provası, gerçek zamanlı bağlantı sınaması ve ASVS kanıtı
- Kabul kriterleri: Ana hostun sertifikası doğrulanır ve bir kuruluş editörü WSS üzerinden kendi taslağına katılır. Varsayılan Compose ve HTTPS upstream kipleri geçer. Açık HTTP dinleyicisi aynı yükseltmeyi yönlendirmeden reddeder.
- Doğrulama: İki Caddy Compose provası ve dört PostgreSQL gerçek zamanlı bağlantı testi geçti. Genel doğrulamada 2.991 test geçti.

### P7-T16cl — Federasyon tarayıcı kanıtı cookie adlarını güvenceye al
- [x] Durum
- Bağımlılık: P7-T16ci
- Referans: §2.9, `07 §4.1`, ADR 1180
- Dosyalar: OIDC, SAML ve portal giriş uçları, federasyon cookie yardımcı işlevi, PostgreSQL ve tarayıcı testleri
- Kabul kriterleri: Üç federasyon kanıtı `__Secure-` adıyla ve kendi geri çağrı yoluyla verilir. Geçerli eski kanıt tamamlanabilir. Tercih edilen ad mevcutsa eksik veya tekrarlı değer eski ada dönmez. Sonuçta önceki ve yeni kanıt cookie'leri aynı yolda sonlandırılır.
- Doğrulama: 13 odaklı HTTP ve cookie testi, üç PostgreSQL giriş testi, iki gerçek Keycloak tarayıcı provası ve genel doğrulamada 2.993 test geçti.

### P7-T16cm — Önizleme senaryolarındaki değerleri sınırla
- [x] Durum
- Bağımlılık: P7-T16b, P7-T16ch
- Referans: §2.9, P2-T12c, ADR 0239 ve ADR 1181
- Dosyalar: Senaryo saklama, editör ve PDF önizleme tüketicileri, yerelleştirme ve tarayıcı testleri
- Kabul kriterleri: Hassas, hesaplanan ve dosya referansı taşıyan değerler yeni kayda yazılmaz. Eski kayıttan yalnız güncel şemanın izin verdiği alanlar yüklenir. İç içe tekrarların güvenli alanları ve sıra bilgisi korunur. Var olan kayıt yükleme sırasında yeniden yazılmaz.
- Doğrulama: Beş odaklı Node ve Chromium testi, PostgreSQL kullanan iki üretim ve Vite editör senaryosu ve genel doğrulamada 2.995 test geçti.

### P7-T16cn — Özel API yanıtlarının önbelleğini HTTP sınırında kapat
- [x] Durum
- Bağımlılık: P7-T16b, P7-T16cm
- Referans: §2.9, `07 §2`, ADR 1182
- Dosyalar: HTTP bağdaştırıcısı, yanıt politikası, eklenti ve paket tarayıcı sınamaları
- Kabul kriterleri: API ve kimlik doğrulamalı yanıtlar, özel dosyalar, cookie yanıtları, HEAD ve hatalar korunan kapsamda `no-store` taşır. Handler daha gevşek önbellek başlığı verirse bağdaştırıcı kapatır. Dosya aralığı ve ETag ile statik dosya yeniden doğrulaması çalışır.
- Doğrulama: 31 odaklı HTTP testi, 23 PostgreSQL testi, iki paketli veritabanı düzeni ve genel doğrulamada 2.996 test geçti.

### P7-T16co — Onaylanan çıkıştan sonra açık yönetim içeriğini gizle
- [x] Durum
- Bağımlılık: P7-T16bh
- Referans: §2.9, `07 §4.1`, ADR 1155 ve ADR 1183
- Dosyalar: Yönetim oturum izleyicisi, uygulama girişi, Chromium testleri ve ASVS kanıtı
- Kabul kriterleri: Başarılı çıkış bildirimi devam eden profil sorgusunu iptal eder ve eski yönetim içeriğini hemen gizler. Profil sorgusu tamamlanamasa da açık diyaloglar görünmez. Geçmişten geri yüklenen belgede de açık diyaloglar doğrulamayı bekler. Başarısız çıkış isteğinin mevcut hata davranışı korunur.
- Doğrulama: Chromium provası bekleyen profil isteğinin iptalini, geç gelen profil sonucunun yok sayılmasını ve geçmişten dönen açık diyaloğun doğrulama öncesi gizli kalmasını kapsadı. Genel doğrulamada 2.997 test geçti.

### P7-T16cp — Kullanılamayan e-posta girişini açıkla
- [x] Durum
- Bağımlılık: P7-T16cf
- Referans: §2.1, `07 §4.1`, ADR 0125 ve ADR 1184
- Dosyalar: Yönetim giriş ekranı, Türkçe ve İngilizce metin, Chromium testleri
- Kabul kriterleri: E-posta girişini seçen bir URL'de, başarılı keşif yöntemi listelemiyorsa açıklama ve diğer giriş seçenekleri görünür. Keşif hatası aynı açıklamayı göstermez. Parola ve e-posta arasındaki geçiş kuruluşu ve dönüş hedefini korur.
- Doğrulama: 10 Chromium testi geçti. Yeni senaryolar parola kullanılabilirken, yerel yöntem yokken ve sağlayıcı keşfi hata verdiğinde doğru görünümü doğruladı. Genel doğrulamada 3.000 test geçti.

### P7-T16cq — Yerel parolayı kayıtlı doğrulama faktörleriyle kurtar
- [x] Durum
- Bağımlılık: P7-T16cf, P7-T16cq1, P7-T16cq2, P7-T16cq3
- Referans: §2.1, §2.9, ADR 0950, ADR 1185, ASVS 6.4.3
- Dosyalar: Kimlik kurtarma hizmeti, yönetim giriş ve kurtarma ekranları, PostgreSQL ve Chromium testleri
- Kabul kriterleri: Etkin yerel hesap önceden kayıtlı geçiş anahtarı veya hazır e-posta yöntemiyle kurtarmaya başlayabilir. Mevcut MFA şartları uygulanır. Kanıt amaca ve tarayıcıya bağlı, kısa ömürlü ve tek kullanımlıktır. Parola, denetim kaydı ve oturum iptalleri atomiktir. Normal giriş, kuruluş politikası ve hesap durumunun gizliliği korunur.
- Doğrulama: Paketlenmiş Chromium akışı önceden kayıtlı WebAuthn anahtarıyla başladı, zorunlu TOTP olmadan reddedildi ve geçerli TOTP sonrası yeni parolayla normal girişe döndü. E-posta HTTP ve arayüz testleri ile şablon testi geçti. Genel doğrulamada 3.045 test geçti.

### P7-T16cq1 — Yerel parola yazımında güncel hesap politikasını uygula

- [x] Durum
- Bağımlılık: P7-T16cf
- Referans: §2.1, ADR 0951 ve ADR 1185
- Dosyalar: çekirdek parola yazımı, oturum servisi ve kimlik testleri
- Kabul kriterleri: Mevcut yerel parolayı değiştiren ortak işlem, etkin kuruluşların en uzun parola şartını ve eski katalog gereksinimini parola yazımıyla aynı PostgreSQL ifadesinde uygular. Başarısız politika denetimi parola özetini veya oturumları değiştirmez. Giriş ve denetim kaydı davranışı korunur.
- Doğrulama: 23 odaklı birim testi ve 4 PostgreSQL entegrasyon testi geçti. Genel doğrulamada 3.041 test geçti.

### P7-T16cq2 — Kurtarma kanıtını parola yazımıyla aynı işlemde tüket

- [x] Durum
- Bağımlılık: P7-T16cq1
- Referans: §2.1, §2.9, ADR 1185 ve ADR 1310
- Dosyalar: çekirdek kurtarma işlemi, kimlik denetimi, PostgreSQL migration ve şema tanımı, kimlik ve PostgreSQL testleri
- Kabul kriterleri: Beş dakikalık kurtarma kanıtı tarayıcıya, kurulum kökenine, birincil kurtarma yöntemine ve mevcut yerel hesap durumuna bağlıdır. Başlangıç ve sonuç denetimleri hesap ve etkin üye rollerinin MFA kurallarını uygular. Birincil geçiş anahtarı ek faktör sayılmaz. Faktör denetimi başarısız olduğunda işlem geri alınır. Başarı kanıtı tüketir, parolayı güncel politikayla yazar, tüm uygulama oturumlarını iptal eder ve denetim kaydı ekler. Eşzamanlı veya farklı tarayıcıdan kullanım ikinci bir parola yazamaz.
- Doğrulama: Odaklı PostgreSQL, migration, şema ve birim koşularında 18 test geçti. Genel doğrulamada 3.043 test geçti. Faktör sağlayıcıları ve giriş ekranı P7-T16cq kapsamında doğrulanır.

### P7-T16cq3 — Kurtarma kanıtını yerel doğrulama sağlayıcılarına bağla

- [x] Durum
- Bağımlılık: P7-T16cq2
- Referans: §2.1, §2.9, ADR 1185, ADR 1310 ve ADR 1311
- Dosyalar: parola kurtarma HTTP hizmeti, kimlik faktörleri, SMTP şablonu ve PostgreSQL testleri
- Kabul kriterleri: E-posta isteği genel yanıtla tamamlanır ve sır yalnız amaçlı e-postaya gider. Geçiş anahtarı doğrulaması önceden kayıtlı ve hedef hesaba ait bir kimlik bilgisi ister. Ek MFA kanıtı aynı işleme bağlıdır. HTTP uçları köken, tarayıcı ve kullanım sınırlarını uygular, yönetim oturumu oluşturmaz.
- Doğrulama: PostgreSQL HTTP testi köken, tarayıcı, e-posta, ek WebAuthn seçeneği, tekrar ve IP kotasını doğruladı. Paketlenmiş Chromium provasında geçiş anahtarı ve TOTP birlikte kurtarmayı tamamladı. Ayrı Chromium arayüz testi e-posta isteğini ve yeni parola onayını doğruladı.

### P7-T16cr — Tarayıcı paketinde sunulan dosya türlerini sınırla
- [x] Durum
- Bağımlılık: P7-T16bk, P7-T16cn
- Referans: §2.9, `07 §3`, ADR 0335, ADR 1158 ve ADR 1186
- Dosyalar: Ortak yönetim ve doldurma statik dosya yükleyicisi, HTTP testi ve tarayıcı yanıtları kılavuzu
- Kabul kriterleri: Yönetim ve katılımcı paketleri izinli dosyaları doğru içerik türüyle sunar. Derleme dizinine kopyalanan kaynak kodu, kaynak haritası, tanılama ve log dosyaları GET ve HEAD isteklerinde 404 döner. HTML belge yolları ve statik önbellek başlıkları çalışır.
- Doğrulama: 10 odaklı HTTP testi ve iki veritabanı düzeninde paketli tarayıcı provası geçti. Üretim imajındaki iki tarayıcı paketinde kaynak haritası veya kaynak haritası bildirimi bulunmadı. Genel doğrulamanın ikinci koşusunda 3.001 test geçti.

### P7-T16cs — Veri koruma sınıflarını ve kanıtlarını belgele
- [x] Durum
- Bağımlılık: P7-T06, P7-T09, P7-T16x, P7-T16cn
- Referans: §2.3, §2.5, §2.9, `03 §3–10`, ADR 1187 ve ASVS 14.1–14.2
- Dosyalar: Güvenlik veri envanteri, kurulum kılavuzu, ASVS kanıtı
- Kabul kriterleri: Kimlik, form, yanıt, dosya, çıktı, log, yedek, tarayıcı ve entegrasyon akışları içerik ve kopya düzeyinde sınıflandırılır. Her sınıf erişim, şifreleme, bütünlük, saklama ve log kurallarına bağlanır. PostgreSQL testleri seçili yerleşik davranışları doğrular ve kapsanmayan dağıtım koşulları açık gereksinim olarak izlenir.
- Doğrulama: 28 yerel kaynak bağlantısı, ASVS kontrol listesi ve 13 PostgreSQL testi doğrulandı. Altı ASVS maddesinde yerleşik kanıtlar ve açık kalan kapsam kaydedildi. Genel doğrulamada 3.001 test geçti.

### P7-T16ct — Yeni dış onay kanıtını HTTP adresinden çıkar
- [x] Durum
- Bağımlılık: P7-T16af, P7-T16cs
- Referans: §2.9, `07 §3, §4`, ADR 0778, ADR 1134 ve ADR 1188
- Dosyalar: Dış onay e-postası, runtime, SDK, HTTP ve özel alan adı yolları, Chromium ve PostgreSQL testleri
- Kabul kriterleri: Yeni e-posta bağlantısında kanıt tarayıcı parçasındadır. Belge isteğinde gönderilmez. Okuma, karar ve yeni bağlantı isteği sabit API yollarında Bearer başlığı kullanır. Eski bağlantı ve istemci yolları mevcut süre, tenant ve aynı kaynak kurallarıyla çalışır. Her iki veritabanı düzeninde ilk okuma kararı kaydetmez ve tekrar karar reddedilir.
- Doğrulama: İki Chromium testi, paylaşımlı ve atanmış veritabanları dahil 10 PostgreSQL testi ve SMTP'li Docker Compose provası geçti. Paket provası tarayıcının belge isteğinde kanıtı göndermediğini ve API isteğinde yalnız Bearer başlığını kullandığını doğruladı. Genel doğrulamada 3.001 test geçti.

### P7-T16cu — Yeni takip kanıtını HTTP adresinden çıkar
- [x] Durum
- Bağımlılık: P7-T16ah, P7-T16ct
- Referans: §2.9, `07 §3, §4`, ADR 1136 ve ADR 1189
- Dosyalar: Tarayıcı makbuzu, takip ve kurtarma sayfası, e-posta işçileri, SDK, HTTP ve özel alan adı yolları
- Kabul kriterleri: Yeni makbuz ve e-posta bağlantıları yetkiyi tarayıcı parçasında taşır. İlk belge isteği kanıtı içermez. Durum ve açık yenileme istekleri sabit API yollarında Bearer başlığı kullanır. Eski bağlantılar mevcut süre ve kapsamla çalışır. İki veri yerleşiminde özgün doğrulanmış alıcı ve özel alan adı kuralları korunur.
- Doğrulama: Dört Chromium testi ve paylaşımlı, atanmış ve özel alan adı senaryolarını kapsayan 26 PostgreSQL testi geçti. Genel doğrulamada 3.001 test geçti.

### P7-T16cv — Düzeltme ve düzenleyici kanıtlarını HTTP adresinden çıkar
- [x] Durum
- Bağımlılık: P7-T16ae, P7-T16cu
- Referans: §2.9, `07 §3, §4.5`, ADR 0827, ADR 1134 ve ADR 1190
- Dosyalar: Düzeltme e-postası, runtime, SDK, katılımcı düzenleme uçları, özel alan adı yolları
- Kabul kriterleri: Yeni e-posta bağlantısında kanıt tarayıcı parçasındadır ve açık kullanıcı işlemiyle HTTP başlığında takas edilir. Düzenleyici aynı kökenli POST ile açılır, kaydetme ve katkı çağrıları sabit uçlarda başlık kullanır. Yayının eklentileri, WebAssembly sınırı, alan kapsamı ve ETag korunur. Eski bağlantı ve istemci uçları ile doğrulanmış alıcıya yenileme çalışır.
- Doğrulama: Beş odaklı Chromium testi, dokuz PostgreSQL testi ve standart SMTP'li Docker Compose düzeltme provası geçti. Betikli yayın provası, yetkili belge isteğinde WebAssembly iznini ve farklı kökenli isteğin reddedilmesini doğruladı. Genel doğrulamada 3.001 test geçti.

### P7-T16cw — Makbuzdaki düzenleme kanıtını HTTP adresinden çıkar
- [x] Durum
- Bağımlılık: P7-T16cv
- Referans: §2.9, `07 §3, §4.5`, ADR 1190 ve ADR 1191
- Dosyalar: Gönderim makbuzu, Chromium ve PostgreSQL testleri, ASVS kanıtı
- Kabul kriterleri: Düzenleme etkinse makbuzdaki düğme kanıtı aynı kökenli `/e/editor` form gövdesinde gönderir. Başka kuruluşun alan adı reddedilir. Özgün yayımlanmış düzenleyici ve kayıtlı eski bağlantılar çalışır.
- Doğrulama: Üç odaklı Chromium ve dört gerçek PostgreSQL testi geçti. Chromium gerçek HTTP bağlantısında betikli yayının belge politikasını doğruladı. Firefox ve WebKit aynı kökenli form isteğinde beklenen Fetch Metadata başlığını gönderdi. Genel doğrulamada 3.002 test geçti.

### P7-T16cx — Taslağa devam kanıtını HTTP adresinden çıkar
- [x] Durum
- Bağımlılık: P7-T16ac, P7-T16cw
- Referans: §2.9, `07 §3, §4.5`, ADR 0320, ADR 1133 ve ADR 1192
- Dosyalar: Devam e-postası, runtime belge uçları, katılımcı arayüzü, hız sınırı, PostgreSQL, Chromium ve e-posta testleri
- Kabul kriterleri: Yeni e-postada kanıt tarayıcı parçasındadır. Önizleme harcama yapmaz. Açık onay aynı kökenli gövdeyle özgün yayını açar ve kanıtı bir kez takas eder. Süresi biten kanıt kayıtlı alıcıya yenilemeye izin verir. Eski bağlantılar, özgün dil ve WebAssembly sınırı korunur.
- Doğrulama: Dört odaklı PostgreSQL ve Chromium testi, iki SMTP kurulumu ve ayrı veritabanı provası geçti. Paketlenmiş Docker Compose akışında gerçek e-posta bağlantısından taslağa dönülerek paylaşımlı ve atanmış yerleşimlerde başvurular tamamlandı. Genel doğrulamada 3.002 test geçti.

### P7-T16cy — Yönetim e-postası giriş kanıtını HTTP adresinden çıkar
- [x] Durum
- Bağımlılık: P7-T16cp, P7-T16cx
- Referans: §2.1, §2.9, `07 §4.1`, ADR 0084 ve ADR 1193
- Dosyalar: Yönetim e-posta teslimi ve onay sayfası, PostgreSQL, Chromium ve paketli SMTP testleri
- Kabul kriterleri: Yeni bağlantı kanıtı tarayıcı parçasındadır. Hazırlama ve onay istekleri sabit adreslerde aynı kökenli gövdeler kullanır. Önizleme oturum açmaz. Onay cookie'si özgün kanıta bağlıdır. Tek kullanımlılık, süre, yönetim hedefi, MFA, denetim ve eski bağlantılar korunur.
- Doğrulama: Dört çekirdek ve üç PostgreSQL testi, yönetim tarayıcı provası ve SMTP'li Docker Compose provası geçti. Chromium, Firefox ve WebKit HTTPS ters vekilinde kimlik sağlayıcısına yalnız açık onaydan sonra ulaştı. Genel doğrulamada 3.002 test geçti.

### P7-T16cz — Makbuz PDF’sinin indirme imzasını HTTP adresinden çıkar
- [x] Durum
- Bağımlılık: P7-T16cy
- Referans: §2.9, `07 §4.7`, ADR 0567 ve ADR 1194
- Dosyalar: Makbuz indirme uçları, SDK, Chromium ve PostgreSQL testleri
- Kabul kriterleri: Güncel istemci imzayı sabit adrese başlıkta taşır. Mevcut sorgu istemcileri çalışır. İmza, oturum, dosya, süre, kuruluş ve çalışma alanı doğrulanır. Çift taşıma reddedilir ve PDF indirme çalışır.
- Doğrulama: 54 SDK ve PostgreSQL testi ile üç Chromium testi geçti. Paylaşımlı ve atanmış veritabanlarında erişim ve iptal sınırları doğrulandı. Genel doğrulamada 3.003 test geçti.

### P7-T16da — Katılımcı görsellerini oturum kanıtıyla sun
- [x] Durum
- Bağımlılık: P7-T16cz
- Referans: §2.9, `07 §4.5`, ADR 0350 ve ADR 1195
- Dosyalar: Katılımcı görsel ucu, tema dosya seçimi, SDK, Chromium ve PostgreSQL testleri
- Kabul kriterleri: Güncel istemci görseli tek oturum isteğinde alır. Özgün yayın ve atanmış tema kapsamı, özel alan adı, dosya durumu ve depolama sürücüsü korunur. İmzalı eski istemci yolu çalışır.
- Doğrulama: 59 odaklı SDK, PostgreSQL ve Chromium testi ile ayrı içerik veritabanı provası geçti. 50 alanlık formda Lighthouse ortanca LCP 753 ms, dağıtılan runtime JavaScript 108.092 bayt gzip ölçüldü. Genel doğrulamada 3.004 test geçti.

### P7-T16db — Yönetim yanıt eklerini güncel yetkiyle indir
- [x] Durum
- Bağımlılık: P7-T16da
- Referans: §2.9, `07 §4.6`, ADR 0810, ADR 0839 ve ADR 1196
- Dosyalar: Yönetim eki indirme ucu, SDK, gelen kutusu, PostgreSQL ve paketli tarayıcı testleri
- Kabul kriterleri: Gelen kutusu eki yerel tarayıcı indirmesiyle imzasız adresten alır. Güncel kuruluş, çalışma alanı, hassasiyet ve dosya kontrolleri GET ve HEAD isteğinde uygulanır. Şifreli ek birincil anahtarla açılır, hassas GET denetlenir. Önceki istemcilerin imzalı bağlantıları korunur.
- Doğrulama: 54 odaklı SDK ve PostgreSQL testi, paylaşımlı ve atanmış veritabanlarında paketli Chromium indirme provası ve ASVS liste doğrulaması geçti. Genel doğrulamanın yeniden koşusunda 3.005 test geçti.

### P7-T16dc — Yanıt çıktılarını güncel yetkiyle indir
- [x] Durum
- Bağımlılık: P7-T16db
- Referans: §2.9, `07 §4.6`, ADR 1165 ve ADR 1197
- Dosyalar: Yanıt çıktısı indirme uçları, SDK, gelen kutusu, PostgreSQL ve paketli tarayıcı testleri
- Kabul kriterleri: Gelen kutusu hazır çıktıları yerel tarayıcı indirmesiyle imzasız adresten alır. GET ve HEAD isteyen kimliği, çalışma alanını, izinleri, kuruluşu ve süreyi doğrular. Dosya adı, UTF-8 CSV, kısmi indirme ve eski imzalı istemciler korunur.
- Doğrulama: 40 PostgreSQL ve SDK testi, Chromium bileşen testi ve ASVS liste denetimi geçti. Paketli Chromium provası XLSX indirmesini paylaşımlı ve atanmış veritabanlarında bayt düzeyinde doğruladı ve diğer kuruluşun çıktısını reddetti. Genel doğrulamada 3.005 test geçti.

### P7-T16dd — OpenAPI'de HTTP kimlik doğrulama kapısını doğrula
- [x] Durum
- Bağımlılık: P7-T16b
- Referans: §2.9, `07 §2`, ADR 1198
- Dosyalar: OpenAPI üretimi ve kullanım kılavuzu, HTTP adaptör testleri ve Docker Compose HTTP provası
- Kabul kriterleri: Belgelenen her işlem, rotada kullanılan ortak kimlik kapısını gösterir. Sabit testler belge ile adaptörün zorunlu, isteğe bağlı ve platform kimlik doğrulamasını karşılaştırır. Paketli provada tüm platform işlemleri platform kapısı, yönetim işlemleri varsayılan zorunlu kapı veya adıyla gözden geçirilmiş protokol olarak doğrulanır.
- Doğrulama: 21 odaklı test ve iki veritabanı yerleşiminde Docker Compose provası geçti. 434 işlemde kapı bildirimi bulundu. 280 yönetim işlemi ortak kimlik doğrulamasını, 63 yönetim işlemi ayrı protokolü, 19 işlem platform kapısını bildirdi. Paket belgesinden üretilen TypeScript deklarasyonları derleyici kontrolünden geçti. Genel doğrulamanın yeniden koşusunda 3.006 test geçti.

### P7-T16de — Tekrarlı paket provasında bağlantıdaki çıktı işini seç
- [x] Durum
- Bağımlılık: P7-T16dc
- Referans: `07 §4.6`, ADR 1197
- Dosyalar: Şirket başvurusu Docker Compose tarayıcı provası
- Kabul kriterleri: Birden fazla XLSX işi varken bağlantının vurguladığı kayıttan indirme başlar. HEAD ve tarayıcı indirme adreslerinde aynı iş yer alır.
- Doğrulama: Aynı kurulumda 10 ardışık koşu ve paylaşımlı ve atanmış veritabanı yerleşimleri yerelde ve GitHub Actions'ta geçti. [CI provası](https://github.com/ersinkoc/WrongForm/actions/runs/48472788404)

### P7-T16df — Paketlenmiş HTTP yanıtlarını ZAP ile pasif denetle
- [x] Durum
- Bağımlılık: P7-T16b, P7-T16dd
- Referans: §2.9, ADR 1199
- Dosyalar: Docker Compose provası, ZAP planı, CI ve tarayıcı yanıtları kılavuzu
- Kabul kriterleri: Yalıtılmış Compose kurulumunda belirlenmiş anonim GET istekleri beklenen durum kodlarını döndürür. Pasif analiz tamamlanır. Orta veya yüksek bulgu, plan uyarısı veya hata CI adımını başarısız kılar. JSON raporu CI'da saklanır.
- Doğrulama: ZAP 2.17.1 sekiz yanıtta orta veya yüksek bulgu üretmedi. Tek bilgilendirme kaydı JSON raporuna yazıldı. Beklenen HTTP kodu değiştirilmiş prova hata koduyla tamamlandı ve raporu korudu. İş akışı actionlint ile doğrulandı. Genel doğrulamada 3.006 test geçti.
- GitHub Actions'ta tarama ve rapor yükleme adımları geçti. [CI raporu](https://github.com/ersinkoc/WrongForm/actions/runs/48472788404#artifacts)

### P7-T16dg — Varsayılan rollerle gelen kutusu yetkilerini doğrula
- [x] Durum
- Bağımlılık: P7-T16dd, P7-T16dc
- Referans: §2.9, `07 §4.6, §6`, ADR 1200
- Dosyalar: PostgreSQL rol sözleşmesi ve ASVS kanıtı
- Kabul kriterleri: Beş varsayılan rol iki kuruluşta yanıt listesi ve ayrıntısını kendi kapsamıyla okur. Hassas değerleri yalnız izinli rol görür. Etiket, not ve çıktı geçmişi izinleri ayrı ayrı uygulanır. Kullanıcı yalnız kendi çıktı işini görür. Kuruluş dışındaki işlemler reddedilir. Saklanan etiket, not ve hassas okuma kayıtları izinli işlemlerle eşleşir.
- Doğrulama: Beş rolün iki kuruluşta açtığı 10 oturumla 190 sabit yönetim isteği doğrulandı. İlgili 13 PostgreSQL testi, ASVS liste denetimi ve genel doğrulamada 3.006 test geçti.

### P7-T16dh — Canlı form işlemlerinde çalışma alanı izinlerini doğrula
- [x] Durum
- Bağımlılık: P7-T16dg
- Referans: §2.9, `07 §4.2, §4.4, §6`, ADR 1201
- Dosyalar: PostgreSQL çalışma alanı sözleşmesi ve ASVS kanıtı
- Kabul kriterleri: Alt çalışma alanındaki form devralınan izinle düzenlenir. İzinli hedefe taşınabilir. Kardeş çalışma alanına ve başka kuruluşa taşıma reddedilir. Çalışma alanının dalı veya rol izni değiştiğinde aynı oturum güncel sonucu alır. İzin iptalinden sonraki denemeler kayıtlı başlığı ve çalışma alanını değiştirmez.
- Doğrulama: Altı gerçek PostgreSQL testi ve ASVS liste denetimi geçti. Canlı HTTP provasında olay yazılamadığında izin iptali geri alındı. Başarılı iptalden sonra aynı oturum formu okuyabildi ve düzenleme reddedildi. Genel doğrulamada 3.006 test geçti.

### P7-T16di — CI'da işlem düzeyinde yetki kanıtı yayımla
- [x] Durum
- Bağımlılık: P7-T16dd, P7-T16dg, P7-T16dh
- Referans: §2.9, ADR 1202
- Dosyalar: Yetki kanıtı aracı ve testleri, paket provası, CI iş akışı, kanıt kılavuzu
- Kabul kriterleri: Paketli OpenAPI'deki her işlem raporda yer alır. Eşleştirilen testler ilgili CI koşusunda dosya ve ad bazında geçmiş olmalıdır. Eksik, atlanmış, çift kaydedilmiş test ve OpenAPI'den kaldırılmış işlem rapor adımını başarısız kılar. Kanıtsız işlemler boş kanıt listesiyle görünür.
- Doğrulama: Paketli kurulum belgesi ve sekiz PostgreSQL testinin iki parçası yerelde birleştirildi. Raporda 434 işlem, 46 eşleştirme ve 388 boş kanıt listesi yer aldı. Bir test sonucu çıkarıldığında rapor komutu hata verdi. Üç araç testi, actionlint ve genel doğrulamada 3.009 test geçti.
- GitHub Actions ilk raporu aynı 434 işlem ve 46 eşleştirmeyle yayımladı. [CI raporu](https://github.com/ersinkoc/WrongForm/actions/runs/48475528148#artifacts)

### P7-T16dj — Mevcut yetki senaryolarını işlem raporuna bağla
- [x] Durum
- Bağımlılık: P7-T16di
- Referans: §2.9, ADR 1202 ve ADR 1203
- Dosyalar: Yetki kanıtı eşlemeleri, oluşturucu testi ve rapor kılavuzu
- Kabul kriterleri: Platform, kuruluş ayarları, federasyon, gizlilik ve workflow senaryoları mevcut HTTP testleri ve işlem kimlikleriyle eşleşir. Paylaşımlı ve atanmış gizlilik arşivi sonuçları ayrı kaydedilir. İki test parçası çalıştırılır ve kanıtsız işlemler raporda görünür.
- Doğrulama: İki PostgreSQL parçasında 31 test geçti. 27 senaryo, paketli OpenAPI'deki 434 işlemin 125'ine eşleşti. 309 işlem boş kanıt listesiyle raporlandı. Üç rapor aracı testi ve genel doğrulamada 3.009 test geçti.

### P7-T16dk — Kimlik protokollerinin yetki kanıtını kaydet
- [x] Durum
- Bağımlılık: P7-T16dj
- Referans: §2.1, §2.9, `07 §4.1`, ADR 1204
- Dosyalar: Yetki kanıtı eşlemeleri ve SCIM keşif entegrasyon testi
- Kabul kriterleri: Kurulum, oturum, parola, MFA, federasyon, davet ve dizin uçları doğrulandıkları senaryolara bağlanır. SCIM şema koleksiyonu yalnız geçerli dizin kimliğiyle açılır ve beklenen şemaları döndürür. Her eşleme iki PostgreSQL test parçasından gelen gerçek sonuçlarla doğrulanır.
- Doğrulama: İki PostgreSQL parçasında 56 test ve genel doğrulamada 3.009 test geçti. 44 senaryo, paketli OpenAPI'deki 434 işlemin 188'ine eşleşti. 246 işlem boş kanıt listesiyle raporlandı. SCIM şema koleksiyonu yönetim oturumuyla 401, dizin anahtarıyla 200 döndürdü.

### P7-T16dl — Katılımcı işlemlerinin yetki kanıtını kaydet
- [x] Durum
- Bağımlılık: P7-T16dk
- Referans: §2.9, `07 §4.4–4.6`, ADR 1205
- Dosyalar: Yetki kanıtı eşlemeleri, rapor testi ve katılımcı yükleme entegrasyon testi
- Kabul kriterleri: Yayımlanmış bağlantılar, katılımcı oturumları, taslaklar, doğrulama, seçenekler, özel dosyalar ve gönderim makbuzları gerçek HTTP senaryolarıyla eşleşir. Kimliksiz yükleme OPTIONS isteği yalnız protokol yeteneklerini döndürür ve yükleme durumunu açıklamaz. İki test parçasından doğrulanmış kanıtlar paketli OpenAPI ile birleştirilir.
- Doğrulama: İki PostgreSQL parçasında 110 test ve genel doğrulamada 3.009 test geçti. 67 senaryo, paketli OpenAPI'deki 434 işlemin 232'sine eşleşti. 202 işlem boş kanıt listesiyle raporlandı. Yükleme OPTIONS isteği 204 ve protokol yetenekleri döndürdü. Başka katılımcının HEAD isteği 404 aldı.

### P7-T16dm — Form hazırlama ve yönetim işlemlerinin yetki kanıtını kaydet
- [x] Durum
- Bağımlılık: P7-T16dl
- Referans: §2.9, `07 §4.4, §4.6`, ADR 1206
- Dosyalar: Yetki kanıtı eşlemeleri, rapor testi ve PostgreSQL taslak geçmişi ile kayıtlı görünüm testleri
- Kabul kriterleri: Taslak, yayın, sürüm geçmişi, yorum, blok, kayıtlı görünüm, AI ve belge işlemleri gerçek HTTP senaryolarıyla eşleşir. Yetkisiz çalışma alanının taslak işlem geçmişi 403 döndürür. Kişisel görünümü sahibi okuyabilir ve başka üyeye 404 döner. Ortak görünüm iki üyeye açıktır. Atanmış ve ortak belge depolarının testleri ayrı kaydedilir.
- Doğrulama: İki seçili PostgreSQL test parçasında 25 test ve genel doğrulamada 3.009 test geçti. Bu koşunun sonuçları önceki koşudaki diğer geçerli senaryolarla birleştirildi. 87 senaryo, paketli OpenAPI'deki 434 işlemin 288'ine eşleşti. 146 işlem boş kanıt listesiyle raporlandı.

### P7-T16dn — Kuruluş ayarları ve çalışma alanı işlemlerinin yetki kanıtını kaydet
- [x] Durum
- Bağımlılık: P7-T16dm
- Referans: §2.9, `07 §4.1, §4.2, §6`, ADR 1207
- Dosyalar: Yetki kanıtı eşlemeleri, rapor testi ve PostgreSQL kuruluş betiği testi
- Kabul kriterleri: Kuruluş politikaları, yasal bekletme, şifreleme, e-posta, betik, çalışma alanı kaynakları ve üye bildirimleri gerçek HTTP senaryolarına bağlanır. Yönetim yetkisi kaldırıldığında aynı oturum geçerli betik ayrıntısını, sürüm geçmişini ve sürüm kaynağını artık okuyamaz. Her istek 403 döndürür.
- Doğrulama: İki seçili PostgreSQL test parçasında 21 test ve genel doğrulamada 3.009 test geçti. Önceki geçerli sonuçlarla birleştirilen 102 senaryo, paketli OpenAPI'deki 434 işlemin 326'sına eşleşti. 108 işlem boş kanıt listesiyle raporlandı.

### P7-T16do — Yanıt ve belge işlemlerinin yetki kanıtını kaydet
- [x] Durum
- Bağımlılık: P7-T16dn
- Referans: §2.9, `07 §4.6–4.9`, ADR 1208
- Dosyalar: Yetki kanıtı eşlemeleri, rapor testi ve PostgreSQL toplu belge testi
- Kabul kriterleri: Yanıt düzenleme, düzeltme, toplu işlemler, özel PDF, doğrulama, workflow ve denetim okumaları gerçek HTTP testlerine bağlanır. Üretme izni iptal edildiğinde toplu PDF durumunu okuma, yeni bağlantı alma ve mevcut bağlantıyla indirme aynı oturum için 403 döndürür. Ortak ve atanmış veritabanı sonuçları ayrı kaydedilir.
- Doğrulama: İki seçili PostgreSQL test parçasında 52 test ve genel doğrulamada 3.009 test geçti. Önceki geçerli sonuçlarla birleştirilen 127 senaryo, paketli OpenAPI'deki 434 işlemin 377'sine eşleşti. 57 işlem boş kanıt listesiyle raporlandı.

### P7-T16dp — Katılımcı belgelerinin ve uyumluluk uçlarının yetki kanıtını kaydet
- [x] Durum
- Bağımlılık: P7-T16do
- Referans: §2.9, `07 §4.5, §4.6, §4.9`, ADR 1209
- Dosyalar: Yetki kanıtı eşlemeleri, rapor testi ve PostgreSQL katılımcı, onay ve düzeltme entegrasyon testleri
- Kabul kriterleri: Onay ve durum belgeleri tarayıcıya kimlik bilgisi yazmadan önbelleksiz döner. Bağlantısız taslak yolu 404 döndürür ve eski taslak bağlantısı yayım kapsamını korur. Eski onay ve düzeltme API yollarında aynı tek kullanımlık doğrulama kuralları geçerlidir. Gözlenen HTTP yöntemleri paketli OpenAPI ile eşleştirilir.
- Doğrulama: İki seçili test parçasında Chromium dahil 12 entegrasyon testi ve genel doğrulamada 3.009 test geçti. Önceki geçerli sonuçlarla birleştirilen 132 senaryo, paketli OpenAPI'deki 434 işlemin 402'sine eşleşti. 32 işlem boş kanıt listesiyle raporlandı.

### P7-T16dq — Platform ve yönetim işlemlerinin yetki kanıtını kaydet
- [x] Durum
- Bağımlılık: P7-T16dp
- Referans: §2.9, `07 §4.2, §4.6, §4.8, §4.9`, ADR 1210
- Dosyalar: Yetki kanıtı eşlemeleri, rapor testi ve PostgreSQL platform, iş akışı, durum bağlantısı ve dışa aktarma testleri
- Kabul kriterleri: Platform, kuruluş AI, yanıt bildirimi ve gelen kutusu işlemleri gerçek HTTP testlerine bağlanır. Zamanlanmış çıktıyı sahibi okuyup günceller. Aynı yetkilere sahip başka üye 404 alır, eski ETag ile güncelleme 409 döner. Workflow listesi yalnız erişilebilen yanıta ait işleri döndürür. Eski durum yenileme yolu yalnız geçerli kayda bildirim oluşturur.
- Doğrulama: İki seçili test parçasında 27 test ve genel doğrulamada 3.009 test geçti. Önceki geçerli sonuçlarla birleştirilen 140 senaryo, paketli OpenAPI'deki 434 işlemin 421'ine eşleşti. 13 işlem boş kanıt listesiyle raporlandı.

### P7-T16dr — Paketli geçiş anahtarı testinin yetki kanıtını yayımla
- [x] Durum
- Bağımlılık: P7-T16dq
- Referans: §2.9, `07 §4.1`, ADR 1211
- Dosyalar: Dağıtım tarayıcı testi, CI, yetki kanıtı eşlemeleri ve kılavuz
- Kabul kriterleri: Chromium paketli uygulamada geçiş anahtarı kaydı, birincil giriş ve parola oturumunun ikinci faktörünü tamamlar. İstek yolları ve HTTP başarı kodları açıkça denetlenir. Tekrar ve iptal senaryoları geçer. CI yalnız başarılı senaryonun kimliğini işlem raporuna ekler.
- Doğrulama: Yeni Compose imajı Chromium ile kayıt, keşfedilebilir giriş, ikinci faktör, tekrar, cihaz iptali ve oturum iptali senaryolarını geçti. Önceki geçerli PostgreSQL sonuçlarıyla birleştirilen 141 senaryo, paketli OpenAPI'deki 434 işlemin 428'ine eşleşti. Actionlint ve genel doğrulamada 3.009 test geçti.

### P7-T16ds — SAML ve atanmış workflow yetki kanıtını yayımla
- [x] Durum
- Bağımlılık: P7-T16dr
- Referans: §2.9, `07 §4.1 ve §4.9`, ADR 1212
- Dosyalar: Keycloak ve atanmış veritabanı CI görevleri, yetki raporu aracı ve kılavuz
- Kabul kriterleri: Gerçek Keycloak testi sağlayıcı sorgusunu, giriş başlangıcını, ACS ve yeniden doğrulamayı kapsar. Atanmış veritabanı testi workflow adımlarını listeler ve simülasyonu tamamlar. İki sonuç kendi kaynaklarında doğrulanır ve paketli işlem raporuna eklenir. Düzenli PostgreSQL parçalarında atlanan özel testler geçerli kanıt sayılmaz.
- Doğrulama: Dört atanmış veritabanı testi, gerçek Keycloak SAML testi, actionlint ve genel doğrulamada 3.010 test geçti. Önceki geçerli sonuçlarla birleştirilen 143 senaryo paketli OpenAPI'deki 434 işlemin tamamına eşleşti.

### P7-T16dt — Varsayılan rollerle form hazırlama yetkilerini doğrula
- [x] Durum
- Bağımlılık: P7-T16ds
- Referans: §2.9, `07 §4.4, §4.5, §6`, ADR 1213
- Dosyalar: PostgreSQL varsayılan rol testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Beş varsayılan rol kendi kuruluşunda taslağı, işlem geçmişini ve yayımlanmış sürümü okur. Taslak yazımı, yorum ve bağlantı listesi yalnız ilgili izinli rollere açıktır. Başka kuruluşun formu ve sürümü 404 döner. İzinli taslak revizyonları ve yorumlar kaydedilir. Mevcut yayım taslak işlemlerinden bağımsızdır.
- Doğrulama: Beş rolün iki kuruluşta açtığı 10 oturumla 330 sabit yönetim isteği doğrulandı. Her kuruluşta üç izinli taslak revizyonu ve yorum kaydedildi. İki PostgreSQL testi, ASVS liste denetimi ve genel doğrulamada 3.010 test geçti.

### P7-T16du — Varsayılan rollerle özel PDF erişimini doğrula
- [x] Durum
- Bağımlılık: P7-T16dt
- Referans: §2.9, `07 §4.7 ve §6`, ADR 1214
- Dosyalar: PostgreSQL varsayılan rol testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: İki kuruluşta sahip, yönetici ve inceleyen özel PDF listesini ve ayrıntısını okur, bağlantı alır ve doğru baytları indirir. Düzenleyici ve görüntüleyen aynı kuruluşun PDF işlemlerinde 403 alır. İmzalı bağlantı belge okuma iznini sağlamaz. Etkin kuruluşun dışındaki belge ve yanıtlar 404 döner.
- Doğrulama: On oturumla 412 sabit yönetim isteği doğrulandı. Dört PDF işlemi varsayılan rol kanıtına eklendi. İki PostgreSQL testi, ASVS liste denetimi ve genel doğrulamada 3.010 test geçti.

### P7-T16dv — Kuruluş değiştirirken etkin rolü doğrula
- [x] Durum
- Bağımlılık: P7-T16du
- Referans: §2.9, `07 §4.1, §4.2 ve §6`, ADR 1215
- Dosyalar: PostgreSQL varsayılan rol testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Aynı oturum etkin kuruluşu değiştirir. Eski sekmeden gelen ve önceki kuruluşu bildiren güncelleme 409 alır. Kullanıcı yeni kuruluşta görüntüleyiciye çevrilirse yönetim işlemleri 403 alır. İlk kuruluşa dönünce sahip yetkileri kullanılabilir ve ikinci oturum kendi kuruluşunda kalır. Yalnız izinli yazım ayarları değiştirir.
- Doğrulama: Rol sözleşmesi iki kuruluşta 426 sabit HTTP isteğiyle çalıştı. İki PostgreSQL testi, dört rapor testi, ASVS liste denetimi ve genel doğrulamada 3.010 test geçti.

### P7-T16dw — Varsayılan rollerle çalışma alanı yönetimini doğrula
- [x] Durum
- Bağımlılık: P7-T16dv
- Referans: §2.9, `07 §4.2, §4.4 ve §6`, ADR 1216
- Dosyalar: PostgreSQL varsayılan rol testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Yalnız sahip ve yönetici çalışma alanı ve grant kayıtlarını okur. Etkin kuruluşun dışındaki kayıtlar açılmaz. Sahip grant’i güncel ETag ile değiştirir. Görüntüleyici aynı oturumda ilgili formu düzenleyebilir, grant’i yönetemez ve diğer kuruluşta düzenleme izni kazanmaz. Grant iptal edildiğinde düzenleme reddedilir.
- Doğrulama: İki kuruluşta 506 sabit HTTP isteği doğrulandı. İki PostgreSQL testi, dört rapor testi, ASVS liste denetimi ve genel doğrulamada 3.010 test geçti.

### P7-T16dx — Varsayılan rollerle API anahtarı ve denetim erişimini doğrula
- [x] Durum
- Bağımlılık: P7-T16dw
- Referans: §2.9, `07 §4.2 ve §6`, ADR 1217
- Dosyalar: PostgreSQL varsayılan rol testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Yalnız sahip ve yönetici anahtar oluşturur, listeler ve denetim zincirini okur. Liste anahtar sırrını göstermez. Oluşturulan anahtar yalnız kendi kuruluşunda yetki verilmiş formu okuyabilir. Başka kuruluşun anahtarı iptal edilemez. İptal edilen anahtar erişimini kaybeder.
- Doğrulama: İki kuruluşta 584 sabit HTTP isteği doğrulandı. İki PostgreSQL testi, dört rapor testi, ASVS liste denetimi ve genel doğrulamada 3.010 test geçti.

### P7-T16dy — Varsayılan rollerle form yaşam döngüsünü doğrula
- [x] Durum
- Bağımlılık: P7-T16dx
- Referans: §2.9, `07 §4.4 ve §6`, ADR 1218
- Dosyalar: PostgreSQL varsayılan rol testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Yalnız sahip, yönetici ve düzenleyici form oluşturur, çoğaltır, yayımlar, geri yükler ve arşivler. Yayım farkı iki gerçek sürümden okunur. Geri yükleme taslağı değiştirir ve son yayımı korur. Etkin kuruluşun dışındaki form ve çalışma alanları erişim sağlamaz.
- Doğrulama: İki kuruluşta 710 sabit HTTP isteği doğrulandı. İki PostgreSQL testi, dört rapor testi, ASVS liste denetimi ve genel doğrulamada 3.010 test geçti.

### P7-T16dz — Varsayılan rollerle iş akışı tasarım izinlerini doğrula
- [x] Durum
- Bağımlılık: P7-T16dy
- Referans: §2.9, `07 §4.9 ve §6`, ADR 0736, ADR 0740 ve ADR 1219
- Dosyalar: PostgreSQL varsayılan rol ve akış testleri, ortak akış test kurulumu, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Yalnız sahip, yönetici ve düzenleyici iş akışlarını listeler, taslak kaydeder, yayımlar, yayın geçmişini ve tasarım seçeneklerini okur, simülasyon çalıştırır. Sonraki taslak değişikliği sabit yayını korur. Etkin kuruluşun dışındaki form ve doğru kuruluşta başka forma ait akış açılmaz.
- Doğrulama: İki kuruluşta 940 sabit HTTP isteği doğrulandı. Dokuz PostgreSQL testi, dört rapor testi, ASVS liste denetimi ve genel doğrulamada 3.010 test geçti.

### P7-T16ea — Varsayılan rollerle gizlilik ve saklama izinlerini doğrula
- [x] Durum
- Bağımlılık: P7-T16dz
- Referans: §2.9, `07 §4.2, §4.6 ve §6`, ADR 0907, ADR 0924 ve ADR 1221
- Dosyalar: PostgreSQL gizlilik izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Yalnız sahip ve yönetici gizlilik taleplerini ve saklama kilitlerini yönetir. Geçerli arşiv bağlantısı ve kilit ETag’i başka kuruluşta erişim sağlamaz. Listeler kişi adresini ve kilit gerekçesini açmaz. Yalnız sahip kuruluşun asgari saklama süresini değiştirebilir. Başka kuruluşun ayar ETag’i yazma yetkisi vermez.
- Doğrulama: İki kuruluşta 238 sabit HTTP isteği doğrulandı. PostgreSQL senaryosu, dört kanıt raporu testi, ASVS liste denetimi ve genel doğrulamada 3.010 test geçti.

### P7-T16eb — Gizlilik arşivlerini güncel yetkiyle indir
- [x] Durum
- Bağımlılık: P7-T16dc, P7-T16ea
- Referans: §2.9, `07 §4.6`, ADR 0832, ADR 1197 ve ADR 1222
- Dosyalar: özel arşiv indirme rotaları, yönetim gizlilik ekranı, SDK, PostgreSQL, Chromium ve kanıt raporu testleri
- Kabul kriterleri: Yönetim ve SDK indirmesi istek adresinde imza taşımaz. GET ve HEAD etkin kuruluşu, arşiv kapsamını ve dosyanın süresini doğrular. İzin kaybı, başka kuruluş ve süresi dolan dosya engellenir. Geçerli dosya ve aralıklar tarayıcıya akıtılır. Eski imzalı indirme çalışır.
- Doğrulama: Dört PostgreSQL, 39 SDK, dört kanıt raporu ve dört Chromium testi geçti. ASVS liste denetimi ve genel doğrulamada 3.010 test geçti.

### P7-T16ec — Yönetim PDF ve belge paketlerini güncel yetkiyle indir
- [x] Durum
- Bağımlılık: P7-T16eb
- Referans: §2.9, `07 §4.7`, ADR 1222 ve ADR 1223
- Dosyalar: PDF ve paket indirme rotaları, özel dosya yanıtı, yönetim indirme yordamı, SDK, PostgreSQL, Chromium ve kanıt raporu testleri
- Kabul kriterleri: Yönetim ve SDK tekil PDF ve belge paketi isteğinde imza taşımaz. GET ve HEAD güncel yetkiyi, kuruluşu, iptal durumunu ve toplu işin isteyeniyle kaynaklarının geçerliliğini doğrular. Tekil PDF ve paket gövdesi ile aralıklar akıtılır. Eski imzalı istemciler çalışır.
- Doğrulama: Dokuz PostgreSQL, 41 SDK, dört kanıt raporu ve 23 Chromium testi geçti. ASVS liste denetimi ve genel doğrulamada 3.012 test geçti.

### P7-T16ed — Varsayılan rollerle üyelik ve oturum yönetimini doğrula
- [x] Durum
- Bağımlılık: P7-T16ea
- Referans: §2.9, `07 §4.1, §4.2 ve §6`, ADR 1142 ve ADR 1224
- Dosyalar: PostgreSQL üyelik izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Yalnız sahip ve yönetici üye davet eder, rol değiştirir, üyeyi kaldırır ve özel rolleri yönetir. Yönetici kendi yetkisi dışındaki kuruluş yönetim iznini devredemez. Başka kuruluşun üyeliği ve rolü açılmaz. Yalnız sahip başka üyenin tek oturumunu, tüm oturumlarını veya kuruluş oturumlarını kapatır. Eylemler aynı üyenin öbür kuruluştaki oturumunu kapatmaz.
- Doğrulama: Beş varsayılan rol iki kuruluşta 14 üyelik, rol ve oturum işlemi için denendi. PostgreSQL senaryosu, dört kanıt raporu testi, ASVS liste denetimi ve genel doğrulamada 3.012 test geçti.

### P7-T16ee — Paketlenen API işlemleri için CI'da yetki kanıtı iste
- [x] Durum
- Bağımlılık: P7-T16dd, P7-T16ed
- Referans: §2.9, ADR 1202 ve ADR 1225
- Dosyalar: CI iş akışı, kanıt raporu komutu ve testleri, kanıt raporu rehberi
- Kabul kriterleri: Paketlenen bir işlem başarılı senaryoya bağlı değilse zorunlu CI kontrolü başarısız olur. İşlem kimliği, yöntem ve yol hata çıktısında görünür. İnceleme için JSON raporu doğrulamadan önce yüklenir. Tam kapsanan belge geçer.
- Doğrulama: Paketlenen 441 işlemin raporu geçti. Kanıtsız örnek işlem eklenen rapor yöntem, yol ve kimlikle reddedildi. Beş rapor testi, actionlint ve genel doğrulamada 3.013 test geçti.

### P7-T16ef — Paketli SMTP ve WebAuthn provalarını eşzamanlı çalıştır
- [x] Durum
- Bağımlılık: P7-T16df, P7-T16ee
- Referans: §2.9, P7-T14, ADR 1226
- Dosyalar: Docker Compose prova komutu ve CI dağıtım işi
- Kabul kriterleri: Paketli SMTP ve WebAuthn provaları aynı doğrulanmış imajı yeniden derlemeden ayrı kurulumlarda eşzamanlı çalışır. İki günlük ayrı gösterilir, herhangi bir hata genel CI'ı başarısız sayar. Başarılı WebAuthn kanıtı yayımlanır. [ADR 1658](../../adr/1658-separate-packaged-sign-in-from-compose-ci.md)
- Doğrulama: İki gerçek tarayıcı provası ayrı kurulumlarda aynı imajla yerelde 4 dakika 21 saniyede tamamlandı. WebAuthn kanıtı, iki hata yönü, actionlint ve genel doğrulamada 3.013 test geçti.

### P7-T16eg — Varsayılan rollerle form kaynaklarının izinlerini doğrula
- [x] Durum
- Bağımlılık: P7-T16dy, P7-T16ea
- Referans: §2.9, `07 §4.4, §4.5, §4.6 ve §6`, ADR 1021, ADR 1072 ve ADR 1227
- Dosyalar: PostgreSQL form kaynak izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Sahip, yönetici ve düzenleyici veri kümesini yönetir. Yalnız sahip ve yönetici tema, CSS ve özel tema görsellerini yönetir. Formu düzenleyebilen roller kendi kuruluşunun temasını seçer. Başka kuruluşun tema ve veri kümesi kayıtları, yükleme hedefleri, medya bağlantıları ve tema seçimleri reddedilir. Arşivden geri açılan veri kümesinin satırları korunur.
- Doğrulama: PostgreSQL senaryosu 18 işlemi doğruladı. Beş rapor testi ve ASVS kontrolü geçti. Paketlenmiş OpenAPI raporundaki 441 işlemin 100'ü iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.013 test geçti.

### P7-T16eh — Varsayılan rollerle entegrasyon yönetimi izinlerini doğrula
- [x] Durum
- Bağımlılık: P7-T13ce, P7-T16eg
- Referans: §2.9, `07 §4.2, §5.1 ve §6`, ADR 0099, ADR 0396, ADR 0403 ve ADR 1228
- Dosyalar: Webhook teslim geçmişi rotaları, PostgreSQL entegrasyon izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Her iki kuruluşta yalnız sahip ve yönetici webhook ayarlarını, teslim geçmişini, yeniden gönderimi, eklenti ayarlarını ve sır yazımını kullanır. Başka kuruluşun webhook veya teslim kaydı reddedilir. Eklenti ayarı ve sır varlığı her kuruluş için ayrı döner. Webhook imza sırrı, teslim gövdesi ve eklenti sırrı yönetim okumalarında açığa çıkmaz.
- Doğrulama: Dört PostgreSQL dosyası ve rapor testleri toplam 10 sınamada geçti. Kapsam dışı teslim ayrıntısı ve yeniden gönderme 404 döndürdü. Paketlenmiş 441 işlemin 112'si iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.013 test geçti.

### P7-T16ei — Varsayılan rollerle kuruluş güvenliği ayarlarını doğrula
- [x] Durum
- Bağımlılık: P7-T05, P7-T16eh
- Referans: §2.2, §2.9, `07 §4.1 ve §4.2`, ADR 0862, ADR 0897 ve ADR 1229
- Dosyalar: PostgreSQL kuruluş politikası izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Her iki kuruluşta yalnız sahip kuruluş ayarlarını değiştirir, güvenlik politikalarını görüntüler ve düzenler. Sahip ve yönetici kuruluş ayarlarını ve kullanımını görüntüler. MFA rol seçenekleri seçili kuruluşa aittir. Diğer kuruluşun revizyonu yazımda geçersizdir. Ağ, parola, anahtar yaşı ve oturum sınırları kayıttan sonra doğru kuruluşta okunur.
- Doğrulama: 18 işlemi kapsayan PostgreSQL senaryosu, beş kanıt raporu testi ve ASVS kontrolü geçti. Paketlenmiş 441 işlemin 128'i iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.013 test geçti.

### P7-T16ej — Varsayılan rollerle iş hesabı ve dizin yönetimini doğrula
- [x] Durum
- Bağımlılık: P7-T01, P7-T02, P7-T03, P7-T16ei
- Referans: §2.1, §2.9, `07 §4.1`, ADR 0818, ADR 0845, ADR 0847, ADR 0853, ADR 0871, ADR 0878 ve ADR 1230
- Dosyalar: PostgreSQL federasyon izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Her iki kuruluşta yalnız sahip OIDC ve SAML sağlayıcılarını, SAML metadata içe aktarımını, SCIM anahtarlarını ve dizin eşlemelerini yönetir. Diğer kuruluşun sağlayıcısı, grubu ve eşleme revizyonu kullanılamaz. Kuruluş dışındaki anahtara iptal isteği anahtarı değiştirmez. Okuma yanıtları istemci sırrını ve tam SCIM anahtarını içermez.
- Doğrulama: Altı PostgreSQL testi, beş kanıt raporu testi ve ASVS kontrolü geçti. Paketlenmiş 441 işlemin 146'sı iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.013 test geçti.

### P7-T16ek — Yönetim görsel önizlemelerini güncel yetkiyle sun
- [x] Durum
- Bağımlılık: P7-T16ec, P7-T16eg
- Referans: §2.9, `07 §4.4 ve §4.5.1`, ADR 1195 ve ADR 1231
- Dosyalar: Form ve tema görsel uçları, yönetim SDK'sı, PostgreSQL ve Chromium testleri
- Kabul kriterleri: Form editörü ve tema ayarları temiz görseli tek yetkili istekte alır. Akış çalışma alanı ve tema kapsamını, güncel izni, özel yanıt başlıklarını ve bayt aralığını uygular. Önceki istemci ve sunucu sürümleri imzalı bağlantı sözleşmesiyle çalışır.
- Doğrulama: Üç PostgreSQL, 43 SDK ve beş rapor testi geçti. Chromium tema ayarlarında üç test geçti. OpenAPI ve ASVS kontrolleri ile genel doğrulamada 3.015 test geçti.

### P7-T16el — Varsayılan rollerle form işbirliği izinlerini doğrula
- [x] Durum
- Bağımlılık: P7-T16dy, P7-T16ek
- Referans: §2.9, `07 §4.4 ve §4.5`, ADR 0255, ADR 0304, ADR 0307, ADR 0350 ve ADR 1232
- Dosyalar: PostgreSQL form işbirliği izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Her iki kuruluşta sahip, yönetici ve düzenleyici form bağlantılarını yönetir, yorum yazar ve görsel yükler. Beş rol kendi kuruluşundaki form yorumlarını, yorum sayılarını ve temiz çalışma alanı görsellerini okur. Başka kuruluşun formu ve başka forma ait yorum ve bağlantı kimlikleri reddedilir. Görsel çalışma alanına, bağlantı listesi formuna bağlıdır ve listede ilk oluşturma sırasında verilen gizli adres yer almaz.
- Doğrulama: Dört PostgreSQL dosyası ve kanıt raporu toplam 11 testte geçti. Paketlenmiş 441 işlemin 156'sı iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.015 test geçti.

### P7-T16em — Varsayılan rollerle yanıt kutusu görünümlerini ve dışa aktarma programlarını doğrula
- [x] Durum
- Bağımlılık: P7-T16el, P7-T16ea
- Referans: §2.9, `07 §4.6`, ADR 0376, ADR 0446, ADR 1022 ve ADR 1233
- Dosyalar: PostgreSQL yanıt kutusu izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Beş varsayılan rol kendi görünümünü yönetir, uygular ve paylaşılan görünümleri okur. Sahip, yönetici ve inceleyen paylaşılan görünümü yönetir, atanabilir üyeleri listeler. Sahip ve yönetici yalnız kendi dışa aktarma programını yönetir ve iki yanıt iznine de sahip alıcı seçer. Başka kullanıcının kişisel görünümü ve programı ile kuruluş dışındaki kayıtlar reddedilir.
- Doğrulama: Dört PostgreSQL testi, beş kanıt raporu testi ve ASVS kontrolü geçti. Paketlenmiş 441 işlemin 167'si iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.015 test geçti.

### P7-T16en — Varsayılan rollerle iş akışı yürütme ve görev izinlerini doğrula
- [x] Durum
- Bağımlılık: P7-T16dz, P7-T16em
- Referans: §2.9, `07 §4.9`, ADR 0760, ADR 0763, ADR 0776 ve ADR 1234
- Dosyalar: PostgreSQL iş akışı izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Her iki kuruluşta sahip, yönetici ve düzenleyici iş akışını başlatır, zaman çizelgesini okur, yeniden dener ve iptal eder. Beş varsayılan rol yalnız kendisine atanmış ve okuyabildiği yanıtın görevine karar verir. Kuruluş dışındaki çalıştırma ve görevler reddedilir. Yetkili görev devri alıcıyı doğrular. Toplu onayda kapsam dışı görev varsa kararlar kaydedilmez.
- Doğrulama: Üç PostgreSQL iş akışı testi, beş kanıt raporu testi ve ASVS kontrolü geçti. Paketlenmiş 441 işlemin 177'si iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.015 test geçti.

### P7-T16eo — Varsayılan rollerle PDF şablonu ve belge üretim izinlerini doğrula
- [x] Durum
- Bağımlılık: P7-T16ec, P7-T16en
- Referans: §2.9, `07 §4.7`, ADR 0530, ADR 0561, ADR 1062 ve ADR 1235
- Dosyalar: PostgreSQL belge izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Sahip, yönetici ve düzenleyici şablon sürümü yayımlar, örnek önizleme alır, arşivler ve geri açar. Sahip, yönetici ve inceleyen belgeyi önizler, üretir ve yeniden üretir. Yanıtla şablon önizlemesi için hem şablon hem belge izni gerekir. İş durumunu yalnız isteyen kimlik okur. Sahip ve yönetici belgeyi iptal edebilir. Kuruluş dışındaki şablonlar, belgeler ve işler reddedilir.
- Doğrulama: Altı PostgreSQL testi, beş kanıt raporu testi ve ASVS kontrolü geçti. Paketlenmiş 441 işlemin 189'u iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.015 test geçti.

### P7-T16ep — Varsayılan rollerle PDF paketi ve yanıt dışa aktarma izinlerini doğrula
- [x] Durum
- Bağımlılık: P7-T16ec, P7-T16eo
- Referans: §2.9, `07 §4.6 ve §4.7`, ADR 0440, ADR 0574, ADR 1197, ADR 1223 ve ADR 1236
- Dosyalar: PostgreSQL çıktı izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Sahip, yönetici ve inceleyen kendi PDF paketini oluşturur ve indirir. Sahip ve yönetici kendi CSV çıktısını oluşturur, listeler ve indirir. Aktif kuruluş ve sahiplik, üstveri, akış ve imzalı bağlantı isteklerinde geçerlidir. Gerekli izin kaldırılırsa mevcut imzalı bağlantı ve akış erişimi reddedilir. Dosyalar çalışan işçiler tarafından özel depoya yazılır.
- Doğrulama: Dört PostgreSQL testi, beş kanıt raporu testi ve ASVS kontrolü geçti. Paketlenmiş 441 işlemin 200'ü iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.015 test geçti.

### P7-T16eq — Varsayılan rollerle taslak PDF izinlerini doğrula
- [x] Durum
- Bağımlılık: P7-T16eo
- Referans: §2.9, `07 §4.7`, ADR 0544 ve ADR 1237
- Dosyalar: PostgreSQL belge izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Beş varsayılan rol kayıtlı form taslağını önizler ve kullanılabilir şablonları listeler. Özel PDF kaynakları, yerleşim şablonları, öğe kataloğu ve çalışma kopyası önizlemesi sahip, yönetici ve düzenleyiciye açıktır. Diğer kuruluşun formu ve aynı kuruluşun başka formuna ait PDF kaynağı görülmez.
- Doğrulama: Üç PostgreSQL testi, beş kanıt raporu testi ve ASVS kontrolü geçti. Paketlenmiş 441 işlemin 207'si iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.015 test geçti.

### P7-T16er — Varsayılan rollerle dijitalleştirme izinlerini doğrula
- [x] Durum
- Bağımlılık: P7-T16eq
- Referans: §2.9, `07 §4.7 ve §4.8`, ADR 0642, ADR 0643, ADR 0648 ve ADR 1238
- Dosyalar: PostgreSQL dijitalleştirme izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Sahip, yönetici ve düzenleyici kendi çalışma alanında PDF, görüntü ve DOCX yükler ve durumunu görür. Yalnız işi başlatan yetkili kimlik durumu, ilerleme akışını ve formun yerleşim kaynağını açar. İnceleyen ve izleyen kaynak yükleyemez veya iş başlatamaz. Başka kuruluşun çalışma alanı, işi ve formu erişilemez. İzin iptali işin sahibi için de uygulanır.
- Doğrulama: Yedi PostgreSQL testi, beş kanıt raporu testi ve ASVS kontrolü geçti. Paketlenmiş 441 işlemin 218'i iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.015 test geçti.

### P7-T16es — Paketli iş akışı simülasyonunun geçişlerini doğrula
- [x] Durum
- Bağımlılık: P7-T16ef, Faz 6 P6-T10b
- Referans: §2.9, Faz 6 §2.11, ADR 0762 ve ADR 1239
- Dosyalar: Paketli tarayıcı provası ve doğrulama kaydı
- Kabul kriterleri: Prova sürüm geçmişinin kapandığını ve doğru örnek yanıtı seçtiğini doğrular. İki simülasyon isteğinin yanıtını bekler, ilk bekleme ile sanal saatteki tamamlamayı denetler ve kalıcı çalışma oluşmadığını doğrular. Hata, etkileşimin sabit adını verir ve tarayıcı verisi günlükte yer almaz.
- Doğrulama: Önceki ve güncellenen SMTP tarayıcı provaları aynı yerel imajla ayrı kurulumlarda geçti. Genel doğrulamada 3.015 test geçti.

### P7-T16et — Varsayılan rollerle alan adı ve çalışma alanı yönetimini doğrula
- [x] Durum
- Bağımlılık: P7-T16ei, P7-T16eq
- Referans: §2.9, `07 §4.2 ve §4.5.2`, ADR 0406 ve ADR 1240
- Dosyalar: PostgreSQL kuruluş izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Yalnız sahip ve yönetici kuruluşun alan adını kaydeder, doğrular, arşivler ve geri açar. İki rol alt çalışma alanı oluşturur, düzenler, yetki verir ve boş alanı arşivler. Diğer varsayılan roller yönetim uçlarından reddedilir. Alan adı kanıtı listelerde görünmez. Diğer kuruluşun alan adı, çalışma alanı ve rolü erişilemez.
- Doğrulama: Üç PostgreSQL testi, beş kanıt raporu testi ve ASVS kontrolü geçti. Paketlenmiş 441 işlemin 228'i iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.015 test geçti.

### P7-T16eu — Varsayılan rollerle form kütüphanesi ve blok izinlerini doğrula
- [x] Durum
- Bağımlılık: P7-T16eg, P7-T16et
- Referans: §2.9, `07 §4.4`, ADR 0272, ADR 1025 ve ADR 1241
- Dosyalar: PostgreSQL form kaynak izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Beş varsayılan rol kendi kuruluşundaki formları, çalışma alanlarını, şablonları ve tasarımcı kataloğunu okur. Taslak denetimi aynı kuruluşun formuna uygulanır. Sahip, yönetici ve düzenleyici blok yönetimi ve sürümleme yapar. İnceleyen ve izleyen blokları tasarımcı kataloğunda görür. Başka kuruluşun formları, çalışma alanları, şablonları ve blokları reddedilir.
- Doğrulama: Dört PostgreSQL testi, beş kanıt raporu testi ve ASVS kontrolü geçti. Paketlenmiş 441 işlemin 239'u iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.015 test geçti.

### P7-T16ev — Varsayılan rollerle betik, anahtar ve SMTP ayarlarını doğrula
- [x] Durum
- Bağımlılık: P7-T16ei, P7-T16et
- Referans: §2.9, `07 §4.1 ve §4.6`, ADR 0891, ADR 0894, ADR 0896, ADR 0960, ADR 1098 ve ADR 1242
- Dosyalar: PostgreSQL kuruluş yapılandırması izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Yalnız sahip betik oluşturur, sürüm okur, önizler ve etkinleştirir. Diğer kuruluşun betiği erişilemez. Yalnız sahip yerel yanıt anahtarını hazırlar ve durumunu görür. Sahip ve yönetici kuruluşun SMTP ayarını okur ve değiştirir. Başka kuruluşun revizyonu kabul edilmez. Yanıtlar anahtar veya SMTP parolası içermez.
- Doğrulama: Beş PostgreSQL testi, beş kanıt raporu testi ve ASVS kontrolü geçti. Paketlenmiş 441 işlemin 251'i iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.015 test geçti.

### P7-T16ew — Varsayılan rollerle yanıt işlemlerini ve bildirimleri doğrula
- [x] Durum
- Bağımlılık: P7-T16em, P7-T16en
- Referans: §2.9, `07 §4.6 ve §4.9`, ADR 0755, ADR 0783, ADR 1077 ve ADR 1243
- Dosyalar: PostgreSQL yanıt kutusu izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Beş varsayılan rol kendi bildirim ve tercihlerini yönetir ve erişebildiği yanıtın teslim özetini okur. Sahip, yönetici ve inceleyen yorumda üye seçer, izinli kutu eylemini çalıştırır ve toplu yanıt üstverisini değiştirir. Yalnız sahip ve yönetici yanıtı gizler. Diğer kuruluşun yanıtı ve başka alıcının bildirimi reddedilir.
- Doğrulama: Dokuz PostgreSQL testi, beş kanıt raporu testi ve ASVS kontrolü geçti. İsteğe bağlı ölçek testi bu koşuda çalıştırılmadı. Paketlenmiş 441 işlemin 261'i iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.015 test geçti.

### P7-T16ex — Varsayılan rollerle yanıt düzenleme ve ek erişimini doğrula
- [x] Durum
- Bağımlılık: P7-T16ev, P7-T16ew
- Referans: §2.9, `07 §4.4 ve §4.6`, ADR 0810, ADR 0914, ADR 1196 ve ADR 1244
- Dosyalar: PostgreSQL yanıt düzenleme izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Sahip, yönetici ve inceleyen normal yanıtın özgün yayınını, alan seçeneklerini ve sabit fonksiyonlarını açar ve doğrulanmış alıcıdan düzeltme ister. Taslak fonksiyonları yalnız sahip, yönetici ve düzenleyiciye açıktır. Beş rol erişilebilir normal eki indirebilir. Hassas eki yalnız sahip ve yönetici görebilir. Başka kuruluşun bağlamı, fonksiyonları ve eki reddedilir.
- Doğrulama: Altı PostgreSQL testi, beş kanıt raporu testi ve ASVS kontrolü geçti. Paketlenmiş 441 işlemin 269'u iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.015 test geçti.

### P7-T16ey — Varsayılan rollerle AI ayarlarını ve kişisel TOTP kaydını doğrula
- [x] Durum
- Bağımlılık: P7-T16ev
- Referans: §2.9, `07 §4.1 ve §4.8`, ADR 1225 ve ADR 1245
- Dosyalar: PostgreSQL kuruluş AI izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Yalnız sahip AI yapılandırmasını günceller ve kayıtlı sağlayıcı bağlantısını sınar. Sahip ve yönetici kuruluşun modelini, aylık kullanımını ve raporunu okur. Başka kuruluşun revizyonu ve erişim başlığı seçili kuruluşun kapsamını değiştiremez. Beş varsayılan rol kendi yönetim oturumunda TOTP kaydı başlatabilir. Kurulum kanıtı doğru oturuma bağlıdır.
- Doğrulama: Altı PostgreSQL testi, beş kanıt raporu testi ve ASVS kontrolü geçti. Paketlenmiş 441 işlemin 275'i iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.015 test geçti.

### P7-T16ez — Varsayılan rollerle form editörü AI işlemlerini doğrula
- [x] Durum
- Bağımlılık: P7-T16ey
- Referans: §2.9, `07 §4.1 ve §4.8`, ADR 0598, ADR 0629, ADR 1225 ve ADR 1246
- Dosyalar: PostgreSQL form editörü AI izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Sahip, yönetici ve düzenleyici kendi kuruluşlarında form, düzenleme, kural, inceleme, çeviri ve PDF taslağı önerisi alır ve kendi görüşmelerini açar, listeler, okur ve sürdürür. İnceleyen ve izleyen ile diğer kuruluşun formu ve çalışma alanı reddedilir. Bir üyenin görüşmesi diğer üyeye açılmaz. Öneriler kayıtlı formu veya PDF şablonlarını değiştirmez.
- Doğrulama: Üç PostgreSQL testi, beş kanıt raporu testi ve ASVS kontrolü geçti. Paketlenmiş 441 işlemin 285'i iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.015 test geçti.

### P7-T16fa — Varsayılan rollerle yanıt analizi AI işlemlerini doğrula
- [x] Durum
- Bağımlılık: P7-T16ez
- Referans: §2.9, `07 §4.1 ve §4.8`, ADR 0670, ADR 0717, ADR 0719, ADR 1225 ve ADR 1247
- Dosyalar: PostgreSQL yanıt analizi izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Sahip, yönetici ve düzenleyici yalnız kendi kuruluşlarının toplu yanıt sayısını, geçici önizlemesini ve geçerli revizyona bağlı metin ve belge önerilerini alır. İnceleyen ve izleyen ile diğer kuruluşun formu, yanıtı veya dosyası reddedilir. Küçük toplu gruplar gizlenir. Önizleme yanıt veya öneri kaydı yazmaz.
- Doğrulama: On iki PostgreSQL testi, beş kanıt raporu testi ve ASVS kontrolü geçti. İsteğe bağlı Ollama referans testi bu koşuda çalıştırılmadı. 441 paketlenmiş işlemin 289'u, oturum gerektiren 287 işlemin tamamı dahil, iki kuruluşta beş varsayılan rolle sınandı. Genel doğrulamada 3.015 test geçti.

### P7-T16fb — Kuruluş rollerini platform yönetiminden ayır
- [x] Durum
- Bağımlılık: P7-T16fa
- Referans: §2.9, `07 §4.3 ve §4.8`, ADR 1225 ve ADR 1248
- Dosyalar: PostgreSQL platform yetki testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: 19 platform işlemi anonim isteği, iki kuruluşun beş varsayılan rolünü ve MFA'sı tamamlanmamış platform yöneticisini reddeder. Platform yöneticisi MFA tamamlandığında seçili kuruluşundan bağımsız olarak iki kuruluşun kayıtlarını ve diğer platform okumalarını açar. Yazma işlemleri yönetici oturumuna bağlı CSRF kanıtını gerektirir.
- Doğrulama: Yedi PostgreSQL testi, beş kanıt raporu testi ve ASVS kontrolü geçti. Paketlenmiş 19 platform işleminin tamamı matrise bağlandı. Genel doğrulamada 3.015 test geçti.

### P7-T16fc — Kişisel hesap güvenliğini kuruluş rollerinden ayır
- [x] Durum
- Bağımlılık: P7-T16fb
- Referans: §2.1, §2.9, `07 §4.1`, ADR 0127, ADR 0852, ADR 0950, ADR 1139, ADR 1225 ve ADR 1249
- Dosyalar: PostgreSQL kişisel hesap izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: İki kuruluşun beş varsayılan rolü kendi profilini, parolasını, oturumlarını ve geçiş anahtarlarını yönetir. Diğer kuruluş seçilemez. Diğer hesapların oturum ve anahtarları okunamaz veya kapatılamaz. Her rol yerel doğrulayıcı kurup durumunu okur ve geçerli kanıtla kaldırabilir. Çıkış, toplu oturum kapatma ve doğrulayıcı kaldırma yalnız ilgili hesabı etkiler.
- Doğrulama: Yedi PostgreSQL testi, beş kanıt raporu testi ve ASVS kontrolü geçti. 14 kişisel hesap işlemi matrise bağlandı. Genel doğrulamada 3.015 test geçti.

### P7-T16fd — SCIM dizin yetkisini iki kuruluşta doğrula
- [x] Durum
- Bağımlılık: P7-T16fc
- Referans: §2.1, §2.9, `07 §4.1 ve §4.2`, ADR 0858, ADR 0868, ADR 0872, ADR 1225 ve ADR 1250
- Dosyalar: PostgreSQL SCIM dizin izin testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: 17 SCIM işlemi anonim istekleri ve iki kuruluşun beş varsayılan rolüne ait yönetim oturumlarını reddeder. Her dizin anahtarı keşfi açar ve yalnız kendi kuruluşunun kullanıcı ve gruplarını yönetir. Diğer kuruluşun kaydı değişmez. Doğrulanmamış etki alanı ve başka kuruluşun üyeliği eklenemez. İptal edilen anahtar erişimini kaybederken diğer anahtar çalışır.
- Doğrulama: On PostgreSQL testi, beş kanıt raporu testi ve ASVS kontrolü geçti. Paketlenmiş 17 SCIM dizin işleminin tamamı matrise bağlandı. Genel doğrulamada 3.015 test geçti.

### P7-T16fe — Paketlenen yetki matrislerini CI'da zorunlu kıl
- [x] Durum
- Bağımlılık: P7-T16fa, P7-T16fb, P7-T16fd
- Referans: §2.9, ADR 1225 ve ADR 1251
- Dosyalar: işlem kanıtı denetimi ve testi, CI, İngilizce yetki kanıtı kılavuzu
- Kabul kriterleri: Paketlenen ortak yönetim oturumu, platform ve SCIM dizin işlemleri kendi matrisleriyle eşleşir. Yalnız genel yetki senaryosu bulunan veya başka işleme ait matrise işaret eden kayıt zorunlu kontrolü geçemez. Hata, eksik matrisle birlikte yöntemi, yolu ve işlem kimliğini gösterir. Rapor hata öncesi yüklenir.
- Doğrulama: Yedi rapor testi ve iş akışı sözdizimi denetimi geçti. Paketlenmiş 441 işlemin bu üç matris kapsamındaki 323'ü denetimden geçti. Üç ayrı örnekten matris kanıtı kaldırıldığında genel kanıt denetimi geçti, yeni denetim üç satırı birlikte bildirdi. Genel doğrulamada 3.017 test geçti.

### P7-T16ff — Yayımlanmış formda katılımcı oturumunu doğrula
- [x] Durum
- Bağımlılık: P7-T16fe
- Referans: §2.9, `07 §4.5`, ADR 0312, ADR 0313, ADR 0314, ADR 0360, ADR 1225 ve ADR 1252
- Dosyalar: PostgreSQL katılımcı oturum testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Aynı kısa ada sahip iki kuruluşun form bağlantıları kendi yayınlarını açar. Her oturum kendi dilini, taslağını, özel seçeneklerini, uzak alan doğrulamasını ve gönderimini kullanır. Yönetim oturumu, aynı kuruluştaki başka katılımcı ve diğer kuruluşun katılımcısı bu oturumun işlemlerini yapamaz. Gönderim yalnız ilgili kuruluşun yanıtını oluşturur ve ilgili taslağı kaldırır.
- Doğrulama: 29 PostgreSQL testi, yedi kanıt raporu testi ve ASVS kontrolü geçti. Sekiz paketlenmiş katılımcı işlemi matrise bağlandı. Genel doğrulamada 3.017 test geçti.

### P7-T16fg — Katılımcı yüklemelerini ve imzalı indirmeleri doğrula
- [x] Durum
- Bağımlılık: P7-T16ff
- Referans: §2.9, `07 §4.5`, ADR 0340, ADR 0344, ADR 0348, ADR 1225 ve ADR 1253
- Dosyalar: PostgreSQL özel yükleme bütünleşme testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: Yükleme protokolü keşfi anonim çalışır ve kaydın üstverisini vermez. İki kuruluşun katılımcıları yalnız kendi yüklemelerini oluşturur, sürdürür, sorgular veya iptal eder. Yönetim oturumu, aynı kuruluştaki başka katılımcı ve diğer kuruluşun katılımcısı ek bağlantısını alamaz veya eki kaldıramaz. İmza yalnız ilgili dosyada GET ve HEAD ile çalışır. Kaldırılan ek önceki imzayla da açılamaz ve diğer kuruluşun eki etkilenmez.
- Doğrulama: 17 PostgreSQL testi, yedi kanıt raporu testi ve ASVS kontrolü geçti. İsteğe bağlı 1 GiB aktarım testi bu koşuda çalıştırılmadı. 10 paketlenmiş dosya işlemi matrise bağlandı. Genel doğrulamada 3.017 test geçti.

### P7-T16fh — Katılımcı doğrulama ve devam kanıtını doğrula
- [x] Durum
- Bağımlılık: P7-T16fg
- Referans: §2.9, `07 §4.5`, ADR 0323, ADR 1133, ADR 1225 ve ADR 1254
- Dosyalar: PostgreSQL katılımcı devam bütünleşme testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: E-posta ve telefon kodu yalnız onu isteyen kuruluş ve oturumun alanını doğrular. İki kuruluşta süre ve alıcı ayrımı korunur. Yenileme yalnız süresi dolan kanıtın kayıtlı alıcısına gider. Her devam kanıtı yalnız ilgili yayını ve kayıtlı taslağı açar, tek kullanımlıdır ve yalnız kendi oturum kanıtını değiştirir.
- Doğrulama: Beş PostgreSQL testi, yedi kanıt raporu testi ve ASVS kontrolü geçti. Beş paketlenmiş doğrulama ve devam işlemi matrise bağlandı. Genel doğrulamada 3.017 test geçti.

### P7-T16fi — E-posta düzeltmesinin yanıt kapsamını doğrula
- [x] Durum
- Bağımlılık: P7-T16fh
- Referans: §2.9, `07 §4.5 ve §4.6`, ADR 0768, ADR 1190, ADR 1225 ve ADR 1255
- Dosyalar: PostgreSQL düzeltme bütünleşme testi, işlem kanıtı eşlemesi ve ASVS listesi
- Kabul kriterleri: İki kuruluşun yetkili kullanıcısı yalnız kendi yanıtı için e-posta düzeltmesi ister. Eski yol ve güncel Bearer uçlarında süreli kanıt sadece özgün alıcıya yenilenir ve tek kullanımlıdır. Bağlam, seçenek ve doğrulama özgün yayına bağlıdır. Diğer yanıtın revizyonu ve kapsam dışı alanlar reddedilir. Başarılı değişiklik yalnız ilgili yanıtı ve düzeltme kaydını tamamlar.
- Doğrulama: Sekiz PostgreSQL testi, yedi kanıt raporu testi ve ASVS kontrolü geçti. Paketlenmiş 12 katılımcı düzeltme işlemi matrise bağlandı. Genel doğrulamada 3.017 test geçti.

### P7-T16fj — Harici e-posta onayının görev kapsamını doğrula
- [x] Durum
- Bağımlılık: P7-T16fi
- Referans: §2.9, `07 §4.6`, ADR 1225 ve ADR 1256
- Dosyalar: PostgreSQL harici onay bütünleşme testi ve işlem kanıtı eşlemesi
- Kabul kriterleri: İki kuruluşta eski bağlantı ve Bearer uçları yalnız e-postadaki görevin özetini gösterir. Süresi dolan kanıt yalnız o görevin kayıtlı alıcısına yenilenir. Diğer görevin onay kanıtı ve farklı origin reddedilir. Başarılı karar tek kullanımlıdır ve yalnız kendi görevini tamamlar.
- Doğrulama: Üç PostgreSQL testi, yedi kanıt raporu testi ve ASVS kontrolü geçti. Altı paketlenmiş onay işlemi matrise bağlandı. Genel doğrulamada 3.017 test geçti.

### P7-T16fk — Yanıt takibinin kuruluş ve alıcı kapsamını doğrula
- [x] Durum
- Bağımlılık: P7-T16fj
- Referans: §2.9, `07 §4.6`, ADR 0766, ADR 1136, ADR 1189, ADR 1225 ve ADR 1257
- Dosyalar: PostgreSQL yanıt takip testi ve işlem kanıtı eşlemesi
- Kabul kriterleri: İki kuruluşun özel alan adı kendi yanıt numarasını ve yalnız yayıma açık adımları gösterir. Eski yol ve Bearer uçlarında başka alan adında okuma ve yenileme yapılamaz. Süresi bitmiş e-posta kanıtı okumaz. Tanıtıcıyla yenileme yalnız özgün doğrulanmış alıcıya gider. Bir çalışma alanı arşivlendiğinde diğer kuruluşun takibi devam eder.
- Doğrulama: 15 PostgreSQL testi, yedi kanıt raporu testi ve ASVS kontrolü geçti. Dört paketlenmiş yanıt takip işlemi matrise bağlandı. Genel doğrulamada 3.017 test geçti.

### P7-T16fl — Makbuz ve yayın görsellerinin kapsamını doğrula
- [x] Durum
- Bağımlılık: P7-T16fk
- Referans: §2.9, `07 §4.5 ve §4.7`, ADR 0350, ADR 0567, ADR 1194, ADR 1195, ADR 1225 ve ADR 1258
- Dosyalar: PostgreSQL katılımcı dosya testi ve işlem kanıtı eşlemesi
- Kabul kriterleri: Yalnız yanıtı gönderen oturum PDF durumuna ve imzalı indirmeye erişir. Görsel yalnız kendisini kullanan yayının oturumlarına sunulur. İki kuruluşun özel alan adı, imzaları ve dosyaları ayrı kalır. İptal edilen makbuz ve karantinadaki görsel önceden verilmiş imzayla da açılamaz. Diğer kuruluşun indirmeleri devam eder.
- Doğrulama: 20 PostgreSQL testi, yedi kanıt raporu testi ve ASVS kontrolü geçti. Ayrı katılımcı gecikme testi bu koşuda çalıştırılmadı. Beş paketlenmiş dosya işlemi matrise bağlandı. Genel doğrulamada 3.017 test geçti.

### P7-T16fm — Herkese açık belge doğrulamasının kapsamını doğrula
- [x] Durum
- Bağımlılık: P7-T16fl
- Referans: §2.9, `07 §4.7`, ADR 0500, ADR 0501, ADR 0503, ADR 1058, ADR 1225 ve ADR 1259
- Dosyalar: PostgreSQL katılımcı dosya testi ve işlem kanıtı eşlemesi
- Kabul kriterleri: Yalnız kurulum adresi oturumsuz doğrulama sayfasını ve API'yi sunar. Farklı kuruluşların kodları yalnız kendi üstverisiyle eşleşir. Diğer PDF'nin özeti eşleşmez ve logo imzası diğer kodda çalışmaz. İptal edilen belgenin doğru özeti eşleşmeye devam eder ve iptal durumu görünür. Tema logosu kaldırılırsa önceki imza çalışmaz ve diğer kuruluşun doğrulaması etkilenmez.
- Doğrulama: Altı PostgreSQL testi, yedi kanıt raporu testi ve ASVS kontrolü geçti. Dört paketlenmiş doğrulama işlemi matrise bağlandı. Genel doğrulamada 3.017 test geçti.

### P7-T16fn — Yerel girişte bağlantının kuruluş hedefini koru
- [x] Durum
- Bağımlılık: P7-T16fm
- Referans: §2.1, §2.9, `07 §3 ve §4.1`, ADR 0682, ADR 1225 ve ADR 1260
- Dosyalar: Yönetim giriş ve kuruluş rotaları, paketlenmiş PostgreSQL tarayıcı testi ve işlem kanıtı eşlemesi
- Kabul kriterleri: Genel parolalı giriş üyelik seçimini açar. Kuruluş bağlantısı parola doğrulamasından sonra hedefi korur ve üyeye açık seçim sunar. Üyelik yoksa diğer kuruluş açılmaz. Başarılı seçim özgün yönetim sayfasını ve yalnız hedef kuruluş verisini yükler. İş hesabı ve platform giriş hedefleri mevcut sözleşmeyi korur.
- Doğrulama: Paketlenmiş Chromium senaryosu önce hedef kaybını yeniden üretti, düzeltmeden sonra geçti. Dokuz PostgreSQL testi, yedi kanıt raporu testi ve ASVS kontrolü geçti. Genel doğrulamada 3.017 test geçti.

### P7-T16fo — Geçiş anahtarının hesap ve oturum kapsamını doğrula
- [x] Durum
- Bağımlılık: P7-T16fn
- Referans: §2.1, §2.9, `07 §4.1`, ADR 0809, ADR 0811, ADR 0812, ADR 1225 ve ADR 1261
- Dosyalar: Paketlenmiş PostgreSQL tarayıcı testi ve işlem kanıtı eşlemesi
- Kabul kriterleri: Ayrı Chromium doğrulayıcıları yalnız kendi hesabına kaydolur. Birincil geçiş anahtarı mevcut MFA şartını kaldırmaz. Parola oturumunda ikinci faktör seçenekleri yalnız ilgili hesabın anahtarını içerir. Diğer bekleyen oturumla kullanılabilirlik ve seçenek alınamaz. Başarılı doğrulama doğru oturumun belirtecini yeniler.
- Doğrulama: 12 PostgreSQL ve Chromium testi, yedi kanıt raporu testi ve ASVS kontrolü geçti. Yedi WebAuthn işlemi matrise bağlandı. Genel doğrulamada 3.017 test geçti.

### P7-T16fp — CI çalışma kitabı uyumluluk ortamını sabitle
- [x] Durum
- Bağımlılık: P7-T16fe
- Referans: §2.9, ADR 1262
- Dosyalar: Ana CI iş akışı
- Kabul kriterleri: Ubuntu kaynağından LibreOffice Calc kurulumu başarılır ve çalışma kitabı uyumluluk testleri çalışır. Eksik paket dizini başarısız sayılır.
- Doğrulama: İş akışı actionlint kontrolünden geçti. Ubuntu 24.04 kapsayıcısında Calc kuruldu ve iki tabloyu koruyan çalışma kitabı uyumluluk testi geçti.

### P7-T16fq — E-posta girişinde hesap ve kuruluş kapsamını doğrula
- [x] Durum
- Bağımlılık: P7-T16fo
- Referans: §2.1, §2.9, `07 §4.1`, ADR 0084, ADR 0959, ADR 1193, ADR 1225 ve ADR 1263
- Dosyalar: PostgreSQL e-posta girişi tarayıcı testi ve işlem kanıtı eşlemesi
- Kabul kriterleri: İki ayrı tarayıcı güncel ve eski bağlantıyla yalnız özgün alıcı olarak giriş yapar. Önizleme oturum açmaz. Başka bağlantı için üretilen onay kanıtı reddedilir. Her oturum yalnız kendi etkin kuruluş üyeliğini seçebilir. Kurulum yöneticisi MFA tamamlanana kadar yönetim oturumu alamaz.
- Doğrulama: İki PostgreSQL bütünleşme testi ve ASVS kontrolü geçti. Altı e-posta giriş işlemi iki hesaplı kanıta bağlandı.

### P7-T16fr — Herkese açık yetki matrislerini CI'da zorunlu kıl
- [x] Durum
- Bağımlılık: P7-T16fe, P7-T16fm
- Referans: §2.9, ADR 1225, ADR 1251 ve ADR 1264
- Dosyalar: Ana CI, yetki raporu ve birim testleri
- Kabul kriterleri: Paketli katılımcı API işlemi, imzalı dosya işlemi ve belge doğrulama sayfası kendi kapsam matrisini gerektirir. Başka işleme ait matris ve genel senaryo tek başına yeterli değildir. Anonim işlem kanıtı isteği genel işlem kanıtı kontrolüne tabidir. Çıkış kapısının diğer ölçütleri geçerlidir.
- Doğrulama: Sekiz kanıt raporu testi ve actionlint geçti. Paketlenmiş 441 işleme genel kanıt ve 375 işleme zorunlu matris bulundu. Genel doğrulamada 3.018 test geçti.

### P7-T16fs — Form giriş kanıtının kuruluş kapsamını doğrula
- [x] Durum
- Bağımlılık: P7-T16fr
- Referans: §2.9, `07 §4.5`, ADR 1225, ADR 1264 ve ADR 1265
- Dosyalar: PostgreSQL form kanıtı testi, yetki raporu ve birim testleri
- Kabul kriterleri: Aynı form kısa adına sahip iki kuruluş, kendi doğrulanmış alan adında kendi yayınına kanıt alır. Yalın form bağlantıları diğer kuruluşta reddedilir. Bearer form bağlantısı yalnız kurulum adresinde kullanılır. Yanlış kuruluşta denenmiş kanıt tüketilmez. Her doğru kanıt yalnız kendisine bağlı yayında bir oturum oluşturur. Kanıt ucu CI matris kontrolüne dahildir.
- Doğrulama: İki kuruluşlu PostgreSQL senaryosu ve Chromium prova akışı geçti. Forma bağlı kanıt ucu zorunlu matrise alındı.

### P7-T16ft — Yerel giriş yetki matrislerini CI'da zorunlu kıl
- [x] Durum
- Bağımlılık: P7-T16fn, P7-T16fo, P7-T16fq, P7-T16fr
- Referans: §2.1, §2.9, ADR 1225 ve ADR 1266
- Dosyalar: Ana CI, yetki raporu ve birim testleri
- Kabul kriterleri: Paketlenen parola, e-posta bağlantısı ve geçiş anahtarı işlemleri, anahtar listesi, hesap profili ve kuruluş seçimi kendi iki hesaplı kanıtını gerektirir. Başka işleme ait matris ve genel senaryo tek başına yeterli değildir.
- Doğrulama: 11 PostgreSQL ve Chromium testi, dokuz kanıt raporu testi, ASVS ve actionlint geçti. Paketlenmiş 441 işleme genel kanıt ve 394 işleme zorunlu matris bulundu. Genel doğrulamada 3.019 test geçti.

### P7-T16fu — OIDC ve SAML oturumlarının kuruluş kapsamını doğrula
- [x] Durum
- Bağımlılık: P7-T16ft
- Referans: §2.1, §2.9, `07 §4.1`, ADR 0823, ADR 0844, ADR 1225 ve ADR 1267
- Dosyalar: PostgreSQL OIDC ve SAML tarayıcı testleri, Keycloak provası ve CI işlem kanıtı kontrolü
- Kabul kriterleri: İki kuruluş yalnız kendi sağlayıcılarını keşfeder. Diğer kuruluşun sağlayıcısıyla giriş başlatılamaz. Geçerli OIDC ve SAML dönüşleri yalnız kendi üyeliğini etkinleştirir ve diğer kuruluşa geçemez. Portal onayı kendi kuruluşunu ve hesabını gösterir. Mevcut yeniden doğrulama, MFA ve tekrar kanıtı kontrolleri korunur. İlgili paketlenmiş işlemler CI matris kontrolüne dahildir.
- Doğrulama: İki PostgreSQL federasyon testi, gerçek Keycloak SAML ve OIDC provaları, 10 kanıt raporu testi ve ASVS kontrolü geçti. 12 federasyon işlemiyle zorunlu matris sayısı 406 oldu. Genel doğrulamada 3.020 test geçti.

### P7-T16fv — Hesap güvenliği ve davet kabulü kanıtını zorunlu kıl
- [x] Durum
- Bağımlılık: P7-T16fu
- Referans: §2.1, §2.9, `07 §4.1 ve §4.2`, ADR 1225 ve ADR 1268
- Dosyalar: PostgreSQL TOTP ve davet testleri, paket yetki raporu ve birim testleri
- Kabul kriterleri: İki kuruluşun daveti yalnız kendi üyeliğini etkinleştirir ve oturum açmaz. Açık iki hesabın TOTP kodu ve oturum kanıtı yalnız kendi oturumunu tamamlar. Hesap parolası, cihaz oturumları, geçiş anahtarı iptali, TOTP ve davet kabulü işlemleri CI matris kontrolüne dahildir.
- Doğrulama: Üç PostgreSQL testi, 11 kanıt raporu testi ve ASVS kontrolü geçti. 13 işlemle zorunlu matris sayısı 419 oldu. Genel doğrulamada 3.021 test geçti.

### P7-T16fw — Tarayıcı belgeleri ve kurulum işlemlerinin kanıtını zorunlu kıl

- [x] Durum
- Bağımlılık: P7-T16fv
- Referans: §2.9, `07 §3, §4.5`, ADR 1225 ve ADR 1269
- Dosyalar: `tooling/security/authorization-{cases,evidence,evidence.test}.ts`, `packages/postgres/src/runtime-custom-domain.integration.test.ts`
- Kabul kriterleri: Aynı form kısa adı iki doğrulanmış alanda kendi yayımlanmış sürümünü açar. Başka kuruluşun adresi reddedilir. Her paketlenmiş işlemde doğru kurulum, tarayıcı veya mevcut yetki kategorisinin kanıtı zorunludur.
- Doğrulama: 16 PostgreSQL ve tarayıcı testi, 12 kanıt raporu testi ve ASVS kontrolü geçti. Paketlenmiş 441 işlemin tamamı ilgili matris kontrolünü geçti. Genel doğrulamada 3.022 test geçti.
- GitHub doğrulaması: `166a4872` ana dal koşusunun yayımladığı rapor indirildi. Genel kanıt ve kapsam matrisi doğrulayıcıları 441 paketlenmiş işlemin tamamında geçti. [CI kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/48642913490/artifacts/16458303399)

### P7-T16fx — Federasyon sonrası yerel MFA'yı gerçek Keycloak ile doğrula

- [x] Durum
- Bağımlılık: P7-T16fw
- Referans: §2.1, §2.9, `07 §4.1 ve §4.2`, ADR 1270 ve ASVS 6.3.4
- Dosyalar: `packages/postgres/src/{identity-test-fixture,oidc-keycloak.integration.test,saml-keycloak.integration.test}.ts`, `tooling/oidc-smoke/run.sh`, `tooling/security/authorization-cases.ts`, `package.json`, `.github/workflows/ci.yml`, `docs/security/asvs.md`
- Kabul kriterleri: Gerçek OIDC, SAML ACS ve SAML portal girişi, kayıtlı faktörle yerel MFA adımına yönlendirir. Profil ve yönetim belgesi doğrulama öncesi 401 alır. Yerel TOTP oturum cookie'lerini yeniler ve yalnız giriş yapılan kuruluşu açar. Her iki protokol CI'da çalışır.
- Doğrulama: İki gerçek Keycloak Chromium testi, üç yerel giriş testi, 12 kanıt raporu testi ve ASVS katalog denetimi geçti. 441 paketlenmiş işlemin matris kanıtı doğrulandı. Genel doğrulamada 3.022 test geçti.

### P7-T16fy — Özel PDF sayfa önizlemesini istek kapsamında üret

- [x] Durum
- Bağımlılık: P7-T16fx
- Referans: §2.9, Faz 4 PDF yerleşimi, `07 §4.7`, ADR 1271 ve ASVS 14.2.2
- Dosyalar: `apps/server/src/services/documents/overlay-source-{page,routes}.ts`, `packages/postgres/src/pdf-overlay-source.integration.test.ts`, `docs/security/asvs.md`
- Kabul kriterleri: Paylaşılan ve atanmış veritabanlarında art arda iki yetkili istek özel PDF'i yeniden okur ve iki raster üretir. Yanıtlar önbelleğe alınmaz. Geçerli izni kaldırılan istekte kaynak okunmaz ve raster üretilmez. Kaynak boyutu ve özet denetimleri uygulanır.
- Doğrulama: Üç PostgreSQL testi, üç Chromium yerleşim testi, ASVS katalog denetimi ve genel doğrulamada 3.022 test geçti.

### P7-T16fz — Uzak doğrulama sonucunu tek gönderim denemesiyle sınırla

- [x] Durum
- Bağımlılık: P7-T16fy
- Referans: §2.9, Faz 3 P3-T07b2b, `05 §10`, `07 §4.5`, ADR 0363 ve ADR 1272
- Dosyalar: `apps/server/src/services/submissions/submission-contributions{,.test}.ts`, `packages/postgres/src/submission-edit.integration.test.ts`, `docs/security/asvs.md`
- Kabul kriterleri: Aynı doğrulayıcı ve parametreler bir deneme içinde bir kez çalışır. Yeni deneme aynı girdi için güncel sonucu alır. Reddedilen kayıtlı yanıt düzenlemesi sağlayıcı karar değiştirince aynı veriyle kaydedilebilir. Geçerli makbuz tekrarı korunur.
- Doğrulama: Dört dosyada 24 odaklı test, ASVS katalog denetimi ve genel doğrulamada 3.022 test geçti. 100 alanlı gönderimin yerel P95 kabul süresi 12 örnekte 95,06 ms oldu.

### P7-T16ga — Eklenti ayarını PostgreSQL'den güncel oku

- [x] Durum
- Bağımlılık: P7-T16fz
- Referans: §2.9, Faz 1 P1-T11b, `06 §7`, ADR 0041 ve ADR 1273
- Dosyalar: `packages/kernel/src/plugins/config{,.test}.ts`, `packages/postgres/src/config.integration.test.ts`, `apps/server/src/services/plugins/tenant-plugins.ts`, `docs/security/asvs.md`
- Kabul kriterleri: Bir kopyanın güncellediği kuruluş ayarını ikinci kopyanın sonraki okuması görür. Eski bir okuma sonraki sonucu değiştirmez. Ayarlar kuruluşlar arasında karışmaz, şema ve varsayılanlar uygulanır.
- Doğrulama: Dört PostgreSQL dosyası ve çekirdek dosyasında dokuz odaklı test, ASVS katalog denetimi ve genel doğrulamada 3.022 test geçti.

### P7-T16gb — Korunan yanıtlarda vekil önbellek yönergelerini kaldır

- [x] Durum
- Bağımlılık: P7-T16ga
- Referans: §2.9, `07 §2`, ADR 1182 ve ADR 1274
- Dosyalar: `apps/server/src/http/{security,security.test,plugin-routes.test}.ts`, `deploy/caddy/smoke-hsts.sh`, `docs/security/{asvs,browser-responses}.md`
- Kabul kriterleri: Arkadaki handler hedefli bir önbellek başlığı döndürse bile korunan yanıtta `no-store` geçerlidir. Özel 206 yanıtının aralık ve ETag bilgileri korunur. Genel statik GET ve 304 yanıtları kendi başlıklarını korur. Caddy HTTPS provası korunan yanıtlardaki başlıkları denetler.
- Doğrulama: 13 HTTP testi, varsayılan ve upstream TLS Caddy provaları, ASVS katalog denetimi ve genel doğrulamada 3.022 test geçti.

### P7-T16gc — Paketlenmiş pasif raporun kapsamını doğrula

- [x] Durum
- Bağımlılık: P7-T16gb
- Referans: §2.9, ADR 1199 ve ADR 1275
- Dosyalar: `deploy/smoke.sh`, `tooling/security/passive-baseline-report{,.test}.ts`, `docs/security/{authorization-evidence,browser-responses}.md`
- Kabul kriterleri: Paketli ZAP JSON raporu sabit Compose origin'i, sekiz gözlenen uç ve yalnız GET yöntemini kanıtlar. Eksik kapsam, beklenmeyen origin, geçersiz rapor ve orta veya yüksek bulgu CI kontrolünü başarısız sayar. Bilgilendirme ve düşük bulgular raporda korunur.
- Doğrulama: Üç rapor doğrulama testi, sekiz uçlu yerel Compose provası ve genel doğrulamada 3.025 test geçti. Yerel ve GitHub pasif raporlarında sıfır orta veya yüksek bulgu ve bir bilgilendirme kaydı bulundu.

### P7-T16gd — Çevrimdışı imzayı yüklenen imaj arşivine bağla

- [x] Durum
- Bağımlılık: P7-T16gc
- Referans: §2.8, §2.9, ADR 1112, ADR 1124 ve ADR 1276
- Dosyalar: `deploy/{verify-signed-images,smoke-signed-images}.sh`, `docs/operations/self-hosting.md`
- Kabul kriterleri: Yükleme öncesi doğrulama `wrongform-images.tar` için hesaplanan tek SHA-256 satırının imzalı satırla birebir eşleşmesini ister. Geçerli arşiv doğrulanır. Değişen arşiv, değişen özet, başka dosyaya ait imzalı özet ve başka bir özetin imza paketi reddedilir.
- Doğrulama: Cosign 3.1.6 üretim uygulaması ve PDF renderer arşivini doğruladı. Dört olumsuz senaryo reddedildi. Genel doğrulamanın tekrarında 3.025 test geçti.

### P7-T16ge — Doğrulanmış çevrimdışı imaj paketini bütün olarak oluştur

- [x] Durum
- Bağımlılık: P7-T16gd
- Referans: §2.8, §2.9, ADR 1112, ADR 1276 ve ADR 1277
- Dosyalar: `deploy/{sign-images,smoke-signed-images}.sh`, `docs/operations/self-hosting.md`
- Kabul kriterleri: Üretim uygulaması ve PDF renderer arşivi, özeti ve imza paketi doğrulamadan sonra birlikte hedefe taşınır. Mevcut hedef korunur. Eşleşmeyen anahtar yayımlanabilir paket bırakmaz. Dağıtım dizini yalnız üç beklenen dosyayı içerir.
- Doğrulama: Cosign 3.1.6 üretim imajlarını paketledi ve doğruladı. Yanlış anahtar, var olan hedef ve dört arşiv doğrulama hatası reddedildi. Genel doğrulamada 3.025 test geçti.

### P7-T16gf — Paketli kuruluş girişinden form editörüne ulaş

- [x] Durum
- Bağımlılık: P7-T16ge
- Referans: §2.1, §2.9, Faz 2 düzenleyici, ADR 1181 ve ADR 1278
- Dosyalar: `apps/admin/test/e2e/company-{installation,delivery}.e2e.ts`
- Kabul kriterleri: Standart üye Chromium'da parolası ve kuruluş onayıyla iki veritabanı düzenine de girer. Profil seçili kuruluşu gösterir. Form listesi iframe kullanmaz ve düzenleyici yayımlanan eklentilerle açılır.
- Doğrulama: Paketlenmiş Chromium ve Docker Compose provası paylaşılan ve atanmış veritabanlarında geçti. İki düzende de iki yanıt, webhook teslimi, e-posta makbuzu ve XLSX çıktısı doğrulandı. Genel doğrulamada 3.025 test geçti.

### P7-T16gg — Paketlenmiş imajlarla Helm yükseltmesinde hizmeti ölç

- [x] Durum
- Bağımlılık: P7-T14, P7-T16gf
- Referans: §2.8, ADR 0965, ADR 0966, ADR 0967 ve ADR 1279
- Dosyalar: `deploy/helm/{check-upgrade.sh,upgrade-probe.mjs,wrongform/README.md}`
- Kabul kriterleri: Ayrı bir Kind namespace'inde iki farklı paketlenmiş imaj arasında yükseltme yapılır. Kubernetes Service, önceki podlar kapanana kadar hazırlık ve giriş belgesi isteklerine hatasız yanıt verir. İki API ve bir worker adayı hazırdır. JSON raporunda imaj kimlikleri ve sayaçlar saklanır.
- Doğrulama: Kind'da iki paketlenmiş geliştirme imajı arasında yükseltmede her uç 175 isteğe hatasız yanıt verdi. İki API ve bir worker aynı aday imaj kimliğiyle hazırdı. Geçici namespace kaldırıldı ve aynı imajı iki kez seçen prova reddedildi. Genel doğrulamada 3.025 test geçti.

### P7-T16gh — Paketlenmiş otomatik PDF üretim süresini ölç

- [x] Durum
- Bağımlılık: P7-T16gg, P4-T02i
- Referans: `00 §6`, Faz 4 §2.2 ve §2.8, ADR 0477 ve ADR 1280
- Dosyalar: `apps/admin/test/e2e/{company-installation,automatic-pdf-latency}.e2e.ts`, `.github/workflows/ci.yml`, `docs/operations/self-hosting.md`
- Kabul kriterleri: Gerçek bir katılımcı yanıtından çalışan uygulama ve sıcak Chromium renderer 20 ölçülen özel PDF üretir. Her dosya beş A4 sayfasıdır. En yakın sıra P95 değeri 3.000 ms altındadır. GitHub CI raporu saklar.
- Yerel doğrulama: İki üretim imajı provasında 20 ölçümün P95 değeri sırasıyla 1.975,42 ms ve 1.960,45 ms oldu. Tüm çıktıların beş A4 sayfası içerdiği doğrulandı. Renderer seçeneği kapalıyken şirket provası iki yanıt, webhook, makbuz ve XLSX çıktısıyla geçti. Genel doğrulamanın iki işçili tekrarında 3.025 test geçti.
- GitHub doğrulaması: Paketlenmiş uygulama ve renderer ile 20 beş sayfalık özel PDF tamamlandı. Yüklenen örneklerden P95 1.965,46 ms olarak yeniden hesaplandı. [GitHub kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/48567433720/artifacts/16417266951)

### P7-T16gi — Paylaşılan kurulumun 1.0 veri hacmini ölç

- [x] Durum
- Bağımlılık: P7-T11hg, P3-T08
- Referans: `00 §6`, §2.7, Faz 3 gelen kutusu, ADR 1281 ve ADR 1295
- Dosyalar: `packages/postgres/src/{install-capacity-fixture,submission-inbox.integration.test,test-database}.ts`, `docs/operations/self-hosting.md`, `docs/operations/evidence/shared-installation-capacity-932a6a53.json`
- Kabul kriterleri: Tek veritabanında 1.000 kuruluş, 100.000 sürüm ve 50.000.000 yanıt sayılır. Bir milyon yanıtlı formda filtreli ilk ve devam sayfası 20 ölçümde ayrı ayrı P95 < 500 ms sağlar. Rapor gerçek satır sayımlarını, örnekleri, PostgreSQL sürümünü ve disk hacmini saklar.
- Yerel kanıt: 40.000 yanıtta ilk sayfa P95 32,32 ms, devam sayfası P95 32,45 ms oldu. Altı mevcut PostgreSQL gelen kutusu testi ve 3.025 genel test geçti. İlk disk ön ölçümü 500.000 yanıttaki büyümeye göre yaklaşık 83,5 GiB ek alan öngördü ve 51,1 GiB boş alanla durdu.
- Tek formlu PostgreSQL 19 provası: Bir milyon yanıtta filtreli ilk sayfa P95 28,12 ms, devam sayfası P95 27,38 ms oldu. [ADR 1293](../../adr/1293-time-million-response-fixture-separately.md)
- Tam prova yerel test PostgreSQL'ini ayrı porttan seçebilir ve dört saatlik test sınırı kullanır. [ADR 1295](../../adr/1295-run-capacity-rehearsal-on-an-isolated-postgres.md)
- Ayrı porttaki PostgreSQL 19 provası 4 kuruluş, 12 sürüm ve 40.000 yanıtı doğruladı. İlk ve devam sayfalarında yirmişer örneğin P95 değerleri 25,31 ms ve 24,98 ms oldu. Prova sonrası geçici veritabanı kalmadı. Varsayılan portta gelen kutusu iş akışı testi de geçti.
- Tam hacimli ilk koşu 50 milyon yanıtı yükledi. İlk sayfa eşiği geçti ve devam sayfasının P95 değeri 690,15 ms ile 500 ms eşiğini aştı. [ADR 1303](../../adr/1303-seek-from-the-inbox-cursor.md)
- Tam hacimli doğrulama: `932a6a53` ile ayrı PostgreSQL 19.0 örneğinde 1.000 kuruluş, 100.000 form sürümü ve 50.000.000 yanıt sayıldı. Bir milyon yanıtlı formda yirmişer ham örnekten ilk sayfa P95 30,98 ms, devam sayfası P95 88,13 ms olarak yeniden hesaplandı. Veritabanı 100.992.784.927 bayttı ve veri diskinde ölçülen en düşük boş alan 169,5 GiB oldu. Koşu 3 saat 27 dakika sürdü ve geçici konteyner kapandı. [Ham ölçüm raporu](../../operations/evidence/shared-installation-capacity-932a6a53.json)

### P7-T16gia — Kapasite provasının disk tahminini yükleme boyunca yenile

- [x] Durum
- Bağımlılık: P7-T11hg, P3-T08
- Referans: `00 §6`, §2.7, ADR 1281, ADR 1295 ve ADR 1301
- Dosyalar: `packages/postgres/src/install-capacity-fixture{,.test}.ts`, `docs/operations/self-hosting.md`
- Kabul kriterleri: 500.000 yanıttaki ilk tahmin korunur. İkinci milyondan itibaren her milyon eşiğinde tahmin güncellenir. Tahmin ve batch öncesi denetim aynı, varsayılan 8 GiB olan rezervi kullanır. İlk tahmin sığsa bile çok kuruluşlu örnekte yetersiz alan saptanırsa bir sonraki batch yüklenmeden prova durur.
- Doğrulama: Dört regresyon testi, paketin TypeScript ve değişen dosyaların lint denetimi geçti. 12 GiB rezervli ayrı PostgreSQL 19 provası 40.000 yanıtı doğruladı. İlk ve devam sayfalarında P95 sırasıyla 28,82 ms ve 29,37 ms oldu.

### P7-T16gia1 — Kapasite rezervini PostgreSQL biriminden ölç

- [x] Durum
- Bağımlılık: P7-T16gia, Faz 8 P8-T16al
- Referans: §2.8, Faz 8 §4, ADR 1629
- Dosyalar: kapasite provası, disk ölçümü ve kurulum kılavuzu
- Kabul kriterleri: Docker provası varsayılan olarak her boş alan denetimini geçici PostgreSQL biriminin içinden yapar. Ölçüm başarısız veya geçersizse yükleme durur. Elle belirtilen yerel ölçüm yolu ve Docker dışı çalışma korunur. Ayrı dosya sistemi veya az alan koşulunda okunan rezerv, bağımsız PostgreSQL veritabanındaki deneme yazımlarını sınırlar.
- Doğrulama: Dokuz hedefli test geçti. Docker birimindeki PostgreSQL 19 provası 40.000 yanıtı doğruladı. İlk ve devam sayfalarında P95 sırasıyla 28,70 ms ve 27,95 ms oldu. 512 MiB'lik ayrı PostgreSQL dosya sisteminde prova sıfır deneme yanıtıyla durdu ve yetersiz alan raporu verdi.

### P7-T16gib — Varsayılan gelen kutusu imlecini dizinden ara

- [x] Durum
- Bağımlılık: P7-T11hg, P3-T08
- Referans: `00 §6`, §2.7 ve ADR 1303
- Dosyalar: `apps/server/src/services/submissions/list.ts`, `packages/postgres/src/submission-inbox.integration.test.ts`
- Kabul kriterleri: Genel hazırlanmış plan, tarih ve kimlik sınırını dizinde uygular. Aynı tarihteki yanıtlar kimlikle doğru sırada devam eder. Silinmiş imleç boş devam sayfası verir. Özel sıralamalar mevcut NULL ve yön kurallarıyla devam eder.
- Doğrulama: İki milyon yanıtlı önceki uygulama planında imleç birleştirme filtresinde kaldı. Küçük hazırlanmış sorgu karşılaştırmasında skaler alt sorgu sınırı dizine taşıdı ve plan süresi 656,68 ms'den 10,13 ms'ye indi. Düzeltilen uygulamanın gerçek PostgreSQL planı dizin sınırını doğruladı. Yedi gelen kutusu testi ve genel doğrulamada 3.033 test geçti. 40.000 yanıtlık provada devam sayfasının P95 değeri 59,12 ms oldu.

### P7-T16gj — Paketlenmiş yönetim ve katılımcı akışını tarayıcılarda doğrula

- [x] Durum
- Bağımlılık: P7-T16gf, P2-T12a
- Referans: `00 §6`, §2.1, ADR 1278 ve ADR 1282
- Dosyalar: `apps/admin/test/e2e/company-{browser-matrix,editor,installation,delivery,form}.e2e.ts`, `.github/workflows/ci.yml`
- Kabul kriterleri: Standart üye parola ve kuruluş onayıyla giriş yapar. Eklenti alanı eklenince kaydedilir ve sayfa yenilenince açılır. Türkçe form masaüstünde ve 390 piksel genişlikte tamamlanır. Playwright Firefox ve WebKit ile Chrome ve Edge sürümleri ve iki veri konumunun sonuçları kaydedilir.
- Yerel kanıt: HTTPS üzerinden WebKit 27.2, Firefox 159.0 ve Chrome 158.0.8127.36 ortak ve atanmış veritabanlarında geçti. Altı tarayıcı ve veri konumu eşleşmesinde düzenleyici kaydı ile toplam 12 katılımcı yanıtı doğrulandı. Edge kanıtı GitHub koşusunda üretilir.
- GitHub doğrulaması: Chrome 158.0.8127.88, Edge 158.0.4370.45, Playwright Firefox 159.0 ve WebKit 27.2 ortak ve atanmış veritabanlarında geçti. Sekiz eşleşmenin tamamında düzenleyici açıldı ve toplam 16 katılımcı yanıtı kaydedildi. [GitHub kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/48568574796/artifacts/16417598098)

### P7-T16gk — Paketlenmiş yönetim ve katılımcı erişilebilirliğini doğrula

- [x] Durum
- Bağımlılık: P7-T16gf, P1-T22i, P2-T08ad
- Referans: `00 §6`, ADR 1282 ve ADR 1283
- Dosyalar: `apps/admin/test/e2e/{company-editor,packaged-accessibility}.e2e.ts`, `apps/admin/package.json`, `pnpm-lock.yaml`, `.github/workflows/ci.yml`
- Kabul kriterleri: HTTPS üzerindeki altı ürün durumunda 1.440 ve 390 pikselde axe ihlali yoktur. Katılımcı doğrulama diyaloğu klavyeyle açılır ve Escape ile kapanınca odak açıcıya döner. Sonuç GitHub CI raporuna kaydedilir.
- Doğrulama: Yerel ve [GitHub CI raporunda](https://github.com/ersinkoc/WrongForm/actions/runs/48571166323/artifacts/16417299291) altı durum, iki genişlik ve iki veritabanı düzeniyle 24 Chromium kontrolü ihlalsiz geçti. GitHub koşusunda Chromium 159.0.8154.6 ve axe 4.14.1 kullanıldı. 390 pikselde Tab ve Shift+Tab diyaloğun içinde dolaştı ve Escape iki veritabanı düzeninde de odağı açıcıya döndürdü.

### P7-T16gl — Paketlenmiş akışları iki Chrome ana sürümünde doğrula

- [x] Durum
- Bağımlılık: P7-T16gj
- Referans: `00 §6`, ADR 1282, ADR 1285
- Dosyalar: `tooling/browser-tests/install-chrome-pair.sh`, `apps/admin/test/e2e/company-browser-matrix.e2e.ts`, `.github/workflows/ci.yml`
- Kabul kriterleri: Kararlı Chrome ana sürümü ve bir önceki ana sürüm HTTPS üzerinden kuruluş girişi, eklenti alanı ekleme, taslağı yeniden açma ve Türkçe form gönderimini iki veritabanı düzeninde tamamlar. GitHub CI raporu sürümleri ve sekiz kalıcı yanıtı doğrular.
- Doğrulama: Üretim imajında yerel Chrome for Testing 160.0.8195.19 ve 159.0.8154.59 ile dört eşleşme geçti. [GitHub raporu](https://github.com/ersinkoc/WrongForm/actions/runs/48580105297/artifacts/16421724060) koşucu kataloğundaki 159.0.8154.59 ve 158.0.8127.107 için iki veritabanı düzeninde sekiz kalıcı yanıtı doğruladı.

### P7-T16gm — Paketlenmiş akışları iki Edge ana sürümünde doğrula

- [x] Durum
- Bağımlılık: P7-T16gj
- Referans: `00 §6`, ADR 1282, ADR 1286
- Dosyalar: `tooling/browser-tests/install-edge-pair.sh`, `apps/admin/test/e2e/company-browser-matrix.e2e.ts`, `.github/workflows/ci.yml`
- Kabul kriterleri: Resmî Linux Edge paketlerinin boyutu ve SHA-256 özeti katalogla eşleşir. Son iki kararlı ana sürüm HTTPS üzerinden kuruluş girişi, eklenti alanı ekleme, taslağı yeniden açma ve Türkçe form gönderimini iki veritabanı düzeninde tamamlar. GitHub CI raporu sürümleri ve sekiz kalıcı yanıtı doğrular.
- Doğrulama: Paket boyutu ve SHA-256 kontrollerinden geçen Edge 158.0.4370.61 ve 157.0.4341.60 ile yerelde ve [GitHub raporunda](https://github.com/ersinkoc/WrongForm/actions/runs/48580105297/artifacts/16421724060) dört eşleşme ve sekiz kalıcı yanıt doğrulandı. Aynı GitHub işinde daha sonra Playwright Firefox ortak deneme hesabının giriş kotasına ulaştı. Birleşik matris bağımsız kurulumlarda en fazla dört tarayıcı çalıştırır.

### P7-T16gn — Mozilla Firefox sürümleriyle paketlenmiş akışları doğrula

- [x] Durum
- Bağımlılık: P7-T16gj
- Referans: `00 §6`, ADR 1282, ADR 1288
- Dosyalar: `tooling/browser-tests/install-firefox-pair.sh`, `apps/admin/test/e2e/{company-native-firefox.e2e,native-webdriver,company-browser-matrix.e2e,company-form.e2e}.ts`, `.github/workflows/ci.yml`
- Kabul kriterleri: Mozilla arşivlerinden doğrulanan iki ardışık kararlı Firefox sürümü, iki veritabanı düzeninde kuruluş girişini ve yeniden açılan taslak kaydını tamamlar. Türkçe form masaüstünde ve 390 pikselde e-posta doğrulaması, PDF yükleme ve gönderimi tamamlar. Dar görünümde e-posta bağlantısından taslağa devam edilir. GitHub raporu dört eşleşmede sekiz kalıcı yanıtı doğrular.
- Doğrulama: Firefox 162.0 ve 161.0.1 üretim imajında, yerelde ve [GitHub raporunda](https://github.com/ersinkoc/WrongForm/actions/runs/48587675267/artifacts/16426847482) dört eşleşmede PostgreSQL’de sekiz kalıcı yanıtı doğruladı. İki bağımsız kurulumda çalışan [GitHub Playwright matrisi](https://github.com/ersinkoc/WrongForm/actions/runs/48587675267/artifacts/16427086567) 12 eşleşmede 24 kalıcı yanıtı doğruladı.

### P7-T16go — macOS koşucusunda yerel Safari ile ürün akışını doğrula

- [x] Durum
- Bağımlılık: P7-T16gj
- Referans: `00 §6`, ADR 1282, ADR 1289
- Dosyalar: `.github/workflows/ci.yml`, `tooling/browser-tests/run-native-safari.sh`, `tooling/wrongform-cli/test/native-browser-installation.ts`, `apps/admin/test/e2e/{company-native-safari.e2e,company-native-journeys,native-webdriver}.ts`
- Kabul kriterleri: macOS ARM64 koşucusundaki SafariDriver gerçek kuruluş girişini ve kayıttan sonra tekrar açılan düzenleyici alanını doğrular. Yayımlanmış Türkçe form e-posta doğrulaması ve PDF yüklemesiyle tamamlanır, yanıt PostgreSQL’de okunur. Rapor gerçek Safari ve macOS sürümünü, koşucu mimarisini ve dosya seçme yöntemini kaydeder. Ana dal CI’ı iki yerel akışı da doğrular. Sürüm adayı denetimi aynı commit ve CI koşusuna bağlı ARM64 ve Intel raporlarında ardışık iki Safari ana sürümünü arar (ADR 1465).
- GitHub kanıtı: Safari 27.2, macOS 26.7.2 ve ARM64 üzerinde kuruluş girişi, kaydedilen düzenleyici etiketi, e-posta doğrulaması, PDF yüklemesi, açık rıza ve PostgreSQL’de bir kalıcı yanıt doğrulandı. PDF, formun sürükle-bırak alanından yüklendi. Intel raporuyla Safari 26 ve 27 ana sürümleri doğrulandı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/48605898491/job/149364615676) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/48605898491/artifacts/16433672314)
- Tekrar koşusu: Karakter karakter giriş ve değer doğrulamasından sonra Safari 27.2 ve 26.6 aynı CI koşusunda birer kalıcı yanıt verdi. [GitHub kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/48618086423)
- Giriş dayanıklılığı: WebDriver'ın okuduğu değer beklenen metinle eşleşmezse ilgili alan bulunup temizlenir ve karakter girişi bir kez tekrarlanır. Dört test ilk denemede başarıyı, tek tekrarla toparlanmayı, ikinci eşleşmezliği ve WebDriver komut hatasını doğrular. [ADR 1304](../../adr/1304-retry-incomplete-native-browser-input.md)
- `a149896f` üzerindeki ana dal CI koşusunda paketli kurulumun ARM64 masaüstü yolu geçti: Safari 27.2 ve macOS 26.7.3 üzerinde kuruluş girişi, e-posta doğrulaması, PDF yüklemesi ve PostgreSQL'de bir kalıcı yanıt doğrulandı; PDF tarayıcıdan bırakıldı. `79eb86b0` koşusunda aynı yol yeniden geçti. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50755946596/job/156623501216) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50755946596/artifacts/17419570164)
- `4b3bbeb4` üzerindeki ana dal CI koşusunda paketli kurulumun ARM64 masaüstü yolu yeniden geçti: Safari 27.2 ve macOS 26.7.3 üzerinde kuruluş girişi, e-posta doğrulaması, tarayıcıdan PDF bırakma ve PostgreSQL'de bir kalıcı yanıt doğrulandı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50938070909/job/157246896608) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50938070909/artifacts/17496676835)
- `0d459495` üzerindeki ana dal CI koşusunda paketli kurulumun ARM64 masaüstü yolu aday commit üzerinde yeniden geçti: Safari 27.2 ve macOS 26.7.3 üzerinde kuruluş girişi, e-posta doğrulaması, tarayıcıdan PDF bırakma ve PostgreSQL'de bir kalıcı yanıt doğrulandı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50947346077/job/157277985767) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50947346077/artifacts/17500726557)

### P7-T16gp — Önceki yerel Safari sürümünü Intel koşucusunda doğrula

- [x] Durum
- Bağımlılık: P7-T16gj
- Referans: `00 §6`, ADR 1282, ADR 1289 ve ADR 1302
- Dosyalar: `.github/workflows/ci.yml`, `tooling/browser-tests/install-native-safari-intel.sh`, `apps/admin/test/e2e/company-native-safari.e2e.ts`
- Kabul kriterleri: macOS Intel koşucusu SHA-256 doğrulanmış PostgreSQL 19, Caddy ve Mailpit paketlerini kullanır. Aynı SafariDriver akışı bir kalıcı yanıtı doğrular. iOS Safari 16+ için bağımsız kanıt gerekir.
- GitHub kanıtı: Safari 26.6, macOS 15.7.9 ve x64 üzerinde kuruluş girişi, yeniden yükleme sonrası düzenleyici kaydı, e-posta doğrulaması ve PDF yüklemesi geçti. Sürükle-bırak alanından gönderilen PDF'li formun bir kalıcı yanıtı PostgreSQL’de doğrulandı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/48605898491/job/149364615474) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/48605898491/artifacts/16434660544)
- Koşucu güncellemesi: macOS 15 Intel imajı Safari 27.2 verdiğinde ardışık sürüm kontrolü durdu. `macos-26-intel` provasında SafariDriver oturum açarken zaman aşımına uğradı. Çalışan Intel akışı macOS 15'e döndü. Sürüm denetimi gerçek tarayıcı raporlarını ve mimarileri günlüğe yazar. Güncel koşularda Safari 26 kapsamı açık. [ADR 1302](../../adr/1302-use-the-intel-safari-26-image.md)
- Dağıtım, ayrı veritabanı ve OpenAPI yetki kanıtı geçti. ARM64 ve Intel akışları birer kalıcı yanıt verdi. Her iki rapor Safari 27.2 gösterdiği için genel CI, ardışık Safari sürümü denetiminde kaldı. [GitHub kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/49774362317)
- `ced4765c` koşusunda iki mimaride de Safari 27.2 birer yanıt kaydetti. ZAP raporunda orta ve yüksek bulgu yok ve yayımlanmış 445 OpenAPI işleminin tamamında yetki kanıtı var. CI yalnız ardışık Safari ana sürümleri adımında kaldı. [GitHub kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/49815936399/job/153501384898)
- `f02effd6` koşusunda 19 iş geçti. ARM64 ve Intel raporlarında Safari 27.2 birer yanıt kaydetti. Birleşik kontrol ardışık Safari ana sürümleri adımında durdu. Güncel uygulamanın gerçek Safari 26 doğrulaması için kullanılabilir bir koşucu bekleniyor. [GitHub kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/49947804223/job/153962444193)
- Apple'ın Sequoia için Safari 26.6.1 dağıtımı, hedef birimdeki etkin ve bekleyen WebKit çerçevelerinin sürümlerini denetler. Aynı veya daha yeni WebKit bulunduğunda hedef birim denetimi kurulum hatası verir. [Apple dağıtım tanımı](https://swdist.apple.com/content/downloads/12/20/140-79446-A_WLCAU1QGJT/4052afep8j2bk88w59sl238x1rartjy93h/140-79446.English.dist)
- `a149896f` üzerindeki Intel koşusunda macOS 15 imajı Safari 27.2 ve macOS 15.8.3 verdi; paketli form akışı tarayıcıdan PDF bırakma ve bir kalıcı yanıtla geçti. ARM64 ve Intel raporları bu nedenle aynı ana sürümü gösterir ve sürüm adayı denetimi Safari 26 kapsamını açık bırakır. GitHub'ın dört macOS imajı da (macos-15, macos-15-arm64, macos-26, macos-26-arm64) Safari 27.2 taşıdığı için ardışık iki ana sürümün koşucu çifti artık sunulmuyor. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50755946596)
- `4b3bbeb4` üzerindeki Intel koşusunda macOS 15 imajı yine Safari 27.2 ve macOS 15.8.3 verdi; paketli form akışı tarayıcıdan PDF bırakma ve bir kalıcı yanıtla geçti. Aynı CI koşusunun ARM64 raporu da Safari 27.2 verdiği için iki mimari aynı ana sürümü gösteriyor ve sürüm adayı denetiminin Safari 26 kapsamı açık kalıyor. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50938070909/job/157246896522) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50938070909/artifacts/17495634235)
- `0d459495` üzerindeki Intel koşusunda macOS 15 imajı yine Safari 27.2 ve macOS 15.8.3 verdi; paketli form akışı tarayıcıdan PDF bırakma ve bir kalıcı yanıtla geçti. Aynı CI koşusunun ARM64 raporu da Safari 27.2 verdiği için iki mimari aynı ana sürümü gösteriyor ve sürüm adayı denetiminin Safari 26 kapsamı açık kalıyor. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50947346077/job/157277985844) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50947346077/artifacts/17501431793)

### P7-T16gpa — Intel Safari oturumunu bağımsız doğrula

- [x] Durum
- Bağımlılık: P7-T16gp
- Referans: `00 §6`, ADR 1289, ADR 1302, ADR 1305
- Dosyalar: `.github/workflows/native-safari-startup.yml`
- Kabul kriterleri: Elle başlatılan prova, iki ayrı `macos-26-intel` koşucusunda SafariDriver'ın varsayılan başlangıcını ve Safari'nin `about:blank` ile önceden açılmasını karşılaştırır. Her koşu sürücü ve işletim sistemi sürümünü kaydeder. Başarılı oturum gerçek tarayıcı sürümünü kaydeder ve kapatılır. Oturum hatası ilgili koşuyu başarısız kılar. İki ana sürümün ürün akışı ile doğrulanması ayrı çıkış koşulu olarak kalır.
- GitHub kanıtı: İki koşucu da macOS 26.7.3 ve SafariDriver 27.2 bildirdi. Varsayılan başlangıç ve Safari'yi önceden açma, uygulama kurulmadan önce aynı oturum zaman aşımıyla durdu. 26.6 kapsamı açık. [Prova](https://github.com/ersinkoc/WrongForm/actions/runs/49086935928) · [Koşucu imajı](https://github.com/actions/runner-images/releases/tag/macos-26%2F20261208.0923)

### P7-T16gpb — Masaüstü Safari karakter hatasında alanı bir kez yeniden yaz

- [x] Durum
- Bağımlılık: P7-T16go, P7-T16gp
- Referans: `00 §6`, ADR 1304, ADR 1341
- Dosyalar: `apps/admin/test/e2e/native-webdriver{.ts,.test.ts}`
- Kabul kriterleri: Yalnız masaüstü Safari'nin ilk karakter girişindeki `unknown error` ve `Invalid character: '\0'` yanıtı toparlanmayı başlatır. Alan tekrar bulunup temizlenir, bütün metin bir yerel komutla gönderilir ve alanın tam değeri doğrulanır. İkinci deneme başarısızsa prova durur. iOS, Firefox, temizleme ve taşıma hataları bu yolu kullanmaz.
- Yerel doğrulama: Düzeltmeden önce üç toparlanma senaryosu başarısızdı. Düzeltmeden sonra 55 WebDriver ve başlatıcı testi geçti. Tam değer, ikinci komut hatası, eksik değer, başka sürücü cevabı, yanıtsız istek ve iPhone ayrımı denetlendi.
- GitHub doğrulaması: Yeni giriş yolu eklendikten sonra Safari 27.2 akışı Intel ve ARM64 üzerinde tamamlandı. Her iki koşu PDF yüklemesini ve bir kalıcı yanıtı doğruladı. [Intel raporu](https://github.com/ersinkoc/WrongForm/actions/runs/49908634070/artifacts/17052886077) · [ARM64 raporu](https://github.com/ersinkoc/WrongForm/actions/runs/49908634070/artifacts/17051242798)

### P7-T16gpc — Masaüstü Safari kuruluş girişinde boş alanı yeniden temizleme

- [x] Durum
- Bağımlılık: P7-T16gpb
- Referans: `00 §6`, ADR 1304, ADR 1341, ADR 1442
- Dosyalar: `apps/admin/test/e2e/{company-native-journeys,native-webdriver,native-webdriver.test}.ts`
- Kabul kriterleri: Masaüstü Safari kuruluş girişinde ilk yazma denemesinden önce e-posta veya parola alanının boş olduğu tarayıcıdan doğrulanırsa yerel temizleme komutu atlanır. Dolu alan ve sonraki deneme yerel komutla temizlenir. Tam değer, oturum ve taslak kaydı denetlenir. Diğer tarayıcı ve taşıma hatalarının davranışı korunur.
- Yerel doğrulama: Düzeltmeden önce zaman aşımı benzetimi ve Safari boş/dolu alan senaryoları başarısızdı. Düzeltmeden sonra 74 WebDriver testi ve `pnpm verify` geçti. Gerçek Safari koşusu GitHub'da ayrıca izlenir.

### P7-T16gpd — Masaüstü Safari alan aramasında sürücü yanıt vermezse bir kez tekrarla

- [x] Durum
- Bağımlılık: P7-T16go, P7-T16gpb
- Referans: `00 §6`, ADR 1304, ADR 1341
- Dosyalar: `apps/admin/test/e2e/native-webdriver{.ts,.test.ts}`
- Kabul kriterleri: Yalnız masaüstü Safari'de sürücü alan aramasına yanıt vermediğinde arama bir kez tekrarlanır ve toparlanma günlüğe yazılır. İkinci yanıtsızlık durumu durdurur. iOS ve Firefox alan araması yanıtsızlıkta durdurulmaya devam eder.
- Yerel doğrulama: Düzeltmeden önce sürücünün yanıt vermediği alan araması provası durduruyordu. Düzeltmeden sonra 97 WebDriver testi geçti; toparlanma, ikinci yanıtsızlık ve iOS ile Firefox ayrımı denetlendi.

### P7-T16gpe — iPhone provasında sürücü bağlanamazsa yeni aygıtla bir kez tekrarla

- [x] Durum
- Bağımlılık: P7-T16gr
- Referans: `00 §6`, ADR 1304, ADR 1341
- Dosyalar: `.github/workflows/native-ios-safari.yml`, `tooling/browser-tests/ios-session-retryable{.sh,.test.ts}`, `tooling/browser-tests/run-native-ios-journey{.sh,.test.ts}`
- Kabul kriterleri: iPhone provasında sürücü uzak Safari'nin RWIApplication sürecini beklerken zaman aşımına uğrarsa ve sürücü Safari'yi hiç açmadıysa, prova yeni bir Simulator aygıtında bir kez daha denenir. Sürücü Safari'yi açtıktan sonra oluşan hatalar ile form hataları yeniden denenmez. İkinci deneme de bağlanamazsa koşu başarısız biter. İki denemenin günlükleri ve tanılama dosyaları ayrı korunur.
- Yerel doğrulama: Tekrar kararı ve tekrar akışı ayrı betiklerle sınandı; sürücünün bağlanmadan kaldığı günlük yeniden denemeye girer, Safari açıldıktan sonraki hatalar ve form hataları girmez. Yeniden deneme ikinci kez bağlanamazsa durur ve iki denemenin günlükleri ile tanılama dosyaları ayrı kalır. On betik testi geçti ve iş akışı `actionlint` ile temiz. Gerçek Safari koşusu GitHub'da ayrıca izlenir.
- `18a86232` üzerindeki ARM64 koşusunda sürücü uzak Safari'ye bağlanamadı; toparlama kararı yeni bir Simulator aygıtında ikinci denemeyi başlattı ve ikinci deneme bağlantıyı kurup form provasını tamamladı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50921333132/job/157190548949)

### P7-T16gq — Safari 16'da imza ve çizim tarama beklemesini sürdür

- [x] Durum
- Bağımlılık: P3-T06c1
- Referans: `00 §6`, `06`, ADR 0358, ADR 1290
- Dosyalar: `apps/runtime/src/respondent-uploads{.ts,.test.ts}`
- Kabul kriterleri: `AbortSignal.any()` bulunmadığında bekleyen tarama aynı yetkili kaynaktan okunur. Kullanıcı iptali ve 45 saniyelik süre dolumu ağ isteğini durdurur. Temiz tarama dosya referansını verir.
- Doğrulama: Eski kod, birleşik sinyal API'si devre dışı bırakıldığında tarama beklemesinde hata verdi. Düzeltmeden sonra sekiz yükleme testi ve genel doğrulamada 3.026 test geçti. Gerçek iOS Safari koşusu ayrıca izlenir.

### P7-T16gr — iOS Safari 16.0 katılımcı akışını doğrula

- [x] Durum
- Bağımlılık: P7-T16gj, P7-T16gq, P7-T16gra, P7-T16gre, P7-T16grf
- Referans: `00 §6`, ADR 1282, ADR 1291, ADR 1294, ADR 1296, ADR 1297
- Dosyalar: `.github/workflows/native-ios-safari.yml`, `tooling/browser-tests/run-native-{ios-safari,safari}.sh`, `apps/admin/test/e2e/{company-editor.e2e,company-native-safari.e2e,native-webdriver}.ts`
- Kabul kriterleri: SafariDriver iPhone simülatöründeki gerçek iOS 16.0 Safari oturumuna bağlanır. Yayımlanmış form mobil genişlikte taşmadan görünür. E-posta doğrulaması, PDF yüklemesi, açık rıza ve gönderimden sonra bir kalıcı yanıt doğrulanır.
- İlk GitHub koşusu iOS 16.0 (20A360) çalışma ortamını kurup iPhone'u açtı. SafariDriver, simülatördeki Safari oturumu başlamadan önce bağlantı zaman aşımı bildirdi. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/48607917285/job/149371924108)
- İkinci ARM64 koşusunda MobileSafari süreci başlatıldı ve SafariDriver 27.2 aynı mobil bağlantı zaman aşımını verdi. Intel SafariDriver 26.6 koşusu ile karşılaştırma yapılır. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/48612552607/job/149388556323)
- Intel koşusunda iOS 16.0 simülatörü ve MobileSafari açıldı. Örnek formu yayımlamak için açılan masaüstü Safari oturumu zaman aşımına uğradı. Mobil koşu için örnek formu yayımlama işi Chromium kurulum provasına taşındı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/48615430999/job/149398889139)
- Chromium ile örnek form hazırlandı. Intel SafariDriver, iPhone'daki MobileSafari süreci açıkken uzaktaki oturuma bağlanamadı. Oturum kurulmadan verilen hata için SafariDriver tanısı CI çıktısına eklenir. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/48620613935/job/149417542674) · [ADR 1294](../../adr/1294-capture-ios-safaridriver-session-diagnostics.md)
- Bir sonraki provada Chromium giriş modülünü yüklerken beş saniyelik görünürlük denetimi doldu. Doğrulamalar mevcut yirmi saniyelik tarayıcı işlem sınırını kullanır. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/48625866418/job/149436309333) · [ADR 1296](../../adr/1296-wait-for-lazy-login-on-native-browser-runners.md)
- Yerel Chromium provası giriş modülünü 7,5 saniye geciktirdi. Önceki denetim giriş alanını beklerken doldu. Yeni denetim kuruluş girişi, düzenleyici ve örnek form yayımını geçti.
- SafariDriver gerçek iOS 16.0 oturumu açtı. Yayımlanmış formun ilk alanı görünmedi. Yerel üretim grafiği provasındaki import map eksikliği aynı açılış adımını durdurdu. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/48630634557/job/149453307293)
- ADR 1297 yükleyicisini içeren `320af35c` koşusunda simülatörün veri geçişi başarısız oldu. İş tarayıcı oturumu açılmadan iptal edildi. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49241209199) · [Yeniden deneme](https://github.com/ersinkoc/WrongForm/actions/runs/49252869299)
- İkinci koşu da `MCCleanup.migrator` adımında veri geçişi hatası verdi ve iş SafariDriver oturumu açılmadan zaman sınırına ulaştı.
- Sonraki koşuda simülatör açıldı ve MobileSafari başlatıldı. SafariDriver, `RWIApplication` görünmeden bağlantı zaman aşımına uğradı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49554381955)
- Simulator uygulaması açılışı tamamladı ve önceki 405 hatası tekrarlanmadı. MobileSafari süreç kimliği verdi. SafariDriver oturumu yine `RWIApplication` beklerken durdu. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49786799911)
- Loopback sayfası açma isteğinden sonra SafariDriver gerçek iOS 16.0 oturumu kurdu. Yayımlanmış formun ilk alanı görünmedi. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49804556662/job/153445115324)
- GitHub doğrulaması: `f40a662b` üzerindeki ikinci Intel koşusunda SafariDriver, Safari 16.0 oturumunu açtı. 390 piksel genişlikte yatay taşma denetimi, e-posta doğrulaması, PDF yüklemesi, açık rıza ve gönderim tamamlandı. PostgreSQL'de bir yanıt doğrulandı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49908634095/job/153835805037) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/49908634095/artifacts/17057260910)
- `7420d581` üzerindeki iki iOS 16.0 koşusu, 390 piksel görünümde PDF'li formu tamamlayıp birer kalıcı yanıt doğruladı. [Doğrudan açılış raporu](https://github.com/ersinkoc/WrongForm/actions/runs/49995647055/artifacts/17090241174) · [Pencereyle açılış raporu](https://github.com/ersinkoc/WrongForm/actions/runs/49995637507/artifacts/17090585455)
- `a149896f` ve `79eb86b0` üzerindeki iki ana dal Intel koşusunda gerçek iOS 16.0 Safari oturumu 390 piksel görünümde açıldı. Yayımlanmış form e-posta doğrulaması ve tarayıcıdan bırakılan PDF ile tamamlandı ve bir kalıcı yanıt doğrulandı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50755946547/job/156623500041) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50755946547/artifacts/17419861990) · [Tekrar koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50709886251/job/156477749046) · [Tekrar raporu](https://github.com/ersinkoc/WrongForm/actions/runs/50709886251/artifacts/17400272792)
- `7503a0ce` üzerindeki ana dal Intel koşusunda oturum açıldı ve form alanına kadar ilerledi; SafariDriver temizleme komutunu yanıtlamadığı için istemci zaman aşımıyla durdu. `003b3441` düzeltmesi eksik yanıt durumunda yerel seçimle devam ediyor; düzeltmeli koşu sırada. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50897950487/job/157110748096)
- `003b3441` üzerindeki ana dal Intel koşusu temizleme komutunun yanıtsız kaldığı durumda düzeltmeyle devam etti: gerçek iOS 16.0 Safari oturumu açıldı, 390 piksel görünümde form dolduruldu, tarayıcıdan bırakılan PDF yüklendi ve bir kalıcı yanıt doğrulandı. Mobil Safari tabanı güncel uygulamada yeniden kanıtlandı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50906163580/job/157138796516) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50906163580/artifacts/17484986250)
- `f9e0eeaf` üzerindeki ana dal Intel koşusu iOS 16.0 çalışma ortamı indirilirken ağ bağlantısı koptu (`NSURLErrorDomain` kodu -1005); form provası başlamadan durdu. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50930528473/job/157221473903)
- `4b3bbeb4` üzerindeki Intel koşusunda sertifika kuruldu, sağlık sayfası açıldı ve gerçek iOS 16.0 Safari oturumu ilk denemede kuruldu: form 390 piksel görünümde dolduruldu, tarayıcıdan bırakılan PDF yüklendi ve bir kalıcı yanıt doğrulandı. Mobil Safari tabanı güncel adayda yeniden kanıtlandı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50939572803/job/157252017212) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50939572803/artifacts/17499656463)

### P7-T16grg — Başarısız iOS oturumunun simülatör durumunu sakla

- [x] Durum
- Bağımlılık: P7-T16grf
- Referans: `00 §6`, ADR 1294, ADR 1314
- Dosyalar: iOS simülatör betiği, açılış testi ve GitHub iş akışı
- Kabul kriterleri: Yalnız oturum kurulmadan SafariDriver bağlantısı başarısız olduğunda koşunun kendi simülatöründen ekran görüntüsü ve Safari ile Web Inspector süreç kayıtları alınır. Kayıtlar aygıt kapatılmadan üretilir ve normal sürücü tanılarıyla birlikte yedi gün saklanır. Tanı komutu hataları özgün test çıkış kodunu değiştirmez.
- Doğrulama: GitHub ekran görüntüsünde Safari ana sayfası açık. MobileSafari ve Web Inspector süreçlerinin ikisi de çalışıyordu. SafariDriver, form adresine gidilmeden önce uzak tarayıcı bağlantısında zaman aşımına uğradı. Beş yerel senaryo, form açıldıktan sonraki hatada tanı alınmadığını ve ekran görüntüsü komutunun hatasında özgün çıkış kodunun korunduğunu doğruladı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49794337314) · [Tanı dosyaları](https://github.com/ersinkoc/WrongForm/actions/runs/49794337314/artifacts/16999828545)

### P7-T16grh — SafariDriver öncesi simülatörde yerel web sayfasını aç

- [x] Durum
- Bağımlılık: P7-T16grg
- Referans: `00 §6`, ADR 1282, ADR 1315, ADR 1354
- Dosyalar: `tooling/browser-tests/run-native-safari.sh`, `.github/workflows/native-ios-safari.yml`
- Kabul kriterleri: macOS 15 üzerindeki iOS provası, SafariDriver başlamadan önce seçili simülatörde aynı koşunun hazır `/healthz` sayfasını açar. SafariDriver bağlantısının ve HTTPS katılımcı akışının sonucu gerçek iOS 16.0 koşusunda kaydedilir.
- Doğrulama: GitHub günlüğü seçili simülatöre açma isteğini ve kurulan gerçek iOS 16.0 Safari oturumunu kaydetti. Katılımcı testi `Ad ve soyad` alanını beklerken durdu. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49804556662/job/153445115324)
- Bir sonraki tanıda MobileSafari ekranında `/healthz` yanıtı görüntülendi ve Web Inspector süreci çalışıyordu. SafariDriver, `RWIApplication` kaydını beklerken zaman aşımına uğradı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49818049853/job/153492567648) · [Tanı dosyaları](https://github.com/ersinkoc/WrongForm/actions/runs/49818049853/artifacts/17012945801)

### P7-T16gri — iOS form açılışını Safari oturumu içinden kaydet

- [x] Durum
- Bağımlılık: P7-T16grh
- Referans: `00 §6`, ADR 1297, ADR 1318
- Dosyalar: iOS GitHub iş akışı ve yerel tarayıcı uçtan uca provası
- Kabul kriterleri: Yalnız iPhone kabul provasının ilk gezinme veya alan hatasında, aynı Safari oturumundan ekran görüntüsü ve sınırlı yükleme özeti alınır. Tanı hatası özgün sonucu değiştirmez. CI dosyaları ayrı çıktı olarak yedi gün saklar.
- Doğrulama: GitHub koşusunda gerçek iOS 16.0 Safari oturumu kuruldu ve ilk alan bulunamadı. Tanı adımı aynı oturumdan iki dosya yükledi. Ekran görüntüsü boş sayfayı, JSON ise beklenen form adresine ulaşılmadığını ve katılımcı kaynaklarının yüklenmediğini gösterdi. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49812153335/job/153471759533) · [Tanı dosyaları](https://github.com/ersinkoc/WrongForm/actions/runs/49812153335/artifacts/17008827279)

### P7-T16grj — StrKit alan modülünü Safari 16.0 ile uyumlu yükle

- [x] Durum
- Bağımlılık: P7-T16grh, P7-T16gra
- Referans: `00 §6`, ADR 1297, ADR 1298, ADR 1319
- Dosyalar: StrKit paket yaması ve çalışma alanı kilidi
- Kabul kriterleri: Mevcut `sentenceCase` sözcük ayırma sonuçları ESM ve CommonJS dağıtımlarında korunur. WebKit 16.0 provası yayımlanmış formun alan modülünü ayrıştırır ve ilk alanı açar. Gerçek iOS Safari katılımcı kabulü P7-T16gr altında izlenir.
- Doğrulama: Yamadan önce Playwright 1.27 WebKit 16.0, paketli alan modülünü düzenli ifade hatasıyla reddetti. Yama sonrası 4.681 örnekte ESM ve CommonJS sonuçları önceki sürümle eşleşti. Sabit kilit dosyasından oluşturulan imajda WebKit 16.0, 390 pikselde formu açtı, e-postayı doğruladı, PDF yükledi, açık rıza ve gönderimi geçti. Taze PostgreSQL kurulumunda bir yanıt kaydedildi.
- İlk yamalı iPhone koşusu `Data Migration Failed` bildirdi ve Safari başlamadan durdu. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49815965712/job/153485251282)

### P7-T16grk — Paket girdisi değişikliklerinde iPhone provasını başlat

- [x] Durum
- Bağımlılık: P7-T16grj
- Referans: `00 §6`, ADR 1297, ADR 1319, ADR 1320
- Dosyalar: `.github/workflows/native-ios-safari.yml`
- Kabul kriterleri: Ana dala gönderilen kök paket tanımı, bağımlılık kilidi, çalışma alanı ayarı veya paket yaması iOS 16.0 provasını otomatik başlatır. Mevcut prova dosyası tetikleyicileri ve elle başlatma korunur. Yalnız dokümantasyon değişikliği iPhone işini başlatmaz.
- Doğrulama: `actionlint` geçti. StrKit düzeltmesinin gerçek değişiklik listesiyle eski ve yeni yol filtreleri karşılaştırıldı. Yeni filtre üç paket girdisini eşleştirdi. Prova betiği eşleşmeye devam etti ve tek başına faz belgesi eşleşmedi.

### P7-T16grl — iPhone provasının yerel HTTPS sertifikasını doğrula

- [x] Durum
- Bağımlılık: P7-T16gri, P7-T16grk
- Referans: `00 §6`, ADR 1282, ADR 1315, ADR 1318, ADR 1321
- Dosyalar: `tooling/browser-tests/run-native-safari{.sh,.test.ts}`, `apps/admin/test/e2e/native-webdriver.ts`
- Kabul kriterleri: Yalnız koşunun iPhone simülatörü, aynı koşuda üretilen ve IPv4 döngü adresiyle eşleşen HTTPS sertifikasına güvenir. Güven kurulamazsa SafariDriver başlamadan prova hata verir. iOS Safari oturumu normal sertifika doğrulamasını kullanır. Formun tamamlanması P7-T16gr altında doğrulanır.
- Yerel doğrulama: Betik testleri üretilen sertifikayı, seçili aygıt kimliğini ve komut sırasını denetledi. Güven deposu komutu hata verdiğinde gezinme başlamadı. WebDriver testleri iOS oturumunun sertifika doğrulaması istediğini doğruladı.
- İlk koşuda simülatör açıldı. Yerel Caddy UDP bağlantı noktası çakışmasıyla sertifika simülatöre kurulmadan durdu. Başlatıcının düzeltmesi P7-T16grn altında izlenir. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49819743654/job/153498561313)
- Caddy düzeltmesiyle HTTPS hazır oldu ve sertifika gerçek iOS 16.0 simülatörüne kuruldu. `simctl openurl` zaman aşımı, SafariDriver oturumundan önce oluştu. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49823537675/job/153512202168)
- Sonraki koşuda sertifika kuruldu ve gerçek iOS 16.0 Safari oturumu HTTPS formunu açıp iletişim alanlarını doldurdu. Prova e-posta doğrulama penceresinde durdu. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49827217716/job/153525309376)

### P7-T16grm — iOS veri geçişi hatasından yeni simülatörle toparlan

- [x] Durum
- Bağımlılık: P7-T16gre, P7-T16grf
- Referans: `00 §6`, ADR 1312, ADR 1313, ADR 1322, ADR 1325
- Dosyalar: `tooling/browser-tests/run-native-ios-safari{.sh,.test.ts}`
- Kabul kriterleri: Yalnız `bootstatus` sıfır dönüp terminal veri geçişi hatası bildirdiğinde koşu kendi ilk aygıtını kaldırır ve aynı iOS sürümüyle ikinci bir geçici aygıt açar. İlk aygıtı Simulator uygulaması, ikinci aygıtı `simctl boot` başlatır. Safari yalnız başarılı aygıtta başlar. İkinci veri geçişi hatası, diğer açılış hataları ve tarayıcı hataları koşuyu başarısız bırakır. Her iki denemenin açılış kayıtları görünür.
- Yerel doğrulama: Sekiz betik senaryosu ilk açılışı, ikinci aygıtta toparlanmayı, iki geçiş hatasını, açılış komutlarının hata kodlarını ve Safari oturumu ile form hatalarının sonucunu doğruladı.
- GitHub'da ilk geçiş hatası ikinci bir aygıt oluşturdu. İkinci Simulator uygulaması örneği `Booted` durumuna ulaşamadı. ADR 1325 ikinci aygıtın doğrudan başlatılmasını tanımlar. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49821472579/job/153504729725)
- Doğrudan başlatılan ikinci aygıt veri geçişinden geçti, HTTPS sertifikasını aldı ve başlangıç sayfasını açtı. SafariDriver, uzaktaki tarayıcı oturumunu oluşturamadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49833694602/job/153548241064)

### P7-T16grn — Yerel tarayıcı provasının HTTPS bağlantısını TCP üzerinden aç

- [x] Durum
- Bağımlılık: P7-T16go, P7-T16grk
- Referans: `00 §6`, ADR 1282, ADR 1321, ADR 1323
- Dosyalar: `tooling/browser-tests/run-native-safari{.sh,.test.ts}`
- Kabul kriterleri: Provanın Caddy dinleyicisi HTTPS üzerinde HTTP/1.1 ve HTTP/2 sunar. Aynı numaradaki UDP portu dolu olduğunda HTTPS hazır olur. Safari, iPhone ve Firefox senaryoları mevcut yerel HTTPS adresini ve test sertifikasını kullanır.
- Doğrulama: Caddy 2.11.9 ile aynı UDP portu tutulduğunda önceki yapılandırma açılmadı. Yeni yapılandırma sertifikası doğrulanan HTTP/1.1 ve HTTP/2 hazır olma isteklerine 200 verdi. Yerel tarayıcı başlatıcı testleri geçti.

### P7-T16gro — iPhone başlangıç sayfasının açılmasını bir kez daha dene

- [x] Durum
- Bağımlılık: P7-T16grh, P7-T16grn
- Referans: `00 §6`, ADR 1315, ADR 1324
- Dosyalar: `tooling/browser-tests/run-native-safari{.sh,.test.ts}`
- Kabul kriterleri: Yalnız iPhone provasının `/healthz` açma komutu `NSPOSIXErrorDomain` kod 60 verirse aynı aygıt ve adres için bir kez daha çalışır. İkinci hata ile diğer ilk hatalar SafariDriver başlamadan döner. Başlatma ve form kabulü başarılı bir tarayıcı oturumu gerektirir.
- Yerel doğrulama: Dört betik senaryosu sertifika kurulum hatasını, yeniden denenmeyen açılış hatasını, ilk zaman aşımından sonra ikinci sonucu ve arka arkaya iki zaman aşımını doğruladı.
- Gerçek iOS 16.0 simülatörü ilk açma isteğinde kod 60 döndürdü. İkinci `openurl` isteği başarılı oldu ve SafariDriver başlatıldı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49888263271/job/153741968153)

### P7-T16grp — iPhone e-posta doğrulama düğmesinin etkileşimini kaydet

- [x] Durum
- Bağımlılık: P7-T16gri, P7-T16grj
- Referans: `00 §6`, Faz 3 §2, ADR 0323, ADR 1318, ADR 1326
- Dosyalar: `apps/admin/test/e2e/{company-native-journeys,company-native-safari.e2e,native-webdriver.test}.ts`
- Kabul kriterleri: Yalnız iPhone kabul provasının doğrulama penceresi açılamadığında, aynı oturum sınırlı olay türlerini, düğmeye ulaşıp ulaşmadıklarını ve pencere durumunu kaydeder. Alan değerleri ve istek içeriği özete girmez. Tanı hataları özgün prova hatasını değiştirmez.
- Yerel doğrulama: Paketlenmiş WebKit 16.0 provası dokunmanın ve tıklamanın düğmeye ulaştığını, bir görünür pencere açıldığını ve veritabanında bir yanıt kaldığını gösterdi. WebDriver testleri tanının düğme komutundan önce başladığını ve özgün hata ile aşamanın korunduğunu doğruladı.
- Gerçek iPhone tanısı doğru form adresini, görünür doğrulama düğmesini, boş olay listesini ve hiç açılmamış pencereyi kaydetti. [Tanı dosyaları](https://github.com/ersinkoc/WrongForm/actions/runs/49841570632/artifacts/17021534057)

### P7-T16grq — iPhone provasındaki metni önce tek yerel komutla gir

- [x] Durum
- Bağımlılık: P7-T16grl
- Referans: `00 §6`, ADR 1282, ADR 1304, ADR 1327
- Dosyalar: `apps/admin/test/e2e/native-webdriver{,.test}.ts`
- Kabul kriterleri: Yalnız iPhone Safari oturumunda, değeri denetlenen metin girişinin ilk denemesi tek bir yerel WebDriver tuş gönderme komutu kullanır. Alanın tamamı eşleşmezse alan temizlenir ve bir kez karakter karakter girilir. İkinci eşleşmeme ve komut hatası provayı durdurur. Girilen değer hata metnine eklenmez.
- Yerel doğrulama: WebDriver testleri ilk iPhone komutunda tam metni, eşleşmeme sonrasında tek karakter dizisini ve iki aşamadaki değer denetimini doğruladı. Oturum kapanışı hata verdiğinde özgün prova hatasının korunduğu da sınandı.
- Gerçek iPhone koşusunda e-posta alanı tam değer denetimini geçti. Prova e-posta doğrulama penceresinde durdu. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49841570632/job/153576340071)

### P7-T16grr — SafariDriver oturum oluşturmadan bağlantı hatası verirse yeniden bağlan

- [x] Durum
- Bağımlılık: P7-T16grg, P7-T16grm
- Referans: `00 §6`, ADR 1294, ADR 1328
- Dosyalar: `apps/admin/test/e2e/native-webdriver{,.test}.ts`, `tooling/browser-tests/run-native-ios-safari{.sh,.test.ts}`, `.github/workflows/native-ios-safari.yml`
- Kabul kriterleri: Yalnız iPhone Safari oturumunun ilk isteğinde SafariDriver `session not created` kodu ve `RWIApplication` bekleme hatasını birlikte bildirirse aynı aygıta bir kez daha bağlan. İkinci hata ve yanıtı belirsiz ağ hatası provayı durdurur. Başlamış tarayıcı işlemleri yeniden çalıştırılmaz.
- Yerel doğrulama: WebDriver testleri aynı aygıta ikinci denemeyi, belirsiz ağ ya da başka sürücü hatasında durmayı ve ikinci hata sonrası prova başlatılmadığını denetledi. Betik testi son sürücü hatasında tanının korunduğunu doğruladı.
- Gerçek iPhone koşusunda ilk oturum isteği `RWIApplication` beklerken zaman aşımına uğradı. İkinci istek gerçek iOS 16.0 Safari oturumunu açtı ve form yüklendi. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49848386855/job/153600557533)

### P7-T16grs — iPhone iletişim adımındaki kontrolleri yerel girişle etkinleştir

- [x] Durum
- Bağımlılık: P7-T16grp, P7-T16grq
- Referans: `00 §6`, ADR 1282, ADR 1326, ADR 1329, ADR 1332
- Dosyalar: `apps/admin/test/e2e/native-webdriver{,.test}.ts`, `apps/admin/test/e2e/company-native-journeys.ts`
- Kabul kriterleri: Yalnız iPhone oturumunda iletişim adımındaki radyo seçimi ve e-posta doğrulama düğmeleri için WebDriver hedefi tuttuğu doğrulanan noktaya tek parmak dokunma dizisi gönderir. Hedef erişilebilir hale gelmezse dokunma gönderilmez. Sürücü dokunmayı `not implemented` ile reddederse ilgili kontrol, yerel WebDriver tuş komutuyla etkinleştirilir. Diğer etkileşimler mevcut element tıklama komutunu kullanır. Formun tamamlanması P7-T16gr altında doğrulanır.
- Yerel doğrulama: WebDriver testleri dokunma dizisini, örtülü hedefte durmayı, masaüstü komutunu ve aynı iPhone oturumunda yerel Boşluk tuşuna geçişi doğruladı. Paketlenmiş WebKit 16.0'da ayrı dokunma ve klavye provaları doğrulama penceresini açtı, e-posta kodunu ve form gönderimini tamamladı, her biri veritabanına bir yanıt kaydetti. Gerçek iPhone klavye koşusu bekleniyor.
- Gerçek Safari iOS 16.0 sürücüsü `POST /actions` isteğine `not implemented` verdi. Yerel klavye yolu ADR 1332 altında tanımlanır. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49848386855/job/153600557533)
- Intel üzerindeki gerçek iOS 16.0 oturumu klavye yoluna geçti ve e-posta doğrulaması tamamlandı. Prova sonraki sayfayı beklerken durdu. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49869422682/job/153675306780)
- Sonraki iOS 16.0 koşusunda klavye yolu e-posta doğrulamasını ve deneyim seçiminin gerektirdiği sayfaya geçişi tamamladı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49874040420/job/153691661222)

### P7-T16grt — Yerel tarayıcı provasının posta kodunu bütün olarak gir

- [x] Durum
- Bağımlılık: P7-T16gp, P7-T16grq
- Referans: `00 §6`, ADR 1282, ADR 1304, ADR 1327, ADR 1330, ADR 1331
- Dosyalar: `apps/admin/test/e2e/{company-native-journeys,native-webdriver,native-webdriver.test}.ts`
- Kabul kriterleri: Her yazma denemesinden önce posta kodu alanının odakta olduğu doğrulanır. Posta kodu ilk denemede başındaki sıfırla birlikte tek yerel WebDriver komutuyla girilir. Alanın tamamı eşleşmezse mevcut karakter girişi bir kez denenir. Odak kurulamazsa, ikinci değer eşleşmezse veya WebDriver hata verirse prova durur.
- Yerel doğrulama: WebDriver testi başındaki sıfır kaybolduğunda ikinci denemenin tam metni geri getirdiğini doğruladı. Paketlenmiş WebKit 16.0 provası posta kodunu `06550` olarak geri okudu ve form gönderiminden sonra veritabanında bir yanıt buldu.
- Masaüstü Safari x64, toplu komut ve karakter denemesinden sonra da posta kodunda eşleşme bildirmedi. ADR 1331 yazmadan önce alan odağını denetler. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49851182641/job/153610576390)
- Odak testi, ilk ve ikinci girişten önce aynı alanın etkin olduğunu denetledi. Odak sağlanamayan örnekte hiçbir tuş komutu gönderilmedi. Odak düzeltmesinden sonra Safari 27.2, macOS 15.8.3 ve x64 üzerinde posta kodu adımı geçti ve form bir kalıcı yanıt verdi. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49853663934/job/153619498720) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/49853663934/artifacts/17026024155)

### P7-T16gru — iOS Safari provasını ARM64 koşucusunda da çalıştır

- [x] Durum
- Kapsam: İsteğe bağlı CI altyapısı deneyi. [ADR 1365](../../adr/1365-use-browser-versions-for-release-coverage.md)
- Bağımlılık: P7-T16go, P7-T16grr
- Referans: `00 §6`, ADR 1294, ADR 1333
- Dosyalar: `.github/workflows/native-ios-safari.yml`
- Kabul kriterleri: Ana dal push'u ve koşucu seçilmeden elle başlatılan prova macOS 15 Intel üzerinde çalışır. Elle seçilen macOS 15 ARM64 koşucusu, masaüstü ARM64 provasının servis kurulumunu kullanır. İki koşucu Xcode 16.4 ile aynı iOS 16.0 form provasını çalıştırır. Rapor istenen koşucu mimarisini, mobil görünüm genişliğini, PDF yükleme yöntemini ve bir kalıcı yanıtı doğrular.
- Yerel doğrulama: İş akışı `actionlint` ile geçti. Rapor denetimi iki mimarinin uygun sonuçlarını kabul etti ve farklı mimari, farklı iOS sürümü, eksik yanıt ve farklı PDF yükleme yöntemi örneklerini reddetti.
- İlk ARM64 koşusu iOS 16.0 simülatörünü kurdu. SafariDriver, `RWIApplication` beklerken iki kez zaman aşımına uğradı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49869440442/job/153675381039)
- `11d63e5f` üzerindeki ARM64 koşusunda MobileSafari yeniden başlatıldı. Sağlık sayfasını yeniden açma işlemi hata verdiği için son bağlantı isteği gönderilmedi. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49917787479/job/153848049388)
- `961ad867` üzerindeki ARM64 koşusunda MobileSafari yeniden başladı. Yerel sağlık sayfası `NSPOSIXErrorDomain` kod 60'tan sonra tekrar açıldı. SafariDriver son bağlantı isteğinde de `RWIApplication` beklerken zaman aşımına uğradı. Form akışı başlayamadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49925628112/job/153875583932) · [SafariDriver tanısı](https://github.com/ersinkoc/WrongForm/actions/runs/49925628112/artifacts/17061696696)
- Aynı commit'in ARM64 tekrarında SafariDriver üçüncü bağlantı isteğinde yine form açılmadan zaman aşımına uğradı. [Tekrar koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/49925628112/job/153898587939)
- `28a11849` üzerindeki ARM64 koşusunda `bootstatus` yaklaşık 53 saniyede tamamlandı. MobileSafari ve `webinspectord` çalışıyordu. SafariDriver, `RWIApplication` bekleyen üç oturum isteğinde zaman aşımına uğradı ve form açılmadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49946304896/job/153946794944) · [SafariDriver tanısı](https://github.com/ersinkoc/WrongForm/actions/runs/49946304896/artifacts/17068671671)
- `79eb86b0` üzerindeki ARM64 koşusunda prova ilk kez oturum içi sağlık doğrulamasını geçti: sertifika kuruldu, bir oturum zaman aşımından sonra tekrar Safari'yi açtı ve sağlık sayfasını oturum içinden yükledi. Form akışı "Ad ve soyad" metin girişinde WebDriver alan doğrulaması hata verdi; rapor doğrulaması yapılamadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50710793687/job/156480597465)
- `a149896f` üzerindeki ARM64 koşusunda simülatör klavye ayarı düzeltmesiyle sertifika kuruldu; SafariDriver iki oturum isteğinde zaman aşımına uğradı. Çalışan Safari'yi koruyan toparlama MobileSafari'yi ısıtamadı ve son oturum isteği `session not created` ile döndü; metin girişi aşaması bu koşuda test edilemedi. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50755977022/job/156623619700)
- `4283b557` üzerindeki ARM64 koşusunda sertifika kuruldu; çalışan Safari'yi ısıtan `simctl openurl` komutu kendi süresinde `spawnSync xcrun ETIMEDOUT` ile kesildi ve son oturum isteği `RWIApplication` beklerken zaman aşımına uğradı; form akışı başlayamadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50917949546/job/157179085990)
- `4283b557` üzerindeki ikinci ARM64 koşusunda sertifika kuruldu, çalışan Safari'yi ısıtan komut kendi süresinde kesildi ve son oturum isteği `session not created` ile döndü; form akışı başlayamadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50917962457/job/157179131764)
- `22dec885` üzerindeki ARM64 koşusunda sertifika kuruldu ve çalışan MobileSafari'ye sağlık sayfasını açma komutu başarıyla gitti; buna rağmen SafariDriver üç oturum isteğinde de zaman aşımına uğradı ve oturum `session not created` ile açılamadı. Metin girişi aşamasına yine ulaşılamadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50896743881/job/157106604477)
- `7503a0ce` üzerindeki ARM64 koşusunda sertifika kuruldu; iki oturum isteği zaman aşımına uğradıktan sonra çalışan MobileSafari'yi ısıtma komutu da `xcrun` çağrısında süre aşımına uğradı ve son oturum isteği `session not created` ile döndü. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50897959889/job/157110791355)
- `2ef2a76a` üzerindeki ARM64 koşusunda sertifika kuruldu ve iki oturum isteği zaman aşımına uğradı; çalışan MobileSafari'yi ısıtma komutu bu kez başarıyla sayfayı açtı, ancak son oturum isteği yine `session not created` ile döndü. Isıtma mekanizması çalıştığı hâlde oturum bağlantısı kurulamadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50901873777/job/157124176184)
- `fe6092ec` üzerindeki ARM64 koşusunda sertifika kuruldu; iki oturum isteği zaman aşımına uğradı, çalışan MobileSafari'yi ısıtma komutu başarıyla sayfayı açtı ama son oturum isteği yine `session not created` ile döndü. Isıtma sonrası da bağlantı kurulamadığı için metin girişi aşamasına ulaşılamadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50906772319/job/157140874822)
- ARM64 koşusunun SafariDriver günlüğü, oturum isteğinin `safari:useSimulator` ve aygıt kimliğiyle doğru gittiğini ve sürücünün uzak Safari'nin `RWIApplication` sürecini beklerken otuz saniyede zaman aşımına uğradığını gösteriyor; simülatörde `webinspectord` ve MobileSafari çalışırken bağlantı kurulamadı. [Tanı](https://github.com/ersinkoc/WrongForm/actions/runs/50901873777/artifacts/17481824214)
- `2ef2a76a` üzerindeki elle başlatılan Intel koşusu da aynı biçimde oturum isteğinde `RWIApplication` beklerken zaman aşımına uğradı; aynı imajda daha önceki ana dal koşularının geçmesi bu bağlantı hatasının aralıklı ve imaj düzeyinde olduğunu gösteriyor. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50901868928/job/157124128297)
- `78e11f09` üzerindeki ARM64 koşusunda sertifika kuruldu; çalışan MobileSafari'ye sağlık sayfasını açma komutu başarıyla gitti, ancak son oturum isteği yine `session not created` ile döndü. Isıtma başarılı olsa da bağlantı kurulamadığı için metin girişi aşamasına ulaşılamadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50913727229/job/157164728471)
- `78e11f09` üzerindeki ikinci ARM64 koşusunda sertifika kuruldu ve iki oturum isteği zaman aşımına uğradı; ısıtma komutu `xcrun` çağrısında süre aşımına uğradı ve son oturum isteği `session not created` ile döndü. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50913713368/job/157164678584)
- `ddb58312` üzerindeki ARM64 koşusunda sertifika kuruldu; iki oturum isteği zaman aşımına uğradıktan sonra çalışan MobileSafari'yi ısıtma komutu başarıyla sayfayı açtı, ancak son oturum isteği yine `session not created` ile döndü. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50907725320/job/157144154163)
- `ddb58312` üzerindeki ikinci ARM64 koşusunda sertifika kuruldu ve iki oturum isteği zaman aşımına uğradı; çalışan MobileSafari'yi ısıtma komutu `NSPOSIXErrorDomain` kod 60 nedeniyle süre aşımına uğradı ve son oturum isteği gönderilemedi. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50907742473/job/157144210716)
- `8770e30f` üzerindeki ARM64 koşusunda sertifika kuruldu; iki oturum isteği zaman aşımına uğradı, ısıtma komutu `xcrun` çağrısında süre aşımına uğradı ve son oturum isteği `session not created` ile döndü. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50909825494/job/157151349584)
- `18a86232` üzerindeki ARM64 koşusunda sürücü uzak Safari'ye bağlanamadı; toparlama mekanizması yeni bir Simulator aygıtında ikinci denemeyi yaptı ve ikinci deneme bağlantıyı kurdu. Rapor ARM64 mimarisini, 390 piksel mobil görünüm genişliğini, tarayıcıdan PDF bırakmayı ve bir kalıcı yanıtı doğruladı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50921333132/job/157190548949) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50921333132/artifacts/17491828027)
- `4b3bbeb4` üzerindeki elle seçilen macOS 15 ARM64 koşusunda SafariDriver ilk oturum isteğinde zaman aşımına uğradı ve ikinci denemede de bağlanamadı; kurtarma MobileSafari'yi yeniden başlatıp sağlık sayfasını açtıktan sonra oturum kuruldu. Rapor ARM64 mimarisini, 390 piksel mobil görünüm genişliğini, tarayıcıdan PDF bırakmayı ve bir kalıcı yanıtı doğruladı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50939424346/job/157251513865) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50939424346/artifacts/17499416073)

### P7-T16grv — Yerel form provasının ilk sayfa geçişini doğrula

- [x] Durum
- Bağımlılık: P7-T16grp, P7-T16grq
- Referans: `00 §6`, Faz 3 §2, ADR 0319, ADR 1332, ADR 1334
- Dosyalar: `apps/admin/test/e2e/{company-native-journeys,company-native-safari.e2e,company-native-firefox.e2e,native-webdriver.test}.ts`
- Kabul kriterleri: E-posta doğrulaması tamamlandıktan sonra ilk `İleri` düğmesi iPhone'da mevcut yerel giriş yolunu, masaüstünde mevcut tıklamayı kullanır. `Var` için deneyim, `Yok` için adres başlığı görünür olmalıdır. Geçiş durursa iPhone tanısı sayfa göstergelerini, seçili radyo ve geçersiz kontrol sayılarını tutar. Yanıt değerleri rapora yazılmaz ve özgün hata korunur.
- Yerel doğrulama: WebDriver testleri iki başlığı ve başarısız geçişin özgün hatasını denetledi. Paketlenmiş WebKit 16.0 provası `Var` yanıtıyla e-postayı doğruladı, Boşluk tuşuyla deneyim sayfasına geçti, PDF'yi yükledi ve PostgreSQL'de bir yanıt kaydetti.
- Gerçek iOS 16.0 koşusu deneyim sayfasını ve iki metin alanını buldu. Bu sayfanın `İleri` düğmesinde düz WebDriver tıklaması `element not interactable` verdi. Yerel Firefox'un iki sürümü, iki veritabanı düzeninde toplam sekiz yanıt kaydetti.

### P7-T16grw — Yerel form provasının kalan düğmelerini etkinleştir

- [x] Durum
- Bağımlılık: P7-T16grs, P7-T16grv
- Referans: `00 §6`, Faz 3 §2, ADR 0319, ADR 1335
- Dosyalar: `apps/admin/test/e2e/{company-native-journeys,company-native-safari.e2e,company-native-firefox.e2e,native-webdriver.test}.ts`
- Kabul kriterleri: Deneyim ve adres adımlarında `İleri`, rıza kontrolü ve gönderim iPhone'da yerel giriş yolunu, masaüstünde mevcut tıklamayı kullanır. Deneyimden sonra adres başlığı, gönderimden önce açık rızanın seçildiği ve sonrasında makbuz doğrulanır.
- Yerel doğrulama: WebDriver testi rıza doğrulanmadan gönderim komutu çağrılmadığını denetledi. Paketlenmiş WebKit 16.0 provası tüm sihirbaz düğmelerini ve rıza kontrolünü Boşluk tuşuyla etkinleştirdi, bir PDF yükledi ve PostgreSQL'de bir yanıt kaydetti.
- Intel iOS 16.0 koşusunda deneyim sayfasındaki yerel `İleri` komutu tamamlandı. Prova adres başlığını beklerken durdu. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49881397955/job/153717676067)
- Gerçek iOS 16.0 koşusu klavye yoluyla deneyim ve adres adımlarından geçti, rızanın seçildiğini doğruladı ve gönderim makbuzunu açtı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49908634095/job/153835805037)

### P7-T16grx — Yerel provada deneyim alanlarının yazıldığını doğrula

- [x] Durum
- Bağımlılık: P7-T16grt, P7-T16grv
- Referans: `00 §6`, Faz 3 §2, ADR 1304, ADR 1331, ADR 1336
- Dosyalar: `apps/admin/test/e2e/{company-native-journeys,company-native-safari.e2e,native-webdriver.test}.ts`
- Kabul kriterleri: Şirket ve pozisyon alanlarının odağı ve tam değeri, `İleri` komutundan önce mevcut yerel metin yöntemiyle doğrulanır. Yazım veya geçiş başarısız olursa iPhone tanısı mevcut sayfa göstergelerini ve boş zorunlu veya geçersiz kontrol sayılarını kaydeder. Özgün hata geri döner ve tanı kaydı yanıt değerlerini içermez.
- Yerel doğrulama: WebDriver testleri iki alanın tam değer denetimini ve eşleşme hatasından sonra `İleri` çağrısının yapılmadığını doğruladı. Paketlenmiş WebKit 16.0 provası odak ve değer kontrollerinden sonra adres adımına geçti, PDF'yi yükledi ve PostgreSQL'de bir yanıt buldu.
- Gerçek iOS 16.0 koşusunda odak ve değer denetimleri tamamlandı. Prova adres adımına geçip ilçe seçimine kadar ilerledi. [GitHub kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/49903059892/job/153795226765)

### P7-T16gry — İki bağlantı zaman aşımından sonra MobileSafari’yi yeniden aç

- [x] Durum
- Bağımlılık: P7-T16grr
- Referans: `00 §6`, ADR 1315, ADR 1328, ADR 1337
- Dosyalar: `apps/admin/test/e2e/{native-webdriver,native-webdriver.test,company-native-safari.e2e}.ts`, `tooling/browser-tests/run-native-safari.sh`
- Kabul kriterleri: Yalnız iPhone oturumunun ilk iki isteği `session not created` ve `RWIApplication` zaman aşımıyla reddedilirse aynı geçici simülatörde MobileSafari yeniden açılır. Aynı döngü adresindeki sağlık sayfası açılınca bir son bağlantı isteği gönderilir. Yeniden açma hatası son bağlantıyı engeller. Diğer hatalarda, yanıtı belirsiz isteklerde ve başlamış form işlemlerinde yeniden açma uygulanmaz.
- Yerel doğrulama: WebDriver testleri başarılı ve başarısız üçüncü istekleri, yeniden açma hatasında durmayı ve belirsiz taşıma ya da başka sürücü hatalarında yeniden açmama davranışını doğruladı. Başlatıcı testleri ile kabuk ve iş akışı denetimleri geçti.
- GitHub doğrulaması: İlk iki `RWIApplication` zaman aşımından sonra MobileSafari yeniden açıldı. SafariDriver aynı simülatöre son bir bağlantı isteği gönderdi ve üçüncü zaman aşımında prova durdu. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49925606554/job/153875498346) · [SafariDriver tanısı](https://github.com/ersinkoc/WrongForm/actions/runs/49925606554/artifacts/17061100982)

### P7-T16grz — iPhone provasının formunu HTTPS API ile yayımla

- [x] Durum
- Bağımlılık: P7-T16gj, P7-T16grl
- Referans: `00 §6`, ADR 1282, ADR 1296, ADR 1340
- Dosyalar: `.github/workflows/native-ios-safari.yml`, `apps/admin/test/e2e/{company-editor.e2e,company-native-safari.e2e}.ts`
- Kabul kriterleri: Yalnız iPhone provasının hazırlığı mevcut parola ve kuruluş seçimi uçlarını kullanır. Test üyesinin güvenli oturum ve CSRF çerezleriyle mevcut form API'si üzerinden form yayımlanır. Başarısız giriş veya yanlış kuruluş hazırlığı durdurur. Masaüstü koşuları editörü tarayıcıyla doğrular. iPhone koşusu e-posta, PDF, rıza ve kalıcı yanıt ölçütlerini korur.
- Yerel doğrulama: Paketlenmiş HTTPS kurulumunda paylaşılan ve atanmış veritabanı düzenleri yanlış parolayı reddetti. Doğru parolayla güvenli çerezler alındı, hedef kuruluş doğrulandı ve form yayımlandı.
- Gerçek iOS 16.0 koşusu API ile hazırlanmış formu açtı, e-postayı doğruladı ve adres adımına geçti. Katılımcı kabulü P7-T16gr altında izlenir. [GitHub kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/49903059892/job/153795226765)
- `4283b557` üzerindeki Intel ana dal koşusunda iOS 16.0 simülatörü veri taşımasında başarısız oldu (`Data Migration Failed`) ve Safari başlamadan önce durdu; simülatörün kapatılması ve silinmesi de kendi sürelerini aştı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50917901181/job/157178905361)
- `18a86232` üzerindeki Intel ana dal koşusunda iOS 16.0 simülatöründe Safari açıldı; rapor tarayıcıdan PDF bırakmayı ve bir kalıcı yanıtı doğruladı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50921224337/job/157190175358) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50921224337/artifacts/17489469961)

### P7-T16graa — iPhone provasındaki il ve ilçeyi yerel klavyeyle seç

- [x] Durum
- Bağımlılık: P7-T16grx, P7-T16grz
- Referans: `00 §6`, Faz 3 §2, ADR 1332, ADR 1342
- Dosyalar: `apps/admin/test/e2e/{company-native-journeys,native-webdriver,native-webdriver.test}.ts`
- Kabul kriterleri: iPhone provasının il ve ilçe alanları etkin hale gelince doğrulanmış metin girilir. Yerel Aşağı Ok komutundan sonra beklenen seçeneğin etkin olduğu doğrulanır ve yerel Enter seçimi kaydeder. Açılır liste kapanır ve alan seçili etiketi gösterir. Yanlış etkin seçenek veya kaydedilmemiş değer provayı durdurur. Masaüstü seçimi tıklamayla sürer.
- Yerel doğrulama: 59 WebDriver ve başlatıcı testi geçti. Paketlenmiş WebKit 16.0 provası Ankara ve Çankaya'yı klavyeyle seçti, PDF'yi yükledi, rızayı doğruladı ve PostgreSQL'de bir yanıt kaydetti.
- GitHub doğrulaması: Gerçek Safari 16.0 oturumu il ve ilçe değerlerini klavyeyle doğruladı ve formu bir kalıcı yanıtla tamamladı. [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/49908634095/artifacts/17057260910)

### P7-T16grab — iPhone Safari yeniden açma adımlarını ayrı sürelerle sınırla

- [x] Durum
- Bağımlılık: P7-T16grf, P7-T16grr
- Referans: `00 §6`, ADR 1294, ADR 1337, ADR 1343, ADR 1344
- Dosyalar: `apps/admin/test/e2e/{company-native-safari.e2e,native-webdriver,native-webdriver.test}.ts`
- Kabul kriterleri: Aynı geçici aygıtta uygulamanın başlatılması ve yerel sağlık sayfasının açılması ayrı ayrı 60 saniyeyle sınırlanır. Günlük iki adımı ayrı gösterir. Sağlık sayfasını açan komut `NSPOSIXErrorDomain` kod 60 ile çıkarsa aynı aygıt ve adres için bir kez daha çalışır. Başlatma hatası, yanıtsız komut, başka ilk hata veya ikinci hata SafariDriver'ın son bağlantısını engeller. Yalnız doğrulanan yerel sağlık adresi kullanılır.
- Yerel doğrulama: 63 WebDriver ve başlatıcı testi geçti. İki komutun sırası, ayrı süre sınırları, her adımın günlük kaydı, komut başarısızlığında durma ve harici adresi reddetme doğrulandı.
- Tekrar denemesi de dahil 69 hedefli test geçti. Kod 60 gelince aynı aygıt ve adres kullanıldı. Yanıtsız komut, başka bir hata ve ikinci hata ayrı senaryolarda doğrulandı.
- GitHub doğrulaması: Intel koşusu MobileSafari'nin yeniden başlatılmasını ve yerel sağlık sayfasının açılmasını ayrı ayrı kaydetti. İki komut tamamlanınca SafariDriver son bağlantı isteğini gönderdi. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49925606554/job/153875498346)

### P7-T16grad — iPhone metin girişinde temizlemeden kalan içeriği seç

- [x] Durum
- Bağımlılık: P7-T16grx, P7-T16graa
- Referans: `00 §6`, ADR 1304, ADR 1336, ADR 1345, ADR 1346
- Dosyalar: `apps/admin/test/e2e/native-webdriver{.ts,.test.ts}`
- Kabul kriterleri: Yalnız iPhone provasının odak denetimli metin alanlarında, WebDriver temizleme komutundan sonra içerik kalırsa tüm içerik seçilir ve seçim aralığı doğrulanır. Seçim sağlanamazsa tuş komutu gönderilmez. Değerin tamamı doğrulanır ve iki deneme sınırı korunur. İki deneme de başarısız olursa tanı, temizlemeden ve tuşlardan sonra kalan metin uzunluğunu, yazımdan sonraki odak ve belge bağlantısı durumunu ve tuş komutu sayısını kaydeder. Alan değeri ve beklenen metin günlüğe yazılmaz. Başarılı girişler ve diğer tarayıcılar bu tanıyı üretmez.
- Yerel doğrulama: 70 WebDriver ve başlatıcı testi geçti. WebKit 16.0, kalan metnin tamamının seçildiğini, doğru metinle değiştirildiğini ve boş, odağını kaybetmiş alanın tanıda ayırt edildiğini doğruladı. Birim testi iki denemenin gözlemlerinin değerler yazılmadan kaydedildiğini doğruladı.
- Intel tekrarında iOS 16.0 iş deneyimi adımına ulaştı. `Şirket` alanı iki denemeden sonra boş kaldı. [GitHub kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/49925606554/artifacts/17062825803)
- `28a11849` üzerindeki Intel iOS Safari 16.0 koşusu iki iş deneyimi alanının tam değerini doğruladı ve 390 piksel görünümde e-posta doğrulaması, PDF yüklemesi, açık rıza ve bir kalıcı yanıtla tamamlandı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49944065046/job/153939189036) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/49944065046/artifacts/17067358085)

### P7-T16gre — iOS simülatörü veri geçişi hatasında dur

- [x] Durum
- Bağımlılık: P7-T16gra
- Referans: `00 §6`, ADR 1294 ve ADR 1312
- Dosyalar: `tooling/browser-tests/run-native-ios-safari{.sh,.test.ts}`
- Kabul kriterleri: `bootstatus` sıfır dönse de terminal veri geçişi hatası Safari ve tarayıcı provasını başlatmaz. Açılış çıktısı CI günlüğünde kalır. Başarı ve hata yolları yalnız koşunun açtığı aygıtı temizler.
- Doğrulama: Üç yerel betik testi başarılı açılışı, komut hatasını ve sıfır çıkış koduyla bildirilen terminal veri geçişi hatasını sınadı. `bash -n` ve iş akışı doğrulaması geçti.

### P7-T16grae — iOS simülatörü açılış denetiminin süresini sınırla

- [x] Durum
- Bağımlılık: P7-T16gre, P7-T16grf
- Referans: `00 §6`, ADR 1312, ADR 1347
- Dosyalar: `tooling/browser-tests/run-native-ios-safari{.sh,.test.ts}`
- Kabul kriterleri: `Booted` durumuna ulaşmış iOS 16.0 aygıtının `bootstatus` komutuna en fazla sekiz dakika verilir. Süre dolarsa günlük, açılış aşamasını ve zaman aşımını gösterir. Safari başlatılmaz ve yalnızca koşunun açtığı aygıt kapatılıp silinir. Komutun kendi hata kodu korunur ve tanınan veri geçişi hatasının mevcut tekrar yolu çalışır.
- Yerel doğrulama: 71 hedefli test geçti. Test, asılı kalan komut ile alt sürecin sonlandırıldığını, önceki açılış çıktısının korunduğunu, Safari'nin başlatılmadığını ve geçici aygıtın temizlendiğini doğruladı. [Önceki Intel koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/49935966263/job/153911398182)
- `28a11849` üzerindeki Intel çalıştırıcısında `bootstatus` yaklaşık 79 saniyede tamamlandı. Aynı koşu yerel Safari'yi açıp yayımlanmış formdan bir kalıcı yanıt aldı. [GitHub doğrulaması](https://github.com/ersinkoc/WrongForm/actions/runs/49944065046/job/153939189036)

### P7-T16graf — Caddy'nin boş upstream bağlantı süresini Node ile uyumlu tut

- [x] Durum
- Bağımlılık: P7-T16ay, P7-T16grn
- Referans: `01 §3`, ADR 1348
- Dosyalar: `deploy/caddy/{Caddyfile,upstream-transport.caddy,upstream-permission.caddy,smoke-hsts.sh}`, `tooling/browser-tests/run-native-safari{.sh,.test.ts}`
- Kabul kriterleri: Paketlenen Caddy'nin normal HTTP ve doğrulanmış HTTPS upstream bağlantıları ile tarayıcı provasının yerel upstream bağlantıları en fazla dört saniye boş saklanır. Sertifika izin dinleyicisinin HTTPS taşıması da aynı süreyi kullanır. Yeni bir yükleme POST isteği süresi dolan bir bağlantıyı kullanmadan uygulamaya ulaşır. İstek otomatik yinelenmez ve mevcut sertifika doğrulaması korunur.
- Yerel doğrulama: Her iki paketli Caddy provası geçti. Node 26.13.1 ile gerçek soket provasındaki iki yakın GET, aynı bağlantıyı kullandı. 4,4 saniye sonra gönderilen POST yeni bir bağlantı açtı ve uygulamaya bir kez ulaştı. 71 hedefli tarayıcı başlatıcı ve WebDriver testi geçti.
- `f02effd6` koşusunda paketli Caddy'nin HTTP ve doğrulanmış HTTPS upstream provaları geçti. ARM64 ve Intel masaüstü Safari PDF yüklemesini tamamladı ve her rapor bir kalıcı yanıt doğruladı. [Caddy provaları](https://github.com/ersinkoc/WrongForm/actions/runs/49947804223/job/153951806644) · [ARM64 raporu](https://github.com/ersinkoc/WrongForm/actions/runs/49947804223/artifacts/17068755194) · [Intel raporu](https://github.com/ersinkoc/WrongForm/actions/runs/49947804223/artifacts/17068656267)

### P7-T16grag — iOS simülatörü temizliğini ve yeniden açılışını sınırla

- [x] Durum
- Bağımlılık: P7-T16grae, P7-T16grf
- Referans: `00 §6`, ADR 1312, ADR 1349
- Dosyalar: `tooling/browser-tests/run-native-ios-safari{.sh,.test.ts}`
- Kabul kriterleri: Yalnız koşunun aygıtını kapatma ve silme komutlarına ayrı ayrı 30 saniye verilir. Kapatma tamamlanmazsa silme denenir. Silme başarısız olursa yeni aygıt oluşturulmaz. Yedek aygıtı başlatma komutu 60 saniye ile sınırlıdır. `Booted` beklerken tek durum sorgusu en fazla 10 saniye sürer ve sorgular için toplam üç dakika ayrılır. Süresi dolan aşama günlüğe yazılır. Uygulama yalnız başarılı açılış denetiminden sonra başlar.
- Yerel doğrulama: 75 hedefli test geçti. Dört senaryo kapatma, silme, yedek aygıtı başlatma ve durum sorgusu zaman aşımlarında doğru aşamanın kaydedildiğini ve koşunun kapsamına ait aygıtlarla sınırlı kaldığını doğruladı. [Önceki Intel koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/49947804329/job/153951805854)
- `845aa83f` üzerindeki Intel koşusunda durum sorguları üç dakikalık pencere sonunda durdu. Kapatma komutunun süre sınırı da günlüğe yazıldı. İş Safari'yi başlatmadan kontrollü olarak sonlandı. [GitHub kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/49956134697/job/153979654764)
- `cd40d1a8` üzerindeki Intel koşusunda `Data Migration Failed` durumunu kapatma ve silme zaman aşımları izledi. Silme tamamlanamayınca ikinci aygıt oluşturulmadı ve Safari başlatılmadı. [GitHub kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/49954905378/job/153975576555)
- `7636b700` üzerindeki Intel koşusu Safari 16.0 ile 390 piksel görünümde e-posta doğrulaması, PDF yüklemesi, açık rıza ve bir kalıcı yanıtı doğruladı. [GitHub raporu](https://github.com/ersinkoc/WrongForm/actions/runs/49958542999/artifacts/17074136467)

### P7-T16grah — iOS 16.0 provasını macOS 26 ARM64 imajında dene

- [x] Durum
- Bağımlılık: P7-T16gr, P7-T16grae, P7-T16grag
- Referans: `00 §6`, ADR 1291, ADR 1333, ADR 1350
- Dosyalar: `.github/workflows/native-ios-safari.yml`
- Kabul kriterleri: Elle seçilen macOS 26 ARM64 koşucusu imajdaki Xcode 26.6 ile gerçek iOS 16.0 çalışma ortamını kurar ve mevcut Safari form provasını çalıştırır. İşletim sistemi, Xcode ve SafariDriver sürümleri günlüğe yazılır. Başarı için ARM64, 320–430 piksel görünüm, tarayıcıdan PDF bırakma ve bir kalıcı yanıt doğrulanır. `push` tetiklemesinde macOS 15 Intel ve Xcode 16.4 kullanılır.
- İlk macOS 26 ARM64 koşusu Xcode 26.6 ile iOS 16.0 (20A360) çalışma ortamını kurdu. Aygıt, üç dakikalık süre içinde `Booted` durumuna ulaşmadı. [GitHub kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/49956149180/job/153979709267)
- `79eb86b0` üzerindeki macOS 26 koşusu iOS 16.0 çalışma ortamını kurdu ve prova oturum aşamasına ulaştı; SafariDriver oturumu `RWIApplication` beklerken zaman aşımına uğradı (`session not created`) ve tanı ekran görüntüsü alındı. Form provası çalışmadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50709887053/job/156477755522)
- macOS 26 koşusunun SafariDriver günlüğü, oturum isteğinin `safari:useSimulator` ve aygıt kimliğiyle doğru gittiğini ve sürücünün uzak Safari'nin `RWIApplication` sürecini beklerken otuz saniyede zaman aşımına uğradığını gösteriyor; simülatörde `webinspectord` ve MobileSafari çalışırken bağlantı kurulamadı. [Tanı](https://github.com/ersinkoc/WrongForm/actions/runs/50709887053/artifacts/17399934872)

- `2ef2a76a` üzerindeki macOS 26 koşusunda iOS 16.0 çalışma ortamı kuruldu ve test sertifikası kuruldu; iki oturum isteği zaman aşımına uğradı ve son oturum isteği `session not created` ile döndü. Form provası çalışmadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50901879019/job/157124163427)
- `18a86232` üzerindeki macOS 26 koşusunda iOS 16.0 çalışma ortamı kuruldu ve test sertifikası kuruldu; sürücü uzak Safari'ye bağlanamadı, prova yeni bir Simulator aygıtında bir kez daha denendi ve ikinci denemede de oturum kurulamadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50921315589/job/157190491332)
- `f9e0eeaf` üzerindeki macOS 26 koşusunda iOS 16.0 çalışma ortamı Xcode 26.6 ile kuruldu ve test sertifikası kuruldu; ilk oturum isteğinde sürücü uzak Safari'ye bağlanamadı, ısıtma komutu `status 60` hatasıyla sonuçlandı, toparlama mekanizması yeni bir Simulator aygıtında ikinci denemeyi yaptı ve ikinci denemede oturum kuruldu. Rapor ARM64 mimarisini, 390 piksel görünüm genişliğini, tarayıcıdan PDF bırakmayı ve bir kalıcı yanıtı doğruladı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50930576924/job/157221653899) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50930576924/artifacts/17494867643)

### P7-T16grai — macOS 26 provasının iPhone açılışını tek komutla izle

- [x] Durum
- Bağımlılık: P7-T16grag
- Referans: `00 §6`, ADR 1313, ADR 1351, ADR 1352
- Dosyalar: `.github/workflows/native-ios-safari.yml`, `tooling/browser-tests/run-native-ios-safari{.sh,.test.ts}`
- Kabul kriterleri: Elle seçilen macOS 26 denemesinde `simctl bootstatus -b`, ilk aygıtı başlatır ve açılış aşamalarını sekiz dakikalık süre sınırıyla günlüğe yazar. Başarılı açılışın ardından Simulator penceresi en fazla 30 saniyede aynı aygıtla açılır ve MobileSafari başlar. Başlangıç hatasında form provası çalışmaz. Veri geçişi hatasından sonra yedek aygıt aynı tek komutla hazırlanır. Elle seçilen macOS 15 koşularında pencere üzerinden açılış kullanılabilir.
- İlk doğrudan açılış denemesinde `simctl boot` döndü. Durum sorguları süre sınırına ulaştı ve `Booted` durumunu doğrulayamadı. Safari başlamadı. [GitHub kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/49958554504/job/153987780668)
- Yerel doğrulama: İş akışı ve kabuk denetimleri ile 78 hedefli test geçti. Tek komutun başarı sonucu, hata halinde pencere açılmadan çıkılması ve veri geçişi hatasından sonra yedek aygıtın aynı yöntemle hazırlanması doğrulandı.
- `4c065099` üzerindeki macOS 26 ARM64 denemesinde `bootstatus -b` açılışı tamamladı ve MobileSafari çalıştı. Yerel sağlık sayfasını açan iki `openurl` isteği de kod 60 ile sona erdiğinden form akışı başlamadı. [GitHub kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/49961528529/job/153997730847)

### P7-T16graj — iPhone provasındaki metnin yerleşmesini ve tam değerini doğrula

- [x] Durum
- Bağımlılık: P7-T16graa, P7-T16grad
- Referans: `00 §6`, ADR 1345, ADR 1346, ADR 1353, ADR 1355, ADR 1356
- Dosyalar: `apps/admin/test/e2e/native-webdriver{.ts,.test.ts}`, `apps/admin/test/e2e/company-native-journeys.ts`
- Kabul kriterleri: Odak denetimli iPhone alanına ilk yerel tuş dizisi gönderildikten sonra değer hemen eşleşmezse, alan belgede ve odakta kaldığı sürece 1,5 saniyelik pencere içinde salt okunur kontroller yapılır. Tam değer eşleşirse ikinci tuş dizisi gönderilmez. İkinci deneme beklenen metnin tam iki kopyasını bırakırsa yalnız ikinci kopyanın seçildiği doğrulanır ve bir yerel Backspace gönderilir. Başarı için tam değer yeniden doğrulanır. İki giriş denemesi sınırı, il ve ilçenin yerel klavyeyle seçimi ve değerleri içermeyen tanı korunur.
- Yerel doğrulama: 85 hedefli test geçti. Gecikerek eşleşen değer tek tuş dizisiyle kabul edildi. Alan boş kaldığında ikinci diziden sonra tam değer doğrulandı. Yalnız doğrulanan ikinci kopya için bir Backspace gönderildi. [Önceki Intel koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/49961512584/job/153997672281)
- Gerçek iOS 16.0 koşusunda Şirket alanı beklenen değerin iki kopyasını içerdi. [Intel tanısı](https://github.com/ersinkoc/WrongForm/actions/runs/49966340394/artifacts/17077561130)
- İletişim provası Ad ve soyad ile E-posta adresi alanlarında odak ve tam değer doğrulamasını tamamladıktan sonra ilerler. Ad alanında ilk komutta tam metin, e-postada tarayıcıya göre mevcut giriş sırası kullanılır. iPhone tanıları yalnız uzunlukları ve alan durumunu kaydeder. [iOS 16.0 iletişim tanısı](https://github.com/ersinkoc/WrongForm/actions/runs/49970107736/artifacts/17079429678)
- Yerel Firefox 161.0.1 ve 162.0.1 oturumlarında metin ve e-posta kontrolleri WebDriver ile dolduruldu ve iki tam değer okundu. Bu kontrol, iletişim alanlarının girişini kapsar.
- `c493176d` üzerindeki gerçek iOS 16.0 Intel koşusu, 390 piksel görünümde iletişim ve deneyim adımlarından geçti, PDF'yi tarayıcı içinden bıraktı ve bir kalıcı yanıt doğruladı. [iPhone raporu](https://github.com/ersinkoc/WrongForm/actions/runs/49980459777/artifacts/17083427342)

### P7-T16grak — macOS 26 provasının sağlık sayfasını SafariDriver ile aç

- [x] Durum
- Bağımlılık: P7-T16grh, P7-T16grai, P7-T16gram, P7-T16grao
- Referans: `00 §6`, ADR 1315, ADR 1354, ADR 1358
- Dosyalar: `tooling/browser-tests/run-native-{ios-safari,safari}.sh`, `tooling/browser-tests/run-native-ios-safari.test.ts`, `apps/admin/test/e2e/{company-native-safari.e2e,native-webdriver,native-webdriver.test}.ts`
- Kabul kriterleri: macOS 26 koşusu ilk oturum isteğinden önce yerel sağlık yanıtını denetler, test sertifikasını kurar ve P7-T16gram ile MobileSafari'yi başlatır. SafariDriver oturum içinden aynı `127.0.0.1` sağlık sayfasına gider. Adres ve `status: ok` doğrulanınca HTTPS form akışı başlar. İlk oturum isteğinden önce `simctl openurl` çalışmaz. macOS 15 ilk sağlık sayfasını `simctl openurl` ile açar.
- Yerel doğrulama: 83 hedefli test geçti. Sağlık sayfasının doğru yanıtı kabul edildi, yanlış yanıt ve harici adres reddedildi. macOS 26 başlatıcısının Safari açma işini sürücüye bıraktığı doğrulandı. [Önceki ARM64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/49961528529/job/153997730847)
- `ed9b7b42` üzerindeki macOS 26 ARM64 denemesinde iOS 16.0 açıldı ve test sertifikası kuruldu. SafariDriver, Safari'nin uzaktan denetim hedefini beklerken oturum isteklerinin süre sınırına ulaştı. Sağlık sayfası ve form akışı başlamadı. [ARM64 oturum tanısı](https://github.com/ersinkoc/WrongForm/actions/runs/49966353877/artifacts/17076983123)
- `79eb86b0` üzerindeki macOS 26 koşusunda SafariDriver oturumu açılamadığı için sağlık sayfası oturum içinden açılamadı. Oturum, Safari örneğine bağlanırken `RWIApplication` beklerken zaman aşımına uğradı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50709887053/job/156477755522)
- macOS 26 koşusunun SafariDriver günlüğü, oturum isteğinin `safari:useSimulator` ve aygıt kimliğiyle doğru gittiğini ve sürücünün uzak Safari'nin `RWIApplication` sürecini beklerken otuz saniyede zaman aşımına uğradığını gösteriyor; simülatörde `webinspectord` ve MobileSafari çalışırken bağlantı kurulamadı. [Tanı](https://github.com/ersinkoc/WrongForm/actions/runs/50709887053/artifacts/17399934872)

- `2ef2a76a` üzerindeki macOS 26 koşusunda sertifika kuruldu; çalışan MobileSafari'yi ısıtma komutu `xcrun` çağrısında süre aşımına uğradı ve oturum kurulamadığı için sağlık sayfası oturum içinden açılamadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50901879019/job/157124163427)
- `18a86232` üzerindeki macOS 26 koşusunda sertifika kuruldu, sürücü uzak Safari'ye bağlanamadı ve yeni aygıtta yapılan ikinci denemede de oturum kurulamadığı için sağlık sayfası oturum içinden açılamadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50921315589/job/157190491332)
- `f9e0eeaf` üzerindeki macOS 26 koşusunda sertifika kuruldu; ilk oturum isteğinden önce `simctl openurl` çalışmadı, toparlama mekanizması yeni bir aygıtta ikinci denemeyi yaptı ve ikinci denemede oturum kuruldu. Sürücü oturum içinden aynı `127.0.0.1` sağlık sayfasını yükleyip adres ve `status: ok` doğrulamasından sonra HTTPS form akışını tamamladı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50930576924/job/157221653899)

### P7-T16gral — Durumu doğrulanamayan iOS aygıtını doğrudan açılan aygıtla değiştir

- [x] Durum
- Bağımlılık: P7-T16grag, P7-T16grai
- Referans: `00 §6`, ADR 1313, ADR 1349, ADR 1352, ADR 1357
- Dosyalar: `tooling/browser-tests/run-native-ios-safari{.sh,.test.ts}`
- Kabul kriterleri: Simulator penceresinden açılan ilk aygıtın `Booted` durumu üç dakikada doğrulanamazsa yalnız o aygıt kapatılıp silinir. Silme başarılıysa tek bir yeni aygıt `simctl bootstatus -b` ile sekiz dakika içinde açılır. Başarıdan sonra yeni aygıtın Simulator penceresi açılır ve koşucunun Safari başlatma düzeni kullanılır. Silme, yedek açılış veya yedek veri geçişi başarısız olursa form provası başlamaz. Açılış ve Safari koşullarını karşılayan normal yol ile terminal veri geçişi için mevcut deneme davranışı korunur.
- Yerel doğrulama: 88 hedefli test geçti. İlk aygıtın silinmesinden sonra yedek açılış ve Safari sırası doğrulandı. Silme zaman aşımında ikinci aygıt oluşturulmadı. Yedek veri geçişi hatasında Safari başlatılmadı.
- `c493176d` gerçek iOS 16.0 Intel koşusu ilk aygıtta form provasını tamamladı. Yedek açılış yolu bu koşuda devreye girmedi. [Intel koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/49980459777/job/154060038389)
- `34047200` üzerindeki Intel koşusunda ilk aygıtın durumu doğrulanamadı. Kapatma ve silme komutları süre sınırına ulaştı. Bu koşuda yedek aygıt oluşturulmadı. [GitHub kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/49991756251/job/154096841381)
- `79eb86b0` üzerindeki macOS 26 koşusunda doğrudan açılan aygıt kullanıldı ancak SafariDriver yine Safari örneğini bulamadı; doğrudan açılış durumun doğrulanabilirliğini sağlamadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50709887053/job/156477755522)
- macOS 26 koşusunun SafariDriver günlüğü, oturum isteğinin `safari:useSimulator` ve aygıt kimliğiyle doğru gittiğini ve sürücünün uzak Safari'nin `RWIApplication` sürecini beklerken otuz saniyede zaman aşımına uğradığını gösteriyor; simülatörde `webinspectord` ve MobileSafari çalışırken bağlantı kurulamadı. [Tanı](https://github.com/ersinkoc/WrongForm/actions/runs/50709887053/artifacts/17399934872)

- `2ef2a76a` üzerindeki macOS 26 koşusunda sertifika kurulumu tamamlandı ancak oturum kurulamadı; rapor doğrulaması yapılamadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50901879019/job/157124163427)
- `18a86232` üzerindeki macOS 26 koşusunda sertifika kurulumu tamamlandı, sürücü uzak Safari'ye bağlanamadı ve yeni aygıttaki ikinci denemede de oturum kurulamadı; rapor doğrulaması yapılamadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50921315589/job/157190491332)
- `f9e0eeaf` üzerindeki macOS 26 koşusunda ilk aygıtta oturum kurulamadı; toparlama yeni bir aygıtı `simctl bootstatus -b` ile açtı, sertifika kuruldu ve ikinci denemede oturum kuruldu. Durumu doğrulanamayan aygıtın silinip değiştirilmesi yolu bu koşuda devreye girmedi. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50930576924/job/157221653899)
- `4b3bbeb4` üzerindeki macOS 15 ARM64 koşusunda durumu doğrulanamayan aygıt kapatılıp silindi ve tek bir yeni aygıt `simctl bootstatus -b` ile açıldı; koşucunun Safari başlatma düzeniyle sağlık sayfası açıldı, sürücü bağlandı ve form akışı tamamlandı: bir kalıcı yanıt doğrulandı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50938629452/job/157248831319) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50938629452/artifacts/17496539700)

### P7-T16gram — macOS 26 simülatöründe oturum isteğinden önce Safari'yi başlat

- [x] Durum
- Bağımlılık: P7-T16grai, P7-T16grag
- Referans: `00 §6`, ADR 1352, ADR 1354, ADR 1358, ADR 1360
- Dosyalar: `tooling/browser-tests/run-native-ios-safari{.sh,.test.ts}`, `.github/workflows/native-ios-safari.yml`
- Kabul kriterleri: Doğrudan açılış ve Simulator penceresi sonrasında `simctl launch` aynı aygıtta MobileSafari'yi en fazla 18 dakika içinde başlatır. Yalnız elle seçilen macOS 26 işi 50 dakikaya kadar çalışır. Komut hatası veya zaman aşımında SafariDriver provasına geçilmez. Sağlık sayfası oturum içinden açılır. macOS 15 için 35 dakikalık iş sınırı, açılış ve sağlık sırası korunur.
- Yerel doğrulama: 89 hedefli test geçti. İlk ve yedek doğrudan açılışlarda Safari komutu tarayıcı provasından önce çalıştı. MobileSafari zaman aşımında tarayıcı provası başlamadı.
- `276eea89` üzerindeki ARM64 koşusunda simülatör açıldı. Safari başlatma komutu üç dakikalık önceki sınırda durdu ve SafariDriver aşamasına geçilmedi. [ARM64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/49984027522/job/154071722499)
- `e9c09cff` üzerindeki ARM64 koşusunda MobileSafari, simülatörün hazır oluşundan yaklaşık 11 dakika sonra süreç kimliğini döndürdü. Yerel sertifika kuruldu ve SafariDriver ilk oturum isteğini gönderdi. Sonraki bağlantı denemeleri ayrı oturum görevinde açık. [ARM64 başlangıç kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/49987331300/job/154082407619)

### P7-T16gran — Düz iPhone metin girişlerinin tam değerini doğrula

- [x] Durum
- Bağımlılık: P7-T16graj
- Referans: `00 §6`, ADR 1353, ADR 1355, ADR 1359
- Dosyalar: `apps/admin/test/e2e/native-webdriver{.ts,.test.ts}`
- Kabul kriterleri: iPhone provasındaki düz metin girişleri odak ve tam değer doğrulamasından geçer. Kimlik numarası ve adres alanları önce tam metin alır. Kısmi değer kalırsa mevcut süre sınırı ve tek karakter dizisi tekrarı kullanılır. Düz masaüstü girişinin komut sırası korunur. [iPhone alan tanısı](https://github.com/ersinkoc/WrongForm/actions/runs/49984019116/artifacts/17083954816)
- Yerel doğrulama: 90 hedefli test geçti. İlk girişin yalnız bir karakter bıraktığı senaryoda tam değer, karakter tekrarı sonrasında doğrulandı. ARM64 başlatıcı testi 18 dakikalık süre sınırını denetledi.
- `7420d581` üzerindeki gerçek iOS 16.0 Intel koşusu kimlik ve adres alanlarından geçerek PDF'li formu gönderdi ve bir kalıcı yanıt doğruladı. [Intel form raporu](https://github.com/ersinkoc/WrongForm/actions/runs/49995647055/artifacts/17090241174)
- Aynı commit'in pencereyle açılan Intel koşusu da gerçek iOS 16.0 Safari ile PDF'li bir kalıcı yanıt doğruladı. [Varsayılan Intel koşusunun raporu](https://github.com/ersinkoc/WrongForm/actions/runs/49995637507/artifacts/17090585455)

### P7-T16grao — macOS 26 oturum tekrarında çalışan Safari'yi koru

- [x] Durum
- Bağımlılık: P7-T16gram, P7-T16grai
- Referans: `00 §6`, ADR 1294, ADR 1354, ADR 1361
- Dosyalar: `apps/admin/test/e2e/{company-native-safari.e2e,native-webdriver,native-webdriver.test}.ts`
- Kabul kriterleri: macOS 26 oturumunda iki doğrulanmış tarayıcı bağlantı zaman aşımından sonra çalışan MobileSafari kapatılmaz. Aynı aygıtta yerel sağlık URL'si en fazla 60 saniye süren tek komutla açılmaya çalışılır. Komut sonucu günlüğe kaydedilir ve tek bir son SafariDriver isteği gönderilir. Oturumda adres ve `status: ok` yeniden doğrulanır. macOS 15 kurtarma yolu korunur.
- Yerel doğrulama: 92 hedefli test geçti. Sağlık URL'si komutu başarıyla döndüğünde de hata verdiğinde de üçüncü oturum isteği gönderildi. Her iki durumda yalnız `simctl openurl` çağrıldı ve çalışan Safari yeniden başlatılmadı.
- `34047200` üzerindeki ARM64 koşusunda MobileSafari süreç kimliğini korudu. Yerel sayfayı açma komutundan sonra üçüncü oturum isteği gönderildi ve SafariDriver yine tarayıcı bağlantısında zaman aşımına uğradı. Oturum içi sağlık ve form doğrulaması açık. [SafariDriver tanısı](https://github.com/ersinkoc/WrongForm/actions/runs/49991767872/artifacts/17089561014)
- `79eb86b0` üzerindeki macOS 26 koşusunda oturum isteği Safari örneği oluşmadan zaman aşımına uğradı; çalışan Safari'yi koruyan tekrar mekanizması devreye girmedi. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50709887053/job/156477755522)
- macOS 26 koşusunun SafariDriver günlüğü, oturum isteğinin `safari:useSimulator` ve aygıt kimliğiyle doğru gittiğini ve sürücünün uzak Safari'nin `RWIApplication` sürecini beklerken otuz saniyede zaman aşımına uğradığını gösteriyor; simülatörde `webinspectord` ve MobileSafari çalışırken bağlantı kurulamadı. [Tanı](https://github.com/ersinkoc/WrongForm/actions/runs/50709887053/artifacts/17399934872)

- `2ef2a76a` üzerindeki macOS 26 koşusunda iki oturum isteği zaman aşımına uğradı; çalışan Safari'yi koruyan tekrar mekanizması devreye girdi ama ısıtma komutu `xcrun` çağrısında süre aşımına uğradı ve son oturum isteği `session not created` ile döndü. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50901879019/job/157124163427)
- `18a86232` üzerindeki macOS 26 koşusunda çalışan Safari'yi koruyan tekrar mekanizması devreye girdi: sürücü uzak Safari'ye bağlanamadıktan sonra yeni bir Simulator aygıtında ikinci deneme yapıldı, ikinci denemede de oturum kurulamadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50921315589/job/157190491332)
- `f9e0eeaf` üzerindeki macOS 26 koşusunda çalışan Safari'yi koruyan tekrar mekanizması devreye girdi: ısıtma komutu `status 60` hatasıyla sonuçlandı ve komut sonucu günlüğe yazıldı, tek bir son SafariDriver isteği gönderildi ve oturum kurulamadı. Yeni Simulator aygıtındaki ikinci denemede oturum kuruldu ve form akışı tamamlandı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50930576924/job/157221653899)
- `4b3bbeb4` üzerindeki macOS 26 koşusunda çalışan Safari'yi koruyan tekrar mekanizması yine devreye girdi: iki oturum isteği zaman aşımına uğradı, ısıtma komutu `xcrun` çağrısında süre aşımına uğradı ve komut sonucu günlüğe yazıldı, tek bir son SafariDriver isteği gönderildi ve oturum kurulamadı. Yeni Simulator aygıtındaki ikinci denemede oturum kuruldu, sağlık sayfası oturum içinden doğrulandı ve form akışı tamamlandı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50938625269/job/157248816507) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50938625269/artifacts/17498850988)
- `4b3bbeb4` üzerindeki ikinci macOS 26 koşusunda çalışan Safari'yi koruyan tekrar mekanizması üçüncü kez devreye girdi: iki oturum isteği zaman aşımına uğradı, ısıtma komutu `NSPOSIXErrorDomain` kod 60 ile zaman aşımına uğradı ve komut sonucu günlüğe yazıldı, tek bir son SafariDriver isteği `session not created` ile döndü. Yeni Simulator aygıtındaki ikinci denemede oturum kuruldu, sağlık sayfası oturum içinden doğrulandı ve form akışı tamamlandı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50939420245/job/157251506187) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50939420245/artifacts/17499436946)
- Aynı iki macOS 26 koşusunda ilk aygıt ile taze aygıt arasındaki fark ölçüldü: `50938625269`'da ilk aygıtın izlenmesi 00:53:41'de başlayıp 01:08:02'de sertifikayı kurdu (14m21s), taze aygıt 01:11:06'da başlayıp 01:13:10'da sertifikayı kurdu (2m04s); `50939420245`'te aynı ölçüm 15m02s ve 2m19s. Yavaş ilk aygıtın oturum isteklerine sürücü yanıt vermedi, taze aygıt ise ilk oturum isteğinde bağlandı. macOS 26 imajındaki ilk aygıtın bu yavaş kurulumu, çalışan Safari'yi koruyan kurtarmanın tek başına oturum kuramamasıyla birlikte görünüyor.
- `0d459495` üzerindeki altı macOS 26 koşusu da yeşil kapandı. Beşinde ilk aygıtın ısıtma komutu `xcrun` çağrısında zaman aşımına uğradı (`50947532214`, `50947528150`, `50947772504`, `50949149678`, `50949145780`), birinde ise ısıtma komutu başarıyla döndü (`50947776974`). Altı rapor da ARM64 mimarisini, 390 piksel görünüm genişliğini, tarayıcıdan PDF bırakmayı ve bir kalıcı yanıtı doğruladı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50947772504/job/157279429426) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50947772504/artifacts/17502404382) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50947532214/artifacts/17502142532) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50947528150/artifacts/17502199058) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50949149678/artifacts/17504053758) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50949145780/artifacts/17502784338)
- `0d459495` üzerindeki macOS 26 koşusunda çalışan Safari'yi koruyan tekrar mekanizması ilk kez başarıyla tamamlandı. İlk aygıtta ısıtma komutu `xcrun` çağrısında zaman aşımına uğradı ve oturum kurulamadı; taze aygıtta iki oturum isteği zaman aşımına uğradı, ısıtma komutu başarıyla döndü (`Asked the running MobileSafari to open the loopback health page.`) ve komut sonucu günlüğe yazıldı, tek bir son SafariDriver isteği oturumu kurdu. Sürücü oturum içinden aynı `127.0.0.1` sağlık sayfasını yükleyip adres ve `status: ok` doğrulamasından sonra HTTPS form akışını tamamladı; rapor ARM64 mimarisini, 390 piksel görünüm genişliğini, tarayıcıdan PDF bırakmayı ve bir kalıcı yanıtı doğruladı. macOS 15 kurtarma yolu ayrı koşularda korunuyor. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50947776974/job/157279436917) · [Rapor](https://github.com/ersinkoc/WrongForm/actions/runs/50947776974/artifacts/17501558347)

### P7-T16grap — Intel iPhone provasını temiz aygıtta doğrudan başlat

- [x] Durum
- Bağımlılık: P7-T16grai, P7-T16grag
- Referans: `00 §6`, ADR 1313, ADR 1352, ADR 1362
- Dosyalar: `.github/workflows/native-ios-safari.yml`, `tooling/browser-tests/run-native-ios-safari{.sh,.test.ts}`
- Kabul kriterleri: Yalnız elle seçilen Intel koşusunda ilk temiz aygıt sekiz dakikalık `simctl bootstatus -b` ile başlar. Başarıdan sonra Simulator aynı aygıtla açılır ve macOS 15 için yerel MobileSafari ve sağlık sayfası sırası izlenir. Olası yedek aygıt da tek doğrudan komutla açılır. Varsayılan koşuların açılış sırası ve gerçek iOS 16.0 form kanıtı korunur.
- Yerel doğrulama: 94 hedefli test geçti. İlk ve yedek Intel aygıtları Simulator penceresi açılmadan önce doğrudan başlatıldı. Aygıt hazır olduktan sonra Intel MobileSafari komutu çalıştı.
- `7420d581` üzerindeki elle seçilen Intel koşusunda ilk aygıt yaklaşık üç buçuk dakikada doğrudan açıldı. Safari 16.0 formu tamamladı ve 390 piksel görünümde PDF'li bir kalıcı yanıt doğrulandı. [Intel kanıtı](https://github.com/ersinkoc/WrongForm/actions/runs/49995647055/artifacts/17090241174)

### P7-T16graq — Doğrulanan Intel açılışını varsayılan yap ve macOS 15 ARM64'te dene

- [x] Durum
- Bağımlılık: P7-T16grap, P7-T16grai
- Referans: `00 §6`, ADR 1333, ADR 1362, ADR 1363
- Dosyalar: `.github/workflows/native-ios-safari.yml`, `tooling/browser-tests/run-native-ios-safari{.sh,.test.ts}`
- Kabul kriterleri: Intel ana dal koşusu ve varsayılan elle seçilen Intel koşusu aygıtı `simctl bootstatus -b` ile başlatır. Elle seçilen Intel koşusunda önceki pencere açılışı seçilebilir. Elle seçilen macOS 15 ARM64 koşusu aynı doğrudan açılış seçeneğini Xcode 16.4 ve macOS 15 Safari hazırlığıyla çalıştırabilir. Her mimarinin gerçek iOS 16.0 raporu tarayıcıdan PDF bırakmayı ve bir kalıcı yanıtı doğrular.
- Yerel doğrulama: 95 hedefli test geçti. macOS 15 doğrudan açılışında başarılı ilk ve yedek aygıtlar Safari provasına geçti. Açılış zaman aşımında Simulator penceresi ve Safari açılmadı.
- `f7b10550` üzerindeki ana dal Intel koşusunda doğrudan açılış ve MobileSafari başlangıcı doğrulandı. SafariDriver oturum zaman aşımı nedeniyle bu koşu form aşamasına geçmedi. [Intel koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/49999115413/job/154120816967)
- `f7b10550` üzerindeki doğrudan macOS 15 ARM64 koşusu iOS 16.0 ile MobileSafari'yi açtı ve test sertifikasını kurdu. İki `simctl openurl` bağlantı zaman aşımına uğradığı için SafariDriver başlamadı. [ARM64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/49999128295/job/154120882524)
- `79eb86b0` üzerindeki macOS 15 ARM64 koşusu doğrudan açılış seçeneğini Xcode 16.4 ve macOS 15 Safari hazırlığıyla çalıştırdı: aygıt açıldı, sertifika kuruldu, Safari açıldı ve sağlık sayfası oturum içinden doğrulandı. Tarayıcıdan PDF bırakma ve kalıcı yanıt doğrulaması metin girişi hatası nedeniyle henüz yapılamadı. [ARM64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50710793687/job/156480597465) · [Intel koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50709886251/job/156477749046)
- `a149896f` üzerindeki ARM64 koşusunda doğrudan açılış ve sertifika kurulumu tamamlandı ancak SafariDriver oturumu açılamadı; tarayıcıdan PDF bırakma ve kalıcı yanıt doğrulaması bu koşuda yapılamadı. [ARM64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50755977022/job/156623619700)
- `22dec885` üzerindeki ARM64 koşusunda doğrudan açılış ve sertifika kurulumu tamamlandı, sağlık sayfası MobileSafari'ye açıldı ancak oturum yine kurulamadı; rapor doğrulaması yapılamadı. [ARM64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50896743881/job/157106604477)
- `7503a0ce` üzerindeki ARM64 koşusunda doğrudan açılış ve sertifika kurulumu tamamlandı, sağlık sayfasını açma komutu süre aşımına uğradı ve oturum kurulamadı; rapor doğrulaması yapılamadı. [ARM64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50897959889/job/157110791355)
- `2ef2a76a` üzerindeki ARM64 koşusunda doğrudan açılış ve sertifika kurulumu tamamlandı; sağlık sayfasını açma komutu başarılı oldu ama oturum kurulamadı; rapor doğrulaması yapılamadı. [ARM64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50901873777/job/157124176184)
- `fe6092ec` üzerindeki ARM64 koşusunda doğrudan açılış ve sertifika kurulumu tamamlandı, sağlık sayfası MobileSafari'ye açıldı ancak oturum kurulamadı; rapor doğrulaması yapılamadı. [ARM64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50906772319/job/157140874822)
- `4283b557` üzerindeki ARM64 koşusunda doğrudan açılış ve sertifika kurulumu tamamlandı; çalışan MobileSafari'yi ısıtan komut kendi süresinde kesildi ve oturum `RWIApplication` beklerken zaman aşımına uğradı; rapor doğrulaması yapılamadı. [ARM64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50917949546/job/157179085990)
- `2ef2a76a` üzerindeki elle başlatılan Intel koşusunda da sertifika kuruldu ve iki oturum isteği `RWIApplication` beklerken zaman aşımına uğradı; Intel varsayılan yolunun başarısızlığı da aralıklı ve imaj düzeyinde görünüyor. [Intel koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50901868928/job/157124128297)
- `78e11f09` üzerindeki ARM64 koşusunda doğrudan açılış ve sertifika kurulumu tamamlandı, sağlık sayfası MobileSafari'ye açıldı ancak oturum kurulamadı; rapor doğrulaması yapılamadı. [ARM64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50913727229/job/157164728471)
- `78e11f09` üzerindeki ikinci ARM64 koşusunda doğrudan açılış ve sertifika kurulumu tamamlandı, sağlık sayfasını açma komutu süre aşımına uğradı ve oturum kurulamadı; rapor doğrulaması yapılamadı. [ARM64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50913713368/job/157164678584)
- ARM64 koşusunun SafariDriver günlüğü, oturum isteğinin `safari:useSimulator` ve aygıt kimliğiyle doğru gittiğini ve sürücünün uzak Safari'nin `RWIApplication` sürecini beklerken otuz saniyede zaman aşımına uğradığını gösteriyor; simülatörde `webinspectord` ve MobileSafari çalışırken bağlantı kurulamadı. [Tanı](https://github.com/ersinkoc/WrongForm/actions/runs/50901873777/artifacts/17481824214)
- `ddb58312` üzerindeki ARM64 koşusunda doğrudan açılış ve sertifika kurulumu tamamlandı, çalışan MobileSafari'ye sağlık sayfası başarıyla açıldı ancak oturum kurulamadı; rapor doğrulaması yapılamadı. [ARM64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50907725320/job/157144154163)
- `ddb58312` üzerindeki ikinci ARM64 koşusunda doğrudan açılış ve sertifika kurulumu tamamlandı, sağlık sayfasını açma komutu `NSPOSIXErrorDomain` kod 60 nedeniyle süre aşımına uğradı ve oturum kurulamadı; rapor doğrulaması yapılamadı. [ARM64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50907742473/job/157144210716)
- `8770e30f` üzerindeki ARM64 koşusunda doğrudan açılış ve sertifika kurulumu tamamlandı, sağlık sayfasını açma komutu `xcrun` çağrısında süre aşımına uğradı ve oturum kurulamadı; rapor doğrulaması yapılamadı. [ARM64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50909825494/job/157151349584)
- `4283b557` üzerindeki Intel ana dal koşusunda iOS 16.0 simülatörü veri taşımasında başarısız olduğu için Safari hiç başlamadan durdu; rapor doğrulaması yapılamadı. [Intel koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50917901181/job/157178905361)
- `18a86232` üzerindeki Intel ve ARM64 koşuları her iki mimaride de gerçek iOS 16.0 raporu üretti; iki rapor da tarayıcıdan PDF bırakmayı ve bir kalıcı yanıtı doğruladı. [Intel koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50921224337/job/157190175358) · [Intel raporu](https://github.com/ersinkoc/WrongForm/actions/runs/50921224337/artifacts/17489469961) · [ARM64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50921333132/job/157190548949) · [ARM64 raporu](https://github.com/ersinkoc/WrongForm/actions/runs/50921333132/artifacts/17491828027)

### P7-T16grar — macOS 15 ARM64 doğrudan açılışında sağlık sayfasını SafariDriver ile aç

- [x] Durum
- Bağımlılık: P7-T16grai, P7-T16gram, P7-T16grap
- Referans: `00 §6`, ADR 1354, ADR 1361, ADR 1364
- Dosyalar: `.github/workflows/native-ios-safari.yml`, `tooling/browser-tests/run-native-safari{.sh,.test.ts}`, `apps/admin/test/e2e/company-native-safari.e2e.ts`
- Kabul kriterleri: Yalnız elle seçilen doğrudan macOS 15 ARM64 koşusunda, yerel sağlık denetimi ve test sertifikası kurulumu tamamlanınca SafariDriver oturum isteği gönderir. İlk oturum isteğinden önce `simctl openurl` çalışmaz. Sağlık adresi ve `status: ok` oturum içinden doğrulanır. İki bağlantı zaman aşımında çalışan Safari'yi koruyan son tekrar kullanılır. Mevcut Intel ve macOS 26 yolları korunur.
- Yerel doğrulama: 96 hedefli test geçti. Sürücüye bırakılan gezinmede sertifika kuruldu, önceden `simctl openurl` çağrılmadı ve prova aynı yerel sağlık adresiyle başladı.
- Elle seçilen macOS 15 ARM64 koşusunda test sertifikası kuruldu ve ilk oturum isteğinden önce `simctl openurl` çalışmadı. Bir SafariDriver oturum zaman aşımından sonra tekrar Safari'yi koruyup oturumu kurdu ve sağlık sayfasını oturum içinden doğruladı. Aynı dalın Intel yolu başarıyla çalıştı. [ARM64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50710793687/job/156480597465) · [Intel koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50709886251/job/156477749046)

### P7-T16gs1 — Masaüstü Safari ana sürüm kapsamının koşucu envanterine göre kararlaştırılmasını onayla

- [x] Durum
- Bağımlılık: P7-T16go, P7-T16gp
- Referans: `00 §6`, ADR 1302, ADR 1365, ADR 1661
- Dosyalar: CI ve sürüm iş akışları, masaüstü Safari provası, sürüm kontrol listesi, denetleyici testleri, `docs/adr/1661-evaluate-desktop-safari-coverage-by-runner-inventory.md`, `tooling/release/readiness.ts`, `docs/specs/phases/phase-7-enterprise.md`, `docs/specs/phases/phase-8-ecosystem.md`
- Kabul kriterleri: Karar `/adr` içinde incelenir ve kabul edilir veya reddedilir. Kabul edilen karar `Durum: Kabul edildi` olur ve masaüstü Safari kapsam denetimi ile Faz 7 çıkış kapısı metni aynı commit'te karara uygun hâle gelir. Reddedilen kararda görev açık kalır ve Safari 26 kapsam boşluğu kayıt altında tutulur.
- Doğrulama: Karar `/adr` içinde kabul edildi (revizyon 2). Denetleyici testleri tek sürüm istisnasını, eksik veya yanlış envanteri ve ardışık sürüm koşuluna dönüşü kapsar. [ADR 1661](../../adr/1661-evaluate-desktop-safari-coverage-by-runner-inventory.md)

### P7-T16grf — Aygıtı Simulator uygulamasıyla başlat

- [x] Durum
- Bağımlılık: P7-T16gre
- Referans: `00 §6`, ADR 1294 ve ADR 1313
- Dosyalar: iOS simülatör betiği, açılış testi ve GitHub iş akışı
- Kabul kriterleri: Seçili Xcode'un Simulator uygulaması bu koşunun aygıtını başlatır. Betik aynı aygıtın `Booted` durumuna geçmesini bekler ve yeniden başlatma isteği vermeden hazır oluşunu denetler. Başlatıcının ana dal değişiklikleri gerçek iOS 16.0 provasını tetikler.
- Doğrulama: GitHub'da hem ayrı `simctl boot` hem `bootstatus -b` Simulator ile yarışınca 405 döndü. Yerel testler `Booting` durumundan `Booted` durumuna geçişi ve başarısız veri geçişinde Safari'nin başlatılmadığını doğruladı. [İlk koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49777192449) · [İkinci koşu](https://github.com/ersinkoc/WrongForm/actions/runs/49780133309)
- `4b3bbeb4` üzerindeki Intel koşusunda Simulator penceresi açılmadı; pencere açılış komutu otuz saniyelik sınırına ulaştı ve iş tarayıcı oturumu açılmadan kontrollü olarak sonlandı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50939229788/job/157250862775)

### P7-T16gra — iOS 16.0 katılımcı modüllerini yükle

- [x] Durum
- Bağımlılık: P7-T16grb, P7-T16grd
- Referans: `00 §6`, Faz 3 §2.3, ADR 0335, ADR 1297
- Dosyalar: `apps/runtime`, `apps/server/src/http/runtime-spa*`, katılımcı dağıtım ve tarayıcı testleri
- Kabul kriterleri: Yerel import map bulunmadığında aynı kökenli uyumluluk yolu doğrulanmış uygulama ve eklenti kodunu yükler. Mevcut CSP ile değiştirilmiş veya bütünlüğü tanımlanmamış modüller çalışmaz. Yerel modül yolu, kilitli yayın sürümü, tek React örneği ve katılımcı performans bütçesi doğrulanır.
- Yerel kanıt: Chromium ve WebKit iki yükleme yolunda paketlenmiş formu gönderdi. Bütünlüğü tanımlanmayan uygulama parçası ve değiştirilmiş giriş modülü reddedildi. Üretim paketi 119.924 bayt gzip ve mobil Lighthouse LCP ortancası 754 ms. Gerçek iOS 16.0 doğrulaması P7-T16gr altında izlenir.

### P7-T16gras — Uyumluluk yolunda modül başlatmayı doğrula
- [x] Durum
- Bağımlılık: P7-T16gra, P7-T16gr
- Referans: `00 §6`, ADR 1297, ADR 1418
- Dosyalar: katılımcı modül başlatıcısı ve derlemesi, paketlenmiş test ve iOS CI tanısı
- Kabul kriterleri: Yükleyici doğrulanmış import map ile giriş modülünü açıkça başlatır. Eksik ya da değiştirilmiş bütünlük reddedilir. Başlangıç hatasında yerelleştirilmiş yeniden yükleme eylemi vardır. Mevcut gzip sınırı ve gerçek iOS 16.0 form akışı doğrulanır.
- Yerel kanıt: Chromium paketlenmiş formu yerel ve uyumluluk yollarında gönderdi. Eksik giriş veya bağımlılık bütünlüğü ve değiştirilmiş giriş reddedildi. Yükleme hatasında Türkçe yeniden yükleme eylemi doğrulandı. Geciken yükleme uyarıdan sonra tamamlandı. Üretim JavaScript'i 119.227 bayt gzip, mobil Lighthouse LCP ortancası 755 ms.
- `e2355d63` üzerindeki gerçek iOS 16.0 Safari koşusu 390 piksel görünümde PDF’yi tarayıcıdan bıraktı ve bir kalıcı yanıt doğruladı. Aynı commit’in CI ölçümü 115.307 bayt gzip ve 762 ms mobil Lighthouse LCP ortancası kaydetti. [iPhone raporu](https://github.com/ersinkoc/WrongForm/actions/runs/50246263020/artifacts/17203474014) · [Paket ölçümü](https://github.com/ersinkoc/WrongForm/actions/runs/50246244974/artifacts/17204951716)

### P7-T16grat — iPhone provasındaki doğrulanmış metin başlangıcını tamamla

- [x] Durum
- Bağımlılık: P7-T16graj
- Referans: `00 §6`, ADR 1304, ADR 1346, ADR 1421
- Dosyalar: `apps/admin/test/e2e/native-webdriver{.ts,.test.ts}`
- Kabul kriterleri: İkinci deneme sonrasında belgede ve odakta kalan iPhone alanı beklenen değerin boş olmayan başlangıcını içeriyorsa, imleç sonda doğrulanır. En fazla 32 eksik karakter bir kez yerel WebDriver tuşlarıyla gönderilir. Boş, uyuşmayan veya odağı kaybolan alan için ek tuş gönderilmez. Provaya yalnız tam değer eşleşirse devam edilir.
- Yerel kanıt: 93 WebDriver ve simülatör başlatıcı testi geçti. Beklenen başlangıç korundu, eksik boşluk yerel Space tuşuyla gönderildi ve yanlış başlangıçta ek tuş gönderilmedi.

### P7-T16grb — Katılımcı ve ortak tarayıcı derleme hedefini sabitle

- [x] Durum
- Bağımlılık: P7-T16gj
- Referans: `00 §6`, Faz 3 §2.3, ADR 0071, ADR 1298
- Dosyalar: `apps/runtime/vite.config.ts`, `tooling/browser-assets/src/cli.ts`
- Kabul kriterleri: İki üretim derlemesi iOS 16.0 JavaScript hedefini kapsar. Doğrulanmış ortak modüller tek React örneğiyle açılır. Katılımcı uygulaması 120.000 bayt gzip ve mobil LCP sınırlarını karşılar.
- Doğrulama: Her iki üretim derlemesi ve ortak React modüllerinin tarayıcı testi geçti. Katılımcı JavaScript'i gzip ile 108.137 bayt. Üç mobil Lighthouse gezinmesinde ortanca LCP 754,3 ms.

### P7-T16grc — iOS 16.0'da imzalı adres ve yönlendirme makbuzunu aç

- [x] Durum
- Bağımlılık: P7-T16grb
- Referans: `00 §6`, Faz 3 §2.3, ADR 0369, ADR 1178 ve ADR 1299
- Dosyalar: `packages/sdk-js/src/{schemas.ts,index.test.ts}`
- Kabul kriterleri: `URL.canParse()` olmadığında SDK doğrulanmış HTTP ve HTTPS makbuzlarını ve imzalı dosya adreslerini işler. Bozuk ve göreli adresler geçersiz yanıt sayılır. İmzalı adrese katılımcı oturum bilgisi gönderilmez.
- Doğrulama: `URL.canParse()` devre dışı bırakıldığında eski SDK geçerli makbuzu reddetti. Düzeltmeden sonra iki geçerli makbuz, üç geçersiz adres ve imzalı medya isteği sınandı. 47 SDK testi geçti.

### P7-T16grd — Katılımcı paketinde kullanılmayan şemaları ayıkla

- [x] Durum
- Bağımlılık: P7-T16grb
- Referans: `00 §6`, Faz 3 §2.3 ve ADR 1300
- Dosyalar: `apps/runtime/vite.config.ts`, `apps/runtime/src/build/pure-schema-initializers{,.test}.ts`
- Kabul kriterleri: Yalnız çalışma alanının derlenmiş VLD şema tanımları ayıklamaya adaydır. Uygulama doğrulamaları, gönderim ve mobil Lighthouse bütçesi geçer. Paket daha az JavaScript baytı taşır.
- Doğrulama: İki derleme dönüştürme testi ve beş PostgreSQL katılımcı akışı geçti. Paket 101.861 bayt gzip, ortanca mobil LCP 754,5 ms. İzole Chromium ve WebKit denemesinde küçültülmüş uyumluluk yükleyicisiyle toplam 118.556 bayt gzip ölçüldü. İki tarayıcı eksik veya değiştirilmiş modülleri reddetti.

### P7-T16gs — Paket provasında yeniden başlatma durumunu doğrula

- [x] Durum
- Bağımlılık: P7-T16ef
- Referans: `§2.9`, ADR 1226, ADR 1292
- Dosyalar: `deploy/smoke.sh`
- Kabul kriterleri: Yalnız geçici prova projesinin konteynerleri yeniden oluşur. Aynı adlandırılmış birimler, kurulum dosyası özetleri ve ikinci giriş doğrulanır. Eşzamanlı SMTP ve WebAuthn provalarında her proje bağımsız çalışır.
- Doğrulama: Paketli SMTP ve WebAuthn provaları aynı imajla ayrı Compose projelerinde yeniden oluşturuldu ve ikinci girişler geçti. İlk giriş her iki kurulumda 23 saniye sürdü. Genel doğrulamada 3.026 test geçti.
- GitHub'da paketli SMTP ve WebAuthn adımı iki eşzamanlı kurulumla geçti. [Dağıtım koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/48618086423/job/149408486925)

### P7-T16gt — Özel dosya indirmesinde depolama kesintisini bildir

- [x] Durum
- Bağımlılık: P3-T05b2d2, P7-T16av
- Referans: §2.9, `07 §4.6`, ADR 1309 ve ASVS V16.5.2
- Dosyalar: özel dosya yanıtı, HTTP testi ve ASVS kanıtı
- Kabul kriterleri: Depo üstverisi veya dosya akışı açılırken bağımlılık hatası alan yetkili indirme isteği, önbelleksiz `503` döndürür. Dosya, depo ve anahtar ayrıntıları yanıta eklenmez. Depo nesnesi bulunamadığında mevcut `404` davranışı uygulanır. Depo geri geldiğinde indirme ve bayt aralığı tekrar çalışır.
- Doğrulama: Düzeltme öncesi üç kesinti senaryosu `500` döndürdü. Düzeltme sonrası 26 odaklı test ve üç PostgreSQL indirme senaryosu geçti. Korumalı akışta ham depoya geçmeden tekrar denenebildiği doğrulandı.

### P7-T16gu — Birleşik SMTP ve PDF provasında renderer profilini kullan

- [x] Durum
- Bağımlılık: P7-T16gh
- Referans: Faz 4 §2.2, ADR 0476, ADR 1316
- Dosyalar: `deploy/smoke.sh`, birleşik tarayıcı provası
- Kabul kriterleri: Operatörün belirttiği geçici seccomp profili yalnız SMTP ve PDF provasının renderer hizmetine uygulanır. Prova kendi kaynaklarını temizler. Paketli uygulama onay e-postası ve doğrulanabilir A4 PDF üretir.
- Doğrulama: Varsayılan yerel Docker profili Chromium başlangıcında durdu. ADR 0476 profili yalnız geçici renderer hizmetine uygulandığında paketli SMTP ve PDF provası, yeniden başlatma ve giriş dahil, geçti. Renderer ayrıcalıksız kullanıcıyla, salt okunur kökle ve yayımlanmış port olmadan çalıştı. Örnek özel belge tek sayfalık A4 olarak okundu.

### P7-T16gv — Korunan doğrulama kaydıyla PDF baskısını sürdür

- [x] Durum
- Bağımlılık: P7-T06, P7-T16gh
- Referans: Faz 4 §2.3, `05 §2`, ADR 1317
- Dosyalar: `apps/server/src/services/documents/print-model{.ts,.test.ts}`
- Kabul kriterleri: Açık ve şifreli doğrulama kanalları birlikte bulunabilen yanıt arşivlenebilir. Baskı kuralları mevcut açık kanal değerini alır. Şifreli kanal `null` olur ve baskı modeli anahtar okumaz. Paketlenmiş iş akışı doğrulanmış yanıttan özel PDF üretir.
- Doğrulama: Regresyon testi önce şifreli e-posta kaydında ayrıştırma hatası verdi. Düzeltmeden sonra aynı test açık telefonun korunduğunu ve şifreli e-postanın `null` olduğunu doğruladı. Paketli provadaki on satın alma işinin PDF kayıtlarının tümü hazır duruma ulaştı ve özel indirme denetimleri geçti.

### P7-T16gw — PostgreSQL imajını temiz Docker istemci yapılandırmasıyla çek

- [x] Durum
- Bağımlılık: P7-T16cg
- Referans: `02 §9`, ADR 1338
- Dosyalar: `.github/workflows/ci.yml`, test konvansiyonları
- Kabul kriterleri: Yalnız PostgreSQL HTTP gecikme işinin Compose başlangıcı boş bir geçici Docker istemci dizini kullanır. Aynı genel PostgreSQL imajı ve ölçümler korunur. İmaj çekme hatası işi durdurur.
- Yerelde imaj yeniden çekildi ve migration ile kiracı izolasyonu geçti. GitHub koşucusu aynı imajı çekti ve iki ölçümü tamamladı. 100 alanlı gönderimin p95 süresi 64 ms, 1.000 formluk kütüphanenin en yavaş sayfası 211 ms oldu. Her iki eşik 300 ms. [CI](https://github.com/ersinkoc/WrongForm/actions/runs/49900414416/job/153785510447)

### P7-T16gx — Genel imaj kullanan CI işlerinde temiz Docker yapılandırmasını kullan

- [x] Durum
- Bağımlılık: P7-T16gw
- Referans: `02 §9`, ADR 1339
- Dosyalar: `.github/actions/setup-public-docker/action.yml`, `.github/workflows/ci.yml`, test konvansiyonları
- Kabul kriterleri: Altı genel imaj işi Docker çalıştırmadan önce iş başına temiz bir istemci dizini oluşturur. Compose ile doğrudan Docker komutları aynı ayarı kullanır. İşler mevcut imajlarını çekip mevcut kabul kontrollerini tamamlar.
- GitHub doğrulaması: Altı iş tanımından açılan 12 işin tamamı temiz Docker yapılandırmasını kullandı ve mevcut kabul kontrollerini geçti. İki PostgreSQL parçası, dört editör parçası, gecikme, Compose dağıtımı, atanmış veritabanı, iki Keycloak protokolü ve PDF görsel denetimi başarılı oldu. [CI](https://github.com/ersinkoc/WrongForm/actions/runs/49901985084)

### P7-T16gy — Linux tarayıcı provalarını birlikte çalıştır
- [x] Durum
- Bağımlılık: P7-T16gj, P7-T16gx
- Referans: §2.9, `00 §6`, ADR 1479
- Dosyalar: `.github/workflows/ci.yml`
- Kabul kriterleri: Paketli Chrome/Edge/Playwright matrisi ve yerel Firefox sürüm provası, aynı uygulama imajını ayrı geçici kurulumlarda eşzamanlı kullanır. Her iki koşu tamamlanmadan adım başarı bildirmez. İki raporun mevcut dosya adları, tarayıcı ve sürüm kapsamı korunur. Her iki koşunun tanı çıktısı başarısızlıkta da görünür.
- Doğrulama: `5f732276` imajıyla iki paralel yerel prova 204,25 saniyede tamamlandı. İndirmeler önceden yapıldı. Matris 12, yerel Firefox dört senaryoda paylaşılan ve atanmış depolama üzerinde toplam 32 kaydedilmiş yanıtı doğruladı. Benzetilen matris, Firefox ve kurulum hatalarının her biri çıkış kodu 1 ile döndü ve iki koşunun tanısı görüntülendi. `actionlint`, genel `pnpm verify` ve ayrı konteynerdeki üç eklenti CLI testi geçti.

### P7-T16gz — Girdi doğrulama ve çıktı kodlama kanıtlarını eşleştir
- [x] Durum
- Bağımlılık: P7-T16x
- Referans: §2.9, ADR 1129, ADR 1171, ADR 1480
- Dosyalar: `docs/security/asvs.md`, `apps/server/src/services/ai/digitize/docx-text.test.ts`
- Kabul kriterleri: ASVS 5.0.0 kapsamındaki bağlama özgü kodlama, URL politikası, şablon, SMTP ve XML kontrolleri gerçek sınamalarına bağlanır. Paketlenmeyen protokoller gerekçeyle ayrılır. Word XML’inde belge türü bildirimi reddedilir, normal paragraf okunur. Üretilen Seviye 2 tablosu sabit katalogla doğrulanır.
- Doğrulama: Yedi gereksinime kapsamlı kanıt bağlandı ve dört uygulanabilirlik kararı paketlenmiş dağıtım envanteriyle kaydedildi. Sabit OWASP kataloğuna karşı tablo denetimi, 88 hedefli test, 18 PostgreSQL senaryosu, genel `pnpm verify` ve ayrı konteynerdeki üç eklenti CLI testi geçti. [ASVS listesi](../../security/asvs.md#level-2-checklist)

### P7-T16ha — Kriptografik anahtarları ve yaşam döngüsünü belgeye bağla
- [x] Durum
- Bağımlılık: P7-T16gz
- Referans: §2.9, `02 §11`, ADR 0933, ADR 1123, ADR 1481
- Dosyalar: `docs/security/{cryptography,asvs}.md`, güvenlik konvansiyonları, kurulum rehberi, `packages/kernel/src/identity/session-tokens.test.ts`
- Kabul kriterleri: Paketlenmiş anahtarların kullanım kapsamı, dosya ve veri şifreleme farkı, kurulum geri yüklemesi, kuruluş anahtarı döndürme ve harici sertifika sorumluluğu kaynaklara bağlanır. ASVS kapsam sınırları kaydedilir. Sabit sentetik vektör token özeti ve CSRF türetimini doğrular. Kabul edilen token dolgusuz 32 bayt Base64url biçimindedir.
- Doğrulama: Sabit kataloğa karşı ASVS liste denetimi ve yerel belge bağlantıları doğrulandı. 44 hedefli test, genel `pnpm verify` kapsamında 3.382 test ve ayrı konteynerdeki üç eklenti CLI testi geçti. [Kriptografi envanteri](../../security/cryptography.md)

### P7-T16hb — Kaynak tüketimi ve render kuyruğunu doğrula
- [x] Durum
- Bağımlılık: P7-T16ha, P4-T02c
- Referans: §2.9, `00 §6`, ADR 0477, ADR 1484
- Dosyalar: `docs/security/{resource-budgets,asvs}.md`, kurulum rehberi, `apps/renderer/test/job-slots.test.ts`
- Kabul kriterleri: Yüksek maliyetli işlemlerin kuyruk, sorgu sınırı, zaman aşımı ve izleme yolları kaynaklarıyla belgelenir. Dolu render kuyruğu yeni işi reddeder. Bekleyen iptal sıradan kalkar, boşalan yer yeniden kullanılabilir ve başlamamış iş çalışmaz. ASVS kapsamı mevcut kanıtlarla belirtilir.
- Doğrulama: Sabit kataloğa karşı ASVS liste denetimi ve yerel belge bağlantıları geçti. Poppler dahil 30 hedefli test, iki PostgreSQL dışa aktarma senaryosu, genel `pnpm verify` kapsamında 3.385 test ve ayrı konteynerdeki üç eklenti CLI testi geçti. [Kaynak sınırları](../../security/resource-budgets.md)

### P7-T16hc — Anlık dışa aktarma kuyruğuna kabulü sınırla
- [x] Durum
- Bağımlılık: P7-T16hb, P3-T10c2c1
- Referans: §2.9, `07 §4.6`, ADR 0440, ADR 1485
- Dosyalar: Dışa aktarma HTTP ucu, ortak istek sınırı ve PostgreSQL senaryoları, API ve güvenlik belgeleri
- Kabul kriterleri: Anlık POST, kuruluş ve kimlik başına on dakikada 12 isteği kabul eder. Sınırdan sonraki POST, `429` ve `Retry-After` döndürür ve bir iş veya olay yazmaz. Kabul edilen tekrar aynı işi döndürür. Kuruluşlar, API anahtarları, iş okuma ve zamanlanmış dışa aktarma kendi kapsamlarında kalır.
- Doğrulama: Gerçek HTTP ve PostgreSQL senaryosu sınırı, tekrar kaydını, OpenAPI başlığını ve reddin ardından değişmeyen iş ve outbox sayılarını doğruladı. Atanmış hedefin sayacı birincilde kaldı. Dokuz PostgreSQL testi, genel `pnpm verify` kapsamında 3.385 test ve ayrı konteynerdeki üç eklenti CLI testi geçti.

### P7-T16hd — OIDC kimlik belirtecini yapılandırılmış istemciye bağla
- [x] Durum
- Bağımlılık: P7-T16ca, P7-T16hc
- Referans: §2.1, §2.9, `07 §4.1`, ADR 0816, ADR 1487
- Dosyalar: `auth-oidc` protokolü, kimlik iddiası denetimi ve OIDC PostgreSQL senaryosu, API ve güvenlik belgeleri
- Kabul kriterleri: Tek hedefin iki geçerli gösterimi aynı istemciye bağlanır. Eksik, çoklu ya da farklı hedef ile farklı yetkili taraf kimlik üretmez. Normal giriş, kuruluş sınırları ve rol eşleme çalışır. ASVS tablosu uygulamanın ve dış sağlayıcının doğrulama kapsamını yansıtır.
- Doğrulama: 11 hedefli test, gerçek Keycloak giriş provası, OIDC eklenti uyumluluğu ve genel `pnpm verify` kapsamında 3.401 test geçti. Ayrı konteynerdeki üç eklenti CLI testi ve sabit OWASP kataloğuna karşı ASVS liste denetimi de geçti.

### P7-T16he — Tarayıcı matrisinde yeniden açılan taslağı doğrula
- [x] Durum
- Bağımlılık: P7-T16gy
- Referans: §2.9, `00 §6`, ADR 1479, ADR 1488
- Dosyalar: `apps/admin/test/e2e/company-{browser-matrix,editor}.e2e.ts`
- Kabul kriterleri: Tarayıcının yeniden yükleme sırasında aldığı taslak, sunucuda doğrulanmış revizyonu ve düzenlenen aynı alan kimliğini içerir. Alanın çizilmesi mevcut editör süresiyle beklenir. Başarısızlık aşama, tarayıcı, yerleşim ve ilgili revizyonu tanımlar. Paketli tarayıcı ve depolama kapsamı doğrulanır.
- Doğrulama: Temiz `10af4e26` kaynak ağacından oluşturulan tek imajda Linux matrisi ve yerel Firefox 16 senaryoda 32 yanıtı doğruladı. Edge 6,5 saniye geciken taslağı iki yerleşimde de açabildi. Kontrollü eski taslak revizyonu, tarayıcı ve yerleşim bilgisiyle reddedildi. Genel `pnpm verify` ikinci koşuda 3.401 testle geçti. Ayrı konteynerdeki üç eklenti CLI testi geçti.

### P7-T16hf — Paketli formda e-posta doğrulamasının aşamalarını ayırt et
- [x] Durum
- Bağımlılık: P7-T16gj, P7-T16he
- Referans: §2.9, `00 §6`, `07` katılımcı doğrulama uçları, ADR 1489
- Dosyalar: `apps/admin/test/e2e/company-{browser-matrix,form}.e2e.ts`
- Kabul kriterleri: Playwright akışı önce adresin iletişim kutusuna yansıdığını, ardından kod isteğinin HTTP 204 döndürdüğünü ve kod alanının açıldığını doğrular. Test postasını yalnız bu aşamalar geçince bekler. Matris hatası tarayıcı, depolama yerleşimi ve masaüstü veya mobil aşamasını belirtir. Kod ve oturum kanıtı tanıya yazılmaz.
- Doğrulama: Paketli Linux matrisi ortak ve atanmış yerleşimlerde 12 senaryoda 24 yanıt kaydetti. Kontrollü Edge koşusunda HTTP 503 anında raporlandı ve Mailpit sorgusu yapılmadı. Genel `pnpm verify` kapsamında 3.401 test ve ayrı konteynerdeki üç eklenti CLI testi geçti.

### P7-T16hg — Bağlama özgü yerel parolaları reddet
- [x] Durum
- Bağımlılık: P7-T05za, P7-T16hf
- Referans: §2.2, `07 §4.1`, ADR 0951, ADR 1185, ADR 1490
- Dosyalar: çekirdek parola yazma ve kurulum yolları, yerelleştirilmiş yönetim mesajları, PostgreSQL kimlik testleri ve ASVS kanıtı
- Kabul kriterleri: Kurulum, değişiklik ve kurtarma, belgelenen yerel sözcüklerle tam eşleşmeye `422` döndürür. Reddedilen işlem parola, oturum veya kurtarma kanıtını tüketmez. Başarılı giriş aynı parola baytlarını doğrular. İhlal kataloğu gerekmez.
- Doğrulama: 41 hedefli çekirdek ve PostgreSQL testi, iki yönetim Chromium testi ve sabit katalogla ASVS denetimi geçti. Genel `pnpm verify` kapsamında 3.401 test ve ayrı konteynerdeki üç eklenti CLI testi geçti. ASVS 6.1.2 ve 6.2.11 için uygulama kanıtı kaydedildi.

### P7-T16hh — OIDC dönüşünün belge gezinmesi olduğunu doğrula
- [x] Durum
- Bağımlılık: P7-T16hd, P7-T16hg
- Referans: §2.1, §2.9, `07 §4.1`, ADR 0821, ADR 1141, ADR 1491
- Dosyalar: OIDC dönüş ucu, PostgreSQL OIDC ve Keycloak senaryoları, API ve güvenlik belgeleri
- Kabul kriterleri: HEAD, `405` ve `Allow: GET` döndürür. Fetch Metadata mevcutsa dönüş `navigate` ve `document` değerlerini birlikte gerektirir. Uygun olmayan bağlam `403` döndürür ve tarayıcı çerezi üretmez veya silmez. Gerçek sağlayıcıdan normal gezinme ve yeniden doğrulama başarılıdır. Başlıksız istemcide mevcut kanıt doğrulaması çalışır.
- Doğrulama: Beş odaklı PostgreSQL testi ve gerçek Keycloak/Chromium giriş ve yeniden doğrulama provası geçti. Sabit ASVS kataloğu, genel `pnpm verify` kapsamında 3.401 test ve ayrı üç eklenti CLI testi doğrulandı.

### P7-T16hi — Zamanlanmış dışa aktarma kabulünü iş birikimine göre sınırla
- [x] Durum
- Bağımlılık: P7-T16hc, P3-T10c3a2
- Referans: §2.9, `07 §4.6`, ADR 0443, ADR 1074, ADR 1493
- Dosyalar: zamanlanmış dışa aktarma işçisi, çekirdek indeks migration’ı ve Drizzle tanımı, PostgreSQL senaryosu, API ve işletim belgeleri
- Kabul kriterleri: Bir kuruluşun kuyruktaki ve çalışan işleriyle yeni alıcı grubu toplam 100 işi aşarsa program ilerlemez ve kısmi iş veya olay yazılmaz. Kapasite açılınca sonraki tur programı bir kez ilerletir. Eşzamanlı programlar aynı kapasiteyi iki kez kullanamaz. Paylaşılan ve atanmış yerleşimler aynı kuralı uygular.
- Doğrulama: İki depolama yerleşimi dahil 11 hedefli test geçti. 0206 yükseltme provası 0207 indeksini mevcut kuyruk kaydını koruyarak bir kez uyguladı. Sabit ASVS kataloğu, genel `pnpm verify` ve ayrı üç eklenti CLI testi doğrulandı.

### P7-T16hj — Kuruluşun eşzamanlı AI sağlayıcı çağrılarını sınırla
- [x] Durum
- Bağımlılık: P7-T16hi, P5-T12
- Referans: §2.9, `07 §4.8`, ADR 1494
- Dosyalar: AI geçidi, kota ve hata sözleşmesi, yönetim mesajları, PostgreSQL indeks migration’ı ve kabul testleri
- Kabul kriterleri: Aynı kuruluşta dört etkin sağlayıcı denemesi ayrılabilir. Beşinci çağrı sağlayıcıya ulaşmadan `ai.busy` döndürür ve kullanım kaydı yazmaz. Kuruluş anahtarı muafiyetinde de sınır uygulanır. Biten veya iptal edilen deneme hemen yer açar. Süresi geçmiş rezervasyon yeni çağrıyı engellemez. Diğer kuruluşların kapasitesi ayrıdır.
- Doğrulama: 41 hedefli test PostgreSQL yarışlarını, HTTP ve SSE yanıtlarını ve sağlayıcı zaman aşımını kapsadı. 0207 yükseltme provası mevcut rezervasyonu koruyarak 0208 indeksini bir kez uyguladı. Sabit ASVS kataloğu, genel `pnpm verify` kapsamında 3.402 test ve ayrı üç eklenti CLI testi doğrulandı.

### P7-T16hk — Kurulum kapasitesi raporunu aday commit’e bağla
- [x] Durum
- Bağımlılık: P7-T16gi, P7-T16gia
- Referans: `00 §6`, ADR 1281, ADR 1496, 1.0 çıkış kontrol listesi
- Dosyalar: PostgreSQL kapasite provası, sürüm raporu denetleyicisi, işletim kılavuzu
- Kabul kriterleri: Tam raporun commit’i adayla eşleşir ve prova temiz kaynakta başlayıp biter. Denetleyici gerçek satır sayımlarını, yirmişer ham örneği ve 500 ms P95 eşiğini doğrular. Küçük prova, disk tahmini ve kimliği doğrulanamayan geçmiş rapor aday kabulü yerine geçmez.
- Doğrulama: 40.000 yanıtlık PostgreSQL 19.0 provası ilk sayfa için 21,33 ms ve devam sayfası için 22,16 ms P95 üretti. Denetleyici küçük ve geçmiş tam raporların ölçümlerini yeniden hesaplayıp aday kabulünü açık bıraktı. Yedi odaklı test, genel `pnpm verify` kapsamında 3.406 test ve ayrı üç eklenti CLI testi geçti.

### P7-T16hl — Helm yükseltme kanıtını aday imaj özetlerine bağla
- [x] Durum
- Bağımlılık: P7-T16gg, P7-T16hk
- Referans: §2.8, ADR 1279, ADR 1497, 1.0 çıkış kontrol listesi
- Dosyalar: Helm yükseltme raporu, sürüm kanıtı denetleyicisi ve işletim kılavuzu
- Kabul kriterleri: Rapor beklenen önceki ve aday depo özetlerini, aday commit’ini ve iki ayrı imajın kümede gözlenen kimliklerini içerir. Her iki tarafta iki API ve bir işçi kimliği doğrulanır. İki HTTP ucu yükseltme boyunca hatasızdır. Yayın, eski yanıt, yeni yanıt ve migration kayıtları değerlendirilir. Etiketli geliştirme provası aday kabulü yerine geçmez.
- Doğrulama: Yerel `5f732276` imajına depo özetleriyle yapılan yükseltmede her uç 164 yükseltme isteğini hatasız karşıladı. 12 migration eklendi, önceki ve yeni yanıtlar doğrulandı. Denetleyici ham raporu kabul etti. Üç hedefli test, genel `pnpm verify` ve ayrı üç eklenti CLI testi geçti. [Yerel Kind provası](../../operations/evidence/helm-upgrade-5f732276-runtime-ids.json)

### P7-T16hm — AI ayarlarında sağlayıcı bağlantı denetimini sınırla
- [x] Durum
- Bağımlılık: P7-T16hj, P5-T01c
- Referans: §2.9, `07 §4.8`, ADR 1499
- Dosyalar: AI ayar uçları, PostgreSQL entegrasyon testleri, API ve güvenlik belgeleri
- Kabul kriterleri: Yalnız yetkili ve geçerli bağlantı denetimleri bütçeyi tüketir. Kuruluşun varsayılan, özellik ve yedek hedefleri tüm API kopyalarında dakikada 12 çağrı paylaşır. Kalan istekler sağlayıcıya ulaşmadan `429` ve `Retry-After` alır. Bağlantı denetimi AI kullanım kaydı yazmaz.
- Doğrulama: İki API kopyasındaki eşzamanlı denemeler aynı on iki çağrı bütçesini kullandı. Fazla iki istek sağlayıcıya ulaşmadan reddedildi. Kullanım kayıtları değişmedi. Beş PostgreSQL senaryosu, sabit ASVS katalog denetimi, genel `pnpm verify` kapsamında 3.411 test ve ayrı üç eklenti CLI testi geçti.

### P7-T16hn — Yetki değişince yönetim görünümünü yenile
- [x] Durum
- Bağımlılık: P7-T16bh
- Referans: §2.2, `07 §4.1`, ADR 1155, ADR 1183, ADR 1501
- Dosyalar: yönetim oturum izleyicisi, Chromium senaryoları ve ASVS kanıtı
- Kabul kriterleri: Aynı hesap ve kuruluşta kuruluş veya çalışma alanı izinleri değişirse sekme doğrulaması eski belgeyi açık diyaloglarla birlikte gizler ve yönetim kabuğunu yeniden kurar. Eşdeğer izin kümelerinin sırası yenilemeyi tetiklemez. Paketli uygulama bekleyen sekmede gerçek rol değişikliğini olağan profil doğrulamasıyla gösterir.
- Doğrulama: Üç Chromium regresyonu önce eski görünümle kaldı, düzeltmeden sonra kabuğu yeniden kurdu. Eşdeğer izin sırası mevcut görünümü korudu. Paketli Chromium ve PostgreSQL senaryosu gerçek rol değişikliğinden sonra sayfayı elle yenilemeden yeni yetkili görünümü açtı. Sabit ASVS katalog denetimi, 16 odaklı Chromium testi, genel `pnpm verify` kapsamında 3.415 test ve ayrı üç eklenti CLI testi geçti.

### P7-T16ho — AI üretimindeki model kataloğu sorgularını sınırla
- [x] Durum
- Bağımlılık: P7-T16hj, P7-T16hm, P5-T01a
- Referans: §2.9, `07 §4.8`, ADR 1503
- Dosyalar: AI geçidi, kurulum bağlantısı, yönetim hata eşlemeleri, PostgreSQL doğrulaması ve güvenlik belgeleri
- Kabul kriterleri: Görsel ve yerel model denetimleri API ve işçi kopyaları arasında kuruluş başına kayan bir dakikada 60 katalog çağrısı paylaşır. Yeni çağrı öncesi bütçe denetlenir. Sınır sağlayıcıya çağrı veya yeni token rezervasyonu yapmadan `rate_limited` döndürür. Aynı sağlayıcı yedeği mevcut kataloğu kullanır. Katalog gerektirmeyen istek ve ayarlardaki manuel bağlantı denetimi ayrı kalır.
- Doğrulama: İki bağımsız geçit PostgreSQL’deki son hakkı eşzamanlı istedi. Tek katalog okundu ve iki isteğin hiçbiri token rezervasyonu yazmadı. Ardından katalog gerektirmeyen metin isteği tamamlandı. Aynı sağlayıcı yedeği ve iptal sınandı. 35 odaklı test, sabit ASVS katalog denetimi, genel `pnpm verify` kapsamında 3.415 test ve ayrı üç eklenti CLI testi geçti.

### P7-T16hp — Masaüstü SafariDriver bağlantı zaman aşımını bir kez yeniden dene
- [x] Durum
- Bağımlılık: P7-T16go, P7-T16grr, P7-T16he
- Referans: `00 §6`, ADR 1289, ADR 1328, ADR 1504
- Dosyalar: yerel WebDriver istemcisi ve komut düzeyi testleri
- Kabul kriterleri: Masaüstü SafariDriver ilk istekte hem `session not created` hem `RWIApplication` bağlantı zaman aşımı döndürürse aynı oturum isteği bir kez yeniden gönderilir. Belirsiz ağ hatasında ve oturum açıldıktan sonra yeniden deneme yapılmaz. İkinci başarısızlık koşuyu durdurur. Firefox ve iPhone'un kendi başlangıç akışları korunur. Başarı için gerçek uygulama akışı ve kaydedilen yanıt gerekir.
- Doğrulama: Intel CI hatasından alınan WebDriver yanıtıyla iki masaüstü testi önce başarısız oldu ve düzeltmeden sonra geçti. İkinci başlangıç hatası, belirsiz ağ hatası ve oturum içindeki hata koşuyu durdurdu. Odaklı testler, genel `pnpm verify` kapsamında 3.421 test ve ayrı üç eklenti CLI testi geçti. Yerel WebDriver testleri iki başlıca Safari sürümü için ürün akışı kanıtının yerine geçmez.

### P7-T16hq — iOS başlatıcısının zaman aşımı sonucunu koru
- [x] Durum
- Bağımlılık: P7-T16grae, P7-T16grag, P7-T16grai
- Referans: `00 §6`, ADR 1349, ADR 1352, ADR 1511
- Dosyalar: iOS simülatör başlatıcısı ve komut düzeyi testleri
- Kabul kriterleri: Süresi dolan komutun süreç grubuna sinyal gönderimi `EPERM` veya `ESRCH` döndürürse yalnız komutun doğrudan süreci hedeflenir. İzlenen çıktı kapanır ve 124 korunur. Başarısız pencere açılışı Safari provasına geçmez. Yalnız koşunun aygıtı temizlenir.
- Doğrulama: Intel koşusundaki `EPERM` yerel regresyonda canlandırıldı. Başlatıcı 124 döndürdü, doğrudan komutu durdurdu ve yalnız test aygıtını kapatıp sildi. 109 hedefli başlatıcı ve WebDriver testi geçti. [Intel koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50248200638/attempts/1)

### P7-T16hr — iPhone doğrulama kodunu odaklı alanda denetle
- [x] Durum
- Bağımlılık: P7-T16hf, P7-T16grat
- Referans: `00 §6`, ADR 1346, ADR 1421, ADR 1515
- Dosyalar: yerel katılımcı tarayıcı provası ve WebDriver testleri
- Kabul kriterleri: E-posta doğrulama kodu etkin tek kullanımlık alana yerel tuşlarla girilir. Kodun tamamı eşleşmeden onay düğmesi çalıştırılmaz. Başarısız giriş ayrı aşamada ve yalnız alan durumu ile uzunluklarla raporlanır.
- Doğrulama: 110 odaklı WebDriver ve tarayıcı başlatıcı testi geçti. Hatalı kod girişinde onay tuşu kullanılmadı ve ayrı tanı aşaması kaydedildi. [Önceki iOS koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50253806925/job/154995307563)

### P7-T16hs — iPhone adres provasındaki eksik yerel yazımı tamamla

- [x] Durum
- Bağımlılık: P7-T16hr, P7-T16grat
- Referans: `00 §6`, ADR 1516
- Dosyalar: `apps/admin/test/e2e/native-webdriver{.ts,.test.ts}`
- Kabul kriterleri: Odaktaki alanın doğrulanmış metin başlangıcı her denemede en fazla 32 yerel tuşla tamamlanabilir. İkinci denemede temizleme metin bırakırsa seçili metin tek yerel Backspace ile silinir. Alan boş, bağlı ve odakta kalırsa yeniden yazılır. Adresin tamamı doğrulanmadan form ilerlemez.
- Gözlem: iOS 16.0 ikinci koşuda e-posta doğrulamasını geçti. Adres alanı temizleme sonrasında beş karakter tuttu. [GitHub koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50257199800/attempts/2)
- Doğrulama: 113 odaklı WebDriver ve tarayıcı başlatıcı testi geçti. İlk denemedeki tam başlangıç yerel Space dâhil tuşlarla tamamlandı. Başarısız silmede yeni karakter gönderilmedi. Paketli iOS 16.0 akışı ayrı CI raporunda izlenir.
- `f9e0eeaf` üzerindeki macOS 15 ARM64 koşusunda oturum kuruldu ve sağlık sayfası oturum içinden doğrulandı; form doldurulurken adres alanının ikinci denemede temizlenmesi başarısız oldu (`WebDriver could not clear Mahalle veya köy before retrying`) ve form akışı tamamlanamadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50930581962/job/157221672599)

### P7-T16ht — Parola değiştirme kanıtlarını ayrı senaryolarda çalıştır

- [x] Durum
- Bağımlılık: P7-T05z, P7-T16hg
- Referans: §2.2, `07 §4.1`, ADR 0950, ADR 1123, ADR 1127, ADR 1517
- Dosyalar: `packages/kernel/src/identity/sessions.test.ts`
- Kabul kriterleri: CSRF, bekleyen MFA, mevcut parola, bağlama özgü değer ve kuruluş politikası reddetmeleri ayrı veritabanı fixture'larında doğrulanır. Başarı, yeni parolanın gerçek özetini ve denetim kaydını sınar. İsteğe bağlı oturum iptali güncel oturumu korur. Scrypt ayarları ve Vitest zaman sınırı korunur.
- Gözlem: [Linux kaynak doğrulaması](https://github.com/ersinkoc/WrongForm/actions/runs/50254801176/job/154998602790) önceki birleşik senaryoda 5 saniyelik sınıra ulaştı.
- Doğrulama: Sekiz ayrı parola değiştirme senaryosu geçti. Yerel ayrıntılı koşuda en uzun senaryo 1,44 saniye sürdü. Hedefli oturum ve parola paketlerinde 30 test geçti.

### P7-T16hu — Çıkış bildirimini tarayıcı depolama olayıyla da ilet

- [x] Durum
- Bağımlılık: P7-T16hn
- Referans: §2.2, ADR 1155, ADR 1183, ADR 1524
- Dosyalar: yönetim oturum izleyicisi, Chromium senaryoları ve ASVS kanıtı
- Kabul kriterleri: Sunucunun doğruladığı oturum kapanışı, BroadcastChannel ve geçici yerel depolama olayıyla aynı kökenli sekmelere ulaşır. Sabit işaret kimlik verisi taşımaz ve saklanmaz. Aynı bildirimin iki yolu görünümü yalnız bir kez yeniler. Hatalı veya başka kökene ait yanıt bildirim üretmez.
- Doğrulama: İki tarayıcı regresyonu önce başarısız oldu, düzeltmeden sonra geçti. Chromium'da kanal kapalıyken ikinci belge iki depolama olayını aldı ve işaret kalmadı. Yinelenen bildirim görünümü bir kez yeniledi. 18 hedefli yönetim testi geçti.

### P7-T16hv — Yanıt kaybı sonrasında çıkış isteğinin tekrarını tamamla

- [x] Durum
- Bağımlılık: P7-T16hu
- Referans: §2.2, `07 §4.1`, ADR 1525
- Dosyalar: oturum API'si ve PostgreSQL HTTP entegrasyon testi
- Kabul kriterleri: CSRF başlığı çereziyle eşleşen eski oturum bilgisiyle tekrar, 204 ve dört çerez temizleme başlığı döndürür. İlk oturum iptali tek denetim kaydı üretir. Eksik kimlik bilgisi, geçersiz CSRF ve diğer oturumların durumu korunur.
- Doğrulama: Düzeltmeden önce eşzamanlı ikinci HTTP isteği 401 döndü. Düzeltmeden sonra iki paralel istek ve eski çerez adlarıyla üçüncü istek 204 döndü. İlk iptal tek denetim kaydı yazdı, diğer oturum açık kaldı ve kimlik bilgisi olmayan istek çerezleri temizlemedi. 11 gerçek PostgreSQL oturum testi geçti.

### P7-T16hw — Çıkış isteği sürerken form düzenleyicisini gizle

- [x] Durum
- Bağımlılık: P7-T16hv
- Referans: §2.2, ADR 1183, ADR 1526
- Dosyalar: tam ekran düzenleyici kabuğu, yönetim mesajları ve Chromium testi
- Kabul kriterleri: Yalnız çıkış onayından sonra düzenleyici içeriği gizlenir. Bekleme durumu ve istek hatası pencerede bildirilir. Başarısız istekten sonra tekrar denenebilir veya aynı taslağa dönülebilir. Başarılı istek mevcut giriş sayfası ve sekme bildirim akışını sürdürür.
- Doğrulama: Chromium provası onay öncesinde düzenleyiciyi görür. Bekleyen ve iki kez başarısız olan isteklerde görünüm gizlendi. İptal aynı DOM öğesini ve kaydedilmemiş başlığı geri gösterdi. 18 hedefli yönetim testi geçti.

### P7-T16hx — Geçmişten açılan yönetim görünümünde oturum çerezini yeniden denetle

- [x] Durum
- Bağımlılık: P7-T16hu, P7-T16hn
- Referans: §2.2, ADR 1155, ADR 1183, ADR 1527
- Dosyalar: yönetim oturum izleyicisi, Chromium senaryosu ve ASVS kanıtı
- Kabul kriterleri: Profil isteği sürerken çerez değişirse, eklenirse veya kalkarsa eski yönetim görünümü ve açık pencereleri gizli kalır. Yeni oturum profili mevcut yenileme yoluyla alınır. Aynı çerez, hesap, kuruluş ve izinler eski görünümün normal olarak geri gelmesini sağlar.
- Doğrulama: Üç Chromium regresyonunda geciken eski profil önceden görünümü açtı. Düzeltmeden sonra her biri görünümü gizli tuttu ve yönetim oturumunu yeniden doğruladı. 21 hedefli yönetim testi geçti.

### P7-T16hy — Doğrudan çıkış sırasında yönetim ekranını gizle

- [x] Durum
- Bağımlılık: P7-T16hv, P7-T16hw
- Referans: §2.2, `07 §4.1`, ADR 1183, ADR 1526, ADR 1536
- Dosyalar: yönetim kabukları, yönetim mesajları, Chromium senaryosu ve ASVS kanıtı
- Kabul kriterleri: Kuruluş, platform, hesap ve kuruluş seçimi sayfalarında çıkış tek tıklamayla başlar. İstek beklerken ve başarısız olduğunda önceki sayfa ve açık pencereler gizli kalır. Yeniden deneme ve önceki sayfaya dönme eylemleri klavyeyle kullanılabilir. Geri dönüş aynı yerel düzenleme durumunu ve çıkış düğmesinin odağını korur.
- Doğrulama: Dört Chromium senaryosu düzeltme öncesi başarısız oldu. Düzeltmeden sonra 21 hedefli yönetim ve oturum testi geçti. Paketlenmiş yönetim uygulaması ile gerçek PostgreSQL provasında bekleyen ikinci faktör aşamasından çıkış ve sonraki giriş doğrulandı.

### P7-T16hz — Hesabın toplu çıkış isteği sırasında yönetim ekranını gizle

- [x] Durum
- Bağımlılık: P7-T16hy
- Referans: §2.2, ADR 1139, ADR 1141, ADR 1537
- Dosyalar: hesap oturumları, Chromium ve PostgreSQL senaryoları, ASVS kanıtı
- Kabul kriterleri: Genel ve sağlayıcıya bağlı toplu çıkışta önceki sayfa onay anına kadar görünür. İstek beklerken ve başarısız olduğunda açık pencereler dahil gizli kalır. Hata sonrasında yeniden deneme, gerekli doğrulama ve sayfaya dönüş klavyeyle kullanılabilir. Başarıda giriş sayfasına kadar içerik gizli kalır. Başka cihaz veya hesap için oturum kapatma görünümü korunur.
- Doğrulama: Genel, OIDC ve SAML Chromium senaryoları düzeltmeden önce başarısız oldu. 24 hedefli tarayıcı testi ve iki gerçek PostgreSQL testi geçti. Paketlenmiş yönetim uygulaması bekleyen istek sırasında hesap sayfasını gizledi, 204 yanıtından sonra giriş ekranına döndü ve diğer hesabın oturumu açık kaldı.

### P7-T16ia — Linux tarayıcı provalarının ağ yaşam döngülerini sırala

- [x] Durum
- Bağımlılık: P7-T16gy, P7-T16hx
- Referans: §2.9, `00 §6`, `02 §9`, ADR 1282, ADR 1538
- Dosyalar: Compose dağıtım işinin CI adımları ve test konvansiyonları
- Kabul kriterleri: Linux matrisi ve yerel Firefox aynı imajı sırayla kullanır. Yerel Firefox, matrisin Compose temizliği tamamlanınca başlar. Matris hatasında Firefox yine çalışır ve mevcut iki rapor işin hata durumunda da alınabilir. Son CI kontrolü iki provanın başarısını gerektirir.
- Doğrulama: `552a4737` imajı ve yerelde bulunan tarayıcılarla iki gerçek Compose provası sırayla geçti. Matris 12 senaryoda 24, yerel Firefox dört senaryoda sekiz yanıtı doğruladı. `actionlint` ve altı kabuk senaryosu komut sırasını ve her hata yolunun çıkış kodunu denetledi. [Önceki CI hatası](https://github.com/ersinkoc/WrongForm/actions/runs/50285628431/job/155107986960)
- GitHub doğrulaması: Sıralı matris ve yerel Firefox adımları geçti. İki rapor aynı imajda paylaşılan ve atanmış depolama üzerinde 16 senaryo ve 32 kalıcı yanıtı doğruladı. [Dağıtım koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/50297729517/job/155144464935)

### P7-T16ib — Paketli satın alma takip okumasının hata türünü kaydet

- [x] Durum
- Bağımlılık: P7-T16es
- Referans: §2.9, `02 §9`, `07 §4.9`, ADR 1189, ADR 1539
- Dosyalar: paketli iş akışı provası ve takip okuması testi
- Kabul kriterleri: Salt okunur takip isteği sınırlı sürede tamamlanır ve bağlantı sıfırlanırsa bir kez yinelenebilir. HTTP hatası veya geçersiz yanıt provayı durdurur. Tanı çıktısı yalnız sentetik vaka ve hata türü veya HTTP kodu taşır. Satın alma iş akışının tamamlanma ve kapanış koşulları doğrulanır.
- Doğrulama: Beş yerel HTTP senaryosu düzeltme öncesi başarısız oldu ve sonrasında geçti. Bir sıfırlamadan sonra okuma başarılı oldu. İkinci sıfırlama, HTTP 503 ve JSON hataları sabit tanıyla sonlandı. `b06474d0` kaynağından paketlenmiş imajda Chromium, gerçek SMTP teslimi ve PostgreSQL ile on satın alma akışı tamamlandı.

### P7-T16ib1 — Paketli satın alma düzeltmesinin kaydını doğrula

- [x] Durum
- Bağımlılık: P7-T16ib, Faz 6 P6-T10b
- Referans: §2.9, `07 §4.5, §4.6 ve §4.9`, ADR 1189, ADR 1539, ADR 1628
- Dosyalar: paketli iş akışı provası ve doğrulama kaydı
- Kabul kriterleri: Prova e-posta bağlantısından yetkilendirmeyi, düzenleyicinin açılmasını, düzeltme isteğinin HTTP 200 ve güncel `ETag` ile sonuçlanmasını ve tarayıcıdaki onayı ayrı ayrı doğrular. Bir kuruluş üyesi kaydedilmiş değeri okur. Yeni görev atanır ve takip sayfasındaki düzeltme durumu kapanır. Hata çıktısı sabit adım, sentetik tutar ve varsa HTTP kodu ile sınırlıdır.
- Doğrulama: GitHub CI imajının (`0b1e696b`) yerel Chromium, SMTP ve PostgreSQL provasında on satın alma isteği tamamlandı. Düzeltmenin güncel ETag'i, kalıcı değeri, yeni görevi ve kapanan takip durumu doğrulandı. `pnpm verify` geçti ve genel koşuda 3.597 test başarılı oldu. [Önceki hatanın başarılı GitHub tekrarı](https://github.com/ersinkoc/WrongForm/actions/runs/50445912003/job/155656725484)

### P7-T16ic — Parola kurtarma ekranını güncel e-posta bağlantısına bağla

- [x] Durum
- Bağımlılık: P7-T16cq3
- Referans: §2.1, §2.9, `07 §4.1`, ADR 1185, ADR 1311, ADR 1543
- Dosyalar: parola kurtarma arayüzü ve Chromium provası
- Kabul kriterleri: Aynı sekmede yeni e-posta bağlantısı açılınca önceki parola ve ek faktör girdileri temizlenir. Adres parçası alındıktan sonra kaldırılır. Onay yalnız güncel kanıtı gönderir. Kanıtı kaldırılmış geçmiş adresi, eski formu veya kanıtı geri getirmez.
- Doğrulama: Düzeltme öncesinde ikinci bağlantı açılınca eski parola alanda kaldı. Sonrasında 16 Chromium testi ve dört gerçek PostgreSQL testi geçti. Aynı sekmede ikinci form önceki girdileri temizledi, yalnız güncel kanıtı gönderdi ve geçmişteki temiz adres kurtarma başlangıcını gösterdi.

### P7-T16ic1 — Parola kurtarmada geçici hatadan ve kayıt hatasından dön

- [x] Durum
- Bağımlılık: P7-T16ic
- Referans: `07 §4.1`, ADR 1185, ADR 1543, ADR 1626
- Dosyalar: parola kurtarma arayüzü ve Chromium provası
- Kabul kriterleri: Yöntem sorgusu hata verdiğinde kullanıcı tekrar deneyebilir ve geçerli e-posta kanıtı yöntem sorgusundan bağımsız çalışır. İstek gönderilmiş girdileri işlem tamamlanana kadar düzenlemeye kapatır. Başarısız parola kaydından sonra girdiler ve kanıt korunur, kullanıcı düzeltip işlemi tamamlayabilir.
- Doğrulama: Düzeltme öncesi iki Chromium regresyonu başarısız oldu. Sonrasında 26 giriş ve dört PostgreSQL kurtarma testi geçti. Yeni yönetim paketiyle ayrı Compose provasında ilk yöntem sorgusu 503 verdi. Tekrar denemeden sonra Mailpit bağlantısı açıldı. Sunucunun reddettiği parola düzeltildi ve yeni parola girişte doğrulandı.

### P7-T16id — Davet onayını güncel e-posta bağlantısına bağla

- [x] Durum
- Bağımlılık: P1-T18h, P7-T16ic
- Referans: §2.1, §2.9, `07 §4.2`, ADR 1135, ADR 1544
- Dosyalar: davet onay ekranı, SDK istemcisi ve Chromium provası
- Kabul kriterleri: Yeni davet aynı sekmede kendi onay düğmesini gösterir. Önceki istek beklerken geçiş yapılırsa yeni davet hemen kullanılabilir ve eski yanıt yeni adresi temizleyemez. Başarılı onay güncel kanıtı adresten kaldırır ve tamamlanma ekranını gösterir.
- Doğrulama: Düzeltme öncesi iki Chromium senaryosu başarısız oldu. Sonrasında 18 davet ve giriş tarayıcı testi ile iki PostgreSQL provası geçti. Gecikmiş eski yanıt yeni davet adresini değiştirmedi. Açık onay yeni daveti kabul edip kanıtı adresten kaldırdı. Paketlenmiş tarayıcı provasında gerçek SMTP teslimi ve davet kabulü sunucu yeniden başlatılmadan önce ve sonra çalıştı.

### P7-T16ie — Davet kanıtını API adresinden çıkar

- [x] Durum
- Bağımlılık: P1-T18h, P7-T16id
- Referans: §2.9, `07 §4.2`, ADR 1135, ADR 1545
- Dosyalar: davet HTTP uçları, JavaScript SDK, Chromium ve PostgreSQL provaları, yetki ve denetim kanıtı
- Kabul kriterleri: Yönetim uygulaması ve SDK, davet kanıtını sabit kabul adresine Bearer başlığıyla gönderir ve oturum kimliği taşımaz. Önceki uç çalışır. İki uç ortak IP sınırını ve tek kullanımlık tüketimi paylaşır. Kabul oturum üretmez.
- Doğrulama: İki Chromium senaryosu düzeltmeden önce başarısız oldu. Sonrasında 70 odaklı test ve iki PostgreSQL provası geçti. Paketlenmiş yönetim uygulaması gerçek SMTP davetini kabul etti ve oturumun seçili kuruluşunu korudu. İki uç tek IP sayacını kullandı ve eşzamanlı kabulde yalnız bir üyelik etkinleşti.

### P7-T16if — Masaüstü Safari kuruluş girişinde yerel yazımı grupla

- [x] Durum
- Bağımlılık: P7-T16go, P7-T16he, P7-T16hp
- Referans: `00 §6`, `02 §9`, ADR 1442, ADR 1504, ADR 1546
- Dosyalar: yerel WebDriver istemcisi, editör provası ve komut düzeyi testleri
- Kabul kriterleri: Masaüstü Safari ilk denemede e-posta ve parola alanlarının her birini tek yerel klavye komutuyla doldurur. Tamamlanan komut eksik değer bırakırsa alan temizlenerek karakterler ayrı ayrı girilir. Zaman aşımı ikinci bir yazım başlatmaz. Firefox ve ürünün giriş, düzenleme ve kaydetme doğrulamaları korunur.
- Doğrulama: Dört Safari komut testi önce başarısız oldu. Sonrasında 85 WebDriver testi geçti. Aynı test istemcisiyle mevcut paket imajı üzerinde Firefox 162 ve 161, iki veritabanı yerleşiminde editör değişikliğini yeniden açtı ve toplam sekiz yanıtı doğruladı. Gerçek Safari sonucu ana dal koşusundan izlenir.

### P7-T16ig — E-posta giriş onayını güncel bağlantıya bağla

- [x] Durum
- Bağımlılık: P7-T16cy, P7-T16ic
- Referans: §2.1, §2.9, `07 §4.1`, ADR 1193, ADR 1549
- Dosyalar: e-posta giriş onay belgesi ve PostgreSQL tarayıcı provası
- Kabul kriterleri: Aynı sekmede yeni kanıt açılınca önceki onay gizlenir. Gecikmiş hazırlama yanıtı eski kanıtı göstermez. Parça temizlenince onay kapanır. Yalnız güncel kanıt açık onayla tüketilir. Oturum, kuruluş ve MFA koşulları korunur.
- Doğrulama: Düzeltmeden önce ikinci bağlantı için hazırlama isteği oluşmadı. Sonrasında Chromium ve PostgreSQL provasında geciktirilen ilk yanıt görünmedi, boş adreste onay kapandı ve geçerli bağlantıya dönünce açıldı. Açık onay yalnız güncel hesabı oturuma aldı. Diğer kuruluşun üyeliği, eski bağlantı, platform MFA adımı ve denetim zinciri doğrulandı.

### P7-T16ih — Paketli tarayıcı provalarını ayrı koşucuya taşı

- [x] Durum
- Bağımlılık: P7-T16ia
- Referans: §2.9, `00 §6`, `02 §9`, ADR 1538, ADR 1550
- Dosyalar: ana CI, uygulama imajı hazırlama ve yükleme adımları, arşiv doğrulama testleri
- Kabul kriterleri: Tek koşuda derlenen uygulama imajı Compose ve tarayıcı işlerine aynı kimlikle yüklenir. Arşiv özeti, kaynak revizyonu, bileşen ve platform doğrulanır. Linux matrisi ve yerel Firefox ayrı koşucuda sıralı çalışır. İki rapor adı korunur. Her iki işin başarısı son CI kontrolünde zorunludur.
- Doğrulama: Temiz `507cb2bb` kaynağından derlenen imaj arşivden aynı Docker kimliğiyle yüklendi. Bozuk arşiv yükleme öncesi reddedildi. Chrome, Edge, Firefox ve WebKit provaları iki veritabanı yerleşiminde 16 senaryo ve 32 yayımlanmış form yanıtını doğruladı. GitHub koşusundaki süre farkı yeni düzenin ilk başarılı koşusundan ölçülecek.

### P7-T16ii — Paketli SVG yanıtının kodlamasını doğrula

- [x] Durum
- Bağımlılık: P7-T16cr
- Referans: §2.9, `07 §3`, ADR 1186, ADR 1552 ve ASVS 4.1.1
- Dosyalar: ortak tarayıcı statik dosya yükleyicisi, HTTP testi ve ASVS kaydı
- Kabul kriterleri: Yönetim ve form varlıkları yalnız doğrulanmış UTF-8 SVG için `charset=utf-8` bildirir. Farklı kodlamalı SVG'nin özgün baytları ve XML bildirimi korunur. GET ve HEAD aynı medya türünü ve ETag değerini kullanır.
- Doğrulama: Düzeltmeden önce ISO-8859-1 SVG yanlış UTF-8 başlığıyla sunuldu. İki uygulama rotasında altı SVG örneğinin GET ve HEAD başlıkları, özgün baytları ve ETag değerleri doğrulandı. Chromium, ISO-8859-1 ve UTF-8 örneklerinde aynı aksanlı metni gösterdi.

### P7-T16ij — Masaüstü Safari'nin eksik metin girişinde yazım biçimini değiştir

- [x] Durum
- Bağımlılık: P7-T16if
- Referans: `00 §6`, `02 §9`, ADR 1546, ADR 1553
- Dosyalar: yerel WebDriver istemcisi ve komut düzeyi testleri
- Kabul kriterleri: Tamamlanan karakter komutları alanı eksik veya hatalı bırakırsa masaüstü Safari kontrolü yeniden bulur, temizler ve metni tek komutla yazar. İkinci tamamlanan komut da beklenen değeri vermezse prova başarısız olur. Yanıtsız komut, tek komutla başlayan alanlar, iPhone ve Firefox için mevcut davranış korunur.
- Doğrulama: Intel Safari koşusu formun e-posta alanında iki karakter denemesinden sonra durdu. İki komut testi önce başarısız oldu. Düzeltmeden sonra 87 WebDriver testi geçti. Yeni Intel Safari sonucu ana dal koşusundan izlenir.

### P7-T16ik — iOS 16.0 indirme zaman aşımını bir kez yeniden dene

- [x] Durum
- Bağımlılık: P7-T16gr
- Referans: `00 §6`, `02 §9`, ADR 1294, ADR 1569
- Dosyalar: `tooling/browser-tests/run-native-ios-safari{.sh,.test.ts}`
- Kabul kriterleri: Var olan çalışma ortamı indirilmez. Yalnız Xcode indirmesinin `NSURLErrorDomain -1001` hatasında, çalışma ortamı hâlâ yoksa aynı sürüm bir kez yeniden istenir. Kurulum başarıyla bittiğinde ortam kullanılabilir olmalıdır. Diğer kurulum hataları ve başarısız ikinci deneme koşuyu durdurur.
- GitHub gözlemi: `67467893` koşusu Apple indirmesinde %17,5 seviyesinde bu hata ile durdu. Form provası başlamadı. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50361920520)
- Yerel doğrulama: 31 simülatör betiği testi geçti. Kurulum testleri mevcut ortamı, başarıyı, bir kez toparlanan zaman aşımını, zaman aşımına rağmen hazır ortamı, ikinci başarısız denemeyi, farklı kurulum hatasını ve kullanılamayan ortamı ayrı ayrı denetledi.

### P7-T16il — iPhone provasındaki doğrulanmış yinelenen metni sil

- [x] Durum
- Bağımlılık: P7-T16graj, P7-T16hs
- Referans: `00 §6`, ADR 1355, ADR 1421, ADR 1570
- Dosyalar: `apps/admin/test/e2e/native-webdriver{.ts,.test.ts}`
- Kabul kriterleri: İkinci yerel girişten ve varsa başlangıç tamamlamasından sonra, odaktaki bağlı iPhone alanı beklenen tam metin ve en çok iki kopyasının başlangıcını taşıyorsa yalnız fazlalık seçilir. Seçim doğrulandığında tek yerel Backspace gönderilir ve alanın tam değeri tekrar doğrulanır. Uyuşmayan içerik veya seçim ek tuş üretmez.
- GitHub gözlemi: `e516d14b` provası gerçek iOS 16.0 formunda 22 karakter beklenen ad alanında 65 karakter gözledi. Tanı içerik yerine uzunluğu kaydetti. [Koşu](https://github.com/ersinkoc/WrongForm/actions/runs/50360101161)
- Doğrulama: 121 odaklı WebDriver ve simülatör testi geçti. Chromium'da sekiz kontrol seçimi sınandı. 65 karakterlik sentetik örnekte yerel Backspace beklenen ilk 22 karakteri korudu. Uyuşmayan içerik ile odak kaybında seçim yapılmadı. Gerçek iOS sonucu CI'da izlenir.

### P7-T16im — Yönetim ekranlarında parola uzunluğunu Unicode kod noktasıyla ölç

- [x] Durum
- Bağımlılık: P1-T24e, P7-T05zb, P7-T16cq
- Referans: `07 §4.1`, ADR 1126, ADR 1185, ADR 1573
- Dosyalar: yönetim kurulum, kurtarma ve hesap parola formları, Chromium testleri ve paketlenmiş kurulum provası
- Kabul kriterleri: Kurulum ve kurtarma, sekizden kısa veya 1.024 kod noktasından uzun yeni parolayı göndermeden bildirir. Hesap parola değişikliği hesap için bilinen asgari değeri uygular. Unicode kod noktası sınırındaki kabul edilebilir parola eksiksiz gönderilir. Uzun parola yapıştırıldığında geçerli uzunluğa kesilerek gönderilmez.
- Doğrulama: 20 Chromium giriş ve hesap güvenliği testi geçti. Güncel yönetim paketiyle izole Compose kurulumunda ilk yönetici 1.024 kod noktalı parola ve TOTP ile giriş yaptı. Konteynerler yeniden oluşturulunca aynı parolayla giriş tekrar doğrulandı.

### P7-T16in — Kurulu çekirdek RLS politikalarının koşullarını doğrula

- [x] Durum
- Bağımlılık: P7-T16i
- Referans: `03 §2`, ADR 1114, ADR 1575
- Dosyalar: PostgreSQL migration ön kontrolü ve ASVS kanıtı
- Kabul kriterleri: Tablolar ve bölüm köklerinde zorunlu RLS, okuma ve yazma koşulları ve kapsam anahtarını doğrula. `tenants.id`, `audit_seq.tenant_key`, platforma ait denetim kontrol tablosu ve salt okunur sistem şablonlarını kapsa. Beklenmeyen ek politika için tablo adıyla hata ver.
- Doğrulama: Boş PostgreSQL veritabanında migration ön kontrolü geçti. Yönetim provasının kurulu kataloğunda 111 kapsamlı tablo eşleşti. Beş salt okunur karşılaştırmada her farklı okuma, yazma, kapsam anahtarı veya istisna beklentisi ilgili tabloyu bildirdi.

### P7-T16io — Uzak doğrulama sonucu adlarını veri olarak sakla

- [x] Durum
- Bağımlılık: P3-T03c3c1
- Referans: `05 §10`, ADR 0328, ADR 0330, ADR 1578
- Dosyalar: ortak form motoru, motor testleri, ASVS kanıtı
- Kabul kriterleri: Uzak validator adları yalnız kendi veri özelliklerini oluşturur. Alan kendi sonucunu alır. Aynı satırda yinelenen kısa ad eşleşmesiz ifadede boş kalır ve üst satır sonucunu maskeleyebilir. Kardeş satırlar birbirinin sonuçlarını kullanmaz.
- Doğrulama: 19 odaklı motor testi geçti. Aynı kısa adı paylaşan iki alan kendi sonucunu korudu. Satırın diğer ifadeleri belirsiz sonucu boş gördü. Kardeş satır yalnız ortak üst sonucu kullandı.

### P7-T16ip — Çalışma zamanı havuzlarının aynı fiziksel veritabanında olduğunu doğrula

- [x] Durum
- Bağımlılık: P1-T07g, P7-T16i
- Referans: `01 §3`, ADR 1582
- Dosyalar: Kernel veritabanı havuzları ve PostgreSQL entegrasyonu
- Kabul kriterleri: Kimlik kontrolü yalnız veritabanı adına dayanmaz. Aynı adlı ayrı PostgreSQL örneklerinde uygulama ve platform bağlantısı birlikte açılmaz. Başarısız açılış iki havuzu da kapatır. Tek uygulama havuzu ve salt okunur replika sözleşmeleri korunur.
- Doğrulama: 39 odaklı Kernel testi, iki PostgreSQL 19 entegrasyon testi ve atanmış veritabanı olay provası geçti. Adı aynı olan iki ayrı PostgreSQL örneği birlikte kullanılmadı. Aynı örnekte iki rol açıldı ve API, worker ve birleşik süreçler çalıştı.

### P7-T16iq — Paketli Compose veritabanı kimlik bilgilerini doğrula

- [x] Durum
- Bağımlılık: P7-T16ip
- Referans: `01 §3`, ASVS 13.2.3, ADR 1583
- Dosyalar: Compose dağıtım provası ve ASVS kanıt haritası
- Kabul kriterleri: İlk kurulumdaki üç farklı parola 32 baytlık kanonik Base64URL biçimindedir. Her bağlantı beklenen PostgreSQL kimliği ve rol yetkileriyle açılır. Aynı volume'larla yeniden oluşturmada aynı kanıt geçer ve kurulum dosyaları korunur. Çıktıda parola veya bağlantı adresi bulunmaz.
- Doğrulama: Paketli PostgreSQL 19 provası iki aşamada da üç rolü doğruladı. Kurulum dosyaları, yönetici girişi ve denetim zinciri yeniden oluşturmadan sonra korundu.

### P7-T16ir — Yarım kalan kurulum anahtarı yazımını temizle

- [x] Durum
- Bağımlılık: P7-T16iq
- Referans: `01 §3`, ADR 1584
- Dosyalar: CLI kurulum yazıcısı ve testleri
- Kabul kriterleri: Kısmi yazma hatasında hedef dosyanın önceki içeriği korunur ve denemenin geçici dosyası temizlenir. Geçici yol başka yazıcıya aitse dosyaya dokunulmaz. Yeniden deneme başarılı olur, eşzamanlı kurulum tek anahtar çifti yayımlar.
- Doğrulama: Üç odaklı test geçti. Linux dosya sınırı provası, eski yazıcıda 1 KiB geçici dosya kaldığını ve yeni yazıcıda hedef korunarak geçici dosyanın kaldırıldığını gösterdi. Yeni CLI ile paketli Compose kurulum ve yeniden açılış provası geçti.

### P7-T16is — Compose kurulum sırlarının volume erişimini doğrula

- [x] Durum
- Bağımlılık: P7-T16iq
- Referans: `01 §3`, ASVS 13.3.2, ADR 1586
- Dosyalar: Compose dağıtım provası ve ASVS kanıt haritası
- Kabul kriterleri: İlk kurulumda ve yeniden oluşturmada kurulum ve PostgreSQL parola volume'ları yalnız beklenen servislerde ve beklenen erişim kipinde bulunur. Prova yanlış volume'u, beklenmeyen tüketiciyi ve yetkisiz yazma iznini saptar. Çıktıda sır değeri yer almaz.
- Doğrulama: Paketli Compose provası her iki aşamada volume sınırlarını doğruladı. Sentetik denetim testleri ek tüketiciyi, eksik okuyucuyu, yanlış volume'u ve uygulamaya yazma izni verilmesini reddetti.

### P7-T16it — JSON kaçışlı parolalarla hesap parolasını değiştir

- [x] Durum
- Bağımlılık: P7-T16im
- Referans: `07 §4.1`, ADR 1573, ADR 1589
- Dosyalar: hesap parola HTTP ucu ve PostgreSQL entegrasyonu
- Kabul kriterleri: Her iki parola da 1.024 ek düzlem kod noktası içerdiğinde, JSON kaçışlı istek geçerli kimlik ve CSRF kanıtıyla kabul edilir. Gövde sınırını aşan ve çözüldüğünde parola sınırını aşan istekler reddedilir. Oturumları kapatma işlemi başarısız olursa parola ve oturumlar korunur.
- Doğrulama: İki PostgreSQL hesap parola testi geçti. 24.642 baytlık istek 204 döndü ve yeni parola girişte doğrulandı. 32 KiB üzeri gövde 413, 1.025 kod noktalı parola 422 döndü. Denetim kaydı hatasında parola ve diğer oturumlar değişmedi.

### P7-T16iu — Görünür yönetim sekmesinde reddedilen oturumu doğrula

- [x] Durum
- Bağımlılık: P7-T16bh
- Referans: `07 §4.1`, ADR 1155, ADR 1590
- Dosyalar: yönetim oturum izleyicisi ve Chromium testleri
- Kabul kriterleri: Aynı kökenli yönetim API'sinin 401 yanıtı görünür sekmede profil doğrulamasını başlatır. Daha eski profil yanıtı kullanılamaz. Eşzamanlı 401 yanıtları tek doğrulamada birleşir. İptal doğrulanırsa eski içerik gizlenir ve oturum görünümü yenilenir. Geçerli oturum ve dış kökenli hata yönetim içeriğini kapatmaz.
- Doğrulama: 23 Chromium testi geçti. Paketlenmiş yönetim ve PostgreSQL provasında sunucuda oturumu kapatılan açık sekme, parola kaydetme isteğinin 401 yanıtından sonra giriş ekranına döndü.

### P7-T16iu1 — Doğrulama uygulaması yüklenirken hesap güvenliği eylemlerini koru

- [x] Durum
- Bağımlılık: P7-T16iu, P7-T05zb
- Referans: `07 §4.1`, ADR 1590, ADR 1625
- Dosyalar: hesap güvenliği sayfası, Chromium ve PostgreSQL tarayıcı sınamaları
- Kabul kriterleri: Doğrulama uygulaması geç yüklenirken açık parola penceresi, yazılan değerler ve odak korunur. Oturum bölümü yeniden başlamaz. Paketlenmiş tarayıcı, oturum iptalinden sonraki parola isteğinde 401 alır, açık pencereyi kapatır ve giriş ekranına döner.
- Doğrulama: Geciktirilmiş doğrulama uygulaması yanıtı eski kaynak ile eski yönetim paketinde parola penceresini kapattı. Düzeltme sonrası 21 hedefli Chromium ve 10 PostgreSQL kurulum testi geçti. Paketlenmiş tarayıcı açık parola penceresini ve odağı korudu, ardından oturum iptali sonrası 401 alarak girişe döndü.

### P7-T16iv — Yetki kanıtı test adlarını kaynak CI'da doğrula

- [x] Durum
- Bağımlılık: P7-T16bh
- Referans: §2.9, ADR 1225, ADR 1598
- Dosyalar: yetki kanıtı kayıtları, kaynak CI ve rapor doğrulama testleri
- Kabul kriterleri: PostgreSQL listesindeki her test adı, aynı dosyada bir kez bulunur. Yeniden adlandırılan veya yinelenen test kaynak denetiminde anlaşılır. Toplama kontrolü tek başına başarılı yetki kanıtı oluşturmaz.
- Doğrulama: İki belge testinin kayıt adı düzeltildi ve 22 PostgreSQL testi geçti. Vitest koleksiyonu 186 eşleşme buldu ve hiç test çalıştırmadı. 50411919458 koşusunun önceki rapor parçaları ile iki yeni başarılı sonuç yerelde birleştirildiğinde 480 paketli OpenAPI işlemi ve yetki matrisleri doğrulandı.

### P7-T16iw — Bağımsız dağıtım hatasında geçen yetki kanıtını koru

- [x] Durum
- Bağımlılık: P7-T16dr, P7-T16iv
- Referans: §2.9, ADR 1211, ADR 1600
- Dosyalar: CI iş akışı, yetki kanıtı kılavuzu
- Kabul kriterleri: SMTP provası başarısız olsa bile başarıyla tamamlanan WebAuthn provasının kanıtı yüklenir. WebAuthn provası başarısızsa geçici dosya üretilmiş olsa da kanıt yüklenmez. Yetki raporu için iki dağıtım girdisi ve diğer tüm kanıt işleri gerekir. Dağıtım hatası genel CI ve sürüm kabulünü durdurur.
- Doğrulama: CI kabuk adımının dört SMTP ve WebAuthn sonuç kombinasyonu prova edildi. Başarısız WebAuthn senaryoları geçici rapor yazdı ve yükleme uygunluğu oluşmadı. `actionlint` ile kanıt işi ve genel CI bağımlılıkları denetlendi.

### P7-T16ix — HTTP doğrulama, kota ve hız retlerini günlüğe bağla

- [x] Durum
- Bağımlılık: P7-T16av
- Referans: §2.9, `07 §2`, ADR 1143, ADR 1603
- Dosyalar: HTTP adaptörü ve testi, kurulum kılavuzu ve ASVS kanıtı
- Kabul kriterleri: Eşleşen işlemlerde ayrıştırma, gövde boyutu, içerik türü, doğrulama, iş kuralı ve hız sınırı retleri birer yerel uyarı üretir. Kayıt yalnız sunucu istek kimliğini, statik işlem kimliğini ve durumu taşır. İzin verilen istek, beklenen revizyon çakışması ve bulunamayan yol yeni uyarı üretmez. Günlük yazıcısının hatası HTTP yanıtını değiştirmez.
- Doğrulama: Düzeltme öncesinde altı ret yanıtı uyarısız kaldı. Sonrasında altı kaydın alanları ve yanıt kimlikleri doğrulandı. Günlük yazıcısı hata verdiğinde 429 problem yanıtı ve `Retry-After` korundu. HTTP kapsamındaki 43 test geçti.

### P7-T16iy — Helm yükseltmesinde Secret dosya sınırlarını doğrula

- [x] Durum
- Bağımlılık: P7-T14a, P7-T14g, P7-T16is
- Referans: §2.8, ASVS 13.3.2, ADR 0965, ADR 1605
- Dosyalar: Helm yükseltme provası, Pod Secret denetimi ve testleri, kurulum kılavuzu, ASVS kanıtı
- Kabul kriterleri: Yükseltmenin iki tarafında API ve worker yalnız o aşamanın kurulum dosyalarını salt okunur alır. Renderer açık olduğunda token yalnız worker ve renderer'a bağlanır. Yanlış dosya, yazılabilir bağlantı, ek Secret kaynağı ve servis hesabı token'ı provayı durdurur. Çıktıda sır değeri yer almaz.
- Doğrulama: İki geliştirme imajıyla yapılan Kind provasında her aşamada üç Pod'un bağlantıları doğrulandı. Yükseltme sırasında hazır olma ve giriş uçlarının her birine yapılan 180 istekte hata yoktu. Yayın, ilk yanıt ve yönetim oturumu korundu, ikinci yanıt kabul edildi. Ayrı sentetik Pod deneyi, renderer token'ının yalnız worker ve renderer tarafından `0440` kipinde okunabildiğini doğruladı. Sentetik deney Chromium'u başlatmadan dosya erişimini sınadı. Birim testlerinde 14 senaryo geçti.

### P7-T16iz — SAML giriş ve onay dönüşlerinin belge gezinmesi olduğunu doğrula

- [x] Durum
- Bağımlılık: P7-T02d, P7-T02ic, P7-T16hh
- Referans: §2.9, `07 §4.1`, ADR 1491, ADR 1608
- Dosyalar: SAML giriş HTTP uçları, PostgreSQL portal sınaması, Keycloak tarayıcı provası ve ASVS kanıtı
- Kabul kriterleri: ACS, portal yanıtı ve portal onayının POST istekleri Fetch Metadata taşıdığında üst düzey belge gezinmesi gerektirir. Uygunsuz bağlam sağlayıcı yanıtı veya tek kullanımlık kanıt işlenmeden `403` döner. Uygun belge gezinmesi ve başlıksız istemciler mevcut imza, durum ve tarayıcı kanıtı denetimleriyle çalışır.
- Doğrulama: Düzeltme öncesinde ACS uygunsuz bağlamda `401` döndürdü. Düzeltmeden sonra üç POST ucu oturum cookie'si vermeden `403` döndürdü ve portal onayı tüketilmedi. Aynı testte Fetch Metadata olmadan portal alımı, ardından Chromium'da açık onay geçti. Keycloak provasında Chromium ACS, portal dönüşü ve onayı gerçek belge gezinmesiyle tamamladı. Altı hedefli test geçti.

### P7-T16ja — Tarayıcı kanıt formlarında geçerli UTF-8 kullan

- [x] Durum
- Bağımlılık: P7-T16bw, P7-T16ig, P7-T16iz
- Referans: §2.9, `07 §2`, ADR 1170, ADR 1611
- Dosyalar: HTTP form okuyucusu, SAML ve e-posta girişi, katılımcı belge uçları ve testleri
- Kabul kriterleri: Ham ve yüzde kodlu geçersiz UTF-8 veya yarım kaçış `400 http.invalid_form` döndürür. Geçerli alan sırası, `+` dönüşümü, kaçışlar, yinelenen alanlar ve gövde sınırları korunur. Geçersiz gövde tek kullanımlık onayı tüketmez. Normal tarayıcı akışları çalışır.
- Doğrulama: Düzeltme öncesi SAML ve e-posta sınamaları beklenen `400` yanıtını alamadı. Sonrasında e-posta girişi, SAML portalı, katılımcı devamı ve yanıt düzenleme sınamalarında bozuk gövdeler reddedildi. Gerçek tarayıcı akışları, PostgreSQL, OpenAPI ve parçalara bölünmüş UTF-8 dahil 14 hedefli test geçti. Ayrı Chromium ve Keycloak SAML provası da geçti.

### P7-T16jb — API sorgularında geçerli UTF-8 kullan

- [x] Durum
- Bağımlılık: P7-T16ja
- Referans: §2.9, `07 §2`, ADR 1169, ADR 1617
- Dosyalar: HTTP adaptörü ve kodlama okuyucusu, HTTP ve PostgreSQL testleri, ASVS kanıtı
- Kabul kriterleri: Adaptörün doğruladığı sorgu hatalı yüzde kaçışını ve UTF-8 dizisini işleyiciden önce reddeder. Doğru kodlanmış Unicode, artı ve yüzde işareti korunur. Yinelenen alanlar ve işleyicinin özel hata yanıtları mevcut kurallarla çalışır.
- Doğrulama: Düzeltme öncesi bozuk kodlama `200` döndürdü. Düzeltmeden sonra işleyici çağrılmadan `422` döndü. HTTP, form okuyucusu ve OpenAPI sınamalarında 28 test geçti. PostgreSQL üzerinde Türkçe form araması, hatalı sorgu kodlaması, imzalı indirme reddi, OIDC ve Sheets dahil beş senaryo geçti. ASVS kapsamı ilgili kanıtlarla güncellendi.

### P7-T16jc — İsteğe bağlı Helm Secret bağlantılarını doğrula

- [x] Durum
- Bağımlılık: P7-T16iy, P7-T14he
- Referans: §2.8, ASVS 13.3.2, ADR 1605, ADR 1621
- Dosyalar: Helm yükseltme provası, Pod Secret denetimi ve testleri, kurulum kılavuzu
- Kabul kriterleri: Kubernetes kuru çalıştırmasında, kurulum anahtarı ve metrik token'ı yalnız API'ye, PostgreSQL CA dosyası API ve worker'a bağlanır. Renderer TLS anahtarı renderer'a aittir. Dosyalar salt okunurdur ve iş yükleri doğru dosyaları kullanır. Ek kaynak veya yanlış görev kapsamı reddedilir. Sır değeri okunmaz ve kaynak oluşturulmaz.
- Doğrulama: Kind API'si dört iş yükü şablonunu kuru çalıştırmada kabul etti ve ayrı kapsam denetimi geçti. 23 Secret sınaması, yanlış yol, yazılabilir bağlantı ve rol kapsamını denetledi. Ayrı sentetik Pod provasında API ve worker'ın beşer, renderer'ın dört dosyayı yalnız okuma yetkisiyle aldığı ve kalan yolların bulunmadığı doğrulandı. İki geliştirme imajı arasındaki olağan yükseltmenin her iki tarafında üç Pod doğrulandı. Geçiş sırasında 348 istek hatasız tamamlandı. Mevcut oturum, parola girişi ve yanıt verileri doğrulandı.

### P7-T16jd — Paketli tarayıcı ve dağıtımın ASVS kapsamını değerlendir

- [x] Durum
- Bağımlılık: P7-T16ba, P7-T16bf, P7-T16by
- Referans: §2.8, §2.9, `00 §6`, ADR 1129, ADR 1171, ADR 1632
- Dosyalar: ASVS kanıtı ve özel alan adı kılavuzu
- Kabul kriterleri: Yedi ASVS maddesi sabit katalog ve paketli dağıtımla karşılaştırılır. Tarayıcı kanıtı, uygulanabilirlik kararı ve açık kurulum kontrolleri gerekçe ve kaynaklarıyla kaydedilir. Genel TLS kabulü için kurulum alan adları herkese açık köklerle bağımsız olarak doğrulanabilir. ASVS tablosu ve yerel bağlantılar katalog denetiminden geçer.
- Doğrulama: Katalog özeti ve yerel bağlantılar doğrulandı. Dört envanter testi, belge sitesi derlemesi ve paketli Caddy HTTPS provası geçti. OpenSSL 3 provası doğru zincirle iki sentetik alan adını doğruladı. Yanlış alan adı ve ilgisiz sertifika kökü reddedildi. Kuruluma bağlı beş kontrol açık olarak kaydedildi. Değerlendirme bekleyen madde sayısı 23'ten 16'ya düştü.

### P7-T16je — Eşitlik karşılaştırmalarında örtük tip dönüşümünü önle

- [x] Durum
- Bağımlılık: P7-T10a1, P7-T16jd
- Referans: §2.9, `02 §11`, `05 §4.1`, ADR 1638, ASVS 15.3.5
- Dosyalar: ortak ESLint yapılandırması, lint ve HTTP testleri, ASVS kanıtı
- Kabul kriterleri: Ortak ESLint yapılandırması JavaScript ve TypeScript'te örtük tip dönüşümlü eşitliği reddeder. Birleşik null ve undefined kontrolü ile WFX ifade metinleri geçer. JSON sayı ve boolean alanları eş görünümlü metinleri reddeder. WFX'in tipli karşılaştırma testleri Node ve Chromium'da geçer.
- Doğrulama: Kural öncesi iki lint senaryosu başarısız oldu. Kural sonrası 73 paket lint denetiminin tamamı önbelleksiz geçti. HTTP gövdesi, ortak lint ve iki ortamdaki WFX karşılaştırmaları dahil 134 hedefli test geçti.

### P7-T16jf — Yerleşik alt süreçlerde argüman sınırlarını doğrula

- [x] Durum
- Bağımlılık: P7-T15f, P4-T01b1
- Referans: §2.8, §2.9, ADR 0474, ADR 0916, ADR 0918, ASVS 1.2.5
- Dosyalar: PostgreSQL yedekleme entegrasyonu ve ASVS kanıtı
- Kabul kriterleri: Yedekleme ve geri yükleme boşluk içeren bir arşiv yoluyla gerçek PostgreSQL araçlarında geçer. PDF sayfa ve çözünürlük işleme provası Poppler ile geçer. İki yüzeyin sabit programları ve ayrı argümanları kanıtta kayıtlıdır.
- Doğrulama: PostgreSQL 19 üzerinde boşluklu arşiv yoluyla gerçek yedekleme ve geri yükleme dahil üç test geçti. Chromium ve Poppler ile iki PDF tarama testi geçti.

### P7-T16jg — Ortak JSON okuyucusunda varsayılan bayt sınırı uygula

- [x] Durum
- Bağımlılık: P7-T16ja, P7-T16je
- Referans: §2.9, `06`, `07 §2`, ADR 1170, ADR 1640, ASVS 1.3.3 ve 1.5.2
- Dosyalar: ortak JSON okuyucusu, çekirdek HTTP ve şemalı eklenti rotası testleri, ASVS kanıtı
- Kabul kriterleri: Varsayılan 1 MiB sınırında geçerli JSON işlenir. Sınır aşıldığında akış iptal edilir ve 413 döner. Çekirdek ve şemalı eklenti rotaları bu sınırı kullanır. Rotanın açık sınırı kendi değerini korur ve şema dışı veriler işleyiciye ulaşmaz.
- Doğrulama: Düzeltme öncesi iki rota sınır üstü JSON'a 200 döndürdü. Düzeltme sonrası iki rota 413 döndürdü, akış iptali doğrulandı ve sınırdaki geçerli istekler geçti. Gerçek Node dinleyicisi 413'ten sonra yeni geçerli isteği işledi. HTTP ve ASVS envanteri için 57 hedefli test geçti.

### P7-T16jh — PostgreSQL arama ve filtre parametrelerini doğrula

- [x] Durum
- Bağımlılık: P7-T16jb, P7-T16jd
- Referans: §2.9, `02 §11`, `07 §4.4`, ADR 1642, ASVS 1.2.4
- Dosyalar: PostgreSQL form ve kayıtlı görünüm entegrasyonları, sorgu derleyici testi ve ASVS kanıtı
- Kabul kriterleri: Form araması kesme işareti ve noktalama içeren başlığı metin olarak eşleştirir ve gizli çalışma alanını dışarıda tutar. Yanıt filtresi noktalama içeren etiketi tam değer olarak eşleştirir. Karşılaştırma değerleri değiştiğinde sorgu metni değişmez. Gerçek PostgreSQL ve birim testleri geçer.
- Doğrulama: Form ve yanıt uçları gerçek PostgreSQL üzerinde kesme işareti, yüzde ve alt çizgi içeren değerleri eşleştirdi. Form araması aynı başlıklı gizli formu dışarıda bıraktı. Sorgu derleyicisi noktalama ve Türkçe karakter içeren karşılaştırma değerlerini ayrı bağladı. Üç dosyada 14 sınama geçti.

### P7-T16ji — Giden HTTP isteklerinin hedef kurallarını doğrula

- [x] Durum
- Bağımlılık: P7-T16jd, P7-T16jh
- Referans: §2.9, `02 §11`, ADR 0477, ADR 0582, ADR 1643, ASVS 1.3.6
- Dosyalar: ASVS kanıtı, ağ envanteri ve taşıma testleri
- Kabul kriterleri: Ortak taşıma izin verilmeyen host veya IP için bağlantı açmaz. Yönlendirme izni verilen çağrıda yeni hedef yeniden denetlenir. PDF renderer ve Ollama testleri kurulum origin'ine bağlı sabit yolları doğrular. Ortak host kuralı ve bütünleşime özgü origin ve yol kuralları ağ envanterinde açıklanır.
- Doğrulama: Ortak taşıma, PDF renderer ve Ollama için 22 hedefli test geçti. ASVS envanterinde diğer giden isteklerin port ve yol denetimi açık tutuldu.

### P7-T16jj — XPath ve bellek sınırlarının kapsamını kaydet

- [x] Durum
- Bağımlılık: P7-T02ib, P7-T10a2, P7-T16ji
- Referans: §2.9, ADR 1636, ADR 1644, ASVS 1.2.7 ve 1.4.1
- Dosyalar: ASVS kanıtı, SAML ve sandbox sınamaları
- Kabul kriterleri: Birinci parti SAML XML okuma biçimi ve XPath kullanan kilitli bağımlılık zinciri kaydedilir. Konuk bellek ve yığın sınırları ile yerel bağımlılıkların ayrı kanıt gereksinimi belgelenir. İlgili SAML ve sandbox testleri geçer.
- Doğrulama: SAML protokolü, QuickJS değerlendirmesi ve kaynak ömrü için 17 test geçti. Gerçek PostgreSQL üzerinde SAML metadata içe aktarma ve yetki matrisi geçti. ASVS envanterinde ilk değerlendirme bekleyen madde kalmadı. Açık maddelerin kapsamı ayrı ayrı kayıtlıdır.

## 4. Çıkış kapısı

- [x] P7-T16 güvenlik paketi temiz.
- [x] ASVS Seviye 2'de değerlendirme bekleyen maddeler için kanıt veya uygulanabilirlik kararı kaydedildi.
- [x] Alan şifreleme taraması (P7-T06) temiz.
- [x] Audit zinciri kurcalama testi (P7-T08) yeşil.
- [x] OIDC, SAML ve SCIM E2E'leri yeşil.
- [x] Helm yükseltme testi (P7-T14) yeşil.
- [x] Ayrı Helm API ve worker dağıtımında PDF önizlemesi ve belge kuyruğu (P7-T14h) yeşil.

Tarayıcı kapsamı `00 §6` tablosuna göre değerlendirilir. Mobil Safari tabanını P7-T16gr'deki gerçek iOS 16.0 form raporu karşılar. Elle başlatılan alternatif iOS koşucuları ve simülatör toparlama denemeleri isteğe bağlı CI altyapısı işleridir. Masaüstü Safari için macOS 26 ARM64 ve macOS 15 Intel üzerinde paketli form akışı PDF bırakma ve bir kalıcı yanıtla tamamlanır. En güncel iki ardışık ana sürüm aranır. Yalnız aynı aday ve CI koşusunda bu iki rapor ile `macos-15` ve `macos-26-intel` ölçümlerinin tamamı tek ana sürüm gösterirse bu sürüm iki mimaride yeterlidir. Önceki sürüm raporda ve kontrol listesinde kapsam açığı olarak kalır. İki ardışık sürüm yeniden sunulduğunda iki akışın da farklı sürümleri kanıtlaması gerekir. [ADR 1661](../../adr/1661-evaluate-desktop-safari-coverage-by-runner-inventory.md) [ADR 1365](../../adr/1365-use-browser-versions-for-release-coverage.md)

Çıkış provasında sentetik hassas veriler için PostgreSQL dökümü tarandı, denetim zincirindeki değişiklik saptandı, OIDC ve SAML akışları gerçek Keycloak ile ve SCIM yaşam döngüsü gerçek HTTP/PostgreSQL ile doğrulandı.
