# 0083 — Mailer ESM dağıtımı

Durum: Önerildi

## Bağlam

Faz 1 SMTP eklentisi `@oxog/mailer` kullanır. npm'deki `1.1.0` ve `1.0.0` dağıtımları `exports.import` ile `dist/index.mjs` dosyasına işaret ediyor. Dosya iki arşivde de bulunmuyor. Node 26'da temiz kurulumun public import'u `ERR_MODULE_NOT_FOUND` veriyor.

## Karar

Mailer paketinin public ESM girişini, çözülebilir iç modül yollarını ve NodeNext tip girişini yayımlaması istenir. Kabul testi kurulan npm arşivinden `import { Mailer } from '@oxog/mailer'` çalıştırır ve Mailpit'e test iletisi gönderir.

SMTP istemcisi `DATA` komutunun ardından iletiyi CRLF ve nokta sonlandırıcısıyla bütün olarak gönderir. Sunucunun kabul yanıtını sonlandırıcıdan sonra bekler. İleti gövdesi komut günlüğüne girmez.

## Sonuçlar

`notify-smtp` ve gerçek Mailpit çıkış testi dağıtım düzeltildikten sonra tamamlanır. Kimlik işleyicisi onaylı bildirim cephesine teslim eder.

Yerel Mailer düzeltmesiyle 217 test ve kapsam eşikleri geçti. Temiz kuruluma eklenen `npm pack` arşivi ESM, CommonJS ve NodeNext kontrollerinden geçti. Mailpit API'si gönderilen test iletisini döndürdü. Mailer kaynak deposunun mevcut lint hataları yayın işinde açık. `P1-T17e` yeni npm sürümünü bekliyor.

Ayrı WrongForm çalışma kopyasında `notify-smtp/email`, platform davetini ve giriş bağlantısını Mailpit'e gönderdi. Chromium iki iletideki bağlantılarla daveti kabul edip hesaba giriş yaptı. Hata testi bağlantı ve ileti bilgilerinin hata çıktısına girmediğini doğruladı. Aday kopyada `pnpm verify` 1.233, `pnpm test:db` 45 testle geçti.

[Mailer kaynak deposu](https://github.com/ersinkoc/Mailer)
