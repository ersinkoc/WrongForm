# WrongForm

WrongForm, şirketlerin form oluşturması, giriş gerektirmeyen bağlantılarla yanıt toplaması, gönderileri onaylaması ve A4 belge olarak arşivlemesi için tasarlanan, MIT lisanslı bir platformdur. Uygulama geliştirme sırası ve kabul ölçütleri faz dosyalarında izlenir.

## Docker Compose ile kurulum

```sh
docker compose -f deploy/docker-compose.yml up -d --build --wait
docker compose -f deploy/docker-compose.yml exec -T app cat /var/lib/wrongform/setup-key
```

[Yönetim arayüzünü açın](http://localhost:3000/admin/). Kurulum ekranına ikinci komutun verdiği anahtarı ve ilk yöneticinin bilgilerini girin. Giriş ve davet bağlantılarında kullanılacak dış erişim adresini burada düzenleyebilirsiniz. Hesap oluşturulduktan sonra parolanızla giriş yapıp doğrulama uygulamanızı kurun.

İlk yöneticiyi komut satırından da oluşturabilirsiniz.

```sh
docker compose -f deploy/docker-compose.yml exec -T app wrongform create-platform-admin \
  --database-url-file /var/lib/wrongform/installation-url \
  --email admin@example.test --name "Platform yöneticisi" \
  < /run/secrets/wrongform-admin-password
```

CLI için parola dosyasını önceden hazırlayın. İlk yönetici oluşturulduğunda kurulum anahtarı kullanımdan kalkar.

Demo verileri için ilk yönetici oluşturulduktan sonra kurulum bağlantısıyla `seed-demo` çalıştırın. Komut örnek planları ve seçilen yöneticiye ait WrongForm Demo kuruluşunu çalışma alanlarıyla oluşturur. Uyumlu çekirdek alan eklentisi etkinse Formlar sayfasındaki **Örnek ekip talebi** taslağını da hazırlar ve `sampleFormId` döndürür. Birden fazla etkin platform yöneticisi varsa `--owner-email` ile hesabı seçin. Tekrar çalıştırma mevcut kayıtları korur.

```sh
docker compose -f deploy/docker-compose.yml exec -T app wrongform seed-demo \
  --database-url-file /var/lib/wrongform/installation-url
```

Compose, PostgreSQL'i kendi ağı içinde tutar. Kurulum anahtarı, veritabanı parolası ve hesap verileri named volume'larda saklanır. Yerel form dosyaları özel `files` volume'unda tutulur. Compose dışında mutlak depolama yolunu `storage.localRoot` veya `WRONGFORM_STORAGE_LOCAL_ROOT` ile belirleyebilirsiniz. Host portunu `WRONGFORM_PORT`, dağıtımın varsayılan dış adresini `WRONGFORM_PUBLIC_URL` ile belirleyebilirsiniz. Sihirbazda kaydedilen adres, dağıtım yeniden başlatıldığında da giriş ve davet bağlantılarında kullanılır. TLS ve proxy ayarlarını dağıtımda yapın. Mailpit'i açmak için `docker compose` komutuna `--profile mail` ekleyin.

Yeni dosyalar için isteğe bağlı özel bulut depolaması seçebilirsiniz.

- S3 için `WRONGFORM_STORAGE_DEFAULT=s3`, `WRONGFORM_STORAGE_S3_BUCKET` ve `WRONGFORM_STORAGE_S3_REGION` ayarlayın. S3 uyumlu bir servis için ayrıca `WRONGFORM_STORAGE_S3_ENDPOINT` ve gerekiyorsa `WRONGFORM_STORAGE_S3_FORCE_PATH_STYLE=true` kullanın. Kimlik doğrulamayı AWS SDK'nın kurulumdaki kimlik bilgileri zinciri yönetir. Compose, varsa `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` ve `AWS_SESSION_TOKEN` değerlerini alır.
- Azure için `WRONGFORM_STORAGE_DEFAULT=azure`, `WRONGFORM_STORAGE_AZURE_CONTAINER` ve kurulumunuzun gizli ortamında `WRONGFORM_STORAGE_AZURE_CONNECTION_STRING` ayarlayın.

Bucket veya container özel erişimli olmalıdır. Varsayılanı değiştirirken mevcut dosyaların depo ayarlarını koruyun. Bu dosyalar ve devam eden aktarımlar başladıkları depoyu kullanır.

Özel dosya taramasını açmak için Compose'un `scan` profilini seçin.

```sh
WRONGFORM_ANTIVIRUS_HOST=clamav docker compose -f deploy/docker-compose.yml --profile scan up -d --build --wait
```

Ayrı bir ClamAV kurulumu için uygulama ve worker ortamında `WRONGFORM_ANTIVIRUS_HOST` ve gerekiyorsa `WRONGFORM_ANTIVIRUS_PORT` verin. TCP bağlantısı kurulumun özel ağında kalır. Dosyalar tarama sonucu gelene kadar karantinada tutulur.

`WRONGFORM_MAINTENANCE_PRUNE_ORPHAN_UPLOADS=1`, en az 24 saat önce hem yüklemesi hem dolduran oturumu dolan ve kalıcı sahipliği bulunmayan dosyalar için 04:30 UTC temizliğini açar. Varsayılan değer kapalıdır.

`WRONGFORM_MAINTENANCE_RESPONSE_RETENTION_MAX_DAYS`, yeni yayımlanan formların yanıt saklama kuralı için isteğe bağlı bir üst sınırdır. Pozitif gün sayısı verilir. Mevcut yayımlanmış kurallar kendi süreleriyle işlemeye devam eder.

`WRONGFORM_MAINTENANCE_PRUNE_EXPIRED_EXPORTS=1`, yedi günlük indirme süresi dolan hazır çıktıların özel depodaki baytlarını her gün 05:00 UTC'de temizler. Varsayılan değer kapalıdır. İş geçmişi ve dosya üstverisi saklanır.

Özel ağdaki bir webhook alıcısını açmak için worker ortamında `WRONGFORM_SECURITY_WEBHOOK_PRIVATE_TARGETS='[{"origin":"https://events.example.test:9443","ips":["10.20.30.40"]}]'` veya dosyada `security.webhookPrivateTargets` kullanın. DNS yalnız listedeki adresleri döndürmeli ve alıcı, origin'deki adı doğrulayan TLS sertifikası sunmalıdır.

İsteğe bağlı SMTP alanlarını doldurduğunuzda davetler ve tek kullanımlık giriş bağlantıları e-postayla gönderilir. Mailpit ile yerel deneme için sunucu adresine `smtp://mailpit:1025`, göndericiye `wrongform@example.test` yazın. [Mailpit gelen kutusu](http://localhost:8025/) iletileri gösterir.

PDF hizmeti için Chromium sandbox desteği gerekir. `WRONGFORM_RENDERER_TOKEN_PATH` ile paylaşılan anahtarın dosyasını belirtin. Compose ek dosyası uygulamayı özel ağa bağlar ve anahtarı iki hizmete de dosya olarak takar.

```sh
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.pdf.yml --profile pdf up -d --build --wait
```

Bağımsız bir özel renderer için kurulumda `WRONGFORM_PDF_RENDERER_ORIGIN` ile özel HTTPS origin'ini ve `WRONGFORM_PDF_RENDERER_TOKEN_FILE` ile anahtar dosyasını verin. `pdf-chromium` yeni kuruluşlarda etkinleştirilir. Mevcut kuruluşlar eklentiyi Eklentiler sayfasından etkinleştirebilir.

Yerel modeller için Ollama'yı `OLLAMA_NO_CLOUD=1` ile başlatın. WrongForm aynı ağ ad alanında çalışıyorsa `WRONGFORM_OLLAMA_ORIGIN=http://127.0.0.1:11434` ve `WRONGFORM_OLLAMA_ADDRESS=127.0.0.1` verin. Ayrı bir hizmet kullanıyorsanız doğrulanabilir TLS sertifikalı özel HTTPS adresini ve tek özel IP'sini belirtin. WrongForm ortamında `WRONGFORM_OLLAMA_CLOUD_DISABLED=true` ayarlayın. Kuruluşun Eklentiler sayfasından Ollama'yı etkinleştirip AI ayarlarında yerel modeli seçin. [Ollama yerel çalışma ayarı](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features)

Yanıt verileri için **Ayarlar → AI → Yanıt gizliliği** bölümünde hassas alanları maskeleyebilir veya hassas istekleri engelleyebilirsiniz. Mevcut kuruluşlarda önce **Eklentiler → AI yanıt gizliliği** eklentisini etkinleştirin.

`deploy/smoke.sh` ayrı bir Compose projesinde imajı, ilk yönetici girişini ve yeniden başlatmayı doğrular. Geliştirme bağımlılıklarını ve Chromium'u kurduktan sonra `deploy/smoke.sh --browser` ile ilk hesabı sihirbazdan oluşturup parola ve TOTP girişini sınayabilirsiniz. `deploy/smoke.sh --browser-smtp` sihirbazda Mailpit'i yapılandırır ve yeniden başlatma sonrası gelen bağlantıyla yönetici girişini sınar. `deploy/smoke.sh --browser-smtp-pdf` özel Chromium hizmetini de açar ve satın alma senaryosunu on yanıtla sınar.

HTTP izlerini ve istek süresi histogramını OpenTelemetry Collector'a göndermek için API sürecine `WRONGFORM_TELEMETRY_OTLP_ENDPOINT` verin. Compose'ta bu değişkeni `app` servisinin ortamına ekleyin. Değer, örneğin `http://otel-collector:4318` gibi bir OTLP/HTTP taban adresidir.

Kurulum yöneticisi denetim zincirini `wrongform audit export --database-url-file /run/secrets/wrongform-installation-url --tenant <tenant-id>` ile JSONL biçiminde yerel bir dosyaya yönlendirebilir. Dosyayı `wrongform audit verify audit.jsonl` ile bağlantısız doğrulayabilir. Ayrı saklanmış güvenilir bir zincir başı varsa `--expected-head <sha256>` ile karşılaştırabilirsiniz.

### Yedekleme ve geri yükleme

`wrongform` komutunun çalıştığı makinede kaynak ve hedef PostgreSQL sürümleriyle uyumlu `pg_dump` ve `pg_restore` bulunmalıdır. Bağlantı dosyalarında doğrudan PostgreSQL adresi, kullanıcı ve veritabanı adı bulunur. Bu dosyaları yalnız kurulum operatörü okuyabilmelidir.

```sh
wrongform backup create --database-url-file /run/secrets/wrongform-installation-url --output ./wrongform-snapshot
wrongform backup restore --database-url-file /run/secrets/wrongform-restore-url --input ./wrongform-snapshot
wrongform backup verify --database-url-file /run/secrets/wrongform-maintenance-url --input ./wrongform-snapshot
```

Yedek dizini PostgreSQL arşivini ve özel depolama nesne envanterini içerir. Özel dosya baytlarını, kurulum anahtarlarını ve PostgreSQL rollerini ayrıca yedekleyin. Geri yüklemeden önce uygulamaya bağlanmamış boş bir veritabanı hazırlayın ve gerekli rolleri oluşturun. Komut, güvenilir kaynak arşivinin özetini doğrular ve veritabanını tek işlemde yükler. Geçici arşiv kopyası için yeterli disk alanı ayırın.

`backup verify` bakım bağlantısının sunucusunda kendi geçici veritabanını açar, arşivi geri yükler ve sayaçları, migration özetlerini ve denetim zincirlerini doğrular. Bakım hesabının geçici veritabanını oluşturup geri yükleyecek yetkileri olmalıdır. Prova sonunda komutun açtığı veritabanı kaldırılır.


Kuruluşun yanıt veri anahtarını yenilemek için çalışan kurulumun yapılandırma dosyasını ve etkin sürümünü kullanın. İlk yanıt anahtarı sürüm 1 ile başlar. Komut yeni sürümü yazar ve denetim kaydı oluşturur. Saatlik işçi eski yanıt zarflarını yeni sürüme aktarır. Önceki sürümler mevcut zarfların okunması için saklanır.

```sh
wrongform encryption rotate --config-file /var/lib/wrongform/config.json \
  --tenant <tenant-id> --current-version 1
```

Eski hassas yanıtları bir kuruluş için gruplar halinde şifrelemek üzere çalışan kurulumun yapılandırmasını kullanın. Komut taranan ve mühürlenen yanıt sayısını döndürür. `next` bir yanıt kimliği ise sonraki çalıştırmada `--after <yanıt-kimliği>` ile devam edin. `next` alanı `null` olduğunda tarama tamamlanmıştır.

```sh
wrongform encryption seal-legacy --config-file /var/lib/wrongform/config.json \
  --tenant <tenant-id> --limit 100
```

Büyük tabloları bölümlemeye hazırlarken mevcut tablo durumunu, gelen yabancı anahtarları ve tekil indeksleri salt okunur olarak inceleyebilirsiniz.

```sh
wrongform partitions inspect --database-url-file /run/secrets/wrongform-installation-url
```

## Geliştirme

`.nvmrc` dosyasındaki Node.js sürümü ve `package.json` dosyasındaki pnpm sürümüyle:

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm verify
pnpm build
```

`pnpm dev` ile yönetim arayüzü [127.0.0.1:5173/admin/](http://127.0.0.1:5173/admin/) adresinde açılır. API ve worker 3000 portunu, ayrı geliştirme PostgreSQL'i 5433 portunu kullanır. Vite arayüzü izler ve Turborepo sunucu bağımlılıkları değiştiğinde API ve worker işlemini yeniler. İlk yönetici için kurulum anahtarı `~/.local/state/wrongform/workspace/setup-key` dosyasındadır.

PostgreSQL test servisini ve Mailpit'i başlatmak için `pnpm dev:services` çalıştırın. Mailpit arayüzü yerel 8025 portunda, SMTP 1025 portunda ve test PostgreSQL'i 5432 portunda dinler.

Kurulum komutlarını derledikten sonra migration'ları uygulayabilirsiniz. Eklenti migration'larını dahil etmek için `--directory <kurulum>` seçeneğini ekleyin. Eklenti listesi o dizindeki `wrongform.plugins.lock.json` dosyasından okunur. `plugins list` veritabanındaki kurulum ve izin durumunu JSON olarak listeler.

```sh
pnpm exec turbo run build --filter=@wrongform/cli
pnpm db:migrate --database-url-file /run/secrets/wrongform-database-url
node tooling/wrongform-cli/dist/cli.js plugins list --database-url-file /run/secrets/wrongform-database-url
```

Migration'ları uygulanmış PostgreSQL'de ilk platform yöneticisini oluşturmak için parola dosyasını standart girdiye yönlendirin. Veritabanı URL dosyasındaki rolün `wrongform_platform` rolüne geçiş yetkisi olmalıdır.

```sh
node tooling/wrongform-cli/dist/cli.js create-platform-admin \
  --database-url-file /run/secrets/wrongform-database-url \
  --email admin@example.test --name "Platform yöneticisi" \
  < /run/secrets/wrongform-admin-password
```

Komut kullanıcının kimliğini yazdırır. Varsayılan ayarlarda ilk girişte doğrulama uygulaması kurulumu gerekir.

Dağıtımı yerelde açmak için ayar kaynaklarını ve yönetim derlemesini verin. Ayarlardaki veritabanı URL'leri doğrudan `wrongform_app` ve `wrongform_platform` rollerine bağlanır. Ayrı kurulum URL dosyası migration bağlantısını sağlar.

```sh
node tooling/wrongform-cli/dist/cli.js serve \
  --config-file /run/secrets/wrongform-config.json \
  --database-url-file /run/secrets/wrongform-database-url \
  --admin-directory apps/admin/dist
```

`--config-file` JSON veya TypeScript dağıtım dosyasını seçer. `.ts` ve `.mts` dosyaları ayar nesnesini varsayılan export olarak verir. Yol verilmediğinde eklenti dizinindeki `wrongform.config.ts` isteğe bağlıdır. `WRONGFORM_*` değişkenleri dosyanın ilgili alanlarını geçersiz kılar. Değişken adları Faz 1 konfigürasyon tasarımında yer alır. [Faz 1 konfigürasyonu](docs/specs/phases/phase-1-core.md#22-konfigürasyon)

Varsayılan birleşik mod yönetim arayüzünü `http://127.0.0.1:3000/admin/` adresinde açar. Dağıtım ayarını `--mode=api` veya `--mode=worker` ile geçersiz kılabilirsiniz.

Formlarda telefon doğrulaması için dağıtım dosyasına `sms` nesnesini ekleyin veya aynı nesneyi `WRONGFORM_SMS` ile JSON olarak verin. `channel` değeri `notify-sms-twilio/sms` veya `notify-sms-netgsm/sms` olabilir. `config` alanı Twilio için `accountSid`, `apiKeySid`, `apiKeySecret`, `from`; Netgsm için `username`, `password`, `sender` ve isteğe bağlı `enterpriseOtp` değerlerini alır. Kimlik bilgilerini korumalı dağıtım dosyasında veya sır enjeksiyonu ile verin. Netgsm doğrulama kodları Türkiye cep numaralarına gönderilir.

Compose dışında tarayıcı kurulumunu açmak için `--setup-key-file <yol>` seçeneğini kullanın. Dosya, 32 rastgele baytın dolgusuz Base64URL karşılığını içermeli ve yalnız kurulum operatörü ile uygulama tarafından okunabilmelidir.

## Şartnameler

| Dosya | Ne anlatır |
| --- | --- |
| `AGENTS.md` | Ajanların çalışma kuralları, okuma sırası, kod standartları, görev döngüsü |
| `docs/specs/00-overview.md` | Vizyon, alınmış kararlar, sözlük, kapsam |
| `docs/specs/01-architecture.md` | Micro-kernel, katmanlar, çalışma zamanı topolojisi, güven seviyeleri |
| `docs/specs/02-conventions.md` | Kod, hata modeli, ID'ler, i18n, test, git, bağımlılık politikası |
| `docs/specs/03-data-model.md` | Tüm PostgreSQL tabloları, RLS, indeksler, outbox |
| `docs/specs/04-form-schema.md` | Form şeması DSL'inin tam tip tanımı |
| `docs/specs/05-expression-language.md` | Kural ifadesi dili: gramer, tipler, fonksiyonlar, değerlendirme |
| `docs/specs/06-plugin-sdk.md` | `definePlugin`, ctx API'leri, hook ve event katalogları |
| `docs/specs/07-api.md` | REST API uç noktaları, kimlik doğrulama, hata formatı |
| `docs/specs/phases/phase-1-core.md` … `phase-8-ecosystem.md` | Her faz: hedef, tasarım, numaralı görevler, kabul kriterleri, çıkış kapısı |

## Görev kimlikleri

`P<faz>-T<numara>` biçimindedir (ör. `P3-T07`). Her görev tek bir ajan oturumunda bitirilebilecek büyüklükte tutuldu; bağımlılıkları `Bağımlılık:` satırında yazılıdır. Bağımlılığı olmayan görevler paralel ajanlara dağıtılabilir.

## Değişiklik yönetimi

Spesifikasyon yaşayan bir belgedir. Uygulama sırasında bir spesifikasyonun yanlış ya da eksik olduğu anlaşılırsa ajan kodu "doğru bildiği şekilde" yazmaz; önce ilgili spec dosyasını günceller, değişikliği `docs/adr/NNNN-baslik.md` olarak kaydeder, sonra kodu yazar.
