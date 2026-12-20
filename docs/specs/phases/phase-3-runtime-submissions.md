# Faz 3 — Runtime ve submission'lar

**Büyüklük:** L · **Önkoşul:** Faz 2 çıkış kapısı · **Çıkış kapısı:** gerçek bir şirket formu (dosya yüklemeli, çok sayfalı, koşullu) public URL'den loginsiz doldurulup gelen kutusuna düşüyor; webhook ve e-posta bildirimi gidiyor; export alınabiliyor.

## 0. Hedef

Formların linkle doldurulması, dosya yükleme, kötüye kullanım koruması, sunucu tarafı yeniden doğrulama, gelen kutusu, export, bildirim, webhook, tema, custom domain, embed, dataset'ler, KVKK/GDPR talepleri ve ilk ülke paketleri (`locale-en`, `locale-tr`).

## 1. Kapsam

**Dahil:** access link'ler, respondent oturumları, `apps/runtime`, `antiabuse`, submit hattı, tus yükleme ve depolama adaptörleri, `antivirus-clamav`, inbox, admin düzenlemesi ve düzeltme isteği, respondent düzenleme linki, export'lar (`exports-core`), bildirimler (`notify-smtp` tam, `notify-sms-twilio`, `notify-sms-netgsm`), `webhooks`, temalar, custom domain, embed, dataset'ler, GDPR talepleri ve retention, `locale-en`, `locale-tr`, `@wrongform/sdk` tam sürüm.

**Hariç:** PDF (Faz 4), workflow ve takip linki (Faz 6), ödeme (Faz 8), alan şifreleme (Faz 7).

## 2. Tasarım

Oturum motoruna verilen `$link.prefill` ve `$link.url` bağlamları güvenilir link verisi ve doğrulanmış izinli URL parametrelerinden ayrı ayrı üretilir. İstek gövdesindeki cevaplar bu bağlamlara yazılmaz. Yönetilen gizli alan `logic.value` üzerinden hesaplanır.

### 2.1 Link çözümleme

| İstek | Çözüm |
| --- | --- |
| `GET /f/:tenantSlug/:formSlug` | tenant → form → `kind = 'public'` ve `slug = formSlug` olan aktif link (form oluşturulurken otomatik bir public link yaratılır, slug = form slug) |
| `GET https://<custom-domain>/:formSlug` | `tenant_domains.hostname` (doğrulanmış) → tenant → yukarıdaki gibi |
| `GET /l/:token` | `sha256(token)` → `access_links.token_hash` |

Link kontrolleri: `status = 'active'`, `opens_at ≤ now < closes_at`, `max_submissions` dolmamış, formun `current_version_id`'si var ve form `published`. Bağlantı bilinmiyorsa, tenant etkin değilse veya form arşivlenmişse 404 döner. Bilinen bağlantı kapalı gerekçesiyle 410 döner. Bu durumda runtime yalnız yayınlanmış şemanın `limits.closedMessage` metnini veya genel kapalı sayfayı kullanır. Erişim sayacı gönderim transaction'ında koşullu artırılır. Bkz. [ADR 0303](../../adr/0303-resolve-and-claim-access-link.md).

Ziyaretçi sayfası açık bağlantıyı atanmış veritabanında kuruluş ve slug ile bulur. Token yolunda birincilde bulunan kimliğin token özeti hedefte yeniden denetlenir. Özel hedef kullanılamadığında 503 döner. Bkz. [ADR 1001](../../adr/1001-route-published-link-reads.md).

Bağlantı yönetimi ve toplu oluşturma formun atanmış veritabanını kullanır. Birincil kurulum adresini, kuruluş kodunu ve token bağlantısının yönlendirme özetini taşır. İlk yanıt ham adresi verir. İstek tekrarında başlangıç adresi yeniden verilmez ve eksik yönlendirme kaydı hedefte saklanan özetten onarılır. Bkz. [ADR 1015](../../adr/1015-route-managed-form-links.md).

### 2.2 Respondent oturumu

`POST /api/public/v1/sessions`:

1. Link çözümle (§2.1), `session.beforeStart` hook'u (ülke engeli vb.).
2. Anti-abuse (§2.4): PoW çözümü ve hız limiti.
3. `respondent_sessions` satırı: `now_anchor = now()`, `form_version_id = current_version_id`, `locale` (seçim kuralı `04 §8`).
4. Prefill: URL parametresi yalnız yayınlanmış `core-fields/hidden` URL kaynağı veya linkin önceden doldurduğu form anahtarı için kabul edilir. Kilitli değerler korunur. Başlangıç ve `$link` bağlamı oturumda sabitlenir. Bkz. [ADR 0311](../../adr/0311-respondent-link-context.md).
5. Yanıt: `{ sessionToken, bootstrap }`. `sessionToken` = `rs_<id>.<32 bayt rastgele>`; veritabanında yalnız SHA-256 özeti. Oturum başlangıç değerlerini, kilitli anahtarları, son kullanımı ve sona erme zamanını saklar. Bkz. [ADR 0309](../../adr/0309-respondent-session-storage.md).

Özel veritabanı atamasında başlangıç, oturumu yeniden açma ve taslak kaydetme çağrıları aynı hedefi kullanır. Birincildeki yönlendirme adresi yalnız kimliği ve kuruluşu içerir. Kanıt özeti ile süre hedefte yeniden denetlenir. Korunan taslak yazısı birincilde önceden tamamlanmış bir anahtar gerektirir. Bkz. [ADR 1002](../../adr/1002-route-respondent-session-start-and-reopen.md).

Gönderim de aynı atanmış hedefi kullanır. Yanıt, sıra sayacı, bağlantı kullanımı, tekrar makbuzu ve olay aynı hedef işleminde tamamlanır. Başarıdan sonra yerel taslağın kaldırılması mevcut işlem kuralını uygular. Bkz. [ADR 1003](../../adr/1003-commit-responses-on-the-assigned-database.md).

Oturumdaki veri kümesi seçenekleri, eklenti seçenekleri ve uzak alan doğrulaması atanan yayını kullanır. Veri kümesi ve betikler hedeften, kuruluş ayarları ve eklenti yetkisi birincilden gelir. Bkz. [ADR 1004](../../adr/1004-route-published-respondent-contributions.md).

Devam kanıtı değiştirildikten sonra eklentiye geçici erişim hatası alan dolduran, aynı tarayıcı belgesinde alanları yeniden açabilir. Yeniden deneme mevcut oturumu ve doğrulanmış yayın haritasını kullanır. [ADR 1599](../../adr/1599-retry-resumed-form-in-place.md)

```ts
interface RuntimeBootstrap {
  session: { id: string; nowAnchor: string; timezone: string; locale: string; expiresAt: string }
  form: { id: string; versionId: string; version: number; title: string; schema: FormSchema }
  registry: { plugins: Array<{ id: string; version: string; runtimeUrl: string; integrity: string }>; remoteValidators?: string[] }
  theme: ThemeTokens & { logoUrl?: string; customCss?: string }
  initialValues: FormValues
  linkContext: { prefill: Record<string, Value>; url: Record<string, string> }
  lockedKeys: string[]
  draft?: { values: FormValues; pageId: string | null }
  verified: { email?: string; phone?: string }
  messages: Record<string, string>         // runtime UI mesajları (form dilinde)
}
```

`runtime.bootstrap` hook'u tema token'larını ve UI mesajlarını değiştirebilir. Oturum ve yayın verisi sabit kalır. Bkz. [ADR 0312](../../adr/0312-public-session-bootstrap.md). Oturum süresi: `saveAndResume.ttlDays` veya (kapalıysa) 24 saat hareketsizlik.

**Draft ve devam:** Devam ayarı etkin formlarda `PUT /sessions/:id/draft` (istemci 2 sn debounce, sayfa geçişinde hemen). E-posta devam bağlantısı hem taslak hem e-posta seçeneği etkinken ve kaydedilmiş taslak varken gönderilir. Sunucu kurulum adresinde `/r/review#locator.proof` oluşturur. Açık onay, kanıtı `/r/continue` aynı kökenli form POST gövdesinde taşır. Önceden gönderilmiş `/r/:locator.:proof` bağlantıları çalışır (ADR 1192). Erişim kanıtı tek kullanımlıdır ve en çok on dakika, ayrıca oturum süresi içinde geçerlidir. Eski URL'nin tanıtıcısıyla tarayıcıdan açıkça yeni bağlantı istenebilir. Sunucu yalnız kayıtlı, şifreli adrese yeni kanıt gönderir (ADR 1133). Bağlantı açıldığında onay ekranı görülür. Açık onay isteği aynı taslağın kilitli yayın sürümünü döndürür ve oturum kanıtını atomik yeniler. Bağlantının açılması ya da önizlenmesi tek başına durumu değiştirmez. Bkz. [ADR 0320](../../adr/0320-respondent-email-resume.md).

Özel veritabanı atamasında aynı URL biçimi korunur. Birincil yalnız rotayı bulur. Hedef taslağı, süreyi ve kanıtı denetler. Tek kullanımlık değişim ve teslim hatası aynı hedefteki eşleşen kanıtı geçersiz kılar. Bkz. [ADR 1005](../../adr/1005-route-respondent-email-continuation.md).

E-posta ve telefon doğrulama kaydı, deneme sayacı ve doğrulanmış alan atanan oturumla birlikte saklanır. Hassas doğrulama birincilde önceden tamamlanmış anahtarı kullanır. Teslim hatası hedefte ilgili denemeyi kapatır. Bkz. [ADR 1006](../../adr/1006-route-respondent-contact-verification.md).

Özel veritabanındaki katılımcı yüklemeleri, özel dosya bağlantıları ve yayımlanmış medya atanan hedefin kayıtlarını kullanır. Korunan dosya okuması birincil anahtarı kullanır. Yeni korunan yazı için hedefte doğrulanmış birincil anahtar referansı gerekir. Bkz. [ADR 1011](../../adr/1011-route-respondent-attachments.md).

**OTP doğrulama:** `verify/:channel/start` yayımlanan alana ait adresi alır ve hazır kanaldan 6 haneli kod gönderir. Kod en çok 10 dk ve oturumun kalan süresi kadar geçerlidir. Oturumda iki kanal ve yeniden gönderimler toplamında en çok 5 hatalı kod denenebilir. Bir oturumda aynı kanal için saatte 3 gönderim yapılır. Başarıda doğrulanan değer oturuma eklenir ve form alanı bu değere kilitlenir. Bkz. [ADR 0323](../../adr/0323-respondent-verification.md).

### 2.3 Runtime uygulaması (`apps/runtime`)

- Sunucu, form URL'sine minimal bir HTML döner: CSP nonce'lu, import map'li, kritik CSS'li, `<div id="wf-root">`. Uygulama bundle'ı oturumu başlatır, bootstrap'ı alır, eklenti `runtime` entry'lerini yükler, `createFormEngine` ile engine'i kurar, renderer'ı `mode: 'fill'` ile çizer. Belge açılış girişlerini önceden yükletir ve statik kod sıkıştırılır. Bkz. [ADR 0335](../../adr/0335-runtime-asset-delivery.md). Açık formun başlığı ilk belgeyle görünür ve doldurma boyunca korunur. Bkz. [ADR 0336](../../adr/0336-runtime-form-heading.md).
- Wizard: Form motoru sonraki adımı ve gerçek geri dönüş geçmişini belirler. İlerleme görünür sayfaları gösterir (`bar`, `steps`, `none`). Doğrulama hatasında odak ilk hatalı kontrole gider. Son adım isteğe bağlı olarak geçerli ziyaret sırasını salt okunur özetler. Gönderim P3-T07 ile açılır. Bkz. [ADR 0319](../../adr/0319-respondent-wizard.md).
- Etkin taslaklar son düzenlemeden 2 sn sonra ve sayfa değişiminde hemen kaydedilir. Çevrimdışı değişiklikleri sekme belleğinde kalır ve bağlantı dönünce sırayla kaydedilir. Gizlenme ve kapanışta sığan bekleyen taslak bearer başlıklı `fetch(keepalive)` ile kaydedilmeye çalışılır. Bkz. [ADR 0321](../../adr/0321-respondent-autosave.md).
- İletişim doğrulaması etkinse ilgili alanın yanından kod istenir ve girilir. Aynı alan doğrulanan değerle kilitlenir.
- Birden çok yayın dili varsa dolduran aynı formda dili seçer. Oturumda saklanan seçimden sonra yanıtlar ve erişilebilen adım korunur. HTML kökü ve Radix kontrolleri yazı yönünü taşır. Bkz. [ADR 0327](../../adr/0327-respondent-language.md).
- E-posta devamı etkinse dolduran son yanıtlarını kaydedip bağlantıyı aynı sayfadan isteyebilir. Gönderim durumu pencerede duyurulur. Taslak durumu ve devam düğmesi alanların üstünde durur. Alan doğrulama mesajları açıldığında devam düğmesinin konumu korunur. Bkz. [ADR 0469](../../adr/0469-stable-respondent-resume-control.md).
- Yayın tema token'ları belge kökünden alan ve pencerelere geçer. Form paleti tenant markasını tamamlar, sistemin açık/koyu tercihi korunur. Bkz. [ADR 0326](../../adr/0326-runtime-theme-tokens.md).
- Açık alanın uzak doğrulama isteği güncel değer ve parametreye bağlıdır. Bekleme ve hata aynı alanda gösterilir. Bkz. [ADR 0330](../../adr/0330-runtime-remote-validation.md).
- Tek sayfalı form, sihirbazın son adımı veya isteğe bağlı özeti gönderim düğmesini gösterir. Düğme açık yayın etiketini kullanır. Aynı cevaplarla bağlantı hatasından sonra aynı gönderim anahtarı ve gövdesi gönderilir.
- Hata yönetimi: sunucu alan hatası ilgili alanda gösterilir ve odak ilk hatalı kontrole taşınır. Önceki adım hatasında cevap düzenleme açılır. Başarıda otomatik taslak kaydı kapanır ve onay başlığına odaklanılır. Bkz. [ADR 0369](../../adr/0369-runtime-submit-and-receipt.md).
- Proof-of-work etkin yayında açılış belgesi zorluğu bildirir. Runtime challenge alır, nonce aramasını Web Worker’a taşır ve kanıtla oturum açar. Süreli çalışma ve otomatik tek tekrar denemesi kullanılır. Bkz. [ADR 0351](../../adr/0351-single-use-form-proof.md).
- Erişilebilirlik ve performans hedefleri: `00 §6`.
- Yüklenen eklenti bundle'ları yalnızca bootstrap'taki liste; bilinmeyen tip için "bu alan şu anda gösterilemiyor" yer tutucusu ve form gönderimi engellenir. Uygun olmayan başka paket sürümü yüklenmez. Bkz. [ADR 0318](../../adr/0318-unavailable-published-fields.md).

Gezinme sonrası klavye odağı yeni adım, hata veya özetle aynı React güncellemesinde taşınır. Bkz. [ADR 0346](../../adr/0346-commit-wizard-navigation-focus.md).

Doldurma CSS’i, dinamik çekirdek alan bileşenlerinin Tailwind sınıflarını ve temaya bağlı ilerleme stilini içerir. Bkz. [ADR 0349](../../adr/0349-runtime-field-utility-css.md).

### 2.4 Kötüye kullanım koruması (`antiabuse` eklentisi)

- **Proof-of-work:** `GET /api/public/v1/pow/challenge` → `{ challenge, difficulty, expiresAt, sig }`; `challenge` 16 bayt rastgele, `sig = HMAC(masterKey-derived, challenge|difficulty|expiresAt)`. İstemci Web Worker'da `sha256(challenge + nonce)` öncü sıfır bit sayısı ≥ difficulty olan nonce'u bulur. Zorluk: `low` 16 bit (~0,1 sn), `high` 20 bit (~1-2 sn). Çözüm tek kullanımlıktır. Kullanılan challenge `ctx.kv.setIfAbsent` ile 10 dakika işaretlenir. İmza tenant, link ve yayın sürümüne bağlanır. Bkz. [ADR 0351](../../adr/0351-single-use-form-proof.md).
- **Honeypot:** runtime görünmez bir alan ekler (`aria-hidden`, `tabindex=-1`); doluysa gönderim sessizce "başarılı" görünür ama kaydedilmez (`submission.rejected_spam` metrik).
- **Minimum doldurma süresi:** `now - now_anchor < minFillSeconds` ise aynı sessiz ret. Eklentiye yalnız sunucunun ölçtüğü milisaniye, yayın ayarı ve honeypot metni verilir. Bkz. [ADR 0364](../../adr/0364-plugin-submission-abuse-guard.md).
- Sessiz ret, yerel operasyon günlüğünde sunucu istek kimliği ve statik işlem adıyla kaydedilir. Telemetri kapalıyken de yerel kayıt yazılır. Bkz. [ADR 1604](../../adr/1604-record-discarded-submissions-locally.md).
- **Hız limitleri:** Challenge ve oturum başlatma ayrı sayaçlarda IP başına 30/10 dk ve link başına 600/10 dk; submit IP başına 20/10 dk. Aşımda 429.
- **Sağlayıcı adaptörleri (opsiyonel):** Turnstile/hCaptcha `session.beforeStart` hook'u ile ayrı eklentiler olarak yazılabilir (Faz 8 kapsamında değil, topluluk).

### 2.5 Submit hattı

`POST /api/public/v1/sessions/:id/submit` — tek transaction (dosya taşıma hariç):

1. Oturum ve link geçerliliği, form versiyonu hâlâ oturumunkiyle aynı (değilse oturumun versiyonu kullanılır; versiyon değişimi oturumu bozmaz).
2. Anti-abuse kontrolleri.
3. `submission.beforeValidate` hook'u.
4. Sunucu engine'i: oturumun versiyonu + tenant registry + `now_anchor` + gelen ham değerler + gelen `visitedPages` (sayfa ziyaret bilgisi sunucuda gezinme kurallarıyla yeniden üretilir; istemcinin listesi sadece ipucudur — sunucu `nextPage` zincirini değerlerle tekrar yürütür ve ulaşılabilir sayfaları hesaplar). Uzak validator'lar yeniden çalışır. `collectSubmission()`.
5. Yayımlanmış zorunlu e-posta ve telefon doğrulamaları kontrol edilir. `submission.validate` kanonik değerlerle çalışır. Motor veya kanca hatası RFC 9457 `422` ve alan yoluyla döner. Uzak hizmet ve kancalar veritabanı oturum kilidi dışında çalışır. Kalıcı yazımda oturum ve kararı etkileyen girdiler yeniden doğrulanır. Bkz. [ADR 0365](../../adr/0365-respondent-submit-validation.md).
6. Dosya referansları: her `FileRef.fileId` bu oturuma ait, `status ∈ {quarantined, clean}` ve alanın `accept`/boyut kurallarına uyuyor.
7. Limitler: `onePer` (oturum / doğrulanmış e-posta / telefon — `SELECT ... FOR UPDATE` ile), `maxSubmissions`, link `used_count` (tek kullanımlıkta 1).
8. `submission.beforeSave` kancası veto edebilir, etiket ve ek metadata verebilir. Cevap değişiklikleri doğrulamadan önce uygulanır.
9. `form_submission_counters` ile `number`, `submissions` insert (`meta`: dil, süre, ülke (IP'den, opsiyonel GeoIP eklentisi), cihaz sınıfı, UTM), `respondent_email` (doğrulanmış veya şemada ilk `core-fields/email` alanı).
10. Doğrulanan oturum dosyalarının sahipliği `respondent_session` → `submission` olarak güncellenir. İlk oturum ilişkisi saklanır ve geçici dosya süresi kaldırılır.
11. `submission.created` outbox olayı kaydedilir. Aynı işlemde yalnız kaydedilen yanıtın ilk dolduran oturumuna ait ham taslak kaldırılır. Bu oturuma geç gelen otomatik kayıt taslağı yeniden oluşturamaz. Bkz. [ADR 0360](../../adr/0360-completed-submission-draft-removal.md).
12. Yanıt: `submit.rules` ve `confirmation` doğrulanmış cevaplarla ve `$submission.number` bağlamıyla değerlendirilir. Kurulum ve kuruluş origin'leri dışındaki yönlendirmeler kurulumdaki tam HTTPS origin listesine uymalıdır. İzin verilmeyen hedef metin onayına döner. Saklanmış yönlendirme makbuz tekrarında güncel listeyle doğrulanır. `editWindowHours > 0` ise `editToken` eklenir. Bkz. [ADR 0367](../../adr/0367-published-submission-confirmation.md) ve [ADR 1178](../../adr/1178-allowlist-public-confirmation-redirects.md).

### 2.6 Dosyalar

**Yükleme protokolü:** tus 1.0 (core + `creation`, `creation-with-upload`, `termination`, `expiration`), istemci `@oxog/filekit` ile (tus uyumlu chunk'lama P3-T05'te doğrulanır; değilse filekit'e tus taşıyıcısı eklenir). Chunk en fazla 8 MB, dosya en fazla 2 GB (form alanı limiti daha düşük olabilir), oturum başına toplam 2 GB.

**Akış:** `POST /uploads` (metadata: `fieldKey`, `name`, `mime`, `size`) → alanın `accept`/`maxSizeMb` kontrolü → `files` (`uploading`) + `uploads` → `PATCH` chunk'lar → tamamlanınca MIME sniffing (sihirli baytlar: JPEG, PNG, GIF, WebP, HEIC, PDF, ZIP/OOXML, MP4, SVG yasak — resim alanlarında; beyan edilen MIME ile uyumsuzsa ret) → resimlerde EXIF/metaveri temizliği (JPEG APP1/APP13, PNG `eXIf`/`tEXt`/`iTXt`/`zTXt`, WebP `EXIF`/`XMP`) → `file.beforeAccept` hook'u → virüs taraması işi kuyruğa (`quarantined`) veya tarayıcı yoksa `clean`.

İçerik türü özel depolamadaki tamamlanmış bayt aralıklarından saptanır. Tanınan bir uzantı, desteklenen içerik imzası ve varsa genel olmayan MIME beyanı birbiriyle uyumlu olmalıdır. Türü bilinmeyen ve tanınan bir türü taklit etmeyen ekler özel `application/octet-stream` olarak kalır. Görsel alanı yalnız tanınan raster türlerini kabul eder. Ofis türü saptaması ZIP merkez dizinindeki giriş adlarıyla sınırlıdır. Bkz. [ADR 0337](../../adr/0337-private-upload-media-identification.md).

JPEG, PNG ve WebP metaverisi sıkıştırılmış görüntü verisi yeniden kodlanmadan temizlenir. Kapsayıcı yapısı ve uzunluğu denetlenir. Çıktı boyutu ilk aralık geçişinde hesaplanır ve ikinci geçiş akışla yazılır. Bkz. [ADR 0338](../../adr/0338-image-metadata-stream-normalization.md).

Son ofsetle alınan özel içerik için kalıcı dosya türü, gerçek boyut ve SHA-256 birlikte onaylanır. Orijinal aktarım ofseti değişmez. Varsayılan kurulum ayrı volume ile yerel sürücüyü etkinleştirir. Bkz. [ADR 0341](../../adr/0341-complete-private-respondent-uploads.md).

```ts
interface StorageAdapterDef {
  name: string                               // 'local', 's3', 'azure'
  configSchema: VldSchema<unknown>
  create(config: unknown): StorageDriver
}
interface StorageDriver {
  put(key: string, body: ReadableStream<Uint8Array>, meta: { size: number; mime: string }): Promise<void>
  append?(key: string, body: ReadableStream<Uint8Array>, offset: number): Promise<void>   // alternatif: sıralı list ile parça nesneleri
  get(key: string, range?: { start: number; end: number }): Promise<ReadableStream<Uint8Array>>
  head(key: string): Promise<{ size: number } | null>
  list?(prefix: string): AsyncIterable<{ key: string; size: number }>   // anahtara göre artan sıra
  list?(prefix: string): AsyncIterable<{ key: string; size: number }>  // nesne anahtarına göre artan sıra
  delete(key: string): Promise<void>
  presignGet?(key: string, opts: { expiresInSeconds: number; filename: string; disposition: 'inline' | 'attachment' }): Promise<string>
}
interface ScannerDef { name: string; configSchema: VldSchema<unknown>; scan(stream: ReadableStream<Uint8Array>, cfg: unknown): Promise<{ clean: boolean; signature?: string }> }
```

- Anahtar düzeni: `t/<tenantId>/<yyyy>/<mm>/<fileId>`. Dosya ve aktarım kayıtları tenant ve ilk dolduran oturumunu taşıyan yabancı anahtarlarla ilişkilendirilir. Bkz. [ADR 0331](../../adr/0331-private-upload-records.md). Yerel sürücü akış, atomik tam yazım ve kayıtlı konumdan devam destekler. Bkz. [ADR 0333](../../adr/0333-local-stream-storage.md).
- Nesne sürücüleri `append` sunmadığında geçici `upl_` kökünde ofsetle adlandırılmış parçalar kullanılır. Kaynak akış ve aralıklar sıra ve boyut denetiminden geçer. Bkz. [ADR 0352](../../adr/0352-private-object-storage-staging.md).
- S3 ve Azure, kabul edilen tus parçalarını geçici önekte ofset sırasıyla saklar. Aynı ofsetin tekrarında yalnız o parça değişir. Bkz. [ADR 0352](../../adr/0352-private-object-storage-staging.md).
- S3 özel bucket, SDK kimlik zinciri, boyut doğrulaması ve 8 MiB parçalı kalıcı yazım kullanır. Bkz. [ADR 0353](../../adr/0353-private-s3-storage-driver.md).
- Azure özel container içinde her kalıcı aktarım için ayrı blok kimlikleri kullanır ve tam uzunluk doğrulanınca blok listesini işler. Bkz. [ADR 0354](../../adr/0354-private-azure-blob-driver.md).
- Yeni yüklemeler kurulumdaki varsayılan sürücüye gider. Önceki aktarım ve dosyalar kayıtlı sürücüsünden açılır. Bkz. [ADR 0355](../../adr/0355-installation-file-storage-selection.md).
- Özel veritabanındaki hassas ekler için birincilde etkin ve kullanılabilir veri anahtarı gerekir. Depoya ek yazılmadan anahtar denetlenir. Tamamlamada doğrulanmış hedefte anahtar sürümü referansı tutulur. İmzalı indirme şifreli ekin kayıtlı sürüm anahtarını birincilden açar. Bkz. [ADR 1012](../../adr/1012-reference-primary-attachment-keys.md).
- **İndirme:** `GET /api/v1/files/:id/url` → uygun eklerde adaptörün `presignGet` adresini veya uygulamanın imzalı URL'sini (`/files/:id?exp=&sig=` HMAC) döner, 5 dk geçerli. Uygulama üzerinden servis edilen dosyalarda `Content-Disposition: attachment` (resim/PDF önizleme için `inline` sadece izinli MIME'larda), `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`. SVG ekleri uygulama üzerinden `application/octet-stream` olarak indirilir. Dolduran, geçerli taslak oturumundaki kendi `clean` ekine bağlantı alabilir. Yönetim API’si gönderiye atanmış ek için formun arşivlenmemiş çalışma alanında `submissions:read` arar. İmzalı uygulama adresi her erişimde etkin tenantı, dosyanın güncel durumunu ve depodaki boyutunu denetler. [ADR 1633](../../adr/1633-deliver-svg-attachments-as-opaque-downloads.md)
- Form editörünün içerik görseli ve çizim artalanı, formun çalışma alanına ait 8 MiB sınırındaki özel PNG, JPEG ve WebP dosyalarıdır. Yayın erişimi sürüme sabitlenir. Bkz. [ADR 0350](../../adr/0350-workspace-form-media.md).
- Düzenleyici, çalışma alanının görsellerini atanmış form veritabanında listeler ve saklar. Çalışma alanını ve kurulum adresini birincilden doğrular. Önizleme imzası ve yayımlanmış bağlantı aynı özel nesneye gider. Bkz. [ADR 1020](../../adr/1020-route-editor-media.md).
- `quarantined` dosya sadece tarama sonrası `clean` olunca indirilebilir. Tarama reddinde `file.rejected` oluşur. Güncel sahip aynı tenant'ın kalıcı yanıtıysa zaman çizelgesine aynı işlemde sistem aktörü ve dosya kimliğiyle `file_rejected` eklenir.
- Temizlik: Kalıcı kopyası onaylanan aktarımın geçici nesnesi kaldırılır. Ayrı ve varsayılan kapalı sahipsiz dosya işi, hem yükleme hem ilk oturum için 24 saat eşiği uygular. Bkz. [ADR 0342](../../adr/0342-private-upload-retention.md). İki bakım işi güncel atanmış veritabanında da aynı koşullarla çalışır. Bkz. [ADR 1092](../../adr/1092-retry-private-upload-cleanup-on-assigned-databases.md).
- `antivirus-clamav`: clamd `INSTREAM` protokolünün kendi implementasyonu (TCP), 30 sn zaman aşımı; tarayıcı erişilemezse dosya `quarantined` kalır ve iş yeniden denenir. Bkz. [ADR 0356](../../adr/0356-clamav-instream-transport.md).
- Tarama için ayrılan kayıt `scan.state=pending` işaretiyle özel kalır. Çekirdek tüketici dosyanın kayıtlı deposundan akış, boyut ve SHA-256 doğrular. Sonuç ve dosya olayı aynı işlemde saklanır. Bkz. [ADR 0357](../../adr/0357-file-scan-outbox.md).

### 2.7 Gelen kutusu (inbox)

**Sorgu dili** (`packages/schema/src/query.ts`, sunucuda SQL'e derlenir):

```ts
type Query = {
  filter?: Cond
  sort?: Array<{ field: QueryField; dir: 'asc' | 'desc' }>
  columns?: QueryField[]
}
type Cond =
  | { and: Cond[] } | { or: Cond[] } | { not: Cond }
  | { field: QueryField; op: 'eq' | 'neq' | 'lt' | 'lte' | 'gt' | 'gte' | 'in' | 'contains' | 'startsWith' | 'isEmpty' | 'isNotEmpty' | 'between'; value?: unknown }
type QueryField =
  | 'number' | 'status' | 'createdAt' | 'updatedAt' | 'assignee' | 'tags' | 'respondentEmail' | 'version'
  | `values.${string}`                         // data key (repeat içi desteklenmez; repeat için 'values.children.$count')
  | `meta.${'locale' | 'country' | 'device' | 'source'}`
```

Filtre şekli ortak vld sözleşmesiyle doğrulanır. En çok sekiz mantık düzeyi ve 128 koşul kullanılır. Veri yolu üst düzey form anahtarına veya repeat sayısına ayrılır. Değer gereksinimi operatöre göre belirlenir. Bkz. [ADR 0370](../../adr/0370-inbox-query-contract.md).

Derleyici yayımlanmış şemanın üst düzey alanlarını ve tiplerini kullanır. JSON anahtarları ve karşılaştırma değerleri ayrı parametrelerdir. Metin aramasında `ILIKE` jokerleri gerçek karakter olarak eşleşir. Etiket ve metin listelerinde `contains` tam öğe eşleşmesidir. Eksik değer, JSON null ve boş metin, dizi veya nesne boştur. Eksik repeat sayısı sıfırdır. Eşitlik ve değilleme boş alanlarda da belirgindir. Sıralama skaler alanlara uygulanır. Varsayılan sıra `createdAt desc` ve eşitlik halinde `id desc` olur. Özel sıralamalarda null son sıradadır ve son eşitlik yine `id desc` ile çözülür. Okuma işlemi `SET LOCAL statement_timeout = '2s'` uygular. Bkz. [ADR 0371](../../adr/0371-publication-scoped-submission-query.md).

**Arayüz:** sanal tablo (`@oxog/scrollex`), kolon seçimi (tiplerin `export.columns`'undan), filtre oluşturucu (alan tipine göre operatörler), kayıtlı görünümler (kişisel/paylaşılan), satır seçimi + toplu işlemler (durum, etiket, atama, export, eklenti `inboxActions`), detay çekmecesi: değerler (renderer `readonly` modu, formun **gönderildiği versiyonu** ile), dosyalar (önizleme), meta, olay zaman çizelgesi, notlar, belgeler (Faz 4), workflow (Faz 6). Yeni submission'lar realtime `tenant` kanalından gelir ("3 yeni" çubuğu).

Kullanıcı güncel revizyonla seçtiği görünümü silebilir veya seçtiği yanıtı gelen kutusundan gizleyebilir. Kişisel görünüm için sahiplik, paylaşılan görünüm için düzenleme izni, yanıt için çalışma alanında kaldırma izni doğrulanır. Kaldırılan yanıtın değerleri, ekleri ve zaman çizelgesi saklanır. Gelen kutusu, yeni dışa aktarma seçimleri ve yeni imzalı ek bağlantıları bu yanıtı dışarıda bırakır. Her kaldırma denetim olayını değişiklikle aynı işlemde yazar. Görünüm işlemi etkin kayıtlı görünüm denetimlerinde, yanıt işlemi ayrıntı çekmecesinde açılır. Onay penceresi seçilen kaydı adlandırır, odağı önce Vazgeç düğmesine verir ve çakışma sonrası güncel kayıt açılınca yeniden onay ister. Görünüm silinince elle oluşturulan görünüme dönülür. Yanıt gizlenince çekmece kapanır ve geçerli liste yeniden yüklenir. Bkz. [ADR 0378](../../adr/0378-inbox-removal.md).

```ts
interface InboxActionDef {
  name: string; label: Text; icon: string; permission: string
  scope: 'single' | 'bulk' | 'both'
  run: (input: { submissionIds: string[]; params: unknown }, ctx: ServerContext<unknown>) => Promise<{ message?: Text }>
  paramsSchema?: VldSchema<unknown>          // varsa builder entry'deki form ile parametre sorulur
}
```

### 2.8 Düzenleme

- **Admin düzenlemesi:** `PATCH /submissions/:id { values }` → engine ile tam doğrulama (gönderildiği versiyonla), değişen anahtarlar `submission_events` (`edited`, `{ changes: [{ key, from, to }] }`, sensitive alanlarda değerler maskeli) + `submission.updated`. Bkz. [ADR 0453](../../adr/0453-admin-response-value-edit.md).
- **Düzeltme isteği:** `submissions:edit` izni olan ekip üyesi özgün yanıta not ve alan listesi ekler. Yalnız gönderim sırasında doğrulanmış e-posta adresine, yedi gün içinde yeniden kullanılabilen bir kurtarma adresi ve en çok on dakika geçerli tek kullanımlık erişim kanıtı gönderilir. Özgün doğrulanmış alıcı süre dolduğunda aynı adresten yeni kanıt isteyebilir (ADR 1134). Alan listesi üst düzey veri anahtarlarını kullanır. `null`, formdaki düzenlenebilir alanların tamamını kapsar. Doğrulanmış değerler, erişim bağlantısı kilitleri ve ekler korunur. Başarılı düzeltme isteği aynı işlemde tamamlar ve `submission.updated` olayını dolduran aktörüyle yazar. Bkz. [ADR 0460](../../adr/0460-verified-correction-requests.md).
- **Gönderim sonrası düzenleme penceresi:** `submit.editWindowHours`. Makbuzdaki düzenleme düğmesi kanıtı aynı kökenli form POST gövdesinde taşır. Önceden kaydedilmiş düzenleme bağlantıları mevcut süre ve yetki koşullarıyla çalışır. Bkz. [ADR 1191](../../adr/1191-open-receipt-editor-with-form-post.md).
- **Düzenleme sırasında yeniden deneme:** Dolduranın geçerli düzenleme kanıtı sayfada kalır. İçe aktarmadan önce saptanan geçici yayın eklentisi hatasında düzenleyici aynı belge içinde yeniden açılır. [ADR 1599](../../adr/1599-retry-resumed-form-in-place.md)

### 2.9 Export'lar (`exports-core`)

```ts
interface ExportFormatDef {
  name: string                               // 'csv' | 'xlsx' | 'json' | 'zip'
  label: Text; mime: string; extension: string
  write(input: ExportWriteInput, out: WritableStream<Uint8Array>): Promise<void>
}
```

- Kolonlar: sabit meta kolonları + her alan tipinin `export.columns` (adres bileşenleri ayrı kolon, seçim matrisi satır başına kolon); repeat'ler için iki seçenek: "her öğe ayrı satır" veya "ayrı sayfa/ayrı dosya" (XLSX'te ayrı sayfa, CSV'de ayrı dosya + ZIP).
- Adres kolonları sokak, ek adres satırı, ilçe/şehir, il/bölge, posta kodu, ülke ve ek bileşenleri taşır. Matris kolonları yayın şemasındaki satır sırasını kullanır. Bkz. [ADR 0432](../../adr/0432-address-matrix-export-columns.md).
- Kolon planı seçilen yayındaki alan kimliklerini kullanır. Eski cevap, kendi yayınındaki aynı düğüm kimliğinin alan anahtarından okunur. Hassas değerler tablo planına girmez. Varsayılan tablo numara, durum, alınma zamanı ve yayımdaki uygun alanlarla başlar. Bkz. [ADR 0433](../../adr/0433-published-export-columns.md).
- CSV: RFC 4180 ve UTF-8, isteğe bağlı `options.bom`. Boşluklardan sonraki ilk karakter `=`, `+`, `-` veya `@` ise metin hücresinin başına `'` eklenir. Sayı değerleri sayı olarak yazılır.
- JSON: `{ columns: [{ key, label }], rows: [...] }`. Satır yalnız seçilen anahtarları içerir ve eksik değer `null` taşır. Başlıklar seçilen dil, birincil dil, İngilizce ve kolon anahtarı sırasıyla çözülür. Bkz. [ADR 0428](../../adr/0428-streamed-export-formats.md).
- XLSX: kendi minimal OOXML yazıcımız, paylaşılan metinler, tarih ve sayı biçimleri, birden çok sayfa. ZIP kapsayıcı kayıtları kendi yazıcımızdan, Deflate akışı `ctx.exports.deflateRaw` cephesinden gelir. Küçük merkez dizin klasik alan genişliğini kullanır. Bkz. [ADR 0429](../../adr/0429-streamed-zip-archive.md), [ADR 0430](../../adr/0430-compact-zip-directory.md).
- XLSX sayfası isteğe bağlı `date` ve `datetime` kolon biçimlerini uygular. Tarih-saat UTC olarak kaydedilir. Sayılar ve onay değerleri tipli hücrelerdir. Excel'in sayı kesinliğini aşan değerler metin olarak korunur. Paylaşılan metin sözlüğü sınırlıdır. Ek tablolar, XLSX içinde ek sayfalara ve CSV arşivinde `tables/` dosyalarına yazılır. Bkz. [ADR 0431](../../adr/0431-streamed-xlsx-tables.md).
- ZIP ekleri yalnız seçilen yanıtın uygun alanlarından, temiz ve özeti doğrulanmış özel dosya olarak okunur. `export.row` ana ve ek tabloya yazılacak hücreleri görür. Bkz. [ADR 0439](../../adr/0439-export-attachments-and-rows.md).
- Repeat satırları kendi yayınındaki anahtar ve 1 tabanlı öğe yolu ile eşlenir. `rows` kipinde her öğe kendi satırına gider. `tables` kipinde her repeat kendi tablosunda yanıt kimliği ve sıra bilgisiyle yazılır. Bkz. [ADR 0434](../../adr/0434-repeat-export-projections.md).
- Akış (streaming): satırlar 250’lik sayfalarla artan yanıt numarasından okunur. Repeat tabloları bir salt okunur tenant anlık görüntüsünü paylaşır. Bellek kullanımı satır sayısından bağımsızdır. Bkz. [ADR 0436](../../adr/0436-export-read-snapshot.md).
- Çıktı satırı SQL'den doğrulanarak projeksiyona doğrudan geçer. Yalnız seçili metadata SQL sorgusuna eklenir. ISO zamanı gerektiğinde seçili meta kolonunda üretilir. Bkz. [ADR 0450](../../adr/0450-export-projection-allocations.md).
- Biçim eklentisi aynı tenant için etkin olmalıdır. Çıktı özel geçici dosyada tamamlanır, uzunluğu ölçülür ve veritabanı okuması kapandıktan sonra SHA-256 hesabıyla özel depoya akar. Bkz. [ADR 0437](../../adr/0437-private-export-staging.md).
- Export isteği ve `core.export_requested` aynı işlemde saklanır. pg-boss denemesi güncel erişimle çalışır. İlerleme kaynak yanıt sayısını, sonuç ana tablonun çıktı satır sayısını verir. Hazır dosya ve `export.completed` birlikte kaydedilir. Sonuç `files` (`owner_type = 'export'`, 7 gün) üzerinden açılır, hazır olunca uygulama içi bildirim ve e-posta sağlanır. `export.row` hook'u. Bkz. [ADR 0438](../../adr/0438-response-export-attempts.md).
- Zamanlanmış export, beş alanlı cron ve zaman diliminde kayıtlı sorguyu çalıştırır. Uygun alıcı kendi istek kaydından güncel yetkiyle indirir. Bkz. [ADR 0443](../../adr/0443-scheduled-response-exports.md).

### 2.10 Bildirimler

```ts
interface NotifyChannelDef {
  name: string                               // 'email', 'sms', 'slack'
  configSchema: VldSchema<unknown>           // platform ve/veya tenant
  recipientSchema: VldSchema<unknown>        // email: { email, name? }, sms: { phone }
  send(message: NotifyMessage, cfg: unknown, ctx: NotifyContext): Promise<{ providerId?: string }>
}
interface NotifyMessage { template: string; locale: string; data: Record<string, unknown>; to: unknown; attachments?: Array<{ fileId: string }> }
```

- Şablonlar: `apps/server/src/services/notify/templates/<name>.<locale>.{subject,html,txt}` (çekirdek) + eklenti şablonları; değişken yerleştirme basit `{{ }}` (HTML kaçışlı). Tenant marka renkleri ve logosu.
- Tenant SMTP ayarı (`notify-smtp` tenant config) form e-postalarında platform varsayılanını ezer. Tenant platformun SMTP uç noktasını veya kurulumun ayrıca tanımladığı uç noktaları seçer. Bkz. [ADR 0389](../../adr/0389-tenant-smtp-routing.md).
- Form bildirimleri `04-form-schema.md §4`'teki `settings.notifications` ile tanımlanır: dolduran kişiye alındı e-postası (yanıtların kopyası opsiyonel, PDF eki Faz 4), ekibe yeni submission e-postası (kullanıcılar, roller veya e-posta adresleri).
- SMS kanalları: `notify-sms-twilio/sms`, `notify-sms-netgsm/sms`. Form doğrulaması `form-verification-code` şablonunu, hazırlanmış SMS `sms-notification` şablonunu ve `data.text` değerini kullanır. Sağlayıcı kabulü operatör tesliminden ayrı tutulur. Kurulumda SMS sağlayıcısı seçilmediyse telefon doğrulama gönderimi kullanılamaz. Bkz. [ADR 0391](../../adr/0391-sms-notification-channels.md).

### 2.11 Webhook'lar (`webhooks` eklentisi)

Tenant webhook'ları `submission.*`, `file.*`, `form.published` (+ Faz 4/6 event'leri) için. Teslim formatı `07 §5`. Teslimat log'u, yeniden gönderme, 10 ardışık `dead` sonrası webhook otomatik `disabled` + owner'a e-posta. `webhook.beforeDeliver` hook'u. Çekirdek taşıma cephesi HTTPS ve genel IP adresleri kullanır. Özel ağ istisnasının tasarımı insan onayı gerektirir. Bkz. [ADR 0393](../../adr/0393-public-webhook-transport.md) ve [ADR 0394](../../adr/0394-private-webhook-origins.md).

### 2.12 Temalar

```ts
interface ThemeTokens {
  colors: { primary: string; primaryContrast: string; background: string; surface: string; text: string; muted: string; danger: string; success: string }
  font: { family: 'system' | 'inter' | 'serif' | string; baseSize: 14 | 15 | 16 | 17 | 18 }
  radius: 'none' | 'sm' | 'md' | 'lg' | 'full'
  density: 'compact' | 'comfortable'
  layout: { maxWidth: number; align: 'center' | 'left'; background?: { kind: 'color' | 'image'; value: string } }
}
```

- Tema editörü (canlı önizleme), kontrast denetimi (WCAG AA, primary/primaryContrast ve text/background için uyarı).
- Özel CSS: UTF-8 olarak en fazla 20 KiB. Stil kuralları ve `@media` blokları kendi tokenizer'ımızla ayrıştırılır. Seçiciler `.wf-form` kapsamına alınır. `url()` içinde yalnız raster data URL kabul edilir. Ağ isteği yapabilen işlevler ve `position: fixed` reddedilir. Bkz. [ADR 0395](../../adr/0395-form-theme-css.md).

### 2.13 Custom domain

- Tenant `tenant_domains` ekler → DNS doğrulaması, `_wrongform-verify.<host>` TXT kaydında doğrulama token'ını arar. HTTP doğrulaması `http://<host>/.well-known/wrongform-verify/<token>` yolundan aynı token'ı metin gövdesinde okur. Bkz. [ADR 0408](../../adr/0408-domain-proof-verification.md).
- TLS, kurulumun önündeki ters vekil tarafından sağlanır. Caddy on-demand TLS, özel dinleyicideki `GET /api/internal/tls/allowed?domain=<host>` ucuna sorar. Yalnız iç ağdan gelen ve etkin tenant'ın doğrulanmış alan adını içeren istek 200 alır. Traefik ve Nginx örnekleri dokümantasyonda. Bkz. [ADR 0409](../../adr/0409-private-tls-permission-listener.md).
- Özel host, doğrulanmış hostname ve etkin tenant ile çözülür. `/<form-slug>` ve tenant'ı eşleşen `/f/<tenant-slug>/<form-slug>` aynı yayımlanmış formu açar. Yönetim ana kurulum adresine yönlendirilir. Bkz. [ADR 0410](../../adr/0410-domain-runtime-routing.md).

### 2.14 Embed

- `<script src="https://<host>/embed.js" async></script>` + `<wrongform-form src="https://<host>/f/acme/izin-talebi" mode="inline|popup|slider" lang="tr" prefill-department="IK"></wrongform-form>`.
- Web component bir iframe oluşturur; iframe içindeki runtime `postMessage` protokolüyle (`wf:resize`, `wf:submitted`, `wf:page`, `wf:close`) haberleşir; mesajlar kaynak origin'i ile doğrulanır.
- Gömülü görünüm yayımlanmış genel form için `wf-embed=1` ve kaynak origin'i taşıyan `wf-parent` parametreleriyle açılır.
- Form ayarı `settings.embed.allowedOrigins` (boşsa herhangi bir HTTP(S) origin) → gömülü runtime yanıtında `Content-Security-Policy: frame-ancestors`. Kurulum, yönetim, doğrudan form ve özel bağlantılar kendi çerçeve politikasını kullanır.
- Gömülü formda `submitted` olayında host sayfaya `CustomEvent('wf:submitted', { detail: { submissionId, number } })`.
- Web component aynı genel form oturumunu satır içi, ortalanmış diyalog veya alt köşedeki panelde açar. `title` çerçeve başlığını, `label` açma düğmesini belirler. Açma düğmesi `showModal()` çağrısından önce odaklanır. Tarayıcı kapatma adımında odağı bu düğmeye döndürür ve sonradan alınan odağa dokunulmaz. [HTML dialog kapatma adımları](https://html.spec.whatwg.org/multipage/interactive-elements.html#close-the-dialog). `prefill-<key>` mevcut runtime ön doldurma politikasıyla işlenir.
- Mesaj alıcısı, gönderen pencereyi ve kesin origin'i [HTML mesajlaşma standardına](https://html.spec.whatwg.org/multipage/web-messaging.html#posting-messages) göre doğrular. `wf:page` sadece sayfa kimliğini gönderir. `wf:resize` belge yüksekliğini taşır. Sunucu kimlik ya da yanıt değerlerini iletiye eklemez.

### 2.15 Dataset'ler ve veri kaynakları

- CSV/JSON yükleme (ilk satır başlık, en fazla 100.000 satır ve 20 MiB), kolon tipleri (string, number, boolean, date) ve satır anahtarı kolonu. Tam değiştirme veya upsert yeni veri sürümü oluşturur ve etkin sürüm işaretçisini tek işlemde taşır. Bkz. [ADR 0411](../../adr/0411-dataset-versions.md).
- Runtime erişimi: `POST /api/public/v1/sessions/{id}/data-sources/core/dataset` yayımdaki alan yolunu, `q` önekini ve filtre için gerekli aday yanıtları gövdede alır. Yalnız yayındaki dataset ve kolonlar okunur. Alanın `filter` ifadesi sunucuda uygulanır ve en fazla 1.000 değer/etiket çifti döner. `q`, etiket kolonunda en fazla 100 karakterlik, büyük küçük harften bağımsız, düz metin önek aramasıdır. Bkz. [ADR 0415](../../adr/0415-dataset-option-search.md).
- Eklenti veri kaynakları (`dataSources`) yayın alanı ve oturum kanıtıyla JSON gövdeli seçenek rotasından alınır. Bu yanıtlar önbelleğe alınmaz. Bkz. [ADR 0329](../../adr/0329-respondent-data-source-api.md).

### 2.16 GDPR/KVKK ve retention

- **Talep:** Kuruluş kapsamındaki `gdpr:manage` yetkisi `export` veya `erase` talebi açar. E-posta, tenant kapsamlı HMAC özeti ve şifreli içerik olarak saklanır. Talep kimliği ve türü denetim olayına yazılır. Eşleşme, kuruluşun tüm formlarında `respondent_email` ve yanıtın özgün yayınındaki `core-fields/email` alanları üzerinden yapılır. Bkz. [ADR 0461](../../adr/0461-privacy-request-intake.md). [Eşleştirme sınırları](../../adr/0462-privacy-publication-matching.md).
- `export`: Eşleşen yanıtların JSON ve dosyaları özel ZIP olarak hazırlanır. Kuruluş yetkilileri tamamlanmadan başlayarak yedi gün içinde en fazla beş dakikalık indirme bağlantısı alabilir. İndirme güncel yetkiyi yeniden denetler. Bkz. [ADR 0465](../../adr/0465-authorized-privacy-download.md).
- **Anonimleştirme:** Kuruluş yetkilisi `erase` talebinin eşleşme sayısını görür ve onaylar. Onaylanan revizyonlar kişisel değerlerden, iletişim kopyalarından ve özel eklerden arındırılır. İstatistik satırı ve denetim izi saklanır. Dosya silme başarısız olursa aynı kapsamdan devam edilir. Yeni arşiv ve dışa aktarma çıktıları yayımlanmadan önce anonimleştirme revizyonunu yeniden denetler. Gizlilik ekranındaki onay penceresi eşleşme sayısını ve dosya silme sonucunu gösterir. Çakışmada kullanıcı güncel kapsamı görüp tekrar onay verir. Geçmiş, iş tamamlanana kadar durumunu günceller. Bkz. [ADR 0471](../../adr/0471-respondent-anonymization.md).
- **Saklama** (`core.retention.responses`, UTC 06.00): Etkin yayında açıkça tanımlanan `settings.retention` kuralı, gönderimin üzerinden tam günler geçince uygulanır. Düzenleyicide Doldurma ayarları üzerinden süre ve işlem seçilir. Yayımlama penceresi mevcut ve gelecekteki yanıtlara uygulanacak kuralı gösterir. `anonymize` kişisel kopyaları ve özel ekleri arındırır. `delete` yanıtı, doğrudan ilişkili kişisel kayıtları, özel ekleri ve o yanıta ait belgeleri kaldırır. İş, etkisini başlatmadan önce etkin yayını ve kuruluşu yeniden denetler. Depolama kesilirse kaydedilen kapsamdan devam eder. Yeni arşivler yayımdan önce saklama revizyonunu da denetler. Bkz. [ADR 0472](../../adr/0472-response-retention-policy.md).
- **Dolduran temizliği** (`core.respondents.retention`, UTC 04.00): `maintenance.pruneRespondentRecords` açıksa kendi ve oturum bitiş zamanları üzerinden en az 720 saat geçen taslak ve doğrulama kayıtlarını siler. Gönderilmiş yanıtlar ve oturumlar korunur. Bkz. [ADR 0324](../../adr/0324-expired-respondent-drafts.md).
- **Atanmış kayıt temizliği:** Etkin taslak geçmişi ve oturum kaydı temizliği kuruluşun güncel içerik hedefinde çalışır. Birincil işçi yalnız paylaşılan kuruluşları seçer. Atanmış hedefin sahipliği ve güncel ataması her yazımdan önce doğrulanır. Bkz. [ADR 1091](../../adr/1091-scope-record-maintenance-to-assigned-databases.md).

### 2.17 Ülke paketleri (bu fazda)

- `locale-en`: Faz 2’deki Kanada, ABD ve Türkiye başlangıç kayıtlarını genişleten varsayılan telefon metadatası (ülke kodu listesi, örnek numaralar — telefon metadatası paket içinde, `locale-*` paketleri kendi ülkesininkini ezer), genel adres formatı, `en` mesajları, ABD adres formatı ve eyalet listesi veri kaynağı. Varsayılan uluslararası planlar libphonenumber v9.0.44 kaynak sürümü ve Apache-2.0 atfıyla paketlenir. [ADR 0424](../../adr/0424-international-phone-metadata-source.md).
- `locale-tr`: `tckn` (11 hane, yerel kontrol basamakları), `vkn` (10 hane, kontrol basamağı), `tr-iban` validator'ı (mod 97 + TR uzunluğu), `tr.isValidTckn`, `tr.isValidVkn` fonksiyonları, il/ilçe veri kaynakları (paketle gelen statik veri), TR adres formatı, telefon metadatası, KVKK açık rıza ve aydınlatma blokları ve `tr` mesajları. İsteğe bağlı KPS bağlantısı, yetkili kurumun teknik sözleşmesi ve sentetik test erişimi sağlanana kadar ertelendi. [ADR 0420](../../adr/0420-optional-kps-integration.md).

## 3. Görevler

### P3-T01 — Access link'ler ve link çözümleme
- [x] Durum
- Bağımlılık: Faz 2, P3-T01a, P3-T01b, P3-T01c, P3-T01d, P3-T01e
- Referans: §2.1, `03 §6`, `07 §3, §4.5`
- İş: Bağlantı oluşturma, yönetim ve anonim çözümleme. Tek kullanımlık bağlantı ikinci kullanımı kabul etmez.

### P3-T01a — Varsayılan public bağlantı ve kayıt modeli
- [x] Durum
- Bağımlılık: Faz 2
- Referans: §2.1, `03 §6`, ADR 0302
- Dosyalar: `packages/kernel/migrations/0028_access_links.sql`, Drizzle modeli, migration ve PostgreSQL testleri
- İş: Eski kayıtları doldur. Yeni form ve slug değişimini aynı transaction'da bağla. Tenant RLS ve tür kısıtlarını ekle.
- Kabul kriterleri: Eski ve yeni formlar birer public bağlantı alır. Slug değişimi bağlantı kimliğini ve kullanım durumunu korur. Aynı slug iki tenant'ta çalışır.
- Doğrulama: Önceki 27 migration üzerinde kayıtlı iki tenant yükseltildi. Yeni kayıt, adres değişimi, çapraz tenant sınırı, token özeti ve tek kullanım kısıtları gerçek PostgreSQL'de sınandı. 12 hedef test, 1.701 genel test, SDK API raporu ve Drizzle şema eşlemesi geçti.

### P3-T01b — Anonim çözümleme ve tek kullanım
- [x] Durum
- Bağımlılık: P3-T01a
- Referans: §2.1, `03 §6`, ADR 0302, ADR 0303
- Dosyalar: `apps/server/src/services/links/access-link.ts`, paylaşım kimliği şemaları, PostgreSQL testleri
- İş: Tenant veya token özetiyle bağlantıyı bul. Yayın, açılış, son kullanma, iptal ve limit durumlarını ayır. Son kullanım hakkını transaction içinde atomik ayır.
- Kabul kriterleri: Kapalı durumlar ve zaman sınırları gerçek PostgreSQL’den çözülür. Paralel çağrılarda yalnız bir son kullanım hakkı kazanılır. Transaction geri alınınca sayaç eski değerine döner.
- Doğrulama: Dört PostgreSQL testi açık ve kapalı durumları, iki zaman sınırını, gizli link verisini, askıya alma, paralel tek kullanım ve rollback davranışını sınadı. `pnpm verify --maxWorkers=2` ile 1.701 test ve SDK API raporu geçti.

### P3-T01c — Yönetim API'si ve toplu bağlantılar
- [x] Durum
- Bağımlılık: P3-T01c1, P3-T01c2
- Referans: §2.1, `07 §4.5`
- İş: Tekil ve toplu bağlantı yönetimi.

### P3-T01c1 — Tekil bağlantı yönetim API'si
- [x] Durum
- Bağımlılık: P3-T01b
- Referans: §2.1, `07 §4.5`, ADR 0304
- Dosyalar: Yönetim link DTO ve rotaları, event kataloğu, PostgreSQL/HTTP testleri
- İş: Çalışma alanı izinli liste, oluşturma, güncelleme ve iptal.
- Kabul kriterleri: Yabancı form ve yetersiz izin reddedilir. Token adresi bir kez görünür. Aynı makbuz tekrarında yeni bağlantı oluşturulmaz. Eski ETag bağlantı durumunu değiştiremez.
- Doğrulama: Beş PostgreSQL/HTTP testi, eşzamanlı oluşturma kanıtı, 1.701 genel test ve SDK API raporu geçti.

### P3-T01c2 — Toplu kişiye özel bağlantılar
- [x] Durum
- Bağımlılık: P3-T01c1
- Referans: §2.1, §2.10, `07 §4.5`, ADR 0304, ADR 0307
- Dosyalar: Link yönetimi ve CSV ayrıştırıcısı, SMTP form bağlantısı şablonu, PostgreSQL/HTTP testleri
- İş: CSV ve JSON alıcılarından kişiye özel bağlantı üret. İstenen ve yapılandırılmış teslimatı e-posta kanalıyla bağla.
- Kabul kriterleri: CSV ve JSON alıcıları bir transaction ile oluşturulur. Geçersiz satır grup bırakmaz. Tekrar adres ve e-posta üretmez. SMTP hatası satır sonucunu bildirir.
- Doğrulama: Sekiz PostgreSQL, Mailpit ve SMTP şablonu testi, 1.702 genel test ve SDK API raporu geçti.

### P3-T01d — Formun paylaşım arayüzü
- [x] Durum
- Bağımlılık: P3-T01d1, P3-T01d2
- Referans: §2.1, `07 §4.5`, ADR 0132
- İş: Tekil ve toplu paylaşım ekranı.

### P3-T01d1 — Paylaşım bağlantısı, QR ve durum
- [x] Durum
- Bağımlılık: P3-T01c1
- Referans: §2.1, `07 §4.5`, ADR 0132, ADR 0304, ADR 0305
- İş: Form detayındaki Paylaş paneli ve yayın sonrası editör eylemi. Adresi kopyala, QR kodunu göster, süre, durum ve kullanım sınırını yönet.
- Kabul kriterleri: Yalnız yetkili kullanıcı paylaşımı açar. Yayın sonrası Paylaş panelini açar. Dar ekranda kopyalama, QR, tek kullanımlık adresin ilk gösterimi ve iptal çalışır.
- Doğrulama: Vite ve üretim Chromium senaryoları 390 px, klavye, QR pikseli, panoya kopya, tekil ayarlar ve yayın sonrası yol ile geçti. 1.701 genel test ve SDK API raporu geçti.

### P3-T01d2 — Toplu bağlantı içe ve dışa aktarma
- [x] Durum
- Bağımlılık: P3-T01d1, P3-T01c2
- Referans: §2.1, `07 §4.5`, ADR 0307 ve ADR 0308
- Dosyalar: Yönetim paylaşım paneli, SDK, Chromium kabul testi
- İş: Alıcıları yükle ve oluşturulan kişisel bağlantıları indir.
- Kabul kriterleri: CSV ve JSON alıcı dosyası yüklenir. E-posta açıkça seçilir. İlk adresler CSV olarak indirilir ve formül hücreleri güvenli metin biçimindedir.
- Doğrulama: Form paylaşımı ve CSV/JSON içe aktarımı üç Chromium testinde geçti. İndirilen CSV dosyasındaki adres ve formül hücresi doğrulandı. 1.702 genel test ve SDK API raporu geçti.

### P3-T01e — Public adresler ve erişim durumları
- [x] Durum
- Bağımlılık: P3-T01b
- Referans: §2.1, `07 §3`, `04 §8`, ADR 0306
- Dosyalar: `apps/server/src/http/runtime-html.ts`, public bağlantı ve dil çözümleme servisleri, PostgreSQL/HTTP testi
- İş: Public slug ve token adreslerini anonime aç. Kapalı form mesajı ve hatalı bağlantı durumlarını sun. Respondent kabuğu P3-T03 ile bağlanır.
- Kabul kriterleri: Anonim tarayıcıya 200/404/410 HTML döner. Dil ve yayınlanmış kapanış mesajı uygulanır. GET ve HEAD kullanım hakkını tüketmez.
- Doğrulama: Beş PostgreSQL/HTTP testi, CSP nonce ve kaçış, dil seçimi, 1.701 genel test ve SDK API raporu geçti.

### P3-T02 — Respondent oturumları, draft, devam, OTP
- [x] Durum
- Bağımlılık: P3-T02a, P3-T02b, P3-T02c, P3-T02d, P3-T02e, P3-T02f
- Referans: §2.2
- Dosyalar: `apps/server/src/services/respondent/*`, migration (respondent_sessions, respondent_drafts)
- İş: oturum başlatma, bootstrap üretimi, prefill ve kilitli anahtarlar, draft kaydı, resume token ve e-postası, OTP akışı, oturum süresi ve temizlik işi.
- Kabul kriterleri: Resume linkiyle açılan oturum aynı değerleri ve sayfayı getirir; eski token geçersizdir; OTP deneme limitleri çalışır.

### P3-T02a — Dolduran oturumu ve taslak kayıtları
- [x] Durum
- Bağımlılık: P3-T01
- Referans: §2.2, `03 §6`, ADR 0309
- Dosyalar: `packages/kernel/migrations/0029_respondent_sessions.sql`, Drizzle modeli, PostgreSQL testleri
- İş: Zaman çapası, form sürümü, token özetleri ve taslak için tenant kapsamlı kayıt modeli.
- Kabul kriterleri: Yabancı tenant/form sürümü ve bağlantı kabul edilmez. Tenant oturumu ve taslağı yalnız kendi kapsamında görür. Token özetleri ve süre kısıtları veritabanında uygulanır.
- Doğrulama: Beş PostgreSQL testi, kurulum RLS denetimi, sekiz migration testi, Drizzle eşlemesi, 1.702 genel test ve SDK API raporu geçti.

### P3-T02b — Anonim oturum başlangıcı ve bootstrap
- [x] Durum
- Bağımlılık: P3-T02b1, P3-T02b2
- Referans: §2.2, `07 §4.5`
- İş: Bağlantı, başlangıç hook'u, hız limiti, dil, prefill ve yayınlanmış sürüm bootstrap'ı.

### P3-T02b1 — Açık bağlantıda sürüme bağlı oturum yazımı
- [x] Durum
- Bağımlılık: P3-T02a
- Referans: §2.2, `03 §6`, ADR 0309, ADR 0310
- Dosyalar: Link çözümleme ve respondent başlangıç hizmeti, PostgreSQL testleri
- İş: Tenant kapsamlı tekrar çözümleme, paylaşım durumu, yayın sürümü ve ilk erişim kanıtı.
- Kabul kriterleri: Yalnız açık bağlantıda oturum oluşur. Yayın değişimi yeniden başlangıç ister. Erişim sayacı ilerlemez. Zaman ve token özeti kayda alınır.
- Doğrulama: Yedi PostgreSQL testi, 1.702 genel test ve SDK API raporu geçti.

### P3-T02b2 — Oturum başlangıç API'si ve bootstrap
- [x] Durum
- Bağımlılık: P3-T02b2a, P3-T02b2b
- Referans: §2.2, `07 §4.5`, `04 §8`
- İş: Hız limiti, başlangıç ve bootstrap hook'ları, izinli URL prefill, tema ve kilitli eklenti katkıları.

### P3-T02b2a — İzinli başlangıç değerleri ve bağlantı bağlamı
- [x] Durum
- Bağımlılık: P3-T02b1
- Referans: §2.2, `03 §6`, ADR 0311
- Dosyalar: Respondent başlangıç ve link bağlamı, `0030_respondent_link_context.sql`, Drizzle modeli, testler
- İş: Açık bağlantıda yalnız izinli URL değerlerini kullan ve oturumun bağlantı bağlamını sakla.
- Kabul kriterleri: İzinli gizli parametre ve önceden doldurulan alan URL değerini alır. Kilitli ve şema dışı parametre değişmez. Saklanan bağlam ilk yanıta eşittir.
- Doğrulama: Eski kayıt yükseltmesi dahil 17 hedef test, RLS kurulum denetimi, 1.702 genel test ve SDK API raporu geçti.

### P3-T02b2b — Oturum uç noktası ve yayın bootstrap'ı
- [x] Durum
- Bağımlılık: P3-T02b2a
- Referans: §2.2, §2.4, `07 §4.5`, `04 §8`, ADR 0312
- Dosyalar: Önizleme DTO, respondent HTTP ve bootstrap hizmeti, PostgreSQL/HTTP testi
- İş: Anonim başlangıç rotası, IP ve link limitleri, hook'lar ve doğrulanmış yayın katkıları.
- Kabul kriterleri: Yönetim oturumu olmadan yayın bootstrap'ı alınır. IP ve link limitleri uygulanır. Hook veto olduğunda kayıt oluşmaz. Yalnız kilit sürümüyle eşleşen runtime bundle döner.
- Doğrulama: Beş PostgreSQL/HTTP testi, gerçek PostgreSQL hız limiti ve hook veto geri alımı, 1.702 genel test ve SDK API raporu geçti.

### P3-T02c — Oturumu ve taslağı tekrar aç
- [x] Durum
- Bağımlılık: P3-T02c1, P3-T02c2
- Referans: §2.2, `07 §4.5`
- İş: Oturum kanıtıyla mevcut bootstrap ve sayfa/değer kaydı. Süresi bitmiş oturum işlem almaz.

### P3-T02c1 — Oturum kanıtı ve sürüme bağlı okuma
- [x] Durum
- Bağımlılık: P3-T02b
- Referans: §2.2, `07 §4.5`, ADR 0313
- Dosyalar: Respondent erişim ve bootstrap rotası, PostgreSQL/HTTP testi
- İş: Bearer, tenant kapsamı, hareketsizlik ve mevcut taslağı oku.
- Kabul kriterleri: Hatalı ve süresi biten kanıt reddedilir. Geçerli oturum eski yayını ve taslağı döndürür. Süre ilk yayın ayarına göre ilerler.
- Doğrulama: Dört PostgreSQL/HTTP testi, eski yayın ve taslak, bağımsız bearer ve süre yenilemesi, 1.702 genel test ve SDK API raporu geçti.

### P3-T02c2 — Sayfa ve değerleri taslağa kaydet
- [x] Durum
- Bağımlılık: P3-T02c1
- Referans: §2.2, §2.3, `07 §4.5`, ADR 0314
- Dosyalar: Respondent taslak rotası, PostgreSQL/HTTP testi
- İş: Yetkili oturumun yayın şeması ve kilitleriyle birlikte taslak yazımı.
- Kabul kriterleri: Taslak aynı kanıtla tekrar açılır. Kilitli veya hesaplanan değer değişmez. Geçersiz sayfa ve devam kapalı form reddedilir.
- Doğrulama: Beş PostgreSQL/HTTP testi, aynı oturumda sayfa ve değer güncellemesi, kilit ve hesaplanan alan denetimi, 1.702 genel test ve SDK API raporu geçti.

### P3-T02d — E-postayla devam
- [x] Durum
- Bağımlılık: P3-T02d1, P3-T02d2, P3-T02d4
- Referans: §2.2, `07 §4.5`, ADR 0320
- İş: Devam adresi ve aynı taslağın yeni oturum kanıtıyla açılması.

### P3-T02d1 — Devam bağlantısı ve atomik kanıt değişimi
- [x] Durum
- Bağımlılık: P3-T02c
- Referans: §2.2, `07 §4.5`, ADR 0320
- Dosyalar: Respondent API ve oturum erişimi, SMTP şablonu, PostgreSQL/HTTP testi
- İş: Hız sınırlı e-posta gönderimi, tek kullanımlık devam kanıtı, ilk yayıma ve taslağa bağlı bootstrap.
- Kabul kriterleri: Yalnız etkin devam ayarı ve kaydedilmiş taslakla gönderilir. Yeni bağlantı öncekinin yerini alır. Eşzamanlı kullanımlardan biri başarılı olur. Oturum kanıtı yenilenir, ilk yayın ve taslak korunur.
- Doğrulama: Yedi PostgreSQL ve e-posta şablonu testi, iki gerçek Mailpit yapılandırma testi, 1.703 genel test ve SDK API raporu geçti.

### P3-T02d2 — Devam bağlantısı belgesi ve onay
- [x] Durum
- Bağımlılık: P3-T02d1, P3-T03b
- Referans: §2.2, §2.3, `07 §3 ve §4.5`, ADR 0320
- Dosyalar: Runtime HTML ve React açılışı, SDK, PostgreSQL/Chromium testi
- İş: Bağlantı önizleme ve açık onay, mevcut taslak adımından doldurmaya devam.
- Kabul kriterleri: GET ve HEAD kanıtı tüketmez. Açık onay ilk yayın ve taslağın geçerli adımını açar. Tüketilen kanıt adres çubuğundan çıkarılır. Süresi bitmiş bağlantı anlaşılır hata gösterir.
- Doğrulama: 11 motor ve PostgreSQL/Chromium testi, 1.705 genel test ve SDK API raporu geçti.

### P3-T02d4 — Devam edilen taslağı aynı oturumda yeniden aç

- [x] Durum
- Bağımlılık: P3-T02d2, P3-T03c1
- Referans: §2.2, §2.3, `07 §4.5`, ADR 0320, ADR 1599
- Dosyalar: dolduran oturumu, yayımlanmış modül yükleyicisi ve PostgreSQL tarayıcı provası
- Kabul kriterleri: Tek kullanımlık bağlantı kabul edildikten sonra geçici eklenti hatası aynı belge içinde tekrar denenebilir. Modül erişilebilir olduğunda mevcut oturum, son adım ve doğrulanmış alanlar açılır. İkinci kanıt değişimi yapılmaz.
- Doğrulama: Paketlenmiş Chromium ve PostgreSQL provasında iki geçici 503 sonrasında aynı belge son adımı, kayıtlı değerleri ve doğrulanmış e-postayı açtı. Kanıt bir kez değiştirildi, `/r` adresi korundu ve normal formun eklenti ön yüklemesi doğrulandı.

### P3-T02e — Dolduran doğrulama kodu
- [x] Durum
- Bağımlılık: P3-T02e1, P3-T02e2, P3-T02e3
- Referans: §2.2, `07 §4.5`, ADR 0323
- İş: OTP gönderim/deneme sınırı, doğrulanan değer ve alan kilidi.

### P3-T02e1 — İzole doğrulama durumu
- [x] Durum
- Bağımlılık: P3-T02c
- Referans: §2.2, `03 §6`, ADR 0323
- Dosyalar: `0031_respondent_verifications.sql`, Drizzle modeli, RLS ve yükseltme testi
- İş: Oturum sayacı ve şifreli alıcı, özet, süre taşıyan kanal kaydı.
- Kabul kriterleri: Başka tenant kaydı okuyamaz veya bağlayamaz. Süre, kanal ve deneme sınırı veritabanında geçerlidir. Önceki sürümde açılmış oturum korunur.
- Doğrulama: 13 hedef PostgreSQL, yükseltme ve şema testi, 41 tablolu RLS denetimi, 1.709 genel test ve SDK API raporu geçti.

### P3-T02e2 — Kod gönderimi, doğrulama ve alan kilidi
- [x] Durum
- Bağımlılık: P3-T02e1
- Referans: §2.2, `07 §4.5`, ADR 0323
- Dosyalar: Respondent doğrulama API ve alan kilidi, mevcut bildirim kanalı, PostgreSQL/HTTP testi
- İş: Kanal kapsamlı teslimat, süre ve deneme denetimi. Doğrulanan değer ile taslağı yeniden aç.
- Kabul kriterleri: Yalnız yetkili oturum için kod gönderilir. Beş yanlış deneme ve kanal kotası çalışır. Teslim hatasında üretim kapanır. Eşzamanlı doğru kod yalnız bir kez kabul edilir. Taslak doğrulanmış alanı değiştiremez.
- Doğrulama: 10 hedef HTTP, SMTP ve PostgreSQL testi, kurulum ve dağıtım ayarlarında Mailpit teslimi, 1.710 genel test ve SDK API raporu geçti.

### P3-T02e3 — Formda doğrulama
- [x] Durum
- Bağımlılık: P3-T02e2, P3-T03c1
- Referans: §2.2, §2.3, `07 §4.5`, ADR 0323
- Dosyalar: Runtime doğrulama penceresi, renderer alan eylemleri, SDK ve Chromium testi
- İş: Yayımlanmış doğrulama alanında kod iste, doğrula ve salt okunur değeri göster.
- Kabul kriterleri: Yalnız yapılandırılmış alan doğrulama eylemi gösterir. Yanlış kod alanı kilitlemez. Başarıda diğer yanıtlar, geçerli adım ve odak korunur. Devam bağlantısı aynı doğrulanmış alanı açar.
- Doğrulama: Altı hedef Chromium, PostgreSQL ve otomatik kayıt testi, 1.710 genel test ve SDK API raporu geçti.

### P3-T02f — Dolduran oturumu temizliği
- [x] Durum
- Bağımlılık: P3-T02d, P3-T02e
- Referans: §2.2, §2.16, Faz 1 §2.2, ADR 0324
- Dosyalar: Worker işi, yapılandırma, PostgreSQL indeksleri ve zamanlanmış iş testi
- İş: Süresi dolmuş taslak ve doğrulama kayıtlarını 30 günlük bekleme sonrası isteğe bağlı temizle.
- Kabul kriterleri: Varsayılan kurulumda iş planlanmaz. Yalnız her iki süre de dolmuşsa kayıt silinir. Kilitli kayıtlar, oturumlar ve gönderilmiş yanıtlar korunur. Birden çok grup ve yinelenen çalıştırma güvenlidir.
- Doğrulama: Gerçek PostgreSQL ve pg-boss ile iki grup, işlemde kilitli satır, etkinleştirme ve kapatma. 27 hedef test, 1.711 genel test ve SDK API raporu geçti.

### P3-T03 — `apps/runtime`
- [x] Durum
- Bağımlılık: P3-T02, P3-T03a, P3-T03b, P3-T03c
- Referans: §2.3, `00 §6`
- Dosyalar: `apps/runtime/src/*`, `apps/server/src/http/runtime-html.ts`
- İş: HTML kabuğu (nonce, import map, kritik CSS), bootstrap, eklenti yükleme, engine + renderer fill modu, wizard ve özet, otomatik kayıt ve çevrimdışı tamponu, hata eşleme ve focus yönetimi, dil seçici, tema uygulama, uzak validator ve veri kaynağı çağrıları.
- Kabul kriterleri: 50 alanlı formda 4G profilinde LCP < 2 sn (Lighthouse CI); axe hatasız; klavyeyle baştan sona doldurulabilir.

### P3-T03a — Tarayıcı belgesi ve oturum başlangıcı
- [x] Durum
- Bağımlılık: P3-T02b, P3-T02c
- Referans: §2.3, `07 §3 ve §4.5`, `00 §6`, ADR 0316
- Dosyalar: `apps/runtime`, runtime SDK ve HTML, sunucu dağıtım dosyaları, Chromium kabul testi
- İş: Runtime dağıtımı ve aynı yayın sürümünde tek React başlangıcı.
- Kabul kriterleri: Gerçek tarayıcı nonce'lu belgeyi açar, bir başlangıç isteğinde doğru yayını okur. Sürüm arada değişirse yeni oturum üretilmez.
- Doğrulama: Üç PostgreSQL/Chromium testi, sürüm değişimi ve tek başlangıç, 1.702 genel test ve SDK API raporu geçti.

### P3-T03b — Motor, alanlar ve sayfa akışı
- [x] Durum
- Bağımlılık: P3-T03b1, P3-T03b2
- Referans: §2.3, `00 §6`
- İş: Kilitli runtime katkıları, form motoru, renderer fill, görünür sayfalar, geri/ileri ve özet.

### P3-T03b1 — Yayın alanları ve kilitli ilk değerler
- [x] Durum
- Bağımlılık: P3-T03a
- Referans: §2.3, `05 §3`, `00 §6`, ADR 0317
- Dosyalar: Runtime saha uygulaması ve PostgreSQL/Chromium testi
- İş: Doğrulanmış eklenti katkısı, motor ve renderer bağla.
- Kabul kriterleri: Gerçek yayın alanları tarayıcıda düzenlenir. Kilitli ilk değer salt okunurdur. Yüklenen bundle adresi ve özeti belgeyle eşleşir.
- Doğrulama: İki PostgreSQL/Chromium testi, gerçek core-fields paketi, 390 piksel düzenleme ve salt okunur ilk değer, 1.702 genel test ve SDK API raporu geçti.

### P3-T03b2 — Dinamik sayfa akışı ve özet
- [x] Durum
- Bağımlılık: P3-T03b2a, P3-T03b2b
- Referans: §2.3, `00 §6`
- İş: İleri/geri, doğrulama ve odak, özet, eksik alan tipi için yer tutucu.

### P3-T03b2a — Eksik yayın katkısı ve alan yer tutucusu
- [x] Durum
- Bağımlılık: P3-T03b1
- Referans: §2.3, ADR 0318
- Dosyalar: Renderer motoru ve runtime görünümü, Chromium testi
- İş: Kurulu olmayan eklenti sürümündeki alanları yerinde bildir, geçerli diğer alanları koru.
- Kabul kriterleri: Eski kilitli sürüm için güncel bundle yüklenmez. Başlık, alan adları ve yer tutucuları açılır.
- Doğrulama: Eski 0.14.0 kilidi ve doğrulanmış favicon dahil iki PostgreSQL/Chromium testi, 1.702 genel test ve SDK API raporu geçti.

### P3-T03b2b — Sayfa gezinmesi, doğrulama ve özet
- [x] Durum
- Bağımlılık: P3-T03b2a
- Referans: §2.3, `00 §6`
- İş: Wizard ileri/geri, odak, doğrulama, dinamik sayfa ve yanıt özeti.
- Dosyalar: Motor gezinmesi, renderer, runtime, ortak alan mesajları ve Chromium testi
- Kabul kriterleri: Gezinme gizli ve dallanmayla atlanan sayfaları geçer. İleri doğrulama ve odak ayarlarına uyar. Özet yalnız geçerli rotayı içerir. Ortak alan kontrolleri çevrilmiş metin gösterir.
- Doğrulama: Dokuz motor ve PostgreSQL/Chromium testi, 1.702 genel test ve SDK API raporu geçti.

### P3-T03c — Doldurma deneyimi ve performans
- [x] Durum
- Bağımlılık: P3-T02, P3-T03c1, P3-T03c2, P3-T03c3, P3-T03c4
- Referans: §2.3, `00 §6`
- İş: Otomatik kayıt, çevrimdışı tampon, devam, dil, tema, hata/odak, doğrulama ve veri kaynakları. Erişilebilirlik ve yükleme hedefleri.

### P3-T03c1 — Otomatik taslak kaydı ve bağlantı dönüşü
- [x] Durum
- Bağımlılık: P3-T03b, P3-T02c
- Referans: §2.3, `07 §4.5`, ADR 0321
- Dosyalar: Runtime taslak kaydı ve durum göstergesi, SDK ve Chromium testleri
- İş: Değer değişiminden sonra bekle, gezinmede hemen kaydet. Çevrimdışı düzenlemeyi bellekte tut, ağ geldiğinde son taslağı gönder.
- Kabul kriterleri: Yalnız etkin devam özelliği ve tam alan katkısı olan formlar yazılır. Eşzamanlı yazmalar sıraya girer. Çevrimdışı düzenleme kaybolmadan son sayfa ve değer geri gelir. Uygun son yazma bearer ile arka planda gönderilir.
- Doğrulama: 18 hedef SDK, kayıt ve PostgreSQL/Chromium testi, 1.709 genel test ve SDK API raporu geçti.

### P3-T03c2 — E-postayla devam etme arayüzü
- [x] Durum
- Bağımlılık: P3-T03c1, P3-T02d
- Referans: §2.2, §2.3, `07 §4.5`, ADR 0320
- Dosyalar: Runtime taslak araçları ve devam penceresi, SDK, Chromium testi
- İş: E-posta girişini göster, son taslağı kaydet ve devam adresini gönder. Gönderim durumunu yerelleştir.
- Kabul kriterleri: Yalnız etkin devam özelliğiyle açılır. Son yazma tamamlanmadan e-posta istenmez. Teslim hatası ve başarı odaklanan pencerede duyurulur. E-postadaki bağlantı aynı taslağın son adımını açar.
- Doğrulama: Altı hedef PostgreSQL/Chromium ve kayıt testi, 1.709 genel test ve SDK API raporu geçti.

### P3-T03c3 — Dil, tema, istemci katkıları ve kalite hedefleri
- [x] Durum
- Bağımlılık: P3-T03c3a, P3-T03c3b, P3-T03c3c, P3-T03c3d
- Referans: §2.3, `00 §6`
- İş: Dil, tema, hata/odak, uzak doğrulama ve veri kaynakları. Erişilebilirlik ve yükleme hedefleri.

### P3-T03c3a — Runtime tema token'ları
- [x] Durum
- Bağımlılık: P3-T03b
- Referans: §2.3, §2.12, `02 §7`, ADR 0326
- Dosyalar: Runtime teması, belge kabuğu ve Chromium testi
- İş: Tenant markası ve form temasındaki UI token'larını belge kökünde uygula.
- Kabul kriterleri: Eski tek palet ve açık/koyu paletler çalışır. Kök token'ları dialog ve alanlarda paylaşılır. Geçersiz veri CSS olarak çalıştırılmaz.
- Doğrulama: İki Chromium/PostgreSQL senaryosu, 1.710 genel test ve SDK API raporu geçti.

### P3-T03c3b — Doldurma dili ve sağdan sola yön
- [x] Durum
- Bağımlılık: P3-T03c1, P3-T03c3a
- Referans: §2.3, `02 §6`, `04 §8`, `07 §4.5`, ADR 0327
- Dosyalar: Runtime dil seçimi, respondent API, SDK ve Chromium testi
- İş: Geçerli oturum ve yanıtları koruyarak yayın dilini seç. Yönü ve yerel kontrolleri güncelle.
- Kabul kriterleri: Yalnız yayındaki diller seçilebilir. Yanıt beklerken girilen veri, doğrulanmış alanlar ve adım korunur. Belge yönü, taslak ve devam akışında seçilen dil kullanılır.
- Doğrulama: 13 hedef Chromium, HTTP ve PostgreSQL testi, 1.712 genel test, SDK API raporu ve Compose Chromium SMTP smoke geçti.

### P3-T03c3c — Uzak doğrulama, seçenekler ve hata odağı
- [x] Durum
- Bağımlılık: P3-T03c3c1, P3-T03c3c2, P3-T03c3c3
- Referans: §2.3, `05 §9, §10`, `07 §4.5`
- İş: Yayın katkılarına bağlı uzak validator ve seçenek API'leri, alan hataları ve duyuru.

### P3-T03c3c1 — Yayına bağlı uzak doğrulama API'si
- [x] Durum
- Bağımlılık: P3-T02e, P3-T03c3b
- Referans: §2.3, `05 §10`, `06 §4`, `07 §4.5`, ADR 0328
- Dosyalar: Respondent doğrulama rotası, ortak yayın eklenti çözümleme ve PostgreSQL testi
- İş: Kilitli yayın, alan ve tenant kapsamında uzak doğrulayıcının girdisini doğrula ve çalıştır.
- Kabul kriterleri: Yabancı bearer, başka kapsam ve bağlanmamış kural çağrı yapamaz. Sabit parametre değişmez. Doğrulanmış girdi doğru dil, tenant ve iptal bağlamına ulaşır. Yanlış sürüm ve zaman aşımı güvenli hata döndürür.
- Doğrulama: Beş hedef PostgreSQL, yayın ve hız limiti testi, 1.713 genel test ve SDK API raporu geçti.

### P3-T03c3c2 — Yayına bağlı seçenek kaynakları
- [x] Durum
- Bağımlılık: P3-T03c3c1
- Referans: §2.3, §2.15, `04 §5`, `06 §4`, `07 §4.5`, ADR 0329
- Dosyalar: Yayın kontrolü, respondent seçenek rotası, seçenek ve yayın testleri
- İş: Yayın eklenti kilidine bağlı seçenek katkılarını ve seçenek rotasını bağla.
- Kabul kriterleri: Yalnız ilgili alanın tanımlı kaynağı okunur. Parametreler ve seçenekler doğrulanır. Bozuk ve fazla sonuç güvenli hata döndürür. Yayın kaynak eklentisini kilitler.
- Doğrulama: Yedi hedef PostgreSQL, yayın, katalog ve hız limiti testi, 1.713 genel test ve SDK API raporu geçti.

### P3-T03c3c3 — Runtime uzak katkı istekleri ve alan hataları
- [x] Durum
- Bağımlılık: P3-T03c3c3a, P3-T03c3c3b
- Referans: §2.3, `05 §9, §10`
- İş: İptal ve yarış korumalı istemci istekleri, engine sonuçları, ilgili alan hataları ve odak. Nihai gönderim hataları P3-T07 ile aynı yüzeye bağlanır.

### P3-T03c3c3a — Runtime uzak alan doğrulaması
- [x] Durum
- Bağımlılık: P3-T03c3c2
- Referans: §2.2, §2.3, `05 §10`, ADR 0330
- Dosyalar: Respondent bootstrap, SDK, runtime alan doğrulaması ve Chromium testi
- İş: Geçerli alan ve parametre için uzak sonucu getir, engine'e bağla ve hatayı duyur.
- Kabul kriterleri: 300 ms bekleme, eski isteğin iptali, geçerli ve geçersiz sonuç, ağ hatasında yeniden deneme, wizard hata odağı, yerelleştirme.
- Doğrulama: On hedef Chromium, PostgreSQL, HTTP ve engine testi, 1.715 genel test ve SDK API raporu geçti.

### P3-T03c3c3b — Runtime dinamik seçenekleri
- [x] Durum
- Bağımlılık: P3-T03c3c3a
- Referans: §2.3, `04 §5`, `07 §4.5`, ADR 0332
- Dosyalar: Runtime seçenek istekleri, SDK, Chromium ve PostgreSQL testi
- İş: Yayın alanına bağlı seçenekleri getir, açık seçimleri koru ve artık geçerli olmayan değeri duyur.
- Kabul kriterleri: Yalnız güncel isteğe uyan seçenekler uygulanır. Uygun seçim korunur. Başarısız ve geçersiz seçim durumları ilgili alandan duyurulur.
- Doğrulama: Dokuz hedef Chromium, PostgreSQL, API ve engine testi, 1.715 genel test ve SDK API raporu geçti.

### P3-T03c3d — Runtime erişilebilirliği ve yükleme ölçümü
- [x] Durum
- Bağımlılık: P3-T03c3c
- Referans: §2.3, `00 §6`, ADR 0334
- Dosyalar: Runtime üretim kalite testi, CI ve geliştirici araç ayarları
- İş: Klavye, axe, uygulama JS bütçesi ve 50 alanlı 4G Lighthouse ölçümü.
- Kabul kriterleri: 390 pikselde adımlar yalnız klavyeyle dolup özet açılır. Axe ihlali oluşmaz. Üç simülasyonun ortanca LCP değeri 2.000 ms ve JS gzip boyutu 120.000 bayt altındadır.
- Doğrulama: Üretim Chromium adımları ve özetinde sıfır axe ihlali. 50 alanda Slow 4G LCP ortancası 761 ms, runtime JS 53.286 bayt gzip. Sekiz hedef HTTP ve tarayıcı testi, 1.716 genel test ve SDK API raporu geçti.

### P3-T03c4 — Editörde doldurma ayarları
- [x] Durum
- Bağımlılık: P3-T03c1, P3-T03c2, P3-T02e3
- Referans: §2.2, §2.3, `04 §4`, ADR 0325
- Dosyalar: Builder doldurma ayarları, ortak taslak işlemleri, yönetim çevirileri, Chromium testi
- İş: Taslak saklama süresini ve e-posta devamını, doğrulanacak üst düzey iletişim alanlarını ve zorunluluğu yönet.
- Kabul kriterleri: Yalnız düzenleme yetkisiyle açılır. Ayarlar ortak geri alım ve eşzamanlı taslak modelini kullanır. Yeniden yüklemede görünür ve sonraki yayın için kaydedilir.
- Doğrulama: Üretim ve Vite Chromium testinde geri alma, yineleme, 390 piksel, eşzamanlı ayar yüklemesi ve yinelenen işlem oluşmaması. 1.710 genel test, SDK API raporu ve Compose Chromium SMTP smoke geçti.

### P3-T03c3e — Sihirbaz geçişinde klavye odağı
- [x] Durum
- Bağımlılık: P3-T03c3d
- Referans: §2.3, ADR 0346
- İş: Adım görünür olduğu anda işlem odağı yeni panele taşınır. Üretim tarayıcı testi geciktirilmiş animasyon karesiyle hızlı Enter ve Tab kullanır.
- Doğrulama: Gecikmeli animasyon karesiyle önce kırılan üretim tarayıcı testi, 1.763 genel test ve SDK API raporu geçti.

### P3-T04 — `antiabuse` eklentisi
- [x] Durum
- Bağımlılık: P3-T04a1, P3-T04a2, P3-T04a3, P3-T04b
- Referans: §2.4, ADR 0351
- Kabul kriterleri: Tekrarlanan challenge reddedilir. `high` zorluk orta seviye bir telefonda < 3 sn. Honeypot doldurulursa gönderim kaydı açılmadan 200 döner.

### P3-T04a1 — Plugin KV'de atomik ilk yazım
- [x] Durum
- Bağımlılık: P3-T02
- Referans: §2.4, `06 §6`, ADR 0351
- Kabul kriterleri: Aynı tenant ve eklenti anahtarına eşzamanlı iki yazımdan biri başarılı olur. Süresi bitmiş anahtar yeniden alınabilir. Tenant ve eklenti KV alanları ayrı kalır.
- Doğrulama: Altı hedef test, 1.772 genel test ve SDK API raporu geçti. Gerçek PostgreSQL eşzamanlı yazımda yalnız bir kayıt üretir.

### P3-T04a2 — İmzalı challenge ve oturum doğrulaması
- [x] Durum
- Bağımlılık: P3-T04a1
- Referans: §2.4, `07 §4.5`, ADR 0351
- Kabul kriterleri: İmza link, tenant, sürüm, süre ve zorluğu kapsar. Doğru nonce tek oturum açar. Süresi bitmiş veya başka yayına ait kanıt reddedilir.
- Doğrulama: Altı hedef test, 1.774 genel test, eklenti uygunluk denetimi ve SDK API raporu geçti. Gerçek HTTP ve PostgreSQL akışında aynı kanıt iki eşzamanlı istekten yalnız bir oturum üretti.

### P3-T04a3 — Tarayıcı Web Worker çözücüsü
- [x] Durum
- Bağımlılık: P3-T04a2
- Referans: §2.4, ADR 0351
- Kabul kriterleri: Worker yüksek zorlukta doğru nonce üretir. Bekleme ve tekrar deneme erişilebilir olur. Koruması kapalı form ek challenge isteği yapmaz.
- Doğrulama: 17 hedef test, 1.776 genel test ve SDK API raporu geçti. Üretim mobil Chromium denemesinde yüksek zorluk vektörü 883 ms sürdü. İlk ret sonrası yeni challenge ve kapalı ayarda isteksiz açılış doğrulandı.

### P3-T04b — Gönderimde doldurma süresi ve honeypot
- [x] Durum
- Bağımlılık: P3-T04b1, P3-T04b2
- Referans: §2.4, §2.5, ADR 0364
- Kabul kriterleri: Sunucu süresi ve honeypot kullanılır. Sessiz ret form yanıtı veya dosya sahipliği oluşturmaz. P3-T07 HTTP yolunda doğrulanır.

### P3-T04b1 — Gönderim koruması eklenti katkısı
- [x] Durum
- Bağımlılık: P3-T02
- Referans: §2.4, ADR 0364
- Dosyalar: `plugins/antiabuse/src/`, Plugin SDK form koruması tipi
- Kabul kriterleri: Boş honeypot ve dolum eşiği sınırları doğrulanır. Eklenti kararı için sunucunun ölçtüğü süre kullanılır.

### P3-T04b2 — Sessiz reddi gönderim sınırına bağlama
- [x] Durum
- Bağımlılık: P3-T04b1, P3-T07b3, P3-T07c
- Referans: §2.4, §2.5, ADR 0364
- Kabul kriterleri: Koruma, kancalar ve kalıcı yazımdan önce çalışır. İstemci süresi kararı değiştirmez. Sayaç cevap değerleri ve kimlikler taşımaz.

### P3-T04b3 — Sessiz reddi yerel operasyon günlüğüne bağla
- [x] Durum
- Bağımlılık: P3-T04b2, P7-T16ix
- Referans: §2.4, §2.5, ADR 0364, ADR 1604
- Dosyalar: gönderim HTTP rotası, sunucu bağlantısı, PostgreSQL testi, kurulum kılavuzu ve ASVS kanıtı
- Kabul kriterleri: Korumanın reddettiği gönderi yalnız sunucu istek kimliği ve statik işlem adı ile yerel uyarı üretir. İstemci yanıtı ve telemetri sayacı korunur. Günlük yazıcısı hata verdiğinde yanıt biçimi değişmez ve kalıcı gönderi oluşmaz.
- Doğrulama: PostgreSQL ve HTTP provasındaki 17 test geçti. Ret uyarısındaki iki alan yanıt kimliğiyle eşleştirildi. Günlük yazıcısı hata verdiğinde onay, sayaç ve kayıt sonuçları doğrulandı. Geçerli gönderim ve makbuz tekrarında ret uyarısı oluşmadı.

### P3-T05 — Dosya yükleme ve depolama
- [x] Durum
- Bağımlılık: P3-T05a, P3-T05b
- Referans: §2.6, `03 §6` (files, uploads)
- Dosyalar: `apps/server/src/services/files/{tus,sniff,exif-strip,signed-url,cleanup}.ts`, `plugins/storage-local`, `plugins/storage-s3`, `plugins/storage-azure`, `plugins/core-fields` (file/image/signature/drawing runtime yükleme)
- İş: tus sunucusu, MIME sniffing, EXIF temizliği, depolama sürücüleri, imzalı URL'ler, temizlik işi, form içi görsel ve çizim arka planı için yetkilendirilmiş özel dosya seçimi ve çözümleme; istemcide `@oxog/filekit` ile yükleme UI'ı (ilerleme, iptal, yeniden deneme, istemci tarafı resim sıkıştırma `maxDimension`).
- Kabul kriterleri: 1 GB dosya kesintiyle yarıda kalıp devam ettirilebilir; uzantısı `.jpg` olan bir PDF reddedilir; EXIF GPS etiketi içeren JPEG temizlenmiş olarak saklanır (test fixture'ı).
- Doğrulama: Gerçek HTTP bağlantısı yarıda kesilen 1 GiB aktarım aynı SHA-256 ile tamamlandı. Yerel, S3 ve Azure depoları ile MIME ve resim metaverisi sınandı.

### P3-T05a — Dosya ve aktarım kayıtları
- [x] Durum
- Bağımlılık: P3-T02
- Referans: §2.6, `03 §6`, ADR 0331
- Dosyalar: Dosya/yükleme migration'ı, Drizzle modeli ve PostgreSQL testi
- İş: Tenant, dosya, sahiplik ve yükleme konumu kısıtlarını yaz.
- Kabul kriterleri: Yabancı tenant ve dolduran oturumu reddedilir. App rolü diğer tenant'ı göremez. Anahtar, maksimum uzunluk ve aktarım konumu doğrulanır.
- Doğrulama: 13 hedef PostgreSQL, migration ve Drizzle testi, 43 tablo için RLS denetimi, 1.713 genel test ve SDK API raporu geçti.

### P3-T05b — Yükleme protokolü, depolama ve doldurma arayüzü
- [x] Durum
- Bağımlılık: P3-T05b1, P3-T05b2
- Referans: §2.6, `06 §4`, `07 §4.5`
- İş: Depolama sürücüleri, tus akışı, içerik denetimi, imzalanmış dosya URL'leri ve doldurma yükleme istemcisi.

### P3-T05b1 — `storage-local` akış depolaması
- [x] Durum
- Bağımlılık: P3-T05a
- Referans: §2.6, `06 §4`, ADR 0333
- Dosyalar: `plugins/storage-local`, SDK host fabrikası, sunucu sürücüsü, çalışma alanı kilidi ve adaptör testleri
- İş: Özel kök altında güvenli dosya anahtarı, akış yazımı, konumdan ekleme, aralıklı okuma ve başlık desteği.
- Kabul kriterleri: Yarım akış tam dosyayı bozmaz. Konumdan yeniden denemede tekrarlı bayt kalmaz. Aralık sınırları doğrulanır. Yabancı dosya yolu ve sembolik bağlantı reddedilir.
- Doğrulama: On hedef sürücü ve SDK bağlam testi, eklenti uygunluk denetimi, 1.719 genel test ve SDK API raporu geçti.

### P3-T05b2 — Tus protokolü ve dosya yaşam döngüsü
- [x] Durum
- Bağımlılık: P3-T05b1
- Referans: §2.6, `06 §4`, `07 §4.5`
- İş: İçerik denetimi, tus akışı, özel erişim, doldurma yüklemesi, bulut adaptörleri ve temizlik.

### P3-T05b2a1 — Özel dosya türünü baytlardan saptama
- [x] Durum
- Bağımlılık: P3-T05b1
- Referans: §2.6, ADR 0337
- Dosyalar: `apps/server/src/services/files/sniff.ts`, `sniff.test.ts`
- Kabul kriterleri: JPEG, PNG, GIF, WebP, HEIC, PDF, ZIP, OOXML ve MP4 tanınır. `.jpg` uzantılı PDF, uyuşmayan MIME ve görsel alanında SVG reddedilir. Okumalar dosyanın boyutundan bağımsız olarak sınırlıdır.
- Doğrulama: 18 hedef tür testi, 1.738 genel test, mimari denetim ve SDK API raporu geçti.

### P3-T05b2a2 — Görsel metaverisini temizleme
- [x] Durum
- Bağımlılık: P3-T05b2a1
- Referans: §2.6, ADR 0338
- Dosyalar: `apps/server/src/services/files/exif-strip.ts`, `exif-strip.test.ts`
- Kabul kriterleri: GPS etiketli JPEG ve taramalar arasındaki metaveri temizlenir. PNG/WebP metaverisi çıkarılır. Sıkıştırılmış görüntü parçaları korunur. Kesik ve uzunluğu tutarsız kapsayıcı reddedilir.
- Doğrulama: 26 hedef tür ve metaveri testi, 1.746 genel test, mimari denetim ve SDK API raporu geçti.

### P3-T05b2b — Tus aktarımı ve dosya durumları
- [x] Durum
- Bağımlılık: P3-T05b2b1, P3-T05b2b2, P3-T05b2b3
- Referans: §2.6, `03 §6`, `07 §4.5`
- İş: Dolduran oturumuna bağlı oluşturma, HEAD, PATCH, iptal ve süre sonu. Tamamlanmada alan, içerik ve hook denetimi; yerel varsayılan depolama.

### P3-T05b2b1 — Tus başlıkları ve HTTP HEAD
- [x] Durum
- Bağımlılık: P3-T05b1
- Referans: §2.6, `07 §4.5`, ADR 0339
- Dosyalar: `apps/server/src/services/files/tus-protocol.ts`, HTTP rota adaptörü ve testleri
- Kabul kriterleri: Standart sürüm, içerik türü, konum, boyut ve metadata doğrulanır. HTTP `HEAD` metodu API belgesinde görünür ve yalnız uygun metoda yanıt verir.
- Doğrulama: 20 hedef başlık ve HTTP testi, 1.761 genel test, mimari denetim ve SDK API raporu geçti.

### P3-T05b2b2 — Oturuma bağlı aktarım kayıtları ve yazma
- [x] Durum
- Bağımlılık: P3-T05a, P3-T05b1, P3-T05b2b1
- Referans: §2.6, `03 §6`, `07 §4.5`, ADR 0340
- İş: Yayın alanına izin, oturum ve tenant kapsamı, kota, konum kilidi, gönderim süresi ve aktarım iptali.
- Doğrulama: 16 hedef PostgreSQL, taşıma, depolama ve migration testi, 1.761 genel test ve SDK API raporu geçti.

### P3-T05b2b3 — Tamamlama ve kurulumda kullanılabilirlik
- [x] Durum
- Bağımlılık: P3-T05b2a2, P3-T05b2b2
- Referans: §2.6, `06 §4`, ADR 0341
- Dosyalar: `apps/server/src/services/files/upload-finalize.ts`, aktarım rotaları, eklenti registry’si, migration ve kurulum paketi
- İş: Geçici nesneden kalıcı özel nesneye içerik denetimi ve `file.beforeAccept` ile geçiş. Yerel eklentiyi varsayılan kurulumda etkinleştirme ve kesintili 1 GiB kabul testi.
- Doğrulama: Tür reddi, metaverisiz özel nesne, kalıcı SHA-256 ve outbox doğrulandı. 1 GiB aktarım 512 MiB konumunda kesilip ağ üzerinden tamamlandı (`WRONGFORM_UPLOAD_1G_TEST=1`). 1.761 genel test, SDK API raporu ve izole Compose tarayıcı duman testi geçti.

### P3-T05b2c — Doldurma ekranında FileKit aktarımı
- [x] Durum
- Bağımlılık: P3-T05b2c1, P3-T05b2c2
- Referans: §2.6
- İş: Doğrudan yükleme, ilerleme, iptal, devam ve yapılandırılmış resim sıkıştırması.

### P3-T05b2c1 — FileKit tus taşıyıcısı
- [x] Durum
- Bağımlılık: P3-T05b2b1
- Referans: §2.6, ADR 0343
- Dosyalar: Yerel `FileKit` kaynak paketi, `apps/runtime/src/respondent-uploads.ts`, alan bağlamı, bağımlılık yaması ve kilidi
- Kabul kriterleri: Kaybolan PATCH yanıtından sonra sunucu ofsetiyle devam eder. Başka origin'e bearer gitmez. Oluşturma, ilerleme, iptal ve yeniden deneme doğrulanır.
- Doğrulama: FileKit 474 test ve ESM/CJS paket denetiminden geçti. WrongForm’da iki taşıyıcı entegrasyon testi, 1.763 genel test, SDK API raporu ve dondurulmuş kurulum geçti.

### P3-T05b2c2 — Doldurma alanında görsel ve dosya yükleme
- [x] Durum
- Bağımlılık: P3-T05b2c1, P3-T05b2c2a, P3-T05b2c2b, P3-T05b2c2c
- Referans: §2.6, `04 §4.1`
- İş: Klavye ve sürükle-bırak seçimi, FileKit ilerleme, yeniden deneme, iptal, özel dosya referansı ve yapılandırılmış görsel sıkıştırması.

### P3-T05b2c2a — Kaydedilmiş eki yeniden açılan taslaktan kaldırma
- [x] Durum
- Bağımlılık: P3-T05b2b3
- Referans: §2.6, `07 §4.5`, ADR 0344
- Kabul kriterleri: Yalnız aynı dolduran oturumu tamamlanan eki dosya kimliğiyle kaldırır. İstek yinelenebilir ve fiziksel nesne korunur.
- Doğrulama: Üç gerçek PostgreSQL aktarım ve sahiplik testi, 1.763 genel test ve SDK API raporu geçti.

### P3-T05b2c2b — Dosya alanında ilerleme, iptal ve yeniden deneme
- [x] Durum
- Bağımlılık: P3-T05b2c1, P3-T05b2c2a
- Referans: §2.6, `06 §6.2`, ADR 0345
- İş: Dosya ve görsel alanlarında yükleme ölçüsü ve klavye işlemleri. Başarılı ekleri koru ve kalan dosyaları önceki konumdan dene.
- Doğrulama: Dört hedef tarayıcı ve HTTP taşıma senaryosu, gerçek üretim yüklemesi, kaybolan yanıt sonrası devam, mobil Axe, 1.766 genel test ve SDK API raporu geçti.

### P3-T05b2c2b1 — Canlı dosya alanının mobil stili
- [x] Durum
- Bağımlılık: P3-T05b2c2b
- Referans: §2.3, ADR 0349
- İş: Tailwind üretim çıktısına dinamik alanların sınıflarını kat ve ilerleme kartını temalı tam satıra yerleştir.
- Doğrulama: Üretim mobil testinde önce genişlikte kırılan kart ölçüsü geçti. 1.766 genel test ve SDK API raporu geçti.

### P3-T05b2c2c — İmza ve çizim referanslarını özel depolamaya bağlama
- [x] Durum
- Bağımlılık: P3-T05b2c2c1, P3-T05b2c2c2
- Referans: §2.6, ADR 0347

### P3-T05b2c2c1 — Yakalanan PNG dosyalarını güvenle değiştirme
- [x] Durum
- Bağımlılık: P3-T05b2b3, P3-T05b2c2a
- Referans: §2.6, ADR 0347
- Kabul kriterleri: Tek PNG kotası, başka alan veya oturuma karşı sahiplik ve reddedilen yeni dosyada önceki kaydın korunması.
- Doğrulama: 17 hedef PostgreSQL ve tus başlık testi, 1.766 genel test ve SDK API raporu geçti.

### P3-T05b2c2c2 — İmza ve çizim arayüzünden dosyayı gönderme
- [x] Durum
- Bağımlılık: P3-T05b2c2b, P3-T05b2c2c1
- Referans: §2.6, `06 §6.2`, ADR 0347
- İş: Çizim veya imzayı yükle, değiştir ve kaldır. Hata, yeniden deneme ve mevcut yerel önizlemeyi koru.
- Doğrulama: İki Chromium kontrolü, gerçek 390 piksel imza ekle/değiştir/kaldır akışı, 1.767 genel test ve SDK API raporu geçti.

### P3-T05b2d — İmzalı erişim ve editörde özel dosya seçimi
- [x] Durum
- Bağımlılık: P3-T05b2d1, P3-T05b2d2, P3-T05b2d3
- Referans: §2.6
- İş: İndirme ve güvenli önizleme. Görsel ile çizim arka planı için yetkilendirilmiş dosya seçimi.

### P3-T05b2d1 — Beş dakikalık özel dosya imzası
- [x] Durum
- Bağımlılık: P3-T05b2b3
- Referans: §2.6, `07 §4.6`, ADR 0348
- Kabul kriterleri: Dosya, tenant, sunum biçimi ve süre ayrı ayrı imzada doğrulanır. Adres public kurulum kökeninden gelir.

### P3-T05b2d2 — İmzalı indirme ve sınırlı önizleme HTTP yüzeyi
- [x] Durum
- Bağımlılık: P3-T05b2d1
- Referans: §2.6, `07 §4.5–4.6`
- Kabul kriterleri: Yalnız geçerli oturumun kendi eki veya çalışma alanındaki gönderi eki için bağlantı üretilir. İmzalı uygulama adresi `GET` ve `HEAD` ile erişilir. Tek bayt aralığı `206`, geçersiz veya karşılanamayan bayt aralığı `416` üretir. İmzası geçerli olsa da karantinaya veya silindi durumuna geçen dosya `404` döner. Başlıklar private no-store, CSP sandbox, MIME ve güvenli UTF-8 dosya adını içerir.

### P3-T05b2d2a — SVG eklerini özel ikili indirme olarak sun

- [x] Durum
- Bağımlılık: P3-T05b2d2, P3-T05b2a1
- Referans: §2.6, `07 §4.5–4.6`, ADR 0337, ADR 0348, ADR 1633
- Dosyalar: özel dosya bağlantısı, indirme yanıtı ve PostgreSQL provası
- Kabul kriterleri: SVG türü veya SVG uzantısı taşıyan izinli ek, yeni bağlantılarda uygulamanın imzalı yolunu kullanır. `GET`, `HEAD` ve desteklenen bayt aralıkları `application/octet-stream`, ek olarak indirme ve mevcut koruyucu başlıkları kullanır. Dosyanın kaydedilmiş türü ve baytları korunur. İzinli raster önizleme ile normal depo yönlendirmeleri çalışmaya devam eder.
- Doğrulama: Düzeltme öncesi iki indirme senaryosu MIME beklentisinde başarısız oldu. Sonrasında 26 birim ve üç PostgreSQL testi geçti. Katılımcı ve yetkili yönetim bağlantıları SVG baytlarını özel uygulama indirmesiyle sundu. PNG önizlemesi yapılandırılan depo bağlantısını kullanmaya devam etti.

### P3-T05b2d3 — Form editöründe özel medya seçimi
- [x] Durum
- Bağımlılık: P3-T05b2d3a, P3-T05b2d3b, P3-T05b2d3c
- Referans: §2.6, `04 §7`, ADR 0350

### P3-T05b2d3a — Çalışma alanının özel görsel kütüphanesi
- [x] Durum
- Bağımlılık: P3-T05b2d2
- Referans: §2.6, `03 §6`, `04 §7`, `07 §4.4`, ADR 0350
- Kabul kriterleri: Yalnız yetkili formun çalışma alanı listelenir ve yüklenir. PNG, JPEG ve WebP türü, 8 MiB sınırı, onay kancası ve özel içerik kontrolü geçerlidir. Kimlik değiştirilerek başka çalışma alanının görseli imzalanamaz.
- Doğrulama: 34 hedef test, 1.770 genel test ve SDK API raporu geçti. Gerçek PostgreSQL ve HTTP akışı tür, limit, metaveri, çalışma alanı kapsamı ve URL önizlemesini kapsar.

### P3-T05b2d3b — Editörde dosya seçme ve önizleme
- [x] Durum
- Bağımlılık: P3-T05b2d3a
- Referans: `04 §7`, ADR 0350
- Kabul kriterleri: İçerik görseli ile çizim artalanı klavye ve dokunmayla seçilebilir, yüklenebilir, önizlenebilir ve taslaktan kaldırılabilir. Düzenleyici dosya özelliklerini sunucudan alır.
- Doğrulama: Dört gerçek tarayıcı senaryosu üretim ve Vite ortamında geçti. Klavye ile seçim, 390 piksel dokunma düzeni, taslağa kaydetme ve geri alma kapsanır.

### P3-T05b2d3c — Yayın sürümüne sabitlenmiş görseller
- [x] Durum
- Bağımlılık: P3-T05b2d3a
- Referans: `03 §6`, `04 §7`, `07 §4.5`, ADR 0350
- Kabul kriterleri: Taslak denetimi ve yayınlama yalnız çalışma alanının temiz görsellerine izin verir. Dolduran, sürümüne sabitlenmiş görseli geçerli oturumla önizler. Aynı formun daha yeni sürümü eski oturumun kapsamına girmez. Görsel çizim tuvalinde ve ortaya çıkan PNG’de yer alır.
- Doğrulama: PostgreSQL aynı formun ayrı sürümlerini, güncel karantina durumunu ve yayın kaydını sınadı. Üretim tarayıcısı yayımlanan içerik görselini açtı ve kaydedilen çizimin arka plan pikselini doğruladı.

### P3-T05b2e — Bulut depolama sürücüleri
- [x] Durum
- Bağımlılık: P3-T05b2e1, P3-T05b2e2, P3-T05b2e3, P3-T05b2e4
- Referans: §2.6, `06 §4`, ADR 0352

### P3-T05b2e1 — Nesne sürücüleri için geçici tus parçaları
- [x] Durum
- Bağımlılık: P3-T05b2b
- Referans: §2.6, ADR 0352
- Kabul kriterleri: Aynı ofset tekrar yazılır ve önceki geçici parça değiştirilir. Tam akış ve birden fazla parçayı kapsayan aralık doğru baytları verir. Eksik veya sırasız parça akışı durdurur. Temizlik yalnız aktarımın parça önekine dokunur.
- Doğrulama: 21 hedef test, 1.780 genel test ve SDK API raporu geçti. Akış kesildiğinde sağlayıcı okuması iptal edildi.

### P3-T05b2e2 — S3 özel nesne sürücüsü
- [x] Durum
- Bağımlılık: P3-T05b2e1
- Referans: §2.6, `02 §8`, ADR 0352, ADR 0353
- Dosyalar: `plugins/storage-s3/*`, SDK akış okuyucusu, çalışma alanı kilidi
- Kabul kriterleri: Özel bucket üzerinde akışlı yazım, bayt aralığı, boyut, sayfalı liste ve silme çalışır. Başarısız multipart yazım iptal edilir.
- Doğrulama: 7 hedef test, 1.787 genel test, SDK API raporu ve eklenti uygunluğu geçti. RustFS üzerinde 8.388.611 bayt multipart yazım, sınırı geçen aralık, yetkisiz indirmede 403 ve yarım aktarımın iptali doğrulandı.

### P3-T05b2e3 — Azure özel blob sürücüsü
- [x] Durum
- Bağımlılık: P3-T05b2e1
- Referans: §2.6, `02 §8`, ADR 0352, ADR 0354
- Dosyalar: `plugins/storage-azure/*`, çalışma alanı kilidi
- Kabul kriterleri: Özel container üzerinde blok akışı, doğrulanmış commit, bayt aralığı, boyut, sayfalı liste ve silme çalışır.
- Doğrulama: Dört hedef test, 1.791 genel test, SDK API raporu ve eklenti uygunluğu geçti. Azurite üzerinde 8.388.611 bayt blok aktarımı, sınırı geçen aralık, yetkisiz indirmede 403, iptal ve başarısız yazım sonrasında eski blob doğrulandı.

### P3-T05b2e4 — Bulut sürücülerini kurulumda seçme
- [x] Durum
- Bağımlılık: P3-T05b2e4a, P3-T05b2e4b
- Referans: §2.6, `06 §4`, ADR 0352, ADR 0355
- Kabul kriterleri: Kurulum seçilen sürücüyle korumalı tus aktarımı, devam ve tamamlama yapabilir. Yerel varsayılan kullanılabilir kalır. İmzalı indirme aynı yetki ve içerik durumunu doğrular.

### P3-T05b2e4a — Mevcut dosyayı kayıtlı sürücüden açma
- [x] Durum
- Bağımlılık: P3-T05b2e2, P3-T05b2e3
- Referans: §2.6, ADR 0355
- Dosyalar: `apps/server/src/services/files/*`, PostgreSQL aktarım ve erişim testleri
- Kabul kriterleri: Yeni aktarım varsayılan sürücüyü kullanır. Önceden başlatılmış aktarım, özel indirme, editör görselleri ve mevcut temizlik işleri dosyada kayıtlı sürücüyü kullanır. Bilinmeyen sürücülü nesneye erişim verilmez.
- Doğrulama: 9 gerçek PostgreSQL testi, 1.791 genel test ve SDK API raporu geçti. Varsayılan değişiminde kesik yükleme, yetkili aralık okuma, eski editör ve yayın görselleri, ayrıca temizlik özgün sürücü üzerinden doğrulandı.

### P3-T05b2e4b — Bulut depolarını kurulum yapılandırmasına bağlama
- [x] Durum
- Bağımlılık: P3-T05b2e4a
- Referans: §2.6, `phase-1 §2.2`, ADR 0355
- Dosyalar: kurulum doğrulama ve env yükleme, `apps/server/src/configured-server.ts`, `deploy/*`, çalışma alanı kilidi ve Compose testi
- Kabul kriterleri: Yerel kurulum varsayılan kalır. Açıkça yapılandırılan S3 ve Azure sürücüleri tus aktarımını tamamlar ve yetkili imzalı indirme çalışır. Eksik seçili yapılandırma sessizce başka sağlayıcıya geçmez.
- Doğrulama: RustFS ve Azurite ile iki gerçek HTTP ve PostgreSQL senaryosu geçti. Her iki sürücüde 8.388.611 bayt aktarım, eski ofsete 409, SHA-256, temizlik ve imzalı 206 sınandı. 12 yapılandırma testi, SDK API raporu ve ayrı Compose tarayıcı kurulumu geçti.

### P3-T05b2f — Geçici aktarım ve sahipsiz dosya temizliği
- [x] Durum
- Bağımlılık: P3-T05b2f1, P3-T05b2f2
- Referans: §2.6, ADR 0342
- İş: Geçici aktarım kopyası ve ayrı, varsayılan kapalı sahipsiz dosya işi.

### P3-T05b2f1 — Doğrulanmış yüklemenin geçici kopyası
- [x] Durum
- Bağımlılık: P3-T05b2b3
- Referans: §2.6, ADR 0342
- Kabul kriterleri: Yalnız kalıcı özel kopyası ve onaylı özeti bulunan aktarımın geçici nesnesi kaldırılır. Kesinti ve tekrar güvenli, kalıcı dosya erişilebilir kalır.
- Doğrulama: 17 hedef PostgreSQL, pgboss ve migration testi, 1.767 genel test ve SDK API raporu geçti.

### P3-T05b2f2 — Süresi dolmuş sahipsiz yüklemeler
- [x] Durum
- Bağımlılık: P3-T05b2b3, P3-T05b2f1
- Referans: §2.6, ADR 0342
- Kabul kriterleri: Kurulum açıkça etkinleştirdiğinde, hem oturum hem aktarım en az 24 saat önce dolmuş ve kalıcı sahipliği bulunmayan dosya nesneleri ve kayıtları temizlenir.
- Doğrulama: 34 hedef test, 1.770 genel test ve SDK API raporu geçti. PostgreSQL testi her iki süre eşiğini, kalıcı sahipliği, ertelenmiş yabancı anahtarı ve kapalı varsayılanı kapsar.

### P3-T06 — `antivirus-clamav`
- [x] Durum
- Bağımlılık: P3-T05, P3-T06a, P3-T06b, P3-T06c, P3-T06d
- Referans: §2.6
- Dosyalar: `plugins/antivirus-clamav/*`, `deploy/docker-compose.yml` (opsiyonel clamav servisi)
- İş: INSTREAM protokolü, `antivirus` registry'si, karantina akışı, `file.beforeAccept` entegrasyonu.
- Kabul kriterleri: EICAR test dosyası `rejected` olur ve submission'a olay düşer.

### P3-T06a — ClamAV akışı ve eklenti katkısı
- [x] Durum
- Bağımlılık: P3-T05
- Referans: §2.6, `06 §4`, ADR 0356
- Dosyalar: `plugins/antivirus-clamav/*`, SDK ve çekirdek bağlamı, `apps/server/src/services/files/clamav.ts`
- Kabul kriterleri: Bayt çerçeveleri, geri basınç, akış bitişi ve yanıt doğrulanır. Bozuk yanıt, kesinti ve zaman aşımında akış kapanır. Yalnız çekirdek ClamAV eklentisi bağlı tarama işlevini alır.
- Doğrulama: 15 hedef test, 1.803 genel test, SDK API raporu ve eklenti uygunluğu geçti. Gerçek TCP eşinde çerçeve, parçalı yanıt, erken `OK`, bozuk metin ve toplam zaman aşımı sınandı.

### P3-T06b — Karantina ve dosya tarama işi
- [x] Durum
- Bağımlılık: P3-T06a
- Referans: §2.6, `03 §6`, `06 §5–§7`, ADR 0357
- Dosyalar: `apps/server/src/services/files/*`, olay kataloğu, `0040_file_scan.sql`, PostgreSQL dosya testleri
- Kabul kriterleri: Yalnız oluşturulurken taramaya ayrılan dosya doğru depodan taranır. Başarısız taramada karantina korunur. Temiz veya zararlı sonuç ve olay aynı işlemde kaydedilir. Karantinadan çıkarma, dosyada tarama işareti gerektirir.
- Doğrulama: 11 gerçek dosya PostgreSQL testi, 10 migration ve oturum testi, tenant RLS denetimi ve 1.803 genel test geçti. Tarayıcı kesintisi, değişmiş bayt, tekrar deneme, özel erişim ve taramada reddedilen yeni imza sınandı.

### P3-T06c — Opsiyonel kurulum ve gerçek ClamAV doğrulaması
- [x] Durum
- Bağımlılık: P3-T06c1, P3-T06c2
- Referans: §2.6, `phase-1 §2.2`
- Kabul kriterleri: Yalıtılmış Compose profilinde temiz dosya açılır ve EICAR reddedilir. Tarayıcı yokken varsayılan yerel davranış korunur.

### P3-T06c1 — İmza ve çizim tarama geri bildirimi
- [x] Durum
- Bağımlılık: P3-T06b
- Referans: §2.6, `07 §4.5`, ADR 0358
- Dosyalar: tus durum başlıkları, `apps/runtime/src/respondent-uploads.ts`, SDK ve imza/çizim kontrolleri
- Kabul kriterleri: Yalnız tarama işareti olan yakalamada aynı kaynak sorgulanır. Kabulden önce eski değer korunur. Ret, iptal ve tekrar için diyalog ve taşıyıcı birlikte çalışır.
- Doğrulama: 7 taşıyıcı, 2 Chromium ve 11 PostgreSQL dosya testi, 1.808 genel test ve SDK API raporu geçti. Tarama bildirimi, önceki imza, aynı adresten yeniden deneme ve istemci iptali sınandı.

### P3-T06c2 — Özel kurulum profili ve gerçek daemon
- [x] Durum
- Bağımlılık: P3-T06c1
- Referans: §2.6, `phase-1 §2.2`, ADR 0359
- Dosyalar: sunucu ve kurulum yapılandırması, `deploy/*`, gerçek daemon PostgreSQL testi
- Kabul kriterleri: Opsiyonel Compose servisinde temiz içerik taranır ve EICAR reddedilir. Uygulama ağ kesintisinde dosyayı karantinada tutar.
- Doğrulama: Gerçek ClamAV 1.4.7 ve PostgreSQL iş kuyruğu bağlantı kesintisini, yeniden denemeyi, temiz indirmeyi ve EICAR reddini sınadı. 11 yapılandırma testi, 1.809 genel test, SDK API raporu ve varsayılan Compose tarayıcı kurulumu geçti.

### P3-T06d — Reddedilen ekin gönderi zaman çizelgesi
- [x] Durum
- Bağımlılık: P3-T06b, P3-T07
- Referans: §2.6, `03 §6`, ADR 0357
- Kabul kriterleri: Karantinadaki dosya gönderiye atanmışsa tarama reddi, dosya durumuyla birlikte gönderiye `file_rejected` olayı yazar.
- Doğrulama: 12 PostgreSQL yükleme testi ve genel doğrulama geçti. Tarama sürerken gönderiye atanan dosyanın güncel sahibi ve tek zaman çizelgesi olayı doğrulandı.

### P3-T07 — Submit hattı
- [x] Durum
- Bağımlılık: P3-T07a, P3-T07b, P3-T07c, P3-T07d, P3-T07e
- Referans: §2.5, `05 §9.6, §10`
- Dosyalar: `apps/server/src/services/submissions/submit.ts`, migration (submissions, form_submission_counters, submission_events)
- İş: §2.5'in 12 adımı, uzak validator'ları sunucuda yeniden çalıştırma, sayfa ulaşılabilirliğinin sunucuda yeniden hesaplanması, limitler (kilitlerle), confirmation değerlendirme, edit token.
- Kabul kriterleri: **Güvenlik testleri:** istemcinin gizli alana yazdığı değer saklanmaz; ulaşılamayan sayfanın alanı saklanmaz; başka oturumun dosya id'si reddedilir; `onePer: 'verifiedEmail'` eş zamanlı iki gönderimde birini reddeder. P95 < 300 ms (100 alan, dosyasız).

### P3-T07a — Yanıt ve olay kayıtları
- [x] Durum
- Bağımlılık: P3-T03, P3-T05
- Referans: §2.5, `03 §6`, ADR 0361
- Dosyalar: `0041_submissions.sql`, Drizzle şeması ve PostgreSQL testleri
- Kabul kriterleri: Yanıt yayın sürümüne bağlanır. Sıra numarası formda benzersizdir. Olaylar yanıtla aynı tenant kapsamındadır. Uygulama rolü başka tenant'ın kayıtlarını göremez.
- Doğrulama: 14 hedef PostgreSQL, Drizzle ve migration testi, 47 çekirdek tablonun RLS denetimi ve SDK API raporu geçti. Eşzamanlı dört yazma ardışık ve benzersiz numara aldı.

### P3-T07b — Sunucuda yanıt ayrıştırma ve doğrulama
- [x] Durum
- Bağımlılık: P3-T07b1, P3-T07b2, P3-T07b3
- Referans: §2.4, §2.5, `05 §9.6, §10`
- Kabul kriterleri: Sunucu görünür, etkin ve ulaşılabilir değerleri aynı yayın motoruyla çıkarır. Uzak validator ve kancalar yeniden uygulanır. Honeypot ve minimum süre sessizce ret verir.

### P3-T07b1 — Sabit yayın motoru ve doğrulanmış değer çıkarımı
- [x] Durum
- Bağımlılık: P3-T07a
- Referans: §2.5, `05 §9.6`, ADR 0362
- Dosyalar: sunucu gönderim motoru, yayımlanmış eklenti katkıları ve hedef testler
- Kabul kriterleri: Yalnız sabit, etkin katkılar yüklenir. Kilitli değerler ve sunucu saati kullanılır. Gizli, pasif ve ulaşılmayan değerler yanıt projeksiyonundan çıkar.

### P3-T07b2 — Uzak katkıların gönderimde yeniden çalışması
- [x] Durum
- Bağımlılık: P3-T07b2a, P3-T07b2b
- Referans: §2.5, `05 §10`, ADR 0329, ADR 0330, ADR 0363
- Kabul kriterleri: Yalnız etkin ve erişilebilir alanların güncel seçenek ve validator istekleri sunucuda çalışır. İstemci sonuç iddiaları yerine aynı engine durumu kullanılır.

### P3-T07b2a — Engine'den güncel katkı isteğini seçme
- [x] Durum
- Bağımlılık: P3-T07b1
- Referans: `05 §10, §11`, ADR 0363
- Dosyalar: `packages/engine/src/runtime/`, engine gönderim girişi ve sunucu motor bağlantısı
- Kabul kriterleri: Motor, güncel rotada dolu ve etkin alan için seçenek veya uzak doğrulama isteği üretir. Yanıt geldikçe rota yeniden hesaplanır. Gizli, pasif, boş ve atlanan alanlar dışarıda kalır.

### P3-T07b2b — Sabit eklenti katkılarını sunucuda çalıştırma
- [x] Durum
- Bağımlılık: P3-T07b2a
- Referans: `05 §10`, ADR 0328, ADR 0329, ADR 0363
- Kabul kriterleri: Seçenek kaynakları ve uzak kurallar mevcut yürütücüleri paylaşır. Zaman ve çağrı bütçesi korunur. Aynı uzak sonuç yalnız tek sunucu doğrulama denemesi içinde tekrar kullanılabilir. Bkz. [ADR 1272](../../adr/1272-scope-remote-validation-results-to-submission-attempt.md).

### P3-T07b3 — Gönderim doğrulama sınırı ve anti-abuse
- [x] Durum
- Bağımlılık: P3-T07b2
- Referans: §2.4, §2.5, `07 §4.5`, ADR 0365
- Kabul kriterleri: Boş veya yanlış cevaplar alan yolu olan hata üretir. İstek ve kancalar sınırlandırılır. Sessiz ret kalıcı yanıt oluşturmaz.

### P3-T07c — Atomik gönderim, limit ve dosya bağlama
- [x] Durum
- Bağımlılık: P3-T07c1, P3-T07c2
- Referans: §2.5, `03 §6`, ADR 0366
- Kabul kriterleri: Sıra, `onePer`, limit, dosya sahibi, kalıcı yanıt ve olay aynı işlemde güncellenir. Paralel aynı doğrulanmış e-posta sınırı korunur. Başka oturumun dosyası reddedilir. Dosyasız 100 alan ölçümü P95 < 300 ms. CI bu ölçümü diğer PostgreSQL senaryolarından ayrı, tek işçiyle çalıştırır.

### P3-T07c1 — Kalıcı yanıt, dosyalar ve zaman çizelgesi
- [x] Durum
- Bağımlılık: P3-T07b
- Referans: §2.5, `03 §6`, `06 §5.2, §7`, ADR 0366
- Kabul kriterleri: Form düzeyinde ortak sıra ve limit kilidi kullanılır. Dosya alan yolu, sahip, tür ve boyut işlem içinde denetlenir. Kanca vetosu veya kalıcı kayıt hatasında sayaç, bağlantı, dosya sahibi, yanıt ve olay geri alınır.

### P3-T07c2 — Gönderim HTTP yolu, makbuz ve tekrar
- [x] Durum
- Bağımlılık: P3-T07c2a, P3-T07c2b
- Referans: §2.4, §2.5, `07 §4.5`, ADR 0365, ADR 0367
- Kabul kriterleri: Gönderim API'si oturumu yeniden doğrular, süre koruması ve limitleri uygular. Asıl ve tekrarlanan istek aynı onay makbuzunu alır. Dosyasız 100 alan P95 < 300 ms.

### P3-T07c2a — Kaydedilen yanıtın onayını hesaplama
- [x] Durum
- Bağımlılık: P3-T07c1
- Referans: §2.5, `04 §4`, `05 §3`, ADR 0367
- Kabul kriterleri: Onay kuralları yalnız kanonik cevap ve kaydedilen yanıt bağlamında değerlendirilir. Eski asenkron sonuç uygulanmaz. Geçersiz yönlendirmede metin onayı gösterilir.

### P3-T07c2b — Gönderim API'si ve güvenli tekrar
- [x] Durum
- Bağımlılık: P3-T07c2a, P3-T04b1
- Referans: §2.4, §2.5, `07 §4.5`, ADR 0365, ADR 0368
- Kabul kriterleri: Gönderim yolu gerçek oturum ve veritabanıyla çalışır. İstenen makbuz aynı anahtarla tekrar okunabilir. Sessiz ret veri yazmaz. Dosyasız 100 alan P95 < 300 ms.
- Doğrulama: Gerçek PostgreSQL üzerinde eşzamanlı makbuz, kapanan link, oturum değişimi ve hız sınırı geçti. 12 örnekte dosyasız 100 alan P95 yaklaşık 62 ms.

### P3-T07d — Formu gönderme ve onay ekranı
- [x] Durum
- Bağımlılık: P3-T07d1, P3-T07d2
- Referans: §2.3, §2.5, `07 §4.5`
- Kabul kriterleri: Tek sayfa ve sihirbaz formu gönderilir. Sunucu alan hataları sürülen kontrole bağlanır. Onay veya güvenli yönlendirme uygulanır.

### P3-T07d1 — Dolduran SDK'sında gönderim ve alan hatası
- [x] Durum
- Bağımlılık: P3-T07c
- Referans: §2.5, `07 §4.5`, ADR 0368
- Dosyalar: `packages/sdk-js/src/`
- Kabul kriterleri: SDK doğru bearer, JSON ve idempotency başlığıyla gönderir. Onay biçimi doğrulanır. HTTP hata kodu, istek kimliği ve alan yolu korunur.

### P3-T07d2 — Erişilebilir doldurma sonu ve onay görünümü
- [x] Durum
- Bağımlılık: P3-T07d1
- Referans: §2.3, §2.5, `00 §6`, ADR 0367, ADR 0369
- Dosyalar: `apps/runtime/src/`, renderer alan hatası yüzeyi, üretim tarayıcı testi
- Kabul kriterleri: Tek sayfa ve sihirbaz formu klavyeyle gönderilir. Hatanın ilgili kontrolünde düzenleme devam eder. Başarılı onay ve bağlantı tekrarında sıra tekrar oluşmaz. Mobil ve masaüstü tarayıcı kontrolü geçer.
- Doğrulama: Üretim Chromium testlerinde 390 ve 1440 pikselde alan odağı, kaybolan makbuzun tekrarı ve onay ekranı geçti. Axe ihlali bulunmadı. 12 PostgreSQL ve tarayıcı testi ile 1.836 genel test geçti.

### P3-T07e — Kaydedilen yanıtın taslağı
- [x] Durum
- Bağımlılık: P3-T07c
- Referans: §2.5, ADR 0360
- Kabul kriterleri: Onaylanan kapsamda yalnız başarılı yanıtın oturum taslağı aynı işlemde kaldırılır. Başarısız gönderimin taslağı erişilebilir kalır.

### P3-T08 — Gelen kutusu
- [x] Durum
- Bağımlılık: P3-T08a, P3-T08b, P3-T08c, P3-T08d, P3-T08e
- Referans: §2.7, `07 §4.6`
- Kabul kriterleri: Formun çalışma alanında yanıt listesi, filtre, detay ve toplu eylemler çalışır. İzinler ve filtre alanları tenant ve yayın şemasıyla sınırlanır. 1M gönderide filtreli liste P95 < 500 ms.
- İsteğe bağlı PostgreSQL provası, yanıt yükleme ve istatistik hazırlama süresini istek gecikmesinden ayrı ölçer. [ADR 1293](../../adr/1293-time-million-response-fixture-separately.md)
- PostgreSQL 19 yerel provasında hazırlık 119 saniye sürdü. İlk sayfa ve devam sayfasının 20'şer ölçümünde P95 sırasıyla 28,12 ms ve 27,38 ms oldu.

### P3-T08a — Paylaşılan filtre ve kolon şeması
- [x] Durum
- Bağımlılık: P3-T07
- Referans: §2.7, ADR 0370
- Dosyalar: `packages/schema/src/query.ts`, `packages/builder-core/src/query.ts` ve testleri
- Kabul kriterleri: Mantık ve operatör zarfları kesin doğrulanır. Veri yolları, kapsama derinliği, terim sayısı ve operatör değeri sınırlandırılır.
- Doğrulama: VLD testleri operatör şekillerini, giriş bütçesini ve referanslı JSON Schema çıktısını kapsar.

### P3-T08b — Yayına bağlı SQL filtresi
- [x] Durum
- Bağımlılık: P3-T08a
- Referans: §2.7, ADR 0370, ADR 0371
- Dosyalar: `apps/server/src/services/submissions/{query-compiler,query-fields}.ts` ve testleri
- Kabul kriterleri: Şema dışında alan, tipe aykırı operatör ve sütun adı reddedilir. Kullanıcı değerleri ve JSON anahtarları parametrelenir. Arama kaçışları ve 2 sn sorgu bütçesi doğrulanır.
- Doğrulama: 12 derleyici testi ve gerçek PostgreSQL üzerinde 10 karşılaştırma geçti. Eski JSON, kararlı sıralama ve işlem içi 2 saniyelik bütçe sınandı.

### P3-T08c — Yanıt listesi ve yayın sürümü ayrıntısı
- [x] Durum
- Bağımlılık: P3-T08c1, P3-T08c2, P3-T08c3
- Referans: §2.7, `07 §4.6`
- Kabul kriterleri: Yetkili çalışma alanında sayfalama, özet, sabit yayın, zaman çizelgesi ve özel dosya durumu dönülür. 1M kayıt ölçümü hedefi karşılar.

### P3-T08c1 — Yanıt listesinin HTTP ucu
- [x] Durum
- Bağımlılık: P3-T08b
- Referans: §2.7, `07 §4.6`, ADR 0372
- Dosyalar: `apps/server/src/api/schemas/submissions.ts`, `apps/server/src/services/submissions/{list,query-compiler,query-fields}.ts`, yapılandırılmış sunucu ve PostgreSQL testleri
- Kabul kriterleri: Yetkili çalışma alanı, geçerli filtre, seçimli kolon önizlemesi ve kararlı sayfalama gerçek HTTP ve PostgreSQL ile doğrulanır.
- Doğrulama: Gerçek PostgreSQL ve HTTP testleri tenant ve çalışma alanı kapsamını, bütçeli hücreleri, varsayılan ve özel sıralama imleçlerini doğruladı.

### P3-T08c2 — Gönderildiği yayına bağlı yanıt ayrıntısı
- [x] Durum
- Bağımlılık: P3-T08c1
- Referans: §2.7, `07 §4.6`, `03 §6`, ADR 0373
- Dosyalar: `apps/server/src/api/schemas/submissions.ts`, `apps/server/src/services/submissions/{detail,submission-record,list}.ts`, yapılandırılmış sunucu ve PostgreSQL testleri
- Kabul kriterleri: Yanıt değerleri, gönderildiği yayın ve ek durumları gösterilir. Zaman çizelgesi ayrı sayfalarla ilerler. İzin yanlış çalışma alanına erişimi engeller.
- Doğrulama: Gerçek PostgreSQL üzerinde önceki yayın, dosya sahipliği, reddedilen ek, olay imleci ve erişim kapsamı doğrulandı.

### P3-T08c3 — Bir milyon yanıtla gelen kutusu performansı
- [x] Durum
- Bağımlılık: P3-T08c1
- Referans: §2.7, `03 §11`, ADR 0374
- Dosyalar: çekirdek migration, indeks kapsamı ve milyon yanıtla gerçek PostgreSQL testi
- Kabul kriterleri: İndeksli filtre ve kararlı sıralı sayfalama bir milyon yanıtla P95 < 500 ms çalışır.
- Doğrulama: Bir milyon PostgreSQL yanıtında ilk sayfa P95 24,00 ms, devam sayfası P95 24,96 ms. Sorgu planı birleşik durum indeksini kullandı.

### P3-T08d — Kayıtlı görünümler ve toplu işlemler
- [x] Durum
- Bağımlılık: P3-T08d1, P3-T08d2, P3-T08d3, P3-T08d4
- Referans: §2.7, `07 §4.6`
- Kabul kriterleri: Kişisel ve paylaşılan görünümler, durum, etiket, atama ve eklenti eylemleri izin kapsamıyla çalışır.

### P3-T08d1 — Kişisel ve paylaşılan görünümü oluştur, düzenle ve uygula
- [x] Durum
- Bağımlılık: P3-T08c
- Referans: §2.7, `03 §6`, `07 §4.6`, ADR 0376
- Dosyalar: çekirdek migration, `apps/server/src/services/submissions/{list,saved-views,query-catalog}.ts`, görünüm şemaları, PostgreSQL testleri
- Kabul kriterleri: Yalnız sahibi kişisel görünümü okur. Paylaşılan görünümde çalışma alanı okuma ve düzenleme sınırları uygulanır. İmleç, kayıtlı sorgu ve geçerli yayınla bağlanır. Revizyon çakışması önceki güncellemeyi korur.
- Doğrulama: PostgreSQL testinde kişisel kapsam, ortak görünüm yetkisi, idempotency, güncel revizyon ve sorguya bağlı imleç doğrulandı.

### P3-T08d2 — Durum, etiket ve atama işlemleri
- [x] Durum
- Bağımlılık: P3-T08c
- Referans: §2.7, `03 §6`, `07 §4.6`, ADR 0377
- Dosyalar: `apps/server/src/services/submissions/bulk.ts`, olay kataloğu, çekirdek migration, PostgreSQL testleri
- Kabul kriterleri: Seçilen gönderilerin geçerli durumu, etiketi ve ataması tenant ve çalışma alanı yetkileriyle aynı işlemde değiştirilir. Zaman çizelgesi yazılır.
- Doğrulama: Gerçek PostgreSQL üzerinde kapsam dışı seçim, geçersiz durum, tekrar, etiket bütçesi, yetkili atama ve işlemin geri alınması doğrulandı.

### P3-T08d3 — Gelen kutusu eklenti eylemleri
- [x] Durum
- Bağımlılık: P3-T08d2
- Referans: §2.7, `07 §4.6`, `06 §8`, ADR 0379
- Dosyalar: eklenti bağlamı, registry, `apps/server/src/services/submissions/inbox-actions.ts` ve testleri
- Kabul kriterleri: Eklenti eylemleri SDK registry’sinden, beyan edilen kapsam ve izinle çalışır.
- Doğrulama: Bağlam, parametre ve eklenti kapatma testleri ile gerçek PostgreSQL üzerinde çalışma alanı kapsamı, tekli seçim ve izinler geçti.

### P3-T08d4 — Görünüm ve yanıt silme davranışı
- [x] Durum
- Bağımlılık: P3-T08d1, P3-T08d2
- Referans: §2.7, `07 §4.6`, ADR 0378
- Kabul kriterleri: Açıkça seçilen kayıt için onaylanmış silme davranışı ve denetim izi doğrulanır.
- Doğrulama: Gerçek PostgreSQL üzerinde sahiplik, çalışma alanı, eski revizyon, eşzamanlı istek, denetim ve hata halinde geri alma sınandı. Gizli yanıt etkin listede görünmedi ve yeni dosya bağlantısı alamadı.

### P3-T08e — Gelen kutusu arayüzü ve yeni yanıt bildirimi
- [x] Durum
- Bağımlılık: P3-T08e1a, P3-T08e1b, P3-T08e2
- Referans: §2.7, `00 §6`
- Kabul kriterleri: Sanal tablo, filtre oluşturucu, kolon ve görünüm seçimi, detay çekmecesi ile yeni yanıt bildirimi mobil ve masaüstü tarayıcıda çalışır.

### P3-T08e1a — Gelen kutusu okuma sözleşmesi ve SDK
- [x] Durum
- Bağımlılık: P3-T08c2
- Referans: §2.7, `07 §4.6`, ADR 0375
- Dosyalar: `packages/schema/src/inbox.ts`, `packages/sdk-js/src/index.ts`, sunucu liste sözleşmesi ve testleri
- Kabul kriterleri: SDK form yanıtlarını, geçmiş sayfasını ve imzalı ek bağlantısını tenant kapsamıyla okur. Liste ve ayrıntı sunucu ile aynı şemaları kullanır.
- Doğrulama: SDK ve PostgreSQL testleri ortak yanıt biçimini, tenant başlığını ve imzalı dosya okumasını kapsar.

### P3-T08e1b — Yanıt tablosu ve detay çekmecesi
- [x] Durum
- Bağımlılık: P3-T08e1a
- Referans: §2.7, `00 §6`, ADR 0375
- Dosyalar: `apps/admin/src/pages/inbox/*`, form gezinmesi, dil dosyaları ve tarayıcı doğrulaması
- Kabul kriterleri: Formdan Yanıtlar sayfasına gidilir. Liste, yanıt değerleri, ekler ve geçmiş mobil ve masaüstünde klavyeyle okunabilir.
- Doğrulama: Canlı önizleme 1440 ve 390 pikselde filtre, kolon, geçmiş ve klavye odağını geçti. Liste ve çekmecede Axe ihlali bulunmadı.

### P3-T08e2 — Filtre oluşturucu, görünümler ve toplu eylemler
- [x] Durum
- Bağımlılık: P3-T08e2a, P3-T08e2b, P3-T08e2c
- Referans: §2.7, `00 §6`
- Kabul kriterleri: Alan tipine uygun filtreler, kayıtlı görünümler, seçili yanıt eylemleri ve canlı yeni yanıt bildirimi aynı ekrandan çalışır.

### P3-T08e2a — Filtre oluşturucu ve kayıtlı görünüm denetimleri
- [x] Durum
- Bağımlılık: P3-T08e1b, P3-T08d1
- Referans: §2.7, `07 §4.6`, ADR 0380
- Kabul kriterleri: Alan tipine uygun filtreler oluşturulur ve kişisel ya da paylaşılan görünüme kaydedilir. Revizyon çakışması görünür.
- Doğrulama: Canlı önizlemede filtre ve paylaşılan görünümü yeniden açma 1440 ve 390 pikselde çalışır. Filtre diyaloğunda Axe ihlali bulunmadı.

### P3-T08e2b — Seçili yanıtlar için yerleşik işlemler
- [x] Durum
- Bağımlılık: P3-T08e2a, P3-T08d2
- Referans: §2.7, `07 §4.6`, ADR 0377 ve 0382
- Kabul kriterleri: Geçerli sayfada yanıtlar seçilir. Durum, etiket ve atama yetkili kullanıcı için toplu olarak değişir. Atanabilir etkin üyeler ada göre bulunur. Filtre ve sayfa değiştiğinde seçim sıfırlanır.
- Doğrulama: PostgreSQL atama kapsamını ve atomik güncellemeyi, Chromium arama ve hata sonrası tekrar denemeyi doğruladı. 1440 ve 390 pikselde seçim, etiket değişimi ve klavye odağı sınandı. Toplu işlem diyaloğunda Axe ihlali bulunmadı.

### P3-T08e2c — Eklenti eylemleri, kaldırma ve yeni yanıt bildirimi
- [x] Durum
- Bağımlılık: P3-T08e2c1, P3-T08e2c2, P3-T08e2c3
- Referans: §2.7, `00 §6`
- Kabul kriterleri: Eklenti ve onaylanmış kaldırma işlemleri kullanılabilir. Yeni yanıtlar kullanıcı konumunu bozmadan bildirilebilir.

### P3-T08e2c1 — Canlı yeni yanıt bildirimi
- [x] Durum
- Bağımlılık: P3-T08e2b, P3-T07
- Referans: §2.7, `07 §4.6`, ADR 0383
- Kabul kriterleri: Başarılı gönderim açık gelen kutusunda sayacı günceller. Filtre, seçim ve sayfa kullanıcı yenileyene kadar korunur. Yeniden bağlanınca kaçırılan gönderimler sayılır. Çalışma alanı yetkisi güncel olarak denetlenir.
- Doğrulama: İki API sürecinde gönderim, yeniden bağlanma ve yetki iptali PostgreSQL ile sınandı. 1440 ve 390 piksel canlı önizlemede aynı yeni yanıt bildirildi. Liste konumu korundu ve Axe ihlali bulunmadı. 1 milyon yanıtla P95 ilk sayfa 31,28 ms, devam sayfası 30,75 ms.

### P3-T08e2c2 — Eklenti eylemlerinin denetimleri
- [x] Durum
- Bağımlılık: P3-T08e2b, P3-T08d3
- Referans: §2.7, `06 §7`, `07 §4.6`, ADR 0384
- Kabul kriterleri: Tekil ve toplu eylemler kapsamlarına uygun gösterilir, parametre ve sonuç denetimleri klavye ile çalışır.
- Doğrulama: PostgreSQL eylem izinlerini ve kapsamını, Chromium yapılandırılmış alanları, JSON girdisini ve odak dönüşünü sınadı. 390 ve 1440 piksel önizlemede örnek eklenti yanıtlarıyla iki eylem de çalıştı. Axe ihlali bulunmadı.

### P3-T08e2c3 — Onaylı kaldırma denetimleri
- [x] Durum
- Bağımlılık: P3-T08e2b, P3-T08d4
- Referans: §2.7, ADR 0378
- Kabul kriterleri: Yalnız yetkili kullanıcı seçtiği görünümü veya yanıtı açık onayla kaldırabilir.
- Doğrulama: Chromium izin, iptal, odak ve eski revizyonu kapsadı. Ayrı Docker kurulumunda 390 ve 1440 pikselde görünüm silindi, yanıt gizlendi ve denetim izi okundu. İki onay penceresinde Axe ihlali bulunmadı. `pnpm verify --maxWorkers=2` ile 2085 test geçti.

### P3-T09 — Admin düzenlemesi, düzeltme isteği, respondent düzenleme
- [x] Durum
- Bağımlılık: P3-T08, P3-T09a1, P3-T09a1b, P3-T09a2a, P3-T09a2b, P3-T09a2c, P3-T09a2d, P3-T09d, P3-T09b1, P3-T09b2, P3-T09c
- Referans: §2.8
- Dosyalar: `apps/server/src/services/submissions/{edit,request-changes}.ts`, `apps/runtime/src/edit-mode.tsx`
- İş: düzenleme uçları, değişiklik olayları, düzeltme isteği akışı ve e-postası, `/e/:token` runtime modu, düzenleme penceresi.
- Kabul kriterleri: Düzeltme isteğinde sadece istenen alanlar düzenlenebilir; değişiklik geçmişi doğru.

### P3-T09a1 — Tekil yanıt metadata düzenlemesi ve revizyonu
- [x] Durum
- Bağımlılık: P3-T08c2, P3-T08d2
- Referans: §2.8, `07 §4.6`, ADR 0448
- Dosyalar: yanıt ayrıntısı, tekil güncelleme, toplu işlemin ortak kuralları, JS SDK ve PostgreSQL senaryosu
- Kabul kriterleri: Güncel revizyonla durum, atanan kişi ve etiketler tek işlemde düzenlenir. Eski revizyon ve başka çalışma alanının yanıtı reddedilir. Zaman çizelgesi değişen ayarları mevcut olay biçimleriyle gösterir.
- Doğrulama: Gerçek PostgreSQL tek istekte üç değişikliği ve olaylarını, aynı revizyonla yarışan iki istekten birinin reddedilmesini ve çalışma alanı kapsamını doğruladı. Yanıt değerleri ve toplu eylemler senaryoda korundu. 32 hedefli test geçti, isteğe bağlı bir ölçek testi atlandı. `pnpm verify --maxWorkers=2` 2046 başarılı, 228 isteğe bağlı test atlandı.

### P3-T09a1b — Yanıt ayrıntısından metadata düzenlemesi
- [x] Durum
- Bağımlılık: P3-T09a1, P3-T08e1b
- Referans: §2.8, `07 §4.6`, ADR 0449
- Dosyalar: gelen kutusu çekmecesi, atama araması, çeviriler ve tarayıcı senaryosu
- Kabul kriterleri: Düzenleme izni olan kişi güncel durum, atama ve etiketleri açık ayrıntıdan kaydeder. Eski revizyon hatasında tekrar yükleyebilir. Liste ve zaman çizelgesi güncellenir.
- Doğrulama: Dört Chromium senaryosu geçti. Canlı 390 piksel Türkçe önizlemede ayrı demo yanıtının durum, atama ve etiketleri değişti, üç geçmiş olayı göründü ve yanıt değerleri korundu. Axe ihlali, yatay taşma ve tarayıcı hatası görülmedi. `pnpm verify --maxWorkers=2` 2047 başarılı, 228 isteğe bağlı test atlandı.

### P3-T09a2a — Yanıt için kalıcı revizyon
- [x] Durum
- Bağımlılık: P3-T09a1
- Referans: §2.8, `03 §6`, `07 §4.6`, ADR 0451
- Dosyalar: çekirdek migration, eş Drizzle şeması, ayrıntı ve metadata HTTP uçları ve gerçek PostgreSQL testi
- Kabul kriterleri: Zaman bilgisi değişmese de yeni değer yazımı revizyonu ilerletir. Eski revizyonla metadata yazımı reddedilir. Önceki yanıtlar okunur ve no-op işlem yeni revizyon oluşturmaz.
- Doğrulama: PostgreSQL eski zaman bilgisiyle güncellenen değerin yeni ETag ürettiğini ve eski revizyonun reddedildiğini doğruladı. Migration, Drizzle eşliği, 58 tablonun kuruluş izolasyonu ve 14 hedefli test geçti. `pnpm verify --maxWorkers=2` 2047 başarılı, 228 isteğe bağlı test atlandı.

### P3-T09a2b — Yönetim yanıt düzenleme API'si
- [x] Durum
- Bağımlılık: P3-T09a2a, P3-T07c2b
- Referans: §2.8, `07 §4.6`, `06 §6`, ADR 0453
- Dosyalar: yanıt değerleri ve geçmiş, gönderim motoru, HTTP, JS SDK, migration ve PostgreSQL senaryosu
- Kabul kriterleri: Yönetim istemcisi gönderildiği yayınla değerleri doğrular ve geçerli revizyonla kaydeder. Hassas değişiklikler maskelenir. Gizli ve pasif alanlar, eski revizyon ve dosya referansı sınanır.
- Doğrulama: 39 hedefli SDK, motor ve PostgreSQL testi geçti. PostgreSQL özgün yayın ve kilidi, doğrulama hatasında tek işlemin korunmasını ve maskeli geçmişi gösterdi. 58 tabloyla izolasyon testi geçti. Canlı demoda geçersiz ilçe reddedildi, geçerli adres düzeltmesi göründü ve eski revizyon yeniden kullanılamadı. `pnpm verify --maxWorkers=2` yeşil.

### P3-T09a2c — Çekmecede yayın alanlarını düzenle
- [x] Durum
- Bağımlılık: P3-T09a2b, P3-T09a1b
- Referans: §2.8, `07 §4.6`, ADR 0454
- Dosyalar: düzenleme bağlamı HTTP ucu, JS SDK, yönetim çekmecesi, renderer ve tarayıcı senaryosu
- Kabul kriterleri: Yönetim kullanıcısı özgün yayın alanlarını aynı renderer ile düzenler. Kilitli ve ek alanları korunur. Başarılı kayıt yanıtı yeniler ve alan hatası ilgili denetimde görünür.
- Doğrulama: Altı Chromium testi alan yüklemeyi, kilitleri, alan hatasında odağı ve kaydetmeyi doğruladı. Gerçek PostgreSQL testi düzenleme bağlamında özgün yayını ve revizyonu doğruladı. Canlı Türkçe demoda 390 piksel genişlikte adres değişikliği yanıt ve geçmişte görüldü. Axe ihlali ve yatay taşma görülmedi. `pnpm verify --maxWorkers=2` ile 2054 test geçti, 229 isteğe bağlı test atlandı.

### P3-T09a2d — Düzenleme sırasında dinamik seçenekler
- [x] Durum
- Bağımlılık: P3-T09a2c, P3-T16d3
- Referans: §2.8, §2.15, `07 §4.6`, ADR 0455
- Dosyalar: seçenek projeksiyonu, yanıt düzenleme ucu, JS SDK, çekmece, ortak renderer ve testler
- Kabul kriterleri: Dinamik seçenek alanı, yanıtın özgün yayını ve güncel yetkisiyle aranabilir. Seçim ve kayıt aynı veri bağlamıyla doğrulanır. Eski revizyon ve etkin olmayan alan reddedilir. Hareketli sonuçlar önceki aramaları geçersiz kılar.
- Doğrulama: Beş gerçek PostgreSQL testi özgün yayındaki kaynakları, izin, revizyon ve kaydetmeyi doğruladı. Yedi Chromium testi geçti. 390 piksel canlı Türkçe demoda mevcut Ankara seçimi aramada korundu, İstanbul kaydedildi ve geçmiş yenilendi. Axe ihlali ve yatay taşma görülmedi. `pnpm verify --maxWorkers=2` ile 2057 test geçti, 230 isteğe bağlı test atlandı.

### P3-T09b1 — Gönderim sonrası düzenleme kanıtı ve API
- [x] Durum
- Bağımlılık: P3-T09a2b, P3-T09a2c
- Referans: §2.8, `07 §4.5`, ADR 0457
- Dosyalar: katılımcı düzenleme uçları, özgün yayın bağlamı, JS SDK ve PostgreSQL senaryosu
- Kabul kriterleri: Alındı ile verilen kanıt, yalnız kendi yanıtı ve tanımlı süre içinde çalışır. Kayıt güncel revizyonu ve özgün yayını kullanır. Kilitli değerleri ve ekleri korur. Yanıt geçmişinde dolduran aktörü görünür.
- Doğrulama: Gerçek PostgreSQL kanıt süresini, özgün yayını, kilidi, revizyon yarışını ve maskeli geçmişi sınadı. 30 SDK testi geçti. Paketlenmiş yerel API, normal gönderimde verilen kanıtla oturumsuz düzeltme kabul etti ve eski revizyonu reddetti. `pnpm verify --maxWorkers=2` ile 2062 test geçti.

### P3-T09b2 — Alındı bağlantısı ve düzenleme sayfası
- [x] Durum
- Bağımlılık: P3-T09b2a, P3-T09b2b
- Referans: §2.8, `07 §4.5`, ADR 0458
- Kabul kriterleri: Düzenleme bağlantısı açık ve süresi geçmemiş alındıdan erişilir. Yayımlanmış düzenleme sayfası dinamik seçenek ve uzak doğrulama gereken alanları da sunar.

### P3-T09b2a — Dolduranın süreli düzenleme ekranı
- [x] Durum
- Bağımlılık: P3-T09b1
- Referans: §2.8, `07 §3, §4.5`, ADR 0458
- Dosyalar: runtime HTML, alındı, düzenleme ekranı, renderer ve tarayıcı senaryosu
- Kabul kriterleri: Alındı açıkça etkin bağlantıyı gösterir. Telefon ekranında özgün alan değiştirilebilir. Eski revizyon ve kaydetme hatalarında ilgili durum gösterilir. Kilitli, ek ve canlı kaynak alanları korunur. Doğrulanmış özel alan adı kendi yanıtı için aynı akışı sunar.
- Doğrulama: Üç Chromium testi ve iki gerçek PostgreSQL senaryosu geçti. Doğrulanmış alan adında alındı bağlantısı, bağlam ve kayıt çalıştı, başka kuruluşun alan adı reddedildi. Canlı 390 piksel demoda aynı bağlantıdan iki düzenleme, hata odağı ve geçmiş doğrulandı. Yatay taşma ve Axe ihlali görülmedi. `pnpm verify --maxWorkers=2` ile 2063 test geçti.

### P3-T09b2b — Dolduran düzenlemesinde canlı alan katkıları
- [x] Durum
- Bağımlılık: P3-T09b2b1, P3-T09b2b2
- Referans: §2.8, §2.15, ADR 0459
- Kabul kriterleri: Dinamik seçenek ve uzak doğrulama yalnız özgün yayın ve süreli düzenleme kanıtıyla çalışır. İptal edilen eski sonuç uygulanmaz. Kaydetme güncel değerleri yeniden doğrular.

### P3-T09b2b1 — Dolduran düzenlemesinde dinamik seçenekler
- [x] Durum
- Bağımlılık: P3-T09b2a, P3-T09a2d
- Referans: §2.8, §2.15, `07 §4.5`, ADR 0459
- Dosyalar: ortak seçenek çözümleyici, süreli seçenek ucu, JS SDK, runtime ve entegrasyon senaryoları
- Kabul kriterleri: Yayımlanmış seçenek, düzenleme bağlantısından güncel revizyonla aranır, seçilir ve kaydedilir. Eski sonuç uygulamayı değiştirmez. Başka kuruluşun alan adı, geçersiz kanıt ve eski revizyon reddedilir.
- Doğrulama: Beş PostgreSQL testi veri setini, eklenti kaynağını ve özel alan adı sınırını doğruladı. 390 piksel canlı demoda Ankara arama sırasında seçili kaldı. İstanbul kaydedildi, yenilemede geri yüklendi ve dolduran aktörü geçmişe yazıldı. Axe ihlali ve yatay taşma görülmedi. `pnpm verify --maxWorkers=2` 2063 başarılı, 231 isteğe bağlı test atlandı.

### P3-T09b2b2 — Dolduran düzenlemesinde uzak doğrulama
- [x] Durum
- Bağımlılık: P3-T09b2b1, P3-T03
- Referans: §2.8, §2.15, `07 §4.5`, ADR 0330, ADR 0459
- Dosyalar: süreli doğrulama ucu, düzenleme bağlamı, JS SDK, runtime ve entegrasyon senaryoları
- Kabul kriterleri: Uzak doğrulama güncel alan değerini yayımlanmış kuralla sınar. Eski sonuç uygulanmaz ve kaydetme sırasında doğrulama tekrarlanır.
- Doğrulama: Beş PostgreSQL senaryosu özgün yayını, özel alan adı sınırını, istemci parametrelerinin reddini ve kayıtta yeni kontrolü doğruladı. Gerçek 390 piksel tarayıcı çok adımlı yayına ait hatayı gösterdi ve düzeltilen yanıtı kaydetti. Chromium geciken isteğin iptalini ve yeniden denemeyi sınadı. Çalışan Docker önizlemesinde seçenekli yanıt tekrar düzenlendi ve yatay taşma ile Axe ihlali görülmedi. `pnpm verify --maxWorkers=2` 2066 başarılı, 231 isteğe bağlı test atlandı.

### P3-T09c — Düzeltme isteği ve kapsamlı katılımcı düzenlemesi
- [x] Durum
- Bağımlılık: P3-T09c1, P3-T09c2, P3-T09c3, P3-T09c4
- Referans: §2.8, `07 §4.5, §4.6`, ADR 0460
- Kabul kriterleri: Düzenleme izni olan kişi özgün yanıtın doğrulanmış alıcısına not ve alan seçimiyle düzeltme bağlantısı yollar. İstek kendi alan sınırları ve süresiyle kaydedilir. Geçmişte dolduran aktörü yer alır.

### P3-T09c1 — Düzeltme isteğini ve teslim işini kaydet
- [x] Durum
- Bağımlılık: P3-T09b2, P3-T09d
- Referans: §2.8, `03 §6`, `06 §6`, `07 §4.6`, ADR 0460
- Dosyalar: düzeltme isteği migration ve tabloları, yönetim API'si, JS SDK, olay kataloğu, PostgreSQL senaryosu
- Kabul kriterleri: Yalnız doğru çalışma alanında düzenleme izni bulunan aktör, özgün doğrulanmış adres için yayımdaki geçerli kapsam ve notla güncel revizyondan bir istek açar. Yinelenen oluşturma tek geçmiş olayı ve tek teslim işi bırakır. Kanıt, adres ve not teslim olayına yazılmaz.
- Kurulu sunucuda oluşturma ucu, düzenleme bağlantısı ve teslim tüketicisi birlikte etkinleşir.
- Doğrulama: PostgreSQL iki eşzamanlı isteğin tek kayıt ve teslim işi ürettiğini, özgün yayın alanlarını, doğrulanmış alıcıyı ve çalışma alanı sınırını sınadı. 59 tablodaki zorunlu tenant RLS ile düzeltme tablosunun sütun izinleri doğrulandı. `pnpm verify --maxWorkers=2` 2068 başarılı, 232 isteğe bağlı test atlandı.

### P3-T09c2 — İstenen alanları süreli bağlantıyla düzelt
- [x] Durum
- Bağımlılık: P3-T09c1
- Referans: §2.8, `07 §4.5`, ADR 0460
- Dosyalar: süreli düzenleme uçları, yayımlanmış rota görünümü, runtime ve entegrasyon senaryoları
- Kabul kriterleri: Düzeltme adresi, özgün yayındaki izinli alanları ve notu gösterir. Özgün yayının güncel değerlerle hesapladığı rotada atlanan alan gösterilmez. İzin dışında değişiklik ve tamamlanmış ya da süresi dolan istek reddedilir. Başarılı kayıt isteği atomik tamamlar.
- Doğrulama: 19 odaklı motor ve PostgreSQL testi, üç Chromium testi, ayrı iki kesin PostgreSQL yeniden testi geçti. 390 piksel Docker önizlemesinde sentezlenmiş kapsamlı istek Ankara seçimini kaydetti, ülkeyi korudu ve dolduran aktörüyle tek kayıtta kapandı. Axe ihlali ve yatay taşma görülmedi. `pnpm verify --maxWorkers=2` 2071 başarılı, 232 isteğe bağlı test atlandı.

### P3-T09c2a — Yanıt kaydından sonra klavye odağını taşı

- [x] Durum
- Bağımlılık: P3-T09c2, P3-T09b2
- Referans: §2.8, `07 §4.5`, ADR 0460, ADR 1628, ADR 1630
- Dosyalar: katılımcı yanıt düzenleyicisi ve Chromium provaları
- Kabul kriterleri: Başarılı düzeltme makbuzunun başlığı odaklanır ve makbuz düzenleyicinin dilini ve yazı yönünü korur. Alan hatasında ilk geçersiz alan odaklanır. Diğer kayıt hatalarında odak uyarıya geçer ve varsa kullanılabilir eyleme Tab ile ulaşılır. Geçici hatada girilen değer ve revizyon korunur, yeniden deneme açıkça kullanıcı tarafından başlatılır.
- Doğrulama: Düzeltmeden önce iki Chromium senaryosu odak beklentisinde başarısız oldu. Sonrasında beş senaryo geçti. 503 sonrasında aynı değer ve ETag ile klavyeden yeniden kayıt ve sağdan sola makbuz doğrulandı. Paketli SMTP ve PostgreSQL provasında on satın alma isteği tamamlandı ve düzeltme makbuzunun başlığı odaklandı.

### P3-T09c3 — Düzeltme e-postasını teslim et
- [x] Durum
- Bağımlılık: P3-T09c2
- Referans: §2.8, §2.10, `06 §6, §9`, ADR 0460
- Dosyalar: teslim tüketicisi, Türkçe ve İngilizce e-posta şablonları, SMTP eklentisi, kurulu sunucu ve PostgreSQL senaryosu
- Kabul kriterleri: Mevcut tenant e-posta taşıyıcısı yerelleştirilmiş düzeltme bağlantısını doğrulanmış adrese gönderir. Yeniden denemede aynı bağlantı kullanılır. Kapanmış istekte gönderim yapılmaz. Teslim geçmişine içerik ve kanıt yazılmaz.
- Doğrulama: Dört PostgreSQL/SMTP senaryosu yeniden denemeyi, kapalı isteği, SMTP ayarını ve mevcut alındıyı sınadı. 390 piksel Docker ve Mailpit akışında doğrulanan adrese gönderilen düzeltme açıldı, yanıt kaydedildi ve kanıt kapandı. Axe ihlali ve yatay taşma görülmedi. `pnpm verify --maxWorkers=2` 2073 başarılı, 233 isteğe bağlı test atlandı.

### P3-T09c4 — Gelen kutusundan düzeltme iste
- [x] Durum
- Bağımlılık: P3-T09c3
- Referans: §2.7, §2.8, `07 §4.6`, ADR 0460
- Dosyalar: yanıt ayrıntısı, Radix düzeltme iletişim kutusu, yönetim bağlamı, çeviriler ve tarayıcı senaryoları
- Kabul kriterleri: Yönetici yanıt ayrıntısından not ve alanları seçebilir. Doğrulanmış iletişim yoksa hedef değiştirilmeden sebep gösterilir. Oluşturma ve tamamlama geçmişte yerelleştirilmiş olarak görünür. Mobilde kuruluştan oluşturma, örnek posta kutusundan açma ve yanıtı düzeltme denenir.
- Doğrulama: Üç PostgreSQL ve yedi Chromium senaryosu geçti. 390 piksel Docker önizlemesinde yönetici yalnız talep başlığını seçti, Mailpit bağlantısından dolduran yanıtı düzeltti ve referans korundu. Başarıdan sonra odak düğmeye döndü. Yönetim ve katılımcı ekranlarında Axe ihlali ve yatay taşma görülmedi. `pnpm verify --maxWorkers=2` 2075 başarılı, 233 isteğe bağlı test atlandı.

### P3-T09d — Yanıt geçmişine ekip notu ekleme
- [x] Durum
- Bağımlılık: P3-T08c2, P3-T08e1b
- Referans: §2.7, `07 §4.6`, `06 §6`, ADR 0452
- Dosyalar: not API'si, JS SDK, yanıt çekmecesi, çeviriler ve doğrulama senaryoları
- Kabul kriterleri: Yorum izni olan kişi yanıt geçmişine metin notu ekleyebilir. Yeniden teslim tek not bırakır. Başka çalışma alanının yanıtı reddedilir. Not metni denetim olayında bulunmaz.
- Doğrulama: 29 SDK ve PostgreSQL testi yorum iznini, çalışma alanını, çift isteği, revizyonu ve denetim verisini sınadı. Beş Chromium testi geçti. 390 piksel canlı Türkçe önizlemede aynı anahtarla tekrar gönderilen not tek kayıtta göründü ve Axe ihlali yoktu. `pnpm verify --maxWorkers=2` 2049 başarılı, 228 isteğe bağlı test atlandı.

### P3-T09e — Dolduranın yanıt düzenleyicisini aynı sayfada yeniden aç

- [x] Durum
- Bağımlılık: P3-T09b2, P3-T02d4
- Referans: §2.8, `07 §4.5`, ADR 0458, ADR 1599
- Dosyalar: dolduran düzenleme sayfası ve PostgreSQL tarayıcı provası
- Kabul kriterleri: Yayımlanmış eklenti geçici olarak erişilemiyorsa tekrar deneme mevcut düzenleme kanıtıyla aynı belgede açılır. Kullanıcı kayıtlı yanıtı görür ve düzenlemeyi kaydedebilir.
- Doğrulama: Tarayıcı geçici 503 sonrasında aynı belgeyi açtı ve başlangıç değerleriyle düzenlemeyi kaydetti. Aynı kökenli POST, yayın CSP kapsamı ve doğrulanmış alanın kilidi sınandı.

### P3-T10 — Export'lar
- [x] Durum
- Bağımlılık: P3-T10a, P3-T10b, P3-T10c, P3-T10d
- Referans: §2.9
- Dosyalar: `plugins/exports-core/src/{csv,xlsx,json,zip,xlsx-writer/*,zip-writer}.ts`, `apps/server/src/services/exports/*`
- İş: format registry'si, kolon düzleştirme, repeat stratejileri, akışlı yazım, iş ve bildirim, zamanlanmış export.
- Kabul kriterleri: 500.000 satırlık export sabit bellekle (< 200 MB RSS) tamamlanır; üretilen XLSX Excel, LibreOffice ve Google Sheets'te açılır (LibreOffice headless ile CI doğrulaması); CSV formül enjeksiyonu testi.

### P3-T10d — Paketlenmiş worker ile 500.000 yanıtın bellek doğrulaması
- [x] Durum
- Bağımlılık: P3-T10c2, P3-T10d1
- Referans: §2.9, `01 §4`, ADR 0445
- Dosyalar: PostgreSQL çalışma zamanı girişi, sunucu komutları ve ölçek doğrulaması
- Kabul kriterleri: Çalışma zamanı SQL ve kuyruk girişini yükler. 500.000 yanıt gerçek PostgreSQL ve paketlenmiş XLSX yazıcısıyla aktarılır. İşlem tepe belleği 200 MB RSS altında kalır.
- Doğrulama: Node 26 üretim imajı, gerçek PostgreSQL ve özel yerel depo ile 500.000 satırı 8,343 saniyede, 10.384.885 bayt XLSX olarak yazdı. Tüm işlem 191.811.584 bayt RSS tepesinde kaldı. `pnpm verify --maxWorkers=2` 2043 başarılı, 228 isteğe bağlı test atlandı.
- Tekrar: Test PostgreSQL’i açıkken `docker run --rm --network host --entrypoint node -i wrongform:export-runtime-preview --input-type=module - < tooling/db-tests/export-scale.mjs`. Betik yalnız kendisine ait geçici veritabanı ve özel çıktı dizinini kullanır.

### P3-T10d1 — Satır projeksiyonu bellek doğrulaması
- [x] Durum
- Bağımlılık: P3-T10c2b
- Referans: §2.9, ADR 0450
- Dosyalar: yanıt çıktı projeksiyonu, veritabanı sayfası ve ölçek doğrulaması
- Kabul kriterleri: Paketli XLSX işlemi güncel imajda 500.000 yanıtı tekrarlı çalışmalarda 200 MB altında tamamlar. Tarih ve değer kolonlarının içerikleri korunur.
- Doğrulama: Node 26 üretim imajı ardışık üç koşuda 500.000 satırı 179.994.624, 182.882.304 ve 186.003.456 bayt tepe RSS ile üretti. Dokuz PostgreSQL ve birim testi ile LibreOffice okuyucu testi geçti. Canlı imajda tarayıcı indirmesi, Türkçe Mailpit bildirimi ve 390 piksel geçmiş açıldı. `pnpm verify --maxWorkers=2` yeşil.

### P3-T10a — CSV ve JSON akışlı çıktı eklentisi
- [x] Durum
- Bağımlılık: P3-T08e1a
- Referans: §2.9, `06 §7`, ADR 0428
- Dosyalar: `plugins/exports-core`, export SDK ve kayıt türü
- Kabul kriterleri: Etkin eklentinin CSV ve JSON biçimleri tenant kayıt defterinde bulunur. Sütunlar kararlı sırada, biçimler akışlı yazılır. CSV yerelleştirme, UTF-8 BOM, formül metni ve çift tırnakları işler. JSON tipli değerleri taşır. Çıktı 32.768 UTF-16 kod birimi eşiğinde yazılır ve 500.000 satır 200 MB RSS bütçesinde tamamlanır. Girdi veya hedef hatası çağırana döner ve akış kilidi bırakılır.
- Doğrulama: Altı hedefli test, eklenti uygunluğu ve SDK API raporu geçti. 500.000 satır dosyaya yazılırken CSV 134,0 MB ve JSON 134,4 MB tepe RSS kullandı. Bağımsız CSV ve JSON okuyucuları bütün satırları okudu. `pnpm verify --maxWorkers=2` 2013 başarılı, 222 isteğe bağlı test atlandı.

### P3-T10b — Akışlı XLSX ve ZIP yazıcıları
- [x] Durum
- Bağımlılık: P3-T10b1, P3-T10b2
- Referans: §2.9
- Dosyalar: `plugins/exports-core/src/{xlsx,zip,xlsx-writer/*,zip-writer}.ts`
- Kabul kriterleri: Arşiv ve çalışma sayfaları artımlı yazılır. 500.000 satır 200 MB RSS bütçesinde tamamlanır. XLSX LibreOffice'te açılır.

### P3-T10b1 — ZIP kapsayıcı ve dosya akışı
- [x] Durum
- Bağımlılık: P3-T10a
- Referans: §2.9, ADR 0429
- Dosyalar: `plugins/exports-core/src/{zip,zip-writer}.ts`, SDK ve çekirdek sıkıştırma cephesi, arşiv uygunluk testleri
- Kabul kriterleri: Ana CSV ve verilen dosyalar ZIP64 arşivine sırayla akıtılır. CRC, UTF-8 adları, boş dosyalar ve kesinti doğrulanır. Arşiv Python ZIP okuyucusu ve Info-ZIP ile açılır.
- Doğrulama: Her iki araç 500.000 satırı, UTF-8 adlı eki ve boş eki doğruladı. Paketlenmiş eklenti 165,8 MB tepe RSS kullandı. Başarısız hedef, kaynağın kalan bölümlerini okumadan kapattı. 11 hedefli test, eklenti uygunluğu, SDK API raporu ve `pnpm verify --maxWorkers=2` (2018 başarılı, 222 atlandı) geçti.

### P3-T10b2 — Çok sayfalı XLSX ve repeat tabloları
- [x] Durum
- Bağımlılık: P3-T10b2a, P3-T10b2b
- Referans: §2.9
- Dosyalar: `plugins/exports-core/src/{xlsx,xlsx-writer/*}.ts`, SDK sayfa sözleşmesi ve LibreOffice doğrulaması
- Kabul kriterleri: Tipli hücreler, tarihler ve repeat tabloları çalışma kitabında açılır. ZIP içindeki repeat CSV'leri ayrı dosyadır. 500.000 satır 200 MB RSS bütçesinde yazılır.

### P3-T10b2a — Elektronik tablo okuyucularına uyumlu ZIP dizini
- [x] Durum
- Bağımlılık: P3-T10b1
- Referans: §2.9, ADR 0430
- Dosyalar: `plugins/exports-core/src/zip-writer.ts`, arşiv uygunluk testleri
- Kabul kriterleri: Küçük arşiv merkez dizininde standart uzunluk ve konumlar kullanılır. 65.535 dosyalı arşiv ZIP64 bitiş kaydı taşır. LibreOffice, aynı akışlı ZIP yazıcısının örnek OOXML paketini açar.
- Doğrulama: LibreOffice 7.4 güncel yazıcının paketinden `Çağrı` ve `17` hücrelerini okudu. Python 65.535 dosyalı arşivi ve Info-ZIP 500.000 satırlık CSV arşivini doğruladı. `pnpm verify --maxWorkers=2` 2019 başarılı, 222 isteğe bağlı test atlandı.

### P3-T10b2b — Akışlı çalışma kitabı ve repeat çıktıları
- [x] Durum
- Bağımlılık: P3-T10b2a
- Referans: §2.9, ADR 0430 ve 0431
- Dosyalar: `plugins/exports-core/src/{xlsx,zip,xlsx-writer/*}.ts`, SDK ve LibreOffice doğrulaması
- Kabul kriterleri: Sıralı sayfalar, yerelleştirilmiş başlıklar, tarih, sayı ve metin türleri korunur. Repeat tabloları XLSX sayfası ve ZIP içindeki CSV olarak çıkar. 500.000 satır 200 MB RSS bütçesinde yazılır.
- Doğrulama: Paketlenmiş XLSX yazıcısı iki sayfayı ve 500.000 satırı 166,5 MB tepe RSS ile üretti. Bağımsız ZIP ve XML okuyucuları son satırı doğruladı. `pnpm test:exports` LibreOffice ile Türkçe başlıkları, gerçek UTC tarih-saat değerini ve repeat sayfasını sınadı. `pnpm verify --maxWorkers=2` 2022 başarılı, 223 isteğe bağlı test atlandı.

### P3-T10c — Yetkili dışa aktarma işleri ve arayüzü
- [x] Durum
- Bağımlılık: P3-T10c1, P3-T10c2, P3-T10c3
- Referans: §2.9, `07 §4.6`
- Dosyalar: `apps/server/src/services/exports/*`, HTTP ve yönetim kontrolleri
- Kabul kriterleri: Yetkili kullanıcı seçili kapsamı ve kolonları dışa aktarır. Repeat stratejisi, özel dosya bağlantısı, ilerleme, teslim bildirimi ve zamanlama gerçek PostgreSQL ile sınanır.

### P3-T10c1 — Form şemasından dışa aktarma tablosu
- [x] Durum
- Bağımlılık: P3-T10c1a, P3-T10c1b
- Referans: §2.9, `06 §7`
- Kabul kriterleri: Yayımlanmış şemadan kararlı kolonlar çıkar. Alan eklentilerinin katkıları, tarih biçimleri ve repeat tablo stratejileri korunur.

### P3-T10c1a — Adres ve seçim matrisi dışa aktarma katkıları
- [x] Durum
- Bağımlılık: P3-T10b
- Referans: §2.9, `06 §7`, ADR 0432
- Dosyalar: `plugins/core-fields/src/types/{address,matrix}.ts` ve alan testleri
- Kabul kriterleri: Adresin temel bileşenleri, ülke ve ek alanlar kararlı kolonlara gider. Matrisin her yapılandırılmış satırı ayrı kolon olur. Boş, çok seçimli, yerelleştirilmiş ve eski değerler sınanır.
- Doğrulama: Yedi hedefli test, paket uygunluğu ve paketlenmiş sunucu katkıları geçti. `pnpm verify --maxWorkers=2` 2024 başarılı, 223 isteğe bağlı test atlandı.

### P3-T10c1b — Sürüm uyumlu kolon ve repeat eşlemesi
- [x] Durum
- Bağımlılık: P3-T10c1b1, P3-T10c1b2
- Referans: §2.9, `04 §5`, `06 §7`
- Dosyalar: `apps/server/src/services/exports/*`
- Kabul kriterleri: Sabit meta ve alan kolonları seçilebilir. Eski cevaplar kendi form sürümlerinden okunur. Repeat öğeleri üst yanıtla ilişkilendirilerek aynı satır grubuna veya ayrı tabloya gider.

### P3-T10c1b1 — Yayın sürümünden seçili kolonları doldur
- [x] Durum
- Bağımlılık: P3-T10c1a, P3-T08e1a
- Referans: §2.9, `04 §5`, `06 §7`, ADR 0433
- Dosyalar: `apps/server/src/services/exports/projection.ts` ve yayın eşleme testleri
- Kabul kriterleri: Seçili meta ve alan anahtarları kararlı sırada genişletilir. Eski cevap yeniden adlandırılmış alanla düğüm kimliğinden eşleşir. Yerine eklenen alan başka düğümün değerini almaz. Hassas ve bilinmeyen kolonlar seçilemez.
- Doğrulama: Üç hedefli test kolon sırasını, tarih biçimini, eski anahtarı, yeni düğümü ve hassas alanı sınadı. `pnpm verify --maxWorkers=2` 2027 başarılı, 223 isteğe bağlı test atlandı.

### P3-T10c1b2 — Repeat öğelerinden satır ve ek tablo üret
- [x] Durum
- Bağımlılık: P3-T10c1b1
- Referans: §2.9, `04 §5`, ADR 0434
- Dosyalar: `apps/server/src/services/exports/*`, repeat çıktı testleri
- Kabul kriterleri: Yanıt kimliği ve öğe sırası korunur. Repeat öğeleri ana satır grubu veya ayrı tablo olarak yazılır. Boş, kardeş ve iç içe repeat alanları sınanır.
- Doğrulama: Beş yayın ve tablo testi geçti. Düzenlenmiş repeat anahtarına rağmen eski öğeler paketlenmiş XLSX ve ZIP çıktılarında kendi yanıt kimlikleriyle okundu. `pnpm verify --maxWorkers=2` 2029 başarılı, 223 isteğe bağlı test atlandı.

### P3-T10c2 — Export işi, HTTP ve yönetim kontrolleri
- [x] Durum
- Bağımlılık: P3-T10c2a, P3-T10c2b, P3-T10c2c
- Referans: §2.9, `03`, `07 §4.6`
- Kabul kriterleri: Yetkili iş sayfalı okur, özel dosyaya yazar, ilerlemeyi ve hazır durumu kullanıcıya gösterir. Gerçek yetki, izolasyon ve tekrar koşulları sınanır.

### P3-T10c2a — Tenant kapsamlı export kayıtları
- [x] Durum
- Bağımlılık: P3-T10c1
- Referans: §2.9, `03 §2, §6`, ADR 0435
- Dosyalar: çekirdek migration, eş Drizzle şeması ve PostgreSQL RLS doğrulaması
- Kabul kriterleri: Export iş kaydı form yayınını ve özel dosyayı tenant kapsamında bağlar. Durumla ilgisiz alanlar birlikte kaydedilemez. İki kuruluşun export kayıtları uygulama rolünde birbirine kapalıdır.
- Doğrulama: 57 tablolu gerçek PostgreSQL izolasyon testi, yayın ve dosya referanslarıyla durum geçişini sınadı. On migration ve şema testi geçti. `pnpm verify --maxWorkers=2` 2029 başarılı, 223 isteğe bağlı test atlandı.

### P3-T10c2b — Yanıt seçimi ve özel çıktı işi
- [x] Durum
- Bağımlılık: P3-T10c2b1, P3-T10c2b2
- Referans: §2.9, `06 §6`, `07 §4.6`
- Dosyalar: `apps/server/src/services/exports/*`, iş kaydı ve PostgreSQL senaryoları
- Kabul kriterleri: İş, güncel yetkiyle seçilen yanıtları 1.000 satırlık sayfalarda okur. Export eklentisi çıktı dosyasını özel depoya taşır. Eşzamanlı ve tekrarlanan iş aynı yetkili sonuçla kapanır.

### P3-T10c2b1 — Sabit okuma anında yanıt sayfalama
- [x] Durum
- Bağımlılık: P3-T10c2a, P3-T08e1a
- Referans: §2.9, `03 §2`, ADR 0436
- Dosyalar: çekirdek tenant okuma seçeneği, export yanıt okuyucusu ve gerçek PostgreSQL testi
- Kabul kriterleri: Sayfalar artan yanıt numarasıyla ilerler. Üst sınır, güncel form kapsamı ve seçili filtre uygulanır. Repeat tabloları aynı okuma anındaki eşleşmeleri kullanır. Eski yayın değerleri ve hassas alan sınırı korunur.
- Doğrulama: Gerçek PostgreSQL’de 1.001 eşleşme iki sayfada okundu. İlk sayfadan sonraki durum değişikliği aynı okuma anını etkilemedi. Sonraki işlem yeni durumu gördü. Seçili kimlik, eski yayın, repeat tablosu ve hassas filtre sınandı. Üç gelen kutusu regresyonu geçti. `pnpm verify --maxWorkers=2` 2030 başarılı, 224 isteğe bağlı test atlandı.

### P3-T10c2b2 — Dosya yazımı ve tekrar güvenli export işi
- [x] Durum
- Bağımlılık: P3-T10c2b2a, P3-T10c2b2b
- Referans: §2.9, `06 §6`, `07 §4.6`
- Dosyalar: export servisleri, iş birleştirme ve PostgreSQL iş senaryoları
- Kabul kriterleri: Güncel yetkiyle başlayan iş, seçilen biçimi özel dosyada tamamlar. İşin ilerlemesi görünür, hata önceki başarıyı ezmez, güncel yetkisi kaldırılan sonuç açılmaz.

### P3-T10c2b2a — Özel dosya üretimi
- [x] Durum
- Bağımlılık: P3-T10c2b1
- Referans: §2.9, ADR 0437
- Dosyalar: `apps/server/src/services/exports/*`, özel akış ve PostgreSQL senaryosu
- Kabul kriterleri: Etkin tenant biçimi seçilen satırları diske yazar. Boyut ve SHA-256 ölçülür. Depo aktarımı okuma işlemi kapanınca başlar. İptal ve yazıcı hatası özel hazırlık dosyasını kaldırır.
- Doğrulama: Üç özel hazırlık testi boyut, SHA-256, hata ve iptali sınadı. Gerçek PostgreSQL ve yerel depo senaryosu, eklentiyi tenant kapsamından seçti ve özel dosya aktarımının okuma işlemi kapandıktan sonra başladığını doğruladı. `pnpm verify --maxWorkers=2` 2033 başarılı, 224 isteğe bağlı test atlandı.

### P3-T10c2b2b — Kuyruk, dosya eki ve durum birleştirme
- [x] Durum
- Bağımlılık: P3-T10c2b2b1, P3-T10c2b2b2
- Referans: §2.9, `06 §5, §6`, `07 §4.6`
- Dosyalar: export servisleri, iş yapılandırması, çekirdek biçim dağıtımı ve PostgreSQL senaryoları
- Kabul kriterleri: İş yalnız güncel yetkiyle çalışır. Onaylı yanıt ekleri arşive akabilir, hook'a proje çıktısı verilir. Yarışan iş tek dosyayı bağlar. İlerleme takip edilir ve tamamlanma olayı dosyayla aynı işlemde yazılır.

### P3-T10c2b2b1 — Tekrar güvenli kuyruk ve çıktı durumu
- [x] Durum
- Bağımlılık: P3-T10c2b2a
- Referans: §2.9, `03 §6`, `06 §6`, ADR 0438
- Dosyalar: export servisleri, çekirdek iş çalıştırıcısı ve PostgreSQL senaryosu
- Kabul kriterleri: Güncel yetki ve deneme kimliği kullanılır. İlerleme yalnız kaynak yanıtları sayar. İki teslim tek özel dosya ve tek tamamlanma olayı bırakır. Yetkisi kaldırılan veya denemeleri tükenen iş güvenli hata durumuna geçer.
- Doğrulama: Gerçek PostgreSQL ve pg-boss, çift teslim, 1.000 kaynak yanıt ilerlemesi, yetki iptali, tek kalıcı dosya ve tekrar hakkı biten işin hata kuyruğunu sınadı. Ayrı API ve worker açılış testi geçti. `pnpm verify --maxWorkers=2` 2033 başarılı, 225 isteğe bağlı test atlandı.

### P3-T10c2b2b2 — Arşiv ekleri, satır hook'u ve biçim dağıtımı
- [x] Durum
- Bağımlılık: P3-T10c2b2b1
- Referans: §2.9, `06 §5`, `07 §4.6`, ADR 0439
- Dosyalar: export servisleri, `exports-core` dağıtımı ve PostgreSQL senaryoları
- Kabul kriterleri: ZIP etkin, temiz ve hassas olmayan yanıt eklerini alır. `export.row` yalnız dışa aktarılacak kolon ve hücreleri görür. Çekirdek biçim dağıtımı kurulumla gelir.
- Doğrulama: Paketlenmiş ZIP, PostgreSQL ve yerel özel depo üzerinde uygun tek eki aldı. Hassas, karantinadaki, farklı yanıta ait ve bozuk ekler sınandı. Etkin hook sadece seçilen sayısal kolonu aldı ve yanlış hücre sayısında özgün satır yazıldı. Gerçek demo kurulumu ve iş tekrar testi geçti. Üretim dağıtımında eklenti paketi ve manifest doğrulandı. `pnpm verify --maxWorkers=2` 2033 başarılı, 226 isteğe bağlı test atlandı.

### P3-T10c2c — Export uçları, bildirim ve gelen kutusu denetimleri
- [x] Durum
- Bağımlılık: P3-T10c2c1, P3-T10c2c2, P3-T10c2c3
- Referans: §2.9, `07 §4.6`
- Dosyalar: API, JS SDK, yönetim kontrolleri ve tarayıcı senaryosu
- Kabul kriterleri: Kullanıcı filtre veya seçili yanıtlarla çıktıyı ister, sonucu takip eder ve güncel yetkiyle özel dosyayı alır. Hazır olduğunda bildirim görür.

### P3-T10c2c1 — Export HTTP sözleşmesi ve istemci SDK'sı
- [x] Durum
- Bağımlılık: P3-T10c2b, P3-T08e2a, P3-T08e2b
- Referans: §2.9, `07 §4.6`, ADR 0440
- Dosyalar: export servisleri, paylaşılan API şemaları, JS SDK ve PostgreSQL senaryosu
- Kabul kriterleri: İstek, seçili yanıt ve kolonlarla geçerli yayını sabitler. Liste ve durum kendi isteğini bulur. İmzalı indirme güncel yetki ve dosya süresiyle açılır. Organizasyon, kimlik ve yetki iptali test edilir.
- Doğrulama: Gerçek PostgreSQL ve HTTP isteği tekrar, sayfalı geçmiş, CSV bayt aralığı, OpenAPI ikili karşılık, ayrı API anahtarı ve oturum yetkileri, kuruluş ayrımı, imza ve dosya süresini sınadı. Ortak şema ve SDK hedefli testleri geçti. Docker önizlemesinde pg-boss ile üretilen XLSX imzalı uçtan 1,7 saniyede alındı. `pnpm verify --maxWorkers=2` 2036 başarılı, 227 isteğe bağlı test atlandı.

### P3-T10c2c2 — Gelen kutusu dışa aktarma denetimleri
- [x] Durum
- Bağımlılık: P3-T10c2c1
- Referans: §2.9, `07 §4.6`, ADR 0441
- Dosyalar: `apps/admin/src/pages/inbox/*`, arayüz çevirileri ve tarayıcı senaryosu
- Kabul kriterleri: Kullanıcı filtre veya seçili yanıtlarla biçim seçer, ilerlemeyi görür ve hazır çıktıyı indirir. Dosya geçmişinde uygun olmayan çıktının durumu görünür.
- Doğrulama: Chromium seçili yanıt, biçim, ekler ve kolon seçenekleriyle iş oluşturdu. İşlenen yanıt ve hazır satır gösterildi, güncel indirme istendi ve dialog kapanınca odak geri döndü. İki gelen kutusu regresyonu geçti. Docker önizlemesinde çıktı tarayıcıdan indirildi ve iş bağlantısı 390 piksel mobil ekranda yeniden açıldı. Axe ihlali ve tarayıcı hatası görülmedi. `pnpm verify --maxWorkers=2` 2037 başarılı, 227 isteğe bağlı test atlandı.

### P3-T10c2c2a — Dışa aktarma için yeniden deneme saatini göster
- [x] Durum
- Bağımlılık: P3-T10c2c2, P7-T16hc
- Referans: §2.9, `07 §4.6`, ADR 1485, ADR 1486
- Dosyalar: JS SDK istek hatası, dışa aktarma penceresi, İngilizce ve Türkçe çeviriler, SDK ve Chromium senaryoları
- Kabul kriterleri: 429 yanıtında geçerli pozitif gecikmenin bitiş saati gösterilir. Pencere süre boyunca yeni işi engeller ve girişleri korur. Süre sonunda yalnız kullanıcı işlemi yeniden başlatır. Aynı girdiler aynı işlem anahtarını kullanır. Kullanılabilir gecikme yoksa mevcut hata gösterilir.
- Doğrulama: SDK geçerli, eksik ve geçersiz gecikme başlıklarını sınadı. Chromium bitiş saatini, kapalı kayıt düğmesini, korunan biçimi ve elle tekrar gönderimde eşleşen gövde ile işlem anahtarını doğruladı. 54 hedefli test, genel `pnpm verify` kapsamında 3.392 test ve ayrı konteynerdeki üç eklenti CLI testi geçti.

### P3-T10c2c3 — Hazır çıktının bildirilmesi
- [x] Durum
- Bağımlılık: P3-T10c2c2, P3-T11c
- Referans: §2.9, `06 §6`, ADR 0442
- Dosyalar: bildirim işleyicisi, uygulama bildirimi ve teslim senaryosu
- Kabul kriterleri: Hazır çıktı ilgili kullanıcıya uygulamada ve yapılandırılmış e-posta kanalında bildirilir. Bildirim bağlantısı güncel yetkiyle çıktı geçmişini açar.
- Doğrulama: Chromium hazır işin bağlantısı ve kapatma denetimini sınadı. Gerçek PostgreSQL, çift olayın tek e-posta denemesi oluşturduğunu, yetkisi kaldırılan kişinin ve API anahtarının e-posta almadığını doğruladı. Yapılandırılmamış SMTP işi kapattı. Docker ve Mailpit ile Türkçe e-posta, uygulama bildirimi ve aynı işin geçmiş bağlantısı açıldı. `notify-smtp` paket uygunluğu ve gerçek SMTP regresyonu geçti. `pnpm verify --maxWorkers=2` 2040 başarılı, 227 isteğe bağlı test atlandı.

### P3-T10c3 — Zamanlanmış export ve çıktı yaşam döngüsü
- [x] Durum
- Bağımlılık: P3-T10c3a1, P3-T10c3a2, P3-T10c3a3, P3-T10c3b
- Referans: §2.9, `06 §6`
- Kabul kriterleri: Zamanlanmış export kayıtlı sorgu ve güncel yetkiyle çalışır. İndirme süresi ve onaylı saklama politikası uygulanır.

### P3-T10c3a1 — Program kaydı ve sonraki çalışma zamanı
- [x] Durum
- Bağımlılık: P3-T10c2
- Referans: §2.9, `03 §6`, ADR 0443
- Dosyalar: çekirdek migration, eş Drizzle şeması, cron adaptörü ve PostgreSQL testi
- Kabul kriterleri: Tenant kapsamlı programın alıcıları, konumu ve cron bilgisi doğrulanır. Mevcut pg-boss işlevi sonraki zamanı üretir. Başka kuruluşun programı görünmez ve bağlanamaz.
- Doğrulama: 58 tablolu PostgreSQL testi program kapsamını, başka kuruluşa form bağlanmasını, alıcı tekilliğini ve durdurma koşulunu sınadı. On iki şema, migration ve saat testi geçti. pg-boss Tallinn yaz saati geçişini veritabanı bağlantısı olmadan hesapladı. `pnpm verify --maxWorkers=2` 2042 başarılı, 227 isteğe bağlı test atlandı.

### P3-T10c3a2 — Programı güncel yetkiyle çalıştır
- [x] Durum
- Bağımlılık: P3-T10c3a1
- Referans: §2.9, `06 §6`, ADR 0443
- Dosyalar: export servisleri, çekirdek worker, kuyruk ve PostgreSQL senaryosu
- Kabul kriterleri: Süresi gelen program tek işlemde bir sonraki zamanına taşınır. Güncel izinleri olan alıcılar kendilerine ait işler alır. Eşzamanlı çalışma ve geçici kesinti sınanır.
- Doğrulama: İki gerçek PostgreSQL worker denemesi aynı geçmiş zamanı bir kez ilerletti. İki yetkili alıcı, kendi dili ve kimliğiyle iş aldı. Yetkisi eksik alıcı ile sonraki çalışmada yetkisi kaldırılan program sahibi için iş yazılmadı. Manuel export ve ayrı API/worker açılışı regresyonları geçti. `pnpm verify --maxWorkers=2` 2042 başarılı, 228 isteğe bağlı test atlandı.

### P3-T10c3a3 — Program ayarları ve yönetim ekranı
- [x] Durum
- Bağımlılık: P3-T10c3a3a, P3-T10c3a3b
- Referans: §2.9, `07 §4.6`, ADR 0443
- Kabul kriterleri: Kullanıcı alıcı ve zaman seçerek programı oluşturur, değiştirir, durdurur ve sonraki çalışmayı görür.

### P3-T10c3a3a — Program ayarları ve alıcı dizini API'si
- [x] Durum
- Bağımlılık: P3-T10c3a2
- Referans: §2.9, `07 §4.6`, ADR 0446
- Dosyalar: ortak şemalar, HTTP, JS SDK, gerçek PostgreSQL ve SDK testleri
- Kabul kriterleri: Sahip oturumu programı listeler, oluşturur, günceller ve durdurur. İstemci uygun alıcıları arayabilir. Eski revizyon ve başka kimliğin isteği reddedilir.
- Doğrulama: PostgreSQL sahip ve alıcı kapsamını, idempotency, güncel revizyonla durdurup başlatmayı ve denetim olaylarını sınadı. Çalışan örnekte Türkçe istemci haftalık program oluşturdu. 28 hedefli test geçti. `pnpm verify --maxWorkers=2` 2043 başarılı, 228 isteğe bağlı test atlandı.

### P3-T10c3a3b — Gelen kutusundan program yönetimi
- [x] Durum
- Bağımlılık: P3-T10c3a3a
- Referans: §2.9, `07 §4.6`, ADR 0447
- Dosyalar: yönetim kontrolleri, çeviriler ve tarayıcı senaryosu
- Kabul kriterleri: Gelen kutusu gün ve saat seçimini, yetkili alıcı listesini, sonraki çalışmayı ve durdurup yeniden başlatmayı sunar.
- Doğrulama: Chromium filtreli haftalık çıktı, görünen kolonlar, alıcı arama, revizyonlu düzenleme ve odak dönüşünü sınadı. Paketlenmiş Docker önizlemesinde haftalık program, İstanbul saati, durdurup başlatma ve 390 piksel mobil genişlik çalıştı. Axe ihlali ve tarayıcı hatası görülmedi. `pnpm verify --maxWorkers=2` 2045 başarılı, 228 isteğe bağlı test atlandı.

### P3-T10c3b — Süresi dolan özel çıktı nesnesinin temizliği
- [x] Durum
- Bağımlılık: P3-T10c2
- Referans: §2.9, `03 §6`, ADR 0444
- Dosyalar: çıktı saklama worker'ı ve yapılandırması, çekirdek indeks ve Drizzle eşlemesi, PostgreSQL senaryosu
- Kabul kriterleri: Kurulumda açık olduğunda yedi günlük kullanılabilirlik süresi biten, doğru işe ait hazır çıktının baytları kaldırılır. İş geçmişi ve dosya üstverisi korunur. Kapalı ayar, depo hatası, yeniden deneme ve eşzamanlı çalışmayla tek denetim kaydı sınanır.
- Doğrulama: Üç gerçek PostgreSQL testi, tek denetim kaydını, geçici depo hatasını, eşzamanlı işi ve programlamayı doğruladı. 58 tablolu izolasyon testi geçti. Üretim önizlemesinde yeni indeks kuruldu, varsayılan kapalı program kaydı açılmadı ve XLSX indirmesi ile Mailpit bildirimi çalıştı. `pnpm verify --maxWorkers=2` ile 2060 test geçti.

### P3-T11 — Bildirimler
- [x] Durum
- Bağımlılık: P3-T11a, P3-T11b, P3-T11c, P3-T11d
- Referans: §2.10
- Dosyalar: `apps/server/src/services/notify/*`, `plugins/notify-smtp` (tam), `plugins/notify-sms-twilio`, `plugins/notify-sms-netgsm`
- İş: kanal registry'si, şablon motoru, marka, tenant SMTP, form bildirimleri (alındı ve ekip), teslim kayıtları ve hata yönetimi.
- Kabul kriterleri: Mailpit üzerinden alındı e-postasının doğru dilde ve markalı geldiği E2E; SMS sağlayıcıları sahte HTTP sunucusuyla test edilir.

### P3-T11a — Alındı ve ekip e-postası şablonları
- [x] Durum
- Bağımlılık: P3-T07
- Referans: §2.10, `06 §9`, ADR 0385
- Dosyalar: `apps/server/src/services/notify/*`, bildirim SDK sözleşmesi ve `plugins/notify-smtp`
- Kabul kriterleri: Türkçe ve İngilizce konu, düz metin ve HTML şablonları markayla hazırlanır. Kullanıcı metni güvenli biçimde işlenir. SMTP kanalı hazırlanmış e-postayı veri kaybetmeden taşır.
- Doğrulama: Şablon ve SMTP testleri dil, marka, kaçış ve konu satırını sınadı. Derlenmiş sunucu dağıtımından Türkçe şablon çalıştırıldı.

### P3-T11b — Form bildirimlerinin kuyruk ve teslimi
- [x] Durum
- Bağımlılık: P3-T11b1, P3-T11b2, P3-T11b3
- Referans: §2.10, `04 §4`, `06 §6`
- Kabul kriterleri: Başarılı gönderim yayımlanmış ayarlara göre alıcıları çözer. Teslim durumu izlenir. Tenant SMTP ayarı platform ayarını ezer. Alındı ve ekip e-postaları Mailpit'te doğrulanır.

### P3-T11b1 — Başarılı gönderimin alındı e-postası
- [x] Durum
- Bağımlılık: P3-T11a
- Referans: §2.10, `04 §4`, `06 §6`, ADR 0386
- Dosyalar: `apps/server/src/services/notify/*`, sunucu bileşimi, teslim entegrasyon testleri
- Kabul kriterleri: Yalnız yayında etkin ve geçerli bir alıcısı olan gönderimden markalı alındı e-postası oluşur. Alıcı doğrulaması ve hassas alan sınırı korunur. Başarılı teslim tekrar çalıştırıldığında çoğalmaz ve Mailpit üzerinden doğrulanır.
- Doğrulama: PostgreSQL eski yayın, doğrulanmış alıcı, hassas yanıt ve tekrar tüketim koşullarını sınadı. Canlı demo formu yanıtı yerel Mailpit'e Türkçe ve markalı alındı e-postası gönderdi.

### P3-T11b2 — Ekip alıcıları ve bağımsız teslimler
- [x] Durum
- Bağımlılık: P3-T11b2a, P3-T11b2b
- Referans: §2.10, `04 §4`, `06 §6`, ADR 0387
- Kabul kriterleri: Kullanıcı, rol ve adres seçenekleri etkin tenant kapsamında çözülür. Tek alıcı hatası başarılı teslimi tekrar göndermez. Teslim kaydı yetkili kullanıcıya görünür.

### P3-T11b2a — Ekip e-postalarını alıcı başına kuyruğa al
- [x] Durum
- Bağımlılık: P3-T11b1
- Referans: §2.10, `06 §6`, ADR 0387
- Kabul kriterleri: Kullanıcı, rol ve açık adres alıcıları çözülür. Aynı adres tek teslim alır. Adres kuyrukta şifrelenir. Başarısız alıcının denemesi diğer alıcıların teslimini etkilemez.
- Doğrulama: PostgreSQL tekilleştirme, yetki iptali ve bağımsız yeniden denemeyi sınadı. Canlı demo gönderimi iki yerel Mailpit adresine birer Türkçe bildirim üretti. Açık adreslere yanıt değerleri eklenmedi.

### P3-T11b2b — Yanıtın bildirim teslim durumları
- [x] Durum
- Bağımlılık: P3-T11b2a
- Referans: §2.10, `07 §4.6`, ADR 0387 ve 0388
- Kabul kriterleri: Yetkili kullanıcı yanıt ayrıntısından alındı ve ekip e-postalarının teslim durumunu görebilir.
- Doğrulama: PostgreSQL erişim kapsamını, sıradaki ve sonuçlanan teslimleri doğruladı. Gerçek Mailpit kayıtları 390 ve 1440 pikselde yanıt çekmecesinden okundu ve yenilendi. Axe ihlali bulunmadı.

### P3-T11b3 — Tenant SMTP sağlayıcısı
- [x] Durum
- Bağımlılık: P3-T11b1
- Referans: §2.10, `06 §9`, `07 §4.6`, ADR 0389
- Kabul kriterleri: Tenant SMTP ayarı kendi tenantının form bildirimlerinde platform ayarını ezer. Bağlantı bilgisi ve sırlar ayrılır.
- Doğrulama: PostgreSQL yetki, güncel revizyon, SMTPS zorunluluğu ve parolanın relay ile kullanıcı adına bağlanmasını sınadı. Tarayıcıdan gönderilen demo yanıtının alındı e-postası kuruluş adresiyle Mailpit'e ulaştı. Giriş ve davet e-postalarında platform adresi doğrulandı.

### P3-T11c — Form ve tenant bildirim ayarları
- [x] Durum
- Bağımlılık: P3-T11c1, P3-T11c2
- Referans: §2.10, `04 §4`, `07 §4.6`
- Kabul kriterleri: Formun bildirimleri ve izinli tenant SMTP ayarları klavyeyle düzenlenir. İlk kez açıldığında gönderim seçili değildir.

### P3-T11c1 — Form editöründe e-posta bildirimleri
- [x] Durum
- Bağımlılık: P3-T11b
- Referans: §2.10, `04 §4`, ADR 0390
- Dosyalar: `packages/builder-react/src/*`, `apps/admin/src/pages/forms/builder.tsx`, admin çevirileri
- Kabul kriterleri: Alındı e-postası ve ekip alıcıları form taslağında klavyeyle düzenlenir. Yeni formlarda gönderim kapalıdır. Yetkili kullanıcı üye ve rol seçebilir. Açık adresler tekilleştirilir. Yayımlanmış form, taslak yeniden yayımlandığında güncellenir.
- Doğrulama: Chromium, yeni taslağı, alıcı tekilleştirmesini ve eşzamanlı değişikliği sınadı. Canlı editör 390 ve 1440 pikselde güncel ayarları gösterdi. Tarayıcıdan yayımlanan demo, bir alındı ve bir ekip e-postasını Mailpit'e iletti. Axe ihlali bulunmadı.

### P3-T11c2 — Kuruluş SMTP ayar ekranı
- [x] Durum
- Bağımlılık: P3-T11b
- Referans: §2.10, `07 §4.6`, ADR 0389
- Dosyalar: `apps/admin/src/pages/settings/*`, admin ayar gezintisi ve çevirileri, `packages/sdk-js/src/*`
- Kabul kriterleri: `plugins:manage` yetkili kullanıcı platform veya kuruluş SMTP ayarını klavyeyle seçer. Parola arayüze geri dönmez. Eski revizyonla kaydetme güncel ayarın üzerine yazmaz.
- Doğrulama: Chromium, klavye seçimini, parolanın kaydetme sonrası temizlenmesini ve revizyon çakışmasını sınadı. Canlı ekran 390 ve 1440 pikselde doğrulandı. Demo kuruluşu platform ayarına alınıp tekrar kendi Mailpit gönderenine geçirildi. Axe ihlali bulunmadı.

### P3-T11d — SMS kanalları
- [x] Durum
- Bağımlılık: P3-T11d1, P3-T11d2, P3-T11d3
- Referans: §2.10, `06 §9`, ADR 0391
- Kabul kriterleri: Twilio ve Netgsm kanalları sahte HTTP sunucusuyla doğrulanır. Sağlayıcı ayarları ve teslim hataları kayıt altına alınır.

### P3-T11d1 — Twilio SMS kanalı
- [x] Durum
- Bağımlılık: P3-T11b
- Referans: §2.10, `06 §9`, ADR 0391
- Dosyalar: `plugins/notify-sms-twilio/*`, eklenti test kiti ve mimari denetimi, workspace kilit dosyası
- Kabul kriterleri: OTP ve düz metin SMS, Twilio Messages API sözleşmesiyle sahte HTTP sunucusunda doğrulanır. Yanıt geçerli mesaj kimliği taşımalıdır. Hata kaydında telefon, kod, mesaj ve kimlik bilgileri yer almaz.
- Doğrulama: Yerel HTTP sunucusu OTP ve bildirim gövdesini, Basic kimlik doğrulamayı ve iki sağlayıcı hatasını sınadı. Eklenti uyumluluk denetimi ve `pnpm verify` geçti.

### P3-T11d2 — Netgsm SMS kanalı
- [x] Durum
- Bağımlılık: P3-T11b
- Referans: §2.10, `06 §9`, ADR 0391
- Dosyalar: `plugins/notify-sms-netgsm/*`, workspace kilit dosyası
- Kabul kriterleri: Netgsm v3 token, OTP ve bildirim istekleri sahte HTTP sunucusunda doğrulanır. Token yenilemesi eşzamanlı çağrılarda tekilleştirilir. Yalnız geçerli sağlayıcı kabulü başarılı sayılır.
- Doğrulama: Yerel sunucu eşzamanlı token kullanımını, ayrı OTP ve bildirim uçlarını, reddedilen token yenilemesini ve yalnız güvenli hata alanlarının yazıldığını doğruladı.

### P3-T11d3 — Kurulumdan form SMS doğrulaması
- [x] Durum
- Bağımlılık: P3-T11d1, P3-T11d2
- Referans: §2.10, `06 §9`, `07 §4.5`, ADR 0391
- Dosyalar: `packages/kernel/src/config/*`, kanal bileşimi, `apps/server/src/configured-server.ts`, dağıtım ve doğrulama entegrasyon testleri
- Kabul kriterleri: Operatör kurulumda SMS kanalı seçebilir. Formun telefon doğrulama kodu bu kanala gider. E-posta ve SMS aynı kurulumda bağımsız çalışır. İstek sonrasında kod doğrulaması ve teslim reddi gerçek PostgreSQL ile sınanır.
- Doğrulama: Kurulum ve dağıtım SMTP senaryolarında PostgreSQL, telefon sağlayıcısı reddi, sonraki geçerli kod ve e-posta teslimini sınadı. Temiz Docker kurulumunda iki SMS eklentisinin izinleri doğrulandı. Tarayıcıyla ilk giriş 78 saniyede tamamlandı ve yeniden başlatma sonrası giriş başarılı oldu.

### P3-T12 — Webhook'lar
- [x] Durum
- Bağımlılık: P3-T12a, P3-T12b, P3-T12c, P3-T12d
- Referans: §2.11, `07 §5`
- Dosyalar: `plugins/webhooks/*`, `apps/admin/src/pages/settings/webhooks/*`, `packages/sdk-js/src/webhooks.ts`
- İş: webhook CRUD, abonelik, imza, teslim ve retry, log ve yeniden gönderme UI'ı, otomatik devre dışı bırakma, SDK doğrulama yardımcısı.
- Kabul kriterleri: Alıcı 500 dönünce retry politikası izlenir; imza SDK ile doğrulanır; kurulumun onayladığı kesin HTTPS origin ve IP eşleşmesi dışında özel IP’ye teslim engellenir.

### P3-T12a — Webhook imzasını SDK ile doğrula
- [x] Durum
- Bağımlılık: P3-T07
- Referans: §2.11, `07 §5`, ADR 0392
- Dosyalar: `packages/sdk-js/src/webhooks.ts`, SDK dışa aktarımları ve testleri
- Kabul kriterleri: Gönderilen baytlar, zaman damgası ve imza doğrulanır. Bozuk, zamanı geçmiş veya saat aralığı dışında ileri tarihli imza reddedilir. Yardımcı Node ve tarayıcı Web Crypto API'sini kullanır.
- Doğrulama: Node ve Chromium, aynı UTF-8 test gövdesini doğruladı. Yanlış anahtar, değiştirilmiş gövde, tekrarlanan başlıklar ve 300 saniye sınırı sınandı.

### P3-T12b — Eklenti aboneliği ve güvenli teslim
- [x] Durum
- Bağımlılık: P3-T12b1, P3-T12b2, P3-T12b3
- Referans: §2.11, `07 §5`, `06 §6.2`
- Dosyalar: `plugins/webhooks/*`, gereken SDK ve sunucu bileşimi, teslim entegrasyon testleri
- Kabul kriterleri: Tenant kapsamlı endpoint ve abonelik yönetimi, kuyruk teslimi, güvenli hedef kontrolü, imza, deneme geçmişi ve yeniden gönderme çalışır.

### P3-T12b1 — Genel HTTPS webhook taşıması
- [x] Durum
- Bağımlılık: P3-T12a
- Referans: §2.11, `06 §9`, `07 §5`, ADR 0393
- Dosyalar: çekirdek webhook taşıması, `packages/plugin-sdk/src/*`, yetki ve güvenli ağ testleri
- Kabul kriterleri: Yalnız onaylı çekirdek webhook eklentisi sabit POST gönderim biçimi kullanabilir. DNS sonucu yalnız genel adreslerden oluşur, seçilen IP bağlantıya sabitlenir ve yönlendirme takip edilmez.
- Doğrulama: Yetki ve tenant bağlamı, bağlantı IP'si, JSON başlıkları, gövde sınırı ve yanıt akışının kapanması sınandı. Özel DNS yanıtlarda bağlantı açılmadı. 307 yönlendirmesi izlenmedi.

### P3-T12b2 — Webhook uç noktası ve olay kaydı
- [x] Durum
- Bağımlılık: P3-T12b2a, P3-T12b2b
- Referans: §2.11, `07 §5`, `03 §6`
- Dosyalar: webhook tabloları, eklenti kapsamı ve yönetim API'si
- Kabul kriterleri: Tenant endpoint ve form aboneliğini yönetir. İmza anahtarı şifreli saklanır. Olay projeksiyonu, dış teslim verilerini izinli olay alanlarıyla sınırlar.

### P3-T12b2a — Webhook uç noktası ayarları
- [x] Durum
- Bağımlılık: P3-T12b1
- Referans: §2.11, `07 §5`, `03 §6`, ADR 0396
- Dosyalar: çekirdek webhook tablosu, webhook yönetim rotaları ve PostgreSQL testleri
- Kabul kriterleri: Yetkili kullanıcı tenant endpoint'i oluşturur, listeler, düzenler, arşivler ve geri açar. İmza sırrı şifreli saklanır. Tekrar isteği aynı sonucu verir. Başka tenant'ın formu eklenemez.
- Doğrulama: PostgreSQL, eşzamanlı oluşturma tekrarını, şifreli sır saklamayı, tenant izolasyonunu, eski revizyonu ve arşivden geri açmayı sınadı. SQL migration ve Drizzle tanımı doğrulandı.

### P3-T12b2b — Dış olay projeksiyonu
- [x] Durum
- Bağımlılık: P3-T12b2a
- Referans: §2.11, `07 §5`, ADR 0396 ve 0397
- Dosyalar: izinli webhook olay kataloğu, form eşlemesi ve eklenti aboneliği
- Kabul kriterleri: Olaylar yalnız etkin ve eşleşen endpoint'lere kaydedilir. Yanıt değerleri ve dolduran meta verileri dış gövdeye girmez.
- Doğrulama: İki PostgreSQL testi etkin tenant ve form kapsamını, olay tekilleştirmesini, dosya ilişkisini ve gövde alanlarını sınadı.

### P3-T12b3 — Kuyruk, tekrar ve teslim geçmişi
- [x] Durum
- Bağımlılık: P3-T12b3a, P3-T12b3b, P3-T12b3c
- Referans: §2.11, `06 §6.2`, `07 §5`
- Dosyalar: webhook eklentisi, iş ve olay dağıtımı, PostgreSQL entegrasyonu
- Kabul kriterleri: 500 alan teslim yeniden denenir, durum ve denemeler kaydedilir. Tekrar isteği ayrı izlenir. Art arda on nihai hata endpoint'i durdurur ve sahibini bilgilendirir.

### P3-T12b3a — Çekirdek webhook eklentisinden imzalı gönderim
- [x] Durum
- Bağımlılık: P3-T12b2
- Referans: §2.11, `06 §9`, `07 §5`, ADR 0399
- Dosyalar: `plugins/webhooks/*`, SDK taşıma cephesi, çekirdek servis kaydı ve kurulum paketi
- Kabul kriterleri: Onaylı webhook eklentisi çekirdek worker için imzalayıcı kaydeder. UTF-8 gövde aynen gönderilir. Başka eklenti gönderici servisine erişemez.
- Doğrulama: Bilinen UTF-8 imza örneği, iptal ve çekirdek/tenant yetki sınırı sınandı. Eklenti paketi ve SDK API raporu doğrulandı.

### P3-T12b3b — Teslim kayıtlarının worker ile işlenmesi
- [x] Durum
- Bağımlılık: P3-T12b3a
- Referans: §2.11, `06 §6.2`, `07 §5`, ADR 0401
- Dosyalar: teslim worker'ı ve PostgreSQL deneme kayıtları
- Kabul kriterleri: İşlem hedefin güncel aboneliğini doğrular. Bir deneme tek işleyici tarafından alınır. Yanıt durumu, süre ve sıradaki deneme zamanı saklanır. Art arda on başarısız deneme teslimi bitirir.
- Doğrulama: PostgreSQL ve pg-boss ile eşzamanlı çalışma, kayıp kuyruğun yeniden alınması, 503 sonrası aynı gövdeyle 204, değişen hedefin iptali ve onuncu hata sınandı.

### P3-T12b3c — Teslim geçmişi, tekrar ve otomatik durdurma
- [x] Durum
- Bağımlılık: P3-T12b3c1, P3-T12b3c2
- Referans: §2.11, `07 §5`
- Dosyalar: teslim geçmişi ve yeniden gönderme rotaları, endpoint durumu, owner bildirimi
- Kabul kriterleri: Geçmiş denemeler tenant kapsamında listelenir. Yeniden gönderim ayrı kayıttır. Üst üste on başarısız teslim endpoint'i durdurur ve sahibi bilgilendirilir.

### P3-T12b3c1 — Teslim geçmişi ve yeniden gönderme API'si
- [x] Durum
- Bağımlılık: P3-T12b3b
- Referans: §2.11, `07 §5.1`, ADR 0403
- Dosyalar: teslim yönetim rotaları, replay kayıt bağı ve PostgreSQL testleri
- Kabul kriterleri: Uç noktanın teslimleri sayfalanır ve denemeler okunur. Aynı hedefe açıkça yeniden gönderme ayrı teslim oluşturur. Tekrar isteği idempotenttir ve tenant sınırı korunur.
- Doğrulama: PostgreSQL testinde teslim ve deneme biçimleri, başka tenant kontrolü, eşzamanlı idempotent tekrar, işlenmekte olan teslim ve hedef değişikliği sınandı.

### P3-T12b3c2 — Tekrarlanan kalıcı hatalarda uç noktayı durdur
- [x] Durum
- Bağımlılık: P3-T12b3c1
- Referans: §2.11, `07 §5.1`, ADR 0404
- Dosyalar: kalıcı hata serisi, otomatik durdurma olayı, kuruluş sahibi bildirimi
- Kabul kriterleri: Art arda on nihai başarısızlık endpoint'i durdurur. Başarılı teslim seriyi sıfırlar. Sahibe kurulumun bildirim kanalı üzerinden bir durdurma bildirimi gider.
- Doğrulama: PostgreSQL art arda hata sayacını, başarılı teslimle sıfırlamayı ve sahibi için tek iş üretmeyi sınadı. SMTP eklentisi yerelleştirilmiş bildirimi oluşturdu.

### P3-T12c — Webhook yönetim ekranı
- [x] Durum
- Bağımlılık: P3-T12c1, P3-T12c2
- Referans: §2.11, `07 §5`
- Dosyalar: `apps/admin/src/pages/settings/webhooks/*`, SDK istemci yöntemleri ve admin çevirileri
- Kabul kriterleri: Yetkili kullanıcı endpoint ayarlarını, teslim listesini, hata durumunu ve yeniden gönderimi klavyeyle yönetir.

### P3-T12c1 — Webhook uç noktalarını düzenle
- [x] Durum
- Bağımlılık: P3-T12b
- Referans: §2.11, `07 §5.1`, ADR 0396
- Dosyalar: kuruluş ayarında endpoint listesi ve düzenleyici, SDK istemcisi, çeviriler
- Kabul kriterleri: Etkin ve arşivli endpoint'ler listelenir. Klavyeyle HTTPS hedefi, olaylar ve form kapsamı seçilir. Oluşturma anahtarını kopyaladıktan sonra etkinleştirme yapılabilir. Revizyon çakışması ekrandan yeniden okunur.
- Doğrulama: Chromium, form ve olay seçimini, anahtarı gösterme ve kapatmayı, etkinleştirme ile revizyon yenilemeyi sınadı. Canlı yerel örnek 390 ve 1440 pikselde axe ihlalsiz çalıştı.

### P3-T12c2 — Teslim geçmişi, denemeler ve yeniden gönderme ekranı
- [x] Durum
- Bağımlılık: P3-T12c1
- Referans: §2.11, `07 §5.1`, ADR 0403
- Dosyalar: teslim listesi, deneme ayrıntısı, tekrar onayı ve tarayıcı doğrulaması
- Kabul kriterleri: Durum ve yanıt kodu küçük ekranda okunur. Bitmiş teslimi tekrar kuyruğa alma, klavyeyle onaylanır. Sır ve ham gövde görüntülenmez.
- Doğrulama: Chromium, HTTP durumunu, deneme ayrıntısını ve klavyeyle onaylanan bağımsız yeniden gönderimi sınadı. On denemeli örnek geçmiş 390 ve 1440 pikselde axe ihlaline yol açmadı.

### P3-T12d — Özel ağda yetkili webhook hedefleri
- [x] Durum
- Bağımlılık: P3-T12b1
- Referans: §2.11, `02 §9`, `07 §5`, ADR 0394
- Dosyalar: kurulum yapılandırması, çekirdek webhook taşıması, worker bileşimi, Compose ve doğrulama testleri
- Kabul kriterleri: Yalnız kurulumdaki kesin HTTPS origin ve IP eşleşmeleri ile özel ağ teslimi yapılabilir. Doğrulama TLS adını ve IP sabitlemesini korur. Aynı alan adında farklı bağlantı noktası, liste dışı DNS cevabı, loopback, link-local ve metadata hedefleri engellenir. Boş liste genel ağ davranışını kullanır.
- Doğrulama: 54 hedefli yapılandırma ve taşıma testi ile dört gerçek PostgreSQL webhook testi geçti. Paketlenmiş worker izinli alıcıya imzalı TLS 1.3 isteği teslim etti. Farklı port ve sertifika adı uyuşmazlığı HTTP bağlantısı kuramadı. `pnpm verify --maxWorkers=2` ile 2060 test geçti, 230 isteğe bağlı test atlandı.

### P3-T13 — Temalar
- [x] Durum
- Bağımlılık: P3-T13a, P3-T13b, P3-T13c
- Referans: §2.12
- Dosyalar: `apps/server/src/services/themes/*`, `packages/ui/src/theme-runtime.ts`, `apps/admin/src/pages/settings/themes/*`, `apps/server/src/services/themes/css-sanitizer.ts`
- İş: tema CRUD, editör ve canlı önizleme, kontrast denetimi, özel CSS temizleyici, forma tema atama.
- Kabul kriterleri: Kötü niyetli CSS örnekleri (dış `url()`, `@import`, kapsam dışı seçici) reddedilir veya kapsama alınır (test seti).

### P3-T13a — Form CSS'ini kapsamla ve doğrula
- [x] Durum
- Bağımlılık: P3-T03
- Referans: §2.12, ADR 0395
- Dosyalar: `apps/server/src/services/themes/css-sanitizer.ts` ve testleri
- Kabul kriterleri: Her seçici form alanında kalır. URL, ağ isteyen CSS işlevleri, kapsam dışına çıkma, geçersiz sözdizimi ve bayt sınırı sınanır.
- Doğrulama: Node testleri yapısal sözdizimini, zararlı bildirimleri ve UTF-8 sınırını sınadı. Chromium'da çevredeki düğme ve token'lar form CSS'inden etkilenmedi.

### P3-T13b — Tema kayıtları ve forma atama
- [x] Durum
- Bağımlılık: P3-T13b1, P3-T13b2
- Referans: §2.12, `03 §5`
- Dosyalar: tema tabloları, tema API'si ve runtime tema bileşimi
- Kabul kriterleri: Tenant teması doğrulanır, forma atanır ve yayınlanan forma sunulur. Eski form ve tenant paletleri çalışır.

### P3-T13b1 — Yayındaki formda güvenli tema stilini uygula
- [x] Durum
- Bağımlılık: P3-T13a
- Referans: §2.3, §2.12, `07 §4.5`, ADR 0398
- Dosyalar: doldurma bootstrap'ı, runtime tema uygulaması, `packages/ui/src/theme-runtime.ts` ve tarayıcı entegrasyonu
- Kabul kriterleri: Atanmış temanın doğrulanan özel CSS'i nonce ile yalnız form alanına uygulanır. Eski paletler çalışır. Geçersiz CSS veya bir eklentinin tema gövdesine eklediği CSS kullanılmaz.
- Doğrulama: PostgreSQL ve Chromium ile tek sayfa ve adımlı formlar sınandı. Geçerli stil nonce taşıdı. Belge başlığı, önceki palet ve geçersiz CSS senaryosu doğrulandı.

### P3-T13b2 — Tema CRUD ve forma atama
- [x] Durum
- Bağımlılık: P3-T13b2a, P3-T13b2b
- Referans: §2.12, `03 §5`
- Dosyalar: tema yönetim API'si, form atama yolu, gerekli migration ve PostgreSQL testleri
- Kabul kriterleri: Tenant temasını düzenler ve yalnız kendi formuna atar. Forma tema ataması sonraki form açılışında görünür. Eski form sürümü verisi korunur.

### P3-T13b2a — Kuruluş tema kayıtları
- [x] Durum
- Bağımlılık: P3-T13b1
- Referans: §2.12, `03 §5`, `07 §4.5.1`, ADR 0400
- Dosyalar: tema yönetim API'si, paylaşılan tema şeması, migration ve PostgreSQL testleri
- Kabul kriterleri: Yetkili kullanıcı palet, yazı tipi, yerleşim ve CSS ile tema oluşturur, günceller ve arşivden çıkarır. Geçersiz CSS kaydedilmez. Başka kuruluşun temaları erişilemez.
- Doğrulama: PostgreSQL çağrıları yetki, RLS, CSS önizlemesi, oluşturma tekrarı, eski revizyon ve arşivden dönmeyi sınadı.

### P3-T13b2b — Forma tema seçimi ve tema görselleri
- [x] Durum
- Bağımlılık: P3-T13b2b1, P3-T13b2b2
- Referans: §2.12, `03 §5`, ADR 0400
- Dosyalar: form tema seçimi, güvenli logo ve arka plan erişimi, PostgreSQL testleri
- Kabul kriterleri: Form düzenleyicisi etkin temaları seçebilir. Arşivlenmiş tema yeni forma atanamaz. Logo ve arka plan kendi tenant'ındaki doğrulanmış görsel kaydından alınır. Var olan form yayınının sürümü korunur.

### P3-T13b2b1 — Form kapsamındaki tema seçenekleri
- [x] Durum
- Bağımlılık: P3-T13b2a
- Referans: §2.12, `07 §4.5.1`, ADR 0402
- Dosyalar: form tema seçenekleri ve metadata rotaları, PostgreSQL testleri
- Kabul kriterleri: Form düzeyinde düzenleme izni olan üyeye etkin tema adları ve var olan seçim sunulur. Arşivli temaya yeni atama ve tenant dışı tema reddedilir. Yayın sürümü değişmez.
- Doğrulama: Form düzenleyicisinin tema yönetim izni olmadan atama yapabildiği, tenant dışı ve arşivli tema atamasının engellendiği ve sürümün korunduğu PostgreSQL testinde doğrulandı.

### P3-T13b2b2 — Logo ve arka plan dosyaları
- [x] Durum
- Bağımlılık: P3-T13b2b2a, P3-T13b2b2b
- Referans: §2.12, `03 §5`, ADR 0400
- Dosyalar: tema görseli yükleme, doğrulama ve imzalı runtime erişimi
- Kabul kriterleri: Tema için doğrulanan özel görseller atanabilir. Doldurana yalnız formun etkin tema görsellerinin kısa ömürlü bağlantısı verilir.

### P3-T13b2b2a — Özel tema görseli yükleme ve ilişkilendirme
- [x] Durum
- Bağımlılık: P3-T13b2b1
- Referans: §2.12, `07 §4.5.1`, ADR 0405
- Dosyalar: paylaşılan görsel doğrulaması, tema medya rotaları, tema yaması ve PostgreSQL testleri
- Kabul kriterleri: PNG, JPEG ve WebP yüklemeleri özel depoya yazılır. Tema sahibi, aynı tenant ve tema kapsamındaki doğrulanmış görseli logo veya arka plan olarak seçebilir.
- Doğrulama: PostgreSQL yerel depolama, metadata temizliği, idempotent yükleme, karantina, imzalı önizleme ve tema sahipliği senaryolarını sınadı. Mevcut form medyası testleri geçti.

### P3-T13b2b2b — Doldurma belgesinde güvenli tema görselleri
- [x] Durum
- Bağımlılık: P3-T13b2b2a
- Referans: §2.12, `07 §4.5`, ADR 0405
- Dosyalar: tema bootstrap sunumu, dolduran medya yetkisi ve tarayıcı çizimi
- Kabul kriterleri: Dolduran oturumu, formun atanmış temasındaki logo ve arka planı gösterir. Başka tema veya ilişkisiz dosyaya erişim yoktur. Tema değişince eski görsel güncellenir.
- Doğrulama: Chromium seçilmiş logoyu ve arka planı imzalı medya yolundan çizdi. Aynı temadaki başka bir dosya için oturum isteği 404 aldı. Özel form medyası testleri geçti.

### P3-T13c — Tema editörü ve canlı önizleme
- [x] Durum
- Bağımlılık: P3-T13c1, P3-T13c2
- Referans: §2.12
- Dosyalar: admin tema ekranları, SDK tema uçları ve `packages/ui/src/theme-runtime.ts`
- Kabul kriterleri: Tema alanları klavyeyle düzenlenir. Canlı önizleme, kontrast ve özel CSS doğrulamasını gösterir.

### P3-T13c1 — Tema editörü, kontrast ve form seçimi
- [x] Durum
- Bağımlılık: P3-T13b2b1
- Referans: §2.12, `07 §4.5.1`
- Dosyalar: tema ayar ekranı, form ayrıntısındaki tema seçimi, SDK ve tarayıcı testleri
- Kabul kriterleri: Palet, yazı ve yerleşim değişiklikleri önizlemede görünür. Kontrast uyarısı ve doğrulanmış CSS ile tema kaydedilebilir ve formda seçilebilir.
- Doğrulama: Chromium, klavye sekmelerini, açık/koyu örneği, kontrast uyarısını, geçersiz CSS engelini ve form atamasını sınadı. Canlı preview 390 ve 1440 pikselde axe ihlali olmadan temayı yayımdaki forma uyguladı.
- Tasarım: Düzenleyici renk, yerleşim ve CSS sekmelerini kullanır. Önizleme açık ve koyu paleti gösterebilir. Metin/arka plan ve düğme çifti için [WCAG 2.2 §1.4.3](https://www.w3.org/TR/WCAG22/#contrast-minimum) 4,5:1 eşiği uyarı olarak gösterilir. CSS önizlemesi kaydetme işlemi yapmadan doğrulama rotasından alınır.

### P3-T13c2 — Tema görsellerini düzenle ve önizle
- [x] Durum
- Bağımlılık: P3-T13c1, P3-T13b2b2
- Referans: §2.12
- Dosyalar: görsel seçme ve yükleme arayüzü, tema önizlemesi
- Kabul kriterleri: Yönetici logo ve arka plan görselini yükleyebilir, önizleyebilir ve atayabilir. Mobil ve klavye işlemleri çalışır.
- Doğrulama: Chromium, yükleme, klavye seçimi, önizleme, kaydetme ve seçimi kaldırmayı sınadı. Yerel Docker kurulumunda gerçek dosyalar 390 ve 1440 pikselde düzenleyicide ve yayımlanmış formda axe ihlali olmadan çizildi.
- Tasarım: Kaydedilmiş temanın Görseller sekmesi logo ve arka plan için aynı özel görsel kütüphanesini açar. Taranan görsel hazır olduğunda seçilebilir. Seçim canlı örneğe uygulanır ve tema kaydedildiğinde yayımdaki formun sonraki açılışına yansır. Arka plan görseli seçiliyken kontrast göstergesi paletin renklerini ölçer.

### P3-T14 — Custom domain
- [x] Durum
- Bağımlılık: P3-T14a, P3-T14b, P3-T14c
- Referans: §2.13
- Dosyalar: `apps/server/src/services/domains/*`, `deploy/caddy/Caddyfile`, `apps/docs/content/deploy/custom-domains.md`
- İş: domain CRUD, DNS/HTTP doğrulaması, host tabanlı tenant çözümleme, `ask` ucu, dokümantasyon.
- Kabul kriterleri: Caddy'li compose örneğinde doğrulanmış domain'de form açılır, doğrulanmamışta TLS verilmez.

### P3-T14a — Alan adı kayıtları ve sahiplik doğrulaması
- [x] Durum
- Bağımlılık: P3-T14a1, P3-T14a2
- Referans: §2.13, `03 §3`, `07 §4.5.2`
- Kabul kriterleri: Yetkili kullanıcı kendi tenant'ında alan adı kaydeder ve sahipliği DNS veya HTTP ile doğrular.

### P3-T14a1 — Alan adı kaydı ve plan sınırı
- [x] Durum
- Bağımlılık: P3-T03
- Referans: §2.13, `03 §3`, `07 §4.5.2`, ADR 0406
- Dosyalar: tenant alan adı tablosu, yönetim rotaları, PostgreSQL testleri
- Kabul kriterleri: Unicode hostname normalleştirilir. Etkin alan adı tek tenant'a aittir. Plan kotası eşzamanlı yazımlarda korunur. Arşivleme geri alınabilir ve doğrulama özetiyle sır tenant kapsamındadır.
- Doğrulama: PostgreSQL entegrasyonu, eşzamanlı kota, tenant ve sır ayrımı, normalize idempotency, güncel ETag, global rezervasyon ve yeni kanıtla geri açmayı sınadı.

### P3-T14a2 — DNS ve HTTP sahiplik doğrulaması
- [x] Durum
- Bağımlılık: P3-T14a1
- Referans: §2.13, `07 §4.5.2`
- Dosyalar: DNS/HTTP kanıt kontrolü, tenant yönetim doğrulama rotası
- Kabul kriterleri: Doğru ve güncel kanıt alan adını doğrular. Bağlantı yalnız sabit kamuya açık hedefe gider. Etkin kayıt eski revizyonla doğrulanamaz.
- Doğrulama: TXT parçaları ve HTTP yanıtı yerel testlerde doğrulandı. PostgreSQL testi, eski kanıtı reddetti, bekleyen kontrolle eşzamanlı arşivlemeyi tamamladı ve yalnız güncel kayda doğrulama olayı yazdı.

### P3-T14b — Doğrulanmış host ve TLS yetkisi
- [x] Durum
- Bağımlılık: P3-T14b1, P3-T14b2, P3-T14b3
- Referans: §2.13, `07 §3`
- Dosyalar: host çözümlemesi, runtime kısıtları, Caddy ask ucu ve entegrasyon
- Kabul kriterleri: Alan adı yalnız bağlı tenant'ın form yollarını açar. Caddy ask yalnız doğrulanmış etkin hostname için başarılı yanıt verir.

### P3-T14b1 — Caddy için özel TLS izin dinleyicisi
- [x] Durum
- Bağımlılık: P3-T14a
- Referans: §2.13, ADR 0409
- Dosyalar: özel TLS sorgusu, sunucu yaşam döngüsü, yapılandırma ve PostgreSQL testi
- Kabul kriterleri: Ana HTTP portu ask ucunu açmaz. İç dinleyici yalnız doğrulanmış, arşivlenmemiş ve etkin tenant'a ait hostname için 200 döndürür.
- Doğrulama: PostgreSQL testi bekleyen, arşivli ve askıdaki alan adlarını reddetti. Dinleyici testi TLS sorgusunun genel portta kapalı olduğunu ve iki portun birlikte kapandığını doğruladı.

### P3-T14b2 — Tanımlı hostname ve form belge yolları
- [x] Durum
- Bağımlılık: P3-T14b1
- Referans: §2.13, `07 §3`
- Dosyalar: doğrulanmış hostname çözümü, form sayfası ve yönetim yönlendirmesi
- Kabul kriterleri: Doğrulanan hostname'de yalnız bağlı kuruluşa ait yayımlanmış form dokümanları çözülür. Yönetim ana kurulum adresine yönlendirilir.
- Doğrulama: PostgreSQL entegrasyonu kısa ve uzun form yollarını, yönetim yönlendirmesini, arşivden sonra engellemeyi ve forwarded host başlığının yetki vermediğini sınadı.
- Tasarım: Bu adım doğrulanmış host çözümünü ve belgeyi hazırlar. Kurulumdaki canlı yönlendirme, P3-T14b3 oturum ve medya kısıtlarıyla birlikte devreye alınır.

### P3-T14b3 — Özel hostta form oturumu ve medyası
- [x] Durum
- Bağımlılık: P3-T14b2
- Referans: §2.13, `07 §3`
- Dosyalar: dolduran API kapsamı, imzalı medya adresleri, gerçek Chromium testi
- Kabul kriterleri: Doğrulanan hostname'de form ve izinli dosyalar açılır, yanıt kaydedilir. Başka tenant'ın oturumu, formu veya dosyası özel host üzerinden okunamaz.
- Doğrulama: PostgreSQL ve Chromium, özel hostta yayımdaki formu ve imzalı logoyu açtı, veritabanına yanıt yazdı. Diğer tenant'ın hostunda aynı oturum kanıtı, form açışı ve dosya adresi reddedildi.

### P3-T14c — Alan adı ekranı ve ters vekil dağıtımı
- [x] Durum
- Bağımlılık: P3-T14c1, P3-T14c2
- Referans: §2.13
- Dosyalar: kuruluş ayarı, SDK uçları, Caddy Compose ve kurulum sayfaları
- Kabul kriterleri: Yönetici doğrulama kaydını kopyalar ve alan adının durumunu görür. Yerel Caddy denemesi doğrulanmış hostu açar. Nginx ve Traefik örnekleri belgelenir.

### P3-T14c1 — Caddy dağıtımı ve TLS denemesi
- [x] Durum
- Bağımlılık: P3-T14b
- Referans: §2.13, ADR 0409
- Dosyalar: `deploy/caddy/*`, `apps/docs/content/deploy/custom-domains.md`
- Kabul kriterleri: Caddy Compose kurulumu doğrulanmış hostta formu açar. Doğrulanmamış host sertifika alamaz. Nginx ve Traefik örnekleri asıl Host değerini iletir.
- Doğrulama: Ayrı yerel Compose kurulumunda Caddy'nin yerel CA zinciriyle yalnız doğrulanmış fixture hostname TLS aldı. Chromium kısa adreste demo formu açtı ve iç izin ucu genel portta 404 kaldı.

### P3-T14c2 — Kuruluş alan adı ayarları
- [x] Durum
- Bağımlılık: P3-T14b
- Referans: §2.13, `07 §4.5.2`
- Dosyalar: kuruluş ayarı, SDK uçları ve tarayıcı testi
- Kabul kriterleri: Yetkili kullanıcı alan adı ekler, TXT veya HTTP kanıtını kopyalar, doğrulama durumunu okur ve kaydı arşivden geri açabilir.
- Doğrulama: Canlı Docker uygulamasında DNS değeri panoya kopyalandı, HTTP adresi doğrulandı ve arşivden dönünce yeni kanıt üretildi. 390 ve 1440 pikselde axe ihlali görülmedi.
- Tasarım: Kuruluş Alan adları ekranı etkin ve arşivlenmiş kayıtları gösterir. Doğrulama sekmesi, DNS veya HTTP için ayrı kopyalanabilir değerler verir. Alan adı sahipliği ile ters vekilin TLS durumu ayrı gösterilir.

### P3-T15 — Embed
- [x] Durum
- Bağımlılık: P3-T15a, P3-T15b, P3-T15c
- Referans: §2.14
- Dosyalar: `packages/embed/*`, `apps/server/src/http/embed-js.ts`
- İş: web component, iframe, postMessage protokolü, popup/slider modları, `frame-ancestors`.
- Kabul kriterleri: Farklı origin'deki test sayfasında üç mod çalışır; izinsiz origin'de iframe yüklenmez.

### P3-T15a — Yayımlanmış form için gömülü görünüm
- [x] Durum
- Bağımlılık: P3-T03
- Referans: §2.14, `04 §2`, `07 §2`
- Dosyalar: genel form sayfası, yanıt CSP politikası, entegrasyon testleri
- Kabul kriterleri: Yayımlanmış genel form, izin verilen kaynakta açılır. Diğer origin'ler ve korunmuş bağlantılar çerçevelenemez. Geçersiz eski origin kayıtları erişim açmaz.
- Doğrulama: PostgreSQL ve Chromium, yalnız izinli origin içinde yayımlanmış belgeyi açtı. Normal, kapalı, token'lı ve admin yollarında çerçeve reddi korunur.

### P3-T15b — Web component ve runtime mesajları
- [x] Durum
- Bağımlılık: P3-T15a
- Referans: §2.14, ADR 0407
- Dosyalar: `packages/embed/*`, `apps/server/src/http/embed-js.ts`, runtime embed mesajları
- Kabul kriterleri: Inline, popup ve slider sunumları klavye ve mobilde açılır. Yanıt olayı yalnız bağlı formdan alınır. Dil ve izinli ön doldurma parametreleri aktarılır.
- Doğrulama: Chromium, üç modu, odak dönüşünü, kaynak pencere doğrulamasını ve yinelenen yanıt olayını sınadı. Ayrı yerel origin'deki canlı demo 390 ve 1440 pikselde axe ihlali vermedi. Mobil form gerçek yanıtı kaydedip host sayfaya sıra numarasını iletti.

### P3-T15c — Gömme ayarları ve kopyalanabilir kod
- [x] Durum
- Bağımlılık: P3-T15b
- Referans: §2.14
- Dosyalar: form düzenleme ve paylaşım arayüzü, kullanım dokümanı
- Kabul kriterleri: Form düzenleyicisi izinli kaynakları tanımlar, yönetici yayımlanmış forma ait kodu kopyalar ve host sayfada doğrular.
- Doğrulama: Canlı düzenleyicide izin kaydedilip yayımlandı. Paylaş panelinden kod kopyalandı ve yalnız izin verilen ayrı yerel kökende açıldı. 390 ve 1440 pikselde axe ihlali görülmedi.
- Tasarım: Doldurma ayarları HTTP(S) kaynaklarını satır başına kabul eder, normalleştirir ve en fazla 16 farklı kaynak kaydeder. Paylaş paneli, açık genel bağlantı için üç görünümün yapıştırılabilir HTML kodunu üretir. İzinler taslağa yazılır ve sonraki yayımla uygulamaya geçer. [Kullanım kılavuzu](../../../apps/docs/content/form-embedding.md).

### P3-T15ca — Gömme kaynağı normalizasyonunu doğrula

- [x] Durum
- Bağımlılık: P3-T15c
- Referans: §2.14
- Dosyalar: `packages/builder-core/src/client/embed-origin.test.ts`
- İş: Gömme için izinli kaynak normalizasyonuna birim testi ekle.
- Kabul kriterleri: http ve https kaynakları normalleşir. Yol, sorgu, parça, kimlik bilgisi ve geçersiz ana bilgisayar taşıyan kaynaklar reddedilir. Uzunluk sınırları uygulanır.
- Doğrulama: `packages/builder-core/src/client/embed-origin.ts` satır kapsamı %0'dan %100'e çıktı. Node ve Chromium projelerinde beş test geçti.

### P3-T16 — Dataset'ler ve veri kaynağı uçları
- [x] Durum
- Bağımlılık: P3-T16a, P3-T16b, P3-T16c, P3-T16d
- Referans: §2.15
- Dosyalar: `apps/server/src/services/datasets/*`, `apps/admin/src/pages/datasets/*`, `plugins/core-fields` (optionsSource entegrasyonu)
- İş: yükleme ve ayrıştırma (kendi CSV ayrıştırıcımız, RFC 4180), satır API'si, veri kaynağı ucu ve kapsam kısıtı, arama, builder'da dataset seçici.
- Kabul kriterleri: 100.000 satırlık dataset'te `q` araması P95 < 150 ms; şemada referans verilmeyen dataset runtime'dan okunamaz.

### P3-T16a — Dataset kaydı, kolonlar ve arşiv
- [x] Durum
- Bağımlılık: P3-T02
- Referans: §2.15, `03 §3`, `07 §4.6`, ADR 0411
- Dosyalar: dataset metadata ve sürüm tabloları, yönetim rotaları, PostgreSQL testi
- Kabul kriterleri: Anahtar tenant içinde tekildir. Satır anahtarı tanımlı kolona işaret eder. Yetkili kullanıcı dataset kaydeder, günceller ve arşivden geri açar. Arşiv satırları silmez.
- Doğrulama: PostgreSQL entegrasyonu tenant ayrımını, idempotent oluşturmayı, ETag uyuşmazlığını, sabit kolonları ve arşiv boyunca korunan satırı sınadı.

### P3-T16b — CSV ve JSON sürüm yükleme
- [x] Durum
- Bağımlılık: P3-T16b1, P3-T16b2
- Referans: §2.15, [RFC 4180](https://www.rfc-editor.org/rfc/rfc4180.html#section-2)
- Dosyalar: yükleme ayrıştırıcısı, satır sınırları, sürümlü yazım ve listeleme
- Kabul kriterleri: CSV alıntı ve çok satırlı alanları işler. CSV ve JSON kolon şemasını doğrular. Tam değiştirme ve upsert başarılı işlemde yeni sürüme geçer. Başarısız veya yinelenen yükleme kısmi değişiklik bırakmaz.

### P3-T16b1 — CSV ve JSON satır ayrıştırıcısı
- [x] Durum
- Bağımlılık: P3-T16a
- Referans: §2.15, ADR 0413
- Dosyalar: girdi ayrıştırıcıları, tip ve sınır testleri
- Kabul kriterleri: CSV alıntılar, çok satırlı alanlar ve UTF-8 başlığı işler. JSON tipleri korunur. Boş, geçersiz veya yinelenen satır anahtarı satır numarasıyla reddedilir.
- Doğrulama: Dört test alıntı, CRLF/LF, artık yıl, bilinmeyen kolon, yinelenen satır anahtarı ve 100.000 satır sınırını sınadı.

### P3-T16b2 — Atomik veri yükleme ve etkin satır listesi
- [x] Durum
- Bağımlılık: P3-T16b1
- Referans: §2.15, `07 §4.6`
- Dosyalar: sürümlü yazım, içe aktarma ve satır sayfalama rotaları
- Kabul kriterleri: Başarılı replace/upsert etkin sürümü değiştirir. Önceki sürüm saklanır. Geçersiz satır, tekrar anahtarı veya eski revizyon kısmi veri bırakmaz.
- Doğrulama: PostgreSQL testi CSV değiştirmeyi, eşzamanlı JSON upsert tekrarını, değişmeyen eski satırları, tenant ayrımını, 20 MiB sınırını ve güncel sürüme bağlı imleci sınadı.

### P3-T16c — Yayımlanmış form için dataset seçenekleri
- [x] Durum
- Bağımlılık: P3-T16c1, P3-T16c2, P3-T16c3
- Referans: §2.15, `05 §4`
- Dosyalar: dolduran seçenek rotası, seçenek denetimi ve arama performans testi
- Kabul kriterleri: Yalnız yayında referans verilen dataset ve kolonlar kullanılır. Filtre sunucuda uygulanır. 100.000 satırda seçici aramanın P95'i 150 ms altında kalır.

### P3-T16c1 — Sürümlü dataset araması
- [x] Durum
- Bağımlılık: P3-T16b
- Referans: §2.15, `03 §3`, ADR 0415
- Dosyalar: dataset arama tablosu ve sorgusu, atomik yükleme, PostgreSQL testi
- Kabul kriterleri: Yükleme ve upsert arama dizinini etkin sürümle birlikte günceller. Eski veriler göçte işlenir. Arşiv ve yabancı tenant aramada görünmez. Düz metin önek araması 100.000 kayıtta P95 < 150 ms olur.
- Doğrulama: PostgreSQL göçü eski veriyi işledi. CSV ve upsert arama sonucunu etkin sürümle güncelledi. Tenant izolasyonu, arşiv ve gerçek desen karakterleri sınandı. 100.000 satırda 30 sorgunun P95 değeri 14,49 ms ölçüldü.

### P3-T16c2 — Yayındaki alan için seçenek ucu
- [x] Durum
- Bağımlılık: P3-T16c1
- Referans: §2.15, `05 §4`, `07 §4.5`, ADR 0415
- Dosyalar: engine seçenek süzme, respondent rota ve entegrasyon testleri
- Kabul kriterleri: Oturum yalnız yayındaki alanın veri kaynağını kullanır. Filtre `$row` ve aday yanıtlarla değerlendirilir. Yanıta etiket ve değer dışında kolon girmez. Seçim, arama değiştiğinde korunur.
- Doğrulama: PostgreSQL HTTP testinde gizli alan, kaynak geçersiz kılma, arşiv ve oturum kanıtı sınandı. Geçerli önceki seçim ve sayısal değer korundu. 24 seçici HTTP aramasında, 100.000 satır üzerinde P95 35,31 ms ölçüldü. Geniş arama 1.000 seçenekle sınırlandı.

### P3-T16c3 — Runtime seçenek araması ve gönderim denetimi
- [x] Durum
- Bağımlılık: P3-T16c3a, P3-T16c3b
- Referans: §2.15, `04 §5`, `05 §4`
- Dosyalar: runtime alanı, gönderim seçenek denetimi ve Chromium testi
- Kabul kriterleri: Dolduran seçenek arar ve seçer. Gönderim güncel sürümde yalnız filtreye uyan değerleri kabul eder. Yazım sırasında sürüm değişirse doğrulama yenilenir veya gönderim güvenli biçimde reddedilir.

### P3-T16c3a — Gönderimde dataset sürümü ve seçim denetimi
- [x] Durum
- Bağımlılık: P3-T16c2
- Referans: §2.15, `07 §4.5`, ADR 0415
- Dosyalar: gönderim seçenek çözümü, dataset sürüm kilidi ve PostgreSQL testi
- Kabul kriterleri: Yalnız etkin sürümde filtreye uyan seçimler kaydedilir. Boş, silinmiş veya başka bir filtreye ait seçenekler geçerli seçim yerine kullanılamaz. Doğrulamadan sonra etkin sürüm değişirse `409` döner.
- Doğrulama: PostgreSQL HTTP testi güncel sayısal seçimi kaydetti, geçersiz türü ve başka filtreye ait seçimi reddetti. Doğrulama sonrasında sürüm değiştiğinde 409 döndü ve yeni yanıt yazılmadı.

### P3-T16c3b — Form alanından dataset araması
- [x] Durum
- Bağımlılık: P3-T16c3a
- Referans: §2.15, `04 §5`, `06 §4`, `07 §4.5`
- Dosyalar: core-fields, runtime, JS SDK ve Chromium
- Kabul kriterleri: Statik seçim davranışı korunur. Dolduran alan içinden arar, sonucu klavye veya dokunmayla seçer ve yayımlanmış formu gönderir. Son arama, eski isteğin geç dönen sonucundan etkilenmez.
- Doğrulama: Chromium geç kalan isteği iptal etti. Yerel Docker formu klavye ve dokunmayı, ülke filtresini, seçimin aramada korunmasını ve gönderimin kaydedilmesini sınadı. 390 ve 1440 pikselde axe ihlali görülmedi. Yeni ve önceki form düzenleyicileri açıldı.

### P3-T16d — Dataset yönetimi ve form düzenleyicide seçim
- [x] Durum
- Bağımlılık: P3-T16d1, P3-T16d2, P3-T16d3
- Referans: §2.15
- Dosyalar: kuruluş dataset ekranı, SDK, form editörü ve gerçek Chromium testi
- Kabul kriterleri: Yönetici CSV veya JSON yükler. Düzenleyici değer ve etiket kolonlarını seçer. Dolduran, yayımlanan formda izinli seçenekleri arayıp yanıtı gönderir.

### P3-T16d1 — Kuruluş veri seti kataloğu
- [x] Durum
- Bağımlılık: P3-T16c
- Referans: §2.15, `07 §4.6`, ADR 0416
- Dosyalar: JS SDK ve kuruluş veri seti ekranı
- Kabul kriterleri: Yönetici veri seti oluşturur, kolonları ve satır kimliğini tanımlar. Katalog etkin ve arşivlenmiş veri setlerini sayfalar. Yönetici ETag ile adı günceller ve arşivden geri açar. İlk yüklemeyle kolon biçimi sabitlenir.
- Doğrulama: Chromium, tipli sütun seçimini, ETag güncellemesini ve arşivden geri açmayı sınadı. Canlı Docker uygulaması mobilde yeni veri seti oluşturdu. Beş satırlık veri setinin kilitli sütunları 390 ve 1440 pikselde axe ihlali vermedi.

### P3-T16d2 — Dosyadan satır yükleme ve göz atma
- [x] Durum
- Bağımlılık: P3-T16d1
- Referans: §2.15, `07 §4.6`, ADR 0416
- Dosyalar: JS SDK, veri seti detay görünümü ve Chromium
- Kabul kriterleri: Yönetici CSV veya JSON seçer, tam değiştirme veya upsert modunu görür. Hatalı satır numarasıyla belirtilir. Başarılı yüklemeden sonra etkin sürüm ve satır sayfası yenilenir.
- Doğrulama: Chromium, aynı dosyanın tekrar anahtarını ve etkin sürümden devam sayfasını sınadı. Canlı Docker uygulaması hatalı satırı reddetti, CSV ile sürüm 1 ve JSON upsert ile sürüm 2 oluşturdu. 390 ve 1440 pikselde axe ihlali görülmedi.

### P3-T16d3 — Form düzenleyicide veri kaynağı seçimi
- [x] Durum
- Bağımlılık: P3-T16d3a, P3-T16d3b
- Referans: §2.15, `04 §6.2`, `07 §4.6`, ADR 0416
- Dosyalar: form düzenleyici alan seçenekleri, yayın denetimi ve gerçek tarayıcı testi
- Kabul kriterleri: Düzenleyici seçili seçenekli alana etkin veri seti ve geçerli etiket/değer kolonları atar. Yayın denetimi eksik ve arşivlenmiş kaynakları gösterir. Dolduran arar ve yayımlanmış formda yanıtı kaydeder.

### P3-T16d3a — Yayın sırasında dataset bağını doğrulama
- [x] Durum
- Bağımlılık: P3-T16d2
- Referans: §2.15, `07 §4.4`, ADR 0416
- Dosyalar: dataset bağ denetimi, taslak kontrolü, yayın, PostgreSQL testi
- Kabul kriterleri: Yabancı, eksik, arşivlenmiş veya uyumsuz kolonlu kaynak yayınlanamaz. Hata, kaynağı kullanan alanı ve ilgili özelliği gösterir. Geçerli kaynakla yayın tamamlanır.
- Doğrulama: PostgreSQL, aynı anahtarlı yabancı veri setini, uyumsuz değer ve etiket kolonlarını ve arşivlenmiş kaynağı reddetti. Etkin kaynakla yayın oluşturuldu.

### P3-T16d3b — Seçenek kaynak seçicisi ve canlı yayın
- [x] Durum
- Bağımlılık: P3-T16d3a
- Referans: §2.15, `04 §6.2`, ADR 0416
- Dosyalar: kuruluş düzenleyicisi, builder-react seçenek paneli ve Chromium
- Kabul kriterleri: Kullanıcı özel anahtar yazmadan veri setini ve uyumlu sütunları seçer. Statik seçeneklerine geri dönebilir. Düzenleyiciden yayımlanan form gerçek kaynakla yanıt kaydeder.
- Doğrulama: Chromium, uyumlu kolon listesini ve statik seçenekleri geri getirmeyi sınadı. Canlı düzenleyici JSON ile güncellenen veri setini seçip formu yayımladı. Mobil form güncel etiketi buldu ve yanıtı kaydetti.

### P3-T17 — GDPR talepleri ve retention
- [x] Durum
- Bağımlılık: P3-T08, P3-T17a, P3-T17b, P3-T17c, P3-T17d, P3-T17e, P3-T17f
- Referans: §2.16
- İş: talep oluşturma ve işleme, export ZIP, anonimleştirme, retention işi.
- Kabul kriterleri: Anonimleştirme sonrası e-posta ile arama sonuç döndürmez; dosyalar depolamadan silinmiştir.

### P3-T17a — Kuruluşun kişisel veri taleplerini kaydet
- [x] Durum
- Bağımlılık: P3-T08c2
- Referans: §2.16, `03 §10`, `06 §6`, `07 §4.6`, ADR 0461
- Dosyalar: tenant RLS migration, GDPR talep uçları, JS SDK, olay kataloğu ve PostgreSQL senaryosu
- Kabul kriterleri: Kuruluş yetkilisi talep açar ve sayfalı kayıtları görür. Aynı işlem anahtarı tek kayıt bırakır. Farklı kuruluşun kayıtları alınamaz. E-posta özeti tenantla sınırlıdır ve açık adres olay ile API yanıtında bulunmaz.
- Doğrulama: Üç PostgreSQL senaryosu ve dokuz çekirdek testi geçti. 60 tablonun zorunlu tenant RLS denetimi geçti. Paketlenmiş Docker önizlemesinde SDK aynı örnek isteği iki kez gönderdi, sayfalı geçmiş tek kayıt döndürdü ve adres yanıtta bulunmadı. `pnpm verify --maxWorkers=2` 2077 başarılı, 234 isteğe bağlı test atlandı.

### P3-T17b — Özgün yayındaki veri sahiplerini eşleştir
- [x] Durum
- Bağımlılık: P3-T17a
- Referans: §2.16, `04 §6.1, §7`, ADR 0461, ADR 0462
- Dosyalar: GDPR eşleştirme servisi, tarama indeksleri ve PostgreSQL senaryosu
- Kabul kriterleri: E-posta, `respondent_email` ve özgün yayındaki e-posta alanlarından eşleşir. Tekrarlayan alanlar desteklenir. Başka kuruluşun yanıtı ve serbest metindeki adres eşleşmez. Gelen kutusundan gizlenmiş kalıcı kayıt taranır. Anonimleştirilmiş kayıt dışarıda kalır. Sonuç tek okunabilir PostgreSQL anlık görüntüsünde sınırlı bellekle sayfalanır.
- Doğrulama: Dört PostgreSQL senaryosu eski yayın, tekrar grubu, çift eşleşmenin tek satırı, saklanan gizli kayıt ve başka kuruluş sınırını doğruladı. Eşzamanlı eklenen yanıt anlık görüntüye girmedi. Bozuk yayın ve yanlış gizli adres reddedildi. `pnpm verify --maxWorkers=2` 2077 başarılı, 235 isteğe bağlı test atlandı.

### P3-T17c — Veri erişim talebinin özel ZIP dosyasını oluştur
- [x] Durum
- Bağımlılık: P3-T17c1, P3-T17c2, P3-T17c3
- Referans: §2.16, `07 §4.6`
- Kabul kriterleri: İş yalnız eşleşen yanıtları ve erişilebilir temiz dosyalarını ZIP yapar. Yetkilinin bağlantısı en geç yedi gün içinde kapanır. Hatalı veya yinelenen iş tutarlı sonuç verir.

### P3-T17c1 — ZIP içindeki tablolar için JSON seçeneği
- [x] Durum
- Bağımlılık: P3-T10
- Referans: §2.9, §2.16, ADR 0463
- Dosyalar: exports-core ZIP ve JSON yazıcıları, eklenti paketi ve testleri
- Kabul kriterleri: `tableFormat: 'json'` ile ana tablo ve devam tabloları JSON olarak yazılır. Temiz ekler aynı ZIP akışına eklenir. Varsayılan CSV ve BOM davranışı korunur.
- Doğrulama: 16 eklenti testi JSON, CSV, ek baytları ve ZIP64 dizinini sınadı. İki PostgreSQL senaryosu paketlenmiş 0.2.0 eklentisi ile mevcut ek dışa aktarma ve kişisel veri eşleştirme akışını doğruladı. `pnpm verify --maxWorkers=2` 2078 başarılı, 235 isteğe bağlı test atlandı.

### P3-T17c2 — Erişim ZIP işini özel depoda hazırla
- [x] Durum
- Bağımlılık: P3-T17c2a, P3-T17c2b
- Referans: §2.16, `03 §10`, `07 §4.6`, ADR 0464
- Kabul kriterleri: Yetkili bir erişim kaydını işleme alır. İş özgün yanıtların verisini ve doğrulanmış ekleri özel ZIP yapar. Eşzamanlı veya yeniden denenen iş tek tamamlanmış dosya üretir. İstek ve tamamlanma denetimi özel veri içermez.

### P3-T17c2a — Özgün yanıtları ve temiz ekleri ZIP'e yaz
- [x] Durum
- Bağımlılık: P3-T17b, P3-T17c1
- Referans: §2.9, §2.16, ADR 0464
- Dosyalar: GDPR ZIP yazıcısı, özgün eşleştirme anlık görüntüsü, paket ve PostgreSQL senaryosu
- Kabul kriterleri: Özel arşiv `responses.json` ve eşleşen yanıtlara ait doğrulanmış temiz ekleri içerir. Satırlar ve ekler aynı anlık görüntüde seçilir. Arşiv sınırlı bellekle yazılır. Bozuk ek tamamlanmış çıktı üretmez.
- Doğrulama: Üç gerçek PostgreSQL senaryosu paketlenmiş ZIP yazıcısı, özgün eşleştirme ve mevcut ek dışa aktarmasını sınadı. Kimliği eşleşen temiz ek arşivde bulunurken farklı yanıt ve reddedilmiş ek dışarıda kaldı. Aynı boyutlu bozuk dosya tamamlanmış ZIP oluşturmadı. `pnpm verify --maxWorkers=2` 2078 başarılı, 236 isteğe bağlı test atlandı.

### P3-T17c2b — Erişim paketini iş kuyruğundan üret
- [x] Durum
- Bağımlılık: P3-T17c2a
- Referans: §2.16, `03 §10`, `06 §6`, `07 §4.6`, ADR 0464
- Dosyalar: GDPR iş kuyruğu, hazırlama API ve SDK ucu, işlem durumları, kurulu sunucu ve PostgreSQL senaryosu
- Kabul kriterleri: Yetkili kayıtlı erişim isteğini işleme alır. Kuyruk tekrarında tek tamamlanmış dosya görünür. İş başlamadan ve kayıt yayımlanmadan önce izin doğrulanır. Hata durumda görünür ve olaylarda özel veri bulunmaz.
- Doğrulama: Dört PostgreSQL senaryosu ve tenant RLS kapısı geçti. Eşzamanlı hazırlama ve iş çalıştırma tek dosya bıraktı. Ek okunurken kaldırılan izin paketin yayımlanmasını engelledi. Canlı Docker kuyruğu örnek talebi 501 baytlık tek ZIP ve yedi günlük süreyle bitirdi. `pnpm verify --maxWorkers=2` 2078 başarılı, 236 isteğe bağlı test atlandı.

### P3-T17c3 — Yetkiliye süreli özel indirme alanı aç
- [x] Durum
- Bağımlılık: P3-T17c2
- Referans: §2.16, `07 §4.6`, ADR 0465
- Dosyalar: GDPR indirme uçları, özel dosya imzası, JS SDK ve PostgreSQL senaryosu
- Kabul kriterleri: Aynı kuruluşun etkin yetkilisi tamamlanan ZIP dosyasını indirebilir. İmza, erişim yetkisi ve yedi günlük süre her indirmede doğrulanır. Özel ZIP genel dosya rotasından alınamaz. Tek bayt aralığı desteklenir.
- Doğrulama: 90 birim ve üç PostgreSQL testi geçti. Yetki iptali, kuruluş sınırı, süre, imza ve bayt aralığı sınandı. Canlı Docker önizlemesi oturumlu istekle örnek ZIP’i `200` olarak verdi ve oturumsuz isteği `401` ile karşıladı. `pnpm verify --maxWorkers=2` 2079 başarılı, 236 isteğe bağlı test atlandı.

### P3-T17d — Kuruluş gizlilik ekranından kayıt ve çıktı
- [x] Durum
- Bağımlılık: P3-T17c
- Referans: §2.16, `07 §4.6`, ADR 0466
- Dosyalar: kuruluş ayarları gizlilik sayfası, yetkili gezinme, TR/EN metinler ve Chromium
- Kabul kriterleri: Yetkili, gizlilik ekranından talep kaydeder, durumunu izler ve erişim paketini indirir. Sayfalı geçmiş e-posta adresini göstermez. Hata, biten süre ve boş geçmiş kullanıcıya açıklanır. Mobil tarayıcı ve izin senaryoları doğrulanır.
- Doğrulama: İki Chromium ve 31 SDK testi geçti. 390 piksel canlı Docker ekranından talep kaydı, kuyruğun tamamlanması ve gerçek ZIP indirme çalıştı. Dialog ve sayfa WCAG denetimleri geçti, yatay taşma oluşmadı. Yetkisiz oturumda sayfa açılmadı. `pnpm verify --maxWorkers=2` 2081 başarılı, 236 isteğe bağlı test atlandı.

### P3-T17e0 — Veri kaldırma kararlarının kapsamını belirle
- [x] Durum
- Bağımlılık: P3-T05, P3-T09c, P3-T17b
- Referans: §2.16, `03 §6, §10`, `04 §4`, ADR 0471 ve ADR 0472
- Kabul kriterleri: İnsan onayına sunulan iki karar veri kapsamını, güncel yetkiyi, tekrar davranışını ve korunacak denetim izini tanımlar.
- Doğrulama: Yanıt, oturum, doğrulama, düzeltme, not, dosya ve arşiv sahipliği sözleşmeleri incelendi. İki karar kendi ADR kaydında önerildi. `pnpm verify --maxWorkers=2` 2082 başarılı, 236 isteğe bağlı test atlandı.

### P3-T17e — Onaylı anonimleştirmeyi uygula
- [x] Durum
- Bağımlılık: P3-T17e1, P3-T17e2
- Referans: §2.16, `03 §6, §10`, ADR 0471
- Kabul kriterleri: Yetkili anonimleştirmeden sonra e-posta ve kişi değerleri aramada görünmez. Kapsamdaki özel dosyalar kaldırılır ve tanımlı denetim kaydı korunur.

### P3-T17e1 — Anonimleştirme kapsamı, iş ve API
- [x] Durum
- Bağımlılık: P3-T08, P3-T17b, P3-T17e0
- Referans: §2.16, `03 §6, §10`, `07 §4.6`, ADR 0471
- Kabul kriterleri: Yalnız açıkça onaylanan, değişmemiş kuruluş kapsamı işlenir. Yazım ve dosya erişiminin kapanması tek işlemdir. Başarısız dosya silme yeniden denenebilir ve tamamlanma denetlenir.
- Doğrulama: PostgreSQL üzerinde güncel yetki, kuruluş ve revizyon sınırı, eski kuyruk kopyalarının temizliği, paylaşılan oturum, kesintili dosya silme ve denetim izi doğrulandı. Eşzamanlı arşiv ve dışa aktarma testleri eski çıktının yayımlanmasını engelledi. 42 hedef test ve 61 tablo izolasyonu geçti.

### P3-T17e2 — Gizlilik ekranında kapsam ve onay
- [x] Durum
- Bağımlılık: P3-T17e1, P3-T17d
- Referans: §2.16, `07 §4.6`, ADR 0471
- Kabul kriterleri: Kuruluş yetkilisi kapsamı görür, işlemi onaylar ve durumunu takip eder. İptal, değişmiş kapsam ve yeniden deneme anlaşılır ve klavyeyle kullanılabilir.
- Doğrulama: Dört Chromium testi kapsam, iptal, revizyon çakışması, yeniden deneme ve iş durumunu kapsadı. Ayrı Docker kurulumunda 390 ve 1440 pikselde gönderilen yanıtlar anonimleştirildi, özel ek bağlantıları kapandı ve tek tamamlanma kaydı doğrulandı. Axe ihlali bulunmadı. `pnpm verify --maxWorkers=2` ile 2088 test geçti.

### P3-T17f — Onaylı saklama sürelerini uygula
- [x] Durum
- Bağımlılık: P3-T17e, P3-T17e0
- Referans: §2.16, `04 §4`, ADR 0472
- Kabul kriterleri: Düzenleyici kuralı taslağa kaydeder ve yayımlamadan önce etkisini gösterir. Etkin kural yalnız süresi dolan yanıtları seçer. İş yeniden denenebilir ve kuruluş sınırında kalır. Uygulanan kural ve sonuç denetimde görünür.
- Doğrulama: PostgreSQL senaryosu süre sınırını, değişen yayını, askıdaki kuruluşu, dosya deposundan yeniden denemeyi, örnek belge ilişkisini ve tek denetim kaydını doğruladı. Paketlenmiş düzenleyici 1440 pikselde kuralı kaydetti ve yayımladı, 390 pikselde yeniden açtı. Yerel Docker önizlemesinde UTC 06.00 zamanlayıcısı doğrulandı. `pnpm verify --maxWorkers=2` ile 2089 test ve ayrıca dokuz hedefli PostgreSQL testi geçti.

### P3-T18 — `locale-en` ve `locale-tr`
- [x] Durum
- Bağımlılık: P3-T18a1, P3-T18a2, P3-T18b1, P3-T18b2, P3-T18c, P3-T18d, P3-T18e
- Referans: §2.17, `06 §11, §12`
- Dosyalar: `plugins/locale-en/*`, `plugins/locale-tr/*`
- İş: §2.17'deki tüm içerik; il/ilçe verisi paket içinde JSON; KVKK blok metinleri (avukat incelemesi gerektiği notuyla, şablon niteliğinde).
- Kabul kriterleri: Conformance; TCKN/VKN için bilinen geçerli/geçersiz örnek setleri; adres alanı TR seçilince il → ilçe zinciri çalışır.

### P3-T18a1 — İngilizce adres ve ABD eyalet seçenekleri
- [x] Durum
- Bağımlılık: P3-T16
- Referans: §2.17, `06 §11`, ADR 0417
- Dosyalar: `plugins/locale-en` adres katkıları, mesajlar ve statik veri kaynağı, genel adres biçiminin çözümü
- Kabul kriterleri: ABD biçimi USPS koduyla adres saklar. Statik eyalet kaynağı kararlı kod ve etiket döndürür. İngilizce katkılar sunucu ve runtime girişlerinde uyumludur.
- Doğrulama: Dört hedefli test ve eklenti conformance başarılı. `pnpm verify --maxWorkers=2` 1986 başarılı, 221 isteğe bağlı test atlandı.

### P3-T18a2 — Varsayılan telefon kataloğu
- [x] Durum
- Bağımlılık: P3-T18a2a, P3-T18a2b
- Referans: §2.17, `06 §11`
- Kabul kriterleri: Ulusal numara biçimleri kaynaklarıyla paketlenir. Yerel eklenti kendi ülkesinin varsayılanını geçersiz kılabilir.

### P3-T18a2a — Kuzey Amerika ortak numaralandırma planı
- [x] Durum
- Bağımlılık: P3-T18a1
- Referans: §2.17, `06 §11`, ADR 0423
- Dosyalar: `plugins/locale-en` telefon metadatası ve conformance
- Kabul kriterleri: NANP ülkeleri ve bölgeleri kendi yayımlanmış alan kodlarıyla seçilebilir. ABD ve Kanada için mevcut biçim ve eski yanıtlar korunur.
- Doğrulama: 25 bölge ve örnek numara, çapraz bölge ve eski biçim için iki hedef test geçti. Conformance ve `pnpm verify --maxWorkers=2` (2001 başarılı, 221 isteğe bağlı test atlandı) yeşil.

### P3-T18a2b — Uluslararası numara biçimleri
- [x] Durum
- Bağımlılık: P3-T18a2a
- Referans: §2.17, `06 §11`, ADR 0424
- Dosyalar: `plugins/locale-en` telefon kataloğu ve kaynak kaydı
- Kabul kriterleri: `+1` dışındaki coğrafi numaralandırma bölgeleri doğrulanmış çağrı kodu, ulusal biçim ve örnekle katalogda yer alır.
- Doğrulama: Katalog 245 bölgeyi kapsıyor. Tüm yeni bölgelerin paket örnekleri ortak sınırlı eşleyicide doğrulandı. Eklenti uygunluğu ve paket lisans içeriği kontrol edildi. Canlı 390 piksel demoda beş ülke listelendi ve Japonya örneği uluslararası biçimde kaydedildi. Axe ihlali ve yatay taşma görülmedi. `pnpm verify --maxWorkers=2` ile 2061 test geçti.

### P3-T18b1 — Türk kimlik, vergi ve IBAN biçimleri
- [x] Durum
- Bağımlılık: P3-T16
- Referans: §2.17, `06 §12`, ADR 0418
- Dosyalar: `plugins/locale-tr` çekirdek alan ve doğrulama katkıları
- Kabul kriterleri: TCKN ve VKN yerel biçim ve kontrol basamağıyla doğrulanır. TR IBAN ülke biçimine uyar. WFX fonksiyonları tarayıcı ve sunucuda aynı sonucu verir.
- Doğrulama: Dört hedefli biçim ve checksum testi, eklenti conformance, gerçek PostgreSQL organizasyon kurulumu ve `pnpm verify --maxWorkers=2` (1990 başarılı, 221 isteğe bağlı test atlandı) geçti.

### P3-T18b2 — Türk adresi, telefon ve il/ilçe verisi
- [x] Durum
- Bağımlılık: P3-T18b1
- Referans: §2.17, `06 §11`, ADR 0419
- Dosyalar: Türkçe adres/telefon katkıları, il/ilçe veri kaynağı ve kaynak kaydı
- Kabul kriterleri: İl/ilçe verisi paket içinde ve kararlı kodlardadır. İlçe sorgusu yalnız seçilen ile ait seçenekleri verir.
- Doğrulama: 81 il, 973 benzersiz ilçe seçeneği ve 51 merkez kaydı yedi eklenti testiyle sınandı. Eklenti conformance, dağıtım imajı ve `pnpm verify --maxWorkers=2` (1993 başarılı, 221 isteğe bağlı test atlandı) geçti. Canlı demoda TCKN geri bildirimi, başında sıfır olan VKN, WFX koşulu ve başarılı mobil gönderim doğrulandı.

### P3-T18c — KVKK aydınlatma ve açık rıza blokları
- [x] Durum
- Bağımlılık: P3-T18b1
- Referans: §2.17, `06 §12`, ADR 0421
- Dosyalar: ayrı KVKK blok şablonları ve conformance
- Kabul kriterleri: Aydınlatma ve rıza bağımsızdır. İkisi de kuruluşa uyarlanacak ayrı şablonlar olarak işaretlenir.
- Doğrulama: Üç şablon testi, eklenti conformance, dağıtım imajı ve `pnpm verify --maxWorkers=2` (1996 başarılı, 221 isteğe bağlı test atlandı) geçti. Canlı düzenleyiciden iki blok ayrı eklendi. Taslak dört bilgi bileşeni ve işaretlenmemiş, isteğe bağlı bir rıza kutusu içerdi.

### P3-T18d — Adres denetiminde bağlı seçenekler
- [x] Durum
- Bağımlılık: P3-T18d1, P3-T18d2
- Referans: §2.17, `06 §11`, `07 §4.5`, ADR 0422
- Kabul kriterleri: ABD eyalet seçimi ve TR il → ilçe ilişkisi yayımlanmış formda çalışır. Ülke veya il değiştiğinde artık geçerli olmayan seçim temizlenir.

### P3-T18d1 — Kilitli adres seçenekleri ve ortak alan doğrulaması
- [x] Durum
- Bağımlılık: P3-T18a1, P3-T18b2
- Referans: `04 §4`, `06 §11`, ADR 0422
- Dosyalar: locale metadata şeması ve SDK, ülke kaynakları, adres alanı doğrulaması
- Kabul kriterleri: Kararlı seçenekler sunucu ve tarayıcı tarafından sürümü kilitli aynı ülke katkısından okunur. Yanlış ilçe-il ilişkisi doğru bileşen yolunda reddedilir, mevcut serbest metin adresleri davranışlarını korur.
- Doğrulama: Dört dosyada 11 hedef test, iki ülke eklentisinin conformance denetimi ve SDK API raporu geçti. `pnpm verify --maxWorkers=2` 1999 başarılı, 221 isteğe bağlı test atlandı.

### P3-T18d2 — Düzenleyici, mobil adres denetimi ve gönderim
- [x] Durum
- Bağımlılık: P3-T18d1
- Referans: `04 §4`, `06 §11`, `07 §4.5`, ADR 0422
- Dosyalar: adres denetimi, düzenleyici ayarı ve tarayıcı testi, PostgreSQL gönderim denemesi
- Kabul kriterleri: Yeni adres alanlarında seçenekler önerilir, düzenleyici eski alanlarda elle etkinleştirmeyi destekler. Klavyeyle il ve ilçe seçilir. İl değişince ilçe, ülke değişince önceki ülke bilgileri temizlenir. Gönderimde kod, ekranda etiket görünür.
- Doğrulama: Chromium testi klavye seçimini, il/ülke değişikliğini ve okuma etiketlerini doğruladı. Gerçek düzenleyiciden açılan ayarla form yayımlandı. Mobilde California, Ankara, İstanbul ve Kadıköy seçildi. PostgreSQL üzerinde yanlış ilçeli cevap 422 ile reddedildi, geçerli cevap alındı. Üç tekrar ve axe taraması geçti. `pnpm verify --maxWorkers=2` 2000 başarılı, 221 isteğe bağlı test atlandı.

### P3-T18e — Yerel kimlik doğrulamasıyla faz kapsamını kapat
- [x] Durum
- Bağımlılık: P3-T18b1
- Referans: §2.17, `06 §12`, ADR 0420
- Dosyalar: yerel doğrulama testleri, faz kapsamı ve ADR 0420
- Kabul kriterleri: Yerel TCKN biçim ve kontrol hanesi testleri geçer. Yetkili KPS bağlantısının sonraki uygulaması için teknik sözleşme ve sentetik test erişimi gereksinimi kayıtlıdır.
- Doğrulama: Ülke paketleri ve başvuru şeması için 15 hedefli test geçti. Onaylı uzak bağlantı kapsamı ve geliştirmeye başlama koşulları ADR 0420'de saklanır.

### P3-T19 — `@wrongform/sdk` ve public API tamamlama
- [x] Durum
- Bağımlılık: P3-T12, P3-T19a, P3-T19b, P3-T19b3
- Referans: `07` (Faz 1-3 uçları)
- Kabul kriterleri: SDK ile E2E: form listele, submission'ları filtrele, durum güncelle. Üretilen API tipleri ve kullanım sayfaları dağıtımla uyumludur.

### P3-T19a — Sunucu SDK bağlantısı ve cursor sayfalama
- [x] Durum
- Bağımlılık: P3-T08d2, P3-T08e1a, P3-T12a
- Referans: `07 §1`, `§2`, `§4.4`, `§4.6`, ADR 0425
- Dosyalar: SDK HTTP taşıması, sayfalama, örnek ve PostgreSQL entegrasyonu
- Kabul kriterleri: API anahtarı ile gerçek HTTP üzerinden form listelenir, yanıt filtrelenir ve durum güncellenir. Cursor opaktır, bir sayfa yazımı hata üretirse SDK tipli hata döndürür. Tarayıcı oturumu davranışı korunur.
- Doğrulama: Gerçek PostgreSQL ve tenant API anahtarıyla HTTP entegrasyonu geçti. `pnpm verify --maxWorkers=2` 2004 başarılı, 222 isteğe bağlı test atlandı.

### P3-T19b — OpenAPI şema üretimi ve API dokümantasyonu
- [x] Durum
- Bağımlılık: P3-T19b1, P3-T19b2
- Referans: `07 §2`, `§4`, `§5`
- Dosyalar: OpenAPI tip üretici ve `apps/docs/content/api/`
- Kabul kriterleri: Canlı OpenAPI sözleşmesinden aynı girdiye her çalıştırmada aynı TypeScript tipleri üretilir. Form, yanıt ve webhook örnekleri belgelenir.

### P3-T19b1 — Gömülü JSON şemalarında özyineleme ve demetler
- [x] Durum
- Bağımlılık: P3-T19a
- Referans: `07 §2`, ADR 0426
- Dosyalar: `apps/server/src/openapi.ts`, `apps/server/src/openapi.test.ts`
- Kabul kriterleri: Kök ve iç içe `v.json()` referansları kendi birleşimine çözülür. `$defs` konumları ve `$id` kapsamı korunur. JSON Pointer özel karakterli rota, medya türü ve özellik adlarını doğru çözer. Kaydedilmiş görünümün aralık filtresi, 2020-12 demet şeması taşır.
- Doğrulama: Canlı OpenAPI’de 309 referans çözüldü. 92 referans kendi JSON birleşimine, 7 demet `prefixItems` ve `items` biçimine bağlandı. `pnpm verify --maxWorkers=2` 2005 başarılı, 222 isteğe bağlı test atlandı.

### P3-T19b2 — TypeScript üreticisi ve entegrasyon kılavuzu
- [x] Durum
- Bağımlılık: P3-T19b1
- Referans: `07 §2`, `§4`, `§5`, ADR 0427
- Dosyalar: `tooling/sdk-api/`, `apps/docs/content/api/`
- Kabul kriterleri: Aynı OpenAPI girdisinden deterministik TypeScript çıkar. Canlı form, yanıt ve webhook sözleşmeleri derlenir ve belgelenir.
- Doğrulama: Canlı OpenAPI’deki 189 işlemden üretilen 365.593 bayt deklarasyon, nesne anahtarları ters çevrilince aynı kaldı. Kılavuzdaki örnekler strict TypeScript ile derlendi. İmzalı aynı örnek olay iki kez 204 döndürdü ve bir iş kaydı oluşturdu. `pnpm verify --maxWorkers=2` 2007 başarılı, 222 isteğe bağlı test atlandı.

### P3-T19b3 — İkili indirme için SDK tip üretimi
- [x] Durum
- Bağımlılık: P3-T19b2, P3-T10c2
- Referans: `07 §2`, ADR 0456
- Dosyalar: `tooling/sdk-api/openapi-types*.ts`
- Kabul kriterleri: Yalnız medya türü bildiren OpenAPI indirme yanıtları tip üretimini durdurmaz. 200 ve 206 ikili gövdeleri `Blob` olarak derlenir.
- Doğrulama: Canlı 203 işlemden üretilen 409965 bayt deklarasyon iki üretimde aynı kaldı ve strict TypeScript ile derlendi. Her iki indirme durumu `Blob` tipini aldı. `pnpm verify --maxWorkers=2` ile 2060 test geçti.

### P3-T20 — Çıkış kapısı E2E senaryosu
- [x] Durum
- Bağımlılık: P3-T01…P3-T19, P3-T20a, P3-T20b, P3-T20c, P3-T20d
- Referans: §4
- Dosyalar: `apps/admin/test/e2e/company-form.e2e.ts`
- İş: Gerçekçi "İş başvurusu" formu (4 sayfa, dallanma, repeat ile deneyimler, CV dosyası, TCKN, il/ilçe, KVKK onayı, e-posta doğrulama) → public URL'den mobil ve masaüstü doldurma (biri yarıda bırakıp resume linkiyle devam ederek) → inbox'ta görünme, filtreleme → webhook alıcısına teslim → alındı e-postası → XLSX export.
- Kabul kriterleri: Senaryo 10 koşuda kararlı.
- Doğrulama: P3-T01…P3-T19 ve dört prova önkoşulu tamamlandı. `d2ea5b1` üretim imajında yeni bir Compose kurulumu üzerinden art arda 10 tam koşu geçti. Masaüstü ve 390 piksel mobilde 20 başvuru, 20 imzalı webhook, 20 alındı e-postası ve 10 adet iki satırlı XLSX doğrulandı.

### P3-T20a — Yayımlanabilir iş başvurusu test formunu hazırla
- [x] Durum
- Bağımlılık: P3-T01, P3-T02, P3-T03, P3-T05, P3-T07, P3-T11, P3-T18b1, P3-T18c, P3-T18d2
- Referans: §4, `04 §4–§7`, ADR 0468
- Dosyalar: `apps/admin/test/e2e/company-form.fixture.ts`, şema testi
- Kabul kriterleri: Normal içe aktarma ve yayın işlemi dört sayfayı, deneyim dalını, CV ekini, yerel TCKN kuralını, il/ilçe alanını, ayrı aydınlatma ve rıza alanlarını yükler. E-posta doğrulaması, taslaktan devam ve alındı e-postası yayında etkindir.
- Doğrulama: Şema testi ve strict TypeScript denetimi geçti. Canlı Docker önizlemesi normal form kaydı ve yayın uçlarından paketi yayımladı, yerel eklentileri kilitledi ve 390 piksel mobil formu hatasız açtı. `pnpm verify --maxWorkers=2` 2082 başarılı, 236 isteğe bağlı test atlandı.

### P3-T20b — İki tarayıcıda başvur ve taslağa geri dön
- [x] Durum
- Bağımlılık: P3-T20a, P3-T02, P3-T03, P3-T05, P3-T07, P3-T11
- Referans: §2.3, §4, ADR 0468, ADR 0469
- Dosyalar: `apps/admin/test/e2e/company-form.e2e.ts`, doldurma ve taslak durum bileşenleri
- Kabul kriterleri: Masaüstü deneyim bölümünü doldurur. Mobil dallanmayı ve e-postayla devamı kullanır. Açık adres alanındaki doğrulama mesajları ilk devam tıklamasını engellemez. İki başvuru doğrulanmış e-posta ve CV ile kaydolur.
- Doğrulama: Düzeltme öncesi mobil tıklama sırasında devam düğmesi 92 piksel yer değiştirdi. Üretim imajında iki ardışık Playwright koşusu, ilk tıklama, e-posta bağlantısına açık onay, yeni 390 piksel mobil oturumda taslak ve masaüstü deneyim dalı dahil dört başvuruyu CV ile kaydetti. `pnpm verify --maxWorkers=2` 2082 başarılı, 236 isteğe bağlı test atlandı.

### P3-T20c — Gelen kutusu, teslim ve XLSX zincirini doğrula
- [x] Durum
- Bağımlılık: P3-T20b, P3-T08e2a, P3-T10, P3-T11, P3-T12
- Referans: §4, `07 §5`, ADR 0468, ADR 0470
- Dosyalar: `apps/admin/test/e2e/company-*.e2e.ts` ve test webhook alıcısı
- Kabul kriterleri: Ayrı Compose kurulumunda iki başvuru gelen kutusunda ayırt edilir ve filtrelenir. HTTPS alıcısı iki imzalı olay alır, Mailpit iki alındıyı gösterir ve indirilen XLSX doğru iki yanıtı kapsar.
- Prova: SDK derlemesinden sonra `node apps/admin/test/e2e/company-delivery.e2e.ts 10` art arda on koşu çalıştırır. Mevcut yerel imaj `WRONGFORM_IMAGE` ile seçilebilir.
- Doğrulama: Ayrı Docker kurulumunda 10 ardışık tam koşu geçti. 20 gerçek gönderi ve iki tarayıcı yolu, 20 geçerli HTTPS webhook imzası, 20 Mailpit alındısı ve 10 XLSX çıktısı doğrulandı. Her çıktı beklenen yanıt numarası ve dal değerini içerdi. `pnpm verify --maxWorkers=2` 2082 başarılı, 236 isteğe bağlı test atlandı.

### P3-T20d — Dağıtım CI adımında başvuru provası
- [x] Durum
- Bağımlılık: P3-T20c
- Referans: §4, ADR 0470, ADR 0473
- Dosyalar: `.github/workflows/ci.yml`
- Kabul kriterleri: Dağıtım işi SDK’yı derler ve temiz kurulum denetimlerinde üretilen imajla başvuru provasını on kez çalıştırır. Provanın başarısız olması `verify` kontrolünü başarısız kılar.
- Doğrulama: Node 26.13.1 ile dağıtım işinin iki tarayıcı kurulum provası ve aynı imajdaki on başvuru koşusu yerelde geçti. İş akışı `actionlint` ile doğrulandı. Dağıtım sonucu `failure` olduğunda üst `verify` komutu 1 döndürdü. `pnpm verify --maxWorkers=2` 2082 başarılı, 236 isteğe bağlı test atlandı.

### P3-T21 — Faz 3 tabloları için PostgreSQL izolasyon kapısı
- [x] Durum
- Bağımlılık: P3-T14, P3-T16
- Referans: `03 §6`, §4
- Dosyalar: `tooling/db-tests/phase-1-rls.sql`, eski respondent oturumu migration testi
- Kabul kriterleri: 56 tablo üzerinde migration ve zorunlu tenant politikaları doğrulanır. İki organizasyonun alan adı, veri seti, sürümü, satırı ve arama kaydı birbirinden görünmez. Kiracı rolü arama kaydını başka organizasyon adına ekleyemez. Eski form oturumu mevcut migration listesi boyunca yükseltilir ve ön değerler korunur.
- Doğrulama: Gerçek PostgreSQL üzerinde `tooling/db-tests/run.ts`, eski respondent oturumu testi ve 14 yükleme testi geçti. `pnpm verify --maxWorkers=2` 2000 başarılı, 221 isteğe bağlı test atlandı.

### P3-T22 — Kuruluş SMTP değişikliklerinin denetim kapsamı
- [x] Durum
- Bağımlılık: P3-T11b3, P3-T11c2
- Referans: §2.10, `07 §4.6`
- Dosyalar: derlenmiş yönetim tarayıcı testi ve OpenAPI denetim olay matrisi
- Kabul kriterleri: Kuruluş SMTP açma, değiştirme, sır kaydetme ve platforma dönme işlemleri kendi tenantının denetim kaydını üretir. Olaylar gerçek tarayıcı istekleriyle ilişkilendirilir.
- Doğrulama: Canlı OpenAPI yazma envanteri, derlenmiş yönetim tarayıcısı ve PostgreSQL denetim matrisi başarılı. Beş SMTP olay birleşimi istek kimliğinden audit kaydına kadar izlendi. Genel doğrulamada 2000 test geçti.

### P3-T23 — Askıdaki kuruluşun SMTP ayarlarına erişimi
- [x] Durum
- Bağımlılık: P3-T11b3, P3-T22
- Referans: §2.10, `07 §4.6`
- Dosyalar: kuruluş askıya alma PostgreSQL ve canlı OpenAPI envanter testi
- Kabul kriterleri: Askıya alınan kuruluşta SMTP ayarı okunamaz veya değiştirilemez. Olay üretilmez. Kuruluş yeniden açıldığında aynı kullanıcı ve önceki SMTP ayarı erişilebilir.
- Doğrulama: Canlı OpenAPI listesi ve gerçek PostgreSQL askıya alma senaryosu geçti. `pnpm verify --maxWorkers=2` 2002 başarılı, 221 isteğe bağlı test atlandı.

### P3-T24 — Lighthouse için temiz üretim derlemesi
- [x] Durum
- Bağımlılık: P3-T03c3d
- Referans: `00 §6`, ADR 0334
- Dosyalar: Lighthouse komutu ve Faz 3 çıkış ölçümü
- Kabul kriterleri: Lighthouse komutu runtime paketini yeniden derler. Önceki önbellek çıktıları gzip bütçesine katılmaz. Gzip ve Slow 4G eşikleri korunur.
- Doğrulama: Eski JS dosyası eklenerek yeniden üretilen hata temiz derlemeyle giderildi. 50 alanlı formda runtime JS 63.537 bayt gzip, üç koşunun ortanca LCP değeri 758 ms. Temiz dağıtım smoke testi ve 2002 genel test geçti.

### P3-T25 — Düzenleyici entegrasyon sözleşmelerini güncelle
- [x] Durum
- Bağımlılık: P3-T16d3b, P3-T18d2
- Referans: §2.15, §2.17, `06 §11`
- Dosyalar: derlenmiş ve Vite ortamındaki düzenleyici PostgreSQL testleri
- Kabul kriterleri: Alan seçenekleri kapsamı yerleşik veri kaynağı denetimini hesaba katar. Yeni adresler liste ayarıyla kaydedilir. ABD eyaletinin adı yazıldığında seçenekler filtrelenir ve görünen eşleşme klavyeyle seçilebilir. Mevcut serbest metin adresleri doğrulanır.
- Doğrulama: Dört derlenmiş ve Vite PostgreSQL tarayıcı senaryosu geçti. `pnpm verify --maxWorkers=2` 2002 başarılı, 221 isteğe bağlı test atlandı.
- Adres senaryosunun güncel doğrulaması: Üretim ve Vite düzenleyicilerinde `New York` yazıldı. Tarayıcı tek filtre sonucunu, klavye vurgusunu ve onaydan sonraki alan değerini doğruladı.

### P3-T26 — Paketli dışa aktarma eklentisini dağıtım provasında doğrula

- [x] Durum
- Bağımlılık: P3-T10, P1-T24i
- Referans: §2.9, `01 §3.1`, ADR 0467
- Dosyalar: `deploy/smoke.sh`
- Kabul kriterleri: Dağıtım provası kurulu `exports-core` paketini ve boş onaylı izin listesini doğrular. SMTP atlanan ve Mailpit kullanılan temiz kurulumların tarayıcı girişleri ile yeniden başlatma provaları geçer.
- Doğrulama: Düzeltme öncesi temiz kurulum `exports-core` kurulu olduğu halde prova reddetti. Düzeltme sonrasında `deploy/smoke.sh --browser` ve `--browser-smtp` temiz kurulum ve yeniden girişte başarıyla tamamlandı. İlk girişin toplam süresi sırasıyla 71 ve 17 saniyeydi. `pnpm verify --maxWorkers=2` 2081 başarılı, 236 isteğe bağlı test atlandı.

### P3-T24a — Katılımcı paketinden kullanılmayan tarih ve JSON şemalarını çıkar
- [x] Durum
- Bağımlılık: P3-T24, P7-T16grd
- Referans: `00 §6`, ADR 0334, ADR 1300, ADR 1505
- Dosyalar: katılımcı Vite şema dönüşümü ve derleme testleri
- Kabul kriterleri: Yalnız VLD içe aktarımına bağlanan belirli tarih ve JSON kurucuları ayıklanabilir. Parametre yan etkileri, kullanılan doğrulama, dinamik çağrılar ve kayıt işlemleri korunur. Temiz derleme tüm çalışma zamanı JS dosyalarında daha küçük toplam gzip boyutu verir. Paketli form ve Lighthouse senaryoları mevcut eşikleri karşılar.
- Doğrulama: Dönüştürme testi önce tarih ve JSON işaretlerinin eksikliğini yakaladı. Düzeltme yalnız belirtilen kurucuları işaretledi. Aynı derleme seçenekli karşılaştırmada JavaScript küçüldü. P3-T24b ile paketli form ve Lighthouse koşuları geçti.

### P3-T24b — Katılımcı SDK girişini yönetim paketinden ayır
- [x] Durum
- Bağımlılık: P3-T24a
- Referans: `00 §6`, `07 §2`, ADR 1506
- Dosyalar: JavaScript SDK ve katılımcı uygulamasının SDK içe aktarımları
- Kabul kriterleri: Katılımcı uygulaması SDK'nın respondent girişini yükler. Mevcut SDK girişi aynı istemci, hata sınıfı ve istek davranışını sunar. İstemci kimlik, doğrulama ve özel dosya sözleşmelerini paylaşır. Tüm çalışma zamanı JS gzip toplamı azalır ve üretim mobil form provası geçer.
- Doğrulama: Derlenmiş iki girişin istemci fonksiyonu ve hata sınıfı özdeşti. Yönetim yanıt düzenleme seçenekleri ETag ve CSRF başlıklarıyla çalıştı. 50 alanlık mobil provada JS toplamı 115.327 bayt gzip, LCP ortancası 754 ms. Paketli PostgreSQL ve SDK testleri, genel `pnpm verify` kapsamında 3.424 test ve ayrı üç eklenti CLI testi geçti.

### P3-T02d3 — Taslak ve düzeltme onayını güncel bağlantıya bağla

- [x] Durum
- Bağımlılık: P3-T02d2, P3-T09c3
- Referans: §2.2, §2.8, `07 §3 ve §4.5`, ADR 1190, ADR 1192, ADR 1542
- Dosyalar: katılımcı bağlantı girişleri, onay ekranları ve Chromium/PostgreSQL provası
- Kabul kriterleri: Aynı sekmede adres parçası değişirse eski taslak veya düzeltme onayı ekrandan kalkar. Bekleyen düzeltme yetkilendirmesi iptal edilir ve eski düzenleyiciye gidilmez. Geri gezinme doğru bağlantıyı açar. Sunucu yalnız açık onaydan sonra mevcut form POST'unu alır.
- Doğrulama: Düzeltme öncesinde taslak onayı farklı adrese geçince ekranda kaldı. İki Chromium/PostgreSQL senaryosu ve beş düzeltme tarayıcı testi geçti. Adres değiştiğinde bekleyen yetkilendirme iptal oldu ve önceki düzenleyiciye form gönderilmedi. Geri dönüp güncel bağlantıyı onaylayınca önceki taslak ve düzeltme işlemleri tamamlandı. 50 alanlı mobil prova 116.034 bayt gzip ve 761 ms ortanca LCP ölçtü.

## 4. Çıkış kapısı

- [x] P3-T20 bütün faz önkoşullarıyla tamamlandı. Ayrı Compose kurulumundaki senaryo arka arkaya 10 kez başarılı oldu.
- [x] P3-T07 güvenlik testleri yeşil (istemciye güvenilmiyor).
- [x] Runtime performans ve erişilebilirlik hedefleri (`00 §6`) CI'da ölçülüyor. P3-T24b'nin yerel üretim derlemesinde 50 alanda LCP ortancası 754 ms ve runtime JS 115.327 bayt gzip ölçüldü.
- [x] EICAR ve MIME sahteciliği testleri yeşil. Yerel ClamAV 1.4.7 ve gerçek PostgreSQL ile 14 yükleme testi geçti.
- [x] RLS testi 62 tabloyla yeniden koşuyor. Alan adı, veri seti, arama, export işleri, gizlilik ve yanıt saklama kayıtları gerçek PostgreSQL’de kuruluş kapsamıyla doğrulandı.

Güncel yerel PostgreSQL taramasında 227 test geçti ve 8 isteğe bağlı senaryo atlandı. Dört gelen kutusu senaryosunun 20 saniyelik sınırı test veritabanının kurulmasını, migration işlemlerini ve kaldırılmasını kapsar. 100 alanlı gönderimde 12 örneğin P95 süresi 52,13 ms ölçüldü. Bir milyon yanıtta P95 ilk sayfa 25,78 ms ve devam sayfası 32,25 ms. Önceki ayrı koşularda 1 GiB kesintili aktarım tamamlandı ve 100.000 satırın veri seti aramasında P95 27,97 ms ölçüldü.
