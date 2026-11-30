# 0075 — Config TypeScript kaynak yükleme

Durum: Kabul edildi

## Bağlam

P1-T07g, `wrongform.config.ts` ayarlarını `@oxog/config` ile yükler. npm'deki `1.0.0` dağıtımı `.ts` uzantısını tanıyor. Yükleyicinin ayrıştırıcı kaydı bu uzantıyla eşleşmediği için açıkça verilen dosya boş ayar döndürüyor. Aynı ayar JSON dosyasından yüklendi.

## Karar

`@oxog/config` paketine eşzamansız TypeScript modül kaynağı desteği eklenmesi istenir. Yükleyici, kaynak dosyanın varsayılan export'undaki ayar nesnesini okumalı ve açıkça verilen dosyada yükleme hatasını ayar değerlerini göstermeden bildirmelidir. Dağıtım testi yayımlanan paket üzerinden `wrongform.config.ts` dosyasını yüklemelidir.

Yerel düzeltme Node'un yerleşik TypeScript desteğiyle `.ts` ve `.mts` dosyalarını keşfeder. `cwd` üzerinden çözülen açık yollar son katman olarak birleşir. Dosya yenilemesi değişen başlangıç modülünü yeniden yükler. Dosyanın import ettiği modüller Node'un önbellek kurallarına tabidir. [Node.js TypeScript modülleri](https://nodejs.org/api/typescript.html)

## Sonuçlar

Dosya tabanlı sunucu açılışı TypeScript kaynağı yayımlandığında tamamlanabilir. Ortam ayarları için ADR 0057 de geçerlidir.

Yerel düzeltmede 861 kaynak testi geçti. `npm pack` arşivinden temiz kurulan paket Node 24 ve 26'da yedi dağıtım testini geçti. ESM ve CommonJS için NodeNext tipleri doğrulandı. Tek dosyayı okuyan `loadTypeScriptSource` girişi de dağıtım testinde doğrulandı.

Ayrı WrongForm çalışma kopyasında Config ve EnvGuard aday arşivleriyle JSON'dan API, TypeScript ve ortam değişkenleriyle worker, yalnız ortam değişkenleriyle birleşik mod başlatıldı. Postgres, hazır olma ucu ve audit worker teslimi doğrulandı. Aday kopyada `pnpm verify` 1.235, `pnpm test:db` 44 testle geçti. `P1-T07g` yeni npm sürümlerini bekliyor.

Yerel `p1-integration-candidate` dalındaki `8ce0e31`, yapılandırmayı SMTP, JSON logları ve eklenti ağ cephesiyle aynı çalışma kopyasında doğruladı. `pnpm verify --maxWorkers=2` 1.249, `pnpm test:db` 45 testle geçti. TypeScript dosyasındaki SMTP göndericisi ve ortamdan gelen SMTP adresiyle Mailpit teslimi, Chromium davet kabulü ve tek kullanımlık bağlantıyla giriş doğrulandı. Node ile Chromium, Firefox ve WebKit ayrı ayrı aynı 5.000 senaryoyu eşleştirdi. WebKit, sistem kütüphanesi eksikliği nedeniyle yerel uyumlu Playwright kurulumu üzerinden çalıştırıldı.

Yerel `1.0.1` adayı (`bbf4da2`) yayın öncesinde ESLint 10, tip denetimi, kaynak testleri, paket boyutu ve temiz npm kurulumu çalıştırıyor. `npm run ci` 873 kaynak testiyle geçti ve mevcut kapsam eşikleri sağlandı. Node 22, 24 ve 26'da ESM ve CommonJS için NodeNext derlemesi ve 10 kurulu paket testi geçti. Üç derleme aynı npm arşivini üretti. Node 18.20.8'de kurulu paketin iki JSON yükleme testi de geçti.

Her iki `1.0.1` arşivini kullanan `p1-integration-candidate` sürümünde (`25c336c`) `pnpm verify --maxWorkers=2` 1.255, `pnpm test:db` 45 testle geçti. Temiz Docker kurulumunda Chromium üzerinden ilk yönetici kurulumu, TOTP, Mailpit daveti ve sunucu yeniden başladıktan sonra e-posta bağlantısıyla giriş doğrulandı. npm'de iki paketin en son sürümü `1.0.0` olarak doğrulandı.

[Config npm dağıtımı](https://www.npmjs.com/package/@oxog/config/v/1.0.0)

Yayımlanan Config `2.0.0` arşivi `loadTypeScriptSource` girişini sağlıyor ve TypeScript varsayılan export'unu yükledi. Derlenmiş WrongForm CLI bu girişle açıkça seçilen TypeScript dosyalarını okur. Ortam ayarları için EnvGuard dağıtım bağımlılığı ADR 0057'de izlenir.
