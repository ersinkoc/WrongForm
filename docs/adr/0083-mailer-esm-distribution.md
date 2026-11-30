# 0083 — Mailer ESM dağıtımı

Durum: Kabul edildi

## Bağlam

Faz 1 SMTP eklentisi `@oxog/mailer` kullanır. npm'deki `1.1.0` ve `1.0.0` dağıtımları `exports.import` ile `dist/index.mjs` dosyasına işaret ediyor. Dosya iki arşivde de bulunmuyor. Node 26'da temiz kurulumun public import'u `ERR_MODULE_NOT_FOUND` veriyor.

## Karar

Mailer paketinin public ESM girişini, çözülebilir iç modül yollarını ve NodeNext tip girişini yayımlaması istenir. Kabul testi kurulan npm arşivinden `import { Mailer } from '@oxog/mailer'` çalıştırır ve Mailpit'e test iletisi gönderir.

SMTP istemcisi `DATA` komutunun ardından iletiyi CRLF ve nokta sonlandırıcısıyla bütün olarak gönderir. Sunucunun kabul yanıtını sonlandırıcıdan sonra bekler. İleti gövdesi komut günlüğüne girmez.

## Sonuçlar

`notify-smtp` ve gerçek Mailpit çıkış testi dağıtım düzeltildikten sonra tamamlanır. Kimlik işleyicisi onaylı bildirim cephesine teslim eder.

Yerel Mailer düzeltmesiyle 217 test ve kapsam eşikleri geçti. Temiz kuruluma eklenen `npm pack` arşivi ESM, CommonJS ve NodeNext kontrollerinden geçti. Mailpit API'si gönderilen test iletisini döndürdü.

Ayrı WrongForm çalışma kopyasında `notify-smtp/email`, platform davetini ve giriş bağlantısını Mailpit'e gönderdi. Chromium iki iletideki bağlantılarla daveti kabul edip hesaba giriş yaptı. Hata testi bağlantı ve ileti bilgilerinin hata çıktısına girmediğini doğruladı. Aday kopyada `pnpm verify` 1.233, `pnpm test:db` 45 testle geçti.

Yerel Mailer `1.1.1` adayı `d34ec57` ile paketlendi. Yayın öncesi komutu 217 test çalıştırdı ve `npm pack` arşivini temiz bir ESM, CommonJS ve NodeNext tüketicisinde doğruladı. Aynı arşiv Node 14.0.0, 24.22.3 ve 26.13.1 ile Mailpit'e ulaştı. Her iletide noktayla başlayan satır korundu.

Yerel Mailer `709f611`, test dosyalarındaki 440 lint hatasını kurallar etkin kalacak şekilde temizledi. CI matrisi Node 22, 24 ve 26'yı kullanır. Temiz kurulum, tip kontrolü, lint ve 217 test üç ortamda da geçti. Paket kontrolü Node 14.0.0 üzerinde de çalıştı. Üç derleme, WrongForm testlerinde kullanılan arşivi bayt düzeyinde yeniden üretti. `actionlint` yayın iş akışını doğruladı. [Node.js sürüm tablosu](https://nodejs.org/en/about/previous-releases)

WrongForm adayı `0543592` aynı arşivle 1.255 kaynak ve 45 PostgreSQL testini geçti. Temiz Compose kurulumunda Chromium ile ilk yönetici, TOTP, Mailpit daveti ve uygulama yeniden başlatıldıktan sonra e-posta girişi doğrulandı.

`P1-T17e`, `ADR 0123` uyarınca kilitlenen Mailer `1.1.1` arşiviyle tamamlandı. Mailpit, HTML ve düz metin gövdelerini birlikte aldı.

[Mailer kaynak deposu](https://github.com/ersinkoc/Mailer)
