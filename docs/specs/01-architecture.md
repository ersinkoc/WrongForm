# 01 — Mimari

## 1. İlkeler

1. **Micro-kernel.** Kernel sadece şunları yapar: eklenti yaşam döngüsü, service registry (DI), hook pipeline, event bus, contribution registry'leri, yetki (capability) denetimi, konfigürasyon ve sırlar. Başka hiçbir iş mantığı kernel'de yoktur.
2. **Her şey eklenti.** Alan tipleri, depolama, PDF, AI, auth, bildirim, workflow adımları, ülke paketleri `plugins/` altında SDK ile yazılır.
3. **Tek şema, çok tüketici.** Form şeması (`04-form-schema.md`) builder, renderer, engine, PDF ve AI tarafından ortak kullanılır.
4. **İzomorfik çekirdek.** `schema` ve `engine` tarayıcıda ve Node'da aynı kodla çalışır.
5. **Postgres tek zorunlu altyapı.** Veri, RLS, kuyruk, outbox, oturum, audit Postgres'te.

## 2. Katmanlar

```
┌──────────────────────────────────────────────────────────────────────┐
│ apps/admin (React)        apps/runtime (React)        dış istemciler  │
├──────────────────────────────────────────────────────────────────────┤
│ apps/server  →  HTTP kabuğu, WebSocket, worker döngüsü                 │
├──────────────────────────────────────────────────────────────────────┤
│ Çekirdek servisler (kernel'e kayıtlı, eklenti DEĞİL):                 │
│   tenancy · identity · forms · submissions · files · documents ·      │
│   workflow · ai-gateway · jobs · outbox · audit-writer                │
├──────────────────────────────────────────────────────────────────────┤
│ packages/kernel  (lifecycle · DI · hooks · events · registries ·      │
│                   permissions · sandbox)                              │
├──────────────────────────────────────────────────────────────────────┤
│ packages/schema · packages/engine · packages/plugin-sdk (izomorfik)   │
├──────────────────────────────────────────────────────────────────────┤
│ plugins/*  (contribution kaydeder, hook/event dinler)                 │
└──────────────────────────────────────────────────────────────────────┘
          PostgreSQL · Dosya depolama (adapter) · Chromium havuzu
```

**Çekirdek servisler ile eklentiler arasındaki fark:** Çekirdek servisler (örn. `forms`, `submissions`) domain verisinin sahibidir ve tabloları `core` schema'sındadır. Davranışları hook'lar ve contribution'larla genişletilir ama kendileri sökülüp takılmaz. Eklentiler sadece SDK üzerinden bu servislere erişir.

## 3. Çalışma zamanı topolojisi

| Süreç | Komut | Görev | Ölçek |
| --- | --- | --- | --- |
| `api` | `wrongform serve --mode=api` | HTTP + WebSocket, statik admin/runtime dosyaları | Yatay, stateless |
| `worker` | `wrongform serve --mode=worker` | pg-boss işleri, outbox dağıtıcı, zamanlayıcılar (SLA, retention) | Yatay |
| `all` | `wrongform serve` | İkisi tek süreçte (küçük kurulum varsayılanı) | 1 |
| `chromium` | sidecar container | PDF render havuzu; worker HTTP/CDP ile bağlanır | Yatay |
| `postgres` | — | Zorunlu | Dikey + read replica (Faz 7) |

Tek Docker imajı `api`, `worker` ve `all` modlarını içerir. Chromium ayrı imajdır ve PDF eklentisi kapalıysa hiç gerekmez.

Çok aşamalı imaj, CLI ve çalışma zamanı bağımlılıklarını üretim paketinden alır. Yönetim ve ortak tarayıcı derlemeleri, çekirdek migration'ları ve kilitli `audit`, `auth-magic-link`, `auth-password`, `auth-totp`, `notify-smtp` eklentileri imajla gelir. Uygulama ayrıcalıksız Node kullanıcısı olarak çalışır.

`deploy/docker-compose.yml` PostgreSQL ve uygulamayı çalıştırır. Başlangıç servisleri ilk açılışta kalıcı volume'lara rastgele Postgres parolası, master anahtarı ve ilk yönetici kurulum anahtarı yazıp veritabanı rol parolalarını ve dağıtım JSON'unu hazırlar. PostgreSQL yalnız Compose ağında dinler. Uygulamanın varsayılan host yayın adresi `127.0.0.1:3000` olur. `mail` profili Mailpit'i açar. İlk yönetici CLI veya `/admin/setup` sihirbazı ile oluşturulur.

İmaj tek konteyner olarak da kurulur. `serve` komutu `DATABASE_URL` ile başlatıldığında giriş betiği anahtarları, migration'ları, veritabanı rollerini ve ayar dosyasını sunucudan önce hazırlar. `/var/lib/wrongform` kalıcı bir volume değilse veya kurulmuş veritabanının ana anahtarı volume'da yoksa konteyner başlamaz. Compose ve Helm `DATABASE_URL` vermez. [ADR 1686](../adr/1686-prepare-the-installation-in-one-container.md) · [NineDeploy rehberi](../operations/ninedeploy.md)

Paketli Compose provası, ilk açılışta ve aynı volume'larla yeniden oluşturma sonrasında üç PostgreSQL bağlantısını sınar. Kurulum, uygulama ve platform rolleri farklı 32 baytlık parola kullanır. Prova doğru PostgreSQL rolüyle oturum açıldığını ve kurulum dosyalarının korunduğunu doğrular. Parolalar ve bağlantı URL'leri rapora yazılmaz. [ADR 1583](../adr/1583-prove-generated-compose-database-credentials.md)

Compose ve yerel kurulum yazıcıları gizli dosyaları 0600 izinli geçici dosyaya yazar, dosyayı kapatır ve tamamlanan içeriği atomik olarak yerleştirir. Yazma hatasında mevcut kurulum dosyası korunur ve sistem izin veriyorsa yalnız o denemenin geçici dosyası temizlenir. [ADR 1584](../adr/1584-clean-up-interrupted-installation-secret-writes.md)

Compose provası kurulum ve PostgreSQL parola volume'larının tüketicilerini çalışan dağıtımda ve yeniden oluşturma sonrasında doğrular. Uygulama yalnız kurulum volume'unu salt okunur alır. PostgreSQL yalnız parola volume'unu salt okunur alır. Başlangıç servisleri sadece kendi görevinde gereken yazma yetkisine sahiptir. [ADR 1586](../adr/1586-prove-compose-installation-volume-access.md)

Sunucu yaşam döngüsü başlatılmış kernel ve altyapının kapanışını devralır. `all` modunda eklenti işleri ve outbox, HTTP dinleyicisinden önce başlar. `SIGINT` ve `SIGTERM` aynı kapanışı başlatır. HTTP yeni bağlantıları durdurur ve bekleyen yanıtları en fazla 30 saniye bekler. Ardından outbox worker'ı, kernel ve veritabanı/kuyruk altyapısı sırasıyla kapanır. Açılış yarıda kalırsa açılmış kaynaklar aynı sırayla temizlenir.

`startConfiguredServer`, doğrulanacak ayar nesnesini ve kurulum bağlantısı, çalışma zamanı havuzları, kuyruk, outbox dinleyicisi ve kapanış fonksiyonundan oluşan altyapıyı alır. Kernel migration'ları tamamlanır, pg-boss başlatılır ve yapılandırılmış mod çalışır. HTTP modlarında yönetim dağıtımı, ortak tarayıcı modülleri ve hazır çekirdek API rotaları birlikte açılır. Worker modu statik dağıtım okumaz. Hazır olma kontrolü çalışma zamanı bağlantılarını, açılışta doğrulanmış migration kayıtlarını ve yapılandırılmış çekirdek eklentileri denetler.

Kurulum binarisi `tooling/wrongform-cli` içinden sunucu komutlarını Postgres adaptörüyle birleştirir. Migration'lar uygulanmış bir veritabanında `wrongform create-platform-admin --database-url-file <yol> --email <adres> --name <ad>` ilk platform yöneticisini oluşturur. Parola stdin'den bir UTF-8 satırı olarak alınır. Bağlantının `wrongform_platform` rolüne geçiş yetkisi olmalıdır. Komut hesap kimliğini yazdırır. Herhangi bir platform yöneticisi zaten kayıtlıysa veya e-posta başka hesaba aitse işlem reddedilir.

`wrongform migrate --database-url-file <yol>` çekirdek migration'larını uygular. `--directory <kurulum>` verildiğinde o dizindeki `wrongform.plugins.lock.json` dosyası komutun tam eklenti kurulum listesidir. Sunucu açılışıyla aynı paket, çekirdek allowlist, manifest, bütünlük, bağımlılık ve veritabanı izin denetimleri kullanılır. `migrate` JSON biçiminde uygulanan, önceden uygulanmış ve engelli kayıtları bildirir. Eklenti SQL'i uygulanmadan önce planın aday özetleri transaction içinde yeniden kontrol edilir. Sunucu giriş modülleri normal süreç başlangıcında çalışır ve kurulum durumu o aşamada kesinleşir.

`wrongform tenant-database migrate --config-file <yol> [--target <ref>]` doğrulanmış özel hedeflerde çekirdek ve yapılandırılmış eklenti migration'larını uygular. `--directory` eklenti kurulum dizinini seçer. Sonuç hedef adıyla gruplanır. Bkz. [ADR 0972](../adr/0972-dedicated-target-migrations.md).

`wrongform tenant-database reserve --config-file <yol> --tenant <kimlik> --target <ref>` hazırlanan hedefin sahipliğini kaydeder. Komut birincildeki yönlendirmeyi değiştirmez. Bkz. [ADR 0974](../adr/0974-reserve-dedicated-tenant-database.md).

`wrongform tenant-database preflight --config-file <yol> --tenant <kimlik> --target <ref>` paylaşılan kaynakta kuruluşu, ayrılmış hedefte sahipliği ve her iki tarafta migration kayıtlarını salt okunur denetler. Başarılı sonuçta yanıt kuruluş kimliğini, hedef adını ve eşleşen migration sayısını içerir. Bkz. [ADR 0975](../adr/0975-dedicated-tenant-move-preflight.md).

`wrongform tenant-database inventory --config-file <yol> --tenant <kimlik> --target <ref>` aynı hazırlık denetimine iki fiziksel katalogdaki mantıksal tablo ve ilişki denetimini ekler. Çıktıda tablo adları, taşıma kapsamları ve yabancı anahtar hedefleri yer alır. Bkz. [ADR 0976](../adr/0976-dedicated-tenant-move-inventory.md).

`wrongform tenant-database copy-plugin-storage --offline --config-file <yol> --tenant <kimlik> --target <ref>` bakım penceresinde seçilen kuruluşun çekirdek tarafından sağlanan eklenti depolamasını ayrılmış hedefe kopyalar. İşlem sonrası çıktı eklenti başına doğrulanan satır sayısını bildirir. Bkz. [ADR 0977](../adr/0977-copy-dedicated-plugin-storage.md).

`wrongform tenant-database copy-forms --offline --config-file <yol> --tenant <kimlik> --target <ref>` çalışma alanlarını, temaları, blokları, form sürümlerini, düzenleme geçmişini ve erişim bağlantılarını ayrılmış hedefe kopyalar. Sonuçta tablo başına doğrulanan satır sayısı bulunur. Bkz. [ADR 0978](../adr/0978-copy-dedicated-form-content.md).

`wrongform tenant-database copy-responses --offline --config-file <yol> --tenant <kimlik> --target <ref>` hazırlanmış formlara bağlı katılımcı oturumlarını, taslakları, doğrulamaları, ödeme niyetlerini, ödeme olaylarını, iadeleri, yanıtları ve geçmişini kopyalar. Hedefin yanıt ve yanıt olayı kimlik dizinleri kopyalanan içerikle denetlenir. Bkz. [ADR 0979](../adr/0979-copy-dedicated-response-content.md) ve [ADR 1398](../adr/1398-reserve-administrator-refunds.md).

`wrongform tenant-database copy-workflows --offline --config-file <yol> --tenant <kimlik> --target <ref>` hazırlanmış form ve yanıtların iş akışlarını, çalışma durumlarını, görevlerini, bekleyen girdilerini ve bağlı isteklerini ayrılmış hedefe kopyalar. Bkz. [ADR 0980](../adr/0980-copy-dedicated-workflow-content.md).

`wrongform tenant-database copy-events --offline --config-file <yol> --tenant <kimlik> --target <ref>` kuruluşun outbox satırlarını, teslimat durumlarını ve tüketim kayıtlarını ayrılmış özel hedefe kopyalar. Hedef olay kimlikleri doğrulanır ve tablo başına satır sayısı raporlanır. Bkz. [ADR 0981](../adr/0981-copy-dedicated-event-state.md).

`wrongform tenant-database copy-webhooks --offline --config-file <yol> --tenant <kimlik> --target <ref>` webhook uçlarını, teslimatları ve deneme geçmişini ayrılmış hedefe kopyalar. Yabancı anahtar için hedefte ayrılmış kimliğe ait askıda bir kuruluş satırı ve sabit hazırlık planı oluşturulur. Hedefte başka bir kuruluş varsa kopya reddedilir. Yeniden teslim zincirleri ve teslimat kimlik dizini korunur. Kuruluş ayarları, üyelikler ve imza anahtarları birincilde kalır. Bkz. [ADR 0983](../adr/0983-copy-dedicated-webhook-state.md).

`wrongform tenant-database copy-datasets --offline --config-file <yol> --tenant <kimlik> --target <ref>` kuruluşun dataset kayıtlarını, sürümlerini, satırlarını ve arama izdüşümünü ayrılmış hedefe kopyalar. Etkin sürüm, arşiv işareti ve önek araması korunur. Bkz. [ADR 0984](../adr/0984-copy-dedicated-datasets.md).

`wrongform tenant-database copy-scripts --offline --config-file <yol> --tenant <kimlik> --target <ref>` kuruluş betiklerini, etkin sürüm işaretçilerini ve kaynak geçmişini ayrılmış hedefe kopyalar. Etkin sürüm ilişkisi işlem tamamlanmadan doğrulanır. Bkz. [ADR 0985](../adr/0985-copy-dedicated-scripts.md).

`wrongform tenant-database copy-collaboration --offline --config-file <yol> --tenant <kimlik> --target <ref>` kuruluşun yorumlarını, kayıtlı gelen kutusu görünümlerini ve kuruluş şablonlarını ayrılmış hedefe kopyalar. Platformun ortak şablon kataloğu ayrı kalır. Bkz. [ADR 0986](../adr/0986-copy-dedicated-collaboration-state.md).

`wrongform tenant-database copy-retention --offline --config-file <yol> --tenant <kimlik> --target <ref>` kuruluşun açık ve bırakılmış saklama kilitlerini ve yanıt saklama işlerinin ilerleme kayıtlarını ayrılmış hedefe kopyalar. Özel veritabanı hazırlık işlemi, artık mevcut olmayan bir kaynağın bırakılmış kilidini de koruyabilir. Bkz. [ADR 0987](../adr/0987-copy-dedicated-retention-history.md).

`wrongform tenant-database copy-files --offline --config-file <yol> --tenant <kimlik> --target <ref>` özel dosya üstverisini, yükleme kayıtlarını ve yayımlanmış form medyası ilişkilerini ayrılmış hedefe kopyalar. Şifreli dosyanın kuruluş ve anahtar sürümü referansı korunur. Anahtar zarfları birincilde tutulur. Dosyanın baytları özel depolama katmanında kalır. Bkz. [ADR 0988](../adr/0988-stage-dedicated-file-metadata.md).

`wrongform tenant-database copy-archives --offline --config-file <yol> --tenant <kimlik> --target <ref>` belge şablonlarını ve sürümlerini, belge kayıtlarını ve üretim işlerini, dışa aktarma işlerini ve programlarını, gizlilik taleplerini ve silme hedeflerini ayrılmış hedefe kopyalar. İptal edilen belgenin kaydı, dosya baytları kaldırılmış ve üstverisi saklanmışsa da korunur. Bkz. [ADR 0989](../adr/0989-copy-dedicated-archives.md).

`wrongform tenant-database copy-digitization --offline --config-file <yol> --tenant <kimlik> --target <ref>` kaynak dosyaları hazırlanmış dijitalleştirme işlerini ve sıralı görsel sayfalarını ayrılmış hedefe kopyalar. Sağlayıcı denemeleri, kullanım makbuzları ve kota sayaçları birincilde tek işlemle güncellenir. Bkz. [ADR 0990](../adr/0990-copy-dedicated-digitization.md).

`wrongform tenant-database copy-recipient-state --offline --config-file <yol> --tenant <kimlik> --target <ref>` AI sohbetlerini, uygulama içi bildirimleri ve iş akışı özetlerini kuruluş içindeki alıcı başvurularıyla kopyalar. Hesaplar ve üyelikler birincilde kalır. Bkz. [ADR 0991](../adr/0991-stage-dedicated-recipient-references.md).

`wrongform tenant-database copy-idempotency --offline --config-file <yol> --tenant <kimlik> --target <ref>` kuruluşun içerik isteklerinin tekrar kayıtlarını ayrılmış hedefe kopyalar. Kimlik ve kuruluş yönetimi sonuçları birincil kayıtları kullanır. Bkz. [ADR 0994](../adr/0994-stage-content-idempotency-records.md).

`wrongform tenant-database verify-copy --offline --config-file <yol> --tenant <kimlik> --target <ref>` kaynak ve hedefin salt okunur anlık görüntülerinde bütün kuruluş tablolarını karşılaştırır. Çıktı tablo adları ve doğrulanan satır sayılarıdır. Kuruluş dışı satır, eksik tablo veya farklı içerik başarısız sonuç verir. Bkz. [ADR 0992](../adr/0992-verify-dedicated-tenant-snapshot.md).

HTTP süreci form okumalarında birincildeki kuruluş atamasını ve yetkiyi denetler. Özel atamada doğrulanmış havuz süreç boyunca yeniden kullanılır. Hedef sahipliği ve etkin kuruluş satırı doğrulandıktan sonra okuma kuruluş kapsamındaki salt okunur işlemde yapılır. Bkz. [ADR 0993](../adr/0993-route-tenant-content-by-canonical-placement.md).

Form düzenleyicisinin taslak, işlem geçmişi ve yayımlanmış sürüm okumaları da doğrulanmış hedefi kullanır. İşlem geçmişi ve güncel taslak revizyonu aynı hedef anlık görüntüsünden okunur. Bkz. [ADR 0995](../adr/0995-route-builder-history-reads.md).

Form üstverisi güncellenirken birincil kuruluş ataması yazma bitene kadar kilitlenir. Çalışma alanının etkinliği birincilde doğrulanır. Özel veritabanındaki form ve ilgili çalışma alanı ile tema aynı kuruluş işleminde denetlenir. Bkz. [ADR 1000](../adr/1000-route-form-metadata-updates.md).

Yayımlanmış ziyaretçi bağlantısının kuruluşu birincilde belirlenir. Bağlantı, yayın sürümü ve sabitlenmiş betikler kuruluşun atandığı veritabanından okunur. Eski token bağlantısının özeti atanan hedefte yeniden doğrulanır. Bkz. [ADR 1001](../adr/1001-route-published-link-reads.md).

Özel hedefte başlatılan katılımcı oturumunun kimlik ve kuruluş çifti birincilde yönlendirme için saklanır. Katılımcı kanıtı yalnız oturumun atandığı veritabanında doğrulanır. Kuruluş ayarları ve korunan alan anahtarları birincilden okunur. Bkz. [ADR 1002](../adr/1002-route-respondent-session-start-and-reopen.md).

Katılımcı yanıtı ve tekrar kaydı oturumun atandığı veritabanındaki aynı işlemde yazılır. Yerel form girdileri hedefte, eklenti ve anahtar yetkisi birincilde doğrulanır. Bkz. [ADR 1003](../adr/1003-commit-responses-on-the-assigned-database.md).

Özel hedefin e-posta devam bağlantısı birincilde oturum adresine bağlı ve ayrı amaçlı bir özetle bulunur. Devam kanıtı ve tek kullanımlık değişim atanmış hedefe aittir. Bkz. [ADR 1005](../adr/1005-route-respondent-email-continuation.md).

Birincil outbox dağıtıcısı platform ve kuruluş yönetimi olaylarını, ortak atamalarda içerik olaylarını alır. Özel veritabanı dağıtıcısı yalnız doğrulanmış sahibinin içerik olaylarını alır. Abonelik izinleri birincilden okunur. Dağıtım işaretleri ve kuyruk kayıtları ilgili veritabanındaki aynı işlemde yazılır. Bkz. [ADR 0996](../adr/0996-scope-outbox-dispatch-by-storage.md). Çekirdek olay işleyicileri, olaydan türeyen işleri tüketicinin bağlı olduğu veritabanının kuyruğuna yazar. Bkz. [ADR 1030](../adr/1030-route-jobs-created-by-event-handlers.md).

Otomatik olay tekrarları ve bekleyen teslimat işleri aynı veritabanı sahipliğini uygular. Hedef dışındaki eski kuyruk işi etki oluşturmadan kapanır. Bir veritabanının platform iş görünümü yalnız o veritabanının sahip olduğu ölü teslimatları gösterir ve zamanlar. Bkz. [ADR 0997](../adr/0997-keep-event-retries-on-the-owning-database.md).

Birincil veritabanındaki iş akışı işçisi, başlamadan önce kuruluşun etkin ve ortak depoda olduğunu kilit altında doğrular. Atama değişmişse kuyrukta kalmış iş kaynak kopyaya etki etmez. Bkz. [ADR 1036](../adr/1036-skip-stale-primary-workflow-jobs.md).

Atanmış iş akışı çalıştırıcısı, iş boyunca birincildeki veri atamasını doğrular. Çalıştırma durumu ve zamanlayıcı etkileri hedefte kalır. Eklenti, üye, rol ve çalışma alanı kararı birincilden gelir. Bkz. [ADR 1040](../adr/1040-run-assigned-workflows-with-primary-authority.md).

Özel hedefin olay tüketicisi eklenti etkinliğini birincildeki kuruluş işleminden kilit altında doğrular. İçerik yazıları ve tüketim kaydı hedefte tamamlanır. Çekirdek denetim eklentisi aynı birincil kuruluş işleminde olay üstverisini tek zincire ekler. Bkz. [ADR 0999](../adr/0999-use-primary-authority-for-dedicated-event-consumers.md).

Atanmış içerik olayından iş akışı başlatılırken yanıt ve sabit yayın hedefte okunur. Etkin çalışma alanı, saat dilimi ve eklenti seçimi birincilden doğrulanır. Bkz. [ADR 1038](../adr/1038-use-primary-authority-for-automatic-workflows.md).

`wrongform plugins list --database-url-file <yol>` PostgreSQL'deki platform eklenti envanterini kimliğe göre sıralı JSON olarak okur. Kayıtlar kurulum durumu, aday özeti ve izin üstverisini içerir. `pnpm db:migrate` migration komutuna aynı seçenekleri geçirir.

`wrongform serve --database-url-file <yol>` çalışma ayarlarını Faz 1 §2.2'deki dosya ve ortam kaynaklarından yükler. `--config-file` açık JSON veya TypeScript dağıtım dosyasını seçer. Açık yol verilmediğinde eklenti dizinindeki `wrongform.config.ts` isteğe bağlıdır. `--mode` doğrulanmış ayardaki modu geçersiz kılar. Eklenti kurulum dizini varsayılan olarak açık ayar dosyasının dizini veya çalışma dizinidir ve `--directory` ile değiştirilebilir. HTTP modları `--admin-directory` ile yönetim derlemesini alır. Ortak tarayıcı dağıtımı sunucu paketinden gelir ve `--browser-directory` ile değiştirilebilir. HTTP varsayılanı `127.0.0.1:3000` olur ve `--host` ile `--port` seçenekleri kabul edilir. Hazır süreç mod ve bağlı HTTP portunu JSON olarak bildirir. Worker için port `null` olur.

Linux'ta `--mode worker --worker-readiness-socket <ad>` ile pod içinden erişilen isteğe bağlı hazırlık soketi açılır. Soket kuyruk ve işçi başlatması tamamlandıktan sonra dinler, kapanış başladığında kapanır. Bkz. [ADR 0966](../adr/0966-worker-local-readiness-socket.md).

API süreci `SIGUSR2` sonrasında HTTP isteklerini yanıtlamayı sürdürür ve yeni yanıtların bağlantılarını kapatır. Helm yükseltmesi bu adımı normal `SIGTERM` kapanışından önce kullanır. Bkz. [ADR 0967](../adr/0967-http-connection-drain-before-rollout.md).

API kipinde `--metrics-port <port>` ve `--metrics-token-file <yol>` birlikte sağlanırsa ayrı dinleyici kurulumun tek toplu kuyruk metriğini Bearer anahtarıyla sunar. Bkz. [ADR 0970](../adr/0970-private-queue-metric-listener.md).

Kurulum URL'si migration yetkisi taşıyan bağlantıdır. Çalışma zamanı `database.url` ve `database.platformUrl` üzerinden doğrudan `wrongform_app` ve `wrongform_platform` rolleriyle bağlanır. Ortak havuz açılışı iki çalışma zamanı bağlantısının aynı fiziksel veritabanını kullandığını işlem kilidiyle doğrular. Sunucu aynı denetimi kurulum bağlantısı için de migration öncesi uygular. pg-boss ve outbox dinleyicisi platform rolünü kullanır. `wrongform.config.ts` ve `WRONGFORM_*` yükleme kuralları P1-T07g kapsamındadır. [ADR 1582](../adr/1582-verify-runtime-pools-share-the-database.md)

HTTP modlarında `--setup-key-file <yol>` tarayıcı kurulumunu etkinleştirir. Dosya 32 rastgele baytın dolgusuz kanonik Base64URL karşılığını içerir. Sunucu başlangıçta anahtarı okur ve bellekte özetini tutar. Compose bu dosyayı kurulum volume'unda `/var/lib/wrongform/setup-key` yolunda 0600 izinleriyle hazırlar. Operatör anahtarı kurulum ortamından alır. HTTP kurulumu çalışma zamanı platform rolünü ve CLI ile aynı transaction kilidini kullanır.

Kurulum sihirbazındaki dış erişim adresi, ilk hesapla birlikte Postgres'e yazılan HTTP(S) origin'idir. Giriş ve davet bağlantıları oluşturulurken ve yeni realtime bağlantıları doğrulanırken bu adres okunur. Kayıt yoksa dağıtımın `publicUrl` ayarı kullanılır. Ayar ayrı API ve worker süreçlerinde ve yeniden başlatma sonrası geçerlidir. HTTP dinleme adresi, TLS, HSTS ve güvenilen proxy ayarları dağıtım tarafından yönetilir.

P1-T24h kapsamında sihirbaz SMTP sunucusu ve gönderici adresini isteğe bağlı alır. Dağıtım `smtp` ayarı veriyorsa öncelik onundur. Sihirbaz girdisi ilk yöneticiyle aynı transaction'da platform sırrı olarak kaydedilir. API e-posta kullanılabilirliğini ve worker teslim ayarını çalışma zamanında çözer. İlk SMTP bağlantısı davet veya giriş e-postası teslim edilirken açılır.

`pnpm dev`, Faz 1 için API ve worker'ı yerel 3000 portunda, Vite yönetim arayüzünü 5173 portunda açar. Yönetim arayüzü aynı origin'den API ve eklenti dosyalarına proxy yapar. Vite arayüzü izler ve Turborepo, sunucu bağımlılıklarını yeniden derleyip API ve worker sürecini yeniler. Geliştirme çalıştırıcısı ayrı bir PostgreSQL Compose projesini 5433 portunda kullanır. Yerel kurulum dosyalarını `~/.local/state/wrongform/workspace` altında tutar. Test ve Mailpit servisleri `pnpm dev:services` ile açılır. Runtime uygulaması kendi fazında geliştirme iş akışına eklenir.

İşçi süreci, birincilde etkin ve yapılandırılmış ayrı veritabanı atamalarını izler. Her atanmış iş akışı kuyruğu fiziksel hedefi ve kuruluş sahipliğini doğrular. Atama durduğunda işçi ve havuzları kapanır. Bkz. [ADR 1044](../adr/1044-supervise-workflow-workers-on-assigned-databases.md).

Atanmış işçi aynı hedefteki outbox dağıtıcısını, teslim tekrarlarını ve iş akışı kuyruğunu çalıştırır. Denetim, iş akışı tetikleme ve kuyruklama, ekip e-postası ve alındı tüketicileri birincil yetkiyle çalışır. Diğer tüketicilerin teslimleri yürütme için hazırlanmış kuyrukta bekler. Bkz. [ADR 1049](../adr/1049-run-outbox-and-workflow-queues-on-assigned-databases.md).

Çevrimdışı `tenant-database copy-all` komutu sahiplik, migration ve tablo envanterini doğrular, ilişkili kopya adımlarını bağımlılık sırasıyla işler ve tüm hedefi karşılaştırır. Komut tamamlanan her adımın ve doğrulamanın sayaçlarını verir. Bkz. [ADR 1051](../adr/1051-orchestrate-a-complete-offline-tenant-copy.md).

## 4. Kernel açılış sırası

1. Konfigürasyonu yükle (`@oxog/config` + `@oxog/envguard`); `WRONGFORM_*` ortam değişkenleri ve `wrongform.config.ts`.
2. Postgres bağlantısı, çekirdek migration'lar.
3. `plugins` listesini oku (konfigürasyondaki kurulu eklentiler, sürümleri, kilit dosyası `wrongform.plugins.lock.json`).
4. Her eklentinin `plugin.json` manifest'ini doğrula (vld). `engine` ve kurulu `dependsOn` sürümlerini yerel SemVer aralığı denetiminden geçir. Kalan bağımlılık grafiğini `@oxog/plugin` ile topolojik sırala.
5. Eklenti migration'larını kendi schema'larında çalıştır (`plugin_<id>`).
6. Sırayla `server` entry'lerini dinamik `import()` et ve `setup(ctx)` çağır. Her eklentiye sadece manifest'te bildirdiği yetenekleri içeren bir `ctx` verilir.
7. Registry'leri dondur (setup bittikten sonra contribution kaydı yapılamaz; dinamik yeniden yükleme sadece geliştirme modunda).
8. `onStart` callback'lerini çalıştır, HTTP'yi aç.

Kurulum dizinindeki `wrongform.plugins.lock.json` biçimi `{ version: 1, plugins: { [id]: { package, version, trust, permissions } } }` olur. Kernel, konfigürasyonda listelenen npm paketlerini bu dizinden çözer. Paket ve dağıtım manifestinin sürümü kilitli kurulumla aynı olmalıdır. Manifestte yeni izin varsa doğrulama, kurulum onayı güncellenene kadar başarısız olur. `core` kaydı, sunucu tarafından sağlanan birinci parti eklenti listesinde kimlik ve paket adıyla eşleşmelidir. Dağıtım dosyalarının SHA-256 değerleri eklenti kodu çalıştırılmadan önce denetlenir.

Helm yükseltmesinde eski kurulum JSON'u ve iki imajın kilidiyle aday için ayrı yapılandırma hazırlanabilir. Kurulu kimlik eski kilitle eşleşir. Yalnız paket, güven sınıfı ve izin kümesi korunmuş birinci parti sürümleri güncellenir. Uyuşmayan kurulu eklentide hazırlık durur. Yeni paketler kendiliğinden eklenmez. Aday pod'lar ayrı Secret kullanır ve önceki Secret geri dönüş için saklanır. Bkz. [ADR 1520](../adr/1520-stage-plugin-versions-for-helm-rollout.md).

Kurulum ve çalışma zamanı havuzlarıyla açılan sunucu, doğrulanmış paketleri Postgres kurulum kaydıyla eşler. İlk geçerli kurulumda kilit dosyası bildirilen izinleri onaylar. Mevcut aynı paket ve güven seviyesindeki kayıtta yeni izinler ayrıca platform onayı ister. Kilit dosyası üst sınır olarak kalır. Bekleyen paket ve bağımlıları log, setup ve migration çalıştırmadan devre dışı bırakılır. Platform onayı aday manifest özetine bağlıdır ve sonraki açılışta geçerli olur. Geliştirme yeniden yüklemesi de kayıtlı izinleri doğrular.

Tenant ayar ve sır yazımları ile etkinleştirme, çalışan sürecin doğruladığı aday özetinin hazır kurulum kaydıyla eşleşmesini gerektirir. Tenant etkinliği, kayıtlı tercih ile tüm bağımlılıkların kurulup tenant'ta etkin olmasından türetilir.

Kurulum bağlantısı verildiğinde kernel, doğrulanmış paketlerin migration'larını ilk sunucu modülü değerlendirilmeden önce uygular. Migration hatası açılışı reddeder. Geliştirme modundaki modül yenilemesi derlenmiş girişleri yeniler. Migration güncellemeleri kurulum akışı üzerinden uygulanır.

Bir eklentinin `setup`'ı hata verirse: çekirdek eklentiyse süreç durur; platform eklentisiyse eklenti `failed` durumuna geçer, kayıtlı contribution'ları geri alınır, sistem devam eder ve admin panelde görünür (`@oxog/plugin` errorStrategy `isolate`).

Setup ve `onStart` bağımlı eklentilerden önce sağlayıcıları çalıştırır. Eksik veya başarısız sağlayıcının tüketicisi kendi aşamasını atlayarak başarısız olur. Başlatma callback'i hata verdiğinde setup hatasıyla aynı güven seviyesi politikası uygulanır. Kapanışta tamamlanan setup'lar ters sırayla temizlenir. Her eklenti kendi `onStop` callback'lerini ters kayıt sırasıyla yürütür.

Geliştirme seçeneğiyle açılan kernel, `reloadPlugin(id)` ile yeniden derlenen kurulu sürümü tekrar doğrular. Hedef ve doğrudan ya da dolaylı tüketicileri önce ters sırayla durur, eskiden alınan bağlamlar iptal edilir ve yeni ESM yüklemesi bağımlılık sırasıyla çalışır. Bağımsız eklentiler çalışmaya devam eder. Yeni paket veya grafik doğrulanamazsa açık eklentiler korunur. Yeniden başlatmadaki çekirdek hatası kernel'i durdurur.

## 5. İstek yaşam döngüsü ve bağlam

Her istek bir `RequestContext` taşır ve `AsyncLocalStorage` ile yayılır:

```ts
interface RequestContext {
  requestId: string
  tenantId: TenantId | null        // platform admin isteklerinde null
  actor: Actor | null               // user | respondent | apiKey | system | plugin
  locale: string
  permissions: PermissionSet        // çözülmüş yetkiler
  now: Date                         // isteğin başlangıç zamanı
  clientIp?: string | null           // HTTP bağlantısının güvenilen proxy çözümlemesi
}
```

Bağlam deposu her kernel örneğine özeldir. Yetki kümesi tenant düzeyi izinleri ve workspace kimliğiyle anahtarlanan izin kümelerini taşır. Bağlam gerektiren çağrı, etkin istek yoksa `request.no_context` döndürür.

HTTP bağlamı anonim olarak başlar ve `actor: null` taşır. Kimlik doğrulamayı kullanan rotalar, sunucunun doğruladığı kimliği ve tenant izinlerini handler kapsamına alır. Kalıcı event üreticisi somut bir actor belirtir.

Veritabanı işlemleri `withTenant(tenantId, tx => ...)` içinde yapılır; bu yardımcı transaction başında `SET LOCAL app.tenant_id = $1` ve `SET LOCAL app.actor_id = $2` çalıştırır. RLS politikaları bu değişkenleri okur (`03-data-model.md §2`).

## 6. Repo yapısı ve bağımlılık kuralları

```
packages/
  kernel/          @wrongform/kernel        lifecycle, DI, hooks, events, registries, permissions, sandbox
  plugin-sdk/      @wrongform/plugin-sdk    public tipler, define* yardımcıları, ctx arayüzleri
  testing/         @wrongform/testing       plugin test kit, fixture üreticileri, fake ctx
  schema/          @wrongform/schema        form şeması tipleri + vld şemaları + migrasyonları
  engine/          @wrongform/engine        expression parser, değerlendirici, bağımlılık grafiği
  builder-core/    @wrongform/builder-core  op modeli, uygulayıcı, geçmiş, rebase, istemci senkronu
  builder-react/   @wrongform/builder-react canvas, palet, inspector, kural editörü, AI paneli
  renderer/        @wrongform/renderer      runtime form bileşenleri (tasarım modunu da destekler)
  workflow-engine/ @wrongform/workflow-engine  akış tanımı, durum makinesi, SLA hesabı
  ui/              @wrongform/ui            Radix tabanlı tasarım sistemi, tema token'ları
  sdk-js/          @wrongform/sdk           REST istemcisi (tipli)
  embed/           @wrongform/embed         <wrongform-form> web component + iframe köprüsü
apps/
  server/          API + worker kabuğu
  admin/           yönetim SPA'sı
  runtime/         form doldurma, doğrulama, aksiyon ve takip sayfaları
  renderer/        PDF/rasterize sidecar servisi (Faz 4)
  docs/            dokümantasyon sitesi
  plugins-site/    eklenti dizini (Faz 8)
plugins/
  core-fields/ core-validators/ core-functions/ core-blocks/ core-display/ core-lints/
  storage-local/ storage-s3/ storage-azure/
  pdf-chromium/ pdf-overlay/ pdf-designer/
  ai-openai/ ai-anthropic/ ai-ollama/ ai-pii-guard/
  auth-password/ auth-magic-link/ auth-totp/ auth-passkey/ auth-oidc/ auth-saml/ auth-scim/
  kms-local/ kms-aws/ kms-vault/
  notify-smtp/ notify-sms-twilio/ notify-sms-netgsm/ notify-slack/ notify-teams/
  workflow-core-steps/ webhooks/ audit/ audit-stream/ analytics/ mcp/ exports-core/ sheets-google/
  antiabuse/ antivirus-clamav/
  payment-stripe/ payment-iyzico/ signing-pades/ map-osm/
  locale-en/ locale-tr/ locale-ee/ locale-de/
  example-hello/ examples/*
integrations/
  n8n-nodes-wrongform/
tooling/
  create-wrongform-plugin/  codeguardian-rules/  tsconfig/  eslint-config/  ai-evals/  migration-lint/  png-diff/  spikes/
```

İzin verilen import yönleri (`@oxog/codeguardian` ile zorlanır):

| Paket | Import edebilir |
| --- | --- |
| `schema` | `@oxog/vld`, `@oxog/types` |
| `engine` | `schema`, `@oxog/*` |
| `kernel` | `schema`, `@oxog/*`, Node built-in, `plugin-sdk` (sadece `import type`) |
| `postgres` | `postgres` npm sürücüsü, `drizzle-orm`, kernel public bağlantı arayüzleri |
| `plugin-sdk` | `schema`, `engine` (sadece tipler ve saf yardımcılar), `@oxog/vld` |
| `builder-core` | `schema`, `engine`, HTTP taşıması için `sdk-js`, `@oxog/*` |
| `renderer` | `schema`, `engine`, `ui`, `plugin-sdk` (runtime tipleri), React |
| `builder-react` | `builder-core`, `renderer`, `ui`, `plugin-sdk`, React, Radix, `@oxog/dragkit` |
| `plugins/*` | sadece `plugin-sdk`, `ui`, `@oxog/*` ve kendi manifest'inde bildirdiği dış bağımlılıklar |
| `apps/server` | `kernel`, saf taslak işlemleri için `builder-core`, form analizi için `engine`, kalıcı akış girdilerini değerlendirmek için `workflow-engine` ve statik PDF HTML'i için `@wrongform/renderer/print` girişi. `services/scripts` yalıtılmış çalıştırıcıya `@wrongform/script-sandbox` public girişiyle erişir. Eklentileri dinamik yükler. |
| `apps/admin`, `apps/runtime` | `builder-react`, `renderer`, `ui`, `sdk-js`, `plugin-sdk`. Runtime yayımlanmış form yükleyicisi, oturumda sabit fonksiyon demeti varsa izole `@wrongform/script-sandbox` public girişini dinamik yükler. Yönetim tam sayfa önizlemesi ve yanıt düzenleyicisi aynı girişi yalnız yetkili belgedeki kayıtlı taslak revizyonu veya sabit yayın için fonksiyon demeti varsa dinamik yükler. |

Tablodaki WrongForm paketleri çalışma alanının iç bağımlılıklarıdır. Saf paketlerin harici çalışma zamanı bağımlılıkları bu tabloda izin verilen @oxog paketleriyle sınırlıdır. Eklenti dış bağımlılıkları eklentinin `package.json` dosyasında bildirilir. CodeGuardian, paket sınırını aşan göreli import'ları ve `src`/ `dist` altına doğrudan erişimi de denetler.

## 7. Eklentilerin istemcide yüklenmesi

Yayımlanmış ziyaretçi belgesinin CSP başlığı, bağlı form sürümünde doğrulanmış fonksiyon kaynakları varsa WebAssembly'ye izin verir. Bu yetki başarılı HTML yanıtını ve geçerli form veya taslak devam bağlantısını kapsar. Diğer belge ve API yanıtları genel politikayı izler. Bkz. [ADR 0909](../adr/0909-published-script-runtime-csp.md).

- Her eklenti `runtime`, `builder`, `print` entry'lerini önceden derlenmiş ESM bundle olarak yayınlar (`dist/runtime.js` vb.).
- Sunucu hazır istemci bundle dosyalarını `/_plugins/<id>/<version>/<entry>.js?v=<sha256-base64url>` adresinden sunar. Üretim import map ve doldurma bootstrap aynı içerik adresini kullanır. Baytlar manifest bütünlük değeriyle karşılaştırılır. Özeti doğru URL üretimde değişmez önbellek alır. Özet taşımayan eski adres yeniden doğrulama ister. Geliştirme yanıtları önbelleğe alınmaz. Eski önbellekteki baytlar yeni özeti kullanan belgeyi etkilemez. Bkz. [ADR 0322](../adr/0322-browser-plugin-content-address.md).
- Ortak bağımlılıklar **import map** ile tek kopya paylaşılır: `react`, `react-dom`, `react/jsx-runtime`, `@wrongform/plugin-sdk`, `@wrongform/plugin-sdk/client`, `@wrongform/ui`, `@oxog/vld`. Harita, güvenilir tenant bağlamında etkin eklentileri seçer ve her ortam için ilgili girişleri `@wrongform/plugin-<id>/<entry>` adıyla eşler. Eklenti ve ortak modül URL'lerinin SRI değerleri haritanın `integrity` alanına yazılır.
- Sunucu derlemesi, ortak modülleri `dist/browser-assets` altında tek ESM grafiği olarak üretir. `manifest.json` modül adlarını giriş dosyalarına eşler ve her JavaScript dosyasının SHA-256 değerini taşır. Paketlenen bağımlılıkların bildirimleri aynı dizinde `licenses.md` dosyasına eklenir. Sunucu dağıtımı açılışta doğrular. Girişler ve ortak parçalar `/_modules/<manifest-sha256>/<file>.js` altında aynı kökten sunulur. Import map her parçanın bütünlük kaydını içerir.
- Runtime HTML'i sadece formun **kullandığı** alan tiplerinin eklentilerinin `runtime` entry'lerini yükler (şemanın `plugins` alanından hesaplanır).
- Admin HTML'i yönetim oturumunun etkin tenant'ındaki `builder` girişlerini içerir. Düzenleyici belgesinde `runtime` girişleri de yer alır. Statik dosyalar ortak kalır. Sonraki tam gezinme o andaki tenant için yeni bir import map ve CSP nonce'u alır. Vite geliştirme sayfası aynı belgeden etkin runtime girişlerini okuyup doğrulanmış modülleri kendi modül grafiğine alır. Bkz. [ADR 0158](../adr/0158-builder-development-plugin-loading.md).
- Üretimde doğrudan açılan editör belgesi çalışma zamanı haritasını form ve tenant kimliğiyle işaretler. Her iki kimlik de eşleştiğinde editör hazır haritayı kullanır. Uygulama içi geçiş ve Vite kanonik belgeyi okur. Bkz. [ADR 0298](../adr/0298-editor-inline-runtime-map.md).
- Yönetim giriş belgesinin sekme simgesi ortak PNG varlığıdır. Vite ve sunucu simgeyi yönetim paketinin statik dosyası olarak sunar. Bkz. [ADR 0297](../adr/0297-admin-tab-icon.md).
- Admin Vite üretim modülleri ortak kütüphaneleri import map üzerinden çözer. Yönetim kabuğu ve tarayıcı eklentileri aynı React, UI ve vld kopyalarını kullanır.
- Her `<script type="module">` için SRI hash'i `plugin.json`'daki `integrity` alanından gelir; CSP `script-src` listesi otomatik üretilir.

## 8. Genişletme mekanizmaları (özet)

| Mekanizma | Senkron mu | Kalıcı mı | Değiştirebilir mi | Ayrıntı |
| --- | --- | --- | --- | --- |
| Hook | Evet (async olabilir, sıralı beklenir) | Hayır | Evet, veto da edebilir | `06-plugin-sdk.md §5` |
| Event | Hayır | Evet (outbox) | Hayır | `06-plugin-sdk.md §6` |
| Contribution | Kayıt anında | Registry'de | — | `06-plugin-sdk.md §4` |
| Service | — | — | — | `ctx.services.provide/use` |

## 9. Güven seviyeleri

| Seviye | Kim kurar | Nerede çalışır | Erişim |
| --- | --- | --- | --- |
| Çekirdek eklenti (`trust: core`) | WrongForm projesi | Süreç içi | Tüm SDK yetenekleri |
| Platform eklentisi (`trust: platform`) | Platform admin | Süreç içi | Sadece manifest `permissions` |
| Tenant script'i | Tenant editörü | `@wrongform/script-sandbox` QuickJS-WASM adaptörü | Saf fonksiyon, CPU 50 ms, bellek 16 MB, ağ yok |

Tenant script'leri sadece şu contribution türlerinde kullanılabilir: expression fonksiyonu (`tenant.<ad>`), validator, export satır dönüştürücüsü, workflow koşulu. Script'ler senkron ve saf olmalıdır; aynı script istemcide de (QuickJS-WASM) çalışır.

## 10. Ortak düzenleme kanalı

- WebSocket: `wss://<host>/api/v1/realtime`. Kimlik: admin oturum cookie'si.
- Paketlenen Caddy provası ana hostu ve sertifikayı doğrulayarak geçerli yönetim oturumuyla taslağa WSS üzerinden katılır. Normal ve doğrulanmış HTTPS uygulama taşıması sınanır. Caddy'nin açık HTTP dinleyicisi WebSocket yükseltmesini yönlendirmeden reddeder. Bkz. [ADR 1179](../adr/1179-verify-packaged-secure-realtime.md).
- Kanal türleri: `form:<formId>` (builder op'ları, presence, kilitler, yorumlar), `submission:<id>` (inbox'ta eş zamanlı görüntüleme), `tenant` (bildirimler).
- Çok süreçli kurulumda kalıcı olay bildirimleri Postgres `LISTEN/NOTIFY` üzerinden kimlik ve revizyon taşır. İçerik tablodan okunur. Bellekteki kısa ömürlü presence, sınırlı boyutta şifreli bildirimlerle paylaşılır.
- Protokol ayrıntısı: `phases/phase-2-builder.md §2.4`.

## 11. Kuyruk ve zamanlanmış işler

- pg-boss, `pgboss` schema'sında. Schema'nın sahibi platform rolüdür. pg-boss kütüphanesi `packages/postgres` adaptöründedir ve kernel'e transaction içinde çalışan kuyruk bağlantısı verir. Çalışma zamanı komutları bağlantı ve kuyruk için `@wrongform/postgres/runtime` girişini kullanır. Bkz. [ADR 0445](../adr/0445-postgres-runtime-entry.md).
- İş adları: `<owner>.<name>`; çekirdek: `core.outbox.dispatch`, `core.retention.run`, `core.files.cleanup`, `core.workflow.sla`; eklenti: `<pluginId>.<name>` (SDK otomatik önek ekler).
- Her iş vld şemasıyla doğrulanmış payload alır; retry politikası iş tanımında belirtilir.
- Eklenti cron kayıtları pg-boss'ta UTC ile çalışır. Tetiklemeyi işleyen kernel worker'ı, etkin tenant'ların işlerini aynı PostgreSQL transaction'ında yazar. Event kuyrukları ve eklenti iş kuyrukları kendi kuyruk politikalarını kullanır.
- Platform kuyruk görünümü pg-boss izleme sayaçlarını okur. Dead olay teslimlerini listeleme ve yeni nesle alma `core.event_deliveries` üzerinden çalışır.

## 12. Gözlemlenebilirlik

- Log çıktısı `@oxog/log` ile stderr'e JSON olarak yazılır. Her satır `requestId`, `tenantId` ve `pluginId` taşır. Eklenti kaydı alanları yazım anındaki bağlamdan alır. Bağlam bulunmayan alanlar `null` olur. Sürecin hazır olma bildirimi stdout'a yazılır.
- Kernel, eklenti log alanlarını taşıyıcıdan önce maskeler ve etkin istek ya da iş bağlamını ekler. Sunucu bileşimi yazıcıyı sağlar.
- Trace/metric: OpenTelemetry. `telemetry.otlpEndpoint` ile API ve birleşik süreç, HTTP işlem span'larını ve istek süresi histogramını OTLP/HTTP JSON ile gönderir. Span adları `wf.<servis>.<işlem>`. Ölçümler sabit rota şablonu, bilinen HTTP yöntemi ve yanıt durumuyla sınırlıdır. Toplayıcı arızası HTTP yanıtını bekletmez. Bkz. [ADR 0124](../adr/0124-http-otlp-export.md).
- Sağlık: `@oxog/health` ile `/healthz` (canlılık), `/readyz` (Postgres, migration, kritik eklentiler).
- MFA doğrulanmış platform oturumu `/api/platform/v1/health` üzerinden aynı çalıştırmanın kontrol durumlarını görür.
