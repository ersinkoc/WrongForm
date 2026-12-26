# 03 — Veri modeli

Tüm çekirdek tablolar `core` schema'sındadır. Kuyruk `pgboss` schema'sında, her eklentinin kendi tabloları `plugin_<id_alt_cizgili>` schema'sındadır (`locale-tr` → `plugin_locale_tr`). Drizzle şeması Postgres adaptöründe (`packages/postgres/src/schema/*.ts`), migration'lar `packages/kernel/migrations/` altındadır.

Aşağıdaki DDL normatiftir: kolon adları, tipleri ve kısıtlar birebir uygulanır. "Faz" sütunu tablonun hangi fazda oluşturulduğunu gösterir.

Drizzle tablo tanımları tipli sorgulara açıktır. `FORCE ROW LEVEL SECURITY`, rol izinleri ve audit trigger'ı ilgili çekirdek migration'ları üzerinden uygulanır. Şema eşleştirme testi Drizzle tablolarını, kolon tipini, zorunluluğu ve temel kısıtları migration dosyalarıyla karşılaştırır.

## 1. Roller ve bağlantılar

| DB rolü | Kullanım | RLS |
| --- | --- | --- |
| `wrongform_app` | API ve worker'ın tenant bağlamındaki tüm sorguları | Tabi (`FORCE ROW LEVEL SECURITY`) |
| `wrongform_platform` | Super admin uçları, tenant'lar arası iş planlayıcılar, migration | `BYPASSRLS` |
| `wrongform_plugin_<id>` | Eklentinin kendi schema'sı (Faz 8'de opsiyonel ayrı rol) | Tabi |

Kod `db.app` ve `db.platform` olarak iki havuz kullanır. `db.platform` sadece `kernel/src/db/platform.ts` içinden, açık bir izin listesiyle erişilebilir.

Kernel, iki bağlantı adresini ayrı ayrı doğrular ve doğrudan beklenen oturum rolünü arar. Platform adresi isteğe bağlıdır. Adres verilmediyse yalnız tenant işlemleri açılır. İzinli platform işlem adları `identity`, `tenancy`, `plugins`, `migrations`, `jobs`, `outbox`, `audit` ve `rateLimit` olur. Her işlem kendine ait transaction içinde yürütülür. DB adaptörü sorgu yolunu `pg_catalog, core` olarak sabitler. Callback kapsamı bittiğinde transaction sorgu nesnesi geçersiz olur.

`runCoreMigrations` kurulum bağlantısıyla çalışır. `NNNN_ad.sql` dosyaları leksikografik sırada, `0001_core.sql` ile başlayarak yürütülür. PostgreSQL transaction advisory lock'ı uygulamaları serileştirir. Dosya baytlarının SHA-256 değeri `core.schema_migrations` tablosunda tutulur. Eşleşen uygulamalar atlanır. Değişmiş checksum görüldüğünde transaction geri alınır.

`runMigrations`, çekirdek migration'ını ve doğrulanmış eklentilerin `migrations/` dosyalarını aynı transaction içinde uygular. Eklentiler bağımlılık sırasıyla işlenir. Her eklentinin kalıcı şeması `plugin_<id_alt_cizgili>` ve migration rolü `wrongform_migrate_<id_alt_cizgili>` olur. Rol oturum açamaz, başka rollerin üyesi olamaz ve kendi şeması haricinde kalıcı nesne oluşturma yetkisi taşımaz. Geçici çalıştırma fonksiyonu eklentinin rolüne ait olur. Fonksiyonun varsayılan PUBLIC çalıştırma yetkisi kaldırılır ve fonksiyon uygulamadan sonra silinir. Eklentinin arama yolu kendi şemasıdır ve sistem katalogları PostgreSQL tarafından çözümlenir.

Başlangıç migration'ı veritabanı kurulum rolüyle transaction içinde yürütülür. `wrongform_platform`, `core` schema'sının ve çekirdek tabloların sahibi olur. `wrongform_app` üyesiz ve `NOBYPASSRLS` bir login rolüdür. Uygulama rolü tenant tablolarına, plan okumalarına ve belgelenmiş tenant kapsamlı üyelik arayüzlerine erişir. Global kimlik tablolarına, sıraya alma yönetimine ve migration kayıtlarına doğrudan erişim kernel'in izinli platform yollarından yapılır. Rol kimlik bilgileri kurulumda sağlanır.

## 2. RLS kalıbı

Tenant'a ait her tablo için:

```sql
ALTER TABLE core.<t> ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.<t> FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.<t>
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
```

`withTenant(tenantId, fn)` her transaction başında `SELECT set_config('app.tenant_id', $1, true)` çalıştırır. NULL ve boş ayar hiçbir tenant satırını görünür yapmaz. `tenants.id` ile `audit_seq.tenant_key` aynı politikayı kendi anahtarları üzerinden uygular. Platform sırrı, event'i, audit satırı ve boş audit sıra anahtarı yalnız platform rolüne görünür. Migration ön kontrolü çekirdek tabloların zorunlu RLS ayarını ve etkin tenant ile eşitlik gerektiren okuma ve yazma koşullarını doğrular. `audit_chain_checks` kuruluş oturumlarına kapalıdır. `templates` yalnız `tenant_id IS NULL` olan sistem kayıtları için ek okuma politikasına izin verir. [ADR 1575](../adr/1575-verify-installed-tenant-policy-predicates.md)

Export okuması, `withTenant` içinde isteğe bağlı salt okunur `REPEATABLE READ` anlık görüntüsünü açar. İzolasyon seviyesi tenant kapsamını kuran ilk sorgudan önce seçilir. Varsayılan tenant işlemleri mevcut transaction kipini kullanır. Bkz. [ADR 0436](../adr/0436-export-read-snapshot.md).

Tenant içi rol ve workspace referansları `(tenant_id, id)` çiftine bağlanır. Bu kısıt üyelik rolü, workspace üstü ve workspace yetki kaydına uygulanır.

## 3. Platform ve kimlik (Faz 1)

Açık bağlantılarda kullanılan kurulum adresi globaldir. Tarayıcıdan ilk yönetici oluşturulurken hesap ve denetim satırıyla aynı transaction'da yazılır. `singleton` anahtarı tek satırı zorunlu kılar. Platform rolü tablonun sahibidir. Uygulama rolü, tenant davet işinde yalnız public URL sütununu okuyabilir.

```sql
core.installation_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  public_url text NOT NULL
)
```

```sql
core.plans (
  id text PK, name text NOT NULL,
  limits jsonb NOT NULL,            -- {forms, members, submissionsPerMonth, storageBytes, aiTokensPerMonth, customDomains}; null = sınırsız
  created_at timestamptz NOT NULL DEFAULT now(),
  revision bigint NOT NULL DEFAULT 1
)
core.tenants (
  id text PK, slug text UNIQUE NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,47}$'),
  name text NOT NULL, status text NOT NULL CHECK (status IN ('active','suspended','deleted')),
  plan_id text NOT NULL REFERENCES core.plans,
  settings jsonb NOT NULL DEFAULT '{}',   -- locale, timezone, ai, branding varsayılanları
  response_retention_min_days bigint,   -- otomatik işlemin asgari süresi, kayıtlı yayın kuralı varsa
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  revision bigint NOT NULL DEFAULT 1
)  -- RLS: id alanına §2 kalıbı
core.tenant_domains (
  id text PK, tenant_id text NOT NULL REFERENCES core.tenants,
  hostname text NOT NULL, verification_token_hash text NOT NULL,
  verified_at timestamptz, tls_status text NOT NULL DEFAULT 'pending',  -- pending|issued|failed
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz, revision bigint NOT NULL DEFAULT 1
)  -- Faz 3
core.users (
  id text PK, email citext UNIQUE NOT NULL, name text NOT NULL,
  password_hash text, locale text NOT NULL DEFAULT 'en',
  is_platform_admin boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active',   -- active|disabled
  created_at timestamptz NOT NULL DEFAULT now(), last_login_at timestamptz,
  preferences jsonb NOT NULL DEFAULT '{}'  -- global account settings
)  -- RLS yok; erişim kernel identity servisi üzerinden
core.roles (
  id text PK, tenant_id text NOT NULL, key text NOT NULL, name text NOT NULL,
  permissions text[] NOT NULL, is_system boolean NOT NULL DEFAULT false,
  archived_at timestamptz, revision bigint NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, key), UNIQUE (tenant_id, id)
)
core.memberships (
  id text PK, tenant_id text NOT NULL, user_id text NOT NULL REFERENCES core.users,
  role_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('invited','active','removed')),
  invite_token_hash text, invited_by text, created_at timestamptz NOT NULL DEFAULT now(),
  revision bigint NOT NULL DEFAULT 1, invite_expires_at timestamptz, invite_delivery jsonb,
  UNIQUE (tenant_id, user_id), FOREIGN KEY (tenant_id, role_id) REFERENCES core.roles (tenant_id, id)
)
core.workspaces (
  id text PK, tenant_id text NOT NULL, parent_id text,
  name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz, revision bigint NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, id), FOREIGN KEY (tenant_id, parent_id) REFERENCES core.workspaces (tenant_id, id)
)
core.workspace_grants (
  id text PK, tenant_id text NOT NULL, workspace_id text NOT NULL,
  principal_type text NOT NULL CHECK (principal_type IN ('user','role')), principal_id text NOT NULL,
  permissions text[] NOT NULL, revoked_at timestamptz, revision bigint NOT NULL DEFAULT 1,
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES core.workspaces (tenant_id, id)
)
core.auth_identities (
  id text PK, user_id text NOT NULL REFERENCES core.users,
  provider text NOT NULL, subject text NOT NULL, data jsonb NOT NULL DEFAULT '{}',
  UNIQUE (provider, subject)
)  -- passkey, totp, oidc, saml kimlikleri
core.sessions (
  id text PK, user_id text NOT NULL REFERENCES core.users, token_hash text UNIQUE NOT NULL,
  active_tenant_id text, mfa_verified_at timestamptz, ip inet, user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, revoked_at timestamptz
)
core.api_keys (
  id text PK, tenant_id text NOT NULL, name text NOT NULL, prefix text NOT NULL,  -- 'wf_live_ab12'
  token_hash text UNIQUE NOT NULL, scopes text[] NOT NULL, created_by text NOT NULL,
  expires_at timestamptz, last_used_at timestamptz, revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
)
```

OIDC çalışma alanı izinleri `core.workspace_grants.oidc_managed = true` ile işaretlenir ve kullanıcı kapsamında tutulur. Her kuruluş, çalışma alanı ve kullanıcı birleşiminde tek etkin OIDC izni bulunur. Senkronizasyon yalnız bu işaretli izinleri yeniler. Üyelik kaldırıldığında diğer kullanıcı izinleriyle birlikte iptal edilir.

OIDC kimlik kaydı `provider = 'oidc'` kullanır. `subject`, kuruluş, sağlayıcı kaydı, issuer, OAuth istemci kimliği ve doğrulanmış `sub` birleşiminin SHA-256 özetidir. E-posta ve claim değerleri `data` alanına yazılmaz. İlk eşleme yalnız doğrulanmış e-postayla yapılır. Mevcut hesabı ilk kez eşlemek için e-posta alan adı aynı kuruluşta doğrulanmış ve arşivlenmemiş olmalıdır. Yeni hesap eşlemesi, üyelik ve oturum açma işlemi aynı veritabanı işlemi içinde tamamlanır.

OIDC oturumunda `primary_method = 'oidc'`, `active_tenant_id` ve sağlayıcı kaydı ile revizyonu birlikte bulunur. Oturum doğrulaması etkin kullanıcı, kuruluş, üyelik, rol ve aynı etkin sağlayıcı revizyonunu arar. OIDC ile açılan oturumda kuruluş kapsamı değiştirilemez.

Genel hesap etkin durumdan çıkarıldığında veritabanı aynı işlemde hesaba ait yönetim oturumlarında `revoked_at` değerini yazar. Kayıtlar ve önceki iptal zamanları saklanır. Yeni oturum üretimi hesap satırı üzerinde durum değişikliğiyle sıralanır. Bkz. [ADR 1137](../adr/1137-revoke-sessions-on-account-disable.md).

SAML sağlayıcısının kaydı etkin imza sertifikalarını, HTTPS giriş adresini ve rol eşleme ayarlarını saklar. Kuruluş giriş durumu yalnız RelayState ve tarayıcı kanıtının özetlerini, istek kimliğini, sağlayıcı revizyonunu ve güvenli dönüş yolunu içerir. Süresi dolan veya daha önce tüketilen durum oturum açamaz. Bkz. [ADR 0842](../adr/0842-saml-login-state.md).

Sağlayıcının `portal_login_enabled` alanı varsayılan kapalıdır. `core.saml_portal_approvals` kuruluş ve sağlayıcı kapsamında imzalı assertion, onay kanıtı ve tarayıcı bağının yalnız özetlerini, sağlayıcı revizyonunu ve en çok beş dakikalık onay zaman aralığını saklar. Şifreli kimlik taslağı tarayıcının `HttpOnly` çerezine bağlanır. Onay tablosu kimlik veya claim değeri taşımaz. Sağlayıcı aynı assertion özetini ikinci kez kaydedemez. Bkz. [ADR 0850](../adr/0850-saml-identity-provider-initiated-login.md).

SAML oturumunda `primary_method = 'saml'`, kuruluş, sağlayıcı kaydı ve sağlayıcı revizyonu birlikte bulunur. Oturum kapsamı OIDC ile aynı kuruluş ve etkin üyelik sınırlarını kullanır. Sağlayıcı sürümü veya etkinliği değiştiğinde oturum doğrulaması başarısız olur. Bkz. [ADR 0843](../adr/0843-tenant-bound-saml-sessions.md).

SCIM kullanıcı kaydındaki `directory_manages_role` etkin dizin üyeliğinin rolünü kimin belirlediğini saklar. Eski özel rol atamaları yönetim sahipliğinde kalır. Normal üye yönetiminde farklı rol seçimi dizin atamasını kapatır. Bkz. [ADR 0875](../adr/0875-scim-membership-role-sync.md).

Çalışma alanı izinlerinde `scim_managed` dizin kaynağını belirtir. Yalnız kullanıcı hedefini destekler. OIDC/SAML ve doğrudan izin atamalarından ayrıdır. Dizin, çalışma alanı ve kullanıcı başına tek etkin dizin izni tutar. Bkz. [ADR 0877](../adr/0877-scim-workspace-grants.md).

Kuruluşun hareketsizlik eşiği etkinse `core.tenant_session_activity`, kuruluş ve oturum bileşiminde son yetkili yönetim etkinliğini saklar. İlk etkinliğin dayanağı oturumun başlangıç zamanıdır. Bkz. [ADR 0917](../adr/0917-tenant-session-idle-timeout.md).

Oturumun `mfa_method` alanı doğrulanmış yöntemi `totp`, `passkey` veya `recovery-code` olarak saklar. Eski ve yöntemi bilinmeyen doğrulamalar `NULL` kalır. Yöntem doğrulama zamanı ve oturum belirteciyle aynı işlemde yazılır. Bkz. [ADR 0890](../adr/0890-session-second-factor-method.md).

SCIM hizmet belirteci kuruluş kimliği, isim, ön ek, belirteç özeti, oluşturma aktörü, son kullanım, son geçerlilik ve iptal zamanlarını saklar. Belirtecin ham değeri kalıcı kayda yazılmaz. Yönetim oturumu ve normal API anahtarı ile aynı sayılmaz. Bkz. [ADR 0849](../adr/0849-scim-organization-credentials.md).

`core.scim_users` ayrı `scu_` kaynak kimliğini kuruluşun `(tenant_id, user_id)` üyeliğine bağlar. `user_name` doğrulanmış kuruluş e-posta adresinin dizin kopyasıdır. Dış kimlik verilirse kuruluşta tekildir. Görünür etkinlik üyelik durumundan hesaplanır. `deleted_at` kaynak erişimini kapatır ve kimlik bağını korur. Bkz. [ADR 0856](../adr/0856-scim-user-storage.md).

`core.scim_groups` dizin grubu için `scg_` kimliğini, kuruluş içi tekil görünen adı ve isteğe bağlı tekil dış kimliği saklar. `core.scim_group_members` aynı kuruluştaki grup ve `scim_users` kaydını birleştirir. Kapanan bağlantı ve grup kendi zaman alanıyla saklanır. Bkz. [ADR 0860](../adr/0860-scim-group-storage.md).

`core.scim_role_mappings` kuruluş başına sıralı grup eşleme kurallarını ve kaydın revizyonunu saklar. Grup eşlemesi görünen ad yerine sabit `scg_` kimliğini kullanır. Bkz. [ADR 0871](../adr/0871-scim-role-mapping-settings.md).

`0005_identity_lookup.sql`, oturum doğrulamasında kullanıcıya ait MFA kaydını aramak için `auth_identities (user_id, provider)` indeksini ekler. Oturum token özeti mevcut tekil indeksle bulunur.

Yeni tenant kurulumu, ilgili satırları ve `tenant.created` ile ilk `member.joined` event'lerini `withPlatform('tenancy')` transaction'ında hedef tenant kimliğiyle yazar. `core.platform_creation_requests` platform oluşturma işlemlerinin idempotency kayıtlarını aktör, eylem ve anahtar özetiyle ayırır. Başarılı yanıt ve sona erme zamanı aynı transaction'da saklanır. Yeni oluşturma isteklerinde süresi dolan kayıtlar sınırlı gruplar halinde temizlenir. Uygulama rolüne tablo izni verilmez.

`0010_platform_resource_revisions.sql`, mevcut plan ve tenant satırlarına başlangıç revizyonu verir. Postgres trigger'ı her satır güncellemesinde revizyonu artırır. Platform PATCH mevcut satırı kilitledikten sonra revizyon etiketini karşılaştırır ve değişiklik event'ini aynı transaction'da yazar.

`0011_tenant_role_management.sql` rol revizyonu, arşiv zamanı ve RLS korumalı `core.tenant_creation_requests` tablosunu ekler. Tenant oluşturma istekleri tenant, aktör, işlem ve anahtar özetiyle ayrılır. Aktif veya davetli üyelikler ve role atanmış workspace grant'leri aktif rol ister. Rol arşivi rolü kilitleyip bağlı kayıtları denetler. Arşivlenmiş roller izin çözümlemesinde kullanılmaz.

`0012_workspace_management.sql` çalışma alanı arşivi, grant iptali ve revizyonları ekler. Aktif alt alan ve grant yazımları hedef alan satırını paylaşımlı kilitle doğrular. Çalışma alanı ağacı ve grant yönetimi değişiklikleri tenant satırına yazım kilidi alır. İptal edilen grant rol arşivini engellemez.

`0013_tenant_membership_management.sql` üyelik revizyonunu ve salt okunur `core.tenant_member_directory` görünümünü ekler. Görünüm `app.tenant_id` ile sınırlandırılır. Aktif ve davetli kayıtlar için üyelik alanları, ad ve e-posta görünür. Uygulama rolünün global kullanıcı tablosuna doğrudan erişimi kapalıdır. Üyelik yazımları tenant satırı kilidi altında son aktif sistem sahibi kontrolü, erişim iptalleri ve olay yazımıyla birlikte yürür.

`0014_tenant_invitations.sql` davet süresini, şifreli teslim zarfını ve tenant izniyle sınırlı hesap eşleme işlevini ekler. Görünüm, teslim için hesap dilini ve hesabın etkinlik durumunu da sunar. Davet durumundaki üyelik, etkin tenant kapsamında ve doğrulanmış üyelik yönetimi yetkisiyle kullanıcı adresine eşlenir. Yeni adres asgari, parolasız kullanıcı kaydı oluşturur. Hesap eşleme, kota, üyelik ve olay aynı transaction'da işlenir. Token özeti geçerli hesap adresini, tenant ve üye kimliklerini bağlar. Teslim, kabul ve kaldırma şifreli zarfı temizler. Zarfın tek başına temizlenmesi üyelik revizyonunu değiştirmez.

`tenants.settings` içindeki Faz 1 genel ayarları `locale`, `timezone` ve `branding.{primary,primaryContrast}` alanlarıdır. Yöneticinin kısmi güncellemesi diğer ayarları ve marka alanlarını korur. Üye kullanım okuması plan ve üyelikleri tek tenant kapsamlı sorgudan alır. Davet ayırma ile aynı aktif üye ve geçerli davet hesabını kullanır. Davet kabulü yalnız etkin üyelik sayısına bakar.

`api_keys.token_hash` tüm Bearer token'ın SHA-256 özetidir. `prefix` görüntülenebilir ilk 12 karakterdir. Token'ın tenant bölümü RLS kapsamını seçer. Anahtarın sahibi, rolü, geçerlilik süresi ve iptal durumu doğrulanır. Oluşturma tekrarında gereken token, tenant ve aktöre bağlı sürümlü şifreli zarf olarak `tenant_creation_requests` tablosunda saklanır.

TOTP, `auth_identities` satırında `provider = 'totp'` ve `subject = user_id` kullanır. Bekleyen kaydın şifreli sırrı oturum kimliği ve son kullanma zamanı ile saklanır. Etkin kayıt şifreli sırrı, son başarılı TOTP adımını ve kalan kurtarma kodlarının özetlerini taşır.

İzinli TOTP kaldırma hesap kilidi altında etkin kimlik satırını ve içindeki şifreli sır ile kurtarma kodu özetlerini siler. Tüm oturumlar ve kaldırma denetimi aynı transaction'da güncellenir. Eşzamanlı oturum açma işlemi faktör durumunu hesap kilidini aldıktan sonra okur.

`0006_magic_login_tokens.sql`, platform kimlik işlemlerine ait `core.magic_login_tokens` tablosunu ekler. `token_hash` tekil SHA-256 özetidir. `user_id`, `issued_at`, `expires_at` ve `consumed_at` bağlantının sahibini ve geçerliliğini belirler. `0186_magic_link_issued_at.sql` ile yeni bağlantılar PostgreSQL üretim zamanını alır. Eski kayıtlarda `issued_at` boş kalır ve geçerlilik ilk on beş dakikalık son tarihten hesaplanır (ADR 1132). Tüketim ve `core.sessions` insert'i aynı transaction'da gerçekleşir. `platform_destination` etkinse hedef kurulum yönetimidir, varsayılanı kuruluş çalışma alanıdır. `0209_magic_login_return_to.sql` doğrulanmış isteğe bağlı yönetim yolunu `return_to` alanına ekler. Boş kayıtlar kendi alanının varsayılan sayfasına döner. [ADR 0959](../adr/0959-email-sign-in-destination.md) · [ADR 1510](../adr/1510-preserve-email-sign-in-destinations.md)

Geçiş anahtarı doğrulama kanıtı kurulumun `core.passkey_challenges` tablosunda tutulur. Kayıt amaç, origin, isteğe bağlı kullanıcı ve oturum, challenge özeti, oluşturma, sona erme ve tüketim zamanlarını taşır. Hesaba bağlı doğrulamalar etkin oturum koşulunu yeniden denetler. [ADR 0804](../adr/0804-passkey-ceremony-binding.md).

`core.passkey_credentials` etkin ve iptal edilmiş hesap geçiş anahtarlarını saklar. `(rp_id, credential_id)` benzersizdir. Açık anahtar ve 32 bit imza sayacı platform kimlik işlemlerine açıktır. Sahip görünümü yalnız yerel kimliği, etiketi ve zamanları alır. [ADR 0808](../adr/0808-passkey-credential-lifecycle.md).

`core.sessions.primary_method` yeni girişlerde `password`, `magic-link` veya `passkey` yöntemini tutar. Yöntemi bilinmeyen önceki satırlar `NULL` kalır. İkinci faktör geçiş anahtarı yalnız parola veya e-posta bağlantısından sonra açılır. [ADR 0812](../adr/0812-passkey-second-factor.md).

`core.oidc_login_states` kuruluş, sağlayıcı ve yapılandırma revizyonuna bağlı OIDC başlangıç kaydını saklar. State ve tarayıcı kanıtı özetlenir, PKCE doğrulayıcısı şifrelenir. Etkin kuruluşta tek kullanımlık geri çağrı en çok beş dakika geçerlidir. [ADR 0816](../adr/0816-oidc-browser-proof.md).

OIDC ve SAML başlangıç satırları yeniden doğrulama için mevcut oturum kimliği ve belirteç özetini saklar. `core.sessions.federated_verified_at` başarılı sağlayıcı doğrulamasının imzalı zamanını taşır ve normal girişte boş kalır. [ADR 1141](../adr/1141-bind-federated-reauthentication-to-current-session.md).

`core.oidc_providers` kuruluşla ilişkili HTTPS issuer ve istemci yapılandırmasını saklar. Yapılandırma revizyonu değişiklikle artar. Sağlayıcı istemci sırrı `auth-oidc` adına kayıtlı kuruluş sırrıdır. [ADR 0818](../adr/0818-tenant-oidc-provider-configuration.md).

Oturumun `active_tenant_id` seçimi yalnız aktif hedef tenant ve isteği yapan kullanıcıya ait aktif üyelik doğrulandığında yazılır. Tenant ve üyelik, hedef tenant'ın RLS kapsamındaki transaction'da okunur ve oturum güncellemesi boyunca paylaşımlı satır kilidi tutulur. Kendi üyeliklerini listeleme, doğrulanmış kullanıcı kimliğine göre daraltılan platform kimlik işlemidir. `0007_identity_memberships.sql` bu sorgu için aktif üyelikleri kullanıcı kimliğiyle indeksler.

## 4. Eklentiler, sırlar, konfigürasyon (Faz 1)

```sql
core.plugin_installations (          -- platform geneli, RLS yok
  plugin_id text PK, version text NOT NULL, trust text NOT NULL CHECK (trust IN ('core','platform')),
  manifest jsonb NOT NULL, status text NOT NULL CHECK (status IN ('installed','failed','disabled')),
  error text, installed_at timestamptz NOT NULL DEFAULT now(),
  package_name text, approved_permissions text[] NOT NULL DEFAULT '{}', candidate_digest text, permission_approval_digest text
)
core.tenant_plugins (
  tenant_id text NOT NULL, plugin_id text NOT NULL REFERENCES core.plugin_installations,
  enabled boolean NOT NULL DEFAULT false, config jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (tenant_id, plugin_id)
)
core.secrets (
  id text PK, tenant_id text,            -- NULL = platform sırrı (RLS: tenant_id IS NULL satırları sadece platform rolü)
  owner text NOT NULL,                   -- 'core' veya plugin id
  name text NOT NULL, ciphertext bytea NOT NULL, key_version int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE NULLS NOT DISTINCT (tenant_id, owner, name)
)
core.schema_migrations (               -- migration kaydı; RLS yok
  owner text NOT NULL,                   -- 'core' veya plugin id
  name text NOT NULL, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, name)
)
plugin_<id>.kv (                        -- storage:own izinli eklenti, tireler alt çizgi olur
  tenant_id text NOT NULL, key text NOT NULL, value jsonb NOT NULL,
  expires_at timestamptz, PRIMARY KEY (tenant_id, key)
)  -- FORCE RLS; kernel tarafından ayrılmış tablo
core.rate_limit_buckets (              -- RLS yok; eski pencereler saatlik silinir
  key text NOT NULL,                     -- politika ad alanı ve öznenin HMAC özeti
  window_start timestamptz NOT NULL, count int NOT NULL,  -- kabul anının milisaniye kovası
  PRIMARY KEY (key, window_start)
)
core.audit_seq (                       -- tenant başına audit sıra sayacı (tenant_id NULL = platform → '' anahtarı)
  tenant_key text PK, last_seq bigint NOT NULL
)
core.tenant_scripts (                    -- Faz 7
  id text PK, tenant_id text NOT NULL, kind text NOT NULL CHECK (kind IN ('function','validator','export','condition')),
  name text NOT NULL, status text NOT NULL CHECK (status IN ('draft','active','archived')),
  active_version int,                    -- NULL yalnız taslak veya arşiv durumunda
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(), revision bigint NOT NULL,
  UNIQUE (tenant_id, kind, name), UNIQUE (tenant_id, id)
)

core.tenant_script_versions (
  tenant_id text NOT NULL, script_id text NOT NULL, version int NOT NULL,
  source text NOT NULL, source_hash text NOT NULL, created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, script_id, version),
  FOREIGN KEY (tenant_id, script_id) REFERENCES core.tenant_scripts (tenant_id, id)
)
```

Betik adı küçük ASCII harfle başlar ve küçük harf, rakam, alt çizgi ile en çok 63 karakter olur. Kaynağın UTF-8 boyutu 1–32.768 bayttır ve SHA-256 özeti içeriğiyle birlikte denetlenir. Uygulama rolü sürüm satırlarını okur ve ekler. Betik başlığı arşivlenebilir ve adını rezerve tutar. Bkz. [ADR 0888](../adr/0888-immutable-tenant-script-versions.md).

Etkin betik başlığındaki `active_version` aynı kuruluş ve betiğin değişmez sürümüne bağlanır. Taslak ve arşiv bu işaretçiyi boş tutar. Bkz. [ADR 0896](../adr/0896-active-tenant-script-version.md).

`0015_plugin_installation_approvals.sql` paket kimliğini, kalıcı izin onaylarını ve doğrulanmış aday manifest özetini ekler. Önceden paket kimliği bulunmayan kayıtlar yeni onay gerektirir. Açılış eşlemesi PostgreSQL danışma kilidiyle sıralanır. Konfigürasyondan kaldırılan kayıt ve tenant bağlantıları korunur. Uygulama rolü platform kayıtlarına doğrudan erişemez.

`0016_tenant_plugin_catalog.sql`, seçili kurulum metadata'sı için salt okunur `core.tenant_plugin_catalog` görünümünü ve `core.effective_tenant_plugins(tenant_id)` fonksiyonunu tanımlar. Fonksiyon çağıranın RLS yetkileriyle çalışır ve sorgulanan tenant'ı açıkça sınırlar. Saklanan tercih, platform kurulumu hazır değilse veya bağımlılık zinciri etkin değilse çalışma zamanında etkisiz kalır. Tenant yönetimi değişiklikleri tenant satırı ve kurulum kataloğu kilitleriyle sıralanır.

P1-T24h kapsamında kurulum SMTP ayarı `core.secrets` içinde `tenant_id = NULL`, `owner = 'notify-smtp'` ve `name = 'installation-settings'` ile tek şifreli değer olarak saklanır. Mevcut platform sırrı politikası erişimi sınırlar. SMTP URL'si ve gönderici adresi birlikte şifrelenir.

## 5. Formlar ve builder (Faz 2)

Form, tema ve blok ilişkilerinde tenant ve kimlik birlikte doğrulanır. Form slug'ı en çok 80 karakterdir, ASCII küçük harf ve rakam grupları tireyle ayrılır. Yumuşak silme slug'ı rezerve tutar. Sistem şablonlarına tenant rolü yalnız okuma yapabilir. İlk migration form CRUD erişimini açar. Yazma gereken diğer tabloların uygulama yetkileri kendi görevlerinde eklenir.

Builder kataloğu, `blocks` ve `block_versions` üzerinde tenant kapsamlı okuma yapar. Güncel blok sürümü, `(tenant_id, block_id, version)` ile eşleştirilir.

```sql
core.themes (
  id text PK, tenant_id text NOT NULL, name text NOT NULL,
  tokens jsonb NOT NULL, logo_file_id text, custom_css text, created_at timestamptz NOT NULL DEFAULT now(),
  revision bigint NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now(), archived_at timestamptz,
  UNIQUE (tenant_id, id)
)
core.forms (
  id text PK, tenant_id text NOT NULL, workspace_id text NOT NULL,
  slug text NOT NULL, title text NOT NULL,
  status text NOT NULL CHECK (status IN ('draft','published','closed','archived')),
  draft_schema jsonb NOT NULL, draft_rev bigint NOT NULL DEFAULT 0 CHECK (draft_rev >= 0),
  current_version_id text, theme_id text,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz,
  UNIQUE (tenant_id, slug), UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES core.workspaces (tenant_id, id),
  FOREIGN KEY (tenant_id, theme_id) REFERENCES core.themes (tenant_id, id)
)
core.form_ops (
  form_id text NOT NULL, rev bigint NOT NULL CHECK (rev > 0), tenant_id text NOT NULL,
  op_id text NOT NULL, tx_id text NOT NULL,           -- aynı transaction'daki op'lar aynı tx_id
  source text NOT NULL CHECK (source IN ('user','ai','mcp','system','import')),
  actor_id text, kind text NOT NULL, payload jsonb NOT NULL, inverse jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (form_id, rev),
  FOREIGN KEY (tenant_id, form_id) REFERENCES core.forms (tenant_id, id),
  UNIQUE (tenant_id, form_id, op_id)
)
core.form_transactions (
  tenant_id text NOT NULL, form_id text NOT NULL, tx_id text NOT NULL,
  actor_kind text NOT NULL CHECK (actor_kind IN ('user','apiKey')),
  actor_id text NOT NULL, request_hash text NOT NULL, idempotency_key_hash text,
  response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, form_id, tx_id),
  UNIQUE (tenant_id, form_id, actor_kind, actor_id, idempotency_key_hash),
  FOREIGN KEY (tenant_id, form_id) REFERENCES core.forms (tenant_id, id)
)
core.form_pruned_op_ids (
  tenant_id text NOT NULL, form_id text NOT NULL, op_id text NOT NULL,
  PRIMARY KEY (tenant_id, form_id, op_id),
  FOREIGN KEY (tenant_id, form_id) REFERENCES core.forms (tenant_id, id)
)
core.form_versions (
  id text PK, tenant_id text NOT NULL, form_id text NOT NULL,
  version int NOT NULL, schema jsonb NOT NULL, schema_hash text NOT NULL,
  plugin_lock jsonb NOT NULL,          -- {"core-fields":"1.4.0","locale-tr":"1.2.0"}
  draft_rev bigint NOT NULL, notes text,
  published_by text NOT NULL, published_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (form_id, version), UNIQUE (tenant_id, form_id, id),
  FOREIGN KEY (tenant_id, form_id) REFERENCES core.forms (tenant_id, id)
)
core.blocks (
  id text PK, tenant_id text NOT NULL, name text NOT NULL, description text NOT NULL,
  current_version int NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz, UNIQUE (tenant_id, id)
)
core.block_versions (
  block_id text NOT NULL, version int NOT NULL, tenant_id text NOT NULL,
  fragment jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (block_id, version),
  FOREIGN KEY (tenant_id, block_id) REFERENCES core.blocks (tenant_id, id)
)
core.templates (
  id text PK, tenant_id text,          -- NULL = sistem şablonu (RLS: tenant_id IS NULL OR = app.tenant_id)
  name text NOT NULL, category text NOT NULL, locale text NOT NULL,
  schema jsonb NOT NULL, preview_file_id text, created_at timestamptz NOT NULL DEFAULT now()
)
core.comments (
  id text PK, tenant_id text NOT NULL,
  subject_type text NOT NULL CHECK (subject_type IN ('form','submission')), subject_id text NOT NULL,
  anchor jsonb,                        -- {nodeId} | {pageId} | null
  parent_id text, body text NOT NULL, author_id text NOT NULL,
  resolved_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, parent_id) REFERENCES core.comments (tenant_id, id)
)
```

Tenant tema yönetimi RLS altında çalışır. Kayıt revizyonu koşullu güncellemeyi destekler. `archived_at` temayı yeni seçimden kaldırır ve atanmış formlardaki tema ilişkisi korunur. Bkz. [ADR 0400](../adr/0400-theme-record-management.md).

Form yorumları `(tenant_id, subject_id, parent_id, id)` sırasıyla sayfalanır. Yanıt aynı tenant, form ve kök yorumla eşleşir. Bağlamın taslaktan kaldırılması yorum satırını değiştirmez. Bkz. [ADR 0255](../adr/0255-form-comment-threads.md).

Etkin tenant blokları `(tenant_id, id)` kısmi indeksiyle listelenir. Blok satırı kilitlenerek ardışık fragment sürümü eklenir ve işaretçi ilerletilir. Arşiv yalnız `archived_at` zamanını yazar. Bkz. [ADR 0263](../adr/0263-versioned-tenant-blocks.md).

Sistem şablonları `tenant_id IS NULL` satırlarında sabit kimlikle tutulur. Bir şablonun her dil çeşidi ayrı satırdır ve aynı iki dilli metinleri taşır. Satırın `locale` değeri oluşturulan formun varsayılan dilidir. Başlangıç eklemesi var olan şablonları korur. Bkz. [ADR 0265](../adr/0265-system-template-gallery.md).

Form sürümleri tenant RLS ile okunur ve eklenir. Uygulama rolü bir sürümü yerinde güncelleyemez veya silemez.

## 6. Doldurma ve submission'lar (Faz 3)

Formun varsayılan public bağlantısı form satırıyla aynı transaction'da oluşturulur. Slug değişimi aynı bağlantının adresini günceller. Eski formlar migration sırasında bağlanır. Bkz. [ADR 0302](../adr/0302-default-form-access-link.md).

```sql
core.access_links (
  id text PK, tenant_id text NOT NULL, form_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('public','single_use','personal','expiring')),
  slug text,                           -- public: okunabilir, (tenant_id, slug) tekil
  token_hash text UNIQUE,              -- diğerleri: tahmin edilemez token
  prefill jsonb NOT NULL DEFAULT '{}', locked_keys text[] NOT NULL DEFAULT '{}',
  recipient jsonb,                     -- personal: {email, name}
  max_submissions int, used_count int NOT NULL DEFAULT 0,
  opens_at timestamptz, closes_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'revoked')),
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (tenant_id, slug), UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, form_id, id),
  FOREIGN KEY (tenant_id, form_id) REFERENCES core.forms (tenant_id, id)
)
-- Her form için bir public bağlantı. Public satır slug, diğer satırlar yalnız token özeti taşır.
-- Single-use sınırı 1. Expiring satırında kapanış zamanı zorunlu.
core.respondent_sessions (
  id text PK, tenant_id text NOT NULL, form_id text NOT NULL, form_version_id text NOT NULL,
  link_id text NOT NULL, token_hash text NOT NULL UNIQUE,
  now_anchor timestamptz NOT NULL,     -- engine'e verilen $now
  initial_values jsonb NOT NULL DEFAULT '{}', locked_keys text[] NOT NULL DEFAULT '{}',
  link_context jsonb NOT NULL DEFAULT '{"prefill":{},"url":{}}',
  resume_token_hash text UNIQUE, -- ten-minute authorization, see migration 0187
  verified jsonb NOT NULL DEFAULT '{}',
  page_clock jsonb NOT NULL DEFAULT '{}', -- {page, since, spent}, yalnız sayfa süresi sınırlıysa
  verification_failures int NOT NULL DEFAULT 0 CHECK (verification_failures BETWEEN 0 AND 5),
  ip_hash text, ua_hash text, locale text NOT NULL, expires_at timestamptz NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, form_id, link_id) REFERENCES core.access_links (tenant_id, form_id, id),
  FOREIGN KEY (tenant_id, form_id, form_version_id) REFERENCES core.form_versions (tenant_id, form_id, id)
)
-- link_context.device yalnız formun ifadeleri $link.device kullanıyorsa yazılır (ADR 1687).
-- verified, hassas iletişim kanalı için doğrulanmış değerin sürümlü şifreli zarfını taşır.
core.respondent_drafts (
  session_id text PK, tenant_id text NOT NULL,
  values jsonb NOT NULL, encrypted_values bytea, key_version int,
  current_page_id text, updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (tenant_id, session_id) REFERENCES core.respondent_sessions (tenant_id, id)
)
-- Hassas yayının yeni taslaklarında values = '{}'. Şifreli alanlar çift olarak bulunur.
core.respondent_verifications (
  tenant_id text NOT NULL, session_id text NOT NULL, channel text NOT NULL,
  nonce text NOT NULL, code_hash text NOT NULL, recipient_ciphertext bytea NOT NULL, key_version int NOT NULL,
  issued_at timestamptz NOT NULL, expires_at timestamptz NOT NULL, closed_at timestamptz,
  PRIMARY KEY (tenant_id, session_id, channel),
  FOREIGN KEY (tenant_id, session_id) REFERENCES core.respondent_sessions (tenant_id, id)
)
core.submissions (
  id text PK, tenant_id text NOT NULL, form_id text NOT NULL, form_version_id text NOT NULL,
  number bigint NOT NULL,              -- form içinde artan sıra no (form_submission_counters ile)
  link_id text, session_id text,
  status text NOT NULL DEFAULT 'new',  -- 'new' | form'un tanımladığı durumlar | workflow durumları
  values jsonb NOT NULL, encrypted_values bytea, key_version int,
  receipt_recipient bytea, receipt_recipient_key_version int, -- hassas makbuz adresi
  protected_email_hashes text[] NOT NULL, -- korumalı e-posta alanlarının kuruluş kapsamlı HMAC özeti
  meta jsonb NOT NULL,                 -- {locale, durationMs, country, device, utm, source:'web'|'api'|'import', timeLimit?:'met'|'exceeded', questionMs?}
  respondent_email citext, tags text[] NOT NULL DEFAULT '{}', assignee_id text,
  edit_token_hash text, edit_token_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz, anonymized_at timestamptz,
  verified_email_hash text, verified_phone_hash text, -- tenant, form ve kanal kapsamlı HMAC
  revision bigint NOT NULL DEFAULT 1,  -- yanıt güncellemesinde artar
  UNIQUE (form_id, number), UNIQUE (tenant_id, id), UNIQUE (edit_token_hash),
  FOREIGN KEY (tenant_id, form_id, form_version_id) REFERENCES core.form_versions (tenant_id, form_id, id),
  FOREIGN KEY (tenant_id, form_id, link_id) REFERENCES core.access_links (tenant_id, form_id, id),
  FOREIGN KEY (tenant_id, session_id) REFERENCES core.respondent_sessions (tenant_id, id)
)
core.form_submission_counters (
  form_id text PK, tenant_id text NOT NULL, last_number bigint NOT NULL,
  FOREIGN KEY (tenant_id, form_id) REFERENCES core.forms (tenant_id, id)
)
core.submission_events (
  id text PK, tenant_id text NOT NULL, submission_id text NOT NULL,
  type text NOT NULL,                  -- created|edited|status_changed|assigned|tagged|note|deleted|document_generated|...
  actor jsonb NOT NULL, data jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, submission_id) REFERENCES core.submissions (tenant_id, id)
)
-- Sıra numaraları 1 ile Number.MAX_SAFE_INTEGER arasındadır.
-- Uygulama rolü üç tabloyu okuyup ekleyebilir. Sayaç numarası, yanıt değerleri ve izinli yanıt üstverileri ayrı sütun yetkileriyle güncellenir.
-- Yanıt kaldırma deleted_at ve updated_at alanlarını günceller, revizyonu artırır ve deleted olayını aynı işlemde yazar.
core.submission_monthly_usage (
  tenant_id text NOT NULL, period text NOT NULL,
  accepted_count bigint NOT NULL, PRIMARY KEY (tenant_id, period)
)
-- UTC ayı YYYY-MM biçimindedir. Sayaç ilk geçişte geçerli ayın saklanan yanıtlarından alınır.
-- Yeni kabul aynı işlemde sayılır. Çevrimdışı hazırlık sayacı hedef kuruluş kaydı etkinleşmeden önce kopyalar. ADR 1173.
core.submission_correction_requests (
  id text PK, tenant_id text NOT NULL, submission_id text NOT NULL,
  note text NOT NULL, field_keys text[], -- null: yayımdaki düzenlenebilir alanlar
  token_digest text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL, expires_at timestamptz NOT NULL, completed_at timestamptz,
  workflow_task_id text UNIQUE,
  FOREIGN KEY (tenant_id, submission_id) REFERENCES core.submissions (tenant_id, id),
  FOREIGN KEY (tenant_id, workflow_task_id) REFERENCES core.workflow_tasks (tenant_id, id)
)
-- RLS tenantı zorunlu kılar. E-posta özgün doğrulanmış yanıttan okunur ve yeniden saklanmaz.
-- 0188: token_digest kurtarma tanıtıcısını taşır. authorization_nonce ve authorization_digest e-posta kanıtını bağlar.
-- Tek kullanımlık değişim editor_digest alanını doldurur. authorization_expires_at her iki kanıtı da sınırlar.
core.saved_views (
  id text PK, tenant_id text NOT NULL, form_id text NOT NULL, owner_id text,  -- NULL = paylaşılan
  name text NOT NULL, query jsonb NOT NULL, revision bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, form_id) REFERENCES core.forms (tenant_id, id)
)
-- Kişisel görünüm sahibinin aktör kimliğini saklar. Paylaşılan görünüm owner_id NULL taşır.
-- Seçilen görünümün kaydı uygulama izinleri ve RLS kapsamında kaldırılır, outbox olayı ve denetim kaydı aynı işlemde yazılır.
core.files (
  id text PK, tenant_id text NOT NULL, adapter text NOT NULL, storage_key text NOT NULL,
  name text NOT NULL, mime text NOT NULL, size bigint NOT NULL, sha256 text,
  content_key_version int CHECK (content_key_version > 0), -- NULL: düz dosya, size ve sha256 özgün içerik
  status text NOT NULL CHECK (status IN ('uploading','quarantined','clean','rejected','deleted')),
  owner_type text NOT NULL,            -- respondent_session|submission|theme|template|document|export|gdpr|ai|form_media
  owner_id text NOT NULL, respondent_session_id text,  -- ilk dolduran oturumu
  media_workspace_id text,            -- form_media sahibinin çalışma alanı
  scan jsonb,                           -- {state:'pending'|'clean'|'rejected', checkedAt?, signature?}
  meta jsonb NOT NULL DEFAULT '{}',     -- {width,height,pages}
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz,
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, id, respondent_session_id),
  UNIQUE (adapter, storage_key),
  FOREIGN KEY (tenant_id, respondent_session_id) REFERENCES core.respondent_sessions (tenant_id, id),
  FOREIGN KEY (tenant_id, media_workspace_id) REFERENCES core.workspaces (tenant_id, id),
  FOREIGN KEY (tenant_id, content_key_version) REFERENCES core.file_key_references (tenant_id, version)
)
core.file_storage_usage (
  tenant_id text PK,
  retained_bytes bigint NOT NULL CHECK (retained_bytes > 0)
)
core.form_version_media (
  tenant_id text NOT NULL, form_id text NOT NULL, version_id text NOT NULL, file_id text NOT NULL,
  PRIMARY KEY (tenant_id, form_id, version_id, file_id),
  FOREIGN KEY (tenant_id, form_id, version_id) REFERENCES core.form_versions (tenant_id, form_id, id),
  FOREIGN KEY (tenant_id, file_id) REFERENCES core.files (tenant_id, id)
)
core.uploads (                         -- tus oturumları
  id text PK, tenant_id text NOT NULL, file_id text NOT NULL UNIQUE,
  length bigint NOT NULL, offset_bytes bigint NOT NULL DEFAULT 0,
  owner_session_id text, owner_user_id text, metadata jsonb NOT NULL,
  expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), staged_deleted_at timestamptz,
  FOREIGN KEY (tenant_id, file_id) REFERENCES core.files (tenant_id, id),
  FOREIGN KEY (tenant_id, file_id, owner_session_id) REFERENCES core.files (tenant_id, id, respondent_session_id)
)
core.datasets (
  id text PK, tenant_id text NOT NULL REFERENCES core.tenants,
  key text NOT NULL, name text NOT NULL, columns jsonb NOT NULL, row_key_column text NOT NULL,
  active_version int NOT NULL DEFAULT 0, row_count int NOT NULL DEFAULT 0,
  revision bigint NOT NULL DEFAULT 1, archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, key), UNIQUE (tenant_id, id)
)
core.dataset_versions (
  tenant_id text NOT NULL, dataset_id text NOT NULL, version int NOT NULL,
  row_count int NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, dataset_id, version),
  FOREIGN KEY (tenant_id, dataset_id) REFERENCES core.datasets (tenant_id, id)
)
core.dataset_rows (
  tenant_id text NOT NULL, dataset_id text NOT NULL, version int NOT NULL, row_key text NOT NULL, data jsonb NOT NULL,
  PRIMARY KEY (tenant_id, dataset_id, version, row_key),
  FOREIGN KEY (tenant_id, dataset_id, version) REFERENCES core.dataset_versions (tenant_id, dataset_id, version)
)
core.dataset_search (
  tenant_id text NOT NULL, dataset_id text NOT NULL, version int NOT NULL,
  column_key text NOT NULL, row_key text NOT NULL, search_text text NOT NULL,
  PRIMARY KEY (tenant_id, dataset_id, version, column_key, row_key),
  FOREIGN KEY (tenant_id, dataset_id, version, row_key) REFERENCES core.dataset_rows (tenant_id, dataset_id, version, row_key)
)
core.exports (
  id text PK, tenant_id text NOT NULL, form_id text NOT NULL, form_version_id text NOT NULL,
  format text NOT NULL, locale text NOT NULL, query jsonb NOT NULL, latest_number bigint NOT NULL,
  requested_by text NOT NULL, requested_by_kind text NOT NULL,
  status text NOT NULL DEFAULT 'queued', attempt_id text, processed_count bigint NOT NULL DEFAULT 0,
  file_id text, row_count bigint, failure_code text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, form_id, form_version_id) REFERENCES core.form_versions (tenant_id, form_id, id),
  FOREIGN KEY (tenant_id, file_id) REFERENCES core.files (tenant_id, id)
)
core.export_schedules (
  id text PK, tenant_id text NOT NULL, form_id text NOT NULL, created_by text NOT NULL,
  name text NOT NULL, cron text NOT NULL, time_zone text NOT NULL, format text NOT NULL,
  query jsonb NOT NULL, recipient_ids text[] NOT NULL,
  enabled boolean NOT NULL DEFAULT true, next_at timestamptz,
  last_run_at timestamptz, last_queued_count int, last_failure_code text,
  revision bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, form_id) REFERENCES core.forms (tenant_id, id)
)
core.webhooks (
  id text PK, tenant_id text NOT NULL, name text NOT NULL, url text NOT NULL,
  events text[] NOT NULL, form_ids text[],  -- NULL = tüm formlar
  status text NOT NULL DEFAULT 'paused', revision bigint NOT NULL DEFAULT 1,
  dead_streak int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
)
core.webhook_deliveries (
  id text PK, tenant_id text NOT NULL, webhook_id text NOT NULL,
  event_id text NOT NULL, event_type text NOT NULL, form_id text,
  target_hash text NOT NULL, payload text NOT NULL, status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(), attempt_count int NOT NULL DEFAULT 0,
  prepared_payload text, next_attempt_at timestamptz DEFAULT now(), enqueued_at timestamptz,
  replay_of text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, webhook_id) REFERENCES core.webhooks (tenant_id, id),
  FOREIGN KEY (tenant_id, replay_of) REFERENCES core.webhook_deliveries (tenant_id, id)
)
core.webhook_delivery_attempts (
  tenant_id text NOT NULL, delivery_id text NOT NULL, attempt int NOT NULL,
  outcome text NOT NULL, status_code int, elapsed_ms int NOT NULL, started_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, delivery_id, attempt),
  FOREIGN KEY (tenant_id, delivery_id) REFERENCES core.webhook_deliveries (tenant_id, id)
)
```

`core.file_storage_usage` etkin içerik veritabanındaki temiz ve karantinadaki dosyaların özgün boyut toplamını saklar. `0193_file_storage_usage.sql` mevcut satırlardan başlangıç toplamını hesaplar. Dosya ekleme, boyut veya durum değişikliği ve kaldırma aynı işlemde toplamı günceller. Sıfır toplamın satırı olmaz. Çevrimdışı taşıma toplamı dosyalardan yeniden oluşturur ve kaynakla doğrular. Bkz. [ADR 1175](../adr/1175-limit-organization-storage.md).

`0194_upload_tenant_expiry_index.sql`, `core.uploads` üzerinde kuruluş ve süre dizini ekler. Kota denetiminde yalnız süresi dolmamış ve dosyası `uploading` durumunda olan aktarımın bildirilen `length` değeri ayrılmış kapasite sayılır. Kota ayırma ve tamamlanma etkin içerik veritabanında aynı kuruluş kilidini kullanır.

Dijitalleştirme kaynağında `core.files.owner_type = 'ai'` ve `owner_id` kaynak çalışma alanının kimliğidir. Dosya özel depoda tutulur. İş kapsamı her okumada kuruluş, çalışma alanı ve etkin izinlerle doğrulanır. Bkz. [ADR 0642](../adr/0642-private-digitize-pdf-source.md).

Dosya ve yükleme tabloları tenant RLS ile korunur. Yükleme sahipliği tek bir oturum veya yönetim kullanıcısıyla başlar. İlk oturum ve depolama anahtarı dosyanın değişmez kapsamını taşır. Bkz. [ADR 0331](../adr/0331-private-upload-records.md).

Webhook endpoint sırrı tenant sır deposunda `webhooks` sahibi ve endpoint kimliğiyle şifreli tutulur. Endpoint durumu `active`, `paused`, `disabled` veya `archived` olabilir. Arşivden çıkarma endpoint'i `paused` durumuna döndürür. Webhook kayıtları tenant RLS korumasındadır. Bkz. [ADR 0396](../adr/0396-webhook-endpoint-settings.md).

İzinli olay başına, etkin ve eşleşen endpoint için tek teslim kaydı oluşturulur. İmzalanacak JSON metni ve hedef URL özeti planlama sırasında sabitlenir. Teslim kaydı sır taşımaz. Bkz. [ADR 0397](../adr/0397-webhook-event-projection.md).

İlk teslim indeksinin `(tenant_id, webhook_id, event_id)` tekilliği `replay_of IS NULL` kayıtlarına uygulanır. Manuel yeniden gönderim aynı tenant'taki kaynak teslimi işaret eder. Bkz. [ADR 0403](../adr/0403-webhook-delivery-history.md).

Teslim geçmişi, `core.webhook_delivery_attempts` içinde tenant, teslim ve deneme numarasıyla tekilleşir. HTTP durumu, süre ve sınırlı hata türü tutulur. Teslim satırı deneme sayısını, ilk kullanılan gövdeyi, sıradaki deneme zamanını ve son kuyruk zamanını taşır. Bkz. [ADR 0401](../adr/0401-webhook-delivery-attempts.md).

Geçici aktarım nesnesinde `uploads.id`, yayımlanabilir özel dosya nesnesinde `files.id` kullanılır. Geçici nesne anahtarı aynı tenant ve tarih yolundan türetilir. Dolduran iptali `files.status` alanında kayıtlıdır ve fiziksel yaşam döngüsünden ayrıdır. Bkz. [ADR 0340](../adr/0340-respondent-tus-transfer.md).

Tamamlanmış aktarımda `staged_deleted_at`, doğrulanmış kalıcı kopyası bulunan geçici nesnenin kaldırılmasını kaydeder. Bkz. [ADR 0342](../adr/0342-private-upload-retention.md).

Export satırında sorgu, yayın sürümü, biçim, locale ve başlatan `user` veya `apiKey` kimliği ilk yazımda sabitlenir. `latest_number` seçimin üst yanıt numarasıdır. `queued` iş deneme almadan bekler, `running` bir `attempt_id` taşır. `processed_count` işlenen kaynak yanıtları ilerleme için tutar. `ready` aynı tenant'ın dosyasını ve çıktı satır sayısını, `failed` hata kodunu taşır. Yalnız tamamlanmış işte `completed_at` doldurulur. Uygulama rolü yalnız durum ve çıktı kolonlarını günceller. Bkz. [ADR 0435](../adr/0435-tenant-export-job-records.md).

Onaylı çıktı temizliği, geçerli ve hazır çıktı dosyalarını `expires_at, id` kısmi indeksiyle tarar. İş ve dosya bağlantısı, denetim izi ve son kullanma tarihi saklanır. Baytları kaldırılan dosya `deleted` durumunu alır. [ADR 0444](../adr/0444-expired-export-object-cleanup.md).

`export_schedules`, beş alanlı cron, zaman dilimi, kayıtlı sorgu ve benzersiz alıcı hesaplarını tutar. Etkin program `next_at` taşır. Son çalışma zamanı ve kuyruğa alınan iş sayısı birlikte yazılır. Kuruluş, form ve program sahibi ilk oluşturulduktan sonra sabittir. Bkz. [ADR 0443](../adr/0443-scheduled-response-exports.md).

## 7. Belgeler (Faz 4)

```sql
core.document_templates (
  id text PK, tenant_id text NOT NULL, form_id text REFERENCES core.forms,  -- NULL = tenant geneli
  name text NOT NULL, kind text NOT NULL CHECK (kind IN ('auto','designed','overlay')),
  current_version int NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
)
core.document_template_versions (
  template_id text NOT NULL REFERENCES core.document_templates, version int NOT NULL, tenant_id text NOT NULL,
  definition jsonb NOT NULL, base_file_id text,   -- overlay için temel PDF
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (tenant_id, template_id, version)
)
core.documents (
  id text PK, tenant_id text NOT NULL, submission_id text NOT NULL REFERENCES core.submissions,
  template_id text NOT NULL, template_version int NOT NULL, file_id text NOT NULL,
  sha256 text NOT NULL, verify_code text UNIQUE NOT NULL,   -- 10 karakter, QR'daki kod
  pdfa boolean NOT NULL DEFAULT false, signed jsonb,
  created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz
)
```

Etkin şablon sürümü işlem sonunda doğrulanan ertelenebilir bir yabancı anahtardır. Şablonun formu, sürümün temel dosyası ve belgenin yanıt, sürüm ve PDF dosyası bağlantıları aynı kuruluşta kalır. Her üç tablo zorunlu kuruluş RLS'si kullanır. Uygulama rolü şablon adı, etkin sürüm ve belge iptal zamanını günceller. Kaynak bağlantıları ve sürüm içeriği sabittir.

Belge kaydı, aynı işlem içinde yanıtı ve dosyayı `FOR SHARE` ile kilitler. Yanıtın `deleted_at` değeri boş olmalıdır. Dosya, belge kimliğine ait `clean` durumunda bir `application/pdf` olmalı ve SHA-256 özeti belgeyle eşleşmelidir. Yanıt saklama işi mevcut belgeyi kendi onaylanmış kapsamına alabilir. [ADR 0475](../adr/0475-document-storage.md).

Üretim işi, yayım öncesinde etkin çalışma alanı, anonimleştirilmemiş yanıt ve işin hedeflediği yanıt revizyonunu yeniden kilitleyerek doğrular. Aynı işlem özel PDF dosyasının kaydını, belge kaydını ve `document.generated` olayını ekler. Depodaki dosya boyutu doğrulanınca kayıt açılır. İş tekrarı kendine ayrılmış belge ve dosya kimliklerini kullanır. [ADR 0480](../adr/0480-document-output-publication.md).

`core.document_render_jobs` aynı kuruluşta ayrılmış belge ve dosya kimliğini, kaynak yanıt kimliği ve revizyonunu, çalışma alanını, şablon sürümünü, isteyen kimliği, dil ve iş durumunu saklar. İş kaydı ve kuyruk olayı birlikte yazılır. Durum `queued`, `ready` veya `failed` olur. İş kaydının yanıt kimliği, onaylı yanıt saklama işleminin kaynak satırı silebilmesini korumak için başvuru olarak tutulur. İş durumu, kaynak yanıt geçerliyken okunabilir. [ADR 0483](../adr/0483-queued-document-render.md). Akış işi `workflow_run_id`, `workflow_token_id` ve `workflow_step_id` ile bağlıdır. Kuruluş ve çalışma kapsamındaki token tek belge işi oluşturabilir. [ADR 0774](../adr/0774-workflow-private-pdf-jobs.md).

## 8. AI (Faz 2 iskelet, Faz 5)

```sql
core.ai_jobs (
  id text PK, tenant_id text NOT NULL, feature text NOT NULL,
  request_id text NOT NULL, provider text NOT NULL, model text NOT NULL,
  prompt_id text, prompt_version int, status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz
)
core.ai_digitize_jobs (
  id text PK, tenant_id text NOT NULL, workspace_id text NOT NULL, file_id text NOT NULL,
  requested_by text NOT NULL, requested_by_kind text NOT NULL, locale text NOT NULL, mode text NOT NULL,
  source_kind text NOT NULL, -- 'pdf', 'images', 'docx'
  status text NOT NULL, attempt_id text, revision bigint NOT NULL, processed_pages int NOT NULL, total_pages int,
  result jsonb, failure_code text, created_at timestamptz NOT NULL, completed_at timestamptz, applied_form_id text, overlay_file_id text
)
core.ai_digitize_image_pages (
  tenant_id text NOT NULL, job_id text NOT NULL, position int NOT NULL, file_id text NOT NULL,
  PRIMARY KEY (tenant_id, job_id, position), UNIQUE (tenant_id, job_id, file_id)
)
core.ai_usage (
  id text PK, tenant_id text NOT NULL, job_id text, feature text NOT NULL,
  provider text NOT NULL, model text NOT NULL, request_id text NOT NULL, period text NOT NULL,
  reserved_input_tokens int NOT NULL, reserved_output_tokens int NOT NULL,
  input_tokens int NOT NULL, output_tokens int NOT NULL, cost_micros bigint NOT NULL,
  status text NOT NULL, usage_reported boolean NOT NULL, priced boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), settled_at timestamptz
)
core.usage_counters (
  tenant_id text NOT NULL, period text NOT NULL,  -- 'YYYY-MM'
  metric text NOT NULL, value bigint NOT NULL, PRIMARY KEY (tenant_id, period, metric)
)
core.ai_pricing (
  singleton boolean PK, revision bigint NOT NULL, overrides jsonb NOT NULL
)                                      -- kurulum geneli, uygulama rolü yalnız fiyat okur
core.ai_threads ( id, tenant_id, user_id, subject_type, subject_id, feature, messages, revision, created_at, updated_at )
core.submission_insights ( ... )       -- Faz 5, tanım: phases/phase-5-ai.md §2.3
```

Dijitalleştirme işi ve yalnız iş kimliği taşıyan kuyruk olayı aynı transaction'da yazılır. Çalışma alanı ve kaynak aynı kuruluşa başvurur. Her deneme önceki yürütmenin ilerlemesini geçersiz kılan bir kimlik alır. İş sahibi, etkin izinler ve temiz kaynak okunurken yeniden doğrulanır. Yalnız doğrulanan form önerisi ve kaynak konumları başarılı sonuçta tutulur. Sonuç en çok 2 MiB olarak kaydedilir. Her başarılı sayfa, yeni model çağrısından önce ayrı işlemde tamamlanır. Bkz. [ADR 0643](../adr/0643-queued-pdf-digitization.md). `applied_form_id` hazır işin kullanıcının onayıyla açtığı aynı kuruluşa ait formu tutar ve ilk taslakla aynı işlemde yazılır. Bkz. [ADR 0645](../adr/0645-digitize-form-source-link.md). Açık belge düzenleme isteğinde `overlay_file_id` aynı formun özel kaynak kopyasına bağlanır. Bkz. [ADR 0648](../adr/0648-private-digitized-overlay-draft.md).

Kota ayrımı sağlayıcı denemesini `core.ai_jobs` tablosuna ekler. `ai_usage.job_id` aynı kuruluşta denemeye başvurur. Önceki kullanım kayıtlarının boş başvurusu korunur. `reserved` başlayan deneme son kullanım durumuyla aynı işlemde `completed`, `failed` veya `cancelled` olur. Süre iki zaman damgasından hesaplanır. Yedek model yeni deneme satırı alır. Bkz. [ADR 0607](../adr/0607-ai-provider-attempt-records.md).

Ayrı kuruluş veritabanı hazırlanırken dijitalleştirme iş ve sayfa tabloları form ve dosya verisiyle taşınır. Sağlayıcı denemeleri, kullanım makbuzları ve kota sayaçları birlikte birincilde saklanır. Bkz. [ADR 0990](../adr/0990-copy-dedicated-digitization.md).

`ai_tokens` sayacı kullanım ve açık tutulan token bütçesini birlikte taşır. Yeni çağrı UTC ayındaki plan sınırıyla atomik rezervasyon alır. Kullanım bildirildiğinde makbuz sayacı gerçek toplamla uzlaştırır. Kullanım bilinmiyorsa rezervasyon kotada kalır. Makbuza model, durum ve sayılar yazılır. `priced` işareti maliyetin ölçülen kullanım ve model fiyatıyla hesaplandığını gösterir. Bkz. [ADR 0273](../adr/0273-ai-token-reservations.md).

`ai_usage.uses_tenant_key` sağlayıcı denemesine kuruluş için şifreli saklanan anahtarın verildiğini gösterir. `quota_exempt` o deneme için plan muafiyetini saklar. Eski makbuzlarda iki değer de false olur. Kota muafiyeti token ve maliyetin makbuza yazılmasını korur. Bkz. [ADR 0595](../adr/0595-ai-byok-quota.md).

`ai_cost_micros` aylık sayacı, kapanan ve fiyatı bilinen `ai_usage` kayıtlarının USD mikrosu toplamıdır. Veritabanı aynı işlemde eski ve yeni maliyet farkını kuruluşun ilk rezervasyon ayına uygular. Geçiş mevcut kayıtları toplar ve daha sonraki uzlaştırmaları tetikle yakalar. Bkz. [ADR 0597](../adr/0597-monthly-ai-cost-counters.md).

Model başına standart USD fiyatı kaynak tablodan ve platform değişikliklerinden çözülür. Kota rezervasyonu o anda geçerli fiyatı tutar. Sonuçlandırılmış makbuz yeniden fiyatlanmaz. Bkz. [ADR 0281](../adr/0281-model-rate-catalog.md).

Sohbetler kuruluş, kullanıcı ve konu indeksine göre erişilir. Mesaj dizisi en çok 200 öğe tutar. Uygulama rolü mesajları, revizyonu ve güncelleme zamanını değiştirebilir. Bkz. [ADR 0589](../adr/0589-ai-thread-storage.md).

## 9. Workflow (Faz 6)

```sql
core.workflows (
  id text PK, tenant_id text NOT NULL, form_id text NOT NULL REFERENCES core.forms,
  name text NOT NULL, status text NOT NULL, current_version int, draft jsonb NOT NULL,
  revision bigint NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
)
core.workflow_versions (
  workflow_id text NOT NULL REFERENCES core.workflows, version int NOT NULL, tenant_id text NOT NULL,
  definition jsonb NOT NULL, published_by text NOT NULL, published_at timestamptz NOT NULL DEFAULT now(),
  script_lock jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (workflow_id, version)
)
core.workflow_runs (
  id text PK, tenant_id text NOT NULL, workflow_id text NOT NULL, workflow_version int NOT NULL,
  submission_id text NOT NULL, trigger_key text NOT NULL,
  status text NOT NULL CHECK (status IN ('running','waiting','completed','cancelled','failed')),
  state jsonb NOT NULL,                -- aktif adımlar, değişkenler, geçmiş özeti
  step_started_at jsonb NOT NULL DEFAULT '{}', -- tamamlanan token kimliğine göre giriş zamanı (ADR 1374)
  started_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz
)
core.workflow_tasks (
  id text PK, tenant_id text NOT NULL, run_id text NOT NULL REFERENCES core.workflow_runs,
  token_id text NOT NULL, step_id text NOT NULL, kind text NOT NULL,   -- approval|review|task
  assignee_type text NOT NULL, assignee_id text NOT NULL,  -- user|role|email
  status text NOT NULL CHECK (status IN ('open','completed','cancelled','expired','escalated')),
  spec jsonb NOT NULL, decision text, comment text, due_at timestamptz, reminded_at timestamptz,
  action_token_hash text UNIQUE,       -- dış onay kurtarma tanıtıcısının özeti
  action_token_expires_at timestamptz, -- dış onayın kurtarma penceresi
  action_authorization_nonce text, action_authorization_digest text,
  action_authorization_expires_at timestamptz, -- yalnız açık dış onay için en çok on dakika
  completed_by text, completed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
)
core.workflow_run_inputs (
  ordinal bigint GENERATED ALWAYS AS IDENTITY, tenant_id text NOT NULL, run_id text NOT NULL,
  input_key text NOT NULL, input jsonb NOT NULL, processed_at timestamptz,
  PRIMARY KEY (tenant_id, run_id, input_key)
)
core.workflow_waits ( ... )            -- tanım: phases/phase-6-workflow.md §2.5
core.workflow_webhook_requests (
  id text PK, tenant_id text NOT NULL, run_id text NOT NULL, token_id text NOT NULL,
  webhook_id text NOT NULL, target_hash text NOT NULL, created_at timestamptz NOT NULL, content_revision bigint,
  UNIQUE (tenant_id, run_id, token_id)
)
core.workflow_classification_requests (
  id text PK, tenant_id text NOT NULL, run_id text NOT NULL, token_id text NOT NULL,
  content_revision bigint NOT NULL, created_at timestamptz NOT NULL,
  UNIQUE (tenant_id, run_id, token_id)
)
ALTER TABLE core.users ADD COLUMN preferences jsonb NOT NULL DEFAULT '{}'; -- Faz 6, bildirim tercihleri
```

Tanım, sürüm, çalıştırma, görev, bekleme, webhook isteği ve girdi tabloları kuruluş kapsamında zorunlu RLS kullanır. Yayın sürümü değişmezdir ve çalıştırma aynı kuruluşun sabit sürümüne bağlanır. Aynı çalıştırma için girdi anahtarı tekildir; içerik değişmez. Yanıt ilişkisinin FK denetimi sonraki bölümlemeyi engellememek için uygulama sorgularında sağlanır. Takip token alanı takip sayfasıyla birlikte eklenir. Bkz. [ADR 0732](../adr/0732-workflow-tenant-storage-and-inputs.md).

Yayımlanmış sürüm başvurusu `workflow_current_version` normal işlemlerde hemen doğrulanır. Çevrimdışı taşıma işlemi tanım ve sürümleri kopyalarken bu kısıtı geçici olarak erteler ve yazımı onaylamadan önce doğrular. Girdi sırası ve otomatik kimlik üretimi korunur. Bkz. [ADR 0980](../adr/0980-copy-dedicated-workflow-content.md).

Takipli akış bulunan formun yeni yanıtında `core.submissions.tracking_token_hash` isteğe bağlı benzersiz SHA-256 özetidir. Makbuz anahtarın kendisini saklamaz. Bkz. [ADR 0765](../adr/0765-respondent-tracking-link.md).

## 9.1 Faz 7 eklemeleri

```sql
core.legal_holds ( ... )               -- tanım: phases/phase-7-enterprise.md §2.5
ALTER TABLE core.tenants ADD COLUMN db_target text NOT NULL DEFAULT 'shared';   -- 'shared' | 'dedicated:<ref>'
ALTER TABLE core.tenants ADD COLUMN security_policy jsonb NOT NULL DEFAULT '{}';
ALTER TABLE core.form_versions ADD COLUMN script_lock jsonb NOT NULL DEFAULT '{}';   -- değişmez betik sürümleri
  -- tenant.<ad> anahtarı { id, version, sourceHash } ile değişmez fonksiyon sürümünü işaretler
```

`db_target` birincilde tutulur. `dedicated:<ref>` biçimindeki `ref`, küçük harfle başlayan ve en fazla 63 küçük ASCII harf, rakam veya tire içeren kurulum tanımıdır. Bir tanım bir kuruluşa ayrılır. Tenant işlem rolü hedefi değiştiremez. Bkz. [ADR 0964](../adr/0964-dedicated-tenant-target-metadata.md).

`core.dedicated_database_owner` ayrı veritabanında tek satırla `tenant_id` ve `target_ref` eşlemesini tutar. Paylaşılan veritabanında kayıt boş kalır. Sahiplik tablosu platform rolüne özeldir. Bkz. [ADR 0973](../adr/0973-dedicated-database-ownership.md).

`core.tenant_user_references` AI sohbeti, bildirim ve iş akışı e-posta özetini `(tenant_id, user_id)` ile bağlar. Paylaşılan veritabanında `primary_user_id` aynı hesaba başvurur ve kullanılan hesabın silinmesini engeller. Ayrılmış hazırlık hedefinde yalnız kullanıcı kimliği korunur. Hazırlık başvurusu platformun çevrimdışı kopyasında kullanılabilir. Normal yazım yerel hesabı doğrular. Bkz. [ADR 0991](../adr/0991-stage-dedicated-recipient-references.md).

`core.tenant_creation_requests` kayıtları işlem kapsamına göre yerleştirilir. Form, yanıt, belge, veri seti ve diğer içerik işlemleri kayıtları kaynaklarıyla birlikte taşınır. Üyelik, rol, API anahtarı, SCIM, alan adı ve çalışma alanı yönetimi kayıtları birincil veritabanını kullanır. İçerik kaydının istek özeti, yanıtı ve sona erme zamanı korunur. Bkz. [ADR 0994](../adr/0994-stage-content-idempotency-records.md).

Atanmış kişisel veri talebinin ilk kimlik ayırması, şifreli adresle birlikte birincilde tamamlanır. Talep ve oluşturma olayı içerik hedefine yazılır. Bkz. [ADR 1082](../adr/1082-export-assigned-privacy-archives.md).

`core.document_verification_locations` birincilde doğrulama kodunu tek kuruluş ve belge kimliğine bağlar. Yükseltme önceki kodları ekler. Yeni kayıtlar bir kuruluş ve belge için tek kod kullanır. Dizin, PDF üstverisi ya da yanıt verisi taşımaz. Bkz. [ADR 1058](../adr/1058-reserve-document-verification-locations.md).

Özel veritabanı taşıma kataloğu canlı kuruluş içeriğini `tenant`, birincil kimlik ve yönetim tablolarını `primary`, bölümleme durumu ve geçici bölüm köklerini `maintenance` olarak sınıflandırır. `tenant` tablolarında metin `tenant_id`, zorunlu RLS ve `tenant_isolation` politikası aranır. Outbox gibi boş kapsamlı satırları da olan tablolarda kuruluş verisi ancak kesin kuruluş eşitliğiyle seçilebilir. Eklenti tabloları aynı kapsam şartlarına tabidir. Yabancı anahtarların birincildeki hedefleri ayrıca görünür. Bkz. [ADR 0976](../adr/0976-dedicated-tenant-move-inventory.md).

Yeni form yayını, denetim sırasında kullanılan etkin kuruluş fonksiyonlarının `tenant.<ad>` → `{ id, version, sourceHash }` eşlemesini `script_lock` içinde saklar. Etkin sürüm daha sonra değişse de önceki yayının eşlemesi korunur. Kuruluş alan doğrulayıcısı aynı kilitte `tenant/<ad>` anahtarını kullanır. Kaynağın türü kimlik, sürüm, kuruluş ve özetle birlikte doğrulanır. Bkz. [ADR 0930](../adr/0930-published-tenant-validator-lock.md).

`core.legal_holds` aynı kuruluşta mevcut form ya da gönderi için tek açık saklama kilidi tutar. Bırakma bilgisi aktör ve zamanı birlikte kaydeder. Serbest bırakılmış kayıtlar hedefin gelecekteki yaşam döngüsünden bağımsız geçmişte kalır. Bkz. [ADR 0900](../adr/0900-tenant-legal-hold-storage.md).

Özel veritabanındaki çevrimdışı kopya, bırakılmış bir kilidi kaynağın artık var olmadığı durumda da taşıyabilir. Yalnız platform rolündeki kopya işlemi, doğrulanmış hedef sahibine ait askıdaki hazırlık satırıyla bu geçmişi yazabilir. Açık kilit için aynı kuruluşa ait kaynak denetimi uygulanır. Bkz. [ADR 0987](../adr/0987-copy-dedicated-retention-history.md).

`security_policy` kuruluş satırının RLS ve revizyonunu kullanır. Eski satırdaki boş nesne platform süresini ve kısıtsız kuruluş varsayımını miras alır. Kaydedilen ilk politika tam doğrulanan bir nesnedir. Bkz. [ADR 0862](../adr/0862-tenant-security-policy-storage.md).

`response_edit_locations` birincilde yeni atanmış düzenleme bağlantısının alan ayrımlı özetini ve kuruluşunu saklar. Yetki yalnız özgün kanıtın güncel içerik hedefinde doğrulanmasıyla verilir. Bkz. [ADR 1083](../adr/1083-edit-responses-on-the-assigned-target.md).

`core.workflow_action_locations` birincilde yeni atanmış dış onay bağlantısının alan ayrımlı özetini ve kuruluşunu saklar. Açık görev kanıtı içerik hedefinde ayrıca doğrulanır. Bkz. [ADR 1087](../adr/1087-route-assigned-external-approvals.md).

## 10. Event, audit, uyum

Global kimlik işlemleri `tenant_id = NULL` ve `audit_seq.tenant_key = ''` ile platform denetim kaydı üretir. Tek SQL ifadesi sırayı `INSERT ... ON CONFLICT ... DO UPDATE ... RETURNING` ile ayırır ve `audit_log` satırını yazar. Bu yazım, varsa ilgili kimlik değişikliğiyle aynı transaction'a katılır. Tenant rolleri platform denetim kayıtlarını okuyamaz.

`0017_audit_source_events.sql`, kaynak olay kimliği için nullable `source_event_id` alanını ve tekillik kısıtını ekler. Çekirdek olayından gelen denetim kaydı olay tüketiminin transaction'ında yazılır. Doğrudan kimlik kayıtlarında kaynak olay kimliği null'dır. Tenant API'si sıra numarasını hassasiyet kaybını önlemek için ondalık metin olarak döndürür.


```sql
core.outbox (                          -- Faz 1
  id text PK, tenant_id text, type text NOT NULL, version int NOT NULL,
  payload jsonb NOT NULL,              -- tam EventEnvelope (06-plugin-sdk.md §6.1)
  occurred_at timestamptz NOT NULL DEFAULT now(), dispatched_at timestamptz
)  -- index: (occurred_at) WHERE dispatched_at IS NULL
core.event_consumptions (
  consumer text NOT NULL, event_id text NOT NULL, processed_at timestamptz NOT NULL DEFAULT now(),
  tenant_id text,
  PRIMARY KEY (consumer, event_id)
)  -- FORCE RLS, tenant_id NULL ise yalnız platform rolü
core.event_deliveries (
  id text PK, tenant_id text, consumer text NOT NULL, event_id text NOT NULL,
  generation int NOT NULL, attempt int NOT NULL,
  status text NOT NULL,                 -- queued | retry_wait | dead | finished
  next_attempt_at timestamptz,
  event jsonb,                          -- yeniden teslim için zarf, finished durumunda NULL
  UNIQUE (consumer, event_id)
)  -- FORCE RLS, tenant_id NULL ise yalnız platform rolü
core.audit_log (                       -- Faz 1 (hash zinciri Faz 7)
  id text PK, tenant_id text, seq bigint NOT NULL, occurred_at timestamptz NOT NULL,
  actor jsonb NOT NULL, action text NOT NULL, subject_type text NOT NULL, subject_id text,
  data jsonb NOT NULL DEFAULT '{}', ip inet, prev_hash text, hash text, source_event_id text UNIQUE,
  UNIQUE NULLS NOT DISTINCT (tenant_id, seq)
)  -- UPDATE/DELETE/TRUNCATE trigger ile yasak (append-only)
core.audit_chain (                     -- Faz 7
  tenant_id text, tenant_key text GENERATED ALWAYS AS (COALESCE(tenant_id,'')) STORED,
  seq bigint NOT NULL, previous_hash text NOT NULL, hash text NOT NULL,
  PRIMARY KEY (tenant_key, seq)
)  -- FORCE RLS, platform satırları yalnız platform rolüne açık
core.audit_chain_checks (              -- Faz 7
  tenant_id text, tenant_key text GENERATED ALWAYS AS (COALESCE(tenant_id,'')) STORED,
  checked_at timestamptz NOT NULL, first_broken_seq bigint,
  PRIMARY KEY (tenant_key)
)  -- FORCE RLS, durum yalnız platform rolüne açık
core.audit_chain_check_runs (          -- Faz 7
  id text PK, checked_at timestamptz NOT NULL
)

core.gdpr_requests (                   -- Faz 3
  id text PK, tenant_id text NOT NULL, kind text NOT NULL CHECK (kind IN ('export','erase')),
  subject_email_hash text NOT NULL, -- adres core.secrets içindeki talep kaydında şifreli
  status text NOT NULL DEFAULT 'recorded', result_file_id text,
  requested_by text NOT NULL, requested_by_kind text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
  prepared_by text, prepared_by_kind text, attempt_id text,
  erase_event_id text, erase_applied_at timestamptz, erase_file_cursor text,
  protected_workspaces text[] NOT NULL, -- korumalı arşiv için gerekli çalışma alanı kapsamı
  UNIQUE (tenant_id, id)
)
core.gdpr_erase_targets (
  tenant_id text NOT NULL, request_id text NOT NULL, submission_id text NOT NULL, revision bigint NOT NULL,
  PRIMARY KEY (tenant_id, request_id, submission_id),
  FOREIGN KEY (tenant_id, request_id) REFERENCES core.gdpr_requests (tenant_id, id),
  FOREIGN KEY (tenant_id, submission_id) REFERENCES core.submissions (tenant_id, id)
)
-- RLS kuruluş kapsamını zorunlu kılar. Geçici hedefler tamamlanınca kaldırılır.
-- Anonimleştirme şifreli talep adresini, yanıt değerlerini ve kişisel kopyaları temizler.
-- Dosya işaretçisi nesne deposu onayından sonra ilerler.
core.submission_retention_runs (
  tenant_id text NOT NULL, submission_id text NOT NULL, form_id text NOT NULL, publication_id text NOT NULL,
  action text NOT NULL, after_days bigint NOT NULL, started_at timestamptz NOT NULL DEFAULT now(),
  file_cursor text, completed_at timestamptz,
  PRIMARY KEY (tenant_id, submission_id, action)
)
-- RLS kuruluş kapsamını zorunlu kılar. İş kaydı anonim kimlikler, kural ve sonucu saklar.
core.encryption_keys (                 -- Faz 7
  tenant_id text NOT NULL, version int NOT NULL, wrapped_dek bytea NOT NULL,
  kek_ref text NOT NULL,               -- 'master:v1' | 'byok:<plugin>:<keyId>'
  created_at timestamptz NOT NULL DEFAULT now(), retired_at timestamptz, PRIMARY KEY (tenant_id, version)
)  -- FORCE RLS, retired_at NULL olan tek etkin sürüm
core.file_key_references (
  tenant_id text NOT NULL REFERENCES core.tenants, version int NOT NULL CHECK (version > 0),
  PRIMARY KEY (tenant_id, version)
)  -- FORCE RLS, uygulama rolü yalnız okur
core.notifications (                   -- Faz 6, uygulama içi bildirimler
  id text PK, tenant_id text NOT NULL, user_id text NOT NULL, kind text NOT NULL,
  source_event_id text NOT NULL, data jsonb NOT NULL, read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (tenant_id, user_id, source_event_id)
)
```

`core.notifications.kind` görev atama, hatırlatma, devir, eskalasyon, not bahsetmesi, akış bildirimi ve akış hatası türlerini kapsar. Akış hatası kaydı yalnız form, yanıt ve akış çalıştırması kimliklerini taşır. Günlük e-posta özetinde `core.workflow_email_digests` kuruluş, üye ve gönderim zamanı başına tek gruptur. `core.workflow_email_digest_items` tür, kaynak olay ve görev veya çalışma kimliğini saklar. Bkz. [ADR 0786](../adr/0786-workflow-daily-digest.md).

Yanıt anahtar deposu anahtar korumasına kuruluş kimliği, anahtar sürümü ve mevcut transaction'ı verir. Yerel `master:vN` anahtar referansı aynı zarf biçimini korur. Yeni anahtar başarıyla sarıldıktan sonra önceki etkin anahtar emekliye ayrılır. Bkz. [ADR 0931](../adr/0931-response-key-protector-transaction.md). Yerel sağlayıcı uyumluluk yolu aynı `master:vN` biçimini ve kuruluş bağını kullanır. Bkz. [ADR 0957](../adr/0957-compatible-local-response-key-provider.md).

Birincilde dosya anahtar referansı anahtar kaydıyla aynı işlemde güncellenir. Dosyada kullanılan anahtarın silinmesi ve anahtar tablosunun `TRUNCATE` ile boşaltılması reddedilir. Ayrılmış hazırlık hedefi yalnız kuruluş kimliği ve sürüm referansını alır. Uygulama yazıları şifreli dosya için gerçek anahtar kaydını doğrular. Bkz. [ADR 0988](../adr/0988-stage-dedicated-file-metadata.md).

`wrongform encryption inspect --database-url-file <dosya> --tenant <id>` bir kuruluşun yanıt değerlerini özgün yayın şemasına göre en fazla 200 kayıtlık grupta inceler. Rapor mühür bekleyen açık hassas yanıtı ve mührü olduğu hâlde açık hassas değer taşıyan yanıtı ayrı sayar. Değerleri ya da dosya adlarını yazmaz. `next` ile sonraki grup okunur. Bkz. [ADR 0882](../adr/0882-response-encryption-inspection.md).

Atanmış yanıtta saklama çalışması güncel yayın, açık hukukî kilit ve kaldığı dosya işaretçisini içerik hedefinden alır. Kuruluş tabanı, etkin atama ve tamamlanma denetimi birincilden çözülür. Silme veya anonimleştirme kararı oturum, form ve yanıt satırlarını `FOR UPDATE` ile kilitler. Bkz. [ADR 1085](../adr/1085-enforce-retention-on-assigned-databases.md).

## 11. Temel indeksler

| Tablo | İndeks |
| --- | --- |
| `memberships` | `(user_id, tenant_id) WHERE status = 'active'` |
| `workspace_grants` | `(tenant_id, principal_type, principal_id)` |
| `forms` | `(tenant_id, workspace_id) WHERE deleted_at IS NULL` |
| `form_ops` | PK yeterli; `(form_id, created_at)` |
| `submissions` | `(tenant_id, form_id, created_at DESC NULLS LAST, id DESC)` ve `(tenant_id, form_id, status, created_at DESC NULLS LAST, id DESC)` etkin yanıt sayfaları için kısmi indeksler. Ayrıca zaman, durum, e-posta ve GIN yanıt değerleri ve etiketleri indeksleri. |
| `files` | `(tenant_id, owner_type, owner_id)`, `(status, expires_at)` |
| `respondent_sessions` | `(last_seen_at)` (temizlik) |
| `form_versions` | `(tenant_id, id)` (kişisel veri taraması) |
| `submissions` | `(tenant_id, form_version_id, id) WHERE anonymized_at IS NULL` (özgün yayın taraması) |
| `workflow_tasks` | `(tenant_id, assignee_type, assignee_id, status)`, `(status, due_at)` |
| `outbox` | `(occurred_at) WHERE dispatched_at IS NULL` |
| `event_deliveries` | `(next_attempt_at, id) WHERE status = 'retry_wait'`, `(id) WHERE status = 'dead'` |
| `audit_log` | `(tenant_id, occurred_at DESC)`, `(tenant_id, subject_type, subject_id)` |

## 12. Büyük tabloların bölümlenmesi (Faz 7)

`submissions`, `submission_events`, `audit_log`, `outbox`, `webhook_deliveries` aylık range partition'a geçirilir. Zaman sütunu `audit_log` ve `outbox` için `occurred_at`, diğerleri için `created_at` olur. PostgreSQL bölümlenmiş tablonun PK'sında bölüm anahtarını istediği için yeni PK `(id, zaman_sütunu)` olur. Geçişten önce gelen FK'ler ve bölüm anahtarını kapsamayan tekil indeksler envantere alınır. Var olan kimlik, denetim sırası ve olay tekilliği ayrı denetimlerle korunur. Çevrimiçi uygulama kararı P7-T11'in sonraki adımlarındadır. Bkz. [ADR 0867](../adr/0867-partition-preflight.md).

Bakım işçisi yalnız doğrulanan bölümlenmiş tablonun mevcut UTC ayını ve sonraki üç ayını hazırlar. Aylık alt tablolar zorunlu RLS ile korunur. Uygulama alt tabloya doğrudan erişim izni almaz. Varsayılan bölümü olan veya farklı zaman sütunuyla bölümlenen tabloda bakım işlem yapmaz. Bkz. [ADR 0922](../adr/0922-monthly-partition-maintenance.md).

Yanıt olayının bölümden bağımsız benzersiz kimliği `core.submission_event_keys (id PK, tenant_id, created_at)` içinde korunur. Canlı olay yazımları aynı işlemde dizine yansır. Kurulum operatörü eski kayıtları `wrongform partitions backfill-event-keys --database-url-file <yol> [--limit <sayı>] [--after <kimlik>]` ile hazırlayabilir. Bkz. [ADR 0923](../adr/0923-submission-event-identity.md).

`wrongform partitions prepare-submission-events --database-url-file <yol>` yanıt olayları için özel gölge tabloyu kurar. Etkin tablonun yeni yazımları aynı işlemde gölgeye yansır. `core.submission_event_partition_state` hazırlığın iki tablo kimliğini ve kopyalama konumunu saklar. `wrongform partitions copy-submission-events --database-url-file <yol> [--limit <sayı>]` 1–500 satır seçer, varsayılan 100. `{ copied, complete }` döndürür. Her başarılı işlem konumu saklar. Tekrar çalıştırma veritabanındaki konumdan devam eder. `complete: true` yalnız kopyalama taramasının sonunu belirtir. `wrongform partitions verify-submission-events --database-url-file <yol>` aynı veritabanı görünümünde eksik ve farklı satırları, kimlik dizini tutarlılığını ve varsayılan bölümü sayar. Yalnız tamamlanmış, eşleşen ve varsayılan bölümü boş kopya `ready: true` döndürür. Bkz. [ADR 0925](../adr/0925-online-submission-event-copy.md).

`wrongform partitions validate-submission-event-reference --database-url-file <yol>` tamamlanmış gölge kopyanın kuruluş ve yanıt kimliğiyle yabancı anahtarını ekler ve doğrular. Kısıt yeni yazımlarda hemen çalışır. Var olan satırların doğrulaması ayrı bir işlemde sürer. Bkz. [ADR 0927](../adr/0927-validate-shadow-response-reference.md).

`wrongform partitions cutover-submission-events --database-url-file <yol>` doğrulanmış gölge kopyayı kısa işlemde etkin tablo adına geçirir. Korunan önceki kopya, yeni olayları ve kaldırmaları etkin tabloyla aynı işlemde alır. Uygulama yalnız etkin tabloya erişir. Bkz. [ADR 0928](../adr/0928-submission-event-atomic-switch.md).

Webhook teslimat kimliği ve kuruluş başvurusu `core.webhook_delivery_keys` tablosunda korunur. Uç ve olay başına yalnız ilk teslimat tekildir. Yeniden teslimatlar ayrı kimlik alır ve teslim durumu dizine yazılmaz. `wrongform partitions backfill-webhook-keys --database-url-file <yol> [--limit <sayı>] [--after <kimlik>]` 1–500 kaydı kimlik sırasıyla doldurur. Öntanımlı sınır 100'dür. Çakışma işlemi geri alır. Komut hedef adresi, istek gövdesi ve kimlik bilgilerini okumaz. Bkz. [ADR 0937](../adr/0937-webhook-delivery-partition-identities.md).

`wrongform partitions prepare-webhooks --database-url-file <yol>` özel aylık teslimat kopyasını kurar. Canlı durum değişiklikleri aynı işlemde yansır. Teslimat arama indeksleri ve uç başvurusu kopyada korunur. Bkz. [ADR 0940](../adr/0940-private-webhook-partition-copy.md).

`wrongform partitions copy-webhooks --database-url-file <yol> [--limit <sayı>]` kalıcı imleçten 1–500 kaydı kilitleyerek inceler. Öntanımlı sınır 100'dür. `copied` yeni kayıt sayısını, `complete` taramanın sonunu belirtir. `wrongform partitions verify-webhooks --database-url-file <yol>` kopya satırlarının, kimliklerin ve varsayılan bölümün durumunu tek salt okunur görünümde sayar.

Özgün webhook teslimatı çağıran rolüyle çalışan `core.write_webhook_delivery_plan` yordamından eklenir. Uç ve olay başına tekillik eski indeksle veya özel dizinle sağlanır. Bkz. [ADR 0942](../adr/0942-webhook-planning-across-partition-layouts.md).

`wrongform partitions validate-webhook-references --database-url-file <yol>` doğrulanmış kopya için deneme ve yeniden teslimat başvurularını özel dizinde doğrular. Mevcut tablo başvuruları kesime kadar sürer. Bkz. [ADR 0946](../adr/0946-validate-webhook-registry-references.md).

`wrongform partitions cutover-webhooks --database-url-file <yol>` uyumlu planlayıcı tüm işçilerde kullanılırken doğrulanan aylık kopyayı kısa işlemde etkinleştirir. Ay değişiklikleri teslimat kimliğini ve deneme ilişkisini korur. Önceki özel kopya canlı satır değişikliklerini aynı işlemde alır. Bkz. [ADR 0948](../adr/0948-switch-partitioned-webhook-deliveries.md).

Yanıtın kimliği, kuruluş başvurusu, form numarası ile varsa düzenleme ve takip özetleri `core.submission_keys` tablosunda tekil saklanır. Kimlik güncellemeleri ve kaldırmalar yanıtla aynı işlemde yansır. Kurulum operatörü eski kayıtların kimliklerini `wrongform partitions backfill-submission-keys --database-url-file <yol> [--limit <sayı>] [--after <kimlik>]` ile 1–500 satırlık işlemlerde doldurur. Komut yanıt içeriğini okumaz. Bkz. [ADR 0936](../adr/0936-submission-partition-identities.md).

`wrongform partitions prepare-submissions --database-url-file <yol>` özel aylık yanıt kopyasını kurar. Canlı satır değişiklikleri aynı işlemde kopyaya yansır. Arama indeksleri ve yanıtın yayımlanmış sürüm, erişim bağlantısı ve oturum başvuruları korunur. Bkz. [ADR 0939](../adr/0939-private-submission-partition-copy.md).

`wrongform partitions copy-submissions --database-url-file <yol> [--limit <sayı>] [--all]` kalıcı imleçten 1–500 kaydı veritabanı içinde kilitleyerek inceler. Öntanımlı sınır 100'dür. `--all` her grubu kendi işleminde tamamlayarak taramayı sürdürür. `copied` komutun eklediği kopyaları sayar ve `complete` taramanın sonunu belirtir. `wrongform partitions verify-submissions --database-url-file <yol>` salt okunur görünümde kopyayı, kimlik dizinini ve varsayılan bölümü sayılarla bildirir.

`wrongform partitions validate-submission-references --database-url-file <yol>` doğrulanmış kopya için gelen başvuruları kuruluş ve yanıt kimliğiyle özel dizinde doğrular. Her kısıt ayrı hazırlanır ve doğrulanır. Kaynağın mevcut kısıtları kesime kadar sürer. Bkz. [ADR 0945](../adr/0945-validate-submission-registry-references.md).

`wrongform partitions cutover-submissions --database-url-file <yol>` doğrulanmış aylık tabloları etkinleştirir ve mevcut başvuruların doğrulanmış kimlik dizini karşılıklarını kullanır. Yanıt revizyonu ve anonimleştirme etkin tabloda sürer. Önceki özel kopya yeni yazımları ve kaldırmaları aynı işlemde alır. Bkz. [ADR 0949](../adr/0949-switch-partitioned-submissions.md).

Komut, son geçişte PostgreSQL `55P03` verirse kısa bekleme sonrasında ayrı işlem açar. Süren kilit `partition.submission_cutover_busy` döndürür. Bkz. [ADR 0958](../adr/0958-retry-contended-submission-switch.md).

Denetim kaydı kimliği `core.audit_log_event_keys` tablosunda korunur. Kayıt kimliği ile varsa kaynak olay kimliği küresel olarak tekildir. Platform kayıtları boş kuruluş kapsamındaki sıra anahtarını paylaşır. Yeni kimlik ve denetim zinciri aynı işlemde tamamlanır. Kurulum operatörü eski kayıtları `wrongform partitions backfill-audit-keys --database-url-file <yol> [--limit <sayı>] [--after <kimlik>]` ile 1–500 satırlık işlemlerde hazırlar. İşlem denetim satırlarına ve zincire yazmaz. Bkz. [ADR 0935](../adr/0935-audit-partition-identities.md).

Çekirdek denetim yazımı `core.write_audit_record` yordamını çağırır. Yordam çağıranın kuruluş kapsamı ve izinleriyle işlem yapar. Kaynak olayın eski veya yeni tekillik kısıtı tekrar kaydını engeller. Bkz. [ADR 0941](../adr/0941-audit-writes-across-partition-layouts.md).

`wrongform partitions prepare-audit --database-url-file <yol>` aylık özel denetim kopyasını kurar. Yeni satır aynı işlemde gölgeye yansır. Denetim zincirini etkin tablonun mevcut tetikleyicisi yazar.

`wrongform partitions copy-audit --database-url-file <yol> [--limit <sayı>]` kalıcı imleçten 1–500 kaydı inceler. Öntanımlı sınır 100'dür. `copied` yeni eklenen kopyaları sayar ve `complete` taramanın sonunu belirtir. `wrongform partitions verify-audit --database-url-file <yol>` aynı salt okunur görünümde kopya satırlarının, kimlik dizininin ve zincir özetlerinin tutarlılığını ve varsayılan bölümdeki satır sayısını bildirir. Bkz. [ADR 0938](../adr/0938-verify-audit-partition-copy.md).

`wrongform partitions cutover-audit --database-url-file <yol>` uyumlu denetim yazıcısı bütün uygulama süreçlerinde çalışırken doğrulanmış aylık kopyayı kısa işlemde etkinleştirir. Korunan önceki kopya yeni satırları aynı işlemde alır. Denetim zinciri ve JSONL biçimi korunur. Bkz. [ADR 0944](../adr/0944-switch-partitioned-audit-log.md).

Outbox olay kimliği `core.outbox_event_keys (id PK, tenant_id, occurred_at)` içinde korunur. `tenant_id` platform olaylarında boş kalır. Uygulama bu tabloya doğrudan erişmez. Kurulum operatörü eski kayıtları `wrongform partitions backfill-outbox-keys --database-url-file <yol> [--limit <sayı>] [--after <kimlik>]` ile 1–500 satırlık işlemlerde hazırlar. Çakışan kimlik işlemi geri alır. Bkz. [ADR 0932](../adr/0932-outbox-event-identity.md).

`wrongform partitions prepare-outbox --database-url-file <yol>` aylık özel gölge tabloyu hazırlar. Yeni olaylar, gönderim işaretleri ve satır güncellemeleri aynı işlemde gölgeye yansır. `wrongform partitions copy-outbox --database-url-file <yol> [--limit <sayı>]` 1–500 satırı kalıcı imleçten kopyalar. `wrongform partitions verify-outbox --database-url-file <yol>` tamamlanmış kopyanın satır, teslim ve kimlik eşliğini salt okunur anlık görünümde sayar. Varsayılan bölüm boş olmalıdır. Bkz. [ADR 0934](../adr/0934-online-outbox-partition-copy.md).

`wrongform partitions cutover-outbox --database-url-file <yol>` doğrulanmış outbox kopyasını kısa işlemle etkinleştirir. Platform ve kuruluş olayları aynı dağıtım yolunda kalır. Önceki özel kopya yeni olayları, teslim güncellemelerini ve kaldırmaları etkin tabloyla aynı işlemde alır.

Kuruluşun özel atamasında outbox sahipliği işlem türüne göre belirlenir. Platform olayları, tenant ve üye yönetimi, rol ve çalışma alanı yönetimi, domain, API anahtarı, eklenti yaşam döngüsü, plan, AI fiyatlandırma ve platform iş tekrarı birincilde dağıtılır. Özel hedef yalnız kendi kuruluşunun içerik olaylarını dağıtır. Hazırlık kopyaları ve kayıt kimlikleri korunur. Bkz. [ADR 0996](../adr/0996-scope-outbox-dispatch-by-storage.md).

`event_deliveries` zamanlama, okuma ve tekrar işleme sırasında aynı olay ve kuruluş sahipliğini uygulamaya devam eder. İş zarfı, kilitlenen teslimatın olay türü ve kimliği ile kuruluş kimliğini karşılamalıdır. Taşınan olayın önceki hedefindeki kayıtlar ve tekrar durumu korunur. Bkz. [ADR 0997](../adr/0997-keep-event-retries-on-the-owning-database.md).

Birincildeki `core.respondent_session_locations (session_id PK, tenant_id NOT NULL)` kuruluş yalıtımına tabidir. Yalnız özel veritabanında açılan katılımcı oturumunun adresini tutar. Kanıt özeti, sona erme zamanı ve form verisi hedefin `respondent_sessions` tablosunda kalır. Bkz. [ADR 1002](../adr/1002-route-respondent-session-start-and-reopen.md).

E-posta bağlantısı oluşturulunca birincildeki adres satırında yalnız yönlendirme amacına ayrılmış `resume_route_digest` bulunur. Katılımcı oturumunda on dakikalık `resume_token_hash` ve `resume_expires_at` tutulur. `0187_respondent_resume_authorization.sql` kurtarma tanıtıcısının özetini ve şifreli alıcıyı anahtar sürümüyle ekler. Oturum silme veya mevcut gizlilik işlemiyle kapatma, kurtarma verisini de kaldırır. Bkz. [ADR 1133](../adr/1133-expire-respondent-email-authorization.md). Bkz. [ADR 1005](../adr/1005-route-respondent-email-continuation.md).
