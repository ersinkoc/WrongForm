# ADR 0392 — Webhook imzasını doğrulama

Durum: Kabul edildi

## Bağlam

Webhook alıcıları, iletilen gövdeyi ve gönderim zamanını aynı biçimde doğrulamalıdır.

## Karar

SDK, `WF-Signature` başlığındaki tek bir `v1` HMAC-SHA256 imzasını Web Crypto ile doğrular. İmzalanan veri zaman damgasının UTF-8 baytları, bir nokta ve ham gövde baytlarıdır. Saat farkı en fazla 300 saniyedir. Eksik, tekrarlanan veya çözümlemeye uymayan başlıklar reddedilir.

Alıcı, imzalanmış gövdeyi doğrulamadan önce değiştirmez. Başarılı doğrulama sonrasında olay türünü gövdeden okur. Tekilleştirme kaydı endpoint kapsamını ve imzalanmış olay kimliğini kullanabilir.

## Sonuçlar

Aynı SDK yardımcısı Node ve tarayıcıda çalışır. İmza denetimi webhook teslim hizmetinden bağımsız kullanılabilir.
